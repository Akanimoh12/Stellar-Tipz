import {
  test,
  expect,
  openForScreenshot,
  screenshotName,
  DYNAMIC_SELECTOR,
  THEMES,
} from "./fixtures";

const KEY_PAGES = [
  { slug: "home", name: "Home page", path: "/" },
  { slug: "tipping", name: "Tipping page", path: "/@alice" },
  { slug: "profile", name: "Profile page", path: "/profile" },
  { slug: "leaderboard", name: "Leaderboard page", path: "/leaderboard" },
  { slug: "dashboard", name: "Dashboard page", path: "/dashboard" },
  { slug: "register", name: "Register page", path: "/register" },
  { slug: "settings", name: "Settings page", path: "/settings" },
  { slug: "help", name: "Help page", path: "/help" },
] as const;

test.describe("Visual regression – Key Pages (Light & Dark Themes)", () => {
  for (const pageDef of KEY_PAGES) {
    for (const theme of THEMES) {
      test(`${pageDef.name} renders correctly in ${theme} theme`, async ({
        page,
      }) => {
        await openForScreenshot(page, pageDef.path, {
          theme,
          viewport: "desktop",
        });
        await expect(page).toHaveScreenshot(screenshotName(pageDef.slug, theme), {
          fullPage: true,
          mask: [page.locator(DYNAMIC_SELECTOR)],
        });
      });
    }
  }
});

test.describe("Visual regression – Component Dark Mode", () => {
  test("Input component renders correctly in light theme", async ({ page }) => {
    await openForScreenshot(page, "/", { theme: "light", viewport: "desktop" });
    await expect(page).toHaveScreenshot("component-input-light.png", {
      fullPage: true,
      mask: [page.locator(DYNAMIC_SELECTOR)],
    });
  });

  test("Input component renders correctly in dark theme", async ({ page }) => {
    await openForScreenshot(page, "/", { theme: "dark", viewport: "desktop" });
    await expect(page).toHaveScreenshot("component-input-dark.png", {
      fullPage: true,
      mask: [page.locator(DYNAMIC_SELECTOR)],
    });
  });

  test("Button component renders correctly in both themes", async ({ page }) => {
    await openForScreenshot(page, "/", { theme: "light", viewport: "desktop" });
    await expect(page).toHaveScreenshot("component-button-light.png", {
      fullPage: true,
      mask: [page.locator(DYNAMIC_SELECTOR)],
    });
    await openForScreenshot(page, "/", { theme: "dark", viewport: "desktop" });
    await expect(page).toHaveScreenshot("component-button-dark.png", {
      fullPage: true,
      mask: [page.locator(DYNAMIC_SELECTOR)],
    });
  });

  test("Card component renders correctly in both themes", async ({ page }) => {
    await openForScreenshot(page, "/", { theme: "light", viewport: "desktop" });
    await expect(page).toHaveScreenshot("component-card-light.png", {
      fullPage: true,
      mask: [page.locator(DYNAMIC_SELECTOR)],
    });
    await openForScreenshot(page, "/", { theme: "dark", viewport: "desktop" });
    await expect(page).toHaveScreenshot("component-card-dark.png", {
      fullPage: true,
      mask: [page.locator(DYNAMIC_SELECTOR)],
    });
  });
});
