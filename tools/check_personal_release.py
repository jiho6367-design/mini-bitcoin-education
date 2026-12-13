"""Offline handbook checks, plus an opt-in read-only comparison to the personal site."""
import argparse
import csv
import json
import math
import re
from pathlib import Path
from statistics import median
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "experiments/blockchain-practice"
ORIGIN = "https://jiho-bitcoin-lab.onrender.com"
ASSETS = "/education-assets/assets/"
ENTRY = re.compile(re.escape(ASSETS) + r'index-[\w-]{8}\.(?:js|css)(?=["\'])')
LIMIT = 2 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_links(files, root=ROOT):
    """Check the relative Markdown links used by the personal handbook."""
    checked = set()
    for doc in files:
        text = doc.read_text(encoding="utf-8")
        require("\ufffd" not in text, f"{doc.name} 문자 인코딩 확인 필요")
        for raw in re.findall(r"\]\(([^\s()]+)(?:\s+\"[^\"]*\")?\)", text):
            parts = urlsplit(raw)
            if parts.scheme or parts.netloc:
                continue
            path = (doc.parent / unquote(parts.path)).resolve() if parts.path else doc
            label = f"{doc.name} → {raw}"
            require(path.is_relative_to(root) and path.exists(), f"경로 확인 필요 | {label}")
            if parts.fragment and path.suffix == ".md":
                headings = re.findall(r"^#+\s+(.+)", path.read_text(encoding="utf-8"), re.M)
                anchors = {re.sub(r"[^\w -]", "", s).strip().lower().replace(" ", "-") for s in headings}
                require(unquote(parts.fragment) in anchors, f"제목 확인 필요 | {label}")
            if path.suffix.lower() == ".png":
                with path.open("rb") as stream:
                    require(stream.read(8) == b"\x89PNG\r\n\x1a\n", f"그림 확인 필요 | {label}")
            checked.add((doc, raw))
    return len(checked)


def check_table(records, text):
    """Recompute the documented medians from independent before/after trials."""
    samples = {}
    for row in records:
        key = row["version"], int(row["blocks_per_node"]), int(row["run"])
        value = float(row["restore_ms"])
        require(key not in samples and row["nodes"] == "3" and math.isfinite(value) and value > 0,
                f"중복 또는 잘못된 측정값 | {key}")
        samples[key] = value
    require(len(samples) == 30, "측정 기록 30개가 필요합니다.")
    for height in (10, 30, 60):
        before, after = (median(samples[v, height, i] for i in range(1, 6)) for v in ("before", "after"))
        change = (1 - after / before) * 100
        line = f"| {height} | {before:,.2f} ms | {after:,.2f} ms | {change:.1f}% |"
        require(line in text.splitlines(), f"{height}블록 측정 표 확인 필요 | {line}")


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("주소가 바뀌어 검사를 중단했습니다.")


def get_public(path):
    # Public GETs only. Never follow redirects, read cookies or send credentials.
    require(path.startswith("/") and not path.startswith("//"), "잘못된 경로")
    request = Request(ORIGIN + path, headers={"Accept-Encoding": "identity"})
    with build_opener(NoRedirects()).open(request, timeout=100) as response:
        data = response.read(LIMIT + 1)
        require(response.status == 200 and 0 < len(data) <= LIMIT, f"응답 확인 필요 | {path}")
        return data, response.headers.get("Cache-Control", "").lower()


def check_site(dist, get=get_public):
    entry = dist / "index.html"
    require(entry.is_file(), "frontend 폴더에서 npm run build를 먼저 실행하세요.")
    local = set(ENTRY.findall(entry.read_text(encoding="utf-8")))
    require(len(local) == 2 and {Path(p).suffix for p in local} == {".js", ".css"}, "첫 화면 JS·CSS 확인 필요")
    for path, key, value in [("/api/education/health", "status", "ok"),
                             ("/api/education/classroom/config", "personalFiles", True)]:
        data, cache = get(path)
        config = json.loads(data)
        require(isinstance(config, dict) and type(config.get(key)) is type(value) and
                config[key] == value and "no-store" in cache.split(", "), f"서비스 준비 상태 확인 필요 | {path}")
    for path in ("/advanced", "/advanced?archive=1", "/hashcash", "/hashcash?view=research", "/?classroom=join"):
        data, _ = get(path)
        require(set(ENTRY.findall(data.decode("utf-8"))) == local, f"첫 화면이 로컬 빌드와 다름 | {path}")
    for path, markers in [
        ("/", ("개인 심화판 열기", "/favicon.svg")),
        ("/architecture", ("/favicon.svg", "/advanced?archive=1", "tree/personal-integrated-beta",
                           "blob/personal-integrated-beta/docs/personal-mobile-preview.md")),
    ]:
        data, _ = get(path)
        require(all(item.encode() in data for item in markers), f"개인판 이동 링크 확인 필요 | {path}")
    icon = (dist / "favicon.svg").read_bytes().splitlines()
    for path in ("/favicon.svg", "/favicon.ico"):
        data, _ = get(path)
        require(data.splitlines() == icon, f"탭 아이콘이 빌드와 다름 | {path}")
    checked = set()
    for file in sorted((dist / "assets").iterdir()):
        if not re.fullmatch(r"[\w.-]+-[\w-]{8}\.(js|css)", file.name) or not file.is_file() or file.is_symlink():
            continue
        path = ASSETS + file.name
        data, cache = get(path)
        require(data == file.read_bytes(), f"공개판 파일 내용이 다름 | {file.name}")
        if path in local:
            require("immutable" in cache, f"첫 화면 캐시 설정 확인 필요 | {file.name}")
        checked.add(path)
    require(local <= checked, "첫 화면 파일이 로컬 빌드에서 누락됐습니다.")
    return len(checked)


def main():
    parser = argparse.ArgumentParser(description="개인판 안내 문서, 측정값과 배포 파일 점검")
    parser.add_argument("--public", action="store_true", help="개인 공개판만 읽어 현재 빌드와 대조")
    args = parser.parse_args()
    docs = ROOT / "docs"
    files = [ROOT / "README.md", ROOT / "CHANGELOG.md", docs / "README.md",
             *sorted(docs.glob("personal-*.md")), APP / "README.md", APP / "DEPLOYMENT.md",
             APP / "frontend/README.md"]
    try:
        count = check_links(files)
        with (docs / "personal-restore-benchmark.csv").open(encoding="utf-8", newline="") as stream:
            check_table(csv.DictReader(stream), (docs / "personal-verification.md").read_text(encoding="utf-8"))
        print(f"문서 {len(files)}개 · 내부 링크 {count}개 · 측정값 30개와 결과표 일치")
        if args.public:
            print(f"개인 공개판 확인 중 · {ORIGIN}", flush=True)
            assets = check_site(APP / "frontend/dist")
            print(f"준비 상태와 실습 파일 기능 확인 · 진입 화면 7개 · 빌드 파일 {assets}개 일치")
    except (OSError, ValueError, KeyError, csv.Error) as error:
        raise SystemExit(f"점검 실패 | {error}") from error


if __name__ == "__main__":
    main()
