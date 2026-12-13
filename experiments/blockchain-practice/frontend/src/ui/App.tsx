import { useLayoutEffect, useRef, useState } from "react";
import { version } from "../../package.json";
import { type ThemePreference } from "../theme";
import { useTheme } from "./useTheme";
import { NODE_IDS, type NodeId } from "../api/types";
import { Differences, Notice, Panel } from "./shared";
import { errorMessage, useLab } from "./useLab";
import { WalletView } from "./WalletView";
import { MempoolView, NetworkDiagram, NetworkView } from "./NetworkView";
import { RaceView } from "./RaceView";
import { Journey } from "./Journey";
import { MiningView } from "./MiningView";
import { TamperView } from "./TamperView";
import { learningFlow, lessonId } from "./learning";
import { allIncluded } from "./learningInsights";
import { short } from "./shared";
import { LessonRecap } from "./LearningGuide";
import { PracticeCoach } from "./PracticeCoach";
import { practiceStep } from "./practiceStep";
import { PracticeArchive, type ArchiveControls } from "./PracticeArchive";
import { useInteraction } from "./useInteraction";
import { IntegratedStart } from "./IntegratedStart";
import { TeamNavigation } from "./TeamNavigation";
import { useConnectionMessage } from "./ServerConnection";

const pages = [
  { title: "실습 안내", sub: "지갑 → 거래 → 채굴 → 노드 검증", icon: "◈" },
  { title: "지갑·거래", sub: "UTXO 선택·서명·거래 검증", icon: "▣" },
  { title: "검증·Mempool", sub: "노드별 미확정 거래", icon: "≋" },
  { title: "채굴", sub: "실제 해시 계산·세 채굴자 경쟁", icon: "⛏" },
  { title: "노드·블록체인", sub: "메시지 전달·체인·분기", icon: "⬡" },
  { title: "변조 실험", sub: "복사본 변경·검증 실패 비교", icon: "⌁" },
];
const flows = [
  "Wallet",
  "서명",
  "검증",
  "Mempool",
  "Mining",
  "전파",
  "Blockchain",
];

export function App({ connected = true, personalFiles = false }: { connected?: boolean; personalFiles?: boolean }) {
  const { preference, selectTheme } = useTheme();
  const controller = useLab();
  const connectionError = useConnectionMessage(controller.error);
  const {
    lab,
    guided,
    setGuided,
    history,
    raceAction,
    wallets,
    automatic,
    setAutomatic,
    mining,
    error,
    setError,
    reset,
    start,
    addWallet,
    beginMining,
    miningCommand,
    actions,
    lesson,
    setLesson,
    composer,
    setComposer,
  } = controller;
  const interaction = useInteraction();
  const [page, setPage] = useState(0);
  const [nodeId, setNodeId] = useState<NodeId>("A");
  const [difficulty, setDifficulty] = useState(2);
  const [resetPrompt, setResetPrompt] = useState<"exit" | "restart" | null>(null);
  const [guideOpen, setGuideOpen] = useState(true);
  const [manualInputs, setManualInputs] = useState<string[]>();
  const [walletFailure, setWalletFailure] = useState("");
  const [tamperMessage, setTamperMessage] = useState("");
  const [invalidTamper, setInvalidTamper] = useState(false);
  const [initialArchive] = useState(() => typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("archive") === "1");
  const archive = useRef<ArchiveControls>(null);
  const [archiveOpen, setArchiveOpen] = useState(initialArchive);
  const guideAvailable = connected && !resetPrompt && !archiveOpen;
  const nextTarget = useRef<string | undefined>(undefined);
  function showTarget(action: string) {
    const target = document.querySelector<HTMLElement>(
      `.integrated-app [data-action="${action}"]`,
    );
    if (!target) return;
    const details = target.closest("details");
    if (details && !details.open) details.open = true;
    target.focus({ preventScroll: true });
    target.scrollIntoView({
      block: ["chains", "balances", "mempool"].includes(action) ? "start" : "center",
      behavior: "instant",
    });
  }
  useLayoutEffect(() => {
    const target = nextTarget.current;
    nextTarget.current = undefined;
    if (target) showTarget(target);
    else {
      document.querySelector(".integrated-app")?.scrollTo({ top: 0, behavior: "instant" });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [page, lab?.labId]);
  useLayoutEffect(() => {
    if (resetPrompt) document.querySelector(".reset-banner")?.scrollIntoView({ block: "center" });
  }, [resetPrompt]);
  const entering = !lab && page === 0;
  const activeMining =
    mining.status === "running" ||
    mining.status === "paused" ||
    lab?.race?.status === "running";
  const height = lab ? lab.nodes[nodeId].chain.length - 1 : 0;
  const flow = learningFlow(lab, lesson, mining);
  const next = practiceStep({
    page, lab, lesson, mining, nodeId, guided, automatic, composer,
    walletCount: wallets.length, manualInputs, tamperResult: !!tamperMessage,
  });
  const step = page === 1 && walletFailure
    ? { page, kind: "result" as const, target: "wallet-error", title: "거래 조건 확인", text: walletFailure }
    : page === 5 && invalidTamper
      ? { page, kind: "action" as const, target: "tamper-amount", title: "변경 금액 확인하기",
          text: "기존 금액과 다른 양의 정수를 입력하세요. 금액이 달라져야 복사본과 원본을 비교할 수 있습니다." }
      : page === 5 && tamperMessage ? { ...next, text: tamperMessage } : next;
  function navigate(targetPage: number, action?: string) {
    if (archive.current?.dismiss() === false) return;
    if (targetPage === page) {
      // Some links also reset the composer. Wait for its next render.
      if (action) requestAnimationFrame(() => showTarget(action));
      else document.querySelector(".integrated-app")?.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    nextTarget.current = action;
    if (targetPage === 2) observeMempool();
    else setPage(targetPage);
  }
  function observeMempool() {
    if (lesson?.validation?.valid) setLesson({ ...lesson, phase: "mempool" });
    setPage(2);
  }
  async function startLab(example: boolean) {
    if (archive.current?.dismiss() === false) return;
    if (!(await start(difficulty, example))) return;
    setPage(1);
    setNodeId("A");
    setResetPrompt(null);
  }
  const reportError = (e: unknown) => setError(errorMessage(e));
  async function doReset() {
    if (!(await reset())) return;
    setManualInputs(undefined);
    setPage(0);
    setNodeId("A");
    setResetPrompt(null);
  }
  const unfinished = !!(lab && lesson && !allIncluded(lab, lesson));
  function continueTransfer() {
    // A learner can inspect an older block while drafting the next transfer.
    if (!unfinished) controller.selectLesson(null);
    navigate(1, unfinished ? undefined : "draft");
  }
  return (
    <div className={`app-shell integrated-app ${entering ? "integrated-entry" : ""} ${page === 4 ? "network-page" : ""}`}>
      <a className="skip-link" href="#main">
        본문으로 바로가기
      </a>
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            navigate(0);
          }}
        >
          <span className="brand-mark">₿</span>
          <span>
            블록체인 실습실<small>통합 실습 · 베타</small>
          </span>
        </a>
        <div className="sidebar-label">실습 워크스페이스</div>
        <nav aria-label="실습 화면">
          {pages.map((p, i) => (
            <button
              key={p.title}
              className={`nav-item ${page === i ? "current" : ""}`}
              aria-current={page === i ? "page" : undefined}
              disabled={!lab && i !== 0}
              onClick={() => {
                navigate(i);
                setError("");
              }}
            >
              <span className="nav-icon" aria-hidden="true">
                {p.icon}
              </span>
              <span>{p.title}</span>
              <small>{String(i + 1).padStart(2, "0")}</small>
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <span className="mini-dot" /> 블록체인 실습 환경
          <p>모의 노드 3개 · 실제 자산 연결 없음</p>
        </div>
        <div className="sidebar-footer">
          <span data-testid="app-version">블록체인 실습실 v{version}</span>
          <small>학습용 블록체인</small>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          {entering ? (
            <a className="entry-brand" href="/">
              <span className="brand-mark" aria-hidden="true">₿</span>블록체인 실습실
            </a>
          ) : <div className="breadcrumb">실습실 <span>/</span> <strong>{pages[page].title}</strong></div>}
          <TeamNavigation integrated onCurrent={() => navigate(0)} />
          <div className="topbar-actions">
            <label className="theme-select">
              화면 테마
              <select
                aria-label="화면 테마"
                value={preference}
                onChange={(event) =>
                  selectTheme(event.target.value as ThemePreference)
                }
              >
                <option value="system">시스템</option>
                <option value="light">라이트</option>
                <option value="dark">다크</option>
              </select>
            </label>
            <span className="local-status" hidden={entering}>
              <i /> {lab ? "실습 진행 중" : "실습 준비"}
            </span>
            {lab && (
              <>
                <label className="node-select">
                  관찰 노드
                  <select data-action="node"
                    aria-label="관찰 노드"
                    value={nodeId}
                    disabled={activeMining}
                    onChange={(e) => setNodeId(e.target.value as NodeId)}
                  >
                    {NODE_IDS.map((id) => (
                      <option key={id} value={id}>
                        Node {id}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="text-button"
                  onClick={() => { if (archive.current?.dismiss() !== false) setResetPrompt("exit"); }}
                >
                  저장 후 나가기 ↺
                </button>
              </>
            )}
          </div>
        </header>
        <main id="main" className={page === 3 ? "race-page" : undefined}>
          <PracticeArchive
            controls={archive}
            storage={controller.storage}
            personalFiles={personalFiles}
            initialArchive={initialArchive}
            onOpenChange={setArchiveOpen}
            onResume={(result) => {
              if ("lab" in result) {
                controller.resumePractice(result.lab);
                setResetPrompt(null);
                setManualInputs(undefined);
                setNodeId("A");
                setPage(result.lab.phase === "running" ? 1 : 0);
              }
            }}
          />
          {!entering && <>
          <div className="page-heading">
            <div>
              <h1 tabIndex={-1}>{pages[page].title}</h1>
              <p>{pages[page].sub}</p>
            </div>
          </div>
          <div className="learning-flow" aria-label="전체 학습 흐름">
            {flows.map((f, i) => (
              <div
                key={f}
                data-testid={`flow-${i}`}
                data-state={
                  i === flow.current
                    ? flow.failed
                      ? "failed"
                      : "current"
                    : flow.completed.includes(i)
                      ? "complete"
                      : "pending"
                }
                aria-current={i === flow.current ? "step" : undefined}
                aria-label={`${f}: ${i === flow.current ? (flow.failed ? "검증 실패" : "현재 단계") : flow.completed.includes(i) ? "완료" : "대기"}`}
                className={
                  i === flow.current
                    ? `flow-current ${flow.failed ? "flow-failed" : ""}`
                    : flow.completed.includes(i)
                      ? "flow-complete"
                      : ""
                }
              >
                <span>
                  {flow.completed.includes(i)
                    ? "✓"
                    : flow.failed && i === flow.current
                      ? "✕"
                      : String(i + 1).padStart(2, "0")}
                </span>
                {f}
                {i < flows.length - 1 && <b aria-hidden="true">→</b>}
              </div>
            ))}
          </div>
          <div
            className="learning-status"
            data-testid="learning-status"
            role="status"
          >
            <strong>
              {flow.failed ? "✕ " : ""}
              {flow.summary}
            </strong>
            {lesson?.signed && (
              <small>
                관찰 거래 {short(lesson.checked?.id ?? lesson.signed.id, 8)} ·{" "}
                {lesson.restored ? "복원 관찰 기준" : lesson.validation ? "제출" : "작성"} 노드 {lesson.origin}
                {lesson.experiment ? ` · ${lesson.experiment} 사본` : ""}
              </small>
            )}
          </div>
          </>}
          {lab && (
            <>
              <div className="lesson-mode">
                <label>
                  실습 방식{" "}
                  <select
                    value={guided ? "guided" : "free"}
                    onChange={(e) => {
                      setGuided(e.target.value === "guided");
                      if (lab.race)
                        void raceAction({
                          action: "configure",
                          guided: e.target.value === "guided",
                          raceId: lab.race.id,
                        }).catch(() => undefined);
                    }}
                  >
                    <option value="guided">안내 실습</option>
                    <option value="free">자유 탐색</option>
                  </select>
                </label>
                <p>지갑은 서명 · 노드는 검증과 전달 · 채굴자는 후보 계산</p>
              </div>
              <Journey automatic={automatic} lab={lab} history={history} current={lesson} onSelect={controller.selectLesson} />
            </>
          )}
          {lab && lesson && page === 1 && (
            <LessonRecap
              lab={lab}
              lesson={lesson}
              newTransaction={() => {
                setLesson(null);
                navigate(1, "draft");
              }}
              tamper={guideOpen ? undefined : () => navigate(5)}
            />
          )}
          {interaction.busy && (
            <p role="status">{interaction.pending.join(" · ")} 처리 중…</p>
          )}
          {resetPrompt && (
            <div className="reset-banner" role="alert">
              <div>
                <strong>{resetPrompt === "restart"
                  ? "현재 실습을 마치고 새 실습을 준비할까요?" : "현재 실습에서 나갈까요?"}</strong>
                <p>
                  서버에 기록이 남아 있으면 같은 브라우저의 ‘저장된 실습’에서 이어갈 수 있습니다.
                  {personalFiles
                    ? "서버 밖에 보관하려면 ‘저장된 실습’에서 실습 파일을 저장하세요. HTML은 열람용입니다."
                    : "중요한 결과는 나가기 전에 HTML로 저장하세요."}
                </p>
              </div>
              <button className="danger" disabled={interaction.busy}
                onClick={() => interaction.run("실습 종료", doReset)}>
                {resetPrompt === "restart" ? "새 실습 선택 화면으로" : "나가기 확인"}
              </button>
              <button
                className="secondary"
                disabled={interaction.busy}
                onClick={() => setResetPrompt(null)}
              >
                취소
              </button>
            </div>
          )}
          {error && (
            <div className="result bad" role="alert">
              {connectionError}
              <button className="text-button" onClick={() => setError("")}>
                닫기
              </button>
            </div>
          )}
          {page === 0 && (
            <>
              {!lab ? (
                <IntegratedStart
                  difficulty={difficulty}
                  changeDifficulty={setDifficulty}
                  walletNames={wallets.map(wallet => wallet.name)}
                  busy={interaction.busy}
                  addWallet={() => interaction.run("지갑 생성", addWallet)}
                  start={(example) => interaction.run("실습 시작", () => startLab(example))}
                />
              ) : (
                <Panel title="진행 중인 실습" eyebrow="YOUR WORKSPACE">
                  <div className="metrics mini">
                    <div>
                      <span>지갑</span>
                      <strong>{wallets.length}</strong>
                    </div>
                    <div>
                      <span>Node {nodeId} 체인 높이</span>
                      <strong>{height}</strong>
                    </div>
                    <div>
                      <span>난이도</span>
                      <strong>{lab.genesis.difficulty}</strong>
                    </div>
                  </div>
                  <div className="actions">
                    <button onClick={() => setPage(1)}>
                      지갑·거래로 이동 →
                    </button>
                    <button
                      className="secondary"
                      onClick={() => setResetPrompt("restart")}
                    >
                      난이도를 바꿔 새 실습
                    </button>
                  </div>
                  <NetworkDiagram lab={lab} />
                </Panel>
              )}
              <Notice>
                서버에 남아 있는 기록은 이 브라우저의 ‘저장된 실습’에서 이어갈 수 있습니다. HTML은 결과 열람용입니다.
              </Notice>
            </>
          )}
          {lab && page === 1 && (
            <WalletView
              key={`${lab.sessionId}-${nodeId}-${controller.observationVersion}`}
              lab={lab}
              nodeId={nodeId}
              actions={actions}
              addWallet={addWallet}
              lesson={lesson}
              setLesson={setLesson}
              composer={composer}
              setComposer={setComposer}
              goMempool={observeMempool}
              reportInputs={setManualInputs}
              reportFailure={setWalletFailure}
            />
          )}
          {lab && page === 2 && (
            <MempoolView lab={lab} />
          )}
          {lab && page === 3 && (
            <>
              <RaceView
                lab={lab}
                guided={guided}
                act={raceAction}
                deliver={actions.deliverNext}
                goNetwork={() => setPage(4)}
                setAutomatic={setAutomatic}
              />
              <details className="single-miner">
                <summary>한 채굴자의 계산 자세히 실험하기</summary>
                <MiningView
                  lab={lab}
                  nodeId={nodeId}
                  key={`${lab.labId}-${mining.jobId ?? "ready"}`}
                  mining={mining}
                  begin={beginMining}
                  command={miningCommand}
                  goNetwork={() => setPage(4)}
                />
              </details>
            </>
          )}
          {lab && page === 4 && (
            <>
            <NetworkView
              key={lab.labId}
              lab={lab}
              nodeId={nodeId}
              automatic={automatic}
              setAutomatic={setAutomatic}
              actions={actions}
              reportError={reportError}
            />
            {lesson && <LessonRecap lab={lab} lesson={lesson} newTransaction={() => { setLesson(null); navigate(1, "draft"); }} tamper={guideOpen ? undefined : () => navigate(5)} />}
            </>
          )}
          {lab && page === 5 && (
            <TamperView
              selectedTransaction={lesson ? lessonId(lesson) : ""}
              onResult={setTamperMessage}
              onInvalidAmount={setInvalidTamper}
              key={`${lab.sessionId}-${nodeId}-${controller.observationVersion}`}
              lab={lab}
              nodeId={nodeId}
              actions={actions}
              reportError={reportError}
            />
          )}
          <Differences />
          <footer className="page-footer">
            <span>강지호 · 개인 프로젝트</span>
            <span>교육용 모의 환경</span>
          </footer>
        </main>
      </div>
      {guideAvailable && (
        <PracticeCoach
          key={`${lab?.sessionId}-${nodeId}-${controller.observationVersion}-${manualInputs?.join(",")}`}
          page={page} step={step} open={guideOpen}
          setOpen={setGuideOpen} onGo={() => navigate(step.page, step.target)}
          unfinished={unfinished} onContinue={continueTransfer} onRestart={() => setResetPrompt("restart")} />
      )}
    </div>
  );
}
