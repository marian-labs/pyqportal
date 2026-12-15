from routes.admin import register_admin_routes
from routes.auth import register_auth_routes
from routes.papers import register_paper_routes
from routes.public import register_public_routes
from routes.uploads import register_upload_routes


def register_all_routes(app, pdf_cache_dir):
    register_auth_routes(app)
    register_public_routes(app)
    register_paper_routes(app, pdf_cache_dir)
    register_upload_routes(app)
    register_admin_routes(app, pdf_cache_dir)
