import time
from models.db import get_db, return_db
from models.departments import (
    _DEPARTMENT_PAPERS_CACHE,
    _CACHE_TTL,
    get_department_by_slug,
)


def get_department_papers_and_subjects(department_slug):
    if not department_slug:
        return [], []
    key = str(department_slug).strip().lower()
    now = time.time()
    cache_entry = _DEPARTMENT_PAPERS_CACHE.get(key)
    if cache_entry and (now - cache_entry["timestamp"]) < _CACHE_TTL and "subjects" in cache_entry:
        return cache_entry["papers"], cache_entry["subjects"]

    dept = get_department_by_slug(key)
    dept_id = dept["id"] if dept else None
    dept_stream = dept["stream"] if dept else "FYUGP"
    allow_mdc_vac = dept.get("allow_mdc_vac", True) if dept else True

    conn = get_db()
    cur = conn.cursor()
    papers = []
    subjects = []
    try:
        cur.execute(
            """
            SELECT s.subject_name, s.semester, q.year, q.file_url, q.exam_type, q.paper_id,
                   COALESCE(s.course_type, 'CORE') as course_type,
                   COALESCE(s.department, 'General') as department,
                   CASE WHEN q.ai_analysis IS NOT NULL THEN true ELSE false END as is_analysed
            FROM question_papers q
            JOIN subjects s ON q.subject_id = s.subject_id
            WHERE (
                (s.department_id = %s AND COALESCE(s.course_type, 'CORE') = 'CORE')
                OR (
                    %s = 'FYUGP' AND (
                        (s.course_type = 'AEC' AND s.semester IN (1, 2))
                        OR (%s = true AND s.course_type = 'MDC' AND s.semester IN (1, 2))
                        OR (%s = true AND s.course_type = 'VAC' AND s.semester IN (3, 4))
                    )
                )
            )
            ORDER BY s.subject_name ASC, q.year DESC
            """,
            (dept_id, dept_stream, allow_mdc_vac, allow_mdc_vac),
        )
        rows = cur.fetchall()
        for subject_name, semester, year, file_url, exam_type, paper_id, course_type, dept_name, is_analysed in rows:
            papers.append({
                "subject": subject_name,
                "year": year,
                "semester": semester,
                "department": dept_name or "",
                "course_type": course_type or "CORE",
                "examType": exam_type or "—",
                "file_url": f"/paper/{paper_id}/view",
                "download_url": f"/paper/{paper_id}/download",
                "paper_id": paper_id,
                "is_analysed": is_analysed,
            })

        cur.execute(
            """
            SELECT s.subject_id, s.subject_name, s.semester,
                   COALESCE(s.department, 'General') as department,
                   COALESCE(s.course_type, 'CORE') as course_type
            FROM subjects s
            WHERE (
                (s.department_id = %s AND COALESCE(s.course_type, 'CORE') = 'CORE')
                OR (
                    %s = 'FYUGP' AND (
                        (s.course_type = 'AEC' AND s.semester IN (1, 2))
                        OR (%s = true AND s.course_type = 'MDC' AND s.semester IN (1, 2))
                        OR (%s = true AND s.course_type = 'VAC' AND s.semester IN (3, 4))
                    )
                )
            )
            ORDER BY s.semester, s.subject_name
            """,
            (dept_id, dept_stream, allow_mdc_vac, allow_mdc_vac),
        )
        sub_rows = cur.fetchall()
        subjects = [
            {
                "subject_id": r[0],
                "subject_name": r[1],
                "semester": r[2],
                "department": r[3],
                "course_type": r[4] or "CORE",
            }
            for r in sub_rows
        ]
        _DEPARTMENT_PAPERS_CACHE[key] = {"papers": papers, "subjects": subjects, "timestamp": now}
        return papers, subjects
    finally:
        cur.close()
        return_db(conn)


def check_duplicate_paper(subject_id, year, exam_type, include_pending=True, exclude_pending_id=None, exclude_paper_id=None):
    """
    Checks if a paper already exists for the given subject_id, year, and exam_type
    in a single round-trip query.
    """
    if not subject_id or not year or not exam_type:
        return {"is_duplicate": False, "status": None, "message": ""}

    clean_exam_type = str(exam_type).strip()
    if not clean_exam_type:
        return {"is_duplicate": False, "status": None, "message": ""}

    conn = get_db()
    cur = conn.cursor()
    try:
        if include_pending:
            cur.execute(
                """
                SELECT status FROM (
                    SELECT 'approved' AS status, 1 AS priority
                    FROM question_papers
                    WHERE subject_id = %s
                      AND year = %s
                      AND LOWER(TRIM(exam_type)) = LOWER(TRIM(%s))
                      AND (%s IS NULL OR paper_id <> %s)
                    UNION ALL
                    SELECT 'pending' AS status, 2 AS priority
                    FROM pending_papers
                    WHERE subject_id = %s
                      AND year = %s
                      AND LOWER(TRIM(exam_type)) = LOWER(TRIM(%s))
                      AND status IN ('pending', 'processing')
                      AND (%s IS NULL OR id <> %s)
                ) AS dup
                ORDER BY priority ASC
                LIMIT 1;
                """,
                (
                    subject_id, year, clean_exam_type,
                    exclude_paper_id, exclude_paper_id,
                    subject_id, year, clean_exam_type,
                    exclude_pending_id, exclude_pending_id,
                ),
            )
        else:
            cur.execute(
                """
                SELECT 'approved' AS status
                FROM question_papers
                WHERE subject_id = %s
                  AND year = %s
                  AND LOWER(TRIM(exam_type)) = LOWER(TRIM(%s))
                  AND (%s IS NULL OR paper_id <> %s)
                LIMIT 1;
                """,
                (subject_id, year, clean_exam_type, exclude_paper_id, exclude_paper_id),
            )

        row = cur.fetchone()
        if row:
            dup_status = row[0]
            if dup_status == "approved":
                return {
                    "is_duplicate": True,
                    "status": "approved",
                    "message": "Already this paper is uploaded.",
                }
            return {
                "is_duplicate": True,
                "status": "pending",
                "message": "Already this paper is uploaded and pending review.",
            }

        return {"is_duplicate": False, "status": None, "message": ""}
    finally:
        cur.close()
        return_db(conn)


def search_papers(query_text, department_slug=None, limit=30):
    """
    Fast typo-tolerant search across subjects and question papers using
    PostgreSQL pg_trgm GIN indexes.
    """
    q = (query_text or "").strip()
    if not q or len(q) < 2:
        return []

    limit = max(1, min(int(limit or 30), 100))
    dept_slug = department_slug.strip().lower() if department_slug else None
    dept = get_department_by_slug(dept_slug) if dept_slug else None
    if dept_slug and not dept:
        return []
    dept_id = dept["id"] if dept else None
    dept_stream = dept["stream"] if dept else "FYUGP"
    allow_mdc_vac = dept.get("allow_mdc_vac", True) if dept else True

    conn = get_db()
    cur = conn.cursor()
    try:
        q_like = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        cur.execute(
            """
            SELECT q.paper_id, s.subject_name, s.semester, q.year, q.exam_type,
                   COALESCE(s.course_type, 'CORE') AS course_type,
                   COALESCE(d.slug, '') AS department_slug,
                   COALESCE(d.name, s.department, 'General') AS department_name,
                   GREATEST(
                       similarity(s.subject_name, %s),
                       similarity(COALESCE(q.exam_type, ''), %s)
                   ) AS score
            FROM question_papers q
            JOIN subjects s ON q.subject_id = s.subject_id
            LEFT JOIN departments d ON s.department_id = d.department_id
            WHERE (
                s.subject_name %% %s
                OR s.subject_name ILIKE %s ESCAPE '\\'
                OR COALESCE(q.exam_type, '') ILIKE %s ESCAPE '\\'
                OR CAST(q.year AS TEXT) = %s
            )
            AND (
                %s IS NULL
                OR (s.department_id = %s AND COALESCE(s.course_type, 'CORE') = 'CORE')
                OR (
                    %s = 'FYUGP' AND (
                        (s.course_type = 'AEC' AND s.semester IN (1, 2))
                        OR (%s = true AND s.course_type = 'MDC' AND s.semester IN (1, 2))
                        OR (%s = true AND s.course_type = 'VAC' AND s.semester IN (3, 4))
                    )
                )
            )
            ORDER BY score DESC, q.year DESC, s.subject_name ASC
            LIMIT %s;
            """,
            (
                q, q, q, f"%{q_like}%", f"%{q_like}%", q,
                dept_slug, dept_id, dept_stream, allow_mdc_vac, allow_mdc_vac,
                limit,
            ),
        )
        rows = cur.fetchall()
        return [
            {
                "paper_id": r[0],
                "subject": r[1],
                "semester": r[2],
                "year": r[3],
                "examType": r[4] or "—",
                "course_type": r[5],
                "department_slug": r[6],
                "department": r[7],
                "file_url": f"/paper/{r[0]}/view",
                "download_url": f"/paper/{r[0]}/download",
            }
            for r in rows
        ]
    finally:
        cur.close()
        return_db(conn)
