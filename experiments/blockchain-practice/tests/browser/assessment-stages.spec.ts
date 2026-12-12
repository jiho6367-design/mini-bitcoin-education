import { expect, test } from "@playwright/test";

test("단계별 현황은 진행 중과 완료를 구분하고 완료자의 시간만 집계한다", async ({ page }) => {
  const admin = "/assessment/api/admin";
  const login = await page.request.post(admin + "/login", {data: {password: "assessment-browser-test-only"}});
  expect(login.ok()).toBe(true);
  const round = {id: "stage-test", title: "단계 확인", code: "demo", open: true};
  const rows = [
    {phase: "pre", durations: {pre: 999}},
    {phase: "task2", durations: {pre: 20, task1: 20, task2: 999}},
    {phase: "task2", durations: {pre: 50, task1: 30}},
    {phase: "nonce", durations: {pre: 10, task1: 40, task2: 70}},
    {phase: "post", durations: {pre: 30, task1: 50, task2: 90, nonce: 1}},
    {phase: "submitted", durations: {pre: -1, task1: 60, task2: 110, nonce: 99, post: 0}},
    {phase: "submitted", durations: {task1: 70, task2: 130, nonce: 200}},
  ].map((row, i) => ({
    ...row, id: "private-id-" + i, nickname: "식별용별명" + i, experience: i === 6 ? "some" : "none",
    question_version: i === 6 ? "advanced" : "intro",
    ...(row.phase === "submitted" ? {records: {task2: {outcome: "incomplete"}}} : {}),
  }));
  // Only replace admin read responses. Neither submissions nor drafts are created.
  let responses = rows;
  await page.route("**" + admin + "/rounds", route => route.fulfill({json: {ok: true, rounds: [round]}}));
  const path = admin + "/rounds/" + round.id + "/responses";
  await page.route("**" + path, route => route.fulfill({json: {
    ok: true, round, responses, deleted: [{nickname: "삭제됨", id: "discarded"}], rubric: [],
  }}));
  await page.clock.install();
  await page.goto("/assessment/admin");
  const panel = page.locator("#stage-progress");
  const summary = panel.locator("summary");
  const audience = panel.getByLabel("실습 경험", {exact: true});
  const body = panel.locator("tbody");
  const stage = (name: string) => body.locator("tr").filter({hasText: name}).locator("td > span:last-child");
  await expect(summary).toContainText("전체 · 등록 7명 중 5명 진행 중");
  await expect(body).not.toBeVisible();
  await summary.click();
  await expect(panel).toContainText("이탈 여부는 알 수 없습니다");
  await expect(panel.locator("#stage-highlight span")).toHaveText(["변조·복구 2명"]);
  await expect(panel).not.toContainText(/식별용별명|private-id|삭제됨|discarded/);
  await expect(stage("사전 평가")).toHaveText(["7명", "1명", "6명", "85.7%", "25.0초 · 4명"]);
  await expect(stage("송금·채굴")).toHaveText(["6명", "0명", "6명", "100.0%", "45.0초 · 6명"]);
  await expect(stage("변조·복구")).toHaveText(["6명", "2명", "4명", "66.7%", "100.0초 · 4명"]);
  await expect(stage("넌스 찾기")).toHaveText(["4명", "1명", "3명", "75.0%", "99.0초 · 3명"]);
  await expect(stage("사후 평가")).toHaveText(["3명", "1명", "2명", "66.7%", "0.0초 · 1명"]);
  await audience.selectOption("none");
  await expect(summary).toContainText("해 본 적 없음 · 등록 6명 중 5명 진행 중");
  await expect(stage("변조·복구")).toHaveText(["5명", "2명", "3명", "60.0%", "90.0초 · 3명"]);
  await expect(page.locator("#totals strong")).toHaveText(["7", "2", "0"]);
  await expect(page.locator("#people .person")).toHaveCount(7);

  for (const width of [390, 320, 768, 1366]) {
    await page.setViewportSize({width, height: 844});
    await expect(panel.locator(".stage-label").first()).toBeVisible({visible: width < 740});
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await audience.selectOption("some");
  await expect(panel).toContainText("모두 제출했습니다");
  await expect(stage("사전 평가")).toHaveText(["1명", "0명", "1명", "100.0%", "미측정"]);
  responses = rows.slice(0, 1);
  const poll = page.waitForResponse(response => response.url().endsWith(path));
  await page.clock.fastForward(5100);
  await poll;
  await expect(panel).toHaveJSProperty("open", true);
  await expect(audience).toHaveValue("some");
  await expect(panel).toContainText("선택한 조건에 해당하는 참여자가 없습니다");
  await audience.selectOption("all");
  await expect(stage("사전 평가")).toHaveText(["1명", "1명", "0명", "0.0%", "미측정"]);
  await expect(stage("넌스 찾기")).toHaveText(["0명", "0명", "0명", "—", "미측정"]);
  await page.getByRole("button", {name: "로그아웃"}).click();
  await expect(panel).not.toBeVisible();
  await expect(body).toBeEmpty();
});
