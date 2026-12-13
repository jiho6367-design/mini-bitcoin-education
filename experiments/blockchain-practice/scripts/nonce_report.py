"""Offline SHA-256 cross-check, analysis and GitHub charts. No browser or GPU needed."""

import argparse
import csv
import hashlib
import html
import io
import json
from pathlib import Path
from statistics import median

WEB = ("cpu", "gpu", "hybrid")
MATCHED = ("hybrid", "python-native", "c-native")
LABEL = {"cpu": "웹 CPU", "gpu": "웹 GPU", "hybrid": "웹 CPU+GPU",
         "python-native": "Python + CUDA", "c-native": "C + CUDA"}
MESSAGES = ("You are the best of best!!!!", "블록체인 넌스 탐색 성능 연구")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def measured(row):
    mode = row["mode"]
    native = mode in MATCHED[1:]
    return (row["backend"] == ("hybrid" if native else mode)
            and (mode == "cpu" or int(row["gpu"]) > 0)
            and (mode == "gpu" or int(row["cpu"]) > 0)
            and ("RTX 5070" in row["device"] if native else mode == "cpu" or "WebGPU" in row["device"])
            and row["status"] in ("found", "limit") and not row["warning"]
            and row["readyMs"] is not None and row["elapsedMs"] > row["readyMs"])


def rate(row):
    return 1000 * int(row["checked"]) / (row["elapsedMs"] - row["readyMs"])


def read_runs(path):
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    require(bool(rows), "No trials")
    previous = 0
    for index, r in enumerate(rows, 1):
        require(r["trial"] == index and r["message"] in MESSAGES and r["startNonce"] == "0",
                f"Trial {index}: input")
        require(7 <= r["difficulty"] <= 10 and r["stage"] in ("initial", "speed", "pair", "extra"),
                f"Trial {index}: conditions")
        require(r["visible"] and previous < r["budgetMs"] <= 7_200_000,
                f"Trial {index}: deadline or visibility")
        previous = r["budgetMs"]
        require(all(r[k] == rows[0][k] for k in ("revision", "version", "arch", "vendor", "startedUtc")),
                f"Trial {index}: changed build or environment")
        require(int(r["checked"]) == int(r["cpu"]) + int(r["gpu"]), f"Trial {index}: device totals")
        if r["nonce"] is not None:
            n = int(r["nonce"])
            digest = hashlib.sha256(r["message"].encode() + str(n).encode("ascii")).hexdigest()
            require(0 <= n < 2**64 and str(n) == r["nonce"] and digest == r["hash"]
                    and digest.startswith("0" * r["difficulty"]), f"Trial {index}: SHA-256")
        if r["status"] == "found":
            require(r["nonce"] is not None and r["shownNonce"] == r["nonce"] and r["shownHash"] == r["hash"]
                    and r["shownCount"] == r["checked"], f"Trial {index}: rendered proof")
            require(0 <= r["readyMs"] <= r["proofMs"] <= r["elapsedMs"], f"Trial {index}: engine timing")
            require(0 <= r["firstFrameMs"] <= r["finalFrameMs"] <= r["wallMs"]
                    and (r["preview"] or r["firstFrameMs"] == r["finalFrameMs"]), f"Trial {index}: UI timing")
        elif r["status"] == "limit":
            require(r["wallMs"] >= r["cap"] * 1000 - 5 and r["finalFrameMs"] is None,
                    f"Trial {index}: cutoff")
        else:
            require(r["status"] in ("error", "exhausted"), f"Trial {index}: unexpected outcome")
    return rows


def pair_rows(rows):
    grouped = {}
    for r in rows:
        if r["stage"] != "pair":
            continue
        key = (r["mode"], r["difficulty"], r["message"], r["round"])
        group = grouped.setdefault(key, {})
        require(r["preview"] not in group, f"Duplicate arm {key}")
        group[r["preview"]] = r
    results = []
    for (mode, d, message, n), group in grouped.items():
        base, early = group.get(False), group.get(True)
        valid = (all(r and r["status"] == "found" and measured(r) for r in (base, early))
                 and base["sessionStart"] == early["sessionStart"])
        results.append(dict(mode=mode, difficulty=d, message=message, round=n,
                            control_id=base and base["trial"], early_id=early and early["trial"],
                            control_status=base and base["status"], early_status=early and early["status"],
                            matched=int(valid), control_ms=base and base["firstFrameMs"], early_ms=early and early["firstFrameMs"],
                            benefit_ms=round(base["firstFrameMs"] - early["firstFrameMs"], 3) if valid else None,
                            same_run_lead_ms=round(early["finalFrameMs"] - early["firstFrameMs"], 3) if valid else None))
    return results


def csv_text(records):
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=list(records[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(records)
    return stream.getvalue()


def chart(title, subtitle, height):
    return [f'<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="{height}" '
            f'viewBox="0 0 1040 {height}" role="img" aria-labelledby="heading subtitle">',
            f'<title id="heading">{html.escape(title)}</title><desc id="subtitle">{html.escape(subtitle)}</desc>',
            '<rect width="100%" height="100%" fill="#f5f8fa" rx="18"/>',
            '<g font-family="Malgun Gothic,Apple SD Gothic Neo,Noto Sans KR,sans-serif" fill="#183344">',
            text(32, 48, title, 26, bold=True), text(32, 80, subtitle, 16, "#465e6b")]


def text(x, y, value, size=16, color="#183344", bold=False, anchor="start"):
    weight = 700 if bold else 400
    return (f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" '
            f'font-weight="{weight}" text-anchor="{anchor}">{html.escape(str(value))}</text>')


def rect(x, y, w, h, color, radius=4):
    return f'<rect x="{x}" y="{y}" width="{w:.2f}" height="{h}" fill="{color}" rx="{radius}"/>'


def speed_chart(rows):
    parts = chart("난이도별 브라우저 계산 속도", "메시지 2종의 중앙값  ·  준비 시간 제외  ·  정답을 찾거나 30초가 지나면 종료", 446)
    for i, mode in enumerate(WEB):
        x = 28 + i * 332
        parts += [rect(x, 105, 320, 290, "white", 12), text(x + 22, 142, LABEL[mode], 19, bold=True)]
        values = []
        for d in (7, 8, 9):
            samples = [rate(r) for r in rows if r["stage"] == "speed" and r["difficulty"] == d
                       and r["mode"] == mode and measured(r)]
            values.append(median(samples) if samples else 0)
        unit, scale = ("kH/s", 1e3) if mode == "cpu" else ("MH/s", 1e6)
        for j, value in enumerate(values):
            y = 185 + j * 75
            parts += [text(x + 22, y, f"난이도 {j + 7}", color="#3d5361"),
                      text(x + 298, y, f"{value / scale:,.2f} {unit}" if value else "자료 없음",
                           bold=True, anchor="end"),
                      rect(x + 22, y + 14, 276, 13, "#e3eef0"),
                      rect(x + 22, y + 14, 276 * value / max(1, *values), 13,
                           ("#3d739c", "#147863", "#6465aa")[i])]
    parts += [text(32, 426, "막대는 각 장치 안에서만 비교합니다. 1 kH/s는 초당 1천 회, 1 MH/s는 초당 100만 회입니다.", 15, "#465e6b"),
              "</g></svg>"]
    return "\n".join(parts) + "\n"


def frame_chart(pairs):
    parts = chart("정답을 집계 종료보다 일찍 본 횟수", "즉시 표시 실행 안에서 첫 정답과 최종 결과가 보인 프레임 비교  ·  양쪽 모두 완주한 쌍만 포함", 601)
    parts += [rect(32, 105, 15, 15, "#117865"), text(54, 118, "먼저 표시"),
              rect(168, 105, 15, 15, "#bacbd4"), text(190, 118, "같은 프레임"),
              text(865, 118, "먼저 / 유효 쌍", anchor="end"), text(1006, 118, "시간 제한 등", anchor="end")]
    for i, mode in enumerate(MATCHED):
        y = 135 + i * 139
        parts += [rect(28, y, 984, 128, "white", 12), text(44, y + 71, LABEL[mode], 18, bold=True)]
        for j, d in enumerate((7, 8, 9)):
            group = [p for p in pairs if p["mode"] == mode and p["difficulty"] == d]
            valid = [p for p in group if p["matched"]]
            early = sum(p["same_run_lead_ms"] > 0 for p in valid)
            py = y + 33 + j * 36
            parts += [text(230, py, f"난이도 {d}"), rect(329, py - 14, 414, 14, "#edf3f5"),
                      text(855, py, f"{early} / {len(valid)}" if valid else "없음", bold=True, anchor="end"),
                      text(982, py, f"{len(group) - len(valid)}쌍", anchor="end")]
            if valid:
                parts += [rect(329, py - 14, 414, 14, "#bacbd4"),
                          rect(329, py - 14, 414 * early / len(valid), 14, "#117865")]
    parts += [text(32, 580, "유효한 쌍이 없는 조건에서는 단축 여부를 판정하지 않았습니다.", 15, "#465e6b"), "</g></svg>"]
    return "\n".join(parts) + "\n"


def analyze(rows):
    pairs = pair_rows(rows)
    require(bool(pairs), "No matched stage")
    report = []
    for row in rows:
        sample = dict(row)
        sample.update(rate_hps=round(rate(row), 4) if measured(row) else None,
                      engine_drain_ms=round(row["elapsedMs"] - row["proofMs"], 3) if row["status"] == "found" else None,
                      frame_lead_ms=round(row["finalFrameMs"] - row["firstFrameMs"], 3) if row["status"] == "found" else None)
        report.append(sample)
    return {"trials.csv": csv_text(report), "pairs.csv": csv_text(pairs),
            "browser-rate.svg": speed_chart(rows), "proof-frames.svg": frame_chart(pairs)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--check", action="store_true", help="compare generated tables and figures without writing")
    args = parser.parse_args()
    rows = read_runs(args.source)
    files = analyze(rows)
    for filename, data in files.items():
        destination = args.source.parent / filename
        if args.check:
            require(destination.read_text(encoding="utf-8") == data, f"Mismatch: {filename}")
        else:
            with destination.open("x", encoding="utf-8", newline="") as out:
                out.write(data)
    print(f"Verified {len(rows)} runs, {len(files)} derived files")
    for mode in MATCHED:
        pairs = [p for p in pair_rows(rows) if p["mode"] == mode and p["matched"]]
        if pairs:
            diffs = [p["benefit_ms"] for p in pairs]
            lead = [p["same_run_lead_ms"] for p in pairs]
            print(mode, "n", len(pairs), "wins/ties/losses", sum(t > 0 for t in diffs), diffs.count(0),
                  sum(t < 0 for t in diffs), "median benefit (ms)", median(diffs),
                  "earlier frames", sum(t > 0 for t in lead), "max lead (ms)", max(lead))


if __name__ == "__main__":
    main()
