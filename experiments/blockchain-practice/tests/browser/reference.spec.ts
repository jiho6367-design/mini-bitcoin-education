import { test, expect, type Page } from "@playwright/test";

async function openPractice(page: Page) {
  await page.goto("/basic");
  await expect(page.getByTestId("node-select")).toBeEnabled();
}

test("the glossary opens, filters and closes entirely by keyboard", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openPractice(page);

  const opener = page.locator("#glossary-open");
  await opener.focus();
  await opener.press("Enter");
  const dictionary = page.getByRole("dialog", { name: "블록체인 용어 사전" });
  await expect(dictionary).toBeVisible();
  const search = dictionary.getByRole("textbox", { name: "용어 검색" });
  await expect(search).toBeFocused();
  await search.fill("누적 작업량");
  await expect(dictionary.locator(".de")).toHaveCount(1);
  await expect(
    dictionary.getByText("동기화 · 누적 작업량", { exact: true }),
  ).toBeVisible();
  await expect(dictionary).toContainText("누적 작업량을 비교");

  await search.fill("찾을수없는용어123");
  await expect(dictionary).toContainText("검색 결과가 없어요");
  await search.press("Escape");
  await expect(dictionary).not.toBeVisible();
  await expect(opener).toBeFocused();
  expect(errors).toEqual([]);
});

test("the architecture page describes current behavior and inherits the chosen theme", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openPractice(page);
  await page.getByLabel("화면 테마", { exact: true }).selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("link", { name: "구성도 ↗", exact: true }).click();
  await expect(page).toHaveURL(/\/architecture$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "실습실의 네 계층",
  );
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText("SQLite · 기초 및 통합 장부 분리")).toBeVisible();
  await expect(page.getByText("개인 공개판은 SQLite에 임시 저장해요", { exact: false })).toBeVisible();
  const archive = page.getByRole("link", { name: "저장된 실습 열기", exact: true });
  await expect(archive).toHaveAttribute("href", "/advanced?archive=1");
  await expect(archive.locator("..")).toContainText(".btclab");
  await expect(archive.locator("..")).toContainText("서버 키가 바뀌면 복원할 수 없어요");
  await expect(page.getByRole("link", { name: "통합 실습 베타", exact: true })).toHaveAttribute("href", "/advanced");
  await expect(
    page.getByRole("heading", {
      name: "저장과 재시작",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator("main")).toContainText("누적 작업량");
  await expect(page.locator("main")).toContainText("실제 P2P 연결은 아니에요");

  const dictionaryButton = page.getByRole("button", {
    name: "용어 사전",
    exact: true,
  });
  await dictionaryButton.focus();
  await dictionaryButton.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "블록체인 용어 사전" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("link", { name: "실습실로 돌아가기 →", exact: true })
    .click();
  await expect(page).toHaveURL(/\/basic#home$/);
  await expect(page.locator("#page-home")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors).toEqual([]);
});

test("개인판 구성도의 다음 실습은 작은 화면에 맞고 평가 경로에는 나타나지 않는다", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const external: string[] = [];
  page.on("request", req => { if (req.url().startsWith("https://github.com/")) external.push(req.url()); });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/architecture");
  const reading = page.getByRole("region", { name: "다음 실습은 거스름돈 계산" });
  await expect(reading).toContainText("50코인");
  await expect(reading).toContainText("100코인");
  const repo = "https://github.com/jiho6367-design/mini-bitcoin-education/";
  const paths = ["blob/personal-integrated-beta/docs/personal-mobile-preview.md", "tree/personal-integrated-beta"];
  await expect(reading.getByRole("link", { name: "통합 실습 열기 →" })).toHaveAttribute("href", "/advanced");
  const links = reading.getByRole("link", { name: /새 탭/ });
  await expect(links).toHaveCount(paths.length);
  for (const [index, path] of paths.entries()) {
    const link = links.nth(index);
    await expect(link).toHaveAttribute("href", repo + path);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await link.focus();
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport({ ratio: 0.98 });
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: info.outputPath("reading-320.png"), scale: "css" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await reading.scrollIntoViewIfNeeded();
  await expect(reading).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath("reading-pc.png"), scale: "css" });
  for (const suffix of ["?assessment=1", "#assessment"]) {
    await page.goto("/architecture" + suffix);
    await expect(page.getByRole("link", { name: /평가 실습으로 돌아가기/ }).first()).toBeVisible();
    await expect(page.locator('a[href^="/advanced"], a[href^="https://github.com/"]')).toHaveCount(0);
  }
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test("the six-step overview navigates with the demo collapsed and the guide follows each learning page", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openPractice(page);
  await expect(page.locator("#demo-video-panel")).toHaveJSProperty("open", false);
  await expect(page.locator("#demo-video")).toBeHidden();
  const overview = page.getByRole("article", { name: "전체 실습 안내", exact: true });
  await expect(overview).toBeVisible();
  const steps = overview.getByRole("link");
  await expect(steps).toHaveCount(6);

  for (const [index, destination] of [
    "wallet", "mining", "transaction", "mining", "chain", "network",
  ].entries()) {
    await steps.nth(index).click();
    await expect(page.locator(`#page-${destination}`)).toBeVisible();
    await expect(page.locator(`#page-${destination} #learning-guide`)).toBeVisible();
    if (destination === "mining") {
      await expect(page.locator("#guide-title")).toHaveText("Nonce와 해시");
    }
    await page.locator('nav [data-page="home"]').click();
    await expect(page.locator("#page-home #learning-guide")).toBeVisible();
    await expect(overview).toBeVisible();
  }
  expect(errors).toEqual([]);
});
