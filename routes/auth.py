from flask import flash, redirect, request, session, url_for

import config
from extensions import google, limiter
from models import get_db, return_db
from utils import clean_user_name, is_safe_redirect


def register_auth_routes(app):
    @app.route("/login")
    @limiter.limit("200 per minute")
    def login():
        """Login navbar button target — immediately kicks off Google OAuth."""
        next_url = request.args.get("next")
        if next_url and is_safe_redirect(next_url):
            session["post_login_redirect"] = next_url
        return redirect(url_for("login_google"))

    @app.route("/login/google")
    @limiter.limit("200 per minute")
    def login_google():
        redirect_uri = url_for("google_callback", _external=True)
        kwargs = {"hd": config.GOOGLE_ALLOWED_DOMAIN} if config.GOOGLE_ALLOWED_DOMAIN else {}
        return google.authorize_redirect(redirect_uri, **kwargs)

    @app.route("/login/google/callback")
    @limiter.limit("200 per minute")
    def google_callback():
        try:
            token = google.authorize_access_token()
            user_info = token.get("userinfo")
            if not user_info:
                user_info = google.parse_id_token(token, nonce=None)
        except Exception as e:
            app.logger.exception("OAuth callback token exchange failed: %s", str(e))
            flash("Authentication failed. Please try again.", "error")
            return redirect(url_for("home"))

        email = user_info.get("email", "").strip().lower()
        email_verified = user_info.get("email_verified", False)
        raw_name = user_info.get("name", "")
        name = clean_user_name(raw_name, email)
        google_sub = user_info.get("sub", "")

        if not email_verified or (config.GOOGLE_ALLOWED_DOMAIN and not email.endswith("@" + config.GOOGLE_ALLOWED_DOMAIN)):
            session.clear()
            domain_msg = f"@{config.GOOGLE_ALLOWED_DOMAIN} " if config.GOOGLE_ALLOWED_DOMAIN else "verified "
            flash(f"Access is restricted to {domain_msg}accounts only.", "error")
            return redirect(url_for("home"))

        role = "admin" if email in config.ADMIN_EMAILS else "user"

        conn = get_db()
        cur = conn.cursor()
        try:
            user_row = None
            if google_sub:
                cur.execute(
                    "SELECT user_id, token_version FROM users WHERE google_sub = %s LIMIT 1",
                    (google_sub,),
                )
                user_row = cur.fetchone()
            if not user_row:
                cur.execute(
                    "SELECT user_id, token_version FROM users WHERE LOWER(email) = LOWER(%s) LIMIT 1",
                    (email,),
                )
                user_row = cur.fetchone()

            if user_row:
                cur.execute(
                    """
                    UPDATE users
                    SET email = %s,
                        google_sub = COALESCE(NULLIF(%s, ''), google_sub),
                        name = %s,
                        role = %s,
                        last_login = NOW()
                    WHERE user_id = %s
                    RETURNING user_id, token_version;
                    """,
                    (email, google_sub, name, role, user_row[0]),
                )
                user_row = cur.fetchone()
            else:
                cur.execute(
                    """
                    INSERT INTO users (email, google_sub, name, role, last_login, token_version)
                    VALUES (%s, %s, %s, %s, NOW(), 0)
                    ON CONFLICT (email) DO UPDATE SET
                        google_sub = EXCLUDED.google_sub,
                        name = EXCLUDED.name,
                        role = EXCLUDED.role,
                        last_login = NOW()
                    RETURNING user_id, token_version;
                    """,
                    (email, google_sub, name, role),
                )
                user_row = cur.fetchone()
            conn.commit()
        except Exception as e:
            conn.rollback()
            app.logger.exception("Failed to upsert user record: %s", str(e))
            flash("An error occurred during sign in. Please try again.", "error")
            return redirect(url_for("home"))
        finally:
            cur.close()
            return_db(conn)

        user_id, token_version = user_row[0], user_row[1]

        next_url = session.pop("post_login_redirect", None)
        session.clear()
        session.permanent = True
        session["user_id"] = user_id
        session["email"] = email
        session["name"] = name
        session["role"] = role
        session["token_version"] = token_version

        if next_url and not is_safe_redirect(next_url):
            next_url = None

        return redirect(next_url or url_for("home"))

    @app.route("/logout")
    def logout():
        user_id = session.get("user_id")
        if user_id:
            conn = get_db()
            cur = conn.cursor()
            try:
                cur.execute(
                    "UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE user_id = %s",
                    (user_id,),
                )
                conn.commit()
            except Exception:
                conn.rollback()
            finally:
                cur.close()
                return_db(conn)
        session.clear()
        return redirect(url_for("home"))
