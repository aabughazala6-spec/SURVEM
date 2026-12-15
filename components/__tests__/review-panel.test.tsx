/**
 * Review panel tests — SURVEM-PS-14 P-04.
 * Submit → QA gate blocks approval by name → QA saved →
 * sole-approver self-approval declared → history shows both
 * records. Field sees state/history but no decision controls.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { submitReview } from "../../lib/review-records";
import { savedRun as savedQaRun } from "../../lib/__tests__/qa-runs-helpers";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import { savedRun } from "../../lib/__tests__/qa-runs-helpers";
import ReviewPanel from "../../components/ReviewPanel";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro Review");
  const dataset = await makeDataset(
    db, project.id, "Field R", "field", TEST_CRS,
  );
  await makePoint(db, project.id, dataset.id, "A1");
  await makePoint(db, project.id, dataset.id, "A2", { easting: 500100 });
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset };
}

describe("review panel", () => {
  it("submits, QA gate blocks, then declared self-approval lands", async () => {
    const { project, dataset } = await seedWorkspace();
    render(<ReviewPanel />);
    await screen.findByText(/Draft — not submitted/);
    expect(
      screen.getByText("No review decisions recorded for this dataset yet."),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Submit current version for review",
      }),
    );
    await screen.findByText(/Submitted — awaiting decision/);
    expect(screen.getByText(/QA gate: no stored QA run/)).toBeTruthy();
    expect(screen.getByText(/only member who can approve/)).toBeTruthy();

    // P-07 minor: no Approve button while the QA gate blocks —
    // the gate note above is the declared refusal surface.
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();

    await savedRun(db, project.id, dataset.id, "QA-01", "local-user");
    await useSurvemStore.getState().loadReview();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText(/State: Approved/);
    expect(
      screen.getAllByText(/Self-approval \(sole approver, declared\)/)
        .length,
    ).toBeGreaterThan(0);
    expect(await db.reviewRecords.count()).toBe(2);
  });

  it("submitter barred by separation of duties sees no Approve button (P-07 minor)", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, "engineer-1", "engineer", db);
    await savedQaRun(db, project.id, dataset.id, "QA-P07", "local-user");
    const submitted = await submitReview(
      project.id, dataset.id, null, db, "local-user",
    );
    expect(submitted.ok).toBe(true);
    render(<ReviewPanel />);
    await screen.findByText(/Submitted — awaiting decision/);
    expect(
      screen.getByText(/separation of duties means another admin or engineer/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    // Rejecting one's own submission stays available.
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
  });

  it("a load judged for a previous actor never lands (stale actor, P-07 minor)", async () => {
    await seedWorkspace();
    const store = useSurvemStore.getState();
    store.clearReview();
    const loading = store.loadReview();
    // Actor changes while the load is in flight.
    useSurvemStore.getState().setActingUserId("someone-else");
    await loading;
    expect(useSurvemStore.getState().reviewContextLoaded).toBe(false);
    expect(useSurvemStore.getState().reviewRoleLoaded).toBe(false);
  });

  it("Field sees state and history but no decision controls", async () => {
    const { project } = await seedWorkspace();
    await addMember(project.id, "field-1", "field", db);
    useSurvemStore.getState().setActingUserId("field-1");
    useSurvemStore.getState().clearReview();
    render(<ReviewPanel />);
    await screen.findByText(/Field members can read the review state/);
    expect(
      screen.queryByRole("button", {
        name: "Submit current version for review",
      }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });
});
