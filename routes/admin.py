from concurrent.futures import ThreadPoolExecutor
import hashlib
import hmac
import os
import re
import threading
import time
import zlib

import requests
from flask import abort, flash, jsonify, redirect, render_template, request, send_file, session, url_for
import psycopg2
from psycopg2.extras import execute_values

import config
from extensions import get_user_rate_limit_key, limiter, staging_supabase
from models import (
    check_duplicate_paper,
    clear_departments_cache,
    get_db,
    get_department_id_by_name_or_slug,
    get_departments,
    get_departments_dict,
    is_valid_department,
    return_db,
)
from services import (
    delete_paper_file,
    delete_staging_file,
    get_approval_task,
    get_local_paper_abs_path,
    get_local_staging_abs_path,
    is_local_storage,
    pop_approval_task,
    run_approval_background,
    set_approval_task,
)
from utils import admin_required, format_file_size, login_required, to_ist_iso, validate_course_type_semester


_ADMIN_DELETE_SUDO_TTL = 900  # 15 minutes
_PIN_MAX_FAILURES = 5
_PIN_LOCKOUT_SECONDS = 900  # 15 minutes
_pin_lock = threading.Lock()
_pin_failures = {}


def _is_admin_delete_unlocked():
    unlocked_until = session.get("admin_delete_unlocked_until")
    if not isinstance(unlocked_until, (int, float)):
        return False
    if session.get("admin_delete_uid") != session.get("user_id"):
        return False
    if session.get("admin_delete_tv") != session.get("token_version"):
        return False
    return time.time() < float(unlocked_until)


def _require_admin_delete_sudo():
    if not config.ADMIN_DELETE_PIN:
        return (
            jsonify({
                "error": "Admin delete security PIN is not configured on the server.",
                "code": "PIN_NOT_CONFIGURED",
            }),
            503,
        )
    if not _is_admin_delete_unlocked():
        return (
            jsonify({
                "error": "Security PIN required to delete items.",
                "code": "PIN_REQUIRED",
            }),
            403,
        )
    return None


def register_admin_routes(app, pdf_cache_dir):
    @app.route("/admin/api/verify-delete-pin", methods=["POST"])
    @login_required
    @admin_required
    @limiter.limit("5 per 15 minutes", key_func=get_user_rate_limit_key)
    def verify_admin_delete_pin():
        expected_pin = config.ADMIN_DELETE_PIN
        if not expected_pin:
            return jsonify({
                "error": "Admin delete security PIN is not configured on the server.",
                "code": "PIN_NOT_CONFIGURED",
            }), 503

        uid = session.get("user_id")
        now = time.time()
        with _pin_lock:
            entry = _pin_failures.get(uid)
            if entry and entry.get("locked_until", 0) > now:
                mins_left = max(1, int((entry["locked_until"] - now + 59) // 60))
                return jsonify({
                    "error": f"Too many incorrect PIN attempts. Try again in {mins_left} minute(s).",
                    "code": "PIN_LOCKED",
                }), 429

        data = request.get_json(silent=True) or {}
        submitted_pin = str(data.get("pin") or "").strip()
        if not submitted_pin or len(submitted_pin) > 128:
            return jsonify({"error": "Please enter your security PIN.", "code": "PIN_REQUIRED"}), 400

        matched = hmac.compare_digest(
            hashlib.sha256(submitted_pin.encode("utf-8")).digest(),
            hashlib.sha256(expected_pin.encode("utf-8")).digest(),
        )
        if not matched:
            with _pin_lock:
                entry = _pin_failures.get(uid) or {"count": 0, "locked_until": 0.0}
                if entry.get("locked_until", 0) <= now and entry.get("count", 0) >= _PIN_MAX_FAILURES:
                    entry = {"count": 0, "locked_until": 0.0}
                entry["count"] = int(entry.get("count", 0)) + 1
                if entry["count"] >= _PIN_MAX_FAILURES:
                    entry["locked_until"] = now + _PIN_LOCKOUT_SECONDS
                _pin_failures[uid] = entry
                attempts_left = max(0, _PIN_MAX_FAILURES - entry["count"])
                locked = entry["locked_until"] > now

            if locked:
                return jsonify({
                    "error": "Too many incorrect PIN attempts. Locked for 15 minutes.",
                    "code": "PIN_LOCKED",
                }), 429
            return jsonify({
                "error": f"Incorrect security PIN ({attempts_left} attempt(s) remaining).",
                "code": "INVALID_PIN",
                "attempts_remaining": attempts_left,
            }), 401

        with _pin_lock:
            _pin_failures.pop(uid, None)

        unlocked_until = int(now) + _ADMIN_DELETE_SUDO_TTL
        session["admin_delete_unlocked_until"] = unlocked_until
        session["admin_delete_uid"] = uid
        session["admin_delete_tv"] = session.get("token_version")
        return jsonify({
            "verified": True,
            "unlocked_until": unlocked_until,
            "ttl_seconds": _ADMIN_DELETE_SUDO_TTL,
        }), 200
    @app.route("/admin/api/pending", methods=["GET"])
    @login_required
    @admin_required
    def admin_get_pending():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT p.id, s.subject_name, s.semester, p.year, p.exam_type,
                       p.file_name, p.staging_path, p.submitted_by_ip,
                       p.submitted_at, p.status, p.file_size,
                       u.name, u.email, u.username
                FROM pending_papers p
                LEFT JOIN subjects s ON p.subject_id = s.subject_id
                LEFT JOIN users u ON p.user_id = u.user_id
                WHERE p.status IN ('pending', 'processing')
                ORDER BY p.submitted_at DESC
                """
            )
            rows = cur.fetchall()
            results = []
            pending_size_updates = []

            missing_size_dirs = {}
            for r in rows:
                staging_path = r[6]
                file_size_bytes = r[10]
                if (file_size_bytes is None or file_size_bytes == 0) and staging_path and not is_local_storage():
                    dir_path = os.path.dirname(staging_path)
                    missing_size_dirs.setdefault(dir_path, set()).add(os.path.basename(staging_path))

            dir_size_lookup = {}
            if staging_supabase is not None:
                for dir_path in missing_size_dirs:
                    try:
                        res = staging_supabase.storage.from_(config.STAGING_BUCKET).list(dir_path)
                        for item in res or []:
                            fname = item.get("name")
                            size_val = (item.get("metadata") or {}).get("size") or item.get("size")
                            if fname and size_val:
                                dir_size_lookup[(dir_path, fname)] = int(size_val)
                    except Exception as e:
                        app.logger.warning(f"Could not batch list staging dir '{dir_path}': {e}")

            signed_url_map = {}
            if not is_local_storage() and staging_supabase is not None:
                paths_to_sign = list({r[6] for r in rows if r[6]})
                if paths_to_sign:
                    try:
                        batch_signed = staging_supabase.storage.from_(config.STAGING_BUCKET).create_signed_urls(
                            paths_to_sign, 3600
                        )
                        for entry in batch_signed or []:
                            path_key = entry.get("path")
                            url_val = entry.get("signedURL") or entry.get("signedUrl") or entry.get("signed_url") or ""
                            if path_key and url_val:
                                signed_url_map[path_key] = url_val
                    except Exception as e:
                        app.logger.warning(f"Batch create_signed_urls failed, falling back to per-item: {e}")
                        for sp in paths_to_sign:
                            try:
                                signed = staging_supabase.storage.from_(config.STAGING_BUCKET).create_signed_url(sp, 3600)
                                signed_url_map[sp] = signed.get("signedURL") or signed.get("signed_url", "")
                            except Exception:
                                signed_url_map[sp] = ""

            for r in rows:
                staging_path = r[6]
                file_size_bytes = r[10]
                uploader_name = r[11] or r[13] or (r[12].split("@")[0] if r[12] else None)
                uploader_email = r[12]

                if is_local_storage():
                    if (file_size_bytes is None or file_size_bytes == 0) and staging_path:
                        local_st = get_local_staging_abs_path(staging_path)
                        if local_st:
                            file_size_bytes = os.path.getsize(local_st)
                            pending_size_updates.append((file_size_bytes, r[0]))
                    preview_url = f"/admin/api/pending/{r[0]}/preview" if staging_path else ""
                else:
                    if (file_size_bytes is None or file_size_bytes == 0) and staging_path:
                        lookup_key = (os.path.dirname(staging_path), os.path.basename(staging_path))
                        if lookup_key in dir_size_lookup:
                            file_size_bytes = dir_size_lookup[lookup_key]
                            pending_size_updates.append((file_size_bytes, r[0]))
                    preview_url = signed_url_map.get(staging_path, "") if staging_path else ""

                results.append(
                    {
                        "id": r[0],
                        "subject_name": r[1],
                        "semester": r[2],
                        "year": r[3],
                        "exam_type": r[4],
                        "file_name": r[5],
                        "staging_path": staging_path,
                        "submitted_by_ip": r[7],
                        "submitted_at": to_ist_iso(r[8]),
                        "status": r[9],
                        "file_size": file_size_bytes,
                        "formatted_file_size": format_file_size(file_size_bytes),
                        "preview_url": preview_url,
                        "uploader_name": uploader_name,
                        "uploader_email": uploader_email,
                    }
                )

            if pending_size_updates:
                try:
                    cur.executemany("UPDATE pending_papers SET file_size = %s WHERE id = %s", pending_size_updates)
                    conn.commit()
                except Exception as e:
                    conn.rollback()
                    app.logger.warning(f"Failed to batch update pending_papers file_size: {e}")

            return jsonify(results)
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending/<int:pending_id>/approve", methods=["POST"])
    @login_required
    @admin_required
    def approve_pending(pending_id):
        task = get_approval_task(pending_id)
        if task and task.get("status") == "processing":
            return (
                jsonify(
                    {
                        "status": "processing",
                        "message": "This submission is already being processed in the background.",
                        "file_name": task.get("file_name"),
                        "pending_id": pending_id,
                    }
                ),
                200,
            )

        conn = get_db()
        cur = conn.cursor()
        claimed = False
        try:
            cur.execute(
                """
                SELECT p.subject_id, p.year, p.exam_type, p.file_name, p.staging_path, p.user_id, p.status
                FROM pending_papers p
                WHERE p.id = %s
                FOR UPDATE
                """,
                (pending_id,),
            )
            row = cur.fetchone()
            if not row:
                return jsonify({"error": "Pending paper not found"}), 404

            subject_id, year, exam_type, file_name, staging_path, submitter_user_id, current_status = row

            if current_status == "approved":
                return jsonify(
                    {
                        "status": "approved",
                        "message": "This submission is already approved.",
                        "file_name": file_name,
                        "pending_id": pending_id,
                    }
                ), 200
            if current_status == "rejected":
                return jsonify({"error": "This submission was already rejected."}), 409
            if current_status == "processing":
                if task and task.get("status") == "processing":
                    return jsonify(
                        {
                            "status": "processing",
                            "message": "This submission is already being processed in the background.",
                            "file_name": file_name,
                            "pending_id": pending_id,
                        }
                    ), 200
                cur.execute(
                    "SELECT paper_id FROM question_papers WHERE subject_id = %s AND year = %s AND exam_type = %s LIMIT 1",
                    (subject_id, year, exam_type),
                )
                if cur.fetchone():
                    cur.execute("UPDATE pending_papers SET status = 'approved' WHERE id = %s", (pending_id,))
                    conn.commit()
                    return jsonify(
                        {
                            "status": "approved",
                            "message": "This submission was already published.",
                            "file_name": file_name,
                            "pending_id": pending_id,
                        }
                    ), 200

            req_data = request.get_json(silent=True) or {}
            override_exam_type = req_data.get("exam_type")
            has_override = bool(override_exam_type and override_exam_type.strip())
            if has_override:
                exam_type = override_exam_type.strip()

            dup_check = check_duplicate_paper(
                subject_id, year, exam_type, include_pending=True, exclude_pending_id=pending_id
            )
            if dup_check["is_duplicate"]:
                msg = (
                    "Already this paper is uploaded and published."
                    if dup_check["status"] == "approved"
                    else "Another submission for this exact paper is already pending or processing."
                )
                return jsonify({"error": msg}), 400

            try:
                if has_override:
                    cur.execute("UPDATE pending_papers SET exam_type = %s WHERE id = %s", (exam_type, pending_id))
                cur.execute(
                    "UPDATE pending_papers SET status = 'processing' WHERE id = %s AND status IN ('pending', 'processing')",
                    (pending_id,),
                )
            except psycopg2.IntegrityError:
                conn.rollback()
                return jsonify({"error": "Another submission for this exact paper is already pending or processing."}), 409

            conn.commit()
            claimed = True

            set_approval_task(
                pending_id,
                {
                    "status": "processing",
                    "file_name": file_name,
                    "started_at": time.time(),
                    "message": "Compressing and publishing in background...",
                },
            )

            worker = threading.Thread(
                target=run_approval_background,
                args=(app, pending_id, subject_id, year, exam_type, file_name, staging_path, submitter_user_id),
                daemon=True,
            )
            worker.start()

            return jsonify(
                {
                    "status": "processing",
                    "message": "Approval started in background. Compressing and publishing...",
                    "file_name": file_name,
                    "pending_id": pending_id,
                }
            )
        except Exception:
            conn.rollback()
            if claimed:
                try:
                    cur.execute(
                        "UPDATE pending_papers SET status = 'pending' WHERE id = %s AND status = 'processing'",
                        (pending_id,),
                    )
                    conn.commit()
                except Exception:
                    pass
                pop_approval_task(pending_id)
            app.logger.exception("Approve start failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending/<int:pending_id>/status", methods=["GET"])
    @login_required
    @admin_required
    def get_pending_approval_status(pending_id):
        task = get_approval_task(pending_id)
        if task:
            return jsonify(task)

        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT status, file_name, file_size FROM pending_papers WHERE id = %s", (pending_id,))
            row = cur.fetchone()
            if not row:
                return jsonify({"error": "Pending submission not found"}), 404
            db_status, file_name, file_size = row
            client_status = "completed" if db_status == "approved" else db_status
            return jsonify(
                {
                    "status": client_status,
                    "db_status": db_status,
                    "file_name": file_name,
                    "formatted_compressed": format_file_size(file_size) if file_size else "—",
                    "message": f"Submission status is {db_status}",
                }
            )
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending/<int:pending_id>/preview", methods=["GET"])
    @login_required
    @admin_required
    def preview_pending_pdf(pending_id):
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT staging_path, file_name FROM pending_papers WHERE id = %s", (pending_id,))
            row = cur.fetchone()
            if not row or not row[0]:
                abort(404)
            staging_path, file_name = row[0], row[1] or "pending.pdf"
            local_abs = get_local_staging_abs_path(staging_path)
            if local_abs:
                return send_file(local_abs, mimetype="application/pdf", as_attachment=False, download_name=file_name)
            if staging_supabase is None:
                abort(404)
            signed = staging_supabase.storage.from_(config.STAGING_BUCKET).create_signed_url(staging_path, 300)
            url = signed.get("signedURL") or signed.get("signed_url")
            if not url:
                abort(404)
            return redirect(url)
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending/<int:pending_id>/reject", methods=["POST"])
    @login_required
    @admin_required
    def reject_pending(pending_id):
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                "SELECT status, staging_path FROM pending_papers WHERE id = %s FOR UPDATE",
                (pending_id,),
            )
            row = cur.fetchone()
            if not row:
                return jsonify({"error": "Not found"}), 404

            current_status, staging_path = row
            if current_status == "rejected":
                return jsonify({"message": "Already rejected.", "status": "rejected"}), 200
            if current_status == "approved":
                return jsonify({"error": "Cannot reject an already approved submission."}), 409
            if current_status == "processing":
                return jsonify({"error": "This submission is currently being approved."}), 409

            cur.execute("UPDATE pending_papers SET status = 'rejected' WHERE id = %s", (pending_id,))
            conn.commit()

            try:
                delete_staging_file(staging_path)
            except Exception:
                pass

            return jsonify({"message": "Rejected and removed.", "status": "rejected"})
        except Exception:
            conn.rollback()
            app.logger.exception("Reject pending failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending-subjects", methods=["GET"])
    @login_required
    @admin_required
    def admin_get_pending_subjects():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT ps.id, ps.subject_name, COALESCE(d.name, ps.department) as department,
                       ps.semester, ps.course_type, ps.submitted_at,
                       u.name, u.email
                FROM pending_subjects ps
                LEFT JOIN departments d ON ps.department_id = d.department_id
                LEFT JOIN users u ON ps.user_id = u.user_id
                WHERE ps.status = 'pending'
                ORDER BY ps.submitted_at DESC
                """
            )
            rows = cur.fetchall()
            return jsonify([
                {
                    "id": r[0],
                    "subject_name": r[1],
                    "department": r[2],
                    "semester": r[3],
                    "course_type": r[4] or "CORE",
                    "submitted_at": to_ist_iso(r[5]),
                    "submitted_by_name": r[6],
                    "submitted_by_email": r[7],
                }
                for r in rows
            ])
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending-subjects/<int:req_id>/approve", methods=["POST"])
    @login_required
    @admin_required
    def admin_approve_pending_subject(req_id):
        data = request.get_json(silent=True) or {}
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                "SELECT subject_name, department, department_id, semester, course_type, status, resolved_subject_id FROM pending_subjects WHERE id = %s FOR UPDATE",
                (req_id,),
            )
            row = cur.fetchone()
            if not row:
                return jsonify({"error": "Subject request not found."}), 404
            if row[5] == "approved":
                return jsonify({"message": "Subject already approved.", "subject_id": row[6]}), 200
            if row[5] == "rejected":
                return jsonify({"error": "Subject request was already rejected."}), 409
            if row[5] != "pending":
                return jsonify({"error": "Subject request has already been reviewed."}), 400

            subject_name = " ".join(str(data.get("subject_name") or row[0]).split())
            department = str(data.get("department") or row[1]).strip()
            course_type = str(data.get("course_type") or row[4] or "CORE").strip().upper()
            try:
                semester = int(data.get("semester") if data.get("semester") is not None else row[3])
            except (TypeError, ValueError):
                return jsonify({"error": "Invalid semester."}), 400

            if len(subject_name) < 2:
                return jsonify({"error": "Subject name is required."}), 400
            sem_err = validate_course_type_semester(course_type, semester)
            if sem_err:
                return jsonify({"error": sem_err}), 400

            if course_type in ("AEC", "MDC", "VAC"):
                dept_name = "General"
                dept_id = None
                if department and department.lower() not in ("general", "common"):
                    cur.execute(
                        "SELECT COALESCE(stream, 'FYUGP'), COALESCE(allow_mdc_vac, true) FROM departments WHERE LOWER(name) = LOWER(%s) OR LOWER(slug) = LOWER(%s) LIMIT 1",
                        (department, department),
                    )
                    d_row = cur.fetchone()
                    if d_row:
                        if d_row[0] == "5year":
                            return jsonify({"error": f"{department} (5-year/PG) only permits CORE subjects."}), 400
                        if not d_row[1] and course_type in ("MDC", "VAC"):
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
                    return jsonify({"error": f"Invalid department '{department}'."}), 400
                dept_id, canonical_dept_name, dept_stream = d_row
                max_sem = 10 if dept_stream == "5year" else 8
                if semester > max_sem:
                    return jsonify({"error": f"Semester {semester} is not valid for {canonical_dept_name}."}), 400
                dept_name = canonical_dept_name

            if dept_name == "General":
                cur.execute(
                    """
                    SELECT subject_id FROM subjects
                    WHERE LOWER(TRIM(subject_name)) = LOWER(%s)
                      AND semester = %s
                      AND COALESCE(course_type, 'CORE') = %s
                    LIMIT 1
                    """,
                    (subject_name, semester, course_type),
                )
            else:
                cur.execute(
                    """
                    SELECT subject_id FROM subjects
                    WHERE LOWER(TRIM(subject_name)) = LOWER(%s)
                      AND semester = %s
                      AND (department_id = %s OR LOWER(department) = LOWER(%s))
                      AND COALESCE(course_type, 'CORE') = %s
                    LIMIT 1
                    """,
                    (subject_name, semester, dept_id, dept_name, course_type),
                )
            existing = cur.fetchone()
            if existing:
                resolved_id = existing[0]
            else:
                cur.execute(
                    """
                    INSERT INTO subjects (subject_name, department, department_id, semester, course_type)
                    VALUES (%s, %s, %s, %s, %s)
                    RETURNING subject_id
                    """,
                    (subject_name, dept_name, dept_id, semester, course_type),
                )
                resolved_id = cur.fetchone()[0]

            cur.execute(
                """
                UPDATE pending_subjects
                SET status = 'approved',
                    resolved_subject_id = %s,
                    reviewed_at = NOW()
                WHERE id = %s
                """,
                (resolved_id, req_id),
            )
            conn.commit()
            clear_departments_cache()
            return jsonify({"message": "Subject approved and added.", "subject_id": resolved_id}), 200
        except Exception:
            conn.rollback()
            app.logger.exception("Approve pending subject failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/pending-subjects/<int:req_id>/reject", methods=["POST"])
    @login_required
    @admin_required
    def admin_reject_pending_subject(req_id):
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT status FROM pending_subjects WHERE id = %s FOR UPDATE", (req_id,))
            row = cur.fetchone()
            if not row:
                return jsonify({"error": "Pending subject request not found."}), 404
            if row[0] == "rejected":
                return jsonify({"message": "Subject request already rejected."}), 200
            if row[0] == "approved":
                return jsonify({"error": "Cannot reject an already approved subject request."}), 409

            cur.execute(
                "UPDATE pending_subjects SET status = 'rejected', reviewed_at = NOW() WHERE id = %s",
                (req_id,),
            )
            conn.commit()
            return jsonify({"message": "Subject request rejected."}), 200
        except Exception:
            conn.rollback()
            app.logger.exception("Reject pending subject failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin")
    @login_required
    @admin_required
    def admin_panel():
        departments_list = get_departments(active_only=False)
        return render_template(
            "admin.html",
            departments=get_departments_dict(departments_list),
            departments_list=departments_list,
            delete_pin_unlocked_until=(int(session.get("admin_delete_unlocked_until") or 0) if _is_admin_delete_unlocked() else 0),
        )

    @app.route("/admin/api/departments", methods=["GET"])
    @login_required
    @admin_required
    def admin_get_departments():
        return jsonify(get_departments(active_only=False))

    @app.route("/admin/api/departments", methods=["POST"])
    @login_required
    @admin_required
    def admin_save_department():
        if request.is_json:
            data = request.get_json(silent=True) or {}
            dept_id = data.get("id")
            name = (data.get("name") or "").strip()
            slug = (data.get("slug") or "").strip().lower()
            code = (data.get("code") or "").strip() or name
            description = (data.get("description") or "").strip()
            stream = (data.get("stream") or "FYUGP").strip()
            raw_color = (data.get("folder_color") or "").strip()
            is_active = bool(data.get("is_active", True))
        else:
            dept_id = request.form.get("department_id")
            name = request.form.get("name", "").strip()
            slug = request.form.get("slug", "").strip().lower()
            code = request.form.get("code", "").strip() or name
            description = request.form.get("description", "").strip()
            stream = (request.form.get("stream") or "FYUGP").strip()
            raw_color = (request.form.get("folder_color") or "").strip()
            is_active = request.form.get("is_active", "on") in ("on", "true", "1", "yes")

        if not name or not slug:
            if not request.is_json:
                flash("Department Name and Slug are required.")
                return redirect(url_for("admin_panel"))
            return jsonify({"error": "Department Name and Slug are required."}), 400

        if not re.match(r"^[a-z0-9-]+$", slug) or len(slug) > 50:
            msg = "Slug must contain only lowercase letters, numbers, and hyphens (max 50 chars)."
            if not request.is_json:
                flash(msg)
                return redirect(url_for("admin_panel"))
            return jsonify({"error": msg}), 400

        if stream not in ("FYUGP", "5year"):
            msg = "Stream must be FYUGP or 5year."
            if not request.is_json:
                flash(msg)
                return redirect(url_for("admin_panel"))
            return jsonify({"error": msg}), 400

        dept_id_int = None
        if dept_id not in (None, ""):
            try:
                dept_id_int = int(dept_id)
            except (TypeError, ValueError):
                if not request.is_json:
                    flash("Invalid department ID.")
                    return redirect(url_for("admin_panel"))
                return jsonify({"error": "Invalid department ID."}), 400

        if re.match(r"^#[0-9A-Fa-f]{6}$", raw_color):
            folder_color = raw_color.lower()
        else:
            palette = config.DEPARTMENT_COLOR_PALETTE
            folder_color = palette[zlib.crc32(slug.encode("utf-8")) % len(palette)]

        conn = get_db()
        cur = conn.cursor()
        try:
            if dept_id_int is not None:
                cur.execute(
                    """
                    UPDATE departments
                    SET name = %s, slug = %s, code = %s, description = %s,
                        is_active = %s, stream = %s, folder_color = %s
                    WHERE department_id = %s
                    RETURNING department_id
                    """,
                    (name, slug, code, description, is_active, stream, folder_color, dept_id_int),
                )
                row = cur.fetchone()
                if not row:
                    if not request.is_json:
                        flash("Department not found.")
                        return redirect(url_for("admin_panel"))
                    return jsonify({"error": "Department not found."}), 404
            else:
                cur.execute(
                    "SELECT department_id FROM departments WHERE LOWER(slug) = LOWER(%s) LIMIT 1",
                    (slug,),
                )
                if cur.fetchone():
                    msg = f"A department with slug '{slug}' already exists."
                    if not request.is_json:
                        flash(msg)
                        return redirect(url_for("admin_panel"))
                    return jsonify({"error": msg}), 409

                cur.execute(
                    """
                    INSERT INTO departments (slug, name, code, description, is_active, display_order, stream, folder_color)
                    VALUES (%s, %s, %s, %s, %s, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM departments), %s, %s)
                    RETURNING department_id;
                    """,
                    (slug, name, code, description, is_active, stream, folder_color),
                )
                row = cur.fetchone()

            conn.commit()
            clear_departments_cache()

            if not request.is_json:
                flash(f"Department '{name}' saved successfully!")
                return redirect(url_for("admin_panel"))

            return jsonify({"message": f"Department '{name}' saved successfully!", "department_id": row[0]}), 200
        except psycopg2.IntegrityError:
            conn.rollback()
            msg = "A department with this name or slug already exists."
            if not request.is_json:
                flash(msg)
                return redirect(url_for("admin_panel"))
            return jsonify({"error": msg}), 409
        except Exception:
            conn.rollback()
            app.logger.exception("Failed to save department")
            if not request.is_json:
                flash("Failed to save department. Please try again.")
                return redirect(url_for("admin_panel"))
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/departments/<int:dept_id>", methods=["DELETE"])
    @login_required
    @admin_required
    def admin_delete_department(dept_id):
        sudo_err = _require_admin_delete_sudo()
        if sudo_err:
            return sudo_err
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT department_id FROM departments WHERE department_id = %s FOR UPDATE", (dept_id,))
            if not cur.fetchone():
                return jsonify({"error": "Department not found"}), 404

            cur.execute("SELECT COUNT(*) FROM subjects WHERE department_id = %s", (dept_id,))
            count = cur.fetchone()[0] or 0
            if count > 0:
                return jsonify({"error": f"Cannot delete department. There are {count} subjects assigned to it."}), 400

            cur.execute(
                "SELECT COUNT(*) FROM pending_subjects WHERE department_id = %s AND status = 'pending'",
                (dept_id,),
            )
            if (cur.fetchone()[0] or 0) > 0:
                return jsonify({"error": "Cannot delete department while pending subject requests are linked to it."}), 409

            cur.execute(
                "DELETE FROM pending_subjects WHERE department_id = %s AND status IN ('approved', 'rejected')",
                (dept_id,),
            )
            cur.execute("DELETE FROM departments WHERE department_id = %s RETURNING department_id", (dept_id,))
            if not cur.fetchone():
                return jsonify({"error": "Department not found"}), 404
            conn.commit()
            clear_departments_cache()
            return jsonify({"message": "Department deleted successfully"}), 200
        except psycopg2.IntegrityError:
            conn.rollback()
            return jsonify({"error": "Cannot delete department while subjects or requests are linked to it."}), 409
        except Exception:
            conn.rollback()
            app.logger.exception("Delete department failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/stats")
    @login_required
    @admin_required
    def admin_stats():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT
                    (SELECT COUNT(*) FROM subjects) AS total_subjects,
                    (SELECT COUNT(*) FROM users) AS total_users,
                    (SELECT COUNT(*) FROM question_papers) AS total_papers,
                    (SELECT COUNT(*) FROM question_papers WHERE ai_analysis IS NOT NULL) AS papers_with_ai,
                    (SELECT COUNT(*) FROM question_papers WHERE upload_date >= NOW() - INTERVAL '30 days') AS recent_uploads,
                    (SELECT COUNT(*) FROM pending_papers WHERE status IN ('pending', 'processing')) AS pending_count;
                """
            )
            row = cur.fetchone()
            return jsonify(
                {
                    "total_subjects": row[0] or 0 if row else 0,
                    "total_users": row[1] or 0 if row else 0,
                    "total_papers": row[2] or 0 if row else 0,
                    "papers_with_ai": row[3] or 0 if row else 0,
                    "recent_uploads": row[4] or 0 if row else 0,
                    "pending_count": row[5] or 0 if row else 0,
                }
            )
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/users", methods=["GET"])
    @login_required
    @admin_required
    def admin_get_users():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT username, email, name, role, last_login, COALESCE(approved_papers_count, 0)
                FROM users
                ORDER BY last_login DESC NULLS LAST, user_id DESC
                """
            )
            rows = cur.fetchall()
            return jsonify(
                [
                    {
                        "username": r[0],
                        "email": r[1],
                        "name": r[2] or r[0] or (r[1].split("@")[0] if r[1] else "User"),
                        "role": r[3] or "user",
                        "last_login": to_ist_iso(r[4]),
                        "approved_papers_count": r[5] or 0,
                    }
                    for r in rows
                ]
            )
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/subjects", methods=["GET"])
    @login_required
    @admin_required
    def admin_get_subjects():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT s.subject_id, s.subject_name, s.semester, s.department,
                       COALESCE(s.course_type, 'CORE') AS course_type,
                       COUNT(q.paper_id) AS paper_count
                FROM subjects s
                LEFT JOIN question_papers q ON q.subject_id = s.subject_id
                GROUP BY s.subject_id, s.subject_name, s.semester, s.department, s.course_type
                ORDER BY s.department NULLS LAST, s.semester NULLS LAST, s.subject_name
                """
            )
            rows = cur.fetchall()
            return jsonify(
                [
                    {
                        "subject_id": r[0],
                        "subject_name": r[1],
                        "semester": r[2],
                        "department": r[3],
                        "course_type": r[4],
                        "paper_count": r[5],
                    }
                    for r in rows
                ]
            )
        finally:
            cur.close()
            return_db(conn)

    def _validate_subject_payload(data):
        semester = data.get("semester")
        course_type = (data.get("course_type") or "CORE").strip().upper()
        department = (data.get("department") or "").strip()

        if course_type not in ("CORE", "AEC", "MDC", "VAC"):
            return None, "Invalid course type. Must be CORE, AEC, MDC, or VAC"

        if semester is not None and semester != "":
            try:
                semester = int(semester)
                if not 1 <= semester <= 10:
                    raise ValueError
            except (ValueError, TypeError):
                return None, "Semester must be between 1 and 10"
        else:
            semester = None

        if course_type in ("AEC", "MDC", "VAC"):
            sem_err = validate_course_type_semester(course_type, semester)
            if sem_err:
                return None, sem_err
            department = "General"
            dept_id = None
        else:
            if not is_valid_department(department) or department.lower() in ("general", "common"):
                return None, "Please select a valid department for CORE subjects"
            dept_id = get_department_id_by_name_or_slug(department)
            if dept_id is None:
                return None, "Invalid department"

        return (semester, course_type, department, dept_id), None

    @app.route("/admin/api/subjects", methods=["POST"])
    @login_required
    @admin_required
    def admin_create_subject():
        data = request.get_json(silent=True) or {}
        name = re.sub(r"\s+", " ", (data.get("subject_name") or "")).strip()
        if not name:
            return jsonify({"error": "Subject name is required"}), 400

        parsed, err = _validate_subject_payload(data)
        if err:
            return jsonify({"error": err}), 400
        semester, course_type, department, dept_id = parsed

        conn = get_db()
        cur = conn.cursor()
        try:
            if dept_id is None:
                cur.execute(
                    """
                    SELECT subject_id FROM subjects
                    WHERE REGEXP_REPLACE(LOWER(TRIM(subject_name)), '\\s+', ' ', 'g') = LOWER(%s)
                      AND semester IS NOT DISTINCT FROM %s
                      AND COALESCE(course_type, 'CORE') = %s
                      AND department_id IS NULL
                    LIMIT 1
                    """,
                    (name, semester, course_type),
                )
            else:
                cur.execute(
                    """
                    SELECT subject_id FROM subjects
                    WHERE REGEXP_REPLACE(LOWER(TRIM(subject_name)), '\\s+', ' ', 'g') = LOWER(%s)
                      AND semester IS NOT DISTINCT FROM %s
                      AND COALESCE(course_type, 'CORE') = %s
                      AND (department_id = %s OR LOWER(department) = LOWER(%s))
                    LIMIT 1
                    """,
                    (name, semester, course_type, dept_id, department),
                )
            existing = cur.fetchone()
            if existing:
                return (
                    jsonify(
                        {
                            "subject_id": existing[0],
                            "subject_name": name,
                            "semester": semester,
                            "department": department,
                            "course_type": course_type,
                            "already_exists": True,
                        }
                    ),
                    200,
                )

            cur.execute(
                "INSERT INTO subjects (subject_name, semester, department, department_id, course_type) VALUES (%s, %s, %s, %s, %s) RETURNING subject_id",
                (name, semester, department, dept_id, course_type),
            )
            subject_id = cur.fetchone()[0]
            conn.commit()
            clear_departments_cache()
            return (
                jsonify(
                    {
                        "subject_id": subject_id,
                        "subject_name": name,
                        "semester": semester,
                        "department": department,
                        "course_type": course_type,
                    }
                ),
                201,
            )
        except Exception:
            conn.rollback()
            app.logger.exception("Create subject failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/subjects/bulk", methods=["POST"])
    @login_required
    @admin_required
    def admin_create_subjects_bulk():
        data = request.get_json(silent=True) or {}
        names = data.get("subject_names") or []
        if not isinstance(names, list) or not names:
            return jsonify({"error": "subject_names must be a non-empty list"}), 400

        parsed, err = _validate_subject_payload(data)
        if err:
            return jsonify({"error": err}), 400
        semester, course_type, department, dept_id = parsed

        clean_names = [n.strip() for n in names if isinstance(n, str) and n.strip()]
        if not clean_names:
            return jsonify({"error": "At least one subject name is required"}), 400

        conn = get_db()
        cur = conn.cursor()
        try:
            records = [(name, semester, department, dept_id, course_type) for name in clean_names]
            query = """
                INSERT INTO subjects (subject_name, semester, department, department_id, course_type)
                VALUES %s
                RETURNING subject_name, subject_id
            """
            inserted_rows = execute_values(cur, query, records, fetch=True)
            conn.commit()
            clear_departments_cache()

            results = []
            for i, name in enumerate(clean_names):
                if i < len(inserted_rows):
                    results.append({"subject_name": name, "subject_id": inserted_rows[i][1], "ok": True})
                else:
                    results.append({"subject_name": name, "ok": False, "error": "Insertion failed"})
            return jsonify({"results": results}), 201
        except Exception:
            conn.rollback()
            app.logger.exception("Bulk create subjects failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/subjects/<int:subject_id>", methods=["PUT"])
    @login_required
    @admin_required
    def admin_update_subject(subject_id):
        data = request.get_json(silent=True) or {}
        name = re.sub(r"\s+", " ", (data.get("subject_name") or "")).strip()
        if not name:
            return jsonify({"error": "Subject name is required"}), 400

        parsed, err = _validate_subject_payload(data)
        if err:
            return jsonify({"error": err}), 400
        semester, course_type, department, dept_id = parsed

        conn = get_db()
        cur = conn.cursor()
        try:
            if dept_id is None:
                cur.execute(
                    """
                    SELECT subject_id FROM subjects
                    WHERE REGEXP_REPLACE(LOWER(TRIM(subject_name)), '\\s+', ' ', 'g') = LOWER(%s)
                      AND semester IS NOT DISTINCT FROM %s
                      AND COALESCE(course_type, 'CORE') = %s
                      AND department_id IS NULL
                      AND subject_id != %s
                    LIMIT 1
                    """,
                    (name, semester, course_type, subject_id),
                )
            else:
                cur.execute(
                    """
                    SELECT subject_id FROM subjects
                    WHERE REGEXP_REPLACE(LOWER(TRIM(subject_name)), '\\s+', ' ', 'g') = LOWER(%s)
                      AND semester IS NOT DISTINCT FROM %s
                      AND COALESCE(course_type, 'CORE') = %s
                      AND (department_id = %s OR LOWER(department) = LOWER(%s))
                      AND subject_id != %s
                    LIMIT 1
                    """,
                    (name, semester, course_type, dept_id, department, subject_id),
                )
            if cur.fetchone():
                return jsonify({"error": "Another subject with the same name, semester, department, and course type already exists."}), 409

            cur.execute(
                "UPDATE subjects SET subject_name=%s, semester=%s, department=%s, department_id=%s, course_type=%s WHERE subject_id=%s RETURNING subject_id",
                (name, semester, department, dept_id, course_type, subject_id),
            )
            if cur.fetchone() is None:
                return jsonify({"error": "Subject not found"}), 404
            conn.commit()
            clear_departments_cache()
            return jsonify(
                {
                    "subject_id": subject_id,
                    "subject_name": name,
                    "semester": semester,
                    "department": department,
                    "course_type": course_type,
                }
            )
        except Exception:
            conn.rollback()
            app.logger.exception("Update subject failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/subjects/<int:subject_id>", methods=["DELETE"])
    @login_required
    @admin_required
    def admin_delete_subject(subject_id):
        sudo_err = _require_admin_delete_sudo()
        if sudo_err:
            return sudo_err
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT subject_id FROM subjects WHERE subject_id = %s FOR UPDATE", (subject_id,))
            if not cur.fetchone():
                return jsonify({"error": "Subject not found"}), 404

            cur.execute("SELECT COUNT(*) FROM question_papers WHERE subject_id = %s", (subject_id,))
            paper_cnt = cur.fetchone()[0] or 0
            cur.execute(
                "SELECT COUNT(*) FROM pending_papers WHERE subject_id = %s AND status IN ('pending', 'processing')",
                (subject_id,),
            )
            pending_cnt = cur.fetchone()[0] or 0
            if paper_cnt > 0 or pending_cnt > 0:
                return (
                    jsonify({"error": "Cannot delete subject while question papers or pending submissions are linked to it."}),
                    409,
                )

            cur.execute(
                "DELETE FROM pending_papers WHERE subject_id = %s AND status IN ('approved', 'rejected')",
                (subject_id,),
            )
            cur.execute("DELETE FROM subjects WHERE subject_id=%s RETURNING subject_id", (subject_id,))
            if cur.fetchone() is None:
                return jsonify({"error": "Subject not found"}), 404
            conn.commit()
            clear_departments_cache()
            return jsonify({"message": "Deleted"}), 200
        except psycopg2.IntegrityError:
            conn.rollback()
            return jsonify({"error": "Cannot delete subject while question papers or pending submissions are linked to it."}), 409
        except Exception:
            conn.rollback()
            app.logger.exception("Delete subject failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/papers", methods=["GET"])
    @login_required
    @admin_required
    def admin_get_papers():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT q.paper_id, s.subject_name, s.semester, q.year,
                       q.exam_type, q.file_url, q.upload_date,
                       (q.ai_analysis IS NOT NULL AND q.ai_analysis <> '') AS has_ai,
                       q.public_id, q.file_size,
                       COALESCE(s.course_type, 'CORE') as course_type,
                       COALESCE(s.department, 'General') as department,
                       q.subject_id
                FROM question_papers q
                LEFT JOIN subjects s ON q.subject_id = s.subject_id
                ORDER BY q.upload_date DESC NULLS LAST
                """
            )
            rows = cur.fetchall()
        finally:
            cur.close()
            return_db(conn)

        results = []
        pending_size_updates = []
        missing_size_targets = []
        fetched_sizes = {}
        for r in rows:
            if r[9] is None:
                local_abs = get_local_paper_abs_path(r[8])
                if local_abs:
                    sz = os.path.getsize(local_abs)
                    fetched_sizes[r[0]] = sz
                    pending_size_updates.append((sz, r[0]))
                elif r[5] and r[5].startswith(("http://", "https://")):
                    missing_size_targets.append((r[0], r[5]))

        if missing_size_targets:

            def _fetch_head_size(item):
                pid, url = item
                try:
                    head_res = requests.head(url, timeout=3)
                    if head_res.status_code == 200 and "Content-Length" in head_res.headers:
                        return pid, int(head_res.headers["Content-Length"])
                except Exception:
                    pass
                return pid, None

            with ThreadPoolExecutor(max_workers=min(8, len(missing_size_targets))) as executor:
                for pid, resolved_size in executor.map(_fetch_head_size, missing_size_targets):
                    if resolved_size is not None:
                        fetched_sizes[pid] = resolved_size
                        pending_size_updates.append((resolved_size, pid))

        for r in rows:
            paper_id, subj_name, sem, yr, ex_type, file_url, up_date, has_ai, pub_id, size, course_type, dept_name, subj_id = r
            if size is None and paper_id in fetched_sizes:
                size = fetched_sizes[paper_id]

            results.append(
                {
                    "paper_id": paper_id,
                    "subject_id": subj_id,
                    "subject_name": subj_name or "Unknown",
                    "semester": sem,
                    "year": yr,
                    "exam_type": ex_type,
                    "file_url": f"/paper/{paper_id}/view",
                    "upload_date": to_ist_iso(up_date),
                    "ai_analysis": bool(has_ai),
                    "public_id": pub_id,
                    "file_size": size,
                    "file_size_formatted": format_file_size(size),
                    "course_type": course_type,
                    "department": dept_name,
                }
            )

        if pending_size_updates:
            conn_u = get_db()
            cur_u = conn_u.cursor()
            try:
                cur_u.executemany("UPDATE question_papers SET file_size = %s WHERE paper_id = %s", pending_size_updates)
                conn_u.commit()
            except Exception as e:
                conn_u.rollback()
                app.logger.warning(f"Failed to batch update question_papers file_size: {e}")
            finally:
                cur_u.close()
                return_db(conn_u)

        return jsonify(results)

    @app.route("/admin/api/papers/<int:paper_id>", methods=["PUT"])
    @login_required
    @admin_required
    def admin_update_paper(paper_id):
        data = request.get_json(silent=True) or {}
        try:
            subject_id = int(data.get("subject_id"))
            year_int = int(data.get("year"))
            if not (2000 <= year_int <= 2100):
                raise ValueError("Invalid year")
        except (TypeError, ValueError):
            return jsonify({"error": "Valid subject and year are required."}), 400

        exam_type = str(data.get("exam_type") or "").strip()
        if not exam_type:
            return jsonify({"error": "Exam type is required."}), 400

        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT paper_id FROM question_papers WHERE paper_id = %s", (paper_id,))
            if cur.fetchone() is None:
                return jsonify({"error": "Paper not found."}), 404

            cur.execute(
                "SELECT semester, COALESCE(course_type, 'CORE') FROM subjects WHERE subject_id = %s",
                (subject_id,),
            )
            s_row = cur.fetchone()
            if s_row is None:
                return jsonify({"error": "Subject not found."}), 404

            sem_err = validate_course_type_semester(s_row[1], s_row[0])
            if sem_err:
                return jsonify({"error": sem_err}), 400

            dup = check_duplicate_paper(
                subject_id, year_int, exam_type, include_pending=False, exclude_paper_id=paper_id
            )
            if dup["is_duplicate"]:
                return jsonify({"error": dup["message"]}), 409

            cur.execute(
                """
                UPDATE question_papers
                SET subject_id = %s, year = %s, exam_type = %s
                WHERE paper_id = %s
                """,
                (subject_id, year_int, exam_type, paper_id),
            )
            conn.commit()
            clear_departments_cache()
            return jsonify({"message": "Paper updated successfully."}), 200
        except psycopg2.IntegrityError:
            conn.rollback()
            return jsonify({"error": "Another question paper for this subject, year, and exam type already exists."}), 409
        except Exception:
            conn.rollback()
            app.logger.exception("Update paper failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/admin/api/papers/<int:paper_id>", methods=["DELETE"])
    @login_required
    @admin_required
    def admin_delete_paper(paper_id):
        sudo_err = _require_admin_delete_sudo()
        if sudo_err:
            return sudo_err
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                "DELETE FROM question_papers WHERE paper_id=%s RETURNING public_id, user_id",
                (paper_id,),
            )
            row = cur.fetchone()
            if row is None:
                return jsonify({"error": "Paper not found"}), 404

            public_id, paper_user_id = row

            if paper_user_id:
                cur.execute(
                    """
                    UPDATE users
                    SET approved_papers_count = GREATEST(0, COALESCE(approved_papers_count, 0) - 1)
                    WHERE user_id = %s
                    """,
                    (paper_user_id,),
                )
            conn.commit()
            clear_departments_cache()

            if public_id:
                try:
                    delete_paper_file(public_id)
                except Exception:
                    pass

            try:
                cached_path = os.path.join(pdf_cache_dir, f"{paper_id}.pdf")
                if os.path.exists(cached_path):
                    os.remove(cached_path)
            except Exception:
                pass

            return jsonify({"message": "Deleted"}), 200
        except Exception:
            conn.rollback()
            app.logger.exception("Delete paper failed")
            return jsonify({"error": "Internal server error. Please try again."}), 500
        finally:
            cur.close()
            return_db(conn)
