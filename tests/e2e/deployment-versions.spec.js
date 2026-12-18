import { installIdentityAgencyFixture } from "../../test-support/identity-agency-fixture.js";
import { expect, test } from "@playwright/test";
import { version as viteVersion } from "vite";
import { readFileSync } from "node:fs";

const frontendVersion = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
).version;

test("the version lookup starts while session validation is waiting", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("access_token", "local-pending-session"));
  let releaseSession;
  const sessionResponse = new Promise((resolve) => { releaseSession = resolve; });
  await page.route("**/auth/me", async (route) => {
    await sessionResponse;
    await route.fulfill({
      json: { role: "analyst", company_id: "test-agency",
        id: "version-test-user",
        email: "version@example.invalid",
        full_name: "Version test",
        role: "analyst", company_id: "test-agency",
      },
    });
  });
  await page.route("**/api/v1/version", (route) =>
    route.fulfill({ json: { version: "1.2.3" } }));

  const versionRequest = page.waitForRequest("**/api/v1/version");
  const navigation = page.goto("./#about");
  await versionRequest;
  releaseSession();
  await navigation;

  await expect(page.locator('[data-role="frontend-version"]')).toHaveText(`v${frontendVersion}`);
  await expect(page.locator('[data-role="backend-version"]')).toHaveText("v1.2.3");
  await expect(page.locator('[data-role="fastapi-version"]')).toBeHidden();
});

test("About identifies AMSA in each language", async ({ page }) => {
  await page.route("**/api/v1/version", (route) => route.fulfill({ json: { version: "1.9.0" } }));
  await page.goto("./#about");
  for (const language of ["en", "de", "fr", "it"]) {
    await page.locator(".language-select").selectOption(language);
    await expect(page.locator('[data-i18n="about.partner_amsa"]')).toHaveText("Autolinea Mendrisiense SA");
  }
});

test("About shows the loaded frontend and the version returned by the backend", async ({ page }) => {
  await page.route("**/api/v1/version", (route) =>
    route.fulfill({ json: { version: "9.8.7-test", fastapi_version: "0.123.4" } }));

  await page.goto("./#about");

  await expect(page.getByRole("heading", { name: "Application versions" })).toBeVisible();
  await expect(page.locator('[data-role="frontend-version"]')).toHaveText(`v${frontendVersion}`);
  await expect(page.locator('[data-role="backend-version"]')).toHaveText("v9.8.7-test");
  await expect(page.locator('[data-role="vite-version"]')).toHaveText(viteVersion);
  await expect(page.locator('[data-role="fastapi-version"]')).toHaveText("0.123.4");
  for (const label of ["Frontend", "Backend"]) {
    await expect(page.locator(".about-version-list").getByText(label, { exact: true })).toHaveCSS("font-weight", "700");
  }
  await expect(page.locator("footer")).not.toContainText("Frontend");
});

for (const response of [{ status: 503, json: {} }, { json: {} }]) {
  test(`About remains usable without a backend version (${response.status ?? "empty"})`, async ({ page }) => {
    await page.route("**/api/v1/version", (route) => route.fulfill(response));
    await page.goto("./#about");

    await expect(page.locator('[data-role="backend-version"]')).toHaveText("Unavailable");
    await page.locator(".language-select").selectOption("it");
    await expect(page.locator('[data-role="backend-version"]')).toHaveText("Non disponibile");
    await expect(page.locator(".about-page")).toBeVisible();
  });
}

installIdentityAgencyFixture(test);
