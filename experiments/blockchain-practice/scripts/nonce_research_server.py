"""Ephemeral benchmark host. Only the built nonce UI and local native runner."""

import logging
import os
from pathlib import Path
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1]


def wait_for_parent():
    if os.name != "nt":
        sys.stdin.buffer.read(1)
        return
    # Holding a blocking read on fd 0 can block the Windows runtime when
    # CuPy starts a process or a Python worker inherits standard handles.
    from _winapi import PeekNamedPipe
    import msvcrt
    pipe = msvcrt.get_osfhandle(sys.stdin.fileno())
    try:
        while not PeekNamedPipe(pipe, 0)[0]:
            time.sleep(0.25)
    except BrokenPipeError:
        return


def main():
    if os.environ.get("RENDER") or os.environ.get("RENDER_SERVICE_ID"):
        raise SystemExit("Local experiment only")
    sys.path.insert(0, str(ROOT))
    from flask import Flask, abort, request, send_from_directory
    from werkzeug.serving import make_server
    from native_hashcash_api import register_native_hashcash

    dist = ROOT / "frontend" / "dist"
    if not (dist / "index.html").is_file():
        raise SystemExit("Build frontend/dist first")
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    app = Flask(__name__, static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=32 * 1024, TEAM_NATIVE_HASHCASH_ENABLED=True)
    registry = register_native_hashcash(app)

    @app.before_request
    def check_local():
        if request.remote_addr != "127.0.0.1" or request.host != f"127.0.0.1:{server.server_port}":
            abort(403)
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            abort(403)

    @app.get("/hashcash")
    def practice():
        return send_from_directory(dist, "index.html")

    @app.get("/education-assets/<path:asset>")
    def assets(asset):
        return send_from_directory(dist, asset)

    @app.get("/static/<string:asset>")
    def guide(asset):
        if asset not in {"interactive-guide.css", "interactive-guide.js"}:
            abort(404)
        return send_from_directory(ROOT / "static", asset)

    server = make_server("127.0.0.1", 0, app, threaded=True)
    serving = threading.Thread(target=server.serve_forever, daemon=True)
    serving.start()
    print(f"http://127.0.0.1:{server.server_port}", flush=True)
    try:
        # The Node parent closes the pipe on normal completion, error or exit.
        wait_for_parent()
    finally:
        server.shutdown()
        registry.close()
        server.server_close()
        serving.join(timeout=3)


if __name__ == "__main__":
    main()
