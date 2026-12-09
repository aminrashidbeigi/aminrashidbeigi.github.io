// The testimonial form in a real browser, against the real site build and a local Worker.
// Run with `npm run test:ui` (test/ui.sh sets UI_SITE and UI_D1).
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

type Row = Record<string, string>;

// Rows in the local D1 database that `wrangler dev` writes to.
function rows(where: string): Row[] {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", process.env.UI_D1!, "--json", "--command",
      `SELECT * FROM testimonials WHERE ${where} ORDER BY id`],
    { encoding: "utf8" },
  );
  return JSON.parse(out)[0].results as Row[];
}

async function fillAnswers(page: Page, prefix: string) {
  await page.getByLabel(/Where were you before|قبل از شروع/).fill(`${prefix} situation`);
  await page.getByLabel(/What did we work on|روی چه چیزهایی/).fill(`${prefix} worked`);
  await page.getByLabel(/What changed afterwards|بعدش چه چیزی/).fill(`${prefix} outcome`);
  await page.getByLabel(/Who would you recommend|به چه کسایی پیشنهاد/).fill(`${prefix} recommend`);
}

test("the form page is private: noindex and not in the sitemap", async ({ page, request }) => {
  await page.goto("/mentoring/testimonial/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const sitemap = await (await request.get("/en/sitemap.xml")).text();
  expect(sitemap).not.toContain("testimonial");
});

test("greets by the name in the link and keeps it in the other language's link", async ({ page }) => {
  await page.goto("/mentoring/testimonial/?name=Sara");
  await expect(page.getByText("Hi Sara, thank you for taking the time.")).toBeVisible();
  await expect(page.getByText(/whichever language/)).toHaveCount(0);
  await expect(page.getByText(/in your own words/)).toHaveCount(0);
  await expect(page.getByLabel("Your name")).toHaveValue("Sara");
  await expect(page.locator(".post-meta .i18n_list a")).toHaveAttribute("href", /\/fa\/mentoring\/testimonial\/\?name=Sara$/);
});

test("an empty form is stopped in the browser with a message", async ({ page }) => {
  await page.goto("/mentoring/testimonial/?name=Sara");
  await page.getByLabel("First name and initial").check();
  await page.getByLabel(/You can publish my testimonial/).check();
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("alert")).toContainText("answer at least one");
  await expect(page).toHaveURL(/\?name=Sara$/);
});

test("a full English testimonial is stored and thanked", async ({ page }) => {
  await page.goto("/mentoring/testimonial/?name=UI%20English");
  await fillAnswers(page, "en");
  await page.getByLabel("First name and initial").check();
  await page.getByLabel(/Your role and where you are based/).fill("Backend Engineer, Berlin");
  await page.getByLabel(/LinkedIn profile/).fill("https://www.linkedin.com/in/ui-english");
  await page.getByLabel(/You can publish my testimonial/).check();
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page).toHaveURL(/\/mentoring\/testimonial\/\?sent=1$/);
  await expect(page.getByText("Thank you! I'll write a short testimonial from your answers")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeHidden();

  expect(rows("name = 'UI English'")).toEqual([
    expect.objectContaining({
      lang: "en",
      situation: "en situation",
      worked: "en worked",
      outcome: "en outcome",
      recommend: "en recommend",
      display: "short",
      role: "Backend Engineer, Berlin",
      link: "https://www.linkedin.com/in/ui-english",
    }),
  ]);
});

test("a rejected submit comes back with an error and the answers still there", async ({ page }) => {
  await page.goto("/mentoring/testimonial/?name=UI%20Rejected");
  await fillAnswers(page, "rejected");
  await page.getByLabel("Full name").check();
  // Skip the browser's own check, so the Worker rejects the missing consent.
  await page.getByLabel(/You can publish my testimonial/).evaluate((box: HTMLInputElement) => (box.required = false));
  await page.getByRole("button", { name: "Send" }).click();

  await expect(page).toHaveURL(/\/mentoring\/testimonial\/\?error=1$/);
  await expect(page.getByRole("alert")).toContainText("tick the box at the end");
  await expect(page.getByLabel(/What changed afterwards/)).toHaveValue("rejected outcome");
  await expect(page.getByLabel("Full name")).toBeChecked();
  expect(rows("name = 'UI Rejected'")).toEqual([]);
});

test("the Persian form is right to left and stores a Persian answer", async ({ page }) => {
  await page.goto("/fa/mentoring/testimonial/?name=" + encodeURIComponent("سارا"));
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByText("سلام سارا،")).toBeVisible();
  await page.getByLabel(/بعدش چه چیزی/).fill("یک پیشنهاد کاری گرفتم");
  await page.getByLabel("بدون اسم").check();
  await page.getByLabel(/اجازه می‌دم نظرم/).check();
  await page.getByRole("button", { name: "ارسال" }).click();

  await expect(page).toHaveURL(/\/fa\/mentoring\/testimonial\/\?sent=1$/);
  await expect(page.getByText("ممنون! از جواب‌هات یک متن کوتاه می‌نویسم")).toBeVisible();
  expect(rows("name = 'سارا'")).toEqual([
    expect.objectContaining({ lang: "fa", outcome: "یک پیشنهاد کاری گرفتم", display: "anonymous" }),
  ]);
});

test("approved testimonials show on the mentoring page in both languages", async ({ page }) => {
  await page.goto("/mentoring/");
  const en = page.locator(".testimonials");
  await expect(en.getByRole("heading", { name: "What people say" })).toBeVisible();
  await expect(en.locator("blockquote")).toHaveText("A sample testimonial for the UI test.");
  await expect(en.locator("figcaption")).toContainText("Sample Person, Backend Engineer, Berlin · translated");
  await expect(en.getByRole("link", { name: "Sample Person" })).toHaveAttribute("href", "https://www.linkedin.com/in/sample");
  await expect(page.getByText(/ADPList/)).toHaveCount(0);

  await page.goto("/fa/mentoring/");
  const fa = page.locator(".testimonials");
  await expect(fa.locator("blockquote")).toHaveText("متن نمونه برای تست.");
  await expect(fa.locator("figcaption")).toContainText("شخص نمونه، Backend Engineer, Berlin");
  await expect(fa.locator("figcaption")).not.toContainText("ترجمه‌شده");
});
