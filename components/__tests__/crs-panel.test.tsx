/**
 * CRS panel tests — SURVEM-PS-09 P-05 (§6.4, AC-04/AC-05 UI
 * halves): selected-point readout original beside converted
 * with context, permanent Egypt 1907 warning, manual
 * conversion, and converted-export target choice in the
 * Export panel (KML from UTM preview; Egypt block reason).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";
import { findCrsById } from "../../lib/crs";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";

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

async function seedUtmWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const utmCrs = findCrsById("EPSG:32636");
  if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
  const dataset = await makeDataset(db, project.id, "UTM A", "field", utmCrs);
  const point = await makePoint(db, project.id, dataset.id, "U1", {
    easting: 329899.64304250357,
    northing: 3325016.736225272,
    elevation: 25,
    crs: "EPSG:32636",
  });
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset, point };
}

function renderWorkspace(projectId: string, datasetId: string) {
  return render(
    <Suspense fallback={null}>
      <DatasetWorkspacePage
        params={resolvedParams({ projectId, datasetId })}
      />
    </Suspense>,
  );
}

describe("CRS panel (PS-09 P-05)", () => {
  it("selected UTM point reads as WGS84 beside the original, with context", async () => {
    const { project, dataset, point } = await seedUtmWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText("CRS conversion");
    await useSurvemStore.getState().selectPoint(point.id);
    fireEvent.click(screen.getByText("Convert selected point"));
    await screen.findByText(/Point U1 — converted readout/);
    expect(screen.getByText(/Original \(EPSG:32636\)/)).toBeTruthy();
    expect(screen.getByText(/Easting 329899\.643 m/)).toBeTruthy();
    expect(screen.getByText(/Longitude 31\.23570000°/)).toBeTruthy();
    expect(screen.getByText(/Latitude 30\.04440000°/)).toBeTruthy();
    expect(
      screen.getByText(/EPSG:32636 → EPSG:4326 • parameters crs-params-v2/),
    ).toBeTruthy();
    expect(screen.queryByText(/not ground-truth validated/)).toBeNull();
  });

  it("manual conversion works and refuses out-of-range by name", async () => {
    const { project, dataset } = await seedUtmWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText("Manual coordinate conversion");
    fireEvent.change(screen.getByLabelText("Longitude"), {
      target: { value: "31.2357" },
    });
    fireEvent.change(screen.getByLabelText("Latitude"), {
      target: { value: "30.0444" },
    });
    // Manual source EPSG:4326, target default EPSG:4326 is
    // identity; switch target to UTM for a real conversion.
    fireEvent.change(screen.getByLabelText("Convert to CRS"), {
      target: { value: "EPSG:32636" },
    });
    fireEvent.click(screen.getByText("Convert manual coordinate"));
    await screen.findByText(/Easting 329899\.643 m/);

    fireEvent.change(screen.getByLabelText("Longitude"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByText("Convert manual coordinate"));
    await screen.findByText(/outside the target validity range/);
  });

  it("Egypt 1907 dataset shows the permanent warning; KML conversion shows the block reason", async () => {
    useSurvemStore.getState().setActingUserId("local-user");
    const project = await makeProject(db, "Legacy");
    const dataset = await makeDataset(
      db,
      project.id,
      "Egypt A",
      "field",
      TEST_CRS,
    );
    await makePoint(db, project.id, dataset.id, "E1");
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(dataset.id);
    renderWorkspace(project.id, dataset.id);
    await screen.findByText("CRS conversion");
    expect(
      screen.getAllByText(/not ground-truth validated/).length,
    ).toBeGreaterThan(0);
    // Export panel: choosing KML + target EPSG:4326 surfaces
    // the block reason and disables KML (display rule; the
    // data layer refuses regardless).
    // Panels live behind workspace tabs now; Export is on
    // Import & Export.
    fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
    await screen.findByText("No export records yet.");
    fireEvent.change(screen.getByLabelText("Export target CRS"), {
      target: { value: "EPSG:4326" },
    });
    await waitFor(() => {
      expect(
        screen.getByText(/KML unavailable: Egypt 1907 parameters/),
      ).toBeTruthy();
    });
  });

  it("converted KML export from UTM previews with conversion context", async () => {
    const { project, dataset } = await seedUtmWorkspace();
    renderWorkspace(project.id, dataset.id);
    // Panels live behind workspace tabs now; Export is on
    // Import & Export.
    fireEvent.click(screen.getByRole("tab", { name: "Import & Export" }));
    await screen.findByText("No export records yet.");
    fireEvent.change(screen.getByLabelText("Export target CRS"), {
      target: { value: "EPSG:4326" },
    });
    fireEvent.change(screen.getByLabelText("Export format"), {
      target: { value: "kml" },
    });
    fireEvent.click(screen.getByText("Preview export"));
    await screen.findByText(/Export preview — ready to generate/);
    expect(
      screen.getByText(
        /Converted export: EPSG:32636 → EPSG:4326 • parameters crs-params-v2 • reference-validated/,
      ),
    ).toBeTruthy();
  });

  it("m6: identity Egypt target shows no unvalidated warning, parameters not applied", async () => {
    useSurvemStore.getState().setActingUserId("local-user");
    const project = await makeProject(db, "Legacy Identity");
    const dataset = await makeDataset(db, project.id, "Egypt B", "field", TEST_CRS);
    const point = await makePoint(db, project.id, dataset.id, "E1");
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(dataset.id);
    renderWorkspace(project.id, dataset.id);
    await screen.findByText("CRS conversion");
    // Default target EPSG:4326 is a real Egypt conversion: warn.
    expect(screen.getAllByText(/not ground-truth validated/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Convert to CRS"), {
      target: { value: "EPSG:22992" },
    });
    await waitFor(() => {
      expect(screen.queryByText(/not ground-truth validated/)).toBeNull();
    });
    await useSurvemStore.getState().selectPoint(point.id);
    fireEvent.click(screen.getByText("Convert selected point"));
    await screen.findByText(/same system — no conversion, parameters not applied/);
    expect(screen.queryByText(/not ground-truth validated/)).toBeNull();
  });
});
