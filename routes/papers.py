import os
import threading
import time
import uuid
from io import BytesIO

import requests
from flask import flash, jsonify, redirect, request, send_file, url_for
from werkzeug.utils import secure_filename

from extensions import get_user_rate_limit_key, limiter
from models import clear_departments_cache, get_db, return_db, search_papers
from services import (
    AssistantBusyError,
    analyze_with_gemini,
    get_local_paper_abs_path,
    query_paper_assistant,
)
from utils import admin_required, login_required

_request_log = {}
_request_log_lock = threading.Lock()
_last_prune_ts = 0.0


def register_paper_routes(app, pdf_cache_dir):
    @app.route("/api/search")
    @login_required
    def api_search_papers():
        q = request.args.get("q", "").strip()
        dept = request.args.get("department", "").strip() or None
        if len(q) < 2:
            return jsonify({"results": []})
        results = search_papers(q, department_slug=dept, limit=30)
        return jsonify({"results": results})

    @app.route("/api/paper-assistant", methods=["POST"])
    @login_required
    @limiter.limit("20 per minute; 120 per hour", key_func=get_user_rate_limit_key)
    def api_paper_assistant():
        data = request.get_json(silent=True) or {}
        raw_query = data.get("query")
        if not isinstance(raw_query, str):
            return jsonify({"error": "Please enter a question."}), 400
        cleaned = " ".join(raw_query.split())
        if len(cleaned) < 2:
            return jsonify({"error": "Please type at least 2 characters."}), 400
        if len(cleaned) > 160:
            return jsonify({"error": "Query is too long (max 160 characters)."}), 400
        try:
            result = query_paper_assistant(cleaned)
            return jsonify(result), 200
        except AssistantBusyError:
            return jsonify({"error": "Paper assistant is busy right now. Please try again in a moment."}), 503
        except Exception:
            app.logger.exception("Paper assistant lookup failed")
            return jsonify({"error": "Service is temporarily busy. Please try again in a moment."}), 503

    @app.route("/analyze/<int:paper_id>")
    @login_required
    def analyze_paper(paper_id):
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT q.file_url, q.exam_type, q.year, s.subject_name, q.ai_analysis, q.public_id
                FROM question_papers q
                JOIN subjects s ON q.subject_id = s.subject_id
                WHERE q.paper_id = %s
                """,
                (paper_id,),
            )
            row = cur.fetchone()
        finally:
            cur.close()
            return_db(conn)

        if not row:
            return jsonify({"error": "Paper not found"}), 404

        file_url, exam_type, year, subject_name, ai_analysis, public_id = row

        if ai_analysis:
            return jsonify(
                {
                    "subject": subject_name,
                    "year": year,
                    "exam_type": exam_type,
                    "predictions": ai_analysis,
                    "cached": True,
                }
            )

        global _last_prune_ts
        user_key = get_user_rate_limit_key()
        now = time.time()

        with _request_log_lock:
            if now - _last_prune_ts > 300:
                for k in list(_request_log.keys()):
                    valid_ts = [t for t in _request_log[k] if now - t < 3600]
                    if valid_ts:
                        _request_log[k] = valid_ts
                    else:
                        _request_log.pop(k, None)
                _last_prune_ts = now

            user_timestamps = [t for t in _request_log.get(user_key, []) if now - t < 3600]
            if len(user_timestamps) >= 5:
                _request_log[user_key] = user_timestamps
                return (
                    jsonify({"error": "Too many requests. You can analyse up to 5 papers per hour. Please try later."}),
                    429,
                )
            user_timestamps.append(now)
            _request_log[user_key] = user_timestamps

        try:
            local_abs = get_local_paper_abs_path(public_id)
            if not local_abs and (not file_url or not file_url.startswith(("http://", "https://"))):
                return jsonify({"error": "Paper file not found on storage."}), 404
            predictions = analyze_with_gemini(file_url, subject_name, local_path=local_abs)
        except Exception as e:
            app.logger.exception("Gemini analysis failed: %s", str(e))
            err = str(e).lower()

            if "quota" in err or "rate" in err or "429" in err or "resource_exhausted" in err:
                return jsonify({"error": "Daily analysis limit reached. Please try again tomorrow."}), 429

            if "not configured" in err or "permission_denied" in err or "403" in err or "billing" in err or "api key" in err or "api_key" in err:
                return jsonify({"error": "AI analysis is currently unavailable. Please try again later."}), 503

            if "timeout" in err or "timed out" in err:
                return jsonify({"error": "AI analysis timed out. Please try again in a moment."}), 504

            if "503" in err or "unavailable" in err or "high demand" in err:
                return jsonify({"error": "AI servers are busy right now. Please try again in a few minutes."}), 503

            return jsonify({"error": "Analysis failed. Please try again later."}), 500

        conn_w = get_db()
        cur_w = conn_w.cursor()
        try:
            cur_w.execute(
                "UPDATE question_papers SET ai_analysis = %s WHERE paper_id = %s",
                (predictions, paper_id),
            )
            conn_w.commit()
            clear_departments_cache()
        except Exception:
            app.logger.exception("Failed to cache analysis")
            conn_w.rollback()
        finally:
            cur_w.close()
            return_db(conn_w)

        return jsonify(
            {
                "subject": subject_name,
                "year": year,
                "exam_type": exam_type,
                "predictions": predictions,
                "cached": False,
            }
        )

    @app.route("/analyze/<int:paper_id>/refresh", methods=["POST"])
    @login_required
    @admin_required
    def refresh_analysis(paper_id):
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("UPDATE question_papers SET ai_analysis = NULL WHERE paper_id = %s", (paper_id,))
            if cur.rowcount == 0:
                conn.rollback()
                return jsonify({"error": "Paper not found"}), 404
            conn.commit()
            clear_departments_cache()
            return jsonify({"message": "Cache cleared. Next analyse will regenerate."})
        except Exception:
            conn.rollback()
            app.logger.exception("refresh_analysis failed")
            return jsonify({"error": "Failed to clear analysis cache."}), 500
        finally:
            cur.close()
            return_db(conn)

    @app.route("/paper/<int:paper_id>/view")
    @app.route("/paper/<int:paper_id>/download")
    @app.route("/download/<int:paper_id>")
    @login_required
    def serve_paper(paper_id):
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                """
                SELECT q.file_url, q.file_name, s.subject_name, q.year, q.public_id, q.exam_type
                FROM question_papers q
                JOIN subjects s ON q.subject_id = s.subject_id
                WHERE q.paper_id = %s
                """,
                (paper_id,),
            )
            row = cur.fetchone()
        finally:
            cur.close()
            return_db(conn)

        try:
            if not row or (not row[0] and not row[4]):
                flash("Question paper not found.", "error")
                return redirect(url_for("home"))

            file_url, file_name, subject_name, year, public_id, exam_type = row[0], row[1], row[2], row[3], row[4], row[5]
            exam_part = f"{exam_type.strip()}_" if exam_type and exam_type.strip() else ""
            safe_name = secure_filename(f"{subject_name}_{exam_part}{year}.pdf") or file_name or "paper.pdf"
            is_download = request.path.endswith("/download") or request.args.get("download") is not None

            def _send_private_pdf(target):
                resp = send_file(
                    target,
                    mimetype="application/pdf",
                    as_attachment=is_download,
                    download_name=safe_name,
                    max_age=86400,
                )
                resp.headers["Cache-Control"] = "private, max-age=86400"
                resp.headers["Vary"] = "Cookie"
                return resp

            # 1. Canonical local storage (zero duplicate disk cache needed)
            local_abs = get_local_paper_abs_path(public_id)
            if local_abs:
                return _send_private_pdf(local_abs)

            if not file_url or not file_url.startswith(("http://", "https://")):
                flash("Question paper file not found.", "error")
                return redirect(url_for("home"))

            cache_file = os.path.join(pdf_cache_dir, f"{paper_id}.pdf")

            if os.path.exists(cache_file) and os.path.getsize(cache_file) > 0:
                return _send_private_pdf(cache_file)

            r = requests.get(file_url, timeout=30)
            r.raise_for_status()
            if not r.content or r.content[:5] != b"%PDF-":
                flash("Invalid PDF received from storage.", "error")
                return redirect(url_for("home"))

            try:
                tmp_cache = os.path.join(pdf_cache_dir, f".{paper_id}.{uuid.uuid4().hex}.tmp")
                with open(tmp_cache, "wb") as f:
                    f.write(r.content)
                os.replace(tmp_cache, cache_file)
                return _send_private_pdf(cache_file)
            except Exception as write_err:
                app.logger.warning("Could not write to local cache: %s", write_err)
                return _send_private_pdf(BytesIO(r.content))

        except Exception as e:
            app.logger.exception("Failed to serve paper %s: %s", paper_id, str(e))
            flash("Could not load paper. Please try again.", "error")
            return redirect(url_for("home"))
