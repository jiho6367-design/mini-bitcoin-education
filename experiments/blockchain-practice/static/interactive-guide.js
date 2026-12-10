// Pass only the actual, currently visible workflow state to this presentation helper.
export function makeGuide(id, toggle) {
  let open = true, active = null, highlighted = null, first = true;
  try { open = sessionStorage.getItem("interactive-guide:" + id) !== "hide"; } catch {}
  const card = document.createElement("aside");
  card.className = "guide-card";
  card.setAttribute("aria-label", "실습 가이드");
  card.innerHTML = '<button type="button" class="secondary guide-dismiss">닫기</button><strong></strong><p role="status"></p><button type="button" class="secondary guide-action" hidden></button><a data-guide-return hidden></a>';
  document.body.append(card);
  const close = card.querySelector(".guide-dismiss"), action = card.querySelector(".guide-action");
  const heading = card.querySelector("strong"), copy = card.querySelector("p"), link = card.querySelector("a");
  function position() {
    if (card.hidden) return;
    const rect = highlighted?.getBoundingClientRect();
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
  function update(step, scroll = false) {
    const changed = active?.key !== step?.key;
    active = step;
    toggle.setAttribute("aria-expanded", String(open));
    card.hidden = !open || !step;
    const target = step?.selector && document.querySelector(step.selector);
    const next = !card.hidden && target?.getClientRects().length ? target : null;
    if (highlighted !== next || changed || card.hidden) {
      highlighted?.classList.remove("guide-anchor", "guide-spotlight", "guide-observed");
      highlighted = next;
      next?.classList.add("guide-anchor");
      if (next && first && step?.intro) {
        next.classList.add("guide-spotlight");
        first = false;
      }
      if (step?.result) next?.classList.add("guide-observed");
    }
    if (card.hidden) return;
    const title = step.result ? "방금 바뀜" : "실습 가이드";
    if (heading.textContent !== title) heading.textContent = title;
    if (copy.textContent !== step.text) copy.textContent = step.text;
    action.hidden = !step.action;
    if (step.action) action.textContent = step.action.label;
    link.hidden = !step.returnTo;
    if (step.returnTo) { link.href = step.returnTo; link.textContent = "설문으로 돌아가기"; }
    if (scroll && changed && next) {
      const box = next.getBoundingClientRect();
      if (box.top < 24 || box.bottom > innerHeight - (innerWidth <= 700 ? 145 : 20))
        next.scrollIntoView({block:"center",behavior:"instant"});
    }
    position();
  }
  function show(value) {
    open = value;
    try { sessionStorage.setItem("interactive-guide:" + id, value ? "show" : "hide"); } catch {}
    update(active);
  }
  const toggleClick = () => show(!open);
  toggle.addEventListener("click", toggleClick);
  close.addEventListener("click", () => { show(false); toggle.focus(); });
  action.addEventListener("click", () => active?.action?.run());
  const escape = (event) => {
    if (event.key === "Escape" && open && card.contains(document.activeElement)) { show(false); toggle.focus(); }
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
  window.addEventListener("scroll", position, {passive:true});
  window.addEventListener("resize", position);
  return {update, destroy() {
    highlighted?.classList.remove("guide-anchor", "guide-spotlight", "guide-observed");
    card.remove();
    toggle.removeEventListener("click", toggleClick);
    document.removeEventListener("keydown", escape);
    document.removeEventListener("click", returnToSurvey);
    window.removeEventListener("scroll", position);
    window.removeEventListener("resize", position);
  }};
}
