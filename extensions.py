from authlib.integrations.flask_client import OAuth
from flask_compress import Compress
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_wtf.csrf import CSRFProtect
from flask import session
from google import genai
from supabase import create_client

import config


def get_user_rate_limit_key():
    """Rate limit per authenticated student account. Falls back to real IP if not logged in."""
    try:
        if session and session.get("user_id"):
            return f"user:{session.get('user_id')}"
    except Exception:
        pass
    return f"ip:{get_remote_address()}"


compress = Compress()
csrf = CSRFProtect()
oauth = OAuth()
limiter = Limiter(
    get_user_rate_limit_key,
    default_limits=[],
    storage_uri="memory://",
)

google = oauth.register(
    name="google",
    client_id=config.GOOGLE_CLIENT_ID,
    client_secret=config.GOOGLE_CLIENT_SECRET,
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={"scope": "openid email profile"},
)

try:
    genai_client = genai.Client(api_key=config.GEMINI_API_KEY) if config.GEMINI_API_KEY else None
except Exception:
    genai_client = None

supabase = (
    create_client(config.SUPABASE_URL, config.SUPABASE_KEY)
    if config.SUPABASE_URL and config.SUPABASE_KEY
    else None
)
staging_supabase = (
    create_client(config.STAGING_SUPABASE_URL, config.STAGING_SUPABASE_KEY)
    if config.STAGING_SUPABASE_URL and config.STAGING_SUPABASE_KEY
    else None
)
