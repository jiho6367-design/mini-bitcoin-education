import { expect, type Page } from "./team-test";

export async function expectPracticeModes(page: Page, active: string) {
  const nav = page.getByRole("navigation", { name: "실습 모드", exact: true });
  const links = nav.getByRole("link");
  await expect(links).toHaveText(["기초 실습", "공동 실습", "넌스 찾기", /통합 실습\s*베타/]);
  await expect(links.nth(3)).toHaveAccessibleName("통합 실습 베타");
  await expect(links.nth(3)).toHaveAttribute("href", "/advanced");
  await expect(links.nth(3)).toBeVisible();
  await expect(nav.locator('[aria-current="page"]')).toHaveAccessibleName(active);
  return nav;
}
