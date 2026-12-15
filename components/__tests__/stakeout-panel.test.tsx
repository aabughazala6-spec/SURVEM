/**
 * Stakeout panel tests — SURVEM-PS-15 P-04 (D-179–D-192).
 *
 * The panel in the dataset workspace: pair defaults from the
 * active as-built dataset, compute preview with the
 * out-of-tolerance point marked and the unapproved-design
 * declaration, save into history, and the Field compute-only
 * gate (D-187).
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import StakeoutPanel from "../../components/StakeoutPanel";
import { db } from "../../lib/db";
import { LocaleProvider } from "../../lib/i18n/provider";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";

const FIELD_ID = "user-field";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const design = await makeDataset(
    db, project.id, "Design A", "design", TEST_CRS,
  );
  const asBuilt = await makeDataset(
    db, project.id, "AsBuilt A", "as-built", TEST_CRS,
  );
  await makePoint(db, project.id, design.id, "A1");
  await makePoint(db, project.id, design.id, "A2");
  await makePoint(db, project.id, asBuilt.id, "A1", {
    easting: 500_000.01,
    elevation: 100.005,
  });
  await makePoint(db, project.id, asBuilt.id, "A2", {
    easting: 500_000.09,
  });
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(asBuilt.id);
  return { project, design, asBuilt };
}

function renderPanel() {
  return render(
    <LocaleProvider>
      <StakeoutPanel />
    </LocaleProvider>,
  );
}

describe("StakeoutPanel", () => {
  it("computes a preview and saves the run into history", async () => {
    await seedWorkspace();
    renderPanel();
    expect(
      await screen.findByRole("heading", {
        name: "Stakeout / As-Built",
      }),
    ).toBeTruthy();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open stakeout panel",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Compute comparison",
      }),
    );
    expect(
      await screen.findByText(/Comparison preview \(not saved\)/),
    ).toBeTruthy();
    expect(screen.getByText(/Design NOT approved/))
      .toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save stakeout run" }));
    expect(
      await screen.findByText(/2 matched, 1 outside/),
    ).toBeTruthy();
  });

  it("P-07 M1: lazy — no load or controls until opened", async () => {
    await seedWorkspace();
    renderPanel();
    expect(
      await screen.findByRole("heading", {
        name: "Stakeout / As-Built",
      }),
    ).toBeTruthy();
    // Collapsed: no Dexie load happened, no controls rendered.
    expect(useSurvemStore.getState().stakeoutRoleLoaded).toBe(false);
    expect(
      screen.queryByRole("button", { name: "Compute comparison" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Open stakeout panel" }),
    );
    expect(
      await screen.findByRole("button", {
        name: "Compute comparison",
      }),
    ).toBeTruthy();
    expect(useSurvemStore.getState().stakeoutRoleLoaded).toBe(true);
  });

  it("P-07 M3: unmatched codes are display-capped with declared total", async () => {
    await seedWorkspace();
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open stakeout panel",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Compute comparison",
      }),
    );
    await screen.findByText(/Comparison preview \(not saved\)/);
    const preview = useSurvemStore.getState().stakeoutPreview;
    if (preview === null) throw new Error("preview missing");
    const codes = Array.from(
      { length: 150 },
      (_, i) => `U${String(i).padStart(3, "0")}`,
    );
    useSurvemStore.setState({
      stakeoutPreview: {
        ...preview,
        computation: {
          ...preview.computation,
          unmatchedDesignCodes: codes,
          summary: {
            ...preview.computation.summary,
            unmatchedDesignCount: codes.length,
          },
        },
      },
    });
    expect(
      await screen.findByText(/first 100 of 150 unmatched codes/),
    ).toBeTruthy();
    expect(screen.queryByText(/U149/)).toBeNull();
    expect(screen.getByText(/U099/)).toBeTruthy();
  });

  it("P-07 m6: pair change mid-compute does not install stale preview", async () => {
    const { design } = await seedWorkspace();
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open stakeout panel",
      }),
    );
    await screen.findByRole("button", {
      name: "Compute comparison",
    });
    const store = useSurvemStore.getState();
    const pending = store.computeStakeoutAction();
    // Change the pair before the async compute lands.
    store.setStakeoutDesignDatasetId("");
    await pending;
    expect(useSurvemStore.getState().stakeoutPreview).toBeNull();
    expect(design.id).toBeTruthy();
  });

  it("field member computes but sees no save button (D-187)", async () => {
    const { project, asBuilt } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(asBuilt.id);
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open stakeout panel",
      }),
    );
    expect(
      await screen.findByText(/saving a run is Admin\/Engineer only/),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Save stakeout run" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Compute comparison" }),
    ).toBeTruthy();
  });
});
