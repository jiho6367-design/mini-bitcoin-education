import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { PracticeStep } from "./practiceStep";

const dock = "(max-width: 720px), (pointer: coarse) and (max-height: 540px)";
const action = (name: string) =>
  document.querySelector<HTMLElement>(`.integrated-app [data-action="${name}"]`);

function reveal(target: HTMLElement) {
  const details = target.closest("details");
  if (details) details.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center", behavior: "instant" });
}

function placeBeside(card: HTMLElement, anchor: HTMLElement | null, right: number, bottom: number) {
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const box = anchor?.getBoundingClientRect();
  let x = right - w - 18;
  let y = bottom - h - 18;
  if (box && box.bottom > 0 && box.top < bottom && box.height) {
    const gap = 36;
    const yCenter = box.top + (Math.min(120, box.height) - h) / 2;
    const choices = [
      [box.right + gap, yCenter],
      [box.left - gap - w, yCenter],
      [box.left, box.top - gap - h],
      [box.left, box.bottom + gap],
    ];
    const controls = [...document.querySelectorAll<HTMLElement>(
      ".integrated-app :is(button, input, select, summary, a, [data-testid^=balance-])",
    )].filter(el => el !== anchor).map(el => el.getBoundingClientRect())
      .filter(r => r.height && r.bottom > 0 && r.top < bottom);
    let best = Infinity;
    for (const [i, [left, top]] of choices.entries()) {
      const a = Math.max(10, Math.min(left, right - w - 10));
      const b = Math.max(10, Math.min(top, bottom - h - 10));
      const overlaps = (r: DOMRect) =>
        r.left < a + w + 4 && r.right > a - 4 && r.top < b + h + 4 && r.bottom > b - 4;
      if (overlaps(box)) continue;
      const penalty = controls.filter(overlaps).length * 10 + i;
      if (penalty < best) {
        best = penalty;
        x = a;
        y = b;
      }
      if (penalty === 0) break;
    }
  }
  card.style.left = x + "px";
  card.style.top = y + "px";
}

// The assessment helper owns its own DOM and session. Here React owns the
// controls, so only the viewport/target geometry follows the same pattern.
export function PracticeCoach({ page, step, open, setOpen, onGo }: {
  page: number;
  step: PracticeStep;
  open: boolean;
  setOpen: (open: boolean) => void;
  onGo: () => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const arrowRef = useRef<HTMLSpanElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  const locateRef = useRef<HTMLButtonElement>(null);
  const moving = step.page !== page;
  const targetName = step.target ?? "";
  const result = step.kind === "result" && !moving;
  const inReport = open && result && targetName === "tamper-result";

  useLayoutEffect(() => {
    const card = cardRef.current;
    const shell = document.querySelector<HTMLElement>(".integrated-app");
    if (!card || !shell) return;
    const viewport = window.visualViewport;
    const mobile = window.matchMedia(dock);
    const arrow = arrowRef.current;
    const locate = locateRef.current;
    const anchor = moving
      ? action(page === 1 && targetName === "tamper" ? "balances"
        : page === 2 ? "mempool" : page === 3 ? "race-status" : "progress")
      : action(targetName);
    const target = moving ? goRef.current : anchor;
    let frame = 0;
    let focusFrame = 0;
    let resizeStarted = -Infinity;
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
      // Desktop result guidance shares a row with the change, above the
      // diagnostics. Never float over the very checks the learner needs.
      card.toggleAttribute("data-guide-inline", inReport && !mobile.matches);
      if (mobile.matches) {
        card.style.removeProperty("top");
        card.style.removeProperty("left");
        card.style.bottom = Math.max(0, innerHeight - bottom) + "px";
        card.style.maxHeight = Math.max(62, height * .42) + "px";
        shell.style.setProperty("--guide-room", Math.max(68, bottom - card.offsetHeight - 6) + "px");
      } else {
        shell.style.removeProperty("--guide-room");
        card.style.removeProperty("max-height");
        card.style.removeProperty("bottom");
        if (open && !inReport) placeBeside(card, anchor, width, bottom);
        else {
          card.style.removeProperty("left");
          card.style.removeProperty("top");
        }
      }
      if (!open || !target) { if (arrow) arrow.hidden = true; return; }
      const box = target.getBoundingClientRect();
      const limit = mobile.matches && !moving ? shell.getBoundingClientRect().bottom : bottom;
      const visible = box.width > 0 && box.height > 0 && box.top >= top - 1 &&
        Math.min(box.bottom, box.top + (result ? 80 : box.height)) <= limit + 1;
      if (locate) locate.hidden = visible || (inReport && !mobile.matches) || target.matches(":disabled");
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
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    }
    function centerIfClipped() {
      if (!shell || !mobile.matches) return;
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
      cancelAnimationFrame(focusFrame);
    }
    function fitFocus() {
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
      if (performance.now() - resizeStarted < 90 && entries.some(e => e.target === shell)) {
        place();
        centerIfClipped();
      } else schedule();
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
  }, [page, moving, targetName, result, open, inReport]);

  const coach = (
    <aside ref={cardRef} className={open ? "practice-coach" : "practice-coach folded"}
      role={open ? "region" : undefined} aria-label={open ? "학습 안내" : undefined}
      data-guide-step={open ? targetName : undefined}>
      {!open ? <button type="button" onClick={() => setOpen(true)}>가이드 열기</button> : <>
        <div className="coach-title">
          <span className="coach-badge" aria-hidden="true">{result ? "i" : (
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="10" cy="10" r="8" /><path d="m13.5 6.5-2 5-5 2 2-5z" />
            </svg>
          )}</span>
          <strong>{step.title}</strong>
          <button type="button" className="coach-close" aria-label="가이드 닫기"
            onClick={() => setOpen(false)}>닫기</button>
        </div>
        <p role="status">{step.text}</p>
        {moving ? <button type="button" ref={goRef} data-guide-go="" onClick={onGo}>
          {step.button}
        </button> : <button type="button" ref={locateRef} hidden data-guide-locate=""
          className="secondary" onClick={() => {
            const item = action(targetName);
            if (item) reveal(item);
          }}>{result ? "결과 위치 보기" : "조작 위치로 이동"}</button>}
        {!result && <span className="coach-arrow" ref={arrowRef} data-guide-arrow="" aria-hidden="true">
          <svg viewBox="0 0 22 22"><path d="M3 11h15m-7-7 7 7-7 7" /></svg>
        </span>}
      </>}
    </aside>);
  return inReport ? coach : createPortal(coach, document.body);
}
