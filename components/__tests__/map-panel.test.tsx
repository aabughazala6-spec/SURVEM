/**
 * Map panel tests — SURVEM-PS-08 P-04 (§6.4, §8).
 *
 * The panel on the dataset workspace page: context/counts
 * declared, scene commands actually drawn (jsdom has no real
 * canvas — the 2D context is stubbed and the test asserts the
 * draw calls the scene commands produce, never pixels),
 * search jump + inspector + table sync (D-83), archived layer
 * toggle, keyboard zoom (D-90), click pick via hit-test,
 * Field read view (D-85), degenerate states (D-89), and the
 * staleness announcement with explicit reload (D-91).
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { addMember } from "../../lib/memberships";
import { worldToScreen } from "../../lib/map-geometry";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import { fabricatedPoint } from "../../lib/__tests__/map-data-helpers";
import DatasetWorkspacePage from "../../app/projects/[projectId]/datasets/[datasetId]/page";
import MapCanvas, {
  normalizeWheelDeltaPx,
} from "../../components/MapCanvas";
import MapPanel from "../../components/MapPanel";
import { buildMapScene } from "../../lib/map-scene";
import { DEFAULT_MAP_LAYERS } from "../../lib/map-types";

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

/** Recorded 2D-context calls for the current test. */
interface DrawCalls {
  arcs: number;
  rects: number;
  texts: string[];
  fills: number;
  strokes: number;
}

let drawCalls: DrawCalls;

/**
 * Stub the canvas 2D context honestly: jsdom cannot rasterize,
 * so the stub records the draw calls the renderer issues for
 * the scene commands (batched arcs/rects, label texts) — the
 * assertion target is "the scene was drawn", not pixels.
 */
function stubCanvasContext() {
  drawCalls = { arcs: 0, rects: 0, texts: [], fills: 0, strokes: 0 };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textBaseline: "middle",
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(() => {
      drawCalls.arcs += 1;
    }),
    rect: vi.fn(() => {
      drawCalls.rects += 1;
    }),
    fill: vi.fn(() => {
      drawCalls.fills += 1;
    }),
    stroke: vi.fn(() => {
      drawCalls.strokes += 1;
    }),
    fillText: vi.fn((text: string) => {
      drawCalls.texts.push(text);
    }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    (() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  );
}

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
  const a1 = await makePoint(db, project.id, dataset.id, "A1", {
    description: "control point",
  });
  const a2 = await makePoint(db, project.id, dataset.id, "A2", {
    easting: 500100,
  });
  return { project, dataset, points: [a1, a2] };
}

async function selectWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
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

beforeEach(() => {
  stubCanvasContext();
  // Panels live behind workspace tabs now; the workspace opens on
  // the tab named by the URL hash.
  window.location.hash = "#map";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Map panel on the workspace (P-04, §6.4)", () => {
  it("declares context and counts and draws the scene commands", async () => {
    const { project, dataset } = await seedWorkspace();
    await db.points.add(
      fabricatedPoint(dataset.id, { code: "OLD-1", status: "archived" }),
    );
    renderWorkspace(project.id, dataset.id);

    // Context bar: CRS, units, snapshot version, counts (§4.1).
    await screen.findByText(/CRS: EPSG:22992 · Units: metres/, undefined, { timeout: 5000 });
    expect(screen.getByText(/2 active in layer/)).toBeTruthy();
    expect(screen.getByText(/1 archived hidden by layer/)).toBeTruthy();

    // The canvas is labelled for assistive tech (D-90) and the
    // scene was drawn: point arcs, code labels, north arrow.
    const canvas = screen.getByRole("application", { name: /Map of 2 active/ });
    expect(canvas).toBeTruthy();
    await waitFor(() => {
      expect(drawCalls.arcs).toBeGreaterThanOrEqual(2);
    });
    expect(drawCalls.texts).toContain("A1");
    expect(drawCalls.texts).toContain("A2");
    expect(drawCalls.texts).toContain("N");
    // Archived layer off: no hollow squares, no OLD-1 label.
    expect(drawCalls.rects).toBe(0);
    expect(drawCalls.texts).not.toContain("OLD-1");
  });

  it("archived layer toggle draws hollow squares and updates counts", async () => {
    const { project, dataset } = await seedWorkspace();
    await db.points.add(
      fabricatedPoint(dataset.id, {
        code: "OLD-1",
        status: "archived",
        easting: 500050,
        northing: 1000010,
      }),
    );
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/1 archived hidden by layer/, undefined, { timeout: 5000 });

    fireEvent.click(
      screen.getByLabelText("Show archived points on map"),
    );
    await screen.findByText(/1 archived in layer/, undefined, { timeout: 5000 });
    await waitFor(() => {
      expect(drawCalls.rects).toBeGreaterThanOrEqual(1);
      expect(drawCalls.texts).toContain("OLD-1");
    });
  });

  it("search jumps, inspects, and syncs the table selection (D-83)", async () => {
    const { project, dataset, points } = await seedWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/2 active in layer/, undefined, { timeout: 5000 });

    fireEvent.change(
      screen.getByLabelText("Search map by point code"),
      { target: { value: "a2" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Jump to point" }));

    await screen.findByLabelText("Map point inspector", undefined, { timeout: 5000 });
    expect(screen.getByText("Point A2")).toBeTruthy();
    expect(useSurvemStore.getState().selectedPointId).toBe(points[1].id);
    // The table row carries the shared selection highlight (the
    // table is on the Overview tab; selection is shared state).
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    const row = (await screen.findByText("A2")).closest("tr");
    expect(row?.className).toContain("bg-neutral-800");
    fireEvent.click(screen.getByRole("tab", { name: "Map" }));

    // Absent code: explicit answer, inspector untouched.
    fireEvent.change(
      screen.getByLabelText("Search map by point code"),
      { target: { value: "NOPE" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Jump to point" }));
    await screen.findByText(/No point with code "NOPE"/, undefined, { timeout: 5000 });
    expect(screen.getByText("Point A2")).toBeTruthy();
  });

  it("click pick selects via hit-test; empty click clears; keyboard zooms (D-90)", async () => {
    const { project, dataset, points } = await seedWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/2 active in layer/, undefined, { timeout: 5000 });
    const canvas = screen.getByRole("application", { name: /Map of/ });

    const state = useSurvemStore.getState();
    const view = state.mapView;
    expect(view).not.toBeNull();
    const screenPos = worldToScreen(
      view as NonNullable<typeof view>,
      { width: 800, height: 420 },
      points[0].easting,
      points[0].northing,
    );
    fireEvent.pointerDown(canvas, {
      pointerId: 1,
      clientX: screenPos.x,
      clientY: screenPos.y,
    });
    fireEvent.pointerUp(canvas, {
      pointerId: 1,
      clientX: screenPos.x,
      clientY: screenPos.y,
    });
    await screen.findByText("Point A1", undefined, { timeout: 5000 });
    expect(useSurvemStore.getState().selectedPointId).toBe(points[0].id);

    // Keyboard zoom changes the lens scale.
    const scaleBefore = useSurvemStore.getState().mapView?.scale ?? 0;
    fireEvent.keyDown(canvas, { key: "+" });
    expect(useSurvemStore.getState().mapView?.scale).toBeGreaterThan(
      scaleBefore,
    );

    // Click on empty space clears selection and inspector.
    fireEvent.pointerDown(canvas, {
      pointerId: 2,
      clientX: 5,
      clientY: 5,
    });
    fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 5, clientY: 5 });
    await waitFor(() => {
      expect(useSurvemStore.getState().selectedPointId).toBeNull();
    });
    expect(screen.queryByLabelText("Map point inspector")).toBeNull();
  });

  it("announces staleness after a same-workspace edit and reloads explicitly (D-91)", async () => {
    const { project, dataset } = await seedWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/2 active in layer/, undefined, { timeout: 5000 });

    // Add a point through the store (same workspace mutation):
    // the dataset version moves past the snapshot.
    await useSurvemStore.getState().createPoint({
      code: "A3",
      easting: 500200,
      northing: 1000000,
      elevation: null,
      heightKind: "unknown",
      origin: "manual",
    });
    await screen.findByText(/The data changed since this snapshot/, undefined, { timeout: 5000 });
    // Still showing the snapshot's counts — no silent update.
    expect(screen.getByText(/2 active in layer/)).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Reload map snapshot" }),
    );
    await screen.findByText(/3 active in layer/, undefined, { timeout: 5000 });
    expect(
      screen.queryByText(/The data changed since this snapshot/),
    ).toBeNull();
  });
});

describe("Map panel gates and degenerate states (P-04, D-85/D-89)", () => {
  it("Field sees and uses the map read surface (D-85)", async () => {
    const { project, dataset } = await seedWorkspace();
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
    render(<MapPanel />);

    await screen.findByText(/2 active in layer/, undefined, { timeout: 5000 });
    fireEvent.change(
      screen.getByLabelText("Search map by point code"),
      { target: { value: "A1" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Jump to point" }));
    await screen.findByText("Point A1", undefined, { timeout: 5000 });
    expect(screen.getByText("control point")).toBeTruthy();
  });

  it("empty dataset and all-archived-hidden are declared states (D-89)", async () => {
    useSurvemStore.getState().setActingUserId("local-user");
    const project = await makeProject(db, "Empty Project");
    const dataset = await makeDataset(
      db,
      project.id,
      "Empty DS",
      "field",
      TEST_CRS,
    );
    await selectWorkspace(project.id, dataset.id);
    const { unmount } = render(<MapPanel />);
    await screen.findByText("No points in this dataset yet.", undefined, { timeout: 5000 });
    expect(screen.getByText(/0 active in layer/)).toBeTruthy();
    unmount();

    // All points archived, layer off: explained, not blank.
    await db.points.add(
      fabricatedPoint(dataset.id, { code: "OLD-9", status: "archived" }),
    );
    useSurvemStore.getState().clearMap();
    render(<MapPanel />);
    await screen.findByText(/All 1 point\(s\) are archived/, undefined, { timeout: 5000 });
  });
});

