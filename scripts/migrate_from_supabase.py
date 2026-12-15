import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
import os
import shutil
import sys
import uuid
import zipfile

from dotenv import load_dotenv
import psycopg2
from psycopg2.extras import execute_values
import requests
from supabase import create_client

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT_DIR)


def is_valid_pdf(data: bytes) -> bool:
    return bool(data) and data[:5] == b"%PDF-"


def download_qp_pdf(row, main_sb, main_bucket):
    paper_id, subject_id, year, file_url, public_id = row
    data = None
    err = None

    if file_url and file_url.startswith(("http://", "https://")):
        try:
            r = requests.get(file_url, timeout=30)
            if r.status_code == 200 and is_valid_pdf(r.content):
                data = r.content
            else:
                err = f"HTTP {r.status_code} or invalid PDF from file_url"
        except Exception as e:
            err = str(e)

    if data is None and public_id and main_sb is not None:
        try:
            b = main_sb.storage.from_(main_bucket).download(public_id)
            if is_valid_pdf(b):
                data = b
                err = None
            else:
                err = "Invalid PDF bytes from main bucket"
        except Exception as e:
            err = f"{err}; bucket download failed: {e}"

    if data is None:
        return paper_id, None, None, err or "No valid source URL or public_id"

    yr_part = year if year else "unknown"
    subj_part = subject_id if subject_id else "0"
    rel_path = f"papers/{subj_part}/{yr_part}/{paper_id}_{uuid.uuid4().hex[:8]}.pdf"
    return paper_id, rel_path, data, None


def download_pending_pdf(row, staging_sb, staging_bucket, main_sb=None, main_bucket=None):
    pending_id, subject_id, year, staging_path, status = row
    if status not in ("pending", "processing") or not staging_path or staging_sb is None:
        return pending_id, None, None, None

    try:
        b = None
        try:
            b = staging_sb.storage.from_(staging_bucket).download(staging_path)
        except Exception as staging_err:
            # Recover partial approval where file moved to main bucket while row stayed 'processing'
            if status == "processing" and main_sb is not None and main_bucket and subject_id and year:
                folder = f"{subject_id}/{year}"
                items = main_sb.storage.from_(main_bucket).list(folder) or []
                pdfs = [it.get("name") for it in items if (it.get("name") or "").lower().endswith(".pdf")]
                if len(pdfs) == 1:
                    b = main_sb.storage.from_(main_bucket).download(f"{folder}/{pdfs[0]}")
            if b is None:
                raise staging_err

        if not is_valid_pdf(b):
            return pending_id, None, None, "Invalid PDF bytes from staging bucket"
        yr_part = year if year else "unknown"
        subj_part = subject_id if subject_id else "0"
        rel_path = f"staging/{subj_part}/{yr_part}/{pending_id}_{uuid.uuid4().hex[:8]}.pdf"
        return pending_id, rel_path, b, None
    except Exception as e:
        return pending_id, None, None, str(e)


def init_target_schema(target_cur):
    target_cur.execute("""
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
        CREATE TABLE IF NOT EXISTS subjects (
            subject_id SERIAL PRIMARY KEY,
            subject_name VARCHAR(255) NOT NULL,
            semester INTEGER,
            department VARCHAR(50),
            department_id INTEGER REFERENCES departments(department_id),
            course_type VARCHAR(20) DEFAULT 'CORE'
        );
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
    target_cur.execute("ALTER TABLE departments ADD COLUMN IF NOT EXISTS allow_mdc_vac BOOLEAN DEFAULT true;")
    target_cur.execute("ALTER TABLE departments ADD COLUMN IF NOT EXISTS folder_color VARCHAR(20);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_departments_slug_active ON departments(slug, is_active);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_department_id ON subjects(department_id);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_dept_sem ON subjects(department_id, semester);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_course_type_sem ON subjects(course_type, semester);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_subject_id ON question_papers(subject_id);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_subject_year ON question_papers(subject_id, year DESC);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_upload_date ON question_papers(upload_date);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_question_papers_user_id ON question_papers(user_id);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_status ON pending_papers(status);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_subject_id ON pending_papers(subject_id);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_user_id ON pending_papers(user_id);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_papers_status_submitted ON pending_papers(status, submitted_at DESC);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_qp_subj_yr_exam ON question_papers(subject_id, year, exam_type);")
    target_cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_qp_subj_yr_exam_norm ON question_papers(subject_id, year, LOWER(TRIM(exam_type)));")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_pp_subj_yr_exam ON pending_papers(subject_id, year, exam_type) WHERE status = 'pending';")
    target_cur.execute("DROP INDEX IF EXISTS idx_pp_subj_yr_exam_active;")
    target_cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_pp_subj_yr_exam_active ON pending_papers(subject_id, year, LOWER(TRIM(exam_type))) WHERE status IN ('pending', 'processing');")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_pending_subjects_status ON pending_subjects(status, submitted_at DESC);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_users_last_login ON users(last_login DESC NULLS LAST, user_id DESC);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);")
    target_cur.execute("CREATE INDEX IF NOT EXISTS idx_users_approved_papers ON users(approved_papers_count DESC);")
    try:
        target_cur.execute("SAVEPOINT sp_trgm;")
        target_cur.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm;")
        target_cur.execute("CREATE INDEX IF NOT EXISTS idx_subjects_name_trgm ON subjects USING GIN (subject_name gin_trgm_ops);")
        target_cur.execute("CREATE INDEX IF NOT EXISTS idx_qp_exam_type_trgm ON question_papers USING GIN (exam_type gin_trgm_ops);")
        target_cur.execute("RELEASE SAVEPOINT sp_trgm;")
    except Exception:
        target_cur.execute("ROLLBACK TO SAVEPOINT sp_trgm;")


def main():
    parser = argparse.ArgumentParser(description="Migrate Supabase DB + PDFs to local Docker Postgres & storage zip.")
    parser.add_argument("--env-file", default=os.path.join(ROOT_DIR, ".env"))
    parser.add_argument("--source-db", default=None, help="Source Supabase Postgres URL (defaults to SUPABASE_DATABASE_URL)")
    parser.add_argument("--target-db", default=None, help="Target Postgres URL (defaults to Docker DATABASE_URL or LOCAL_DATABASE_URL)")
    parser.add_argument("--out-dir", default=os.path.join(ROOT_DIR, "migration_output"))
    parser.add_argument("--install-to-storage", action="store_true", help="Copy downloaded PDFs into LOCAL_STORAGE_DIR (auto-enabled when STORAGE_BACKEND=local)")
    parser.add_argument("--skip-storage-install", action="store_true", help="Skip copying PDFs into LOCAL_STORAGE_DIR")
    args = parser.parse_args()

    if os.path.isfile(args.env_file):
        load_dotenv(args.env_file, override=False)

    source_db_url = args.source_db or os.getenv("SUPABASE_DATABASE_URL")
    if not source_db_url:
        env_db = os.getenv("DATABASE_URL", "")
        if env_db and "@db:" not in env_db:
            source_db_url = env_db
    if not source_db_url:
        raise RuntimeError("Source Supabase DB URL missing: set SUPABASE_DATABASE_URL in .env or pass --source-db")

    target_db_url = args.target_db
    if not target_db_url:
        env_db = os.getenv("DATABASE_URL", "")
        if env_db and ("@db:" in env_db or "@127.0.0.1:" in env_db or "@localhost:" in env_db):
            target_db_url = env_db
        else:
            target_db_url = os.getenv("LOCAL_DATABASE_URL")
    if not target_db_url:
        pg_user = os.getenv("POSTGRES_USER")
        pg_pass = os.getenv("POSTGRES_PASSWORD")
        pg_db = os.getenv("POSTGRES_DB")
        pg_port = os.getenv("PG_HOST_PORT", "5433")
        if not (pg_user and pg_pass and pg_db):
            raise RuntimeError("Target DB config missing: set DATABASE_URL, LOCAL_DATABASE_URL, or POSTGRES_* in .env")
        target_db_url = f"postgresql://{pg_user}:{pg_pass}@127.0.0.1:{pg_port}/{pg_db}"

    main_sb = (
        create_client(os.getenv("SUPABASE_URL"), os.getenv("SUPABASE_KEY"))
        if os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_KEY")
        else None
    )
    staging_sb = (
        create_client(os.getenv("STAGING_SUPABASE_URL"), os.getenv("STAGING_SUPABASE_KEY"))
        if os.getenv("STAGING_SUPABASE_URL") and os.getenv("STAGING_SUPABASE_KEY")
        else None
    )
    main_bucket = os.getenv("SUPABASE_BUCKET", "question-papers")
    staging_bucket = os.getenv("STAGING_SUPABASE_BUCKET", "pending-uploads")

    os.makedirs(args.out_dir, exist_ok=True)
    storage_export_dir = os.path.join(args.out_dir, "storage")
    os.makedirs(os.path.join(storage_export_dir, "papers"), exist_ok=True)
    os.makedirs(os.path.join(storage_export_dir, "staging"), exist_ok=True)

    print("1. Connecting to Source (Supabase) & Target (Docker Postgres)...")
    src_conn = psycopg2.connect(source_db_url)
    tgt_conn = psycopg2.connect(target_db_url)
    src_cur = src_conn.cursor()
    tgt_cur = tgt_conn.cursor()

    try:
        # Export 5 tables
        src_cur.execute("""
            SELECT department_id, slug, name, code, description, is_active, display_order, stream, created_at, folder_color, allow_mdc_vac
            FROM departments ORDER BY department_id
        """)
        departments = src_cur.fetchall()

        src_cur.execute("""
            SELECT user_id, username, password_hash, email, google_sub, name, role, last_login, token_version, approved_papers_count
            FROM users ORDER BY user_id
        """)
        users = src_cur.fetchall()

        src_cur.execute("""
            SELECT subject_id, subject_name, semester, department, department_id, COALESCE(course_type, 'CORE')
            FROM subjects ORDER BY subject_id
        """)
        subjects = src_cur.fetchall()

        src_cur.execute("""
            SELECT paper_id, subject_id, year, file_name, file_path, exam_type, upload_date, file_url, public_id, ai_analysis, file_size, user_id
            FROM question_papers ORDER BY paper_id
        """)
        question_papers = src_cur.fetchall()

        src_cur.execute("""
            SELECT id, subject_id, year, exam_type, file_name, staging_path, submitted_by_ip, submitted_at, status, file_size, user_id
            FROM pending_papers ORDER BY id
        """)
        pending_papers = src_cur.fetchall()

        src_cur.execute("SELECT to_regclass('public.pending_subjects');")
        if src_cur.fetchone()[0]:
            src_cur.execute("""
                SELECT id, subject_name, department, department_id, semester, course_type, user_id, status, resolved_subject_id, submitted_at, reviewed_at
                FROM pending_subjects ORDER BY id
            """)
            pending_subjects = src_cur.fetchall()
        else:
            pending_subjects = []

        print(
            f"   Exported rows -> departments: {len(departments)}, users: {len(users)}, "
            f"subjects: {len(subjects)}, question_papers: {len(question_papers)}, pending_papers: {len(pending_papers)}, pending_subjects: {len(pending_subjects)}"
        )

        # Download question_papers PDFs in parallel
        print("2. Downloading & verifying all question_papers PDFs...")
        qp_tasks = [(r[0], r[1], r[2], r[7], r[8]) for r in question_papers]
        qp_file_map = {}
        qp_errors = []
        with ThreadPoolExecutor(max_workers=8) as ex:
            futures = [ex.submit(download_qp_pdf, t, main_sb, main_bucket) for t in qp_tasks]
            for fut in as_completed(futures):
                pid, rel_path, data, err = fut.result()
                if err:
                    qp_errors.append((pid, err))
                else:
                    abs_out = os.path.join(storage_export_dir, rel_path)
                    os.makedirs(os.path.dirname(abs_out), exist_ok=True)
                    with open(abs_out, "wb") as f:
                        f.write(data)
                    qp_file_map[pid] = (rel_path, len(data))

        print(f"   question_papers PDFs verified: {len(qp_file_map)}/{len(question_papers)}, errors: {len(qp_errors)}")
        if qp_errors:
            for pid, err in qp_errors:
                print(f"   [ERROR] paper_id={pid}: {err}")
            raise RuntimeError(f"Aborting migration: {len(qp_errors)} question paper PDFs failed to download/verify.")

        # Download active pending_papers PDFs
        print("3. Downloading & verifying active pending_papers PDFs...")
        pp_tasks = [(r[0], r[1], r[2], r[5], r[8]) for r in pending_papers]
        pp_file_map = {}
        pp_errors = []
        with ThreadPoolExecutor(max_workers=6) as ex:
            futures = [ex.submit(download_pending_pdf, t, staging_sb, staging_bucket, main_sb, main_bucket) for t in pp_tasks]
            for fut in as_completed(futures):
                pid, rel_path, data, err = fut.result()
                if err:
                    pp_errors.append((pid, err))
                elif rel_path and data:
                    abs_out = os.path.join(storage_export_dir, rel_path)
                    os.makedirs(os.path.dirname(abs_out), exist_ok=True)
                    with open(abs_out, "wb") as f:
                        f.write(data)
                    pp_file_map[pid] = (rel_path, len(data))

        if pp_errors:
            for pid, err in pp_errors:
                print(f"   [ERROR] pending_id={pid}: {err}")
            raise RuntimeError(f"Aborting migration: {len(pp_errors)} active pending PDFs failed.")
        print(f"   Active pending_papers PDFs verified: {len(pp_file_map)}")

        # Create reproducible zip archive
        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        zip_path = os.path.join(args.out_dir, f"pyqportal_migration_{ts}.zip")
        print(f"4. Creating verified zip archive: {zip_path}")
        manifest = {
            "created_at_utc": ts,
            "counts": {
                "departments": len(departments),
                "users": len(users),
                "subjects": len(subjects),
                "question_papers": len(question_papers),
                "pending_papers": len(pending_papers),
                "qp_pdfs": len(qp_file_map),
                "pending_pdfs": len(pp_file_map),
            },
            "total_pdf_bytes": sum(sz for _, sz in qp_file_map.values()) + sum(sz for _, sz in pp_file_map.values()),
        }
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest, indent=2))
            for root_p, _, files in os.walk(storage_export_dir):
                for fn in files:
                    full_p = os.path.join(root_p, fn)
                    arcname = os.path.relpath(full_p, args.out_dir).replace("\\", "/")
                    zf.write(full_p, arcname)

        # Initialize target schema & import into Docker Postgres
        print("5. Initializing target Postgres schema & importing 5 tables...")
        init_target_schema(tgt_cur)
        tgt_cur.execute("TRUNCATE TABLE pending_subjects, pending_papers, question_papers, subjects, users, departments RESTART IDENTITY CASCADE;")

        if departments:
            default_colors = {
                "bca": "#3b82f6",
                "bba": "#8b5cf6",
                "bcom": "#10b981",
                "bsc-math": "#f59e0b",
                "msc-physics": "#ec4899",
            }
            palette = ["#3b82f6", "#8b5cf6", "#10b981", "#f59e0b", "#ec4899", "#06b6d4", "#6366f1", "#f97316", "#14b8a6", "#a855f7"]
            dept_rows = []
            for idx, r in enumerate(departments):
                slug_l = str(r[1]).lower()
                if len(r) > 10 and r[10] is not None:
                    allow_mv = bool(r[10])
                else:
                    allow_mv = False if slug_l in ("bca", "bba") else True
                fcolor = r[9] if len(r) > 9 and r[9] else default_colors.get(slug_l, palette[idx % len(palette)])
                dept_rows.append((*r[:9], allow_mv, fcolor))
            execute_values(
                tgt_cur,
                """
                INSERT INTO departments
                (department_id, slug, name, code, description, is_active, display_order, stream, created_at, allow_mdc_vac, folder_color)
                VALUES %s
                """,
                dept_rows,
            )

        if users:
            execute_values(
                tgt_cur,
                """
                INSERT INTO users
                (user_id, username, password_hash, email, google_sub, name, role, last_login, token_version, approved_papers_count)
                VALUES %s
                """,
                users,
            )

        if subjects:
            execute_values(
                tgt_cur,
                """
                INSERT INTO subjects
                (subject_id, subject_name, semester, department, department_id, course_type)
                VALUES %s
                """,
                subjects,
            )

        if question_papers:
            qp_rows = []
            for r in question_papers:
                pid, sid, yr, fname, fpath, ex_type, up_dt, _furl, _pub_id, ai_an, fsize, uid = r
                new_rel, actual_sz = qp_file_map[pid]
                qp_rows.append((
                    pid, sid, yr, fname, fpath, ex_type, up_dt,
                    f"/paper/{pid}/view", new_rel, ai_an, fsize or actual_sz, uid,
                ))
            execute_values(
                tgt_cur,
                """
                INSERT INTO question_papers
                (paper_id, subject_id, year, file_name, file_path, exam_type, upload_date, file_url, public_id, ai_analysis, file_size, user_id)
                VALUES %s
                """,
                qp_rows,
            )

        if pending_papers:
            pp_rows = []
            for r in pending_papers:
                pid, sid, yr, ex_type, fname, st_path, ip, sub_at, st, fsize, uid = r
                if pid in pp_file_map:
                    new_st_path, actual_sz = pp_file_map[pid]
                    fsize = fsize or actual_sz
                else:
                    new_st_path = st_path
                pp_rows.append((pid, sid, yr, ex_type, fname, new_st_path, ip, sub_at, st, fsize, uid))
            execute_values(
                tgt_cur,
                """
                INSERT INTO pending_papers
                (id, subject_id, year, exam_type, file_name, staging_path, submitted_by_ip, submitted_at, status, file_size, user_id)
                VALUES %s
                """,
                pp_rows,
            )

        if pending_subjects:
            execute_values(
                tgt_cur,
                """
                INSERT INTO pending_subjects
                (id, subject_name, department, department_id, semester, course_type, user_id, status, resolved_subject_id, submitted_at, reviewed_at)
                VALUES %s
                """,
                pending_subjects,
            )

        # Reset all SERIAL sequences
        seq_updates = [
            ("departments", "department_id"),
            ("users", "user_id"),
            ("subjects", "subject_id"),
            ("question_papers", "paper_id"),
            ("pending_papers", "id"),
            ("pending_subjects", "id"),
        ]
        for tbl, col in seq_updates:
            tgt_cur.execute(
                f"SELECT setval(pg_get_serial_sequence('{tbl}', '{col}'), COALESCE((SELECT MAX({col}) FROM {tbl}), 1), true);"
            )

        tgt_conn.commit()

        should_install = (args.install_to_storage or os.getenv("STORAGE_BACKEND", "").lower() == "local") and not args.skip_storage_install
        if should_install:
            local_storage_dir = os.getenv("LOCAL_STORAGE_DIR", os.path.join(ROOT_DIR, "storage"))
            print(f"   Installing PDFs into LOCAL_STORAGE_DIR: {local_storage_dir}")
            for sub in ("papers", "staging"):
                src_sub = os.path.join(storage_export_dir, sub)
                dst_sub = os.path.join(local_storage_dir, sub)
                if os.path.isdir(src_sub):
                    shutil.copytree(src_sub, dst_sub, dirs_exist_ok=True)

        # Reconcile counts
        print("6. Reconciliation Report:")
        for tbl in ["departments", "users", "subjects", "question_papers", "pending_papers", "pending_subjects"]:
            tgt_cur.execute(f"SELECT COUNT(*) FROM {tbl};")
            cnt = tgt_cur.fetchone()[0]
            print(f"   {tbl:18s}: {cnt} rows imported")
        print(f"   Zip backup created : {zip_path}")
        print(f"   Storage dir ready  : {storage_export_dir}")
        print("MIGRATION COMPLETED SUCCESSFULLY!")

    except Exception:
        tgt_conn.rollback()
        raise
    finally:
        src_cur.close()
        tgt_cur.close()
        src_conn.close()
        tgt_conn.close()


if __name__ == "__main__":
    main()
