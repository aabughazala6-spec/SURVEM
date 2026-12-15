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

  it("field member computes but sees no save button (D-187)", async () => {
    const { project, asBuilt } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(asBuilt.id);
    renderPanel();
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
