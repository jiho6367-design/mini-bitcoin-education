import { expect, test, type Page } from "@playwright/test";

const nav = (page: Page, section: string) => page.locator('#primary-nav [data-page="' + section + '"]');
const guide = (page: Page) => page.getByRole("complementary", { name: "실습 가이드" });
const toggle = (page: Page) => page.getByRole("button", { name: "실습 가이드", exact: true });

test("basic guide keeps the mining console and controls visible on full and split desktop", async ({ page }, info) => {
  // Hold the calculation request so finding a valid hash cannot race the layout check.
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/nodes/A/mine/step", async (route) => {
    await waiting;
    await route.continue();
  }, { times: 1 });
  await page.goto("/#mining");
  await expect(page.getByTestId("refresh")).toBeEnabled();
  await page.getByTestId("difficulty").fill("2");
  await page.getByTestId("difficulty-apply").click();
  await expect(page.locator("#mining-mode-hint")).toContainText("난이도 2");
  await toggle(page).click();
  await page.getByTestId("mining-fast").click();
  try {
    await expect(guide(page)).toContainText("해시를 계산 중");
    await expect(page.locator("#mining-status")).toContainText("계산 중");
    for (const [width, height] of [[1440, 900], [960, 768], [760, 660], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await guide(page).getByRole("button", { name: "확인 위치 보기" }).click();
      const clear = () => guide(page).evaluate((card) => {
        const r = card.getBoundingClientRect();
        const work = document.querySelector(".app-shell")!.getBoundingClientRect();
        const console = document.querySelector(".mining-console")!.getBoundingClientRect();
        const status = document.querySelector("#mining-status")!.getBoundingClientRect();
        const hash = document.querySelector("#mining-hash")!.getBoundingClientRect();
        const free = (box: DOMRect) => box.right <= r.left || box.left >= r.right ||
          box.bottom <= r.top || box.top >= r.bottom;
        return {
          guideFits: r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
          consoleClear: free(console),
          statusAndHashVisible: status.top >= 0 && hash.bottom <= Math.min(innerHeight, work.bottom),
          controlsClear: free(document.querySelector(".mining-actions")!.getBoundingClientRect()),
          noOverflow: document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector(".app-shell")!.scrollWidth <= document.querySelector(".app-shell")!.clientWidth,
        };
      });
      await expect.poll(clear, { message: "계산 중 가이드, 너비 " + width, timeout: 2500 }).toEqual({
        guideFits: true, consoleClear: true, statusAndHashVisible: true, controlsClear: true, noOverflow: true,
      });
      await page.screenshot({ path: info.outputPath("mining-" + width + ".png") });
      await guide(page).getByText("다른 도움 보기", { exact: true }).click();
      await expect.poll(async () => (await clear()).consoleClear).toBe(true);
      await guide(page).getByText("다른 도움 보기", { exact: true }).click();
    }
  } finally { release(); }
  await expect(page.locator("#mining-status")).toContainText("성공");
  await expect(page.getByTestId("mining-hash")).toHaveText(/^00[a-f0-9]{62}$/i);
  await expect(page.locator("#mining-chain-jump")).toHaveClass(/guide-anchor/);
  await nav(page, "chain").click();
  await expect(page.locator("#page-title")).toBeInViewport();
  await guide(page).getByRole("button", { name: "닫기" }).click();
  await expect(guide(page)).toBeHidden();
});

test("basic guide has a dedicated lane across pages, including the three-node comparison", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("refresh")).toBeEnabled();
  await toggle(page).click();
  for (const width of [1320, 960, 760]) {
    await page.setViewportSize({ width, height: 768 });
    for (const section of ["home", "wallet", "transaction", "mempool", "mining", "chain", "network", "events"]) {
      await nav(page, section).click();
      if (section === "mining") await page.locator("#mining-view-compare").click();
      await expect(nav(page, section)).toHaveAttribute("aria-current", "page");
      await expect(guide(page).getByText("실습 가이드", { exact: true })).toBeVisible();
      await expect.poll(() => guide(page).evaluate((card) => {
        const shell = document.querySelector(".app-shell")!;
        const box = shell.getBoundingClientRect(), g = card.getBoundingClientRect();
        return { lane: innerWidth >= 1320 ? g.left >= box.right : g.top >= box.bottom,
          overflow: shell.scrollWidth - shell.clientWidth, top: shell.scrollTop };
      }), { message: section + " " + width, timeout: 2000 }).toEqual({ lane: true, overflow: 0, top: 0 });
    }
  }
});

async function mine(page: Page) {
  await nav(page, "mining").click();
  await page.getByTestId("mining-fast").click();
  await expect(page.locator("#mining-status")).toContainText("성공");
}

async function send(page: Page, amount: string) {
  await page.getByTestId("tx-amount").fill(amount);
  await page.getByTestId("tx-prepare").click();
  await page.getByTestId("tx-sign").click();
  await page.getByTestId("tx-submit").click();
}

test("manual guide follows direct-entry tabs and explains tampering and recovery", async ({ page }) => {
  await page.goto("/#chain");
  await expect(page.getByTestId("refresh")).toBeEnabled();
  await expect(guide(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("region", { name: "학습 안내" })).toBeVisible();

  await toggle(page).click();
  await expect(guide(page)).toContainText("변조할 블록이 없어요");
  await expect(nav(page, "mining")).toHaveClass(/guide-anchor/);
  await expect(page.locator(".guide-pointer")).toBeVisible();
  await mine(page);
  await expect(page.locator("#mining-chain-jump")).toHaveClass(/guide-anchor/);

  await nav(page, "chain").click();
  await page.getByTestId("node-select").selectOption("B");
  await page.getByTestId("tamper-value").fill("11");
  await page.getByTestId("tamper-start").click();
  await page.locator("#confirm-accept").click();
  const reason = page.locator("#verified-block-1 [data-failure-reasons]");
  await expect(reason).toContainText("실패 이유");
  await expect(reason).toContainText("채굴 보상은 10이어야 합니다");
  await expect(reason).toHaveClass(/guide-anchor/);
  await expect(page.locator(".guide-pointer")).toBeHidden();

  await guide(page).getByText("다른 도움 보기", { exact: true }).click();
  await guide(page).getByRole("button", { name: "체인 복구하기" }).click();
  await expect(page.getByTestId("chain-sync")).toHaveClass(/guide-anchor/);
  await page.getByTestId("chain-sync").click();
  await expect(nav(page, "network")).toHaveClass(/guide-anchor/);
  await nav(page, "network").click();
  await expect(guide(page)).toContainText("Node B의 체인이 다시 유효해졌어요");
  await expect(guide(page)).toContainText("끝 블록 해시가 같아요");
  await expect(guide(page)).not.toContainText("설문");
  await expect(guide(page).locator("[data-guide-return]")).toHaveCount(0);

  const toggleB = page.locator('[data-online="B"]');
  await toggleB.click();
  await expect(guide(page)).toContainText("Node B가 오프라인이에요");
  await guide(page).getByText("다른 도움 보기", { exact: true }).click();
  await guide(page).getByRole("button", { name: "Node B 동기화", exact: true }).click();
  await expect(toggleB).toHaveClass(/guide-anchor/);
  await toggleB.click();
  await expect(guide(page)).toContainText("Node B가 다시 연결됐어요");
  await guide(page).getByText("다른 도움 보기", { exact: true }).click();
  await guide(page).getByRole("button", { name: "Node B 동기화", exact: true }).click();
  await page.getByTestId("node-sync-B").click();
  await expect(guide(page)).toContainText("이미 같아서 장부가 그대로예요");

  await guide(page).getByRole("button", { name: "닫기" }).click();
  await expect(page.locator(".guide-anchor")).toHaveCount(0);
  await nav(page, "events").click();
  await toggle(page).click();
  await expect(page.locator("#events-filter")).toHaveClass(/guide-anchor/);
});

test("a rejected second transfer takes priority and a selected pending transfer stays identifiable", async ({ page }) => {
  await page.goto("/#wallet");
  for (const name of ["Alice", "Bob", "Carol", "Dana"]) {
    await page.getByTestId("wallet-name").fill(name);
    await page.getByTestId("wallet-create").click();
    await expect(page.locator("#wallet-list").getByText(name, { exact: true })).toBeVisible();
  }
  await mine(page);
  await nav(page, "transaction").click();
  await page.getByTestId("tx-from").selectOption({ label: "Alice" });
  await page.getByTestId("tx-to").selectOption({ label: "Bob" });
  await send(page, "10");
  await expect(page.locator("#tx-stage")).toHaveText("제출 완료");
  await page.getByTestId("tx-to").selectOption({ label: "Carol" });
  await send(page, "45");
  await expect(page.locator("#global-message")).toContainText("잔액 부족");
  await toggle(page).click();
  await expect(guide(page)).toContainText("Alice → Carol · 45코인 송금이 등록되지 않았어요");
  await expect(guide(page)).toContainText("앞서 등록된 송금 1건은 대기 중이에요");
  await expect(page.getByTestId("tx-amount")).toHaveClass(/guide-anchor/);

  await send(page, "20");
  await expect(page.locator("#tx-stage")).toHaveText("제출 완료");
  await nav(page, "mempool").click();
  await expect(guide(page)).toContainText("송금 2건");
  await guide(page).getByText("다른 도움 보기", { exact: true }).click();
  await guide(page).getByRole("button", { name: "Alice → Bob · 10코인" }).click();
  await expect(page.locator("#mempool-list .guide-anchor")).toContainText("Alice → Bob");
  await expect(page.locator(".guide-pointer")).toBeHidden();
});

test("a guided tour can pause for local help and resume from the actual exercise state", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("refresh")).toBeEnabled();
  await toggle(page).click();
  await guide(page).getByRole("button", { name: "정석 따라가기" }).click();
  await expect(nav(page, "wallet")).toHaveClass(/guide-anchor/);
  await nav(page, "network").click();
  await expect(guide(page)).toContainText("마지막 블록의 해시");
  await expect(guide(page).getByRole("button", { name: "정석 따라가기 이어서" })).toBeVisible();
  await nav(page, "transaction").click();
  await expect(guide(page)).toContainText("보낼 수 있는 코인이 없어요");
  await expect(nav(page, "wallet")).toHaveClass(/guide-anchor/);
  await guide(page).getByRole("button", { name: "정석 따라가기 이어서" }).click();
  await expect(nav(page, "wallet")).toHaveClass(/guide-anchor/);
  await nav(page, "wallet").click();
  await expect(page.getByTestId("wallet-name")).toHaveClass(/guide-anchor/);
  for (const name of ["Alice", "Bob"]) {
    await page.getByTestId("wallet-name").fill(name);
    await page.getByTestId("wallet-create").click();
    await expect(page.locator("#wallet-list").getByText(name, { exact: true })).toBeVisible();
  }
  await expect(nav(page, "mining")).toHaveClass(/guide-anchor/);
  await mine(page);
  await expect(nav(page, "transaction")).toHaveClass(/guide-anchor/);
  await nav(page, "transaction").click();
  await send(page, "10");
  await expect(nav(page, "mining")).toHaveClass(/guide-anchor/);
  await nav(page, "mining").click();
  await expect(page.getByTestId("mining-fast")).toHaveClass(/guide-anchor/);
  await expect(page.locator("#guide-action")).toHaveText("대기 거래를 블록에 기록하려면 ‘연속 실행’을 누르세요");
  await expect(guide(page)).toContainText("연속 실행");
  await page.locator("#mining-chain-jump").click();
  await expect(page.locator("#verified-block-1")).toHaveClass(/guide-anchor/);
  await guide(page).getByRole("button", { name: "확인했어요" }).click();
  await expect(nav(page, "mining")).toHaveClass(/guide-anchor/);
  await nav(page, "mining").click();
  await expect(page.getByTestId("mining-fast")).toHaveClass(/guide-anchor/);
  await page.getByTestId("mining-fast").click();
  await expect(page.locator("#mining-status")).toContainText("성공");
  await page.locator("#mining-chain-jump").click();
  await expect(page.locator("#verified-block-2")).toHaveClass(/guide-anchor/);
  await guide(page).getByRole("button", { name: "확인했어요" }).click();
  await page.getByTestId("tamper-value").fill("11");
  await expect(page.getByTestId("tamper-start")).toHaveClass(/guide-anchor/);
  await page.getByTestId("tamper-start").click();
  await page.locator("#confirm-accept").click();
  await guide(page).getByRole("button", { name: "확인했어요" }).click();
  await expect(page.getByTestId("chain-sync")).toHaveClass(/guide-anchor/);
  await page.getByTestId("chain-sync").click();
  await expect(nav(page, "network")).toHaveClass(/guide-anchor/);
  await nav(page, "network").click();
  await guide(page).getByRole("button", { name: "정석 따라가기 마치기" }).click();
  await expect(guide(page)).toContainText("정석 따라가기 완료");
  await expect(page.locator(".guide-anchor")).toHaveCount(0);
  const practice = await page.locator("#practice-label").innerText();
  await guide(page).getByRole("button", { name: "새 실습 시작하기" }).click();
  await expect(page.getByTestId("practice-new")).toHaveClass(/guide-anchor/);
  await expect(page.locator("#practice-label")).toHaveText(practice);
  await page.getByTestId("practice-new").click();
  await page.locator("#confirm-cancel").click();
  await expect(page.locator("#practice-label")).toHaveText(practice);
  await expect(page).toHaveURL(/#network$/);
  await expect(guide(page)).toBeVisible();
  await guide(page).getByRole("button", { name: "현재 실습 계속 보기" }).click();
  await expect(guide(page)).not.toContainText("정석 따라가기 완료");
  await expect(guide(page).getByRole("button", { name: "정석 따라가기" })).toBeVisible();

  await guide(page).getByRole("button", { name: "정석 따라가기" }).click();
  await guide(page).getByRole("button", { name: "정석 따라가기 마치기" }).click();
  await guide(page).getByRole("button", { name: "새 실습 시작하기" }).click();
  await page.getByTestId("practice-new").click();
  await page.locator("#confirm-accept").click();
  await expect(page.locator("#practice-label")).not.toHaveText(practice);
  await expect(page).toHaveURL(/#home$/);
  await expect(nav(page, "home")).toHaveAttribute("aria-current", "page");
  await expect(guide(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".guide-anchor")).toHaveCount(0);
  await toggle(page).click();
  await expect(guide(page).getByRole("button", { name: "정석 따라가기" })).toBeVisible();
});

test("starting the tour during the first load guides the user once data arrives", async ({ page }) => {
  let releaseState!: () => void;
  const readyToLoad = new Promise<void>((resolve) => { releaseState = resolve; });
  await page.route("**/api/state", async (route) => {
    await readyToLoad;
    await route.continue();
  });
  await page.goto("/");
  try {
    await toggle(page).click();
    await expect(guide(page)).toContainText("불러오는 중");
    await guide(page).getByRole("button", { name: "정석 따라가기", exact: true }).click();
  } finally {
    releaseState();
  }
  await expect(nav(page, "wallet")).toHaveClass(/guide-anchor/);
  await expect(guide(page).getByRole("button", { name: "상황별 도움" })).toBeVisible();
});

test("a paused block takes priority over tampering during the tour", async ({ page }) => {
  await page.goto("/#wallet");
  for (const name of ["Alice", "Bob"]) {
    await page.getByTestId("wallet-name").fill(name);
    await page.getByTestId("wallet-create").click();
    await expect(page.locator("#wallet-list").getByText(name, { exact: true })).toBeVisible();
  }
  await mine(page);
  await nav(page, "transaction").click();
  await send(page, "20");
  await mine(page);
  await page.getByTestId("difficulty").fill("5");
  await page.getByTestId("difficulty-apply").click();
  await page.getByTestId("mining-step").click();
  await expect(page.locator("#mining-resume")).toBeEnabled();

  await nav(page, "chain").click();
  await toggle(page).click();
  await guide(page).getByRole("button", { name: "정석 따라가기", exact: true }).click();
  await expect(nav(page, "mining")).toHaveClass(/guide-anchor/);
  await nav(page, "mining").click();
  await expect(page.locator("#mining-resume")).toHaveClass(/guide-anchor/);
  await expect(guide(page)).toContainText("계속 계산");
});
