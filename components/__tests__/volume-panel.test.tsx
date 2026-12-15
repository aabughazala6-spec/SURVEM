/**
 * Volume panel tests — PS-17 review M1/m1: datum level is
 * a required explicit decimal (empty is never level 0),
 * the datum level shows in preview and history, and a
 * poisoned stored volume renders as a declared invalid
 * row instead of crashing the list.
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import VolumePanel from "../../components/VolumePanel";
import { db } from "../../lib/db";
import { LocaleProvider } from "../../lib/i18n/provider";
import { useSurvemStore } from "../../lib/store";
import { saveSurface } from "../../lib/surface-records";
import type { VolumeRecord } from "../../lib/volume-types";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Volume Site");
  const dataset = await makeDataset(
    db, project.id, "Stockpile A", "field", TEST_CRS,
  );
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      await makePoint(db, project.id, dataset.id, `G${row}${col}`, {
        easting: 615_000 + col * 10,
        northing: 810_000 + row * 10,
        elevation: 100 + col,
      });
    }
  }
  const surface = await saveSurface(
    project.id, dataset.id, "orthometric",
    { maxEdgeLengthM: null }, db, "local-user",
  );
  if (!surface.ok) throw new Error(surface.errors.join("; "));
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset, surfaceId: surface.value.id };
}

describe("VolumePanel datum handling (M1)", () => {
  it("empty datum is a required state; typed datum shows in preview and history", async () => {
    await seedWorkspace();
    render(
      <LocaleProvider>
        <VolumePanel />
      </LocaleProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open volume panel" }),
    );
    fireEvent.change(await screen.findByLabelText("Method"), {
      target: { value: "datum-plane" },
    });
    const datumInput = await screen.findByLabelText(/Datum level/);
    expect(datumInput.getAttribute("required")).not.toBeNull();
    expect(
      await screen.findByText(/an empty field is not level 0/),
    ).toBeTruthy();
    const compute = await screen.findByRole("button", {
      name: "Compute volume",
    });
    expect((compute as HTMLButtonElement).disabled).toBe(true);
    // Hex text is not a decimal datum either.
    fireEvent.change(datumInput, { target: { value: "0x10" } });
    expect((compute as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(datumInput, { target: { value: "101" } });
    expect((compute as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(compute);
    expect(await screen.findByText(/Datum level 101\.00 m/)).toBeTruthy();
    fireEvent.click(
      await screen.findByRole("button", { name: "Save volume" }),
    );
    // History line carries the datum level too (preview
    // clears on save, so the remaining match is history).
    await waitFor(async () => {
      expect(await db.volumes.count()).toBe(1);
    });
    expect(
      await screen.findByText(/Datum level 101\.00 m/),
    ).toBeTruthy();
    const saved = (await db.volumes.toArray())[0];
    expect(saved?.datumLevelM).toBe(101);
  });

  it("poisoned stored volume renders declared invalid, list survives", async () => {
    const { project, dataset } = await seedWorkspace();
    await db.volumes.put({
      id: "poisoned-volume",
      projectId: project.id,
      datasetId: dataset.id,
      method: "datum-plane",
      purpose: "stockpile",
      baseSurfaceId: "missing",
      baseDatasetId: dataset.id,
      baseDatasetVersion: 1,
      comparisonSurfaceId: null,
      comparisonDatasetId: null,
      comparisonDatasetVersion: null,
      datumLevelM: 101,
      crs: "EPSG:32636",
      heightKind: "orthometric",
      unknownHeightBasis: false,
      baseApproval: null,
      comparisonApproval: null,
      results: null,
      createdBy: "local-user",
      createdAt: Date.now(),
    } as unknown as VolumeRecord);
    render(
      <LocaleProvider>
        <VolumePanel />
      </LocaleProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Open volume panel" }),
    );
    expect(
      await screen.findByText(/Invalid stored volume record/),
    ).toBeTruthy();
  });
});
