import time
from models.db import get_db, return_db

_DEPARTMENTS_CACHE = {}
_DEPARTMENT_PAPERS_CACHE = {}
_CACHE_TTL = 300
_CACHE_EPOCH = 0


def get_cache_epoch():
    return _CACHE_EPOCH


def clear_departments_cache():
    global _CACHE_EPOCH
    _CACHE_EPOCH += 1
    _DEPARTMENTS_CACHE.clear()
    _DEPARTMENT_PAPERS_CACHE.clear()


def get_departments(active_only=True):
    now = time.time()
    cache_entry = _DEPARTMENTS_CACHE.get(active_only)
    if cache_entry and (now - cache_entry["timestamp"]) < _CACHE_TTL:
        return cache_entry["data"]

    conn = get_db()
    cur = conn.cursor()
    try:
        query = """
            SELECT d.department_id, d.slug, d.name, d.code, d.description, d.is_active, d.display_order,
                   d.stream, COALESCE(d.folder_color, '#3b82f6') AS folder_color, COUNT(DISTINCT q.paper_id) as paper_count
            FROM departments d
            LEFT JOIN (
                SELECT q.paper_id, s.department_id, COALESCE(s.course_type, 'CORE') as course_type, s.semester
                FROM question_papers q
                JOIN subjects s ON q.subject_id = s.subject_id
            ) q ON (
                (q.course_type = 'CORE' AND q.department_id = d.department_id)
                OR (
                    COALESCE(d.stream, 'FYUGP') = 'FYUGP' AND (
                        (q.course_type = 'AEC' AND q.semester IN (1, 2))
                        OR (COALESCE(d.allow_mdc_vac, true) = true AND q.course_type = 'MDC' AND q.semester IN (1, 2))
                        OR (COALESCE(d.allow_mdc_vac, true) = true AND q.course_type = 'VAC' AND q.semester IN (3, 4))
                    )
                )
            )
            WHERE (%s = false OR d.is_active = true)
            GROUP BY d.department_id, d.slug, d.name, d.code, d.description, d.is_active, d.display_order, d.stream, d.folder_color
            ORDER BY d.display_order ASC, d.name ASC;
        """
        cur.execute(query, (active_only,))
        rows = cur.fetchall()
        result = [
            {
                "id": r[0],
                "slug": r[1],
                "name": r[2],
                "code": r[3] or r[2],
                "description": r[4] or "",
                "is_active": r[5],
                "display_order": r[6],
                "stream": r[7] or "FYUGP",
                "folder_color": r[8] or "#3b82f6",
                "paper_count": r[9] or 0,
            }
            for r in rows
        ]
        _DEPARTMENTS_CACHE[active_only] = {"data": result, "timestamp": now}
        return result
    except Exception:
        return cache_entry["data"] if cache_entry else []
    finally:
        cur.close()
        return_db(conn)


def get_department_by_slug(slug):
    if not slug:
        return None
    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT department_id, slug, name, code, description, is_active, display_order, stream,
                   COALESCE(allow_mdc_vac, true), COALESCE(folder_color, '#3b82f6')
            FROM departments
            WHERE LOWER(slug) = LOWER(%s);
        """, (slug,))
        row = cur.fetchone()
        if not row:
            return None
        return {
            "id": row[0],
            "slug": row[1],
            "name": row[2],
            "code": row[3] or row[2],
            "description": row[4] or "",
            "is_active": row[5],
            "display_order": row[6],
            "stream": row[7] or "FYUGP",
            "allow_mdc_vac": row[8],
            "folder_color": row[9] or "#3b82f6",
        }
    finally:
        cur.close()
        return_db(conn)


def get_departments_dict(departments_list=None):
    depts = departments_list if departments_list is not None else get_departments(active_only=False)
    if not depts:
        return {}
    return {d["slug"]: d["name"] for d in depts}


def is_valid_department(name):
    if not name:
        return False
    name_str = str(name).strip()
    if name_str.lower() in ('general', 'common'):
        return True
    dept_dict = get_departments_dict()
    return (
        name_str in dept_dict.values()
        or name_str in dept_dict.keys()
        or name_str.lower() in [k.lower() for k in dept_dict.keys()]
        or name_str.lower() in [v.lower() for v in dept_dict.values()]
    )


def get_department_id_by_name_or_slug(dept_input):
    if not dept_input:
        return None
    dept_input_lower = str(dept_input).strip().lower()
    if dept_input_lower in ('general', 'common'):
        return None
    depts = get_departments(active_only=False)
    for d in depts:
        if d["slug"].lower() == dept_input_lower or d["name"].lower() == dept_input_lower or (d.get("code") and d["code"].lower() == dept_input_lower):
            return d["id"]
    return None
