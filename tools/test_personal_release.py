"""Offline fixtures for the personal release checker. No server is started."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from check_personal_release import ASSETS, NoRedirects, check_links, check_site, check_table


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        assets = self.root / "assets"
        assets.mkdir()
        self.replies = {
            "/api/education/health": (b'{"status":"ok"}', "no-store"),
            "/api/education/classroom/config": (b'{"personalFiles":true}', "no-store"),
            "/": ("개인 심화판 열기 /favicon.svg".encode(), ""),
            "/architecture": (b"/favicon.svg /advanced?archive=1 tree/personal-integrated-beta "
                              b"blob/personal-integrated-beta/docs/personal-mobile-preview.md", ""),
            "/favicon.svg": (b"<svg/>\n", ""),
            "/favicon.ico": (b"<svg/>\n", ""),
        }
        html = b'<script src="/education-assets/assets/index-12345678.js"></script>' \
               b'<link href="/education-assets/assets/index-DgOfNSq-.css">'
        (self.root / "index.html").write_bytes(html)
        (self.root / "favicon.svg").write_bytes(b"<svg/>\r\n")
        for name in ("index-12345678.js", "index-DgOfNSq-.css", "hashcash.worker-DgDHRcJ5.js"):
            (assets / name).write_bytes(name.encode())
            self.replies[ASSETS + name] = name.encode(), "public, immutable"
        for path in ("/advanced", "/advanced?archive=1", "/hashcash", "/hashcash?view=research", "/?classroom=join"):
            self.replies[path] = html, ""

    def test_only_public_resources_are_read(self):
        seen = []

        def read(path):
            seen.append(path)
            return self.replies[path]

        self.assertEqual(check_site(self.root, read), 3)
        self.assertCountEqual(seen, list(self.replies))
        with self.assertRaises(ValueError):
            NoRedirects().redirect_request(None, None, 302, None, {}, "https://example.org")

    def test_mismatched_versions_and_unavailable_files_fail(self):
        for path, response in (
            ("/advanced?archive=1", (b"<html></html>", "")),
            ("/hashcash?view=research", (b"<html></html>", "")),
            ("/architecture", (b"/advanced?archive=1", "")),
            ("/favicon.ico", (b"<html/>", "")),
            ("/api/education/classroom/config", (b'{"personalFiles":1}', "no-store")),
            ("/api/education/health", (b'{"status":"ok"}', "public")),
            (ASSETS + "hashcash.worker-DgDHRcJ5.js", (b"different build", "")),
            (ASSETS + "index-12345678.js", (b"index-12345678.js", "public")),
        ):
            with self.subTest(path=path), self.assertRaises(ValueError):
                check_site(self.root, {**self.replies, path: response}.__getitem__)

    def test_broken_documentation_is_reported(self):
        doc = self.root / "README.md"
        (self.root / "Guide.md").write_text("## 첫 거래\n", encoding="utf8")
        doc.write_text("[문서](Guide.md#첫-거래)", encoding="utf8")
        self.assertEqual(check_links([doc], self.root), 1)
        for target in ["Guide.md#이전-제목", "missing.md", "../", "image.png"]:
            (self.root / "image.png").write_bytes(b"not png")
            doc.write_text(f"[문서]({target})", encoding="utf8")
            with self.subTest(target=target), self.assertRaises(ValueError):
                check_links([doc], self.root)

    def test_results_require_all_trials_and_the_correct_medians(self):
        rows = [dict(version=v, blocks_per_node=str(n), nodes="3", run=str(i), restore_ms=str(i * ratio))
                for v, ratio in (("before", 2), ("after", 1)) for n in (10, 30, 60) for i in range(1, 6)]
        table = "\n".join(f"| {n} | 6.00 ms | 3.00 ms | 50.0% |" for n in (10, 30, 60))
        check_table(rows, table)
        with self.assertRaises(ValueError):
            check_table([*rows[:-1], rows[0]], table)
        with self.assertRaises(ValueError):
            check_table(rows, table.replace("50.0%", "49.0%"))
