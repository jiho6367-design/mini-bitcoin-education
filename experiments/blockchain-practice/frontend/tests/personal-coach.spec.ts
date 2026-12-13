import type { Locator } from "@playwright/test";
import { expect, test } from "./team-test";

// A check can be rendered and still be under a floating hint. Verify that
// the entire scroll pane, including its controls, stays outside the guide.
async function separated(guide: Locator) {
  await expect(guide.getByText("실습 가이드", { exact: true })).toBeVisible();
  await expect.poll(() => guide.evaluate(el => {
    const shell = document.querySelector<HTMLElement>(".integrated-app")!;
    const workspace = shell.querySelector<HTMLElement>(".workspace")!;
    const s = shell.getBoundingClientRect();
    const g = el.getBoundingClientRect();
    return {
      separate: innerWidth >= 1320 && innerHeight > 540 ? s.right <= g.left : s.bottom <= g.top + 1,
      fits: workspace.scrollWidth <= workspace.clientWidth + 1 && shell.scrollWidth <= shell.clientWidth + 1,
      onscreen: g.left >= 0 && g.right <= innerWidth + 1 && g.top >= 0 && g.bottom <= innerHeight + 1,
    };
  })).toEqual({ separate: true, fits: true, onscreen: true });
}

// A locator click can scroll past an obstruction. Inspect the pointer's actual
// destination first, then use viewport coordinates for both mouse and touch.
async function center(control: Locator) {
  return control.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const hit = document.elementFromPoint(x, y);
    return { x, y, clear: !!hit && element.contains(hit),
      blocker: hit && !element.contains(hit) ? hit.tagName + "." + hit.className : "" };
  });
}

for (const [width, height, touch] of [[1440, 900, false], [320, 568, true]] as const) {
  test.describe(`${width}×${height} ${touch ? "터치" : "마우스"}`, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch });

    test("학습 안내는 한 곳만 가리키며 사용자가 선택한 뒤에만 화면을 전환한다",
      { tag: "@personal-beta" }, async ({ page }, info) => {
        const guide = page.getByRole("region", { name: "학습 안내", exact: true });
        const arrow = page.locator("[data-guide-arrow]");
        const highlight = page.locator("[data-guide-target]");
        const locate = guide.locator("[data-guide-locate]");
        const activeTab = page.getByRole("navigation", { name: "실습 화면" }).locator('[aria-current="page"]');
        const checkScreen = async (name: string, open = true) => {
          if (open) await separated(guide);
          else await expect(guide).toHaveCount(0);
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
          await expect(activeTab).toContainText(name);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        };
        const press = async (control: Locator) => {
          await expect(control).toBeEnabled();
          await expect.poll(() => center(control), { message: `가려진 조작 위치: ${control}` })
            .toMatchObject({ clear: true });
          const { x, y } = await center(control);
          if (touch) await page.touchscreen.tap(x, y);
          else await page.mouse.click(x, y);
        };
        const target = async (screen: string, action: string) => {
          const control = action === "go" ? guide.locator("[data-guide-go]")
            : page.locator(`#main [data-action="${action}"]`);
          await expect(guide).toHaveCount(1);
          if (action !== "go") await expect(guide).toHaveAttribute("data-guide-step", action);
          await expect(control).toBeEnabled();
          await expect.poll(async () => await locate.isVisible() || (await center(control)).clear)
            .toBe(true);
          if (await locate.isVisible()) {
            await press(locate);
            await expect(control).toBeFocused();
          }
          await expect(highlight).toHaveCount(1);
          await expect(control).toHaveAttribute("data-guide-target");
          await expect(arrow).toHaveCount(1);
          await expect(arrow).toBeVisible();
          await expect.poll(() => center(control), { message: `${screen} · ${action} 중앙 가림` })
            .toMatchObject({ clear: true });
          await checkScreen(screen);
          return control;
        };
        const advance = async (screen: string, action = "go") => press(await target(screen, action));
        const counts = async (received: number, included: number) => {
          await expect(page.getByTestId("journey-received")).toHaveText(`거래 수신 ${received} / 3`);
          await expect(page.getByTestId("journey-included")).toHaveText(`블록 포함 ${included} / 3`);
        };
        const forward = async (included: number) => {
          const automatic = await target("노드·블록체인", "automatic");
          await expect(automatic).not.toBeChecked();
          await press(automatic);
          await expect(automatic).toBeChecked();
          await expect(page.getByRole("heading", { name: "전달 대기열 · 0", exact: true })).toBeVisible();
          await counts(3, included);
          // Observe the next guide action on this page before choosing it.
          await advance("노드·블록체인");
        };
        const balances = async () => {
          await expect(page.getByTestId("balance-0")).toHaveText("69코인");
          await expect(page.getByTestId("balance-1")).toHaveText("30코인");
        };

        await page.goto("/advanced");
        await separated(guide);
        await page.screenshot({ path: info.outputPath("coach-start.png"), scale: "css" });
        await page.getByLabel("실습 난이도", { exact: true }).selectOption("1");
        const start = page.getByRole("button", { name: /예제 실습 시작/ });
        await start.scrollIntoViewIfNeeded();
        await press(start);
        await advance("지갑·거래", "draft");
        await target("지갑·거래", "sign");
        await press(guide.getByRole("button", { name: "가이드 닫기", exact: true }));
        await expect(arrow).toHaveCount(0);
        await expect(highlight).toHaveCount(0);
        await checkScreen("지갑·거래", false);
        const reopen = page.getByRole("button", { name: "가이드 열기", exact: true });
        await expect.poll(() => reopen.evaluate(button => {
          const panel = button.parentElement!.getBoundingClientRect();
          const rect = button.getBoundingClientRect();
          return panel.width <= rect.width + 1 && panel.height <= rect.height + 1;
        })).toBe(true);
        await press(reopen);
        await advance("지갑·거래", "sign");
        await advance("지갑·거래", "submit");
        await counts(1, 0);
        await advance("지갑·거래", "review");
        await advance("검증·Mempool");
        await forward(0);

        await page.getByLabel("계산 속도").selectOption("fast");
        await advance("채굴", "mine");
        await expect(page.locator(".race-card")).toHaveCount(3);
        await separated(guide);
        await page.screenshot({ path: info.outputPath("coach-mining.png"), scale: "css" });
        await advance("채굴", "race-start");
        await counts(3, 1);
        await advance("채굴");
        await forward(3);
        await balances();
        await advance("지갑·거래");
        await advance("변조 실험", "tamper");
        await expect(page.getByTestId("tamper-change")).toContainText("30 → 999");
        await expect(page.getByText("TRANSACTIONS_HASH", { exact: true })).toBeVisible();
        await expect(guide).toHaveAttribute("data-guide-step", "tamper-result");
        await expect(highlight).toHaveCount(0);
        await expect(arrow).toHaveCount(0);
        await checkScreen("변조 실험");
        const retry = guide.getByRole("button", { name: "같은 장부로 다시 송금" });
        const fresh = guide.getByRole("button", { name: "새 실습 시작" });
        await expect(guide.getByText("변조 검사 완료", { exact: true })).toBeVisible();
        await expect.poll(() => center(retry)).toMatchObject({ clear: true });
        await expect.poll(() => center(fresh)).toMatchObject({ clear: true });
        await page.screenshot({ path: info.outputPath("coach-result.png"), scale: "css" });
        if (!touch) {
          for (const [w, h] of [[1920, 1080], [1320, 760], [1024, 768], [760, 640], [width, height]]) {
            await page.setViewportSize({ width: w, height: h });
            await separated(guide);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(w);
            await expect(page.locator(".diagnostics li").first()).toBeInViewport({ ratio: .99 });
            if (w === 1024) await page.screenshot({ path: info.outputPath("coach-split.png"), scale: "css" });
          }
        }
        for (const row of await page.locator(".diagnostics li").all()) {
          await row.scrollIntoViewIfNeeded();
          await expect.poll(() => center(row)).toMatchObject({ clear: true });
        }
        const review = page.getByRole("region", { name: "실습 복습" });
        const reviewButton = (name: string) => review.getByRole("button", { name, exact: true });
        const requests: string[] = [];
        page.on("request", req => { if (req.method() !== "GET") requests.push(req.method()); });
        await reviewButton("3문제로 복습하기").click();
        await reviewButton("세 번의 확인을 마쳤다").click();
        await expect(review).toContainText("다시 짚어 볼까요?");
        await reviewButton("다음 문제").click();
        await expect(review).toContainText("거스름돈은 69코인");
        await reviewButton("1코인").click();
        await expect(review).toContainText("100 − 30 − 69 = 1");
        if (touch) {
          await expect(fresh).not.toBeVisible();
          await expect.poll(() => guide.evaluate(el => el.getBoundingClientRect().height)).toBeLessThan(90);
        }
        await separated(guide);
        await expect.poll(() => center(reviewButton("다음 문제"))).toMatchObject({ clear: true });
        await page.screenshot({ path: info.outputPath("coach-review.png"), scale: "css" });
        await reviewButton("다음 문제").click();
        await reviewButton("거래 전자서명").click();
        await reviewButton("복습 마치기").click();
        await expect(review).toContainText("복습 완료 · 2문제 정답");
        await expect(fresh).toBeVisible();
        await expect(review).toContainText("다시 살펴볼 개념은 전파와 기록");
        await reviewButton("다시 풀기").click();
        await expect(reviewButton("세 노드의 대기열에 있다")).toBeEnabled();
        await reviewButton("복습 접기").click();
        await expect(fresh).toBeVisible();
        expect(requests).toEqual([]);
        await fresh.click();
        await expect(guide).toHaveCount(0);
        await page.getByRole("button", { name: "취소", exact: true }).click();
        await expect(page.getByTestId("tamper-change")).toContainText("30 → 999");
        await separated(guide);
        if (touch) {
          await fresh.tap();
          await page.getByRole("button", { name: "새 실습 선택 화면으로" }).tap();
          await expect(guide).toHaveAttribute("data-guide-step", "start");
          await expect(page.getByRole("button", { name: /예제 실습 시작/ })).toBeEnabled();
          await page.getByRole("button", { name: "저장된 실습" }).tap();
          await expect(page.locator(".archive-item")).toHaveCount(1);
          return;
        }
        await retry.click();
        await balances();
        await expect(guide).toHaveAttribute("data-guide-step", "draft");
        await expect(page.getByRole("combobox", { name: "관찰 거래" }).locator("option")).not.toHaveCount(0);
        await page.locator('[data-action="draft"]').click();
        await expect(guide).toHaveAttribute("data-guide-step", "sign");
        await page.getByRole("navigation", { name: "실습 화면" }).getByRole("button", { name: /변조 실험/ }).click();
        await page.locator('[data-action="tamper"]').click();
        await guide.getByRole("button", { name: "진행 중인 거래로 돌아가기" }).click();
        await expect(guide).toHaveAttribute("data-guide-step", "sign");
      });
  });
}

test.describe("여러 거래의 학습 안내", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

  test("재연결 후에도 두 번째 송금의 노드·안내와 변조할 블록을 유지한다",
    { tag: "@personal-beta" }, async ({ page, context }) => {
      const guide = page.getByRole("region", { name: "학습 안내", exact: true });
      const action = (name: string) => page.locator(`[data-action="${name}"]`);
      const selected = page.getByRole("combobox", { name: "관찰 거래" });
      const step = (name: string) => expect(guide).toHaveAttribute("data-guide-step", name);
      const go = async (name: string) => {
        await step(name);
        await guide.locator("[data-guide-go]").click();
      };
      const sign = async () => {
        await step("draft");
        await action("draft").click();
        await step("sign");
        await action("sign").click();
        await step("submit");
        await expect(selected).not.toHaveValue("");
        return selected.inputValue();
      };
      const reconnect = async (name: "submit" | "mine", id: string) => {
        await step(name);
        const banner = page.getByTestId("server-connection");
        await context.setOffline(true);
        try {
          await expect(banner).toContainText("인터넷 연결 확인");
          await expect(action(name)).toBeDisabled();
          await expect(selected).toHaveValue(id);
        } finally {
          await context.setOffline(false);
        }
        await expect(banner).toHaveCount(0);
        await expect(action("node")).toHaveValue("C");
        await expect(selected).toHaveValue(id);
        await step(name);
        await expect(action(name)).toBeEnabled();
      };
      const relay = async () => {
        await go("automatic");
        await action("automatic").check();
        await expect(page.getByRole("heading", { name: "전달 대기열 · 0", exact: true })).toBeVisible();
      };
      const settle = async (id: string, block: 1 | 2) => {
        await step("review");
        await action("review").click();
        // Automatic propagation remains on after block #1 until the next race.
        if (block === 1) await relay();
        await go("mine");
        if (block === 2) await reconnect("mine", id);
        await page.getByLabel("계산 속도").selectOption("fast");
        await action("mine").click();
        await step("race-start");
        await action("race-start").click();
        await relay();
        await go("balances");
        await step("tamper");
        await expect(selected).toHaveValue(id);
        await expect(page.getByTestId("journey-included")).toHaveText("블록 포함 3 / 3");
      };

      await page.goto("/advanced");
      await page.getByLabel("실습 난이도", { exact: true }).selectOption("1");
      await page.getByRole("button", { name: /예제 실습 시작/ }).click();
      await action("add-wallet").click();
      await expect(page.getByTestId("balance-2")).toHaveText("0코인");
      await action("node").selectOption("B");
      await action("draft").evaluate(el => el.scrollIntoView({block: "center", behavior: "instant"}));
      await expect(action("draft")).toHaveAttribute("data-guide-target", "draft");
      const first = await sign();
      await action("submit").click();
      await settle(first, 1);
      await expect(page.getByTestId("balance-0")).toHaveText("69코인");

      await action("node").selectOption("C");
      await expect(selected).toHaveValue(first);
      await action("receiver").selectOption({ index: 2 });
      await action("amount").fill("10");
      const second = await sign();
      expect(second).not.toBe(first);
      await reconnect("submit", second);
      await action("submit").click();
      await step("review");
      await selected.selectOption(first);
      await step("tamper");
      await selected.selectOption(second);
      await settle(second, 2);
      await go("tamper");
      await expect(page.getByLabel("변조할 블록")).toHaveValue("2");
      const amount = action("tamper-amount");
      await amount.fill("");
      await step("tamper-amount");
      await expect(action("tamper")).toBeDisabled();
      await expect(amount).toBeEditable();
      await expect(amount).toHaveAttribute("data-guide-target", "tamper-amount");
      await expect.poll(() => center(amount)).toMatchObject({ clear: true });
      await amount.fill("999");
      await step("tamper");
      await action("tamper").click();
      await step("tamper-result");
      await expect(page.getByTestId("tamper-change")).toContainText("10 → 999");
      await page.getByRole("navigation", { name: "실습 화면" }).getByRole("button", { name: /지갑·거래/ }).click();
      await expect(selected).toHaveValue(second);
      await expect(page.getByTestId("balance-0")).toHaveText("58코인");
      await expect(page.getByTestId("balance-1")).toHaveText("30코인");
      await expect(page.getByTestId("balance-2")).toHaveText("10코인");
    });
});
