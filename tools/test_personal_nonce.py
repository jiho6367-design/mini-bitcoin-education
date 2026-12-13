"""Audit the published study offline. The tests never start a search or contact a site."""

import importlib.util
import json
import unittest
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "docs" / "personal-nonce"
SPEC = importlib.util.spec_from_file_location(
    "nonce_report", ROOT / "experiments" / "blockchain-practice" / "scripts" / "nonce_report.py"
)
report = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(report)


class PublishedNonceStudy(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = report.read_runs(DATA / "runs.jsonl")

    def test_published_data_reproduces_tables_and_charts(self):
        for name, contents in report.analyze(self.rows).items():
            with self.subTest(file=name):
                self.assertEqual((DATA / name).read_text(encoding="utf-8"), contents)

    def test_reported_findings_match_recorded_trials(self):
        article = (DATA.parent / "personal-nonce-research.md").read_text(encoding="utf-8")
        self.assertEqual(len(self.rows), 143)
        self.assertEqual(sum(r["status"] == "found" for r in self.rows), 109)
        self.assertEqual(sum(r["status"] == "limit" for r in self.rows), 34)
        published, timeout = self.rows[-2:]
        self.assertEqual((published["stage"], published["difficulty"], published["status"]), ("extra", 10, "found"))
        self.assertEqual((timeout["stage"], timeout["difficulty"], timeout["status"]), ("extra", 10, "limit"))
        for field in (published["nonce"], published["hash"], self.rows[0]["revision"],
                      f'{int(published["checked"]):,}', f'{int(timeout["checked"]):,}'):
            self.assertIn(field, article)
        pairs = [p for p in report.pair_rows(self.rows) if p["matched"]]
        for mode in (*report.MATCHED, "all"):
            group = [p for p in pairs if mode in ("all", p["mode"])]
            leads = [p["same_run_lead_ms"] for p in group]
            benefits = [p["benefit_ms"] for p in group]
            faster = sum(b > 0 for b in benefits)
            slower = sum(b < 0 for b in benefits)
            diff = f"{median(benefits):+.2f}".replace("-", "−")
            expected = (f'| {report.LABEL.get(mode, "전체")} | {len(group)} / {54 if mode == "all" else 18} | '
                        f'{sum(t > 0 for t in leads)} | {max(leads):g} ms | {faster} / {slower} | {diff} ms |')
            self.assertIn(expected, article)
        for mode in ("gpu", "python-native", "c-native"):
            stage = "speed" if mode == "gpu" else "pair"
            rates = [report.rate(r) for r in self.rows if r["stage"] == stage and r["mode"] == mode and
                     r["difficulty"] == 9 and report.measured(r)]
            for difficulty in (11, 12):
                hours = 16 ** difficulty / median(rates) / 3600
                self.assertIn(f"{hours:,.2f}시간", article)

    def test_every_comparison_has_one_control_and_one_preview(self):
        pairs = report.pair_rows(self.rows)
        self.assertEqual(len(pairs), 54)
        self.assertEqual(sum(r["stage"] == "speed" for r in self.rows), 18)
        self.assertEqual(sum(r["stage"] == "pair" for r in self.rows), 108)
        for p in pairs:
            control, early = (self.rows[p[key] - 1] for key in ("control_id", "early_id"))
            self.assertFalse(control["preview"])
            self.assertTrue(early["preview"])
            self.assertEqual(abs(control["trial"] - early["trial"]), 1)
            if p["matched"]:
                self.assertEqual(control["status"], "found")
                self.assertEqual(early["status"], "found")
                self.assertAlmostEqual(p["benefit_ms"], control["firstFrameMs"] - early["firstFrameMs"])
                self.assertGreaterEqual(p["same_run_lead_ms"], 0)
            else:
                self.assertIsNone(p["benefit_ms"])
                self.assertIsNone(p["same_run_lead_ms"])

    def test_faulty_data_fails_cross_checks(self):
        source = next(i for i, r in enumerate(self.rows) if r["status"] == "found")
        with TemporaryDirectory() as temp:
            path = Path(temp) / "input.jsonl"
            for field, bad in (("checked", "0"), ("hash", "0" * 64), ("shownNonce", None),
                               ("visible", False), ("proofMs", -1), ("firstFrameMs", -1)):
                with self.subTest(field=field):
                    rows = self.rows[:source + 1]
                    rows[source] = {**rows[source], field: bad}
                    path.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
                    with self.assertRaises(ValueError):
                        report.read_runs(path)

    def test_cross_session_and_wrong_device_pairs_are_not_benefits(self):
        valid = next(p for p in report.pair_rows(self.rows) if p["matched"])
        base, early = (self.rows[valid[key] - 1] for key in ("control_id", "early_id"))
        for change in ({"sessionStart": early["trial"]}, {"backend": "cpu"}, {"warning": True}):
            with self.subTest(change=change):
                result, = report.pair_rows([base, {**early, **change}])
                self.assertFalse(result["matched"])
                self.assertIsNone(result["benefit_ms"])
