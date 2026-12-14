/**
 * Arabic RTL tests — SURVEM-PS-11 P-02/P-03.
 *
 * Covers: Arabic first-open default (D-123), stored-choice
 * persistence (D-132), instant switching with html lang/dir and
 * metadata following (FR-01/FR-02), core surfaces in Arabic
 * (projects, dataset workspace, points, observations), engineering
 * values isolated LTR (FR-05), and user content isolated (FR-11 /
 * AC-07 bidi safety).
 *
 * ui-setup pins the stored locale to English (D-135); these tests
 * opt into Arabic explicitly and ui-setup re-pins after each test.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";
import ProjectsPage from "../../app/projects/page";
import { db } from "../../lib/db";
import { LOCALE_INIT_SCRIPT, LOCALE_STORAGE_KEY } from "../../lib/i18n";
import { LocaleProvider, useT } from "../../lib/i18n/provider";
import {
  TEST_CRS,
  makeDataset,
  makeObservation,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import CreateDatasetForm from "../CreateDatasetForm";
import LocaleSwitcher from "../LocaleSwitcher";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    children?: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function Probe() {
  const { t, locale, dir } = useT();
  return (
    <p>
      {t("projects.title")} / {locale} / {dir}
    </p>
  );
}

describe("locale provider + switcher (P-02)", () => {
  it("defaults to Arabic RTL on first open (D-123)", () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    render(
      <LocaleProvider>
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByText("المشاريع / ar / rtl")).toBeTruthy();
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
  });

  it("honours a stored English choice (D-132)", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "en");
    render(
      <LocaleProvider>
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByText("Projects / en / ltr")).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("switches instantly, persists, and flips lang/dir (FR-01/02)", () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    render(
      <LocaleProvider>
        <LocaleSwitcher />
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByText("المشاريع / ar / rtl")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByText("Projects / en / ltr")).toBeTruthy();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(
      screen
        .getByRole("button", { name: "English" })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "العربية" }));
    expect(screen.getByText("المشاريع / ar / rtl")).toBeTruthy();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
  });

  it("bare renders without a provider stay English (D-135 pin)", () => {
    render(<Probe />);
    expect(screen.getByText("Projects / en / ltr")).toBeTruthy();
  });
});

describe("core surfaces in Arabic (P-03)", () => {
  it("projects page: Arabic chrome, user name isolated", async () => {
    await makeProject(db, "Metro \u202Eevil");
    render(
      <LocaleProvider initialLocale="ar">
        <ProjectsPage />
      </LocaleProvider>,
    );
    await screen.findByRole("heading", { name: "المشاريع" });
    expect(screen.getByLabelText("اسم المشروع")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "إنشاء مشروع" }),
    ).toBeTruthy();
    // User content keeps its text but is direction-isolated, so the
    // embedded bidi control cannot reorder the surrounding UI.
    const name = await screen.findByText(/Metro/);
    expect(name.getAttribute("dir")).toBe("auto");
    expect(name.style.unicodeBidi).toBe("isolate");
    // Status line is Arabic with Western digits in the date.
    expect(screen.getByText(/الحالة: نشط/)).toBeTruthy();
  });

  it("create-dataset form in Arabic with Latin CRS terms", () => {
    render(
      <LocaleProvider initialLocale="ar">
        <CreateDatasetForm projectId="project-1" />
      </LocaleProvider>,
    );
    expect(screen.getByLabelText("اسم مجموعة البيانات")).toBeTruthy();
    expect(screen.getByLabelText("النوع")).toBeTruthy();
    expect(screen.getByLabelText("CRS")).toBeTruthy();
    expect(screen.getByText("لا يوجد CRS بعد")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "إنشاء مجموعة البيانات" }),
    ).toBeTruthy();
  });

  it("workspace: points + observations Arabic, values isolated LTR", async () => {
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, dataset.id, "P-001");
    await makeObservation(db, project.id, dataset.id, "P-001");

    render(
      <LocaleProvider initialLocale="ar">
        <Suspense fallback={null}>
          <DatasetWorkspacePage
            params={resolvedParams({
              projectId: project.id,
              datasetId: dataset.id,
            })}
          />
        </Suspense>
      </LocaleProvider>,
    );

    // Points table in Arabic; the code and coordinates are LTR-isolated.
    const pointsRegion = await screen.findByRole("region", {
      name: "النقاط",
    });
    const code = await within(pointsRegion).findByText("P-001");
    expect(code.getAttribute("dir")).toBe("ltr");
    expect(code.style.unicodeBidi).toBe("isolate");
    expect(
      within(pointsRegion).getByRole("button", {
        name: /اختيار النقطة \u2068P-001\u2069/, // param bidi-isolated (M3)
      }),
    ).toBeTruthy();
    expect(within(pointsRegion).getByText("الإحداثي الشرقي")).toBeTruthy();

    // Observations in Arabic with Arabic aria labels.
    const obsRegion = screen.getByRole("region", { name: "الأرصاد" });
    expect(
      await within(obsRegion).findByRole("button", {
        name: /أرشفة رصد \u2068P-001\u2069/,
      }),
    ).toBeTruthy();
    expect(within(obsRegion).getByLabelText("كود الهدف")).toBeTruthy();

    // Dataset switcher + workspace meta in Arabic.
    expect(screen.getByLabelText("مجموعة البيانات")).toBeTruthy();
    expect(screen.getByText(/النوع: رفع ميداني/)).toBeTruthy();
  });
});

describe("P-07 M5/m2/m6: stored locale, switch state, frozen errors", () => {
  it("stored-English load: script hides, provider switches post-mount and reveals", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "en");
    document.documentElement.lang = "ar";
    document.documentElement.dir = "rtl";
    // Pre-paint script (as in app/layout.tsx): flips + hides.
    new Function(LOCALE_INIT_SCRIPT)();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.documentElement.style.visibility).toBe("hidden");
    expect(document.documentElement.dataset.localePending).toBe("en");
    // First client render matches the server (Arabic), then the
    // mount effect adopts stored English and reveals — no flash,
    // no hydration mismatch.
    render(
      <LocaleProvider>
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByText("Projects / en / ltr")).toBeTruthy();
    expect(document.documentElement.style.visibility).toBe("");
    expect(document.documentElement.dataset.localePending).toBeUndefined();
  });

  it("stored-Arabic load: script never hides (instant Arabic)", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "ar");
    document.documentElement.style.visibility = "";
    new Function(LOCALE_INIT_SCRIPT)();
    expect(document.documentElement.style.visibility).toBe("");
    expect(document.documentElement.dataset.localePending).toBeUndefined();
    render(
      <LocaleProvider>
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByText("المشاريع / ar / rtl")).toBeTruthy();
  });

  it("switch with an open form preserves input and re-translates its error", async () => {
    window.localStorage.removeItem(LOCALE_STORAGE_KEY);
    render(
      <LocaleProvider>
        <LocaleSwitcher />
        <ProjectsPage />
      </LocaleProvider>,
    );
    const nameInput = await screen.findByLabelText("اسم المشروع");
    fireEvent.change(nameInput, { target: { value: "Metro" } });
    // Submit with a name, then clear + submit to freeze an error…
    fireEvent.change(nameInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "إنشاء مشروع" }));
    expect(await screen.findByText("اسم المشروع مطلوب.")).toBeTruthy();
    fireEvent.change(nameInput, { target: { value: "Metro" } });
    // Switch language: input state survives, error re-translates.
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByLabelText("Project name")).toHaveProperty(
      "value",
      "Metro",
    );
    expect(screen.getByText("Project name is required.")).toBeTruthy();
    expect(screen.queryByText("اسم المشروع مطلوب.")).toBeNull();
  });
});
