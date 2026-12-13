import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./team-test";

test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

// Check before tap(), which would otherwise scroll an off-screen target into view.
async function expectReadyToTap(target: Locator) {
  await expect(target).toBeEnabled();
  await expect(target).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return element.contains(hit);
  }), { message: "다음 버튼의 가운데가 다른 요소에 가려지지 않아야 합니다" }).toBe(true);
}

const guidance = (page: Page) => page.getByRole("region", { name: "학습 안내" });

async function marked(page: Page, target: Locator, action: string, allowLocate = false) {
  const guide = guidance(page);
  await expect(guide).toHaveAttribute("data-guide-step", action);
  await expect(target).toHaveAttribute("data-action", action);
  // Only steps that previously required an explicit jump may use the location button.
  if (allowLocate) {
    const locate = guide.locator("[data-guide-locate]");
    await expect.poll(async () => await locate.isVisible() ||
      await target.getAttribute("data-guide-target") === action).toBe(true);
    if (await locate.isVisible()) {
      await expectReadyToTap(locate);
      await locate.tap();
      await expect(target).toBeFocused();
    }
  }
  await expect(page.locator("[data-guide-target]")).toHaveCount(1);
  await expect(target).toHaveAttribute("data-guide-target", action);
  await expectReadyToTap(target);
  await expect(page.locator("[data-guide-arrow]")).toBeVisible();
}

async function nextScreen(page: Page) {
  const go = guidance(page).locator("[data-guide-go]");
  await expect(go).toHaveAttribute("data-guide-target", "go");
  await expectReadyToTap(go);
  await go.tap();
}

test("320px에서 첫 거래 안내를 따라 세 채굴자가 경쟁하고 거래 수신과 블록 포함을 구별한다",
  { tag: "@personal-beta" }, async ({ page }, info) => {
    const guide = guidance(page);
    const automatic = page.locator('input[data-action="automatic"]');
    const journey = page.getByRole("region", { name: "거래 여정" });
    const fit = async () => {
      expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([320, 320]);
    };
    const counts = async (received: number, included: number) => {
      await expect(journey.getByTestId("journey-received")).toHaveText(`거래 수신 ${received} / 3`);
      await expect(journey.getByTestId("journey-included")).toHaveText(`블록 포함 ${included} / 3`);
      await expect(journey.locator('[data-state="included"]')).toHaveCount(included);
      await expect(journey.locator('[data-state="pending"]')).toHaveCount(received - included);
      await expect(journey.getByTestId("journey-progress-note")).toBeVisible();
      await fit();
    };
    const forward = async () => {
      await marked(page, automatic, "automatic", true);
      await expect(automatic).toBeFocused();
      await expect(automatic).not.toBeChecked();
      await automatic.tap();
      await expect(automatic).toBeChecked();
      await expect(page.getByRole("heading", { name: "전달 대기열 · 0", exact: true })).toBeVisible();
    };

    await page.goto("/advanced");
    await page.getByLabel("실습 난이도", { exact: true }).selectOption("1");
    await page.getByRole("button", { name: /예제 실습 시작/ }).tap();
    await expect(guide).toHaveCount(1);
    await expect(guide).toHaveAttribute("data-guide-step", "draft");
    await fit();
    const draft = page.locator('button[data-action="draft"]');
    await marked(page, draft, "draft", true);
    await expect(draft).toBeFocused();
    await draft.tap();
    const sign = page.getByRole("button", { name: "2. 전자서명", exact: true });
    await marked(page, sign, "sign");
    await sign.tap();
    const submit = page.getByRole("button", { name: "3. 검증·전파", exact: true });
    await marked(page, submit, "submit");
    await submit.tap();
    await counts(1, 0);
    const result = page.getByRole("button", { name: "검증 결과 확인 · Mempool로 이동", exact: true });
    await marked(page, result, "review");
    await result.tap();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("검증·Mempool");
    await nextScreen(page);
    await forward();
    await counts(3, 0);
    await expect(journey.getByTestId("journey-progress-note")).toContainText("자동 전달만으로는 블록이 생기지 않아요");
    await page.screenshot({ path: info.outputPath("received-before-mining.png"), scale: "css" });
    await expect(journey.getByTestId("journey-received")).toBeInViewport({ ratio: 0.99 });
    await expect(journey.getByTestId("journey-included")).toBeInViewport({ ratio: 0.99 });
    await nextScreen(page);
    await page.getByLabel("계산 속도").selectOption("fast");
    const prepare = page.getByRole("button", { name: "세 후보 준비", exact: true });
    await marked(page, prepare, "mine", true);
    await prepare.tap();
    await expect(page.locator(".race-card")).toHaveCount(3);
    const start = page.locator('button[data-action="race-start"]');
    await marked(page, start, "race-start", true);
    await expect(start).toBeFocused();
    await start.tap();
    await expect(guide.locator("[data-guide-go]")).toBeEnabled({ timeout: 30_000 });
    await counts(3, 1);
    await nextScreen(page);
    await forward();
    await counts(3, 3);
    await expect(journey.getByTestId("journey-progress-note")).toContainText("세 노드의 현재 체인에 이 거래가 들어 있어요");
    await page.screenshot({ path: info.outputPath("included-after-forwarding.png"), scale: "css" });
    await expect(journey.getByTestId("journey-received")).toBeInViewport({ ratio: 0.99 });
    await expect(journey.getByTestId("journey-included")).toBeInViewport({ ratio: 0.99 });
    await nextScreen(page);
    await expect(page.getByTestId("balance-0")).toHaveText("69코인");
    await expect(page.getByTestId("balance-1")).toHaveText("30코인");
    await fit();
  });

test("진행 중인 장부에서 지갑 한 개만 만든 준비 기록을 다시 열 수 있다",
  { tag: "@personal-beta" }, async ({ page }) => {
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.goto("/advanced");
    await page.locator('[data-action="add-wallet"]').tap();
    await expect(button("Bob 지갑 생성")).toBeEnabled();
    await page.reload();
    await button("예제 실습 시작").tap();
    await expect(page.getByTestId("balance-0")).toHaveText("100코인");
    await button("저장된 실습").tap();
    const setup = page.locator(".archive-item").filter({ hasText: "지갑 준비 중" });
    await setup.getByRole("button", { name: "이어 하기" }).tap();
    await expect(page.getByTestId("balance-0")).toHaveCount(0);
    await expect(button("Bob 지갑 생성")).toBeEnabled();
    await button("Bob 지갑 생성").tap();
    await button("생성한 지갑으로 시작").tap();
    await expect(page.getByTestId("balance-0")).toHaveText("100코인");
    await expect(page.getByTestId("balance-1")).toHaveText("0코인");
    await button("저장된 실습").tap();
    await expect(page.locator(".archive-item")).toHaveCount(2);
    await expect(setup).toHaveCount(0);
  });

test("직접 시작 중 가이드를 닫았다 열고 거래보다 먼저 채굴·변조로 가도 필요한 단계부터 이어간다",
  { tag: "@personal-beta" }, async ({ page }) => {
    const guide = guidance(page);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const tab = (name: RegExp) => page.getByRole("navigation", { name: "실습 화면" }).getByRole("button", { name });
    const draft = button("1. 거래 작성");
    const sign = button("2. 전자서명");
    const submit = button("3. 검증·전파");
    await page.goto("/advanced");
    await expect(guide).toHaveAttribute("data-guide-step", "start");
    await expect(tab(/채굴/)).toBeHidden();
    await expect(page.locator('nav[aria-label="실습 화면"] button').filter({ hasText: "채굴" })).toBeDisabled();
    await button("직접 시작: Alice 지갑 생성").tap();
    const bob = button("Bob 지갑 생성");
    await marked(page, bob, "add-wallet", true);
    await expect(page.getByText("Alice 지갑 생성 완료", { exact: true })).toBeVisible();
    await expect(button("생성한 지갑으로 시작")).toHaveCount(0);
    await button("가이드 닫기").tap();
    await expect(page.locator("[data-guide-target], [data-guide-arrow]")).toHaveCount(0);
    await expect(bob).toBeEnabled();
    await button("가이드 열기").tap();
    await marked(page, bob, "add-wallet", true);
    await bob.tap();
    const start = button("생성한 지갑으로 시작");
    await marked(page, start, "start", true);
    await expect(page.getByText("Alice · Bob 지갑 생성 완료")).toBeVisible();
    await start.tap();
    await marked(page, draft, "draft", true);
    await expect(sign).toBeDisabled();
    await expect(submit).toBeDisabled();

    const writes: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && path.startsWith("/api/education/labs/"))
        writes.push(path.split("/").at(-1)!);
    });
    await tab(/채굴/).tap();
    await expect(button("세 후보 준비")).toBeDisabled();
    await expect(page.locator(".race-card .status-pill")).toHaveText(["○ 준비 전", "○ 준비 전", "○ 준비 전"]);
    await expect(page.locator('[data-action="race-start"]')).toHaveCount(0);
    await nextScreen(page);
    await marked(page, draft, "draft", true);
    await expect(page.getByTestId("utxo-totals")).toHaveCount(0);
    expect(writes).toEqual([]);
    await draft.tap();
    await marked(page, sign, "sign");
    await expect(submit).toBeDisabled();
    const summary = await page.getByTestId("utxo-totals").textContent();
    await tab(/변조 실험/).tap();
    await expect(page.getByTestId("tamper-change")).toHaveCount(0);
    await nextScreen(page);
    await marked(page, sign, "sign", true);
    await expect(page.getByTestId("utxo-totals")).toHaveText(summary!);
    await expect(submit).toBeDisabled();
    expect(writes).toEqual(["drafts"]);
    await sign.tap();
    await marked(page, submit, "submit");
    await expect(sign).toBeDisabled();
    expect(writes).toEqual(["drafts", "sign"]);
    await submit.tap();
    await marked(page, page.locator('button[data-action="review"]'), "review");
    await expect(page.getByTestId("journey-received")).toHaveText("거래 수신 1 / 3");
    expect(writes).toEqual(["drafts", "sign", "transactions"]);
  });
