import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./team-test";

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
test.use({ viewport: portrait, isMobile: true, hasTouch: true });

// Test the position BEFORE tap() can scroll. Soft assertions let one run expose
// regressions at multiple rotations, while still failing the test for any miss.
async function reachable(control: Locator, stage: string) {
  await expect(control).toBeEnabled();
  await expect.configure({ soft: true }).poll(() => control.evaluate(element => {
    const r = element.getBoundingClientRect();
    const view = window.visualViewport;
    const top = view?.offsetTop ?? 0;
    const left = view?.offsetLeft ?? 0;
    const inside = r.left >= left - 0.5 && r.top >= top - 0.5 &&
      r.right <= left + (view?.width ?? innerWidth) + 0.5 &&
      r.bottom <= top + (view?.height ?? innerHeight) + 0.5;
    const points = [0.2, 0.5, 0.8].map(y => document.elementFromPoint(r.x + r.width / 2, r.y + r.height * y));
    const covered = points.filter(hit => !element.contains(hit));
    const shell = document.querySelector(".integrated-app")?.getBoundingClientRect();
    const guide = document.querySelector('[data-guide-step]')?.getBoundingClientRect();
    return inside && covered.length === 0 ? "ready" : {
      size: [innerWidth, innerHeight], y: [Math.round(r.top), Math.round(r.bottom)],
      covered: covered.map(hit => hit?.tagName + "." + hit?.className), focused: document.activeElement === element,
      bottom: shell?.bottom, guideTop: guide?.top,
      coarse: matchMedia("(pointer: coarse)").matches,
    };
  }), { message: stage, timeout: 2_500 }).toBe("ready");
}

async function fit(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

// Simulate 125% text on the currently rendered controls, not browser zoom.
// Read all sizes first so nested controls do not inherit the multiplier twice.
async function largerControls(page: Page) {
  await page.evaluate(() => {
    const controls = Array.from(document.querySelectorAll<HTMLElement>("button, input, select, label"));
    const sizes = controls.map(el => parseFloat(getComputedStyle(el).fontSize));
    controls.forEach((el, i) => { el.style.fontSize = `${sizes[i] * 1.25}px`; });
  });
}

test("입력 중 화면 축소·회전과 CSS 글자 확대 후 거래를 제출하고 오프라인 HTML에서 확인한다",
  { tag: "@personal-beta" }, async ({ page, browser }, info) => {
    const amount = page.getByLabel("송금액");
    const fee = page.getByLabel("수수료", { exact: true });
    const action = (id: string) => page.locator(`button[data-action="${id}"]`);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const guide = page.getByRole("region", { name: "학습 안내" });
    const guidedAction = async (id: string, label: string) => {
      await expect(guide).toHaveAttribute("data-guide-step", id);
      await reachable(action(id), label);
      await expect(action(id), label).toHaveAttribute("data-guide-target", id);
      await expect(page.locator("[data-guide-target]")).toHaveCount(1);
      await expect(page.locator("[data-guide-arrow]")).toBeVisible();
    };
    const checkInputs = async () => {
      await expect(amount).toHaveValue("47");
      await expect(fee).toHaveValue("2");
      await fit(page);
    };
    const checkDraft = async () => {
      await checkInputs();
      const summary = page.locator(".transaction-summary").filter({ hasText: "사용하는 입력" });
      await expect(summary.locator("strong")).toHaveText(["1개", "47 코인", "51 코인"]);
    };

    await page.goto("/advanced");
    await page.getByRole("button", { name: /예제 실습 시작/ }).tap();
    await expect(guide).toHaveAttribute("data-guide-step", "draft");
    const pending = page.getByTestId("payment-preview");
    await expect(pending).toContainText("송금 30 + 거스름돈 69 + 수수료 1");
    await fee.fill("");
    await expect(guide).toHaveAttribute("data-guide-step", "fee");
    await expect(pending).toContainText("0을 입력하세요");
    await action("draft").tap();
    await expect(page.getByRole("alert")).toContainText("수수료를 입력하세요");
    await expect(action("sign")).toBeDisabled();
    await fee.fill("0");
    await expect(pending).toContainText("송금 30 + 거스름돈 70 + 수수료 0");
    // A correction should point at the field without submitting anything or stealing focus.
    await fee.tap();
    await fee.fill("100");
    await expect(guide).toHaveAttribute("data-guide-step", "fee");
    await expect(fee).toBeFocused();
    await expect(fee).toHaveAttribute("data-guide-target");
    await fee.fill("2");
    await amount.tap();
    await amount.fill("99");
    await expect(guide).toHaveAttribute("data-guide-step", "amount");
    await expect(guide).toContainText("98코인");
    await expect(amount).toBeFocused();
    await expect(amount).toHaveAttribute("data-guide-target");
    await expect(page.getByTestId("utxo-totals")).toHaveCount(0);
    await amount.fill("47");
    await expect(pending).toContainText("송금 47 + 거스름돈 51 + 수수료 2");
    await expect(amount).toBeFocused();
    await expect(guide).toHaveAttribute("data-guide-step", "draft");
    await checkInputs();
    // Viewport reduction approximates a keyboard. No OS keyboard is driven here.
    for (const viewport of [{ width: 390, height: 460 }, landscape]) {
      await page.setViewportSize(viewport);
      await expect(amount).toBeFocused();
      await expect(guide).toHaveAttribute("data-guide-step", "draft");
      await checkInputs();
      await reachable(amount, `입력 포커스 유지 · ${viewport.width}×${viewport.height}`);
      await page.screenshot({ path: info.outputPath(`amount-${viewport.width}.png`), scale: "css" });
    }
    const size = () => amount.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const original = await size();
    await largerControls(page);
    expect(await size()).toBeCloseTo(original * 1.25, 1);
    await expect(amount).toBeFocused();
    await checkInputs();
    await reachable(amount, "글자 125% · 송금액");

    // The draft button is below the inputs. Scroll deliberately for this first action.
    await action("draft").scrollIntoViewIfNeeded();
    await guidedAction("draft", "가로 · 거래 작성");
    await action("draft").tap();
    await checkDraft();
    await guidedAction("sign", "가로 · 작성 직후 서명");
    await page.setViewportSize(portrait);
    await checkDraft();
    await guidedAction("sign", "세로 복귀 · 전자서명");
    const signature = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/wallets/sign"));
    await action("sign").tap();
    const { signed } = await (await signature).json();
    expect(signed.id).toMatch(/^[\da-f]{64}$/);
    await guidedAction("submit", "세로 · 서명 직후 검증");
    await page.setViewportSize(landscape);
    await checkDraft();
    await expect(action("sign")).toBeDisabled();
    await guidedAction("submit", "가로 회전 · 검증·전파");
    await page.screenshot({ path: info.outputPath("signed-landscape.png"), scale: "css" });
    // A deliberate side trip after the rotation must not snap back to the focused submit button.
    // Use a fixed tap point so Playwright cannot move the wallet control back into view.
    const rewards = button("채굴자 보상 지갑 펼치기");
    await rewards.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const locate = guide.locator("[data-guide-locate]");
    await expect(locate).toBeVisible();
    await reachable(rewards, "가로 · 직접 스크롤한 지갑 버튼");
    const point = await rewards.evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.touchscreen.tap(point.x, point.y);
    await expect(button("채굴자 보상 지갑 접기")).toBeVisible();
    await expect(guide).toHaveAttribute("data-guide-step", "submit");
    await expect(locate).toBeVisible();
    await locate.tap();
    await expect(action("submit")).toBeFocused();
    await guidedAction("submit", "가로 · 보상 지갑 확인 후 검증·전파 복귀");
    await checkDraft();
    await action("submit").tap();
    await expect(page.getByTestId("journey-received")).toHaveText("거래 수신 1 / 3");
    await expect(page.getByTestId("journey-included")).toHaveText("블록 포함 0 / 3");
    await guidedAction("review", "가로 · 승인 직후 Mempool 이동");
    await page.setViewportSize(portrait);
    await checkDraft();
    await expect(action("submit")).toBeDisabled();
    await guidedAction("review", "세로 복귀 · Mempool 이동");
    await action("review").tap();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("검증·Mempool");
    await reachable(guide.locator("[data-guide-go]"), "세로 · 다음 안내 버튼");

    const retirements: string[] = [];
    page.on("request", request => {
      if (request.method() === "DELETE") retirements.push(request.url());
    });
    await button("저장 후 나가기 ↺").tap();
    await button("나가기 확인").tap();
    await button("저장된 실습").tap();
    const save = page.locator(".archive-item").getByRole("button", { name: "HTML로 저장", exact: true });
    await save.scrollIntoViewIfNeeded();
    await reachable(save, "세로 · HTML 저장");
    const event = page.waitForEvent("download");
    await save.tap();
    const downloaded = await event;
    expect(downloaded.suggestedFilename()).toMatch(/\.html$/);
    const path = info.outputPath("rotation.html");
    await downloaded.saveAs(path);
    expect(retirements).toHaveLength(1);
    const html = await readFile(path, "utf8");
    expect(html).toContain(signed.id);
    expect(html).not.toMatch(/<(script|form)\b|private_?key|team_education_owner/i);

    const offline = await browser.newContext({ offline: true, javaScriptEnabled: false,
      viewport: portrait, isMobile: true, hasTouch: true });
    try {
      const report = await offline.newPage();
      await report.setContent(html);
      const transfer = report.locator("article").filter({ hasText: signed.id.slice(0, 12) });
      await expect(transfer).toContainText(/입력 100 → (Bob 47 \+ Alice 51|Alice 51 \+ Bob 47) \+ 수수료 2/);
      await expect(transfer).toContainText("A: 멤풀 대기");
      await expect(report.getByText(/열람 전용 HTML/)).toBeVisible();
      await fit(report);
      await report.setViewportSize(landscape);
      await fit(report);
    } finally {
      await offline.close();
    }
  });
