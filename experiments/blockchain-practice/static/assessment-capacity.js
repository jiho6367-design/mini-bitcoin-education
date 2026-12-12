const dashboard = document.getElementById("dashboard");
const status = document.getElementById("assessment-capacity");
let request;

async function showCapacity() {
  request?.abort();
  if (dashboard.hidden) status.textContent = "";
  if (dashboard.hidden || document.hidden) return;
  const current = new AbortController();
  request = current;
  try {
    const response = await fetch("/assessment/api/admin/lab-capacity", {
      cache: "no-store", signal: current.signal,
    });
    if (!response.ok) throw new Error();
    const {used, limit, remaining} = await response.json();
    if (current.signal.aborted) return;
    const notice = remaining === 0
      ? "새 장부를 열 수 없습니다. 보관 자료를 확인하고 한도를 조정하세요."
      : remaining <= limit * 0.1 ? "다음 회차 전에 남은 장부 수를 확인하세요." : "";
    status.textContent = `전체 회차 평가 장부 ${used} / ${limit}개 사용 · ${remaining}개 남음 ${notice}`.trim();
  } catch {
    if (!current.signal.aborted) status.textContent = "평가 장부 사용량을 불러오지 못했습니다.";
  }
}

new window.MutationObserver(showCapacity).observe(dashboard, {attributes: true, attributeFilter: ["hidden"]});
document.addEventListener("visibilitychange", showCapacity);
setInterval(showCapacity, 60_000);
showCapacity();
