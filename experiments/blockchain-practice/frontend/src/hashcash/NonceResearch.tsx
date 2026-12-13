import { useEffect, useRef, useState } from "react";
import { TeamNavigation } from "../ui/TeamNavigation";
import { useTheme } from "../ui/useTheme";
import type { ThemePreference } from "../theme";
import { proofHash, type HashcashProgress } from "./core";
import { NonceTiming, NonceViews } from "./NonceTiming";
import { expectedTime, formatRate, formatTime, hashRate } from "./timing";
import { browserModes, downloadSamples, emptyProgress, included, measure, names, outcomeText,
  prepareTasks, presetMessages, shortLimit, summarize, type BrowserMode, type ResearchTask, type Sample } from "./research";
import "./hashcash.css";
import "./research.css";

type Current = { task: ResearchTask; progress: HashcashProgress; at: number; total: number; sample?: Sample };
const count = (text?: string) => BigInt(text ?? "0").toLocaleString("ko-KR");
const percent = (value: number, max: number) => Math.min(100, value * 100 / max) + "%";

// A single published proof from trial 142. This example never enters the search queue or CSV.
const publishedNonce = "654147500349";
const nextNonce = (BigInt(publishedNonce) + 1n).toString();
const report = "https://github.com/jiho6367-design/mini-bitcoin-education/blob/personal-integrated-beta/docs/personal-nonce-research.md";

function PublishedProof({ running }: { running: boolean }) {
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    // The lazy-loaded page may arrive after the browser has tried its anchor.
    if (location.hash === "#published-proof") document.getElementById("published-proof")?.scrollIntoView();
  }, []);
  async function check(nonce: string) {
    if (busy || running) return;
    setBusy(true);
    setProblem(false);
    try {
      const hash = await proofHash(presetMessages[0], nonce);
      setHashes(old => ({ ...old, [nonce]: hash }));
    } catch {
      setProblem(true);
    } finally { setBusy(false); }
  }
  return <section id="published-proof" className="panel research-reference" tabIndex={-1} aria-labelledby="reference-title">
    <div>
      <h2 id="reference-title">난이도 10 정답 검산</h2>
      <p>개인 연구에서 이 넌스를 찾는 데 약 7분 27초가 걸렸습니다. 정답을 알고 있다면 해시를 한 번만 계산해 확인할 수 있습니다.</p>
      <p>영문 메시지 <code>{presetMessages[0]}</code> 뒤에 넌스를 붙입니다. 해시의 첫 10자리가 모두 0이면 통과합니다.</p>
      {!running && <a href={report} target="_blank" rel="noopener noreferrer">개인 연구 결과와 원자료 보기 (GitHub)</a>}
    </div>
    <div className="research-proof-checks" aria-live="polite">
      {[publishedNonce, nextNonce].map((nonce, i) => {
        const hash = hashes[nonce];
        const zeros = hash?.match(/^0*/)?.[0].length ?? 0;
        return <div key={nonce}>
          <div className="research-between">
            <b>{i ? "넌스 +1" : "발견한 넌스"} · {nonce}</b>
            <button type="button" className="secondary" disabled={running || busy} onClick={() => void check(nonce)}>
              {i ? "다음 값 검산" : "정답 검산"}</button>
          </div>
          {hash && <div className="research-proof-result">
            <span>{zeros >= 10 ? "조건 충족" : "조건 미충족"} · {zeros ? "앞자리 0이 " + zeros + "개" : "0으로 시작하지 않음"}</span>
            <code data-testid={"published-hash-" + i}>{zeros > 0 && <mark>{hash.slice(0, zeros)}</mark>}{hash.slice(zeros)}</code>
          </div>}
        </div>;
      })}
      <p>{running ? "측정이 끝난 뒤 검산할 수 있습니다." : "예제 검산은 내 측정 기록과 CSV에 포함되지 않습니다."}</p>
      {problem && <p className="nonce-error" role="alert">검산하려면 HTTPS 연결과 브라우저 지원을 확인하세요.</p>}
    </div>
  </section>;
}

function ResearchResults({ rows }: { rows: Sample[] }) {
  const summary = summarize(rows);
  const maxRate = Math.max(1, ...summary.map(item => item.rate ?? 0));
  const maxTime = Math.max(0.01, ...summary.map(item => item.final ?? 0));
  return <div className="research-charts">
    <div>
      <h3>초당 계산량</h3>
      <p>장치 준비 시간을 제외한 속도의 중앙값입니다.</p>
      {summary.map(item => <div key={item.mode} className="research-series">
        <div><b>{names[item.mode]}</b><strong>{item.rate ? formatRate(item.rate) : "비교 제외"}</strong></div>
        <div className="research-bar" aria-hidden="true"><i style={{ width: percent(item.rate ?? 0, maxRate) }} /></div>
        <small>유효 {item.count}/{item.total}회 · 정답 {item.solved}회</small>
      </div>)}
    </div>
    <div>
      <h3>정답을 찾기까지</h3>
      <p>완주한 측정만 시작부터 각 시점까지의 중앙값을 표시합니다.</p>
      {summary.filter(item => item.final !== undefined).map(item =>
        <div key={item.mode} className="research-series">
          <div><b>{names[item.mode]}</b><strong>첫 정답 {formatTime(item.proof)}</strong></div>
          <div className="research-bar" aria-hidden="true">
            <i className="research-setup" style={{ width: percent(item.ready!, maxTime) }} />
            <i style={{ width: percent(item.proof! - item.ready!, maxTime) }} />
            <i className="research-end" style={{ width: percent(item.final! - item.proof!, maxTime) }} />
          </div>
          <small>준비 완료 {formatTime(item.ready)} · 집계 종료 {formatTime(item.final)}</small>
        </div>)}
      {summary.some(item => item.final !== undefined)
        ? <div className="research-legend"><span>준비</span><span>탐색</span><span>집계</span></div>
        : <p className="research-empty">아직 정답을 찾은 측정이 없습니다. 시간이 끝나도 계산 속도는 비교할 수 있습니다.</p>}
    </div>
  </div>;
}

function Observation({ current, note }: { current?: Current; note: string }) {
  const p = current?.progress;
  const rate = p ? hashRate(p) : 0;
  const outcome = current?.sample?.outcome;
  const confirmed = !!p?.proofVerified && !!p.hash && !!p.nonce;
  const status = !current ? "측정 준비" : outcome ? outcomeText[outcome] :
    confirmed ? "정답 발견 · 계산 횟수 집계 중" : p?.initializing ? "장치 준비 중" : "탐색 중";
  return <section className="panel research-observation" aria-labelledby="research-live-title">
    <div className="research-between">
      <h2 id="research-live-title">실시간 관찰</h2>
      <span role="status" data-testid="research-status" className="research-status">{status}</span>
    </div>
    <div className="research-speed">
      <div>{current ? names[current.task.mode] + " · 난이도 " + current.task.difficulty + " · " + current.at + "/" + current.total + "회" : "초당 계산량"}</div>
      <strong data-testid="research-speed">{formatRate(rate)}</strong>
      <span>{p?.deviceLabel ?? "측정을 시작하면 실제 연산 장치를 표시합니다."}</span>
      {current?.task.kind === "short" && !outcome && <div aria-hidden="true" className="research-bar">
        <i style={{ width: percent(p?.elapsedMs ?? 0, shortLimit) }} />
      </div>}
    </div>
    <dl className="research-values">
      <div><dt>완료한 계산</dt><dd data-testid="research-checked">{count(p?.checked)}회</dd></div>
      <div><dt>측정 경과</dt><dd>{formatTime(p?.elapsedMs ?? 0)}</dd></div>
      <div><dt>CPU</dt><dd>{count(p?.cpuChecked)}회</dd></div>
      <div><dt>GPU</dt><dd>{count(p?.gpuChecked)}회</dd></div>
    </dl>
    {p?.error && <p className="nonce-error" role="alert">{p.error}</p>}
    {outcome === "unavailable" && <p className="nonce-error">{p?.reason} 요청한 장치로 비교할 수 없어 이 측정을 제외했습니다.</p>}
    {note && <p className="research-note" role="status">{note}</p>}
    {confirmed && <div className="nonce-proof nonce-proof-found">
      <span>발견한 넌스</span><strong data-testid="research-nonce">{p.nonce}</strong>
      <span>SHA-256 해시</span><code data-testid="research-hash"><mark>{p.hash!.slice(0, current!.task.difficulty)}</mark>{p.hash!.slice(current!.task.difficulty)}</code>
    </div>}
    {p && (confirmed || !outcome) && <NonceTiming sample={p} done={outcome === "found"} />}
    {current && rate > 0 && !["unavailable", "error"].includes(outcome ?? "") ? <div className="research-forecast">
      <h3>이 속도라면 얼마나 걸릴까요?</h3>
      <dl>{[7, 8, 9, 10, 11, 12].map(d =>
        <div key={d} className={d === current.task.difficulty ? "selected" : ""}>
          <dt>난이도 {d}</dt><dd>{expectedTime(d, rate)}</dd>
        </div>)}</dl>
      <p>난이도가 1 높아질 때마다 평균 계산량은 16배가 됩니다. 위 시간은 현재 속도로 계산한 평균이며 실제 남은 시간은 알 수 없습니다.</p>
    </div> : !current && <div className="research-explanation">
      <h3>난이도 한 단계, 평균 16배</h3>
      <p>같은 메시지에서 CPU는 하나씩, GPU는 여러 개씩 확인합니다. 어떤 방식이 같은 시간에 더 많이 계산하는지 확인해 보세요.</p>
      <p>이 기기에서 직접 계산합니다. 메시지와 측정 결과는 서버로 보내지 않습니다.</p>
    </div>}
  </section>;
}

export function NonceResearch() {
  const { preference, selectTheme } = useTheme();
  const [kind, setKind] = useState<ResearchTask["kind"]>("short");
  const [preset, setPreset] = useState("0");
  const [custom, setCustom] = useState("");
  const [difficulty, setDifficulty] = useState(7);
  const [modes, setModes] = useState<BrowserMode[]>([...browserModes]);
  const [single, setSingle] = useState<BrowserMode>("gpu");
  const [repeats, setRepeats] = useState(1);
  const [current, setCurrent] = useState<Current>();
  const [rows, setRows] = useState<Sample[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const message = preset === "custom" ? custom : presetMessages[Number(preset)];
  const short = kind === "short";
  const latest = rows.filter(row => row.series === current?.task.series);
  const total = modes.length * repeats;
  const bytes = new TextEncoder().encode(message).length;

  useEffect(() => {
    const leave = () => controller.current?.abort("hidden");
    const visibility = () => { if (document.hidden) leave(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  async function start() {
    if (controller.current) return;
    setError("");
    setNote("");
    if (!globalThis.crypto?.subtle || typeof Worker === "undefined") {
      setError("계산하려면 HTTPS 주소를 지원하는 최신 브라우저에서 열어 주세요.");
      return;
    }
    let tasks: ResearchTask[];
    try {
      tasks = prepareTasks(crypto.randomUUID(), kind, message, difficulty, short ? modes : [single], short ? repeats : 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "측정 조건을 확인하세요.");
      return;
    }
    const control = new AbortController();
    controller.current = control;
    setRunning(true);
    if (window.innerWidth <= 850) controls.current?.scrollIntoView({ block: "start" });
    try {
      for (const [index, task] of tasks.entries()) {
        if (control.signal.aborted) break;
        const info = { task, at: index + 1, total: tasks.length };
        setCurrent({ ...info, progress: emptyProgress() });
        const sample = await measure(task, control.signal, progress => setCurrent({ ...info, progress }));
        setCurrent({ ...info, progress: sample.progress, sample });
        setRows(previous => [...previous.slice(-119), sample]);
        if (sample.outcome === "error") break;
      }
      if (control.signal.aborted) setNote(control.signal.reason === "hidden"
        ? "화면을 떠나 연산을 멈췄습니다. 돌아와도 자동으로 다시 시작하지 않습니다."
        : "중지한 측정은 비교에서 제외했습니다. 완료한 측정은 기록에 남습니다.");
    } finally { controller.current = null; setRunning(false); }
  }

  return <div className="classroom-shell nonce-shell research-shell">
    <a className="skip-link" href="#research-main">연구실 본문으로 바로가기</a>
    <header className="classroom-header">
      <div><strong>블록체인 실습실 · 넌스 찾기</strong><p>내 기기에서 작업 증명 실험하기</p></div>
      <TeamNavigation hashcash />
      <label>테마<select aria-label="화면 테마" value={preference} onChange={e => selectTheme(e.target.value as ThemePreference)}>
        <option value="system">시스템</option><option value="light">라이트</option><option value="dark">다크</option>
      </select></label>
    </header>
    <main id="research-main" tabIndex={-1}>
      <section className="nonce-intro">
        <div className="nonce-title-row"><h1>성능 연구실</h1><NonceViews research /></div>
        <p>같은 메시지로 넌스 0부터 시작해 이 기기의 CPU와 GPU 속도를 비교합니다.{" "}
          <a href="#published-proof">탐색 없이 정답 검산하기</a></p>
      </section>
      <div className="nonce-workspace">
        <section className="panel research-controls" aria-labelledby="research-setup-title">
          <h2 id="research-setup-title">실험 조건</h2>
          <fieldset disabled={running}>
            <legend className="research-choice-label">실험 방법</legend>
            <div className="research-switch">
              <button type="button" aria-pressed={short} onClick={() => setKind("short")}>30초 비교</button>
              <button type="button" aria-pressed={!short} onClick={() => setKind("finish")}>완주 탐색</button>
            </div>
            <p>{short ? "각 방식을 최대 30초씩 차례로 실행합니다. 정답을 찾으면 다음 측정으로 넘어갑니다."
              : "시간 제한이 없습니다. 정답을 찾거나 직접 중지할 때까지 이 화면을 열어 두세요."}</p>
            <label>실험 메시지<select value={preset} onChange={e => setPreset(e.target.value)}>
              <option value="0">영문 예제</option><option value="1">한글 예제</option><option value="custom">직접 입력</option>
            </select></label>
            {preset === "custom" ? <textarea aria-label="직접 입력할 메시지" rows={2} value={custom}
              placeholder="공백과 줄바꿈도 계산에 포함됩니다" onChange={e => setCustom(e.target.value)} /> : <code>{message}</code>}
            {bytes > 43 && (short ? modes.some(m => m !== "cpu") : single !== "cpu") &&
              <p className="nonce-error">GPU는 UTF-8 기준 43바이트까지 지원합니다. 현재 {bytes}바이트입니다. CPU만 선택하거나 메시지를 줄이세요.</p>}
            <div className="research-inputs">
              <label>난이도<select value={difficulty} onChange={e => setDifficulty(Number(e.target.value))}>
                {[7, 8, 9, 10, 11, 12].map(d => <option key={d} value={d}>{d}</option>)}
              </select></label>
              {short ? <label>반복 횟수<select value={repeats} onChange={e => setRepeats(Number(e.target.value))}>
                {[1, 3, 5].map(n => <option key={n} value={n}>{n}회</option>)}
              </select></label> : <label>연산 방식<select value={single} onChange={e => setSingle(e.target.value as BrowserMode)}>
                {browserModes.map(m => <option key={m} value={m}>{names[m]}</option>)}
              </select></label>}
            </div>
            {short && <fieldset className="research-modes"><legend>비교할 연산 방식</legend>
              {browserModes.map(m => <label key={m}>
                <input type="checkbox" checked={modes.includes(m)} onChange={e => setModes(e.target.checked
                  ? browserModes.filter(x => x === m || modes.includes(x)) : modes.filter(x => x !== m))} />
                {names[m]}
              </label>)}
            </fieldset>}
          </fieldset>
          <p className="research-caution">{short ? "총 " + total + "회 · 최대 " + formatTime(total * shortLimit) + ". " : ""}
            기기 발열과 배터리 사용량이 늘어날 수 있습니다. 다른 탭으로 이동하면 중지됩니다.</p>
          <div className="button-row research-actions" ref={controls}>
            <button type="button" onClick={() => void start()} disabled={running || (short && !total)}>
              {short ? "비교 시작" : "완주 탐색 시작"}</button>
            <button type="button" className="secondary" disabled={!running} onClick={() => controller.current?.abort("stopped")}>중지</button>
          </div>
          {error && <p className="nonce-error" role="alert">{error}</p>}
        </section>
        <Observation current={current} note={note} />
      </div>
      <section className="panel research-summary" aria-labelledby="summary-title">
        <div className="research-between">
          <h2 id="summary-title">방금 실행한 실험</h2>
          <button type="button" className="secondary" disabled={!rows.length} onClick={() => downloadSamples(rows)}>전체 CSV 저장</button>
        </div>
        {latest.length ? <>
          <p className="research-condition">난이도 {latest[0].difficulty} · {latest[0].kind === "short" ? "30초 비교" : "완주 탐색"} · {latest[0].message}</p>
          <ResearchResults rows={latest} />
        </> : <p>{running ? "첫 측정이 끝나면 그래프가 표시됩니다." : "실험을 마치면 장치별 속도와 단계별 시간을 비교할 수 있습니다."}</p>}
        <p className="research-note">최근 120건을 이 탭에만 보관합니다. 새로고침 전에 CSV를 저장하세요. 입력 메시지도 파일에 포함됩니다.</p>
        {rows.length > 0 && <details className="research-history">
          <summary>전체 측정 기록 {rows.length}건</summary>
          <ol>{[...rows].reverse().map(row => <li key={row.runId} data-testid="research-record">
            <div className="research-between"><b>{names[row.mode]} · 난이도 {row.difficulty} · {row.round}회차</b>
              <span>{outcomeText[row.outcome]}{!included(row) && row.outcome !== "unavailable" ? " · 비교 제외" : ""}</span></div>
            <p>{row.message}</p>
            <p>{row.progress.deviceLabel} · {count(row.progress.checked)}회 · {formatTime(row.progress.elapsedMs)} · {formatRate(hashRate(row.progress))}</p>
            {row.progress.proofVerified && <code>넌스 {row.progress.nonce} · {row.progress.hash}</code>}
            {(row.progress.error || row.outcome === "unavailable") && <p>{row.progress.error ?? row.progress.reason}</p>}
          </li>)}</ol>
        </details>}
      </section>
      <PublishedProof running={running} />
    </main>
  </div>;
}
