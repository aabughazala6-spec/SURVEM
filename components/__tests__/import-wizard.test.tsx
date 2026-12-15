/**
 * Import wizard tests — SURVEM-PS-03 P-05 (§6.4, §6.5, §8).
 *
 * Covers the four-step flow on the dataset workspace page
 * (file → mapping → preview → report): the confirmed import writes
 * points with `origin: "imported"` and bumps the version by exactly
 * 1, and the imported points show in the table; mapping correction;
 * code generation; paginated errors; cancel leaves zero points and
 * zero bump; the CRS adoption offer and the decline path; failures
 * exit the working state; Field sees reports read-only; a
 * non-member gets the dataset not-found error; the archived freeze
 * disables the entry point.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { getDatasetById } from "../../lib/datasets";
import { addMember } from "../../lib/memberships";
import { listPoints } from "../../lib/points";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  TEST_CRS_ID,
  makeDataset,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";
import ImportWizard from "../../components/ImportWizard";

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

const TWO_ROWS =
  "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n";
const FIELD_ID = "user-field";
const OUTSIDER_ID = "user-outsider";

async function seedWorkspace(withCrs = true) {
  // The store's reset() preserves the acting user by design, so a
  // test that switched users would leak its actor into the next
  // test — always start from the local admin user here.
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    withCrs ? TEST_CRS : undefined,
  );
  return { project, dataset };
}

async function selectWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
}

async function pickFile(text: string, name = "points.csv") {
  const input = screen.getByLabelText("File") as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File([text], name, { type: "text/csv" })] },
  });
}

async function pickCrs() {
  fireEvent.change(screen.getByLabelText("File CRS"), {
    target: { value: TEST_CRS_ID },
  });
}

async function goToMapping() {
  fireEvent.click(
    screen.getByRole("button", { name: "Continue to mapping" }),
  );
  await screen.findByRole("heading", { name: "Step 2 of 4: Map columns" });
}

async function runPreview() {
  // Headerless files (XYZ, positional CSV) need the m3
  // confirmation — check the sample rows, then confirm — before
  // Run preview is enabled.
  const confirm = screen.queryByRole("checkbox", {
    name: /I checked the sample rows/,
  });
  if (confirm !== null) fireEvent.click(confirm);
  fireEvent.click(screen.getByRole("button", { name: "Run preview" }));
  await screen.findByRole("heading", { name: "Step 3 of 4: Preview" });
}

describe("ImportWizard (PS-03 P-05)", () => {
  it("shows the Start button and an empty reports list for an admin", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);

    await screen.findByRole("button", { name: "Start import" });
    await screen.findByText("No imports yet for this dataset.");
  });

  it("runs the full flow on the page: confirm writes points, bumps the version by 1, and the points show in the table", async () => {
    const { project, dataset } = await seedWorkspace();
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await screen.findByRole("heading", { name: "Field A" });
    // Panels live behind workspace tabs now; Import is on
    // Import & Export.
    fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile(TWO_ROWS);
    await screen.findByText("points.csv — 2 data rows");
    await pickCrs();
    await goToMapping();
    await runPreview();

    await screen.findByText("Total rows");
    fireEvent.click(
      screen.getByRole("button", { name: "Import 2 points" }),
    );
    await screen.findByRole("heading", { name: "Step 4 of 4: Report" });
    await screen.findByText(/Version: v2/);
    // The imported points show in the table (AC-01) — on the
    // Overview tab.
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    await screen.findByText("P-001");
    await screen.findByText("P-002");
    const points = await listPoints(
      project.id,
      dataset.id,
      {},
      db,
      "local-user",
    );
    expect(points.ok && points.value.every((p) => p.origin === "imported")).toBe(
      true,
    );
  });

  it("lets the user correct the mapping before preview", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile("id,long,lat\nA,500000,1000000\nB,500100,1000100\n");
    await screen.findByText("points.csv — 2 data rows");
    await pickCrs();
    await goToMapping();

    // "long"/"lat" match no alias, so easting/northing start unmapped.
    fireEvent.change(screen.getByLabelText(/Easting/), {
      target: { value: "header:long" },
    });
    fireEvent.change(screen.getByLabelText(/Northing/), {
      target: { value: "header:lat" },
    });
    await runPreview();
    await screen.findByText("First 2 of 2 accepted rows");
    await screen.findByText("A");
  });

  it("offers code generation for a codeless XYZ file (§4.4)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    const input = screen.getByLabelText("File") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(
            ["500000 1000000 100\n500100 1000100 101\n"],
            "points.xyz",
            { type: "text/plain" },
          ),
        ],
      },
    });
    await screen.findByText("points.xyz — 2 data rows");
    await pickCrs();
    await goToMapping();

    fireEvent.click(screen.getByLabelText("Generate codes"));
    await runPreview();
    await screen.findByText("IMP-0001");
    await screen.findByText("IMP-0002");
  });

  it("paginates the error list instead of rendering all errors (§6.4)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    const badRows = Array.from(
      { length: 30 },
      (_, i) => `BAD-${i + 1},xx,1000000`,
    ).join("\n");
    await pickFile(`code,easting,northing\nP-001,500000,1000000\n${badRows}\n`);
    await screen.findByText("points.csv — 31 data rows");
    await pickCrs();
    await goToMapping();
    await runPreview();

    await screen.findByText("Page 1 of 2 (30 errors)");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2 (30 errors)");
  });

  it("cancel leaves zero points, zero bump, and a cancelled session", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile(TWO_ROWS);
    await screen.findByText("points.csv — 2 data rows");
    await pickCrs();
    await goToMapping();
    await runPreview();

    fireEvent.click(
      screen.getByRole("button", { name: "Cancel import" }),
    );
    await screen.findByRole("button", { name: "Start import" });
    await screen.findByText(/cancelled/);
    const points = await listPoints(
      project.id,
      dataset.id,
      {},
      db,
      "local-user",
    );
    expect(points.ok && points.value.length).toBe(0);
    const afterCancel = await getDatasetById(
      project.id,
      dataset.id,
      db,
      "local-user",
    );
    expect(afterCancel.ok && afterCancel.value.version).toBe(1);
  });

  it("offers the CRS adoption on a CRS-less dataset, without a version bump (§4.7)", async () => {
    const { project, dataset } = await seedWorkspace(false);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await screen.findByRole("heading", { name: "Field A" });
    // Panels live behind workspace tabs now; Import is on
    // Import & Export.
    fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile(TWO_ROWS);
    await screen.findByText("points.csv — 2 data rows");
    await pickCrs();

    const adopt = await screen.findByRole("button", {
      name: `Adopt ${TEST_CRS_ID}`,
    });
    fireEvent.click(adopt);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: `Adopt ${TEST_CRS_ID}` }),
      ).toBeNull(),
    );
    // Adoption is a metadata edit: the version does not move.
    await screen.findByText(/Version: v1/);
    await goToMapping();
    await runPreview();
    await screen.findByText("First 2 of 2 accepted rows");
  });

  it("declining the CRS adoption rejects the import (FR-09)", async () => {
    const { project, dataset } = await seedWorkspace(false);
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile(TWO_ROWS);
    await screen.findByText("points.csv — 2 data rows");
    await pickCrs();
    await screen.findByRole("button", {
      name: `Adopt ${TEST_CRS_ID}`,
    });

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await screen.findByRole("alert");
    expect(
      (
        screen.getByRole("button", {
          name: "Continue to mapping",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("a bad file fails clearly and the form exits its working state", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    const input = screen.getByLabelText("File") as HTMLInputElement;
    fireEvent.change(input, {
      target: {
        files: [
          new File(["x"], "points.bin", {
            type: "application/octet-stream",
          }),
        ],
      },
    });
    await screen.findByRole("alert");
    expect(screen.queryByRole("status")).toBeNull();
    // The form is usable again: a good file proceeds normally.
    await pickFile(TWO_ROWS);
    await screen.findByText("points.csv — 2 data rows");
  });

  it("Field sees reports read-only and no Start button (§6.5)", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);

    await screen.findByText(/You can view import reports/);
    expect(
      screen.queryByRole("button", { name: "Start import" }),
    ).toBeNull();
    await screen.findByText("No imports yet for this dataset.");
  });

  it("a non-member gets the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedWorkspace();
    useSurvemStore.getState().setActingUserId(OUTSIDER_ID);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not open this dataset",
    );
    expect(
      screen.queryByRole("button", { name: "Start import" }),
    ).toBeNull();
  });

  it("the archived freeze disables the import entry point", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard disabled />);
    const start = await screen.findByRole("button", {
      name: "Start import",
    });
    // No jest-dom matchers are installed: check the property directly.
    expect((start as HTMLButtonElement).disabled).toBe(true);
    await screen.findByText(/Imports are frozen/);
  });

  it("shows the detected delimiter and lets the user override it (M3)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile(
      "500000;1000000;hello, world, again\n500100;1000100;foo, bar, baz\n",
    );
    await screen.findByText("points.csv — 1 data rows");
    // Auto-detection misdetects the semicolon file as comma.
    await screen.findByText("Detected delimiter: Comma (,)");
    fireEvent.change(screen.getByLabelText("Delimiter"), {
      target: { value: ";" },
    });
    await screen.findByText("Detected delimiter: Semicolon (;)");
    await pickCrs();
    await goToMapping();
    // The mapping step now offers the semicolon parse's headers.
    const easting = screen.getByLabelText(/Easting/) as HTMLSelectElement;
    expect(
      Array.from(easting.options).map((option) => option.textContent),
    ).toContain("hello, world, again");
  });

  it("requires confirming the positional mapping of a headerless file before preview (m3)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<ImportWizard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import" }),
    );
    await pickFile("500000,1000000\n500100,1000100\n");
    await screen.findByText("points.csv — 2 data rows");
    await pickCrs();
    await goToMapping();
    // The sample table shows the first data rows.
    await screen.findByText(/No header row — the mapping is positional/);
    await screen.findByText("500000");
    // Run preview is disabled until the mapping is confirmed.
    const runPreviewButton = screen.getByRole("button", {
      name: "Run preview",
    }) as HTMLButtonElement;
    expect(runPreviewButton.disabled).toBe(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /I checked the sample rows/ }),
    );
    expect(runPreviewButton.disabled).toBe(false);
  });
});
