/**
 * Sync + audit panel tests — SURVEM-PS-10 P-06 (§6.4).
 * Real panels over the real store/data layer, cloud replaced
 * by the injected mock (the live proof is P-08).
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import { setSyncCloudClientOverride } from "../../lib/sync-client";
import {
  ADMIN,
  FIELD,
  MockCloud,
  seedProject,
} from "../../lib/__tests__/sync-engine-helpers";
import AuditPanel from "../AuditPanel";
import SyncPanel from "../SyncPanel";

afterEach(() => {
  setSyncCloudClientOverride(null);
});

async function seedAndSelect(actor = ADMIN) {
  const seeded = await seedProject(db);
  useSurvemStore.getState().setActingUserId(actor);
  await useSurvemStore.getState().loadProjects();
  await useSurvemStore.getState().selectProject(seeded.project.id);
  return seeded;
}

describe("SyncPanel", () => {
  it("previews the plan, syncs, and reports pending zero", async () => {
    const cloud = new MockCloud();
    cloud.actorId = ADMIN;
    setSyncCloudClientOverride(cloud);
    await seedAndSelect();
    render(
      <>
        <SyncPanel />
        <AuditPanel />
      </>,
    );
    expect(
      await screen.findByRole("heading", { name: "Cloud sync" }),
    ).toBeTruthy();
    expect(await screen.findByText(/pending: \d+ record/)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Preview sync plan" }),
    );
    expect(await screen.findByText("Sync plan")).toBeTruthy();
    expect(await screen.findByText(/not created yet/)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Sync now (pull then push)" }),
    );
    // M7: explicit confirm naming the overwrite directions.
    expect(await screen.findByText(/Confirm sync \(pull then push\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm sync" }));
    expect(await screen.findByText(/Last sync: completed/)).toBeTruthy();
    expect(await screen.findByText(/pending after: 0/)).toBeTruthy();
    expect(cloud.rows("points")).toHaveLength(1);

    // Audit panel: admin sees entries, append-only declared.
    expect(
      await screen.findByRole("heading", { name: "Audit log" }),
    ).toBeTruthy();
    expect(await screen.findByText(/Append-only/)).toBeTruthy();
    expect(await screen.findByText("sync.push")).toBeTruthy();
  });

  it("Field sees pull-only with the reason, push disabled", async () => {
    const cloud = new MockCloud();
    cloud.actorId = ADMIN;
    setSyncCloudClientOverride(cloud);
    const seeded = await seedProject(db);
    await addMember(seeded.project.id, FIELD, "field", db, ADMIN);
    useSurvemStore.getState().setActingUserId(FIELD);
    await useSurvemStore.getState().loadProjects();
    await useSurvemStore.getState().selectProject(seeded.project.id);
    render(
      <>
        <SyncPanel />
        <AuditPanel />
      </>,
    );
    expect(
      await screen.findByText(/Field members pull only/),
    ).toBeTruthy();
    const push = screen.getByRole("button", {
      name: "Sync now (pull then push)",
    }) as HTMLButtonElement;
    expect(push.disabled).toBe(true);
    expect(
      await screen.findByText(/Audit read is admin-only/),
    ).toBeTruthy();
  });

  it("signed-out is declared unavailable with pending counters (D-118)", async () => {
    const cloud = new MockCloud();
    setSyncCloudClientOverride(cloud);
    const seeded = await seedProject(db, "local-user");
    useSurvemStore.getState().setActingUserId("local-user");
    await useSurvemStore.getState().loadProjects();
    await useSurvemStore.getState().selectProject(seeded.project.id);
    render(<SyncPanel />);
    expect(
      await screen.findByText(/Sync unavailable: sign in to sync/),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/pending: \d+ record/)).toBeTruthy();
    });
  });
});
