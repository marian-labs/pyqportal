import time
import psycopg2
from psycopg2 import pool
import config

_CONN_IDLE_TIMEOUT = 30
_conn_last_used = {}

# DB Connection Pool
try:
    db_pool = pool.ThreadedConnectionPool(2, 20, config.DATABASE_URL, connect_timeout=10)
except Exception:
    db_pool = None


def get_db():
    if db_pool is None:
        return psycopg2.connect(config.DATABASE_URL, connect_timeout=10)

    conn = None
    for attempt in range(6):
        try:
            conn = db_pool.getconn()
            break
        except pool.PoolError:
            if attempt == 5:
                raise
            time.sleep(0.05 * (attempt + 1))

    now = time.time()
    conn_id = id(conn)
    last_used = _conn_last_used.get(conn_id, 0)

    # Health check only if connection has been idle for > 30s or is closed
    if getattr(conn, 'closed', 0) != 0 or (now - last_used) > _CONN_IDLE_TIMEOUT:
        try:
            cur = conn.cursor()
            cur.execute("SELECT 1")
            cur.close()
            conn.rollback()
        except Exception:
            _conn_last_used.pop(conn_id, None)
            try:
                db_pool.putconn(conn, close=True)
            except Exception:
                pass
            conn = db_pool.getconn()
            _conn_last_used[id(conn)] = now
            return conn

    _conn_last_used[conn_id] = now
    return conn


def return_db(conn):
    try:
        if conn:
            if getattr(conn, "closed", 1) == 0 and conn.info.transaction_status != psycopg2.extensions.TRANSACTION_STATUS_IDLE:
                conn.rollback()
            _conn_last_used[id(conn)] = time.time()
            db_pool.putconn(conn)
    except Exception:
        _conn_last_used.pop(id(conn), None)
        try:
            conn.close()
        except Exception:
            pass


def init_db():
    conn = get_db()
    cur = conn.cursor()
    try:
        cur.execute("""
            CREATE TABLE IF NOT EXISTS departments (
                department_id SERIAL PRIMARY KEY,
                slug VARCHAR(50) UNIQUE NOT NULL,
                name VARCHAR(100) NOT NULL,
                code VARCHAR(20),
                description TEXT,
                is_active BOOLEAN DEFAULT true,
                display_order INTEGER DEFAULT 0,
                stream VARCHAR(50) DEFAULT 'FYUGP',
                allow_mdc_vac BOOLEAN DEFAULT true,
                folder_color VARCHAR(20),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS users (
                user_id SERIAL PRIMARY KEY,
                username VARCHAR(100) UNIQUE,
                password_hash TEXT,
                email VARCHAR(255) UNIQUE,
                google_sub VARCHAR(255) UNIQUE,
                name VARCHAR(255),
                role VARCHAR(20) NOT NULL DEFAULT 'user',
                last_login TIMESTAMP,
                token_version INTEGER DEFAULT 0,
                approved_papers_count INTEGER DEFAULT 0
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS subjects (
                subject_id SERIAL PRIMARY KEY,
                subject_name VARCHAR(255) NOT NULL,
                semester INTEGER,
                department VARCHAR(50),
                department_id INTEGER REFERENCES departments(department_id),
                course_type VARCHAR(20) DEFAULT 'CORE'
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS question_papers (
                paper_id SERIAL PRIMARY KEY,
                subject_id INTEGER REFERENCES subjects(subject_id),
                year INTEGER,
                file_name VARCHAR(255),
                file_path VARCHAR(255),
                exam_type VARCHAR(100),
                upload_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                file_url TEXT,
                public_id TEXT,
                ai_analysis TEXT,
                file_size BIGINT,
                user_id INTEGER REFERENCES users(user_id)
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS pending_subjects (
                id SERIAL PRIMARY KEY,
                subject_name VARCHAR(255) NOT NULL,
                department VARCHAR(100) NOT NULL,
                department_id INTEGER REFERENCES departments(department_id),
                semester INTEGER NOT NULL,
                course_type VARCHAR(20) NOT NULL DEFAULT 'CORE',
                user_id INTEGER REFERENCES users(user_id),
                status VARCHAR(20) NOT NULL DEFAULT 'pending',
                resolved_subject_id INTEGER REFERENCES subjects(subject_id),
                submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                reviewed_at TIMESTAMP
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS pending_papers (
                id SERIAL PRIMARY KEY,
                subject_id INTEGER REFERENCES subjects(subject_id),
                year INTEGER,
                exam_type VARCHAR(100),
                file_name VARCHAR(255),
                staging_path VARCHAR(255),
                submitted_by_ip VARCHAR(50),
                submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                status VARCHAR(20) DEFAULT 'pending',
                file_size BIGINT,
                user_id INTEGER REFERENCES users(user_id)
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS pending_subjects (
                id SERIAL PRIMARY KEY,
                subject_name VARCHAR(255) NOT NULL,
                department VARCHAR(100) NOT NULL,
                department_id INTEGER REFERENCES departments(department_id),
                semester INTEGER NOT NULL,
                course_type VARCHAR(20) NOT NULL DEFAULT 'CORE',
                user_id INTEGER REFERENCES users(user_id),
                status VARCHAR(20) NOT NULL DEFAULT 'pending',
                resolved_subject_id INTEGER REFERENCES subjects(subject_id),
                submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                reviewed_at TIMESTAMP
            );
        """)

        # Alter table if needed for existing DB
        cur.execute("ALTER TABLE departments DROP COLUMN IF EXISTS is_coming_soon;")
        cur.execute("ALTER TABLE departments ADD COLUMN IF NOT EXISTS allow_mdc_vac BOOLEAN DEFAULT true;")
        cur.execute("ALTER TABLE departments ADD COLUMN IF NOT EXISTS folder_color VARCHAR(20);")
        cur.execute("UPDATE departments SET allow_mdc_vac = false WHERE LOWER(slug) IN ('bca', 'bba') AND allow_mdc_vac IS TRUE;")
        cur.execute("""
            UPDATE departments SET folder_color = CASE LOWER(slug)
                WHEN 'bca' THEN '#3b82f6'
                WHEN 'bba' THEN '#8b5cf6'
                WHEN 'bcom' THEN '#10b981'
                WHEN 'bsc-math' THEN '#f59e0b'
                WHEN 'msc-physics' THEN '#ec4899'
                ELSE (ARRAY['#3b82f6','#8b5cf6','#10b981','#f59e0b','#ec4899','#06b6d4','#6366f1','#f97316','#14b8a6','#a855f7'])[1 + (ABS(HASHTEXT(LOWER(slug))) % 10)]
            END
            WHERE folder_color IS NULL OR TRIM(folder_color) = '';
        """)
        cur.execute("ALTER TABLE subjects ADD COLUMN IF NOT EXISTS course_type VARCHAR(20) DEFAULT 'CORE';")
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_papers_count INTEGER DEFAULT 0;")
        cur.execute("ALTER TABLE pending_papers ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(user_id);")
        cur.execute("ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(user_id);")

        # Indexes for query performance optimization
        cur.execute("CREATE INDEX IF NOT EXISTS idx_departments_slug_active ON departments(slug, is_active);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_departments_slug_lower ON departments(LOWER(slug));")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_department_id ON subjects(department_id);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_dept_lower ON subjects(LOWER(department));")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_dept_sem ON subjects(department_id, semester);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_course_type_sem ON subjects(course_type, semester);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_subject_id ON question_papers(subject_id);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_subject_year ON question_papers(subject_id, year DESC);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_upload_date ON question_papers(upload_date);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_user_id ON question_papers(user_id);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_status ON pending_papers(status);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_subject_id ON pending_papers(subject_id);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_user_id ON pending_papers(user_id);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_status_submitted ON pending_papers(status, submitted_at DESC);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_qp_subj_yr_exam ON question_papers(subject_id, year, exam_type);")
        cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_qp_subj_yr_exam_norm ON question_papers(subject_id, year, LOWER(TRIM(exam_type)));")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_pp_subj_yr_exam ON pending_papers(subject_id, year, exam_type) WHERE status = 'pending';")
        cur.execute("DROP INDEX IF EXISTS idx_pp_subj_yr_exam_active;")
        cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_pp_subj_yr_exam_active ON pending_papers(subject_id, year, LOWER(TRIM(exam_type))) WHERE status IN ('pending', 'processing');")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_subjects_status ON pending_subjects(status, submitted_at DESC);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_users_last_login ON users(last_login DESC NULLS LAST, user_id DESC);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);")
        cur.execute("CREATE INDEX IF NOT EXISTS idx_users_approved_papers ON users(approved_papers_count DESC);")

        # pg_trgm extension & GIN indexes for fast typo-tolerant search
        try:
            cur.execute("SAVEPOINT sp_trgm;")
            cur.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm;")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_name_trgm ON subjects USING GIN (subject_name gin_trgm_ops);")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_qp_exam_type_trgm ON question_papers USING GIN (exam_type gin_trgm_ops);")
            cur.execute("RELEASE SAVEPOINT sp_trgm;")
        except Exception:
            cur.execute("ROLLBACK TO SAVEPOINT sp_trgm;")

        conn.commit()
    finally:
        cur.close()
        return_db(conn)
