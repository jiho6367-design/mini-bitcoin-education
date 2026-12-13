import { expect, test } from "./team-test";

test("통합 실습은 현재 화면의 코드만 읽고 다른 모듈의 로딩이 실패해도 다시 열 수 있다",
  { tag: "@personal-beta" }, async ({ page }) => {
    const names: string[] = [];
    page.on("request", req => {
      if (["script", "fetch"].includes(req.resourceType())) names.push(new URL(req.url()).pathname);
    });
    await page.goto("/advanced");
    await expect(page.getByRole("button", { name: "예제 실습 시작" })).toBeEnabled();
    expect(names.some(name => /\/index-[\w-]+\.js$/.test(name))).toBe(true);
    expect(names.filter(name => /\/(?:ClassroomApp|HashcashApp)-/.test(name))).toEqual([]);
    // Browsers can retry a failed modulepreload with a dynamic import. Keep
    // the module unavailable until the learner sees the retry affordance.
    const chunk = /\/HashcashApp-[\w-]+\.js$/;
    await page.route(chunk, route => route.abort());
    await page.getByRole("link", { name: "넌스 찾기", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("화면을 불러오지 못했습니다");
    await page.getByRole("button", { name: "다시 열기" }).click();
    await expect(page.getByRole("alert")).toContainText("연결이 아직 복구되지 않았습니다");
    const attempts = names.filter(name => chunk.test(name)).length;
    expect(attempts).toBeGreaterThan(0);
    await page.unroute(chunk);
    await page.getByRole("button", { name: "다시 열기" }).click();
    await expect(page.getByRole("navigation", { name: "실습 모드" })
      .getByRole("link", { name: "넌스 찾기", exact: true })).toHaveAttribute("aria-current", "page");
    expect(names.filter(name => chunk.test(name)).length).toBeGreaterThan(attempts);
  });

test("공동 실습의 화면 파일을 읽지 못하면 입장 요청 없이 복구한다",
  { tag: "@personal-beta" }, async ({ page }) => {
    const writes: string[] = [];
    page.on("request", req => { if (req.method() !== "GET") writes.push(req.method()); });
    const chunk = /\/ClassroomApp-[\w-]+\.js$/;
    await page.route(chunk, route => route.fulfill({ status: 503, body: "offline", contentType: "text/plain" }));
    await page.goto("/?classroom=join");
    await expect(page.getByRole("alert")).toContainText("화면을 불러오지 못했습니다");
    await page.unroute(chunk);
    await page.getByRole("button", { name: "다시 열기" }).click();
    await expect(page.getByRole("heading", { name: "공동 실습", exact: true })).toBeVisible();
    expect(writes).toEqual([]);
  });

test("백그라운드 탭은 저장 상태 조회를 멈추고 돌아오면 즉시 한 번 갱신한다",
  { tag: "@personal-beta" }, async ({ page }) => {
    await page.clock.install();
    const probes: string[] = [];
    page.on("request", req => {
      if (req.url().endsWith("/status")) probes.push(req.url());
    });
    await page.goto("/advanced");
    const initial = page.waitForResponse(r => r.url().endsWith("/status"));
    await page.getByRole("button", { name: "예제 실습 시작" }).click();
    await initial;
    const hide = (value: boolean) => page.evaluate(hidden => {
      Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
    await hide(true);
    const before = probes.length;
    await page.clock.fastForward(10_000);
    await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => ok(true))));
    expect(probes).toHaveLength(before);
    const refreshed = page.waitForResponse(r => r.url().endsWith("/status"));
    await hide(false);
    expect((await refreshed).ok()).toBe(true);
    expect(probes).toHaveLength(before + 1);
    expect(new Set(probes).size).toBe(1);
  });
