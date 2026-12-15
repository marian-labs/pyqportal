import os
from dotenv import load_dotenv

load_dotenv()

# Flask Configuration
SECRET_KEY = os.environ.get("SECRET_KEY")
PORT = int(os.environ.get("PORT", 8000))
DATABASE_URL = os.environ.get("DATABASE_URL")
FLASK_ENV = os.environ.get("FLASK_ENV", "production")
ADMIN_DELETE_PIN = os.environ.get("ADMIN_DELETE_PIN", "").strip()

# Google OAuth Configuration
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET")
GOOGLE_ALLOWED_DOMAIN = os.environ.get("GOOGLE_ALLOWED_DOMAIN", "").strip().lower()
ADMIN_EMAILS = {
    e.strip().lower()
    for e in os.environ.get("ADMIN_EMAILS", "").split(",")
    if e.strip()
}

STORAGE_BACKEND = os.environ.get("STORAGE_BACKEND", "supabase").strip().lower()
LOCAL_STORAGE_DIR = os.environ.get(
    "LOCAL_STORAGE_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "storage"),
)

SUPABASE_URL = os.environ.get("SUPABASE_URL")
SUPABASE_KEY = os.environ.get("SUPABASE_KEY")
SUPABASE_BUCKET = os.environ.get("SUPABASE_BUCKET", "question-papers")

STAGING_SUPABASE_URL = os.environ.get("STAGING_SUPABASE_URL")
STAGING_SUPABASE_KEY = os.environ.get("STAGING_SUPABASE_KEY")
STAGING_BUCKET = os.environ.get("STAGING_SUPABASE_BUCKET", "pending-uploads")

# Google Gemini AI API Key
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")

# Dynamic academic year range & course-type rules (zero-edit long-term config)
MIN_PAPER_YEAR = int(os.environ.get("MIN_PAPER_YEAR", 2024))
COURSE_TYPE_SEMESTER_RULES = {
    "AEC": (1, 2),
    "MDC": (1, 2),
    "VAC": (3, 4),
}

DEPARTMENT_COLOR_PALETTE = [
    "#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899",
    "#06b6d4", "#6366f1", "#f97316", "#14b8a6", "#a855f7",
]

# Allowed upload extensions
ALLOWED_EXTENSIONS = {"pdf"}
