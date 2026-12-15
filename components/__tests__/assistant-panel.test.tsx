/**
 * Assistant panel tests — SURVEM-PS-21 (D-289–D-308).
 * Deterministic paths offline (explain / next steps / NL +
 * structured query / named refusal), Field denied (D-302),
 * and the cloud disclosure gate: no opt-in write and no
 * invoke before disclosure confirm (D-292), named provider
 * errors, usage display.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { generateReport } from "../../lib/report-runs";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import { savedRun } from "../../lib/__tests__/qa-runs-helpers";
import AssistantPanel from "../AssistantPanel";
import type { AiCloudClient } from "../assistant-cloud";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Assistant Project");
  const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
  await makePoint(db, project.id, dataset.id, "A1");
  await makePoint(db, project.id, dataset.id, "A2", {
    easting: 500100,
    elevation: null,
  });
  await savedRun(db, project.id, dataset.id, "QA-01", "local-user");
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset };
}

function fakeCloudClient(enabled: boolean) {
  const client: AiCloudClient = {
    getSettings: vi.fn(async () => ({ kind: "ready" as const, enabled })),
    setEnabled: vi.fn(async () => ({ ok: true as const })),
    usageToday: vi.fn(async () => ({
      projectRequests: 3,
      projectTokens: 1200,
      userRequests: 1,
      userTokens: 400,
    })),
    invoke: vi.fn(async () => ({
      ok: true as const,
      reply: {
        text: "Cloud draft explanation.",
        truncated: false,
        citations: [{ id: "dataset:x", label: "dataset" }],
        citedIds: ["dataset:x"],
        unknownCitationIds: [],
      },
    })),
  };
  return client;
}

async function seedCloudAdmin() {
  const { project, dataset } = await seedWorkspace();
  await addMember(project.id, "admin-1", "admin", db);
  useSurvemStore.getState().setActingUserId("admin-1");
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
  return { project, dataset };
}

describe("assistant panel deterministic paths (PS-21)", () => {
  beforeEach(() => {
    window.localStorage.removeItem("survem.ai.disclosureAck.unused");
  });

  it("explains QA, suggests next steps, answers NL + structured queries, refuses writes", async () => {
    await seedWorkspace();
    render(<AssistantPanel />);
    const explain = await screen.findByRole("button", {
      name: "Explain QA issues",
    });
    // Signed out: cloud declared unavailable, deterministic works.
    expect(screen.getByText(/sign in first/)).toBeTruthy();

    fireEvent.click(explain);
    expect(
      (
        await screen.findAllByText(
          /draft explanation, not an engineering record/,
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(/Stored engine verdict/)).toBeTruthy();
    expect(screen.getAllByText(/Citations \(stored values/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Suggest next steps" }));
    expect(await screen.findByText("Next-step suggestions")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Summarize latest report" }),
    );
    expect(await screen.findByText(/No stored report/)).toBeTruthy();

    const input = screen.getByPlaceholderText(/how many points/);
    fireEvent.change(input, {
      target: { value: "how many points are missing elevation?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText(/Understood as:/)).toBeTruthy();
    expect(screen.getByText("1 matching record(s).")).toBeTruthy();

    fireEvent.change(input, { target: { value: "approve this dataset" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(
      await screen.findByText(/read\/explain only: no approval/),
    ).toBeTruthy();
    expect(screen.getByText("Supported instead:")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run query" }));
    expect(await screen.findByText("2 matching record(s).")).toBeTruthy();
  });

  it("summarize wires hash-verified stored summary entries (M4)", async () => {
    const { project, dataset } = await seedWorkspace();
    const generated = await generateReport(
      project.id,
      dataset.id,
      {
        reportType: "coordinate-table",
        sourceRecordId: null,
        language: "en",
        includeArchived: false,
        orientation: "portrait",
      },
      db,
      "local-user",
    );
    expect(generated.ok).toBe(true);
    render(<AssistantPanel />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Summarize latest report" }),
    );
    // Entries from the generated model, proven by exact
    // content-hash regeneration — not register fields alone.
    expect(
      await screen.findByText(/reproduced the stored content hash exactly/),
    ).toBeTruthy();
    expect(screen.getByText("Points: 2")).toBeTruthy();
  });

  it("data moved since generation: entries withheld, register-only declared (M4)", async () => {
    const { project, dataset } = await seedWorkspace();
    const generated = await generateReport(
      project.id,
      dataset.id,
      {
        reportType: "coordinate-table",
        sourceRecordId: null,
        language: "en",
        includeArchived: false,
        orientation: "portrait",
      },
      db,
      "local-user",
    );
    expect(generated.ok).toBe(true);
    await makePoint(db, project.id, dataset.id, "A3");
    render(<AssistantPanel />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Summarize latest report" }),
    );
    expect(
      await screen.findByText(/register-record summary only/),
    ).toBeTruthy();
    expect(screen.queryByText(/^Points:/)).toBeNull();
  });

  it("Field member is denied by name and loads no controls (D-302)", async () => {
    const { project } = await seedWorkspace();
    await addMember(project.id, "field-1", "field", db);
    useSurvemStore.getState().setActingUserId("field-1");
    render(<AssistantPanel />);
    expect(
      await screen.findByText(/Admin and Engineer members in v1/),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Explain QA issues" }),
    ).toBeNull();
  });
});

describe("assistant cloud disclosure gate (D-292)", () => {
  it("no opt-in write and no invoke before disclosure confirm; send only after enable", async () => {
    await seedCloudAdmin();
    const client = fakeCloudClient(false);
    render(<AssistantPanel cloudClient={client} />);

    const toggle = await screen.findByLabelText(
      /Enable cloud assistant for this project/,
    );
    expect((toggle as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/Today \(UTC\): project 3 request/)).toBeTruthy();

    // First enable attempt: disclosure only, nothing written/sent.
    fireEvent.click(toggle);
    expect(
      await screen.findByText("Before anything is sent to a provider"),
    ).toBeTruthy();
    expect(client.setEnabled).not.toHaveBeenCalled();
    expect(client.invoke).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Keep it off" }));
    expect(client.setEnabled).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    fireEvent.click(
      await screen.findByRole("button", { name: "I understand — enable" }),
    );
    expect(client.setEnabled).toHaveBeenCalledTimes(1);
    expect(client.invoke).not.toHaveBeenCalled();

    const send = await screen.findByRole("button", {
      name: "Send to cloud assistant",
    });
    fireEvent.click(send);
    expect(await screen.findByText("Cloud draft explanation.")).toBeTruthy();
    expect(client.invoke).toHaveBeenCalledTimes(1);
    const request = (client.invoke as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as {
      contextText: string;
      task: string;
      citations: { id: string; label: string }[];
    };
    expect(request.task).toBe("explain-qa");
    expect(request.contextText).toContain("SURVEM_RECORD_DATA");
    // Per-task scope (M2): explain-qa sends no report/workflow
    // sections and cites no report/task/dataset records.
    expect(request.contextText).not.toContain('"workflow"');
    expect(request.contextText).not.toContain('"report"');
    expect(
      request.citations.some((c) =>
        /^(report|task|dataset):/.test(c.id),
      ),
    ).toBe(false);
  });

  it("already-enabled project still discloses before first send from this device", async () => {
    await seedCloudAdmin();
    const client = fakeCloudClient(true);
    render(<AssistantPanel cloudClient={client} />);

    const send = await screen.findByRole("button", {
      name: "Send to cloud assistant",
    });
    fireEvent.click(send);
    expect(
      await screen.findByText("Before anything is sent to a provider"),
    ).toBeTruthy();
    expect(client.invoke).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "I understand — allow sending" }),
    );
    // Confirm alone transmits nothing; the user sends explicitly.
    expect(client.invoke).not.toHaveBeenCalled();
    fireEvent.click(send);
    expect(await screen.findByText("Cloud draft explanation.")).toBeTruthy();
    expect(client.invoke).toHaveBeenCalledTimes(1);
  });

  it("named provider-unavailable error is shown, deterministic stays", async () => {
    await seedCloudAdmin();
    const client = fakeCloudClient(true);
    window.localStorage.setItem(
      `survem.ai.disclosureAck.${useSurvemStore.getState().activeProjectId}`,
      "1",
    );
    client.invoke = vi.fn(async () => ({
      ok: false as const,
      code: "ai-provider-unavailable",
    }));
    render(<AssistantPanel cloudClient={client} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Send to cloud assistant" }),
    );
    expect(
      await screen.findByText(/No AI provider is configured/),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Explain QA issues" }),
    ).toBeTruthy();
  });

  it("flags uncited numbers in a cloud reply visibly (M7)", async () => {
    await seedCloudAdmin();
    const client = fakeCloudClient(true);
    window.localStorage.setItem(
      `survem.ai.disclosureAck.${useSurvemStore.getState().activeProjectId}`,
      "1",
    );
    client.invoke = vi.fn(async () => ({
      ok: true as const,
      reply: {
        text: "The deviation is 999999 m and everything is fine.",
        truncated: false,
        citations: [],
        citedIds: [],
        unknownCitationIds: [],
      },
    }));
    render(<AssistantPanel cloudClient={client} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Send to cloud assistant" }),
    );
    expect(await screen.findByText(/999999 m/)).toBeTruthy();
    expect(
      screen.getByText(/match no value in the records it cited/),
    ).toBeTruthy();
  });
});
