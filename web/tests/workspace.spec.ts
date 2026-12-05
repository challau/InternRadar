import { test, expect } from "@playwright/test";

test("track an employer, run its official board and open the new-job notification", async ({
  page,
}) => {
  await page.goto("/companies");
  await page.getByText("Add company", { exact: true }).first().click();
  await page.getByLabel("Company name", { exact: true }).fill("CRED");
  await page.getByLabel("Official website").fill("https://cred.club");
  await page.getByLabel("Career board URL").fill("https://jobs.lever.co/cred");
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "CRED", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Track company", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Untrack company" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start monitoring" }).click();
  await page.goto("/logs");
  await expect(page.getByText("success", { exact: true })).toBeVisible({
    timeout: 130000,
  });
  await page.goto("/notifications");
  const first = page.locator(".row a").first();
  await expect(first).toBeVisible({ timeout: 20000 });
  await first.click();
  await expect(
    page.getByRole("link", { name: "Original posting" }),
  ).toHaveAttribute("href", /^https:\/\/jobs\.lever\.co\/cred\//);
  await page.goto("/tracked");
  await expect(
    page.getByRole("link", { name: "CRED", exact: true }),
  ).toBeVisible();
  await page.goto("/monitoring");
  await expect(page.getByRole("button", { name: "Scan now" })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start monitoring" }),
  ).toBeVisible();
  await page.goto("/jobs");
  await page.getByLabel("Company name").fill("CRED");
  await page.getByRole("button", { name: "Search jobs" }).click();
  await expect(page.locator(".row").first()).toBeVisible();
  await page.getByLabel("Job title").fill("no-such-position-in-this-test");
  await page.getByRole("button", { name: "Search jobs" }).click();
  await expect(page.getByText(/No matching roles/)).toBeVisible();
});
test("dashboard, settings, mobile navigation and recoverable API errors", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByText("Jobs discovered", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Disable notifications" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.route(/\/api\/companies(?:\?|$)/, (r) =>
    r.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Unavailable for test" }),
    }),
  );
  await page.goto("/companies");
  await expect(page.locator(".error[role=alert]")).toContainText("Unavailable for test");
  await page.unroute(/\/api\/companies(?:\?|$)/);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".error[role=alert]")).toHaveCount(0);
});
