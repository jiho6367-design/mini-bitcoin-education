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
    await expect(page.locator("#assessment-proof-" + d)).toContainText("서버에서 입력과 난이도 조건을 확인했습니다");
    await expect(page.locator("#assessment-execution-" + d)).toContainText("실행 기록도 확인했습니다");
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
  await expect(second.locator("#nonce-progress")).toContainText("난이도 2 기록 완료 · 난이도 3 대기");
  await run(second, 3);
  await expect(second.locator("#nonce-progress")).toContainText("난이도 2 기록 완료 · 난이도 3 기록 완료");
  await expect(second.getByRole("complementary", { name: "실습 가이드" })).toContainText("설문으로 돌아가");
  await second.goto("/hashcash");
  await expect(second.locator(".team-navigation a")).toHaveCount(3);
  await expect(second.locator("#nonce-progress")).toHaveCount(0);
  await second.locator("#nonce-message").fill("자유 실습");
  await second.locator("#nonce-difficulty").fill("1");
  await second.locator(".nonce-options summary").click();
  await second.locator("#nonce-start").fill("1");
  await expect(second.locator("#nonce-run")).toBeEnabled();
});
