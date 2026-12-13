"""Run only the personal practice locally. No service credentials or persistent data."""

import logging
import os
from pathlib import Path
import secrets
import sys
from time import monotonic

BASE = Path(__file__).resolve().parents[1]
DIST = BASE / "frontend" / "dist"
HOST = "127.0.0.1"
PORT = 4198
URL = f"http://{HOST}:{PORT}/advanced"
IDLE_SECONDS = 2 * 60 * 60


def main():
    # This is a dedicated process. Never import app.py or a deployment environment.
    for key in list(os.environ):
        if key.startswith(("TEAM_", "KAKAO_", "MINI_", "RENDER_", "ASSESSMENT_", "FLASK_")) or key in (
            "DATABASE_URL", "PERSONAL_BETA", "PORT",
        ):
            del os.environ[key]
    sys.path.insert(0, str(BASE))
    from flask import Flask, abort, redirect, request, send_from_directory
    from werkzeug.serving import make_server
    import education_api

    index_file = DIST / "index.html"
    if not index_file.is_file():
        sys.exit("Missing frontend/dist. Run npm run build in frontend first.")
    # Keep the same compiled app and mobile layout. The preview has no other modes.
    page = index_file.read_text(encoding="utf-8").replace("<title>", "<title>[로컬 미리보기] ", 1)
    page = page.replace("</head>", """<style>
      .integrated-app .team-navigation a:not([aria-current]) { display:none }
      .integrated-app .team-navigation { display:flex; align-items:center; flex-wrap:wrap }
      .integrated-app .team-navigation::after { content:"로컬 · 종료 시 기록 삭제"; font-size:0.8rem }
    </style></head>""", 1)

    app = Flask(__name__, static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=1024 * 1024, TEAM_TEACHER_SECRET=secrets.token_hex(32))
    # Different localhost ports otherwise share the same browser cookie name.
    education_api.OWNER_COOKIE = "personal_preview_owner"
    runtime = education_api.register_education(app, ":memory:", classroom_enabled=False, start_runner=False)
    last_visit = monotonic()

    @app.before_request
    def local_only():
        nonlocal last_visit
        if request.remote_addr != HOST or request.host not in (f"{HOST}:{PORT}", f"localhost:{PORT}"):
            abort(403)
        if request.headers.get("Sec-Fetch-Site") == "cross-site" and request.method != "GET":
            abort(403)
        if request.path == "/api/education/classroom/config" and request.method == "GET":
            return {"classroomOnly": False, "publicUrl": "", "defaultTeamCode": None, "teamMode": False}
        if request.path.startswith(("/api/education/team/", "/api/education/classroom/")):
            abort(404)
        if request.path == "/advanced" or request.path.startswith(("/api/education/labs", "/api/education/practices")):
            last_visit = monotonic()

    @app.after_request
    def preview_headers(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Personal-Preview"] = "local-memory"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
            "connect-src 'self'; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        )
        return response

    @app.get("/")
    def home():
        return redirect("/advanced")

    @app.get("/advanced")
    def preview():
        if request.args.get("classroom"):
            return redirect("/advanced")
        return page

    @app.get("/education-assets/<path:filename>")
    def assets(filename):
        return send_from_directory(DIST, filename)

    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    with make_server(HOST, PORT, app, threaded=True) as server:
        server.timeout = 5
        print(f"Private PC preview  {URL}\nTemporary storage. Ctrl+C to stop. Idle timeout 2 hours.", flush=True)
        try:
            while monotonic() - last_visit < IDLE_SECONDS:
                server.handle_request()
        except KeyboardInterrupt:
            pass
        finally:
            runtime.close()


if __name__ == "__main__":
    main()
