from xml.sax.saxutils import escape as xml_escape

from flask import Response, abort, jsonify, render_template, url_for

from models import (
    get_db,
    get_department_by_slug,
    get_department_papers_and_subjects,
    get_departments,
    get_departments_dict,
    return_db,
)
from utils import login_required


def register_public_routes(app):
    @app.route("/")
    def home():
        paper_count = 0
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT COUNT(*) FROM question_papers")
            paper_count = cur.fetchone()[0] or 0
        except Exception:
            pass
        finally:
            cur.close()
            return_db(conn)

        departments = get_departments(active_only=True)
        bca_paper_count = 0
        for d in departments:
            if d["slug"] == "bca":
                bca_paper_count = d["paper_count"]
                break

        return render_template(
            "index.html",
            paper_count=paper_count,
            bca_paper_count=bca_paper_count,
            departments=departments,
            departments_dict=get_departments_dict(departments),
        )

    @app.route("/papers")
    @login_required
    def view_papers():
        departments = get_departments(active_only=True)
        return render_template(
            "papers_home.html",
            departments=departments,
            departments_dict=get_departments_dict(departments),
        )

    @app.route("/papers/<department>")
    @login_required
    def view_papers_by_department(department):
        department_slug = department.lower()
        dept_obj = get_department_by_slug(department_slug)

        if not dept_obj:
            conn = get_db()
            cur = conn.cursor()
            try:
                cur.execute(
                    "SELECT slug, name FROM departments WHERE LOWER(name) = LOWER(%s) OR LOWER(code) = LOWER(%s)",
                    (department, department),
                )
                row = cur.fetchone()
                if row:
                    department_slug = row[0]
                    dept_obj = get_department_by_slug(department_slug)
            finally:
                cur.close()
                return_db(conn)

        if not dept_obj:
            abort(404)

        department_name = dept_obj["name"]

        try:
            papers, subjects = get_department_papers_and_subjects(department_slug)
            years = sorted({p["year"] for p in papers if p.get("year")}, reverse=True) if papers else []
            return render_template(
                "view.html",
                papers=papers,
                subjects=subjects,
                years=years,
                department_slug=department_slug,
                department_name=department_name,
                department_obj=dept_obj,
                departments=get_departments_dict(),
            )
        except Exception:
            app.logger.exception("Failed to load papers")
            return render_template("500.html"), 500

    @app.route("/about")
    def about():
        return render_template("about.html")

    @app.route("/health")
    def health_check():
        conn = get_db()
        cur = conn.cursor()
        try:
            cur.execute("SELECT 1")
            cur.fetchone()
            resp = jsonify({"status": "ok"})
            resp.headers["Cache-Control"] = "no-store"
            return resp, 200
        except Exception:
            app.logger.exception("Health check DB ping failed")
            resp = jsonify({"status": "error"})
            resp.headers["Cache-Control"] = "no-store"
            return resp, 503
        finally:
            cur.close()
            return_db(conn)

    @app.route("/robots.txt")
    def robots_txt():
        sitemap_url = url_for("sitemap_xml", _external=True)
        lines = [
            "User-agent: *",
            "Allow: /",
            "Allow: /about",
            "Allow: /papers",
            "Disallow: /admin",
            "Disallow: /admin/",
            "Disallow: /upload",
            "Disallow: /user-upload",
            "Disallow: /api/",
            "Disallow: /paper/",
            "Disallow: /analyze/",
            "Disallow: /login",
            "Disallow: /logout",
            f"Sitemap: {sitemap_url}",
        ]
        return Response("\n".join(lines) + "\n", mimetype="text/plain")

    @app.route("/sitemap.xml")
    def sitemap_xml():
        urls = [
            (url_for("home", _external=True), "daily", "1.0"),
            (url_for("view_papers", _external=True), "daily", "0.9"),
            (url_for("about", _external=True), "monthly", "0.7"),
        ]
        for dept in get_departments(active_only=True):
            slug = dept.get("slug")
            if slug:
                urls.append(
                    (url_for("view_papers_by_department", department=slug, _external=True), "weekly", "0.8")
                )

        body = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ]
        for loc, changefreq, priority in urls:
            body.append("  <url>")
            body.append(f"    <loc>{xml_escape(loc)}</loc>")
            body.append(f"    <changefreq>{changefreq}</changefreq>")
            body.append(f"    <priority>{priority}</priority>")
            body.append("  </url>")
        body.append("</urlset>")
        return Response("\n".join(body) + "\n", mimetype="application/xml")
