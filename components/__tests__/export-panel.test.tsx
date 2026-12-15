/**
 * Export panel tests — SURVEM-PS-07 P-04 (§6.4, §8).
 *
 * The panel on the dataset workspace page: preview with counts
 * and context, generate triggering a browser download of the
 * exact recorded bytes under the deterministic file name
 * (D-76/D-77), ineligible formats disabled with their reason
 * (§6.4), a refused preview shown honestly with generation
 * disabled (D-68/D-75), the gates — Field sees the explanation
 * and the records list but no form or controls (D-72) — and an
 * archived dataset still exporting (D-71).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../../lib/datasets";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";
import ExportPanel from "../../components/ExportPanel";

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

const FIELD_ID = "user-field";

/** Two clean points on an Egypt 1907 (projected) dataset. */
async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    TEST_CRS,
  );
  await makePoint(db, project.id, dataset.id, "A1", {
    description: "control point",
  });
  await makePoint(db, project.id, dataset.id, "A2", {
    easting: 500100,
  });
  return { project, dataset };
}

async function selectWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
}

async function waitForWorkspaceReady() {
  // A remount reopens on the hash-persisted tab; start from the
  // overview so the points-table wait below is meaningful.
  fireEvent.click(await screen.findByRole("tab", { name: "Overview" }));
  await screen.findByText("A1");
  // Panels live behind workspace tabs now; Export is on
  // Import & Export.
  fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
  await screen.findByText("No export records yet.");
}

/**
 * Capture browser downloads: jsdom has no object URLs, so stub
 * them and record every anchor click with its blob.
 */
function captureDownloads() {
  const downloads: { fileName: string; blob: Blob }[] = [];
  const blobs = new Map<string, Blob>();
  let counter = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    counter += 1;
    const url = `blob:mock-${counter}`;
    blobs.set(url, blob);
    return url;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.getAttribute("href") ?? "");
      if (blob !== undefined) {
        downloads.push({ fileName: this.download, blob });
      }
    },
  );
  return downloads;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Export panel — preview, generate, download (P-04, §6.4)", () => {
  it("previews counts and context, then downloads the exact recorded bytes", async () => {
    const downloads = captureDownloads();
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    // Generation is disarmed until a preview exists (D-77).
    expect(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    ).toHaveProperty("disabled", true);

    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — ready to generate");
    await screen.findByText(/2 record\(s\) • CRS EPSG:22992/);
    await screen.findByText(/File name: Field-A-points-v\d+\.csv/);
    expect(downloads).toHaveLength(0);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    );
    await screen.findByText(/Exported Field-A-points-v\d+\.csv/);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].fileName).toMatch(
      /^Field-A-points-v\d+\.csv$/,
    );
    const text = await downloads[0].blob.text();
    expect(text).toContain("code,easting,northing");
    expect(text).toContain("A1");
    expect(text).toContain("A2");

    // The record is listed with its audit context (§6.4), and
    // the downloaded size is exactly the recorded size (D-77).
    const record = useSurvemStore.getState().exportRecords[0];
    expect(record).toBeDefined();
    expect(downloads[0].blob.size).toBe(record.fileSizeBytes);
    expect(downloads[0].fileName).toBe(record.fileName);
    await screen.findByText(record.fileName);
    expect(
      (await screen.findAllByText(/SHA-256 [0-9a-f]{12}…/)).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("KML is disabled with its reason on a projected dataset (§6.4)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    const format = screen.getByLabelText(
      "Export format",
    ) as HTMLSelectElement;
    const kml = Array.from(format.options).find(
      (option) => option.value === "kml",
    );
    expect(kml?.disabled).toBe(true);
    const dxf = Array.from(format.options).find(
      (option) => option.value === "dxf",
    );
    expect(dxf?.disabled).toBe(false);
    await screen.findByText(/KML unavailable: KML requires WGS84/);
  });

  it("a refused preview shows the exact reason and disarms generation", async () => {
    const { project, dataset } = await seedWorkspace();
    // XYZ cannot carry a point without elevation (D-75).
    await makePoint(db, project.id, dataset.id, "NO-Z", {
      easting: 500200,
      elevation: null,
    });
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    fireEvent.change(screen.getByLabelText("Export format"), {
      target: { value: "xyz" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — refused");
    await screen.findByText(/Cannot export:/);
    expect(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    ).toHaveProperty("disabled", true);
    expect(await db.exports.count()).toBe(0);
  });
});

describe("Export panel — gates (P-04, D-71/D-72)", () => {
  it("Field sees the explanation and records, no form or controls", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    // One record exists before Field looks.
    await useSurvemStore.getState().previewExportAction();
    await useSurvemStore.getState().generateExportAction();
    expect(await db.exports.count()).toBe(1);

    const added = await addMember(
      project.id,
      FIELD_ID,
      "field",
      db,
      "local-user",
    );
    expect(added.ok).toBe(true);
    useSurvemStore.getState().setActingUserId(FIELD_ID);
    await selectWorkspace(project.id, dataset.id);
    render(<ExportPanel />);

    await screen.findByText(
      /Previewing and generating an export requires Admin or Engineer/,
    );
    expect(
      screen.queryByRole("button", { name: "Preview export" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Generate and download export",
      }),
    ).toBeNull();
    expect(screen.queryByLabelText("Export format")).toBeNull();
    // The records list is readable (D-72).
    await screen.findByText(/Field-A-points-v\d+\.csv/);
    await waitFor(() =>
      expect(
        useSurvemStore.getState().exportRecords,
      ).toHaveLength(1),
    );
  });

  it("an archived dataset still previews, generates and downloads (D-71)", async () => {
    const downloads = captureDownloads();
    const { project, dataset } = await seedWorkspace();
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      "local-user",
    );
    expect(archived.ok).toBe(true);
    await selectWorkspace(project.id, dataset.id);
    render(
      <Suspense fallback={null}>
        <DatasetWorkspacePage
          params={resolvedParams({ projectId: project.id, datasetId: dataset.id })}
        />
      </Suspense>,
    );
    await waitForWorkspaceReady();

    fireEvent.click(
      screen.getByRole("button", { name: "Preview export" }),
    );
    await screen.findByText("Export preview — ready to generate");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Generate and download export",
      }),
    );
    await screen.findByText(/Exported Field-A-points-v\d+\.csv/);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(await db.exports.count()).toBe(1);
  });
});
