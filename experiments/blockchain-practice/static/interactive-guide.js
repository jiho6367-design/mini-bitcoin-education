// Present the actual step without changing the state of an exercise.
export function makeGuide(id, toggle, incompleteReturn, { controls, manual = false, workspace } = {}) {
  let open = !manual, active = null, highlighted = null, first = true, spotlightTarget = null;
  if (!manual) {
    try { open = sessionStorage.getItem("interactive-guide:" + id) !== "hide"; } catch { /* Keep the default. */ }
  }
  const card = document.createElement("aside");
  card.className = "guide-card";
  card.id = "interactive-guide-card";
  card.setAttribute("aria-label", "실습 가이드");
  card.hidden = true;
  card.innerHTML = '<button type="button" class="secondary guide-dismiss">닫기</button><strong></strong><p role="status"></p><small class="guide-location" aria-hidden="true" hidden></small>';
  if (workspace) {
    card.classList.add("basic-guide");
    card.querySelector("strong").insertAdjacentHTML("beforebegin", '<span class="basic-guide-label">실습 가이드</span>');
  }
  if (!manual) card.insertAdjacentHTML("beforeend", '<a data-guide-return hidden><span class="manual-action-arrow" aria-hidden="true">↵</span>설문으로 돌아가기</a>');
  if (controls) card.append(controls);
  const reopen = document.createElement("button");
  reopen.type = "button";
  reopen.className = "guide-reopen";
  reopen.textContent = "실습 가이드 다시 열기";
  reopen.setAttribute("aria-controls", card.id);
  const pointer = document.createElement("span");
  pointer.className = "guide-pointer";
  pointer.setAttribute("aria-hidden", "true");
  const ring = document.createElement("span");
  ring.className = "guide-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.hidden = pointer.hidden = reopen.hidden = true;
  document.body.append(card, reopen, ring, pointer);
  toggle.setAttribute("aria-controls", card.id);
  let leave;
  if (incompleteReturn?.url && incompleteReturn?.host) {
    leave = document.createElement("details");
    leave.className = "guide-leave";
    leave.innerHTML = '<summary>실습을 끝내기 어렵나요?</summary><p>아직 이 단계는 완료되지 않았어요. 설문으로 돌아가 직접 미완료를 선택할 수 있어요.</p><a data-guide-return>미완료로 설문 돌아가기</a>';
    leave.querySelector("a").href = incompleteReturn.url;
    incompleteReturn.host.append(leave);
  }
  const close = card.querySelector(".guide-dismiss"), locationHint = card.querySelector(".guide-location");
  const heading = card.querySelector("strong"), copy = card.querySelector("p"), link = card.querySelector("a");
  const viewport = window.visualViewport;
  const phone = () => innerWidth <= 700;

  // Only the independent basic guide supplies a workspace. Preserve the
  // reader's position when the scroll container changes on open or resize.
  function dock(enabled) {
    if (!workspace || workspace.classList.contains("with-basic-guide") === enabled) return;
    const y = enabled ? window.scrollY : workspace.scrollTop;
    workspace.classList.toggle("with-basic-guide", enabled);
    if (enabled) workspace.scrollTop = y;
    else window.scrollTo({ top: y, behavior: "instant" });
  }

  function position() {
    const docked = Boolean(workspace && !card.hidden && !phone());
    dock(docked);
    if (card.hidden) return;
    const bottom = viewport ? viewport.height + viewport.offsetTop : innerHeight;
    card.style.setProperty("--guide-keyboard", Math.max(0, innerHeight - bottom) + "px");
    const rect = highlighted?.getBoundingClientRect();
    const width = docked ? workspace.clientWidth : innerWidth;
    if (!docked) {
      const room = rect ? innerWidth - rect.right - card.offsetWidth : -1;
      const x = !rect ? innerWidth - card.offsetWidth - 12
        : room >= 14 ? rect.right + 10
        : rect.left >= card.offsetWidth + 14 ? rect.left - card.offsetWidth - 10
        : Math.min(Math.max(10, rect.left), innerWidth - card.offsetWidth - 10);
      const y = !rect ? innerHeight - card.offsetHeight - 14
        : room >= 14 || rect.left >= card.offsetWidth + 14 ? rect.top
        : rect.top >= card.offsetHeight + 12 ? rect.top - card.offsetHeight - 10
        : rect.bottom + 10;
      card.style.left = Math.max(8,x) + "px";
      card.style.top = Math.max(8,Math.min(y,innerHeight-card.offsetHeight-8)) + "px";
    }

    const scrollArea = highlighted?.closest("#primary-nav, .table-scroll");
    const scroller = scrollArea?.getBoundingClientRect();
    const horizontalLabel = scrollArea?.id === "primary-nav" ? "탭 줄을" : "표를";
    const overlayTop = docked ? Math.min(bottom, workspace.getBoundingClientRect().bottom)
      : phone() ? card.getBoundingClientRect().top : bottom;
    const top = rect ? Math.max(rect.top - 4, 0, scroller?.top - 4 || 0) : 0;
    const left = rect ? Math.max(rect.left - 4, 0, scroller?.left - 4 || 0) : 0;
    const right = rect ? Math.min(rect.right + 4, width, scroller?.right + 4 || width) : 0;
    const edge = rect ? Math.min(rect.bottom + 4, overlayTop, scroller?.bottom + 4 || bottom) : 0;
    if (spotlightTarget) spotlightTarget.classList.toggle("guide-spotlight",
      Boolean(rect && rect.top > 8 && rect.bottom < overlayTop - 8));
    ring.hidden = !rect || right - left < 12 || edge - top < 10 || rect.height > (bottom - 28);
    if (!ring.hidden) {
      ring.classList.toggle("guide-result-ring", !!active.result);
      Object.assign(ring.style, {top:top+"px",left:left+"px",width:(right-left)+"px",height:(edge-top)+"px"});
    }
    const clippable = scroller && scroller.left < width && scroller.right > 0 &&
      scroller.top < overlayTop && scroller.bottom > 0;
    const leftBound = Math.max(8, clippable ? scroller.left : 8);
    const rightBound = Math.min(width-8, clippable ? scroller.right : width-8);
    const yBase = clippable ? (scroller.top + scroller.bottom) / 2 : 45;
    let hint = "";
    pointer.hidden = !rect || active?.point === false;
    if (!pointer.hidden) {
      const mid = rect.left + rect.width / 2;
      let x = Math.max(8,Math.min(width - 35,mid - 14));
      let y = top < 36 ? Math.min(overlayTop-29,edge + 3) : top - 32;
      let arrow = top < 36 ? "↑" : "↓";
      if (rect.bottom < 12) { y = 9; arrow = "↑"; hint = "화면 위쪽을 보세요."; }
      else if (rect.top >= overlayTop - 9) { y = Math.max(12,overlayTop - 36); arrow = "↓"; hint = "화면 아래쪽을 보세요."; }
      else if (mid < leftBound) {
        x = leftBound; y = Math.max(9,yBase - 14); arrow = "←"; hint = `${horizontalLabel} 오른쪽으로 밀어 왼쪽을 보세요.`;
      } else if (mid > rightBound) {
        x = rightBound - 27; y = Math.max(9,yBase - 14); arrow = "→"; hint = `${horizontalLabel} 왼쪽으로 밀어 오른쪽을 보세요.`;
      }
      pointer.textContent = arrow;
      pointer.style.top = Math.max(8,y) + "px";
      pointer.style.left = x + "px";
    }
    if (link) link.querySelector(".manual-action-arrow").hidden = !pointer.hidden;
    locationHint.hidden = !hint;
    if (locationHint.textContent !== hint) locationHint.textContent = hint;
  }

  function update(step) {
    const changed = active?.key !== step?.key;
    active = step;
    toggle.setAttribute("aria-expanded", String(open));
    card.hidden = !open || !step;
    reopen.hidden = manual || open || !step;
    if (leave) leave.hidden = Boolean(step?.returnTo || step?.hideIncomplete);
    const target = step?.selector && document.querySelector(step.selector);
    const next = !card.hidden && target?.getClientRects().length &&
      (!manual || step.point === false || !target.matches(":disabled,[aria-disabled='true']")) ? target : null;
    if (highlighted !== next || changed || card.hidden) {
      highlighted?.classList.remove("guide-anchor", "guide-spotlight", "guide-observed");
      highlighted = next;
      spotlightTarget = null;
      next?.classList.add("guide-anchor");
      if (next && first && step?.intro) {
        spotlightTarget = next;
        first = false;
      }
      if (step?.result) next?.classList.add("guide-observed");
    }
    if (card.hidden) { dock(false); ring.hidden = pointer.hidden = true; return; }
    const title = step.title ?? (step.returnTo ? "이 단계 실습 완료" : step.result ? "방금 바뀜" : "실습 가이드");
    const caption = workspace && title === "실습 가이드" ? "" : title;
    if (heading.textContent !== caption) heading.textContent = caption;
    if (copy.textContent !== step.text) copy.textContent = step.text;
    if (link) link.hidden = !step.returnTo;
    if (link && step.returnTo) {
      link.href = step.returnTo;
      link.classList.add("guide-return-link", "manual-action-target");
    }
    position();
  }

  function show(value, moveFocus = true) {
    open = value;
    if (!manual) {
      try { sessionStorage.setItem("interactive-guide:" + id, value ? "show" : "hide"); } catch { /* Keep the in-memory choice. */ }
    }
    update(active);
    if (moveFocus) (value ? close : manual ? toggle : reopen).focus({preventScroll:true});
  }
  const toggleClick = () => show(!open);
  toggle.addEventListener("click", toggleClick);
  reopen.addEventListener("click", () => show(true));
  close.addEventListener("click", () => show(false));
  const escape = (event) => {
    if (event.key === "Escape" && open && card.contains(document.activeElement)) show(false);
  };
  const returnToSurvey = (event) => {
    const anchor = event.target.closest?.("a[data-guide-return]");
    if (window.name !== "assessment-practice-popup" || !anchor || event.defaultPrevented ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // The original survey remains open and already receives saved results via storage.
    window.close();
    window.setTimeout(() => window.location.assign(anchor.href), 120);
  };
  document.addEventListener("click", returnToSurvey);
  document.addEventListener("keydown", escape);
  const layout = workspace && new ResizeObserver(position);
  layout?.observe(workspace);
  window.addEventListener("scroll", position, {passive:true,capture:true});
  window.addEventListener("resize", position);
  viewport?.addEventListener("resize", position);
  viewport?.addEventListener("scroll", position);
  return {update, position, close() { show(false, false); }, destroy() {
    layout?.disconnect();
    dock(false);
    highlighted?.classList.remove("guide-anchor", "guide-spotlight", "guide-observed");
    [card,ring,pointer,reopen].forEach(el => el.remove());
    leave?.remove();
    toggle.removeEventListener("click", toggleClick);
    document.removeEventListener("keydown", escape);
    document.removeEventListener("click", returnToSurvey);
    window.removeEventListener("scroll", position, true);
    window.removeEventListener("resize", position);
    viewport?.removeEventListener("resize", position);
    viewport?.removeEventListener("scroll", position);
  }};
}
