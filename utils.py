import re
from datetime import datetime, timezone
from functools import wraps
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo

from flask import flash, g, jsonify, redirect, request, session, url_for

import config
from models import get_db, return_db

IST = ZoneInfo("Asia/Kolkata")


def now_ist():
    return datetime.now(IST)


def to_ist_iso(dt):
    """Formats a datetime as an unambiguous IST (+05:30) ISO-8601 string."""
    if not dt:
        return None
    if getattr(dt, "tzinfo", None) is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST).isoformat(timespec="seconds")


to_utc_iso = to_ist_iso


def is_safe_redirect(target):
    """Return True only if target is a relative or same-host URL."""
    if not target or not isinstance(target, str):
        return False
    cleaned = target.strip()
    if "\\" in cleaned or any(ord(c) < 32 for c in cleaned) or cleaned.startswith("//"):
        return False
    ref = urlparse(request.host_url)
    test = urlparse(urljoin(request.host_url, cleaned))
    return test.scheme in ("http", "https") and test.netloc == ref.netloc


def is_api_request():
    return bool(
        request.path.startswith(("/api/", "/admin/api/"))
        or request.is_json
        or request.headers.get("X-Requested-With") == "XMLHttpRequest"
        or "application/json" in request.headers.get("Accept", "")
    )


def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if "user_id" not in session:
            if is_api_request():
                return jsonify({"error": "Please sign in"}), 401
            session["post_login_redirect"] = request.url
            flash(f"Sign in with your @{config.GOOGLE_ALLOWED_DOMAIN} account to access this page.", "auth")
            return redirect(url_for("home"))
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute(
                "SELECT token_version, role FROM users WHERE user_id = %s",
                (session["user_id"],),
            )
            row = cur.fetchone()
        finally:
            cur.close()
            return_db(conn)
        if not row or row[0] != session.get("token_version"):
            session.clear()
            if is_api_request():
                return jsonify({"error": "Please sign in"}), 401
            session["post_login_redirect"] = request.url
            flash("Your session has expired. Please sign in again.", "auth")
            return redirect(url_for("home"))
        resolved_role = row[1]
        session["role"] = resolved_role
        g._verified_admin = (resolved_role == "admin")
        return f(*args, **kwargs)

    return decorated


def admin_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if not session.get("user_id") or session.get("role") != "admin" or not getattr(g, "_verified_admin", False):
            if is_api_request():
                return jsonify({"error": "Administrator access required"}), 403
            flash("Administrator access required.")
            return redirect(url_for("home"))
        return f(*args, **kwargs)

    return decorated


def clean_user_name(raw_name, email=""):
    """Extracts only the user's clean name from Google profile info."""
    if not raw_name or not str(raw_name).strip():
        if email and "@" in email:
            local = email.split("@")[0]
            return re.sub(r"[._-]+", " ", local).strip().title()
        return "User"

    name = str(raw_name).strip()
    name = re.sub(r"\s*\(\s*[^)]+\s*\)\s*", " ", name)
    name = re.sub(r"\b\d{2}[A-Za-z]{2,5}\d{1,5}\b", "", name)
    name = re.sub(r"\s+[-–—/]?\s*\d{3,}\b", "", name)
    name = re.sub(r"[\s\-–—/]+$", "", name)
    name = re.sub(r"^[\s\-–—/]+", "", name)
    name = re.sub(r"\s+", " ", name).strip()

    if not name:
        return raw_name.strip() if raw_name else (email.split("@")[0].title() if email else "User")
    return name


def allowed_file(filename):
    return "." in filename and filename.rsplit(".", 1)[1].lower() in config.ALLOWED_EXTENSIONS


def is_valid_pdf_bytes(file_bytes):
    if not file_bytes or file_bytes[:5] != b"%PDF-":
        return False
    try:
        from io import BytesIO
        from pypdf import PdfReader
        reader = PdfReader(BytesIO(file_bytes), strict=False)
        return len(reader.pages) >= 1
    except Exception:
        return False


def read_pdf_upload_bounded(file_storage, max_bytes=5 * 1024 * 1024):
    """Read at most max_bytes + 1 from an uploaded FileStorage to prevent OOM."""
    stream = getattr(file_storage, "stream", None) or file_storage
    if hasattr(stream, "seek"):
        try:
            stream.seek(0)
        except Exception:
            pass
    data = stream.read(max_bytes + 1)
    if len(data) > max_bytes:
        return None
    return data


def validate_course_type_semester(course_type, semester):
    """Validates semester against config.COURSE_TYPE_SEMESTER_RULES. Returns error string or None."""
    allowed_sems = config.COURSE_TYPE_SEMESTER_RULES.get(course_type)
    if allowed_sems and semester not in allowed_sems:
        sems_str = " or ".join(str(s) for s in allowed_sems)
        return f"{course_type} subjects are only permitted in Semester {sems_str}."
    return None


def format_file_size(size_bytes):
    if size_bytes is None:
        return "—"
    try:
        size = float(size_bytes)
        for unit in ["B", "KB", "MB", "GB"]:
            if size < 1024.0:
                if unit == "B":
                    return f"{int(size)} B"
                return f"{size:.1f} {unit}"
            size /= 1024.0
        return f"{size:.1f} TB"
    except (ValueError, TypeError):
        return "—"
