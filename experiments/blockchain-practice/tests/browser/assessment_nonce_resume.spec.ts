import { expect, test, type Page } from "@playwright/test";

test("평가용 넌스 탭을 닫았다 열어도 기록이 이어지고 자유 실습과 분리된다", async ({ page }) => {
  page.on("dialog", dialog => dialog.accept());
  await page.goto("/assessment/admin");
  await page.getByLabel("운영자 비밀번호").fill("assessment-browser-test-only");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("로그인").click();
  await button("테스트 설문 새로 시작").click();
  await page.getByLabel("별명", { exact: true }).fill("넌스 이어가기");
  await page.getByLabel("블록체인 실습 경험").selectOption("none");
  await button("동의하고 참여").click();
  await button("다음 단계").click();
  await button("실습으로 넘어가기").click();
  for (const name of ["거래·채굴", "변조·복구"]) {
    await expect(page.getByRole("heading", { name, level: 1, exact: true })).toBeVisible();
    await page.getByRole("radio", { name: "미완료", exact: true }).check();
    await button("다음 단계").click();
  }
  const message = await page.locator("#assessment-nonce-message").inputValue();
  const open = async () => {
    const [tab] = await Promise.all([page.context().waitForEvent("page"), page.locator("#assessment-open-nonce").click()]);
    await tab.setViewportSize({ width: 390, height: 844 });
    await expect(tab.locator("#nonce-message")).toHaveValue("");
    await tab.locator("#nonce-message").fill(message);
    await tab.locator("#nonce-mode").selectOption("cpu");
    return tab;
  };
  const run = async (tab: Page, d: number) => {
    await tab.locator("#nonce-difficulty").fill(String(d));
    await tab.locator("#nonce-run").click();
    await expect(page.locator("#assessment-proof-" + d)).toHaveText("실행 기록 확인 완료");
  };
  const first = await open();
  await expect(first.locator(".team-navigation a")).toHaveCount(1);
  await first.locator(".team-navigation a").click();
  await expect(first).toHaveURL(/assessment=.+#nonce-main$/);
  await expect(first.locator("#nonce-message")).toHaveValue(message);
  await first.locator("#nonce-difficulty").fill("1");
  await expect(first.locator("#nonce-run")).toBeDisabled();
  await first.locator("#nonce-difficulty").fill("2");
  await first.locator(".nonce-options summary").click();
  await first.locator("#nonce-start").fill("1");
  await expect(first.locator("#nonce-run")).toBeDisabled();
  await first.locator("#nonce-start").fill("0");
  await run(first, 2);
  await first.close();
  const second = await open();
  const progress = second.locator("#nonce-progress span");
  await expect(progress).toHaveText(["난이도 2 실행 기록 확인 완료", "난이도 3 대기"]);
  await run(second, 3);
  await expect(progress).toHaveText(["난이도 2 실행 기록 확인 완료", "난이도 3 실행 기록 확인 완료"]);
  await expect(second.getByRole("complementary", { name: "실습 가이드" })).toContainText("설문으로 돌아가");
  const hash = page.locator("#d2-hash");
  const original = await hash.inputValue();
  await page.setViewportSize({width: 320, height: 720});
  await hash.fill("0".repeat(64));
  await expect(page.locator("#assessment-proof-2")).toHaveText("입력값 불일치");
  await expect(progress.first()).toHaveText("난이도 2 입력값 불일치");
  await page.getByRole("radio", {name:"독립 완료", exact:true}).check();
  await button("다음 단계").click();
  await expect(page.getByText(/두 난이도의 넌스와 해시를 다시 확인/)).toBeVisible();
  await page.reload();
  await expect(hash).toHaveValue("0".repeat(64));
  const restore = page.locator("#assessment-restore-2");
  await expect(restore).toBeVisible();
  await restore.click();
  await expect(hash).toHaveValue(original);
  await expect(progress.first()).toHaveText("난이도 2 실행 기록 확인 완료");
  await page.locator("#d2-attempts").fill("999");
  await expect(page.locator("#assessment-proof-2")).toHaveText("정답 확인 · 실행 기록 미확인");
  await expect(progress.first()).toHaveText("난이도 2 정답 확인 · 실행 기록 미확인");
  await expect(progress.last()).toHaveText("난이도 3 실행 기록 확인 완료");
  // A failed receipt refresh must not discard the transfer or overwrite a manual answer.
  let interrupted = false;
  await page.route("**/assessment/api/session?*", route => {
    interrupted = true;
    return route.abort();
  });
  await second.locator("#nonce-difficulty").fill("2");
  await second.locator("#nonce-run").click();
  await expect.poll(() => interrupted).toBe(true);
  await expect(progress.first()).toHaveText("난이도 2 전송 중");
  const guide = second.getByRole("complementary", { name: "실습 가이드" });
  await expect(guide).toContainText("서버 확인 대기");
  await expect(guide).not.toContainText("이 단계 실습 완료");
  await page.unroute("**/assessment/api/session?*");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(progress.first()).toHaveText("난이도 2 정답 확인 · 실행 기록 미확인");
  await expect(guide).toContainText("설문 입력 확인 필요");
  await expect(page.locator("#d2-attempts")).toHaveValue("999");
  for (const width of [320, 350, 360, 361, 375, 390, 412, 420, 421, 430, 568, 600, 601, 620, 621, 640,
    641, 650, 667, 680, 690, 700, 710, 720, 744, 768, 812, 844, 932, 1024, 1200]) {
    await page.setViewportSize({width, height: 844});
    const boxes = page.locator(".assessment-results textarea");
    await expect(boxes).toHaveCount(2);
    expect(await boxes.evaluateAll(nodes => nodes.every(el =>
      (el as HTMLTextAreaElement).value.length === 64 &&
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1))).toBe(true);
    if (width === 1200) {
      const ys = await boxes.evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().top));
      expect(ys[0]).toEqual(ys[1]);
    }
  }
  await page.setViewportSize({width: 320, height: 720});
  const mirror = await page.context().newPage();
  await mirror.goto(page.url());
  await expect(mirror.locator("#d2-attempts")).toHaveValue("999");
  for (const tab of [page, second]) {
    await expect.poll(() => tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await restore.click();
  await expect(progress.first()).toHaveText("난이도 2 실행 기록 확인 완료");
  await expect(restore).toBeHidden();
  await mirror.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(mirror.locator("#assessment-proof-2")).toHaveText("실행 기록 확인 완료");
  await mirror.close();
  await second.goto("/hashcash");
  const practiceModes = second.getByRole("navigation", {name: "실습 모드"});
  await expect(practiceModes.getByRole("link")).toHaveCount(4);
  await expect(practiceModes.getByRole("link", {name: "통합 실습 베타"})).toHaveAttribute("href", "/advanced");
  await expect(practiceModes.locator('a[aria-current="page"]')).toHaveAttribute("href", "/hashcash");
  await expect(second.locator("#nonce-progress")).toHaveCount(0);
  await second.locator("#nonce-message").fill("자유 실습");
  await second.locator("#nonce-difficulty").fill("1");
  await second.locator(".nonce-options summary").click();
  await second.locator("#nonce-start").fill("1");
  await expect(second.locator("#nonce-run")).toBeEnabled();
});
