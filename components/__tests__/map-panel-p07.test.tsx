/**
 * Map panel P-07 fix tests (M3/m3/m4/m8) — split from
 * map-panel.test.tsx by the 500-line rule. Same jsdom canvas
 * stub discipline: draw calls asserted, never pixels.
 */
import "./ui-setup";
import { resolvedParams } from "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { translatorFor } from "../../lib/i18n";
import { worldToScreen } from "../../lib/map-geometry";
import { buildMapScene } from "../../lib/map-scene";
import { DEFAULT_MAP_LAYERS } from "../../lib/map-types";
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

// PS-11 P-07 m1/m5: announcements are required dictionary text.
const enT = translatorFor("en");
const ANNOUNCEMENTS = {
  centre: (coords: string) => enT("map.announceCentre", { coords }),
  fitted: enT("map.announceFitted"),
  cleared: enT("map.announceCleared"),
  roleDescription: enT("map.roleDescription"),
  contextUnavailable: enT("map.contextUnavailable"),
};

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

function stubCanvasContext() {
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
    arc: vi.fn(),
    rect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    (() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  );
}

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(db, project.id, "Field A", "field", TEST_CRS);
  const a1 = await makePoint(db, project.id, dataset.id, "A1", {
    description: "control point",
  });
  const a2 = await makePoint(db, project.id, dataset.id, "A2", {
    easting: 500100,
  });
  return { project, dataset, points: [a1, a2] };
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

describe("Map panel — P-07 fixes (M3/m3/m4/m8)", () => {
  it("counts say in-layer vs in-view honestly (m4)", async () => {
    const { project, dataset } = await seedWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/2 active in layer \(2 in view, 0 outside view\)/, undefined, { timeout: 5000 });
  });

  it("30 coincident: card declares 20 of 30 others, way back kept (M3)", async () => {
    const { project, dataset, points } = await seedWorkspace();
    const coincident = Array.from({ length: 30 }, (_, i) =>
      fabricatedPoint(dataset.id, {
        code: `C${String(i).padStart(2, "0")}`,
        easting: points[0].easting,
        northing: points[0].northing,
      }),
    );
    await db.points.bulkAdd(coincident);
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/32 active in layer/, undefined, { timeout: 5000 });
    const canvas = screen.getByRole("application", { name: /Map of/ });
    const view = useSurvemStore.getState().mapView;
    expect(view).not.toBeNull();
    const pos = worldToScreen(
      view as NonNullable<typeof view>,
      { width: 800, height: 420 },
      points[0].easting,
      points[0].northing,
    );
    fireEvent.pointerDown(canvas, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: pos.x,
      clientY: pos.y,
    });
    fireEvent.pointerUp(canvas, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: pos.x,
      clientY: pos.y,
    });
    // A1 + 30 coincident = 31 candidates, 30 others, 20 listed.
    await screen.findByText(/Showing 20 of 30 other displayed points/, undefined, { timeout: 5000 });
    expect(screen.getByText("Point A1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Inspect C00" }));
    await screen.findByText("Point C00", undefined, { timeout: 5000 });
    expect(
      screen.getByText(/Showing 20 of 30 other displayed points/),
    ).toBeTruthy();
    // Way back to the original winner.
    fireEvent.click(screen.getByRole("button", { name: "Inspect A1" }));
    await screen.findByText("Point A1", undefined, { timeout: 5000 });
  });

  it("focus return checks freshness for external changes (m3)", async () => {
    const { project, dataset } = await seedWorkspace();
    renderWorkspace(project.id, dataset.id);
    await screen.findByText(/2 active in layer/, undefined, { timeout: 5000 });
    // External change behind the panel's back (another tab):
    // direct record + version move, store dataset untouched.
    await db.points.add(
      fabricatedPoint(dataset.id, { code: "EXT-1", easting: 500300 }),
    );
    const stored = await db.datasets.get(dataset.id);
    if (stored) {
      await db.datasets.put({ ...stored, version: stored.version + 1 });
    }
    fireEvent.focus(window);
    await screen.findByText(/The data changed since this snapshot/, undefined, { timeout: 5000 });
    // Drawing still holds the snapshot until explicit reload.
    expect(screen.getByText(/2 active in layer/)).toBeTruthy();
  });

  it("canvas edges: right button ignored, wheel lines normalised, keyboard announces (m8)", async () => {
    const onPick = vi.fn();
    const onViewChange = vi.fn();
    const view = { centerEasting: 0, centerNorthing: 0, scale: 1 };
    const scene = buildMapScene({
      snapshot: {
        datasetId: "d1",
        datasetVersion: 1,
        crs: null,
        points: [
          {
            id: "p1",
            code: "P1",
            easting: 0,
            northing: 0,
            elevation: null,
            heightKind: "unknown",
            origin: "manual",
            status: "active",
          },
        ],
      },
      view,
      layers: DEFAULT_MAP_LAYERS,
      size: { width: 800, height: 420 },
      selectedPointId: null,
    });
    render(
      <MapCanvas
        scene={scene}
        view={view}
        size={{ width: 800, height: 420 }}
        limits={{ minScale: 0.01, maxScale: 1000 }}
        ariaLabel="Map of 1 active points in view"
        announcements={ANNOUNCEMENTS}
        units="metres"
        onViewChange={onViewChange}
        onPick={onPick}
        onCursor={vi.fn()}
        onSizeChange={vi.fn()}
        onFit={vi.fn()}
        onClearSelection={vi.fn()}
      />,
    );
    const canvas = screen.getByRole("application", { name: /Map of 1/ });
    // Right-button press/release never picks.
    fireEvent.pointerDown(canvas, {
      pointerId: 1,
      pointerType: "mouse",
      button: 2,
      clientX: 400,
      clientY: 210,
    });
    fireEvent.pointerUp(canvas, {
      pointerId: 1,
      pointerType: "mouse",
      button: 2,
      clientX: 400,
      clientY: 210,
    });
    expect(onPick).not.toHaveBeenCalled();
    // Wheel deltaMode normalisation (Firefox lines, page).
    expect(normalizeWheelDeltaPx(3, 1, 420)).toBe(48);
    expect(normalizeWheelDeltaPx(1, 2, 420)).toBe(420);
    expect(normalizeWheelDeltaPx(120, 0, 420)).toBe(120);
    // Keyboard pan announces the new centre in a live region.
    fireEvent.keyDown(canvas, { key: "ArrowRight" });
    expect(onViewChange).toHaveBeenCalled();
    await screen.findByText(/Map centre E 50\.000 · N 0\.000/);
  });

  it("null 2D context is a declared, retryable error state (m8)", async () => {
    vi.restoreAllMocks();
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(
        (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext,
      );
    const view = { centerEasting: 0, centerNorthing: 0, scale: 1 };
    const scene = buildMapScene({
      snapshot: {
        datasetId: "d1",
        datasetVersion: 1,
        crs: null,
        points: [],
      },
      view,
      layers: DEFAULT_MAP_LAYERS,
      size: { width: 800, height: 420 },
      selectedPointId: null,
    });
    const props = {
      scene,
      view,
      size: { width: 800, height: 420 },
      limits: { minScale: 0.01, maxScale: 1000 },
      ariaLabel: "Map of 0 active points in view",
      announcements: ANNOUNCEMENTS,
      units: "metres" as const,
      onViewChange: vi.fn(),
      onPick: vi.fn(),
      onCursor: vi.fn(),
      onSizeChange: vi.fn(),
      onFit: vi.fn(),
      onClearSelection: vi.fn(),
    };
    const { rerender } = render(<MapCanvas {...props} />);
    await screen.findByText(/Map drawing is unavailable/);
    // Retry on scene/size change: context now available.
    stubCanvasContext();
    rerender(
      <MapCanvas {...props} size={{ width: 801, height: 420 }} />,
    );
    await waitFor(() => {
      expect(screen.queryByText(/Map drawing is unavailable/)).toBeNull();
    });
    getContext.mockRestore();
  });
});
