from models.db import get_db, return_db, init_db
from models.departments import (
    clear_departments_cache,
    get_cache_epoch,
    get_departments,
    get_department_by_slug,
    get_departments_dict,
    is_valid_department,
    get_department_id_by_name_or_slug,
)
from models.subjects import get_subjects
from models.papers import (
    get_department_papers_and_subjects,
    check_duplicate_paper,
    search_papers,
)

__all__ = [
    "get_db",
    "return_db",
    "init_db",
    "clear_departments_cache",
    "get_cache_epoch",
    "get_departments",
    "get_department_by_slug",
    "get_departments_dict",
    "is_valid_department",
    "get_department_id_by_name_or_slug",
    "get_subjects",
    "get_department_papers_and_subjects",
    "check_duplicate_paper",
    "search_papers",
]
