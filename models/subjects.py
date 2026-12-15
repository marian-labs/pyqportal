from models.db import get_db, return_db


def get_subjects(department=None):
    conn = get_db()
    cur = conn.cursor()
    try:
        if department:
            dept_clean = str(department).strip().lower()
            if dept_clean in ('general', 'common'):
                cur.execute(
                    """
                    SELECT s.subject_id, s.subject_name, s.semester, 'General' as department,
                           COALESCE(s.course_type, 'CORE') as course_type
                    FROM subjects s
                    WHERE s.course_type IN ('AEC', 'MDC', 'VAC')
                    ORDER BY s.semester, s.subject_name
                    """
                )
            else:
                cur.execute(
                    """
                    SELECT s.subject_id, s.subject_name, s.semester,
                           COALESCE(d.name, s.department) as department,
                           COALESCE(s.course_type, 'CORE') as course_type
                    FROM subjects s
                    LEFT JOIN departments d ON s.department_id = d.department_id
                    WHERE LOWER(d.slug) = LOWER(%s) OR LOWER(s.department) = LOWER(%s)
                    ORDER BY s.semester, s.subject_name
                    """,
                    (department, department),
                )
        else:
            cur.execute(
                """
                SELECT s.subject_id, s.subject_name, s.semester,
                       COALESCE(d.name, s.department) as department,
                       COALESCE(s.course_type, 'CORE') as course_type
                FROM subjects s
                LEFT JOIN departments d ON s.department_id = d.department_id
                ORDER BY s.semester, s.subject_name
                """
            )
        rows = cur.fetchall()
        return [
            {
                "subject_id": r[0],
                "subject_name": r[1],
                "semester": r[2],
                "department": r[3],
                "course_type": r[4] or "CORE",
            }
            for r in rows
        ]
    finally:
        cur.close()
        return_db(conn)
