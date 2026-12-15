import json
import os
import re
import threading
import time
from collections import OrderedDict
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

import snowballstemmer
from rapidfuzz import fuzz

import config
from models import get_cache_epoch, get_db, get_departments, get_subjects, return_db
from utils import now_ist

_SUBJECTS_CACHE_TTL = 60.0
_subjects_cache_lock = threading.Lock()
_subjects_cache: Tuple[int, float, List[Dict[str, Any]]] = (-1, 0.0, [])

_QUERY_CACHE_TTL = 300.0
_QUERY_CACHE_MAX = 256
_query_cache_lock = threading.Lock()
_query_cache: "OrderedDict[Tuple[int, Any], Tuple[float, Dict[str, Any]]]" = OrderedDict()

# Cap concurrent DB queries from the assistant so bursts queue/shed gracefully
# without exhausting the shared PostgreSQL connection pool.
_DB_SEMAPHORE = threading.BoundedSemaphore(10)


class AssistantBusyError(Exception):
    """Raised when assistant DB concurrency limit is reached."""


def _get_cached_subjects() -> List[Dict[str, Any]]:
    now = time.monotonic()
    epoch = get_cache_epoch()
    c_epoch, ts, cached = _subjects_cache
    if c_epoch == epoch and cached and (now - ts) < _SUBJECTS_CACHE_TTL:
        return cached
    with _subjects_cache_lock:
        c_epoch, ts, cached = _subjects_cache
        if c_epoch == epoch and cached and (time.monotonic() - ts) < _SUBJECTS_CACHE_TTL:
            return cached
        fresh = get_subjects()
        globals()["_subjects_cache"] = (epoch, time.monotonic(), fresh)
        return fresh


def _get_cached_query(epoch: int, cache_key: Any) -> Optional[Dict[str, Any]]:
    now = time.monotonic()
    with _query_cache_lock:
        entry = _query_cache.get((epoch, cache_key))
        if not entry:
            return None
        ts, payload = entry
        if (now - ts) >= _QUERY_CACHE_TTL:
            _query_cache.pop((epoch, cache_key), None)
            return None
        _query_cache.move_to_end((epoch, cache_key))
        return payload


def _set_cached_query(epoch: int, cache_key: Any, payload: Dict[str, Any]) -> None:
    now = time.monotonic()
    with _query_cache_lock:
        expired = [k for k, (ts, _) in _query_cache.items() if (now - ts) >= _QUERY_CACHE_TTL]
        for k in expired:
            _query_cache.pop(k, None)
        _query_cache[(epoch, cache_key)] = (now, payload)
        _query_cache.move_to_end((epoch, cache_key))
        while len(_query_cache) > _QUERY_CACHE_MAX:
            _query_cache.popitem(last=False)

_thread_local = threading.local()
_SYNONYMS_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "data",
    "assistant_synonyms.json",
)

_ROMAN_TO_INT = {
    "i": 1,
    "ii": 2,
    "iii": 3,
    "iv": 4,
    "v": 5,
    "vi": 6,
    "vii": 7,
    "viii": 8,
    "ix": 9,
    "x": 10,
}

_EXAM_PATTERNS: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"\bsea[\s\-]*(?:1|i)\b", re.IGNORECASE), "SEA I"),
    (re.compile(r"\bsea[\s\-]*(?:2|ii)\b", re.IGNORECASE), "SEA II"),
    (re.compile(r"\b(?:isa|internal)\b", re.IGNORECASE), "ISA"),
    (re.compile(r"\bca[\s\-]*(?:1|i)\b", re.IGNORECASE), "CA-1"),
    (re.compile(r"\bca[\s\-]*(?:2|ii)\b", re.IGNORECASE), "CA-2"),
    (re.compile(r"\bca[\s\-]*(?:3|iii)\b", re.IGNORECASE), "CA-3"),
    (re.compile(r"\b(?:sem[\s\-]*final|end[\s\-]*sem|ese|final[\s\-]*exam)\b", re.IGNORECASE), "SEM-Final"),
]

_HIGH_CONFIDENCE_THRESHOLD = 68.0
_SUGGESTION_THRESHOLD = 52.0


@lru_cache(maxsize=1)
def _load_synonyms() -> Dict[str, Any]:
    with open(_SYNONYMS_PATH, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    thresholds = data.get("thresholds") or {}
    exam_patterns: List[Tuple[re.Pattern, str]] = []
    for canonical, aliases in (data.get("exam_aliases") or {}).items():
        sorted_aliases = sorted((str(a) for a in aliases), key=len, reverse=True)
        if sorted_aliases:
            pat = re.compile(r"\b(?:" + "|".join(re.escape(a) for a in sorted_aliases) + r")\b", re.IGNORECASE)
            exam_patterns.append((pat, str(canonical)))
    chitchat = data.get("chitchat") or {}
    greetings = frozenset(str(w).strip().lower() for w in chitchat.get("greetings", []))
    thanks = frozenset(str(w).strip().lower() for w in chitchat.get("thanks", []))
    bye = frozenset(str(w).strip().lower() for w in chitchat.get("bye", []))
    role_phrases = sorted((str(p).strip().lower() for p in chitchat.get("role_phrases", []) if p), key=len, reverse=True)
    role_pat = re.compile(r"\b(?:" + "|".join(re.escape(p) for p in role_phrases) + r")\b", re.IGNORECASE) if role_phrases else _META_INTENT_RE

    return {
        "min_high_confidence": float(thresholds.get("min_high_confidence", 72.0)),
        "min_suggestion_score": float(thresholds.get("min_suggestion_score", 55.0)),
        "max_papers_returned": int(thresholds.get("max_papers_returned", 50)),
        "max_suggestions": int(thresholds.get("max_suggestions", 4)),
        "chitchat": {
            "greetings": greetings,
            "thanks": thanks,
            "bye": bye,
            "role_pat": role_pat,
            "greeting_reply": str(chitchat.get("greeting_reply", "")),
            "role_reply": str(chitchat.get("role_reply", "")),
            "thanks_reply": str(chitchat.get("thanks_reply", "")),
            "bye_reply": str(chitchat.get("bye_reply", "")),
        },
        "stop_words": frozenset(str(w).lower() for w in data.get("stop_words", [])),
        "non_acronym_words": frozenset(str(w).lower() for w in data.get("non_acronym_words", [])),
        "course_types": frozenset(str(ct).upper() for ct in data.get("course_types", ["AEC", "MDC", "VAC"])),
        "exam_patterns": exam_patterns or _EXAM_PATTERNS,
        "abbreviations": {
            str(k).lower(): [str(v).lower() for v in vals]
            for k, vals in (data.get("abbreviations") or {}).items()
        },
        "department_shortcuts": {
            str(k).lower(): str(v).lower()
            for k, v in (data.get("department_shortcuts") or {}).items()
        },
    }


def _tokenize(text: str) -> List[str]:
    cleaned = re.sub(r"[^a-z0-9+]+", " ", (text or "").lower())
    return [t for t in cleaned.split() if t]


def _stem_text(tokens: List[str]) -> str:
    stemmer = getattr(_thread_local, "stemmer", None)
    if stemmer is None:
        stemmer = snowballstemmer.stemmer("english")
        _thread_local.stemmer = stemmer
    return " ".join(stemmer.stemWords(tokens))


def _build_acronyms(subject_name: str, stop_words: frozenset) -> List[str]:
    tokens = _tokenize(subject_name)
    all_initials = "".join(t[0] for t in tokens if t[0].isalpha())
    content_tokens = [t for t in tokens if t not in stop_words and not t.isdigit()]
    content_initials = "".join(t[0] for t in content_tokens if t[0].isalpha())
    out = []
    for ac in (all_initials, content_initials):
        if len(ac) >= 2 and ac not in out:
            out.append(ac)
    return out


def _extract_entities(raw_query: str, departments: List[Dict[str, Any]]) -> Dict[str, Any]:
    syn = _load_synonyms()
    stop_words = syn["stop_words"]
    non_acronym_words = syn["non_acronym_words"]
    abbr_map = syn["abbreviations"]
    min_high_conf = syn["min_high_confidence"]
    min_sugg_score = syn["min_suggestion_score"]
    max_papers = syn["max_papers_returned"]
    max_suggestions = syn["max_suggestions"]
    common_course_types = syn["course_types"]
    dept_shortcuts = syn["department_shortcuts"]

    text = " " + (raw_query or "").strip() + " "

    max_allowed_year = max(config.MIN_PAPER_YEAR, now_ist().year + 1)
    year: Optional[int] = None
    out_of_range_year: Optional[int] = None
    m_year = re.search(r"\b(19\d{2}|20\d{2})\b", text)
    if m_year:
        y_val = int(m_year.group(1))
        if 2000 <= y_val <= max_allowed_year:
            year = y_val
        else:
            out_of_range_year = y_val
        text = text[: m_year.start()] + " " + text[m_year.end() :]

    semester: Optional[int] = None
    m_sem = re.search(
        r"\b(?:sem(?:ester)?\s*[-:]?\s*(\d{1,2}|viii|vii|vi|iv|v|iii|ii|i)\b|s(\d{1,2})\b)",
        text,
        re.IGNORECASE,
    )
    if m_sem:
        raw_sem = (m_sem.group(1) or m_sem.group(2) or "").lower()
        sem_val = int(raw_sem) if raw_sem.isdigit() else _ROMAN_TO_INT.get(raw_sem)
        if sem_val and 1 <= sem_val <= 10:
            semester = sem_val
            text = text[: m_sem.start()] + " " + text[m_sem.end() :]

    exam_type: Optional[str] = None
    for pat, canonical in syn["exam_patterns"]:
        m_ex = pat.search(text)
        if m_ex:
            exam_type = canonical
            text = text[: m_ex.start()] + " " + text[m_ex.end() :]
            break

    dept_match: Optional[Dict[str, Any]] = None
    dept_by_key: Dict[str, Dict[str, Any]] = {}
    for d in departments:
        for key in (d.get("slug"), d.get("code"), d.get("name")):
            if key:
                dept_by_key[str(key).strip().lower()] = d

    for tok in _tokenize(text):
        mapped = dept_shortcuts.get(tok, tok)
        if mapped in dept_by_key and tok not in abbr_map:
            dept_match = dept_by_key[mapped]
            text = re.sub(rf"\b{re.escape(tok)}\b", " ", text, count=1, flags=re.IGNORECASE)
            break

    course_type: Optional[str] = None
    ct_list = sorted(syn["course_types"], key=len, reverse=True)
    if ct_list:
        m_ct = re.search(r"\b(" + "|".join(re.escape(c) for c in ct_list) + r")\b", text, re.IGNORECASE)
        if m_ct:
            course_type = m_ct.group(1).upper()
            text = text[: m_ct.start()] + " " + text[m_ct.end() :]

    remaining_tokens = [t for t in _tokenize(text) if t not in stop_words]
    return {
        "year": year,
        "out_of_range_year": out_of_range_year,
        "semester": semester,
        "exam_type": exam_type,
        "course_type": course_type,
        "department": dept_match,
        "subject_tokens": remaining_tokens,
        "subject_query": " ".join(remaining_tokens),
    }


def _score_subject(
    subject: Dict[str, Any],
    query_tokens: List[str],
    expanded_phrases: List[str],
    subject_query: str,
    stop_words: frozenset,
    non_acronym_words: frozenset,
) -> float:
    name = (subject.get("subject_name") or "").strip()
    name_lower = name.lower()
    name_tokens = [t for t in _tokenize(name_lower) if t not in stop_words]
    acronyms = _build_acronyms(name, stop_words)

    if subject_query and subject_query == name_lower:
        return 100.0

    score = 0.0

    # 1. Exact acronym match (excluding common 2-letter English words)
    for qt in query_tokens:
        if qt not in non_acronym_words and qt in acronyms:
            score = max(score, 93.0)

    # 2. JSON abbreviation expansion match
    name_stemmed = _stem_text(name_tokens)
    for phrase in expanded_phrases:
        if phrase in name_lower:
            score = max(score, 91.0)
        else:
            phrase_stemmed = _stem_text([t for t in _tokenize(phrase) if t not in stop_words])
            if phrase_stemmed and name_stemmed:
                score = max(score, fuzz.token_set_ratio(phrase_stemmed, name_stemmed) * 0.88)

    # 3. Stemmed NLP token-set + token-sort + coverage guard (prevents 1-word partial false positives)
    q_content = [t for t in query_tokens if t not in stop_words]
    if q_content and name_tokens:
        q_stemmed = _stem_text(q_content)
        token_set = fuzz.token_set_ratio(q_stemmed, name_stemmed)
        token_sort = fuzz.token_sort_ratio(q_stemmed, name_stemmed)
        q_stem_list = q_stemmed.split()
        n_stem_list = name_stemmed.split()
        matched_q = sum(
            1 for qs in q_stem_list
            if any(fuzz.ratio(qs, ns) >= 82.0 for ns in n_stem_list)
        )
        coverage = matched_q / max(len(q_stem_list), 1)
        nlp_score = 0.45 * token_set + 0.35 * token_sort + 0.20 * (coverage * 100.0)
        if len(q_stem_list) >= 2 and coverage < 0.5:
            nlp_score = min(nlp_score, 64.0)
        if subject_query in name_lower and len(subject_query) >= 4:
            nlp_score = max(nlp_score, 85.0)
        score = max(score, nlp_score)

    return score


_GREETING_RE = re.compile(r"^(?:hi+|hello+|hey+|hai+|good\s+(?:morning|afternoon|evening))[\s!?.]*$", re.IGNORECASE)
_META_INTENT_RE = re.compile(
    r"\b(?:who\s+are\s+you|what\s+are\s+you|your\s+name|your\s+job|what\s+(?:do|can)\s+you\s+do|"
    r"who\s+(?:made|built|created|developed)\s+(?:you|this|portal)|developer(?:s)?|dev\b|chairman|"
    r"sinan|richard|help\s+me|how\s+to\s+use)\b",
    re.IGNORECASE,
)


def _handle_meta_query(query: str, syn: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    cc = syn["chitchat"]
    cleaned = re.sub(r"[!?.,]+$", "", query.strip().lower()).strip()

    if cleaned in cc["greetings"]:
        return {
            "found": False,
            "status": "info",
            "message": cc["greeting_reply"],
            "papers": [],
        }
    if cleaned in cc["thanks"]:
        return {
            "found": False,
            "status": "info",
            "message": cc["thanks_reply"],
            "papers": [],
        }
    if cleaned in cc["bye"]:
        return {
            "found": False,
            "status": "info",
            "message": cc["bye_reply"],
            "papers": [],
        }
    if cc["role_pat"].search(query):
        return {
            "found": False,
            "status": "info",
            "message": cc["role_reply"],
            "papers": [],
        }
    return None


def query_paper_assistant(raw_query: str) -> Dict[str, Any]:
    """
    Resolve a natural-language student query using JSON synonym rules,
    Snowball stemming, and RapidFuzz token-set matching. Never hallucinates:
    returns 'uncertain' with clarification options when confidence is low.
    """
    query = " ".join((raw_query or "").split())
    if len(query) < 2:
        return {
            "found": False,
            "status": "invalid_query",
            "message": "Please enter a subject name or abbreviation.",
            "papers": [],
            "upload_url": "/user-upload",
        }

    syn = _load_synonyms()
    meta_reply = _handle_meta_query(query, syn)
    if meta_reply is not None:
        return meta_reply

    epoch = get_cache_epoch()
    stop_words = syn["stop_words"]
    non_acronym_words = syn["non_acronym_words"]
    abbr_map = syn["abbreviations"]
    min_high_conf = syn["min_high_confidence"]
    min_sugg_score = syn["min_suggestion_score"]
    max_papers = syn["max_papers_returned"]
    max_suggestions = syn["max_suggestions"]
    common_course_types = syn["course_types"]

    departments = get_departments(active_only=True)
    entities = _extract_entities(query, departments)
    if entities["out_of_range_year"] is not None:
        return {
            "found": False,
            "status": "missing_paper",
            "message": f"No papers are available for {entities['out_of_range_year']}.",
            "papers": [],
            "upload_url": "/user-upload",
        }

    subject_tokens = entities["subject_tokens"]
    subject_query = entities["subject_query"]
    req_sem = entities["semester"]
    req_dept = entities["department"]
    req_course_type = entities["course_type"]

    if not subject_tokens and not req_course_type and not req_dept and req_sem is None:
        return {
            "found": False,
            "status": "need_subject",
            "message": "Please include a subject name, abbreviation, department, or semester.",
            "papers": [],
            "upload_url": "/user-upload",
        }

    if len(subject_tokens) > 8:
        return {
            "found": False,
            "status": "subject_not_found",
            "message": "No matching papers found.\nTry a shorter subject name, abbreviation, or semester — or upload it if you have a copy.",
            "papers": [],
            "upload_url": "/user-upload",
        }

    expanded_phrases: List[str] = []
    for tok in subject_tokens:
        if tok in abbr_map:
            expanded_phrases.extend(abbr_map[tok])

    all_subjects = _get_cached_subjects()

    def _match_subjects(sem_filter: Optional[int], dept_filter: Optional[Dict[str, Any]]) -> List[Tuple[float, Dict[str, Any]]]:
        matched: List[Tuple[float, Dict[str, Any]]] = []
        for sub in all_subjects:
            if sem_filter is not None and sub.get("semester") != sem_filter:
                continue
            if req_course_type is not None and (sub.get("course_type") or "").upper() != req_course_type:
                continue
            if dept_filter is not None and req_course_type not in common_course_types:
                sub_dept = (sub.get("department") or "").strip().lower()
                if sub_dept != (dept_filter.get("name") or "").strip().lower() and sub_dept != "general":
                    continue
            sc = _score_subject(sub, subject_tokens, expanded_phrases, subject_query, stop_words, non_acronym_words)
            if sc >= min_sugg_score:
                matched.append((sc, sub))
        matched.sort(key=lambda item: item[0], reverse=True)
        return matched

    if not subject_tokens and (req_course_type or req_dept or req_sem is not None):
        matched_subs = []
        for sub in all_subjects:
            if req_course_type is not None and (sub.get("course_type") or "").upper() != req_course_type:
                continue
            if req_sem is not None and sub.get("semester") != req_sem:
                continue
            if req_dept is not None and req_course_type not in ("AEC", "MDC", "VAC"):
                sub_dept = (sub.get("department") or "").strip().lower()
                if sub_dept != (req_dept.get("name") or "").strip().lower():
                    continue
            matched_subs.append(sub)
        if not matched_subs:
            return {
                "found": False,
                "status": "subject_not_found",
                "message": "I couldn't find any matching papers for that filter.",
                "papers": [],
                "upload_url": "/user-upload",
            }
        selected_subjects = matched_subs[:100]
        sem_mismatch_note = False
    else:
        candidates = _match_subjects(req_sem, req_dept)
        sem_mismatch_note = False
        # Prioritize subject name if user gave wrong semester or wrong department
        if (req_sem is not None or req_dept is not None) and (not candidates or candidates[0][0] < min_high_conf):
            if req_sem is not None and req_dept is not None:
                sem_only = _match_subjects(req_sem, None)
                if sem_only and sem_only[0][0] >= min_high_conf:
                    candidates = sem_only
            if not candidates or candidates[0][0] < min_high_conf:
                fallback_candidates = _match_subjects(None, None)
                if fallback_candidates and fallback_candidates[0][0] >= min_high_conf:
                    candidates = fallback_candidates
                    if req_sem is not None:
                        sem_mismatch_note = True

        if not candidates:
            return {
                "found": False,
                "status": "subject_not_found",
                "message": "No matching papers found.\nTry another subject name, abbreviation, or semester — or upload it if you have a copy.",
                "papers": [],
                "upload_url": "/user-upload",
            }

        top_score = candidates[0][0]
        if top_score < min_high_conf:
            suggestions = list(dict.fromkeys(sub["subject_name"] for _, sub in candidates[:max_suggestions]))
            return {
                "found": False,
                "status": "uncertain",
                "message": "I'm not quite sure which subject you meant.\nDid you mean one of these?",
                "suggestions": suggestions,
                "papers": [],
                "upload_url": "/user-upload",
            }

        selected_subjects = [sub for sc, sub in candidates[:6] if sc >= max(min_high_conf, top_score - 10.0)]

    selected_ids = [s["subject_id"] for s in selected_subjects]
    canonical_key = (
        tuple(sorted(selected_ids)),
        entities["semester"],
        entities["year"],
        entities["exam_type"],
        sem_mismatch_note,
    )
    cached_resp = _get_cached_query(epoch, canonical_key)
    if cached_resp is not None:
        return cached_resp

    if not _DB_SEMAPHORE.acquire(timeout=4.0):
        raise AssistantBusyError("Assistant DB concurrency limit reached")

    conn = None
    cur = None
    try:
        conn = get_db()
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '4000'")
        sql = """
            SELECT q.paper_id, s.subject_id, s.subject_name, s.semester,
                   q.year, q.exam_type,
                   COALESCE(s.course_type, 'CORE') AS course_type,
                   COALESCE(d.name, s.department, 'General') AS department_name,
                   COALESCE(d.slug, '') AS department_slug
            FROM question_papers q
            JOIN subjects s ON q.subject_id = s.subject_id
            LEFT JOIN departments d ON s.department_id = d.department_id
            WHERE q.subject_id = ANY(%s)
        """
        params: List[Any] = [selected_ids]

        if entities["year"] is not None:
            sql += " AND q.year = %s"
            params.append(entities["year"])

        if entities["exam_type"] is not None:
            sql += " AND UPPER(REPLACE(COALESCE(q.exam_type, ''), ' ', '')) = UPPER(REPLACE(%s, ' ', ''))"
            params.append(entities["exam_type"])

        sql += " ORDER BY q.year DESC, s.semester ASC, s.subject_name ASC, q.exam_type ASC LIMIT %s"
        params.append(max_papers)
        cur.execute(sql, tuple(params))
        rows = cur.fetchall()
    finally:
        if cur is not None:
            cur.close()
        if conn is not None:
            return_db(conn)
        _DB_SEMAPHORE.release()

    if rows:
        papers = []
        for r in rows:
            ct = str(r[6] or "CORE").upper()
            is_common = ct in ("AEC", "MDC", "VAC")
            papers.append(
                {
                    "subject_name": r[2],
                    "semester": r[3],
                    "year": r[4],
                    "exam_type": r[5] or "Exam",
                    "course_type": ct,
                    "department_name": "" if is_common else r[7],
                    "view_url": f"/paper/{r[0]}/view",
                    "download_url": f"/paper/{r[0]}/download",
                    "browse_url": "/papers" if is_common else (f"/papers/{r[8]}" if r[8] else "/papers"),
                }
            )
        unique_subjects = list(dict.fromkeys(p["subject_name"] for p in papers))
        subj_label = unique_subjects[0] if len(unique_subjects) == 1 else f"{len(unique_subjects)} matching subjects"
        filters_desc = []
        if entities["semester"] and not sem_mismatch_note:
            filters_desc.append(f"Sem {entities['semester']}")
        elif sem_mismatch_note and len(papers) > 0:
            actual_sems = sorted({p["semester"] for p in papers if p.get("semester")})
            if len(actual_sems) == 1:
                filters_desc.append(f"Sem {actual_sems[0]}, not Sem {entities['semester']}")
        if entities["year"]:
            filters_desc.append(str(entities["year"]))
        if entities["exam_type"]:
            filters_desc.append(entities["exam_type"])
        suffix = f" ({', '.join(filters_desc)})" if filters_desc else ""

        result = {
            "found": True,
            "status": "found",
            "message": f"Yes! Found {len(papers)} paper{'s' if len(papers) != 1 else ''} for {subj_label}{suffix}.",
            "papers": papers,
            "upload_url": "/user-upload",
        }
        _set_cached_query(epoch, canonical_key, result)
        return result

    primary_sub = selected_subjects[0]
    filters_desc = []
    if sem_mismatch_note and primary_sub.get("semester"):
        filters_desc.append(f"Sem {primary_sub['semester']}")
    elif entities["semester"]:
        filters_desc.append(f"Sem {entities['semester']}")
    if entities["year"]:
        filters_desc.append(str(entities["year"]))
    if entities["exam_type"]:
        filters_desc.append(entities["exam_type"])
    suffix = f" ({', '.join(filters_desc)})" if filters_desc else ""

    result = {
        "found": False,
        "status": "missing_paper",
        "message": f"No papers are uploaded yet for '{primary_sub['subject_name']}'{suffix}.\nHave a copy? You can upload it for review.",
        "papers": [],
        "upload_url": "/user-upload",
    }
    _set_cached_query(epoch, canonical_key, result)
    return result
