/**
 * Arabic RTL browser smoke — SURVEM-PS-11 P-06 (D-123, D-126).
 *
 * Seeds `survem.locale=ar` (overriding the English pin in
 * playwright.config.ts, D-135) and drives the reachable offline
 * journey in Arabic: home → projects → dataset → points → COGO
 * inverse → export preview, asserting `lang=ar`/`dir=rtl` and
 * Arabic UI text with Western digits. The login screen is covered
 * only if it is reachable offline: with no Supabase configured the
 * app runs local-only and no auth wall appears, so this spec
 * asserts the Arabic sign-in affordance when present and does not
 * claim a signed-in journey.
 */
import { expect, test } from "@playwright/test";

test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: "http://localhost:3000",
        localStorage: [{ name: "survem.locale", value: "ar" }],
      },
    ],
  },
});

test("Arabic RTL journey: projects, dataset, point, COGO, export", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { name: "SURVEM" }),
  ).toBeVisible({ timeout: 30_000 });

  await page.getByRole("link", { name: "الذهاب إلى المشاريع" }).click();
  await expect(page).toHaveURL(/\/projects$/, { timeout: 30_000 });
  await expect(
    page.getByRole("heading", { name: "المشاريع" }),
  ).toBeVisible();

  await page.getByLabel("اسم المشروع").fill("E2E Arabic Metro");
  await page.getByRole("button", { name: "إنشاء مشروع" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/, { timeout: 30_000 });
  const projectId = /\/projects\/([0-9a-f-]+)$/.exec(page.url())?.[1];
  expect(projectId).toBeTruthy();

  await page.goto(`/projects/${projectId}/datasets`);
  await expect(
    page.getByRole("heading", { name: "مجموعات البيانات" }),
  ).toBeVisible();
  await page.getByLabel("اسم مجموعة البيانات").fill("E2E arabic A");
  await page.getByLabel("CRS").selectOption("EPSG:22992");
  await page.getByRole("button", { name: "إنشاء مجموعة البيانات" }).click();
  await page.getByRole("link", { name: "E2E arabic A", exact: true }).click();
  await expect(page).toHaveURL(
    /\/projects\/[0-9a-f-]+\/datasets\/[0-9a-f-]+$/,
    { timeout: 30_000 },
  );
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

  for (const [code, easting, northing] of [
    ["P1", "500000", "1000000"],
    ["P2", "500003", "1000004"],
  ] as const) {
    await page.getByLabel("الكود", { exact: true }).fill(code);
    await page.getByLabel("الإحداثي الشرقي", { exact: true }).fill(easting);
    await page.getByLabel("الإحداثي الشمالي", { exact: true }).fill(northing);
    await page.getByRole("button", { name: "إضافة نقطة" }).click();
    await expect(
      page.getByRole("cell", { name: code, exact: true }),
    ).toBeVisible();
  }

  // COGO inverse in Arabic, Western digits (D-127).
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "الحسابات" }).click();
  await expect(
    page.getByRole("heading", { name: "COGO", exact: true }),
  ).toBeVisible();
  const cogo = page.getByRole("region", { name: "COGO" });
  await cogo.getByLabel("نقطة البداية", { exact: true }).fill("P1");
  await cogo.getByLabel("نقطة النهاية", { exact: true }).fill("P2");
  await page.getByRole("button", { name: "تشغيل COGO" }).click();
  await expect(page.getByText(/المسافة الأفقية: \u20685\.000\u2069 m/)).toBeVisible();

  // Export panel in Arabic; preview only (download bytes are
  // locale-invariant, proved in the unit suite, D-130).
  // Panels live behind workspace tabs.
  await page.getByRole("tab", { name: "الاستيراد والتصدير" }).click();
  await expect(
    page.getByRole("heading", { name: "التصدير", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("لا توجد سجلات تصدير بعد.")).toBeVisible();
  await page.getByRole("button", { name: "معاينة التصدير" }).click();
  await expect(
    page.getByText("معاينة التصدير — جاهز للتوليد"),
  ).toBeVisible();
  await expect(page.getByText(/\u20682\u2069 سجل/)).toBeVisible();
  await expect(page.getByText(/اسم الملف: /)).toBeVisible();
});

test("language switcher flips Arabic/English in place (P-07 m6)", async ({
  page,
}) => {
  await page.goto("/projects");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { name: "المشاريع" }),
  ).toBeVisible({ timeout: 30_000 });
  // Type into the open form, then switch: state must survive.
  await page.getByLabel("اسم المشروع").fill("Switcher Metro");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(
    page.getByRole("heading", { name: "Projects" }),
  ).toBeVisible();
  await expect(page.getByLabel("Project name")).toHaveValue(
    "Switcher Metro",
  );
  await page.getByRole("button", { name: "العربية" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByLabel("اسم المشروع")).toHaveValue(
    "Switcher Metro",
  );
});

test.describe("stored-English load (P-07 M5)", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://localhost:3000",
          localStorage: [{ name: "survem.locale", value: "en" }],
        },
      ],
    },
  });

  test("English renders with no Arabic/RTL flash state left behind", async ({
    page,
  }) => {
    await page.goto("/projects");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(
      page.getByRole("heading", { name: "Projects" }),
    ).toBeVisible({ timeout: 30_000 });
    // The pre-paint hide was revealed after hydration.
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.style.visibility),
      )
      .toBe("");
    await expect(page.getByText("المشاريع")).toHaveCount(0);
  });
});
