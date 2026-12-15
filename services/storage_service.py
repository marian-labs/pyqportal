import os
import re
import tempfile
from pathlib import Path
from typing import Optional

import config
from extensions import staging_supabase, supabase

_SAFE_REL_PATH_RE = re.compile(r"^[A-Za-z0-9_./-]+$")


def is_local_storage() -> bool:
    return config.STORAGE_BACKEND == "local"


def ensure_local_dirs() -> None:
    os.makedirs(os.path.join(config.LOCAL_STORAGE_DIR, "papers"), exist_ok=True)
    os.makedirs(os.path.join(config.LOCAL_STORAGE_DIR, "staging"), exist_ok=True)


def _safe_local_path(rel_path: str) -> str:
    if not rel_path or rel_path.startswith("/") or not _SAFE_REL_PATH_RE.match(rel_path) or ".." in rel_path.split("/"):
        raise ValueError(f"Unsafe storage path: {rel_path!r}")
    base = Path(config.LOCAL_STORAGE_DIR).resolve()
    target = (base / rel_path).resolve()
    if base not in target.parents and target != base:
        raise ValueError(f"Path escapes storage root: {rel_path!r}")
    return str(target)


def _write_atomic_bytes(abs_path: str, file_bytes: bytes) -> None:
    """Write bytes to a sibling temp file and atomically replace target path."""
    parent_dir = os.path.dirname(abs_path)
    os.makedirs(parent_dir, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_", suffix=".pdf", dir=parent_dir)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(file_bytes)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, abs_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise


def save_paper_bytes(rel_path: str, file_bytes: bytes) -> str:
    """Save published paper PDF bytes and return canonical public_id / path."""
    if is_local_storage():
        ensure_local_dirs()
        norm_rel = rel_path if rel_path.startswith("papers/") else f"papers/{rel_path.lstrip('/')}"
        abs_path = _safe_local_path(norm_rel)
        _write_atomic_bytes(abs_path, file_bytes)
        return norm_rel

    if supabase is None:
        raise RuntimeError("Supabase main storage client is not configured.")
    supabase.storage.from_(config.SUPABASE_BUCKET).upload(
        rel_path,
        file_bytes,
        file_options={"content-type": "application/pdf"},
    )
    return rel_path


def get_paper_url(rel_path: str, paper_id: Optional[int] = None) -> str:
    if is_local_storage():
        return f"/paper/{paper_id}/view" if paper_id else ""
    if supabase is None:
        return ""
    return supabase.storage.from_(config.SUPABASE_BUCKET).get_public_url(rel_path)


def _get_local_abs_path(rel_path: Optional[str], prefix: str) -> Optional[str]:
    if not rel_path or not is_local_storage():
        return None
    norm_rel = rel_path if rel_path.startswith(prefix) else f"{prefix}{rel_path.lstrip('/')}"
    try:
        abs_path = _safe_local_path(norm_rel)
        if os.path.isfile(abs_path) and os.path.getsize(abs_path) > 0:
            return abs_path
    except ValueError:
        return None
    return None


def _delete_storage_file(rel_path: Optional[str], prefix: str, remote_client, bucket: str) -> None:
    if not rel_path:
        return
    if is_local_storage():
        abs_path = _get_local_abs_path(rel_path, prefix)
        if abs_path and os.path.exists(abs_path):
            os.remove(abs_path)
        return
    if remote_client is not None:
        remote_client.storage.from_(bucket).remove([rel_path])


def get_local_paper_abs_path(public_id: Optional[str]) -> Optional[str]:
    return _get_local_abs_path(public_id, "papers/")


def delete_paper_file(public_id: Optional[str]) -> None:
    _delete_storage_file(public_id, "papers/", supabase, config.SUPABASE_BUCKET)


def save_staging_bytes(rel_path: str, file_bytes: bytes) -> str:
    if is_local_storage():
        ensure_local_dirs()
        norm_rel = rel_path if rel_path.startswith("staging/") else f"staging/{rel_path.lstrip('/')}"
        abs_path = _safe_local_path(norm_rel)
        _write_atomic_bytes(abs_path, file_bytes)
        return norm_rel

    if staging_supabase is None:
        raise RuntimeError("Supabase staging storage client is not configured.")
    staging_supabase.storage.from_(config.STAGING_BUCKET).upload(
        rel_path,
        file_bytes,
        file_options={"content-type": "application/pdf"},
    )
    return rel_path


def read_staging_bytes(staging_path: str) -> bytes:
    if is_local_storage():
        norm_rel = staging_path if staging_path.startswith("staging/") else f"staging/{staging_path.lstrip('/')}"
        abs_path = _safe_local_path(norm_rel)
        with open(abs_path, "rb") as f:
            return f.read()
    if staging_supabase is None:
        raise RuntimeError("Supabase staging storage client is not configured.")
    return staging_supabase.storage.from_(config.STAGING_BUCKET).download(staging_path)


def get_local_staging_abs_path(staging_path: Optional[str]) -> Optional[str]:
    return _get_local_abs_path(staging_path, "staging/")


def delete_staging_file(staging_path: Optional[str]) -> None:
    _delete_storage_file(staging_path, "staging/", staging_supabase, config.STAGING_BUCKET)
