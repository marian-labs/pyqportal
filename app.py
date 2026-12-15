from utils import IST, is_api_request, is_safe_redirect
from datetime import datetime, timedelta
import os
import secrets
import time

from flask import Flask, flash, jsonify, redirect, render_template, request, url_for
from flask_wtf.csrf import CSRFError, generate_csrf
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix

import config
from extensions import compress, csrf, limiter, oauth
from models import init_db
from routes import register_all_routes

PDF_CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache", "papers")
os.makedirs(PDF_CACHE_DIR, exist_ok=True)
_ASSET_VERSION = str(int(time.time()))


def create_app(init_schema=True):
    if config.FLASK_ENV != "development" and not config.SECRET_KEY:
        raise RuntimeError("SECRET_KEY must be configured in production.")

    app = Flask(__name__)
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)
    app.secret_key = config.SECRET_KEY or secrets.token_hex(32)
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SECURE=(config.FLASK_ENV != "development"),
        SESSION_COOKIE_SAMESITE="Lax",
        PERMANENT_SESSION_LIFETIME=timedelta(days=60),
        TEMPLATES_AUTO_RELOAD=(config.FLASK_ENV == "development"),
        SEND_FILE_MAX_AGE_DEFAULT=(
            timedelta(seconds=0) if config.FLASK_ENV == "development" else timedelta(days=7)
        ),
        COMPRESS_MIMETYPES=[
            "text/html",
            "text/css",
            "text/xml",
            "application/json",
            "application/javascript",
            "image/svg+xml",
        ],
        COMPRESS_LEVEL=6,
        COMPRESS_MIN_SIZE=500,
        MAX_CONTENT_LENGTH=25 * 1024 * 1024,  # 25 MB
    )

    @app.before_request
    def extract_csrf_from_json():
        if request.is_json and not request.headers.get("X-CSRFToken"):
            data = request.get_json(silent=True)
            if isinstance(data, dict) and data.get("csrf_token"):
                request.environ["HTTP_X_CSRFTOKEN"] = data["csrf_token"]

    compress.init_app(app)
    csrf.init_app(app)
    oauth.init_app(app)
    limiter.init_app(app)

    if init_schema:
        init_db()

    @app.context_processor
    def inject_csrf_token():
        now_year = datetime.now(IST).year
        max_year = max(config.MIN_PAPER_YEAR, now_year + 1)
        years = list(range(config.MIN_PAPER_YEAR, max_year + 1))
        return dict(csrf_token=generate_csrf, current_year=now_year, upload_years=years, min_paper_year=config.MIN_PAPER_YEAR, asset_v=_ASSET_VERSION)

    @app.after_request
    def apply_security_headers(response):
        is_pdf = (response.mimetype or "").lower() == "application/pdf"
        response.headers["X-Frame-Options"] = "SAMEORIGIN" if is_pdf else "DENY"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(self), geolocation=(), microphone=()"
        if config.FLASK_ENV != "development" and request.is_secure:
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        if response.mimetype == "text/html" or request.path.startswith(("/api/", "/admin/api/")):
            response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        elif request.path.startswith("/static/") and request.args.get("v"):
            if config.FLASK_ENV != "development":
                response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            elif request.path.startswith(("/static/images/", "/static/fonts/")):
                response.headers["Cache-Control"] = "public, max-age=604800, immutable"

        object_src = "'self'" if is_pdf else "'none'"
        frame_ancestors = "'self'" if is_pdf else "'none'"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://www.googletagmanager.com https://static.cloudflareinsights.com; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data: blob:; "
            "connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://cloudflareinsights.com https://*.supabase.co; "
            "frame-src 'self' https://*.supabase.co; "
            f"frame-ancestors {frame_ancestors}; "
            f"object-src {object_src}; "
            "base-uri 'self';"
        )
        return response

    @app.errorhandler(RequestEntityTooLarge)
    def handle_large_file(e):
        if is_api_request():
            return jsonify({"error": "File is too large."}), 413
        flash("File is too large. Maximum size is 25MB.", "error")
        safe_ref = request.referrer if (request.referrer and is_safe_redirect(request.referrer)) else None
        return redirect(safe_ref or url_for("home"))

    @app.errorhandler(CSRFError)
    def handle_csrf_error(e):
        if is_api_request():
            return jsonify({"error": f"CSRF validation failed: {e.description}"}), 400
        return f"Bad Request: {e.description}", 400

    @app.errorhandler(404)
    def page_not_found(e):
        if is_api_request():
            return jsonify({"error": "Resource not found"}), 404
        return render_template("404.html"), 404

    @app.errorhandler(429)
    def handle_rate_limit(e):
        if is_api_request():
            return jsonify({"error": "Too many requests. Please try again later."}), 429
        return "Too many requests. Please try again later.", 429

    @app.errorhandler(500)
    def server_error(e):
        app.logger.exception("Unhandled 500 error: %s", e)
        if is_api_request():
            return jsonify({"error": "Internal server error"}), 500
        try:
            return render_template("500.html"), 500
        except Exception:
            return "Internal Server Error", 500

    register_all_routes(app, PDF_CACHE_DIR)
    return app


app = create_app(init_schema=True)

if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=config.PORT,
        debug=os.environ.get("FLASK_DEBUG", "false").lower() in ("true", "1"),
    )
