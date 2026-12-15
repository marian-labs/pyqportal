import re
import uuid

import psycopg2
from flask import flash, jsonify, redirect, render_template, request, session, url_for
from flask_limiter.util import get_remote_address
from limits import parse as parse_rate_limit
from werkzeug.utils import secure_filename

import config
from extensions import get_user_rate_limit_key, limiter
from models import (
    check_duplicate_paper,
    clear_departments_cache,
    get_db,
    get_department_id_by_name_or_slug,
    get_departments,
    get_departments_dict,
    get_subjects,
    return_db,
)
from services import (
    delete_paper_file,
    delete_staging_file,
    get_paper_url,
    is_local_storage,
    save_paper_bytes,
    save_staging_bytes,
)
from utils import (
    admin_required,
    allowed_file,
    is_api_request,
    is_valid_pdf_bytes,
    login_required,
    now_ist,
    read_pdf_upload_bounded,
    validate_course_type_semester,
)


_USER_UPLOAD_RATE_LIMIT = "20 per hour"
_USER_UPLOAD_RATE_ITEM = parse_rate_limit(_USER_UPLOAD_RATE_LIMIT)

_EXAM_TYPES_BY_STREAM = {
    "5year": {"CA1": "CA-1", "CA2": "CA-2", "CA3": "CA-3", "SEMFINAL": "SEM-Final"},
    "FYUGP": {"SEAI": "SEA I", "SEAII": "SEA II", "ISA": "ISA"},
}


def _sanitize_pdf_filename(raw_filename, max_len=120):
    cleaned = secure_filename(raw_filename or "")
    if not cleaned:
        return "question_paper.pdf"
    if not cleaned.lower().endswith(".pdf"):
        cleaned = f"{cleaned}.pdf"
    if len(cleaned) <= max_len:
        return cleaned
    stem = cleaned[:-4][: max(1, max_len - 4)].rstrip("._-") or "question_paper"
    return f"{stem}.pdf"


def _parse_paper_year(raw_year):
    text = str(raw_year or "").strip()
    if not text:
        raise ValueError("Year is required")
    year_int = int(text.split("-", 1)[0].strip()) if "-" in text else int(text)
    max_allowed_year = max(config.MIN_PAPER_YEAR, now_ist().year + 1)
    if year_int < 2000 or year_int > max_allowed_year:
        raise ValueError(f"Year must be between 2000 and {max_allowed_year}")
    return year_int


def _canonicalize_exam_type(raw_exam_type, stream):
    norm_key = re.sub(r"[^A-Za-z0-9]", "", str(raw_exam_type or "")).upper()
    allowed_map = _EXAM_TYPES_BY_STREAM.get("5year" if stream == "5year" else "FYUGP")
    return allowed_map.get(norm_key)


def _validate_upload_subject_and_context(subject_id, raw_exam_type, form_data):
    """Verify subject exists, department is active, stream/exam_type match, and form fields weren't tampered."""
    conn_v = None
    cur_v = None
    try:
        conn_v = get_db()
        cur_v = conn_v.cursor()
        cur_v.execute(
            """
            SELECT s.subject_id, s.subject_name, s.department, s.semester,
                   COALESCE(s.course_type, 'CORE'), COALESCE(d.is_active, true),
                   COALESCE(d.stream, 'FYUGP')
            FROM subjects s
            LEFT JOIN departments d ON d.department_id = s.department_id
            WHERE s.subject_id = %s
            """,
            (subject_id,),
        )
        row = cur_v.fetchone()
    except Exception:
        return None, "Service temporarily unavailable. Please try again."
    finally:
        if cur_v:
            cur_v.close()
        if conn_v:
            return_db(conn_v)

    if not row:
        return None, "Subject not found."

    _, subject_name, subj_dept, subj_sem, subj_ctype, dept_active, dept_stream = row
    if not dept_active:
        return None, "This department is currently inactive."

    sem_err = validate_course_type_semester(subj_ctype, subj_sem)
    if sem_err:
        return None, sem_err

    submitted_dept = " ".join(str(form_data.get("department") or "").split())
    if submitted_dept and submitted_dept.lower() != str(subj_dept or "").strip().lower():
        return None, "Selected subject does not belong to the selected department."

    submitted_sem_raw = str(form_data.get("semester") or "").strip()
    if submitted_sem_raw:
        try:
            if int(submitted_sem_raw) != int(subj_sem):
                return None, "Selected subject does not belong to the selected semester."
        except (TypeError, ValueError):
            return None, "Invalid semester."

    submitted_ctype = str(form_data.get("course_type") or "").strip().upper()
    if submitted_ctype and submitted_ctype != str(subj_ctype or "CORE").strip().upper():
        return None, "Selected subject does not match the selected course type."

    eff_stream = "FYUGP" if (subj_ctype in ("AEC", "MDC", "VAC") or str(subj_dept).strip() == "General") else dept_stream
    canonical_exam = _canonicalize_exam_type(raw_exam_type, eff_stream)
    if not canonical_exam:
        return None, "Invalid exam type for this department."

    return {
        "subject_name": subject_name,
        "exam_type": canonical_exam,
    }, None


def _get_user_upload_quota():
    """Return remaining student upload quota for the active rate-limit window."""
    limit_val = _USER_UPLOAD_RATE_ITEM.amount
    try:
        if limiter.limiter is not None:
            stats = limiter.limiter.get_window_stats(
                _USER_UPLOAD_RATE_ITEM,
                get_user_rate_limit_key(),
                "user_upload",
            )
            return {
                "limit": limit_val,
                "remaining": max(0, int(stats.remaining)),
                "reset_time": int(stats.reset_time),
            }
    except Exception:
        pass
    return {"limit": limit_val, "remaining": limit_val, "reset_time": None}


def _render_upload_response(
    template_name,
    *,
    is_ajax,
    error=None,
    success=False,
    status=None,
    extra=None,
    redirect_endpoint=None,
    flash_message=None,
):
    if is_ajax:
        payload = dict(extra or {})
        if error:
            payload["error"] = error
            return jsonify(payload), (status or 400)
        payload["success"] = True
        return jsonify(payload), 200
    if success and redirect_endpoint:
        if flash_message:
            flash(flash_message)
        return redirect(url_for(redirect_endpoint))
    departments_list = get_departments(active_only=True)
    depts_dict = get_departments_dict(departments_list)
    ctx = {
        "error": error,
        "subjects": get_subjects(),
        "departments": depts_dict,
        "departments_list": departments_list,
    }
    if template_name == "user_upload.html":
        ctx["success"] = success
    return render_template(template_name, **ctx)


def _validate_pdf_upload_post(*, include_pending: bool):
    subject_raw = (request.form.get("subject_id") or "").strip()
    year = (request.form.get("year") or "").strip()
    exam_type = " ".join((request.form.get("exam_type") or request.form.get("examType") or "").split())
    file = request.files.get("file")

    if not subject_raw:
        return None, ("Subject is required", 400, None)
    try:
        subject_id = int(subject_raw)
    except ValueError:
        return None, ("Invalid subject", 400, None)

    try:
        year_int = _parse_paper_year(year)
    except (ValueError, TypeError) as exc:
        return None, (f"Invalid year: {exc}", 400, None)

    if not file or not file.filename:
        return None, ("No file provided", 400, None)
    if not allowed_file(file.filename):
        return None, ("Only PDF files are allowed.", 400, None)

    if not exam_type:
        return None, ("Exam type is required", 400, None)
    if len(exam_type) > 32:
        return None, ("Invalid exam type", 400, None)

    ctx, ctx_err = _validate_upload_subject_and_context(subject_id, exam_type, request.form)
    if ctx_err:
        return None, (ctx_err, 400, None)

    dup_check = check_duplicate_paper(subject_id, year_int, ctx["exam_type"], include_pending=include_pending)
    if dup_check["is_duplicate"]:
        return None, (
            dup_check["message"],
            409,
            {"code": "DUPLICATE", "status": dup_check.get("status")},
        )

    file_bytes = read_pdf_upload_bounded(file, 5 * 1024 * 1024)
    if file_bytes is None:
        return None, ("File too large. Maximum PDF size is 5 MB.", 400, None)
    if not is_valid_pdf_bytes(file_bytes):
        return None, ("Invalid PDF file. Please upload a genuine PDF document.", 400, None)

    return {
        "subject_id": subject_id,
        "subject_name": ctx["subject_name"],
        "year_int": year_int,
        "exam_type": ctx["exam_type"],
        "file_bytes": file_bytes,
        "original_filename": _sanitize_pdf_filename(file.filename),
    }, None


def register_upload_routes(app):
    @app.route("/upload", methods=["GET", "POST"])
    @login_required
    @admin_required
    def upload_page():
        is_ajax = is_api_request()

        def render_result(error=None, success=False, status=None, extra=None):
            return _render_upload_response(
                "upload.html",
                is_ajax=is_ajax,
                error=error,
                success=success,
                status=status,
                extra=extra,
                redirect_endpoint="upload_page",
                flash_message="Question paper uploaded successfully.",
            )

        if request.args.get("success") == "1":
            flash("Question paper uploaded successfully.")

        if request.method == "POST":
            parsed, err = _validate_pdf_upload_post(include_pending=False)
            if err:
                return render_result(error=err[0], status=err[1], extra=err[2])
            subject_id = parsed["subject_id"]
            year_int = parsed["year_int"]
            subject_name = parsed["subject_name"]
            exam_type = parsed["exam_type"]
            file_bytes = parsed["file_bytes"]

            stored_public_id = None
            try:
                unique_name = f"{subject_id}/{year_int}/{uuid.uuid4()}.pdf"
                stored_public_id = save_paper_bytes(unique_name, file_bytes)
                file_url = get_paper_url(stored_public_id)
            except Exception:
                app.logger.exception("Upload storage failed")
                return render_result(error="Upload failed. Please try again.")

            original_filename = parsed["original_filename"]
            conn = None
            cur = None
            try:
                conn = get_db()
                cur = conn.cursor()
                cur.execute(
                    """
                    INSERT INTO question_papers
                    (subject_id, year, file_name, file_url, exam_type, public_id, file_size)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    RETURNING paper_id
                    """,
                    (subject_id, year_int, original_filename, file_url, exam_type, stored_public_id, len(file_bytes)),
                )
                new_paper_id = cur.fetchone()[0]
                if is_local_storage():
                    cur.execute(
                        "UPDATE question_papers SET file_url = %s WHERE paper_id = %s",
                        (f"/paper/{new_paper_id}/view", new_paper_id),
                    )
                conn.commit()
                clear_departments_cache()
            except psycopg2.IntegrityError:
                if conn:
                    conn.rollback()
                if stored_public_id:
                    try:
                        delete_paper_file(stored_public_id)
                    except Exception:
                        pass
                return render_result(
                    error="Already this paper is uploaded.",
                    status=409,
                    extra={"code": "DUPLICATE", "status": "approved"},
                )
            except Exception:
                if conn:
                    conn.rollback()
                if stored_public_id:
                    try:
                        delete_paper_file(stored_public_id)
                    except Exception:
                        pass
                app.logger.exception("Upload failed")
                return render_result(error="Upload failed. Please try again.", status=500)
            finally:
                if cur:
                    cur.close()
                if conn:
                    return_db(conn)

            return render_result(
                success=True,
                extra={
                    "paper": {
                        "paper_id": new_paper_id,
                        "subject_id": subject_id,
                        "subject_name": subject_name,
                        "year": year_int,
                        "exam_type": exam_type,
                        "file_name": original_filename,
                    }
                },
            )

        departments_list = get_departments(active_only=True)
        depts_dict = get_departments_dict(departments_list)
        return render_template(
            "upload.html",
            subjects=get_subjects(),
            departments=depts_dict,
            departments_list=departments_list,
        )

    @app.route("/api/check-paper-duplicate")
    @login_required
    @limiter.limit("120 per minute", key_func=get_user_rate_limit_key)
    def api_check_paper_duplicate():
        """Real-time check whether a paper with the given subject, year, and exam_type exists."""
        subject_raw = request.args.get("subject_id", "").strip()
        year_raw = request.args.get("year", "").strip()
        exam_type = (request.args.get("exam_type") or request.args.get("examType") or "").strip()

        if not subject_raw or not year_raw or not exam_type:
            return jsonify({"is_duplicate": False, "status": None, "message": ""})

        try:
            subject_id = int(subject_raw)
            year_int = int(str(year_raw).split("-", 1)[0].strip()) if "-" in str(year_raw) else int(year_raw)
            if not (2000 <= year_int <= 2100):
                return jsonify({"is_duplicate": False, "status": None, "message": ""})
        except (ValueError, TypeError):
            return jsonify({"is_duplicate": False, "status": None, "message": ""})

        include_pending = request.args.get("include_pending", "true").lower() in ("true", "1", "yes")
        try:
            result = check_duplicate_paper(subject_id, year_int, exam_type, include_pending=include_pending)
            return jsonify(result)
        except Exception:
            return jsonify({"is_duplicate": False, "status": None, "message": ""})

    @app.route("/api/request-subject", methods=["POST"])
    @login_required
    @limiter.limit("10 per hour", key_func=get_user_rate_limit_key)
    def api_request_subject():
        """Allow logged-in students to request a missing subject for admin review."""
        data = request.get_json(silent=True) or {}
        raw_name = " ".join(str(data.get("subject_name") or "").split())
        department = str(data.get("department") or "").strip()
        course_type = str(data.get("course_type") or "CORE").strip().upper()

        if len(raw_name) < 2 or len(raw_name) > 150:
            return jsonify({"error": "Subject name must be between 2 and 150 characters."}), 400
        if any(ord(c) < 32 or ord(c) == 127 for c in raw_name) or "<" in raw_name or ">" in raw_name:
            return jsonify({"error": "Subject name contains invalid characters."}), 400
        if course_type not in ("CORE", "AEC", "MDC", "VAC"):
            return jsonify({"error": "Invalid course type."}), 400
        try:
            semester = int(data.get("semester"))
            if not (1 <= semester <= 10):
                raise ValueError
        except (TypeError, ValueError):
            return jsonify({"error": "Valid semester is required."}), 400

        sem_err = validate_course_type_semester(course_type, semester)
        if sem_err:
            return jsonify({"error": sem_err}), 400

        conn = get_db()
        cur = conn.cursor()
        try:
            if course_type in ("AEC", "MDC", "VAC"):
                dept_name = "General"
                dept_id = None
                if department and department.lower() not in ("general", "common"):
                    cur.execute(
                        "SELECT department_id, COALESCE(stream, 'FYUGP'), COALESCE(allow_mdc_vac, true) FROM departments WHERE LOWER(name) = LOWER(%s) OR LOWER(slug) = LOWER(%s) LIMIT 1",
                        (department, department),
                    )
                    d_row = cur.fetchone()
                    if d_row:
                        if d_row[1] == "5year":
                            return jsonify({"error": f"{department} (5-year/PG) only permits CORE subjects."}), 400
                        if not d_row[2] and course_type in ("MDC", "VAC"):
                            return jsonify({"error": f"{department} does not offer {course_type} subjects."}), 400
            else:
                if not department or department.lower() in ("general", "common"):
                    return jsonify({"error": "CORE subjects must belong to a specific department."}), 400
                cur.execute(
                    "SELECT department_id, name, COALESCE(stream, 'FYUGP') FROM departments WHERE LOWER(name) = LOWER(%s) OR LOWER(slug) = LOWER(%s) LIMIT 1",
                    (department, department),
                )
                d_row = cur.fetchone()
                if not d_row:
                    return jsonify({"error": "Selected department was not found."}), 400
                dept_id, canonical_dept_name, dept_stream = d_row
                max_sem = 10 if dept_stream == "5year" else 8
                if semester > max_sem:
                    return jsonify({"error": f"Semester {semester} is not valid for {canonical_dept_name}."}), 400
                dept_name = canonical_dept_name
            if dept_name == "General":
                cur.execute(
                    """
                    SELECT subject_id, subject_name FROM subjects
                    WHERE LOWER(TRIM(subject_name)) = LOWER(%s)
                      AND semester = %s
                      AND COALESCE(course_type, 'CORE') = %s
                    LIMIT 1
                    """,
                    (raw_name, semester, course_type),
                )
            else:
                cur.execute(
                    """
                    SELECT subject_id, subject_name FROM subjects
                    WHERE LOWER(TRIM(subject_name)) = LOWER(%s)
                      AND semester = %s
                      AND (department_id = %s OR LOWER(department) = LOWER(%s))
                      AND COALESCE(course_type, 'CORE') = %s
                    LIMIT 1
                    """,
                    (raw_name, semester, dept_id, dept_name, course_type),
                )
            existing = cur.fetchone()
            if existing:
                return jsonify({
                    "error": f'"{existing[1]}" already exists for Semester {semester}.',
                    "existing_subject_id": existing[0],
                    "existing_subject_name": existing[1],
                }), 409

            cur.execute(
                """
                SELECT id FROM pending_subjects
                WHERE status = 'pending'
                  AND LOWER(TRIM(subject_name)) = LOWER(%s)
                  AND semester = %s
                  AND COALESCE(course_type, 'CORE') = %s
                  AND (
                        (department_id IS NOT NULL AND department_id = %s)
                     OR LOWER(department) = LOWER(%s)
                  )
                LIMIT 1
                """,
                (raw_name, semester, course_type, dept_id, dept_name),
            )
            if cur.fetchone():
                return jsonify({
                    "error": "This subject has already been requested and is awaiting admin review."
                }), 409

            cur.execute(
                """
                INSERT INTO pending_subjects (subject_name, department, department_id, semester, course_type, user_id)
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (raw_name, dept_name, dept_id, semester, course_type, session.get("user_id")),
            )
            req_id = cur.fetchone()[0]
            conn.commit()
            return jsonify({
                "id": req_id,
                "message": "Subject request submitted for admin review.",
            }), 201
        except Exception:
            conn.rollback()
            app.logger.exception("Subject request failed")
            return jsonify({"error": "Failed to submit subject request. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/api/upload-quota")
    @login_required
    def api_upload_quota():
        """Return remaining hourly student upload quota for pre-flight batch validation."""
        return jsonify(_get_user_upload_quota())

    @app.route("/user-upload", methods=["GET", "POST"])
    @login_required
    @limiter.limit(_USER_UPLOAD_RATE_LIMIT, methods=["POST"], key_func=get_user_rate_limit_key)
    def user_upload():
        is_ajax = is_api_request()

        def render_result(error=None, success=False, status=None, extra=None):
            return _render_upload_response(
                "user_upload.html",
                is_ajax=is_ajax,
                error=error,
                success=success,
                status=status,
                extra=extra,
            )

        if request.method == "POST":
            parsed, err = _validate_pdf_upload_post(include_pending=True)
            if err:
                return render_result(error=err[0], status=err[1], extra=err[2])
            subject_id = parsed["subject_id"]
            year_int = parsed["year_int"]
            subject_name = parsed["subject_name"]
            exam_type = parsed["exam_type"]
            file_bytes = parsed["file_bytes"]
            original_filename = parsed["original_filename"]

            staging_path = f"pending/{subject_id}/{year_int}/{uuid.uuid4()}.pdf"
            try:
                staging_path = save_staging_bytes(staging_path, file_bytes)
            except Exception:
                app.logger.exception("Staging upload failed")
                return render_result(error="Upload failed. Please try again.")

            conn = None
            cur = None
            try:
                conn = get_db()
                cur = conn.cursor()
                submitted_by_ip = get_remote_address()
                user_id = session.get("user_id")
                cur.execute(
                    """
                    INSERT INTO pending_papers
                    (subject_id, year, exam_type, file_name, staging_path, submitted_by_ip, file_size, user_id)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING id
                    """,
                    (subject_id, year_int, exam_type, original_filename, staging_path, submitted_by_ip, len(file_bytes), user_id),
                )
                pending_id = cur.fetchone()[0]
                conn.commit()
                return render_result(
                    success=True,
                    extra={
                        "paper": {
                            "pending_id": pending_id,
                            "subject_id": subject_id,
                            "subject_name": subject_name,
                            "year": year_int,
                            "exam_type": exam_type,
                            "file_name": original_filename,
                        },
                        "quota": _get_user_upload_quota(),
                    },
                )
            except psycopg2.IntegrityError:
                if conn:
                    conn.rollback()
                try:
                    delete_staging_file(staging_path)
                except Exception:
                    pass
                return render_result(
                    error="This paper is already queued for review.",
                    status=409,
                    extra={"code": "DUPLICATE", "status": "pending"},
                )
            except Exception:
                app.logger.exception("Failed to save pending record")
                if conn:
                    conn.rollback()
                try:
                    delete_staging_file(staging_path)
                except Exception:
                    pass
                return render_result(error="Submission failed. Please try again.", status=500)
            finally:
                if cur:
                    cur.close()
                if conn:
                    return_db(conn)

        show_success = request.args.get("success") == "1"
        departments_list = get_departments(active_only=True)
        depts_dict = get_departments_dict(departments_list)
        return render_template(
            "user_upload.html",
            success=show_success,
            subjects=get_subjects(),
            departments=depts_dict,
            departments_list=departments_list,
        )
