import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { PracticeStep } from "./practiceStep";

const dock = "(max-width: 1319px), (pointer: coarse) and (max-height: 540px)";
const action = (name: string) =>
  document.querySelector<HTMLElement>(`.integrated-app [data-action="${name}"]`);

function reveal(target: HTMLElement) {
  const details = target.closest("details");
  if (details) details.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center", behavior: "instant" });
}

// The assessment helper owns its own DOM and session. Here React owns the
// controls, so only the viewport/target geometry follows the same pattern.
export function PracticeCoach({ page, step, open, setOpen, onGo, unfinished, onContinue, onRestart }: {
  page: number;
  step: PracticeStep;
  open: boolean;
  setOpen: (open: boolean) => void;
  onGo: () => void;
  unfinished: boolean;
  onContinue: () => void;
  onRestart: () => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const arrowRef = useRef<HTMLSpanElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const locateRef = useRef<HTMLButtonElement>(null);
  const moving = step.page !== page;
  const targetName = step.target ?? "";
  const result = step.kind === "result" && !moving;
  const finished = result && targetName === "tamper-result";

  useLayoutEffect(() => {
    const card = cardRef.current;
    const shell = document.querySelector<HTMLElement>(".integrated-app");
    if (!card || !shell) return;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia(dock);
    const arrow = arrowRef.current;
    const locate = locateRef.current;
    const target = moving ? goRef.current : action(targetName);
    const checks = finished ? target?.parentElement?.querySelector(".diagnostics") : null;
    let frame = 0;
    let fitRequested = false;
    let focusFrame = 0;
    let resizeStarted = -Infinity;
    let lastWidth = innerWidth;
    let keepReport = false;
    let highlight: HTMLElement | null = null;
    function mark(el: HTMLElement | null) {
      if (el === highlight) return;
      highlight?.removeAttribute("data-guide-target");
      highlight = el;
      if (el) el.dataset.guideTarget = el.dataset.action ?? (el === locate ? "locate" : "go");
    }

    function place() {
      if (!card || !shell) return;
      const top = viewport?.offsetTop ?? 0;
      const height = viewport?.height ?? innerHeight;
      const bottom = top + height;
      const width = document.documentElement.clientWidth;
      // Reserve a separate pane, including when a short viewport or keyboard
      // leaves only room for the bottom guide. The lab scrolls independently.
      if (mobile.matches || !open) {
        card.style.bottom = Math.max(0, innerHeight - bottom) + "px";
        card.style.maxHeight = Math.max(62, height * .42) + "px";
        shell.style.setProperty("--guide-room", Math.max(68, bottom - card.offsetHeight - 6) + "px");
      } else {
        shell.style.removeProperty("--guide-room");
        card.style.removeProperty("max-height");
        card.style.removeProperty("bottom");
      }
      if (!open || !target) { if (arrow) arrow.hidden = true; return; }
      const box = target.getBoundingClientRect();
      const limit = moving ? bottom : shell.getBoundingClientRect().bottom;
      // While reading the checks the amount can scroll out of sight. Adding a
      // shortcut then would shrink the pane and clip the row just scrolled to.
      const visible = checks ? box.top < limit && checks.getBoundingClientRect().bottom > top
        : box.width > 0 && box.height > 0 && box.top >= top - 1 &&
          Math.min(box.bottom, box.top + (result ? 80 : box.height)) <= limit + 1;
      if (locate) locate.hidden = visible || target.matches(":disabled");
      if (!arrow) return;
      const active = visible && target.matches("button:enabled,select:enabled,input:enabled") ? target
        : locate && !locate.hidden ? locate : null;
      mark(active);
      arrow.hidden = !active;
      if (!active) return;
      const r = active.getBoundingClientRect();
      const a = card.getBoundingClientRect();
      const centeredX = (r.left + r.right) / 2 - 11;
      const centeredY = (r.top + r.bottom) / 2 - 11;
      const left = [r.left - 30, centeredY, 0];
      const right = [r.right + 8, centeredY, 180];
      const above = [centeredX, r.top - 30, 90];
      const below = [centeredX, r.bottom + 8, -90];
      const options = !mobile.matches && a.top >= r.bottom + 28 ? [below, left, above, right]
        : a.left >= r.right ? [right, above, left, below]
        : a.bottom <= r.top ? [above, left, right, below]
        : a.right <= r.left ? [left, above, right, below] : [left, below, above, right];
      // Leave the adjacent actions readable, even on a wrapped row of buttons.
      const safe = options.filter(([x, y]) => x >= 0 && x + 22 <= width && y >= top && y + 22 <= limit);
      const [x, y, angle] = active === goRef.current || active === locate ? left
        : safe.find(([x, y]) => !document.elementFromPoint(x + 11, y + 11)
          ?.closest("button, input, select, summary, a, .practice-coach")) ?? safe[0] ?? above;
      arrow.style.transform = `translate(${x}px, ${y}px) rotate(${angle}deg)`;
    }
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
        if (fitRequested) {
          fitRequested = false;
          centerIfClipped();
        }
      });
    }
    function centerIfClipped() {
      if (!shell) return;
      if (finished && open) {
        const review = shell.querySelector<HTMLElement>(".practice-review[data-reviewing]");
        if (review) {
          const anchor = review.querySelector(".review-feedback") ?? review.querySelector("h3");
          anchor?.scrollIntoView({ block: "nearest", behavior: "instant" });
          return;
        }
        // After a split-window change the button that launched the experiment
        // may still have focus. Keep the visible result in view instead.
        if (keepReport) target?.scrollIntoView({ block: "start", behavior: "instant" });
        return;
      }
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || !shell.contains(focused) ||
          !focused.matches("input,select,button[data-action]")) return;
      const r = focused.getBoundingClientRect();
      const area = shell.getBoundingClientRect();
      const start = Math.max(area.top, viewport?.offsetTop ?? 0);
      if (r.height > 0 && (r.top < start || r.bottom > area.bottom)) {
        // WebKit sometimes considers the control visible in the browser even
        // when it is clipped by the shorter practice pane after rotation.
        shell.scrollTop += (r.top + r.bottom - start - area.bottom) / 2;
        schedule();
      }
    }
    function cancelFit() {
      resizeStarted = -Infinity;
      fitRequested = false;
      cancelAnimationFrame(focusFrame);
    }
    function fitFocus() {
      if (lastWidth !== innerWidth) {
        keepReport = !!locate?.hidden;
        lastWidth = innerWidth;
      } else if (performance.now() - resizeStarted >= 90) keepReport = false;
      resizeStarted = performance.now();
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        place();
        centerIfClipped();
      });
    }
    place();
    const observer = new ResizeObserver(entries => {
      // A location shortcut appearing as the learner scrolls is not a resize.
      // Only finish layout corrections for the initial viewport transition.
      // Defer geometry writes to a new frame. Changing the shell height in
      // this observer can recursively invalidate the measured WebKit layout.
      if (performance.now() - resizeStarted < 90 && entries.some(e => e.target === shell))
        fitRequested = true;
      schedule();
    });
    observer.observe(card);
    observer.observe(shell);
    const workspace = shell.querySelector(".workspace");
    if (workspace) observer.observe(workspace);
    if (target) observer.observe(target);
    const enabled = new MutationObserver(schedule);
    if (target) enabled.observe(target, { attributes: true, attributeFilter: ["disabled"] });
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", fitFocus);
    for (const type of ["pointerdown", "touchmove", "wheel", "keydown"])
      window.addEventListener(type, cancelFit, { passive: true, capture: true });
    viewport?.addEventListener("resize", fitFocus);
    viewport?.addEventListener("scroll", schedule);
    const initial = requestAnimationFrame(() => {
      place();
      if (!open) return;
      const editing = document.activeElement?.matches("input[type=number], select, textarea");
      if (editing) return;
      if (moving && page === 4) action("progress")?.scrollIntoView({ block: "center", behavior: "instant" });
      if (!moving && target && !target.matches(":disabled")) {
        if (result && ["tamper-result", "validation", "wallet-error"].includes(targetName))
          target.scrollIntoView({ block: "start", behavior: "instant" });
        else if (!result && ["sign", "submit", "review", "race-start", "add-wallet"].includes(targetName))
          reveal(target);
        else if (page === 0 && targetName === "start" && !locate?.hidden)
          target.scrollIntoView({ block: "center", behavior: "instant" });
      }
      place();
    });
    return () => {
      for (const type of ["pointerdown", "touchmove", "wheel", "keydown"])
        window.removeEventListener(type, cancelFit, true);
      cancelAnimationFrame(initial);
      cancelAnimationFrame(focusFrame);
      cancelAnimationFrame(frame);
      observer.disconnect();
      enabled.disconnect();
      mark(null);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", fitFocus);
      viewport?.removeEventListener("resize", fitFocus);
      viewport?.removeEventListener("scroll", schedule);
      shell.style.removeProperty("--guide-room");
    };
  }, [page, moving, targetName, result, open, finished]);

  return createPortal(
    <aside ref={cardRef} className={open ? "practice-coach" : "practice-coach folded"}
      role={open ? "region" : undefined} aria-label={open ? "학습 안내" : undefined}
      data-guide-step={open ? targetName : undefined}>
      {!open ? <button type="button" onClick={() => setOpen(true)}>가이드 열기</button> : <>
        <div className="coach-title">
          <span className="coach-label">
            <span className="coach-badge" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
                <circle cx="10" cy="10" r="8" /><path d="m13.5 6.5-2 5-5 2 2-5z" />
              </svg>
            </span>실습 가이드
          </span>
          <strong>{step.title}</strong>
          <button type="button" className="coach-close" aria-label="가이드 닫기"
            onClick={() => setOpen(false)}>닫기</button>
        </div>
        <p role="status">{step.text}</p>
        {finished && (
          <div className="coach-next" role="group" aria-label="다음 실습">
            <button type="button" onClick={onContinue}>
              {unfinished ? "진행 중인 거래로 돌아가기" : "같은 장부로 다시 송금"}
            </button>
            <button type="button" className="secondary" onClick={onRestart}>새 실습 시작</button>
          </div>
        )}
        {moving ? <button type="button" ref={goRef} data-guide-go="" onClick={onGo}>
          {step.button}
        </button> : <button type="button" ref={locateRef} hidden data-guide-locate=""
          className="secondary" onClick={() => {
            const item = action(targetName);
            if (item) {
              if (finished) item.scrollIntoView({ block: "start", behavior: "instant" });
              else reveal(item);
            }
          }}>{result ? "결과 위치 보기" : "조작 위치로 이동"}</button>}
        {!result && <span className="coach-arrow" ref={arrowRef} data-guide-arrow="" aria-hidden="true">
          <svg viewBox="0 0 22 22"><path d="M3 11h15m-7-7 7 7-7 7" /></svg>
        </span>}
      </>}
    </aside>, document.body);
}
