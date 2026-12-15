import time
import uuid

from models import (
    clear_departments_cache,
    get_db,
    return_db,
)
from services.storage_service import (
    delete_paper_file,
    delete_staging_file,
    get_paper_url,
    is_local_storage,
    read_staging_bytes,
    save_paper_bytes,
)

import threading

_approval_tasks = {}
_approval_lock = threading.Lock()


def get_approval_task(pending_id):
    with _approval_lock:
        return _approval_tasks.get(pending_id)


def set_approval_task(pending_id, payload):
    with _approval_lock:
        _approval_tasks[pending_id] = payload


def pop_approval_task(pending_id):
    with _approval_lock:
        return _approval_tasks.pop(pending_id, None)


def run_approval_background(
    app_obj, pending_id, subject_id, year, exam_type, file_name, staging_path, submitter_user_id
):
    """
    Executes PDF download from staging, storage upload/save,
    and database insertion in a background worker thread.
    """
    with app_obj.app_context():
        conn = get_db()
        cur = conn.cursor()
        stored_public_id = None
        try:
            file_bytes = read_staging_bytes(staging_path)

            rel_path = f"{subject_id}/{year}/{uuid.uuid4()}.pdf"
            stored_public_id = save_paper_bytes(rel_path, file_bytes)
            initial_url = get_paper_url(stored_public_id)

            cur.execute(
                """
                INSERT INTO question_papers
                (subject_id, year, file_name, file_url, exam_type, public_id, file_size, user_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING paper_id
                """,
                (subject_id, year, file_name, initial_url, exam_type, stored_public_id, len(file_bytes), submitter_user_id),
            )
            new_paper_id = cur.fetchone()[0]

            if is_local_storage():
                cur.execute(
                    "UPDATE question_papers SET file_url = %s WHERE paper_id = %s",
                    (f"/paper/{new_paper_id}/view", new_paper_id),
                )

            cur.execute(
                "UPDATE pending_papers SET status = 'approved', file_size = %s WHERE id = %s AND status = 'processing'",
                (len(file_bytes), pending_id),
            )
            if cur.rowcount > 0 and submitter_user_id:
                cur.execute(
                    """
                    UPDATE users
                    SET approved_papers_count = COALESCE(approved_papers_count, 0) + 1
                    WHERE user_id = %s
                    """,
                    (submitter_user_id,),
                )

            conn.commit()
            clear_departments_cache()

            try:
                delete_staging_file(staging_path)
            except Exception:
                pass

            set_approval_task(
                pending_id,
                {
                    "status": "completed",
                    "file_name": file_name,
                    "message": "Paper approved and published successfully.",
                    "completed_at": time.time(),
                },
            )
        except Exception as e:
            try:
                conn.rollback()
            except Exception:
                pass
            if stored_public_id:
                try:
                    delete_paper_file(stored_public_id)
                except Exception:
                    pass
            app_obj.logger.exception(f"Background approval failed for pending_id {pending_id}: {e}")
            try:
                cur.execute(
                    "UPDATE pending_papers SET status = 'pending' WHERE id = %s AND status = 'processing'",
                    (pending_id,),
                )
                conn.commit()
            except Exception:
                try:
                    conn.rollback()
                except Exception:
                    pass

            err_msg = (
                "This paper was already published by another request."
                if "duplicate key" in str(e).lower() or "unique" in str(e).lower()
                else "Approval failed due to an internal error."
            )
            set_approval_task(
                pending_id,
                {
                    "status": "failed",
                    "file_name": file_name,
                    "error": err_msg,
                    "completed_at": time.time(),
                },
            )
        finally:
            cur.close()
            return_db(conn)
