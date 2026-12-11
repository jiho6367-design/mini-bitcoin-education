import { test, expect, type Page } from "@playwright/test";

type Wallet = {
  name: string;
  address: string;
  balance: number;
  private_key?: string;
};
type LabState = {
  practice: { id: string; revision: number };
  nodes: {
    id: string;
    height: number;
    valid: boolean;
    mining: boolean;
    online: boolean;
  }[];
};

async function openPractice(page: Page) {
  await page.goto("/basic");
  await expect
    .poll(async () =>
      (await page.context().cookies()).some(
        (cookie) => cookie.name === "mini_bitcoin_practice",
      ),
    )
    .toBeTruthy();
}

async function state(page: Page): Promise<LabState> {
  const response = await page.request.get("/api/state");
  expect(response.ok()).toBeTruthy();
  return response.json();
}

async function wallets(page: Page): Promise<Wallet[]> {
  const response = await page.request.get("/api/wallets?node=A");
  expect(response.ok()).toBeTruthy();
  return response.json();
}

async function navigate(page: Page, section: string) {
  await page.locator(`nav [data-page="${section}"]`).click();
}

async function createWallet(page: Page, name: string) {
  await page.getByTestId("wallet-name").fill(name);
  await page.getByTestId("wallet-create").click();
  await expect
    .poll(async () => (await wallets(page)).some((w) => w.name === name))
    .toBeTruthy();
  await expect(page.getByTestId("wallet-name")).toHaveValue("");
}

async function mine(page: Page, height: number) {
  await navigate(page, "mining");
  await expect(page.getByTestId("mining-fast")).toBeEnabled();
  await page.getByTestId("mining-fast").click();
  await expect
    .poll(
      async () => (await state(page)).nodes.find((n) => n.id === "A")?.height,
    )
    .toBe(height);
  await expect(page.getByTestId("mining-fast")).toBeEnabled();
}

test("home opens the narrated demo, plays and replays it, and fits a narrow viewport", async ({
  page,
}, testInfo) => {
  await openPractice(page);
  const demo = page.locator("#demo-video-panel");
  const video = page.locator("#demo-video");
  await expect(demo).toHaveJSProperty("open", false);
  await expect(video).toBeHidden();
  await demo.locator("summary").click();
  await expect(video).toBeVisible();
  await expect(demo.getByRole("link", { name: /공동 실습부터 보기/ })).toHaveAttribute(
    "href", "/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4#t=155",
  );
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBe(1440);
  expect(await video.evaluate((v: HTMLVideoElement) => v.videoHeight)).toBe(
    968,
  );
  expect(await video.evaluate((v: HTMLVideoElement) => v.duration)).toBeCloseTo(
    245.593,
    1,
  );
  expect(await video.evaluate((v: HTMLVideoElement) => new URL(v.currentSrc).pathname)).toBe(
    "/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4",
  );
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.5);
  await video.evaluate((v: HTMLVideoElement) => v.pause());
  const ranged = await page.request.get("/static/media/blockchain-practice-demo-sunhi-joint-20261211.mp4", {
    headers: { Range: "bytes=0-1023" },
  });
  expect(ranged.status()).toBe(206);
  expect(ranged.headers()["content-range"]).toMatch(/^bytes 0-1023\/\d+$/);
  expect((await ranged.body()).length).toBe(1024);
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = v.duration - 0.3; });
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.ended)).toBe(true);
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeLessThan(3);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.3);
  await video.evaluate((v: HTMLVideoElement) => v.pause());
  await page.screenshot({
    path: testInfo.outputPath("home-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await video.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(391);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("home-mobile.png"),
    fullPage: true,
  });
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await demo.locator("summary").click();
  await expect(video).toHaveJSProperty("paused", true);
  await demo.locator("summary").click();
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await navigate(page, "wallet");
  await expect(video).toHaveJSProperty("paused", true);
});

test("wallet → invalidate changed draft → sign → mine updates all nodes", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openPractice(page);
  await navigate(page, "wallet");
  await createWallet(page, "Alice");
  await createWallet(page, "Bob");
  await navigate(page, "mining");
  await page.getByTestId("difficulty").fill("2");
  await page.getByTestId("difficulty-apply").click();
  await mine(page, 1);
  const funded = await wallets(page);
  const alice = funded.find((w) => w.name === "Alice")!;
  const bob = funded.find((w) => w.name === "Bob")!;
  expect([alice.balance, bob.balance]).toEqual([50, 50]);
  expect(funded.every((w) => w.private_key === undefined)).toBeTruthy();
  await navigate(page, "transaction");
  await page.getByTestId("tx-from").selectOption(alice.address);
  await page.getByTestId("tx-to").selectOption(bob.address);
  await page.getByTestId("tx-amount").fill("20");
  await page.getByTestId("tx-prepare").click();
  await expect(page.getByTestId("tx-sign")).toBeEnabled();
  await page.getByTestId("tx-amount").fill("21");
  await expect(page.getByTestId("tx-sign")).toBeDisabled();
  await expect(page.getByTestId("tx-submit")).toBeDisabled();
  await page.getByTestId("tx-amount").fill("20");
  await page.getByTestId("tx-prepare").click();
  await page.getByTestId("tx-sign").click();
  await expect(page.getByTestId("tx-submit")).toBeEnabled();
  await page.getByTestId("tx-submit").click();
  await expect(page.getByTestId("tx-submit")).toBeDisabled();
  await expect(page.getByTestId("tx-sign")).toBeDisabled();
  await navigate(page, "mining");
  await page.getByText("블록 생성 실습 순서", { exact: true }).click();
  await expect(page.getByText("후보 만들기.", { exact: true })).toBeVisible();
  await page.locator("summary").filter({ hasText: "후보 블록의 구성" }).click();
  await expect(page.locator("#mining-candidate-index")).toHaveText("블록 #1 · Node A");
  await page.getByTestId("mining-step").click();
  await expect(page.locator("#mining-candidate-index")).toHaveText("블록 #2 · Node A");
  await expect(page.locator("#mining-attempts")).toHaveText("1");
  await expect(page.getByTestId("mining-nonce")).toHaveText("0");
  await expect(page.locator("#mining-candidate-transactions")).toHaveText(
    "채굴 보상 1개 + 대기 거래에서 선택한 1개",
  );
  const previousHash = await page.locator("#mining-candidate-previous").innerText();
  const merkleRoot = await page.locator("#mining-candidate-merkle").innerText();
  const firstHash = await page.getByTestId("mining-hash").innerText();
  if (!firstHash.startsWith("00")) {
    await page.getByTestId("mining-step").click();
    await expect(page.locator("#mining-attempts")).toHaveText("2");
    await expect(page.getByTestId("mining-nonce")).toHaveText("1");
    const secondHash = await page.getByTestId("mining-hash").innerText();
    expect(secondHash).not.toBe(firstHash);
    if (!secondHash.startsWith("00")) await mine(page, 2);
  }
  const verifyMinedBlock = page.getByRole("button", { name: "블록 검증 결과 보기 →" });
  await expect(verifyMinedBlock).toBeVisible();
  await expect(page.locator("#mining-candidate-previous")).toHaveText(previousHash);
  await expect(page.locator("#mining-candidate-merkle")).toHaveText(merkleRoot);
  const finished = await wallets(page);
  expect(finished.find((w) => w.name === "Alice")?.balance).toBe(30);
  expect(finished.find((w) => w.name === "Bob")?.balance).toBe(70);
  expect(
    (await state(page)).nodes.every((n) => n.height === 2 && n.valid),
  ).toBeTruthy();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("mining-completed.png"),
    fullPage: true,
  });
  const minedHash = await page.getByTestId("mining-hash").innerText();
  expect(previousHash).toMatch(/^[a-f0-9]{64}$/);
  expect(merkleRoot).toMatch(/^[a-f0-9]{64}$/);
  expect(minedHash).toMatch(/^00[a-f0-9]{62}$/);
  await expect(page.locator("#mining-peer-result")).toContainText("Node B ✓ 수신 승인");
  await expect(page.locator("#mining-peer-result")).toContainText("Node C ✓ 수신 승인");
  await verifyMinedBlock.click();
  const verifiedBlock = page.locator("#verified-block-2");
  await expect(verifiedBlock).toBeFocused();
  await expect(verifiedBlock.locator("dd")).toHaveText([
    minedHash, previousHash, previousHash, merkleRoot, /\d+ · 2/,
  ]);
  await expect(verifiedBlock.locator(".check-badges span")).toHaveText([
    "✓ 해시", "✓ Merkle", "✓ PoW", "✓ 연결", "✓ 거래",
  ]);
  await page.locator("#chain-validation-guide summary").click();
  await expect(page.getByText("다섯 검사 읽기.", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("mobile-chain-validation.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await navigate(page, "transaction");
  await expect(page.locator("#tx-stage")).toHaveText("블록 반영 완료");
  await expect(page.locator("#tx-result")).toContainText("블록 #2");
  await expect(page.locator("#tx-result")).toContainText("Node A 반영 완료");
  await expect(page.getByTestId("tx-sign")).toBeDisabled();
  await expect(page.getByTestId("tx-submit")).toBeDisabled();
  await navigate(page, "wallet");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("wallet-balances.png"),
    fullPage: true,
  });

  await page.getByTestId("node-select").selectOption("B");
  await navigate(page, "chain");
  await page.getByTestId("tamper-block").selectOption("2");
  await page.getByTestId("tamper-tx").selectOption("1");
  await page.getByTestId("tamper-value").fill("1000");
  await page.getByTestId("tamper-mode").selectOption("simple");
  await page.getByRole("button", { name: "대상 확인 후 변조" }).click();
  await expect(page.locator("#confirm-dialog")).toBeVisible();
  await page.locator("#confirm-accept").click();
  await expect
    .poll(
      async () => (await state(page)).nodes.find((n) => n.id === "B")?.valid,
    )
    .toBe(false);
  expect(
    (await state(page)).nodes.filter((n) => n.id !== "B").every((n) => n.valid),
  ).toBeTruthy();
  await expect(page.locator("#chain-status")).toContainText("Node B · × 검증 실패");
  await expect(verifiedBlock.locator(".check-badges .failed")).toHaveText(["× Merkle", "× 거래"]);
  await expect(page.locator("#integrity-warning")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath("tamper-detected.png"),
    fullPage: true,
  });
  await page.getByTestId("chain-sync").click();
  await expect
    .poll(async () => (await state(page)).nodes.every((n) => n.valid))
    .toBe(true);
  await expect(page.locator("#integrity-warning")).toBeHidden();
  await expect(page.locator("#chain-status")).toHaveText("Node B · ✓ 체인 유효");
  await expect(verifiedBlock.locator(".check-badges .failed")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("PC verification text stays readable and full hashes wrap in split windows", async ({ page, browser, baseURL }) => {
  await openPractice(page);
  await mine(page, 1);
  const sections = [
    { tab: "chain", hash: ".chain-hash", result: "#chain-status .status-chip", pc: "12px", mobile: "10px" },
    { tab: "network", hash: ".network-card dd.mono", result: ".network-card dd.ok", pc: "13px", mobile: "11px" },
  ];
  for (const section of sections) {
    await navigate(page, section.tab);
    await expect(page.locator(section.result).first()).toHaveCSS("font-size", "13px");
    for (const width of [960, 901, 900, 768, 683, 640]) {
      await page.setViewportSize({ width, height: 900 });
      const hashes = page.locator(section.hash).filter({ hasText: /^[0-9a-f]{64}$/ });
      expect(await hashes.count()).toBeGreaterThan(1);
      await expect(hashes.first()).toHaveCSS("font-size", section.pc);
      const allHashesFit = await hashes.evaluateAll((elements) => elements.every((element) => {
        const bounds = element.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = Array.from(range.getClientRects());
        return lines.length > 0 && lines.every((line) =>
          line.left >= bounds.left - 1 && line.right <= bounds.right + 1 &&
          line.right <= document.documentElement.clientWidth + 1 &&
          line.top >= bounds.top - 1 && line.bottom <= bounds.bottom + 1);
      }));
      expect(allHashesFit, section.tab + " at " + width + "px").toBe(true);
    }
  }
  const context = await browser.newContext({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 } });
  try {
    const phone = await context.newPage();
    await openPractice(phone);
    for (const width of [844, 390]) {
      await phone.setViewportSize({ width, height: width === 844 ? 390 : 844 });
      for (const section of sections) {
        await phone.goto("/basic#" + section.tab);
        await expect(phone.locator(section.hash).first()).toHaveCSS("font-size", section.mobile);
        await expect(phone.locator(section.result).first()).toHaveCSS("font-size", "11px");
      }
    }
  } finally {
    await context.close();
  }
});

test("an offline miner keeps its block local until other nodes synchronize", async ({
  page,
}) => {
  await openPractice(page);
  await navigate(page, "mining");
  await page.getByTestId("difficulty").fill("2");
  await page.getByTestId("difficulty-apply").click();
  await navigate(page, "network");
  await page.locator('[data-online="A"]').click();
  await expect
    .poll(
      async () => (await state(page)).nodes.find((n) => n.id === "A")?.online,
    )
    .toBe(false);
  await mine(page, 1);
  expect((await state(page)).nodes.map((n) => n.height)).toEqual([1, 0, 0]);
  await navigate(page, "network");
  await expect(page.getByTestId("node-sync-A")).toBeDisabled();
  await page.locator('[data-online="A"]').click();
  await expect
    .poll(
      async () => (await state(page)).nodes.find((n) => n.id === "A")?.online,
    )
    .toBe(true);
  for (const node of ["B", "C"]) {
    await page.getByTestId(`node-sync-${node}`).click();
    await expect
      .poll(
        async () =>
          (await state(page)).nodes.find((n) => n.id === node)?.height,
      )
      .toBe(1);
  }
  expect((await state(page)).nodes.every((n) => n.valid)).toBeTruthy();
});

test("browser practices are isolated and reload resumes the saved practice", async ({
  page,
  browser,
}) => {
  await openPractice(page);
  await navigate(page, "wallet");
  await createWallet(page, "Saved Alice");
  const original = await state(page);
  await page.reload();
  expect((await state(page)).practice.id).toBe(original.practice.id);
  expect(
    (await wallets(page)).some((w) => w.name === "Saved Alice"),
  ).toBeTruthy();
  const otherContext = await browser.newContext({
    baseURL: "http://127.0.0.1:5010",
  });
  try {
    const other = await otherContext.newPage();
    await openPractice(other);
    expect((await state(other)).practice.id).not.toBe(original.practice.id);
    expect(
      (await wallets(other)).some((w) => w.name === "Saved Alice"),
    ).toBeFalsy();
  } finally {
    await otherContext.close();
  }
});
