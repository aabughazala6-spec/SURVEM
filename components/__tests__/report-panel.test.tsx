/**
 * Report panel tests — SURVEM-PS-13 P-04/P-05.
 * Preview → generate → print view + register entry; Field sees
 * the register but no form (D-160); Arabic report renders RTL
 * with Western digits (AC-04 surface check).
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import ReportPanel from "../../components/ReportPanel";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
  await makePoint(db, project.id, dataset.id, "A1", {
    description: "control point",
  });
  await makePoint(db, project.id, dataset.id, "A2", { easting: 500100 });
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset };
}

describe("report panel", () => {
  it("previews, generates, shows print view and register entry", async () => {
    await seedWorkspace();
    render(<ReportPanel />);
    await screen.findByText("No reports generated for this dataset yet.");

    const generate = screen.getByRole("button", {
      name: "Generate and record report",
    });
    expect(generate).toHaveProperty("disabled", true);

    fireEvent.click(screen.getByRole("button", { name: "Preview report" }));
    await screen.findByText(/2 rows • dataset version/);
    expect(generate).toHaveProperty("disabled", false);
    // M2: preview shows the bound content, not just a summary line.
    expect(
      screen.getByText("Preview content (bound to the hash above)"),
    ).toBeTruthy();
    expect(screen.getByText(/Coordinates: 2 row/)).toBeTruthy();

    fireEvent.click(generate);
    await screen.findByText(/Report recorded in the delivery register/);
    // Print view: header + coordinates + signature block.
    expect(screen.getAllByText("Coordinate table").length).toBeGreaterThan(0);
    expect(screen.getByText("Prepared by")).toBeTruthy();
    expect(screen.getByText("Approved by")).toBeTruthy();
    expect(screen.getAllByText("A1").length).toBeGreaterThan(0);
    // Register entry with reprint.
    await screen.findByRole("button", { name: "Reprint from register" });
    expect(await db.reports.count()).toBe(1);

    // Reprint regenerates with hash check and keeps the print view.
    fireEvent.click(
      screen.getByRole("button", { name: "Reprint from register" }),
    );
    await waitFor(async () => {
      expect(useSurvemStore.getState().reportError).toBeNull();
      expect(useSurvemStore.getState().reportPrint).not.toBeNull();
    });
  });

  it("Arabic report language renders RTL print view with Western digits", async () => {
    await seedWorkspace();
    render(<ReportPanel />);
    await screen.findByText("No reports generated for this dataset yet.");
    fireEvent.change(screen.getByLabelText("Report language"), {
      target: { value: "ar" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview report" }));
    await screen.findByText(/2 rows • dataset version/);
    fireEvent.click(
      screen.getByRole("button", { name: "Generate and record report" }),
    );
    const heading = await screen.findByText("جدول إحداثيات");
    const article = heading.closest("article");
    expect(article?.getAttribute("dir")).toBe("rtl");
    expect(article?.getAttribute("lang")).toBe("ar");
    expect(article?.textContent).toContain("500000.000");
    expect(article?.textContent).not.toMatch(/[٠-٩]/);
    expect(screen.getByText("إعداد")).toBeTruthy();
  });

  it("Field sees the register but no generate form (D-160)", async () => {
    const { project } = await seedWorkspace();
    await addMember(project.id, "user-field", "field", db);
    useSurvemStore.getState().setActingUserId("user-field");
    useSurvemStore.getState().clearReport();
    render(<ReportPanel />);
    await screen.findByText(/Field members can read the delivery register/);
    expect(
      screen.queryByRole("button", { name: "Generate and record report" }),
    ).toBeNull();
    expect(screen.getByText("Delivery register")).toBeTruthy();
  });
});
