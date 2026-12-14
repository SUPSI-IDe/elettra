import { test, expect } from "@playwright/test";

test("opening the registration link works without a separate verification template download", async ({ page }) => {
  const agency = "33333333-3333-4333-8333-333333333333";
  await page.route("**/assets/verify-email-*.js", route => route.abort("failed"));
  await page.route("**/api/v1/version", route => route.fulfill({ json: { version: "test" } }));
  await page.route("**/auth/email-verification/context", route => route.fulfill({
    json: { email: "recipient@example.com", full_name: "Recipient", company_id: agency },
  }));
  await page.route("**/api/v1/agency/agency-options", route => route.fulfill({
    json: { schema_version: 1, items: [{ id: agency, agency_name: "Alpha", gtfs_agency_id: "A" }] },
  }));

  await page.goto("./#verify-email?token=" + "s".repeat(43));
  await expect(page.locator("#proved-password")).toBeVisible();
  await expect(page.locator("#proved-company")).toHaveValue(agency);
  await expect(page).toHaveURL(/#verify-email$/);
});
