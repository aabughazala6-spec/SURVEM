/**
 * Basemap UI tests — SURVEM-PS-19 (FR-01/FR-02, D-254/D-260).
 * Default off with zero tile requests, privacy disclosure
 * before first enable, absent key = named unavailable (never
 * keyless), Egypt 1907 blocked by name.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MapCanvas from "../MapCanvas";
import { buildMapScene } from "../../lib/map-scene";
import { DEFAULT_MAP_LAYERS } from "../../lib/map-types";

const ANNOUNCEMENTS = {
  centre: (coords: string) => `Centre ${coords}`,
  fitted: "Fitted",
  cleared: "Cleared",
  roleDescription: "map",
  contextUnavailable: "Canvas unavailable",
};

function canvasElement(
  crsId: string | null,
  datasetId = "d1",
  scale = 0.2,
) {
  const view = { centerEasting: 330000, centerNorthing: 3324000, scale };
  const scene = buildMapScene({
    snapshot: {
      datasetId: "d1",
      datasetVersion: 1,
      crs: null,
      points: [
        {
          id: "p1",
          code: "P1",
          easting: 330000,
          northing: 3324000,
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
  return (
    <MapCanvas
      scene={scene}
      view={view}
      size={{ width: 800, height: 420 }}
      limits={{ minScale: 0.001, maxScale: 1000 }}
      ariaLabel="Map"
      announcements={ANNOUNCEMENTS}
      units="metres"
      onViewChange={vi.fn()}
      onPick={vi.fn()}
      onCursor={vi.fn()}
      onSizeChange={vi.fn()}
      onFit={vi.fn()}
      onClearSelection={vi.fn()}
      basemapCrsId={crsId}
      basemapDatasetId={datasetId}
    />
  );
}

function renderCanvas(crsId: string | null) {
  return render(canvasElement(crsId));
}

/** Controllable Image stub: records every tile request. */
class StubImage {
  static instances: StubImage[] = [];
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 256;
  naturalHeight = 256;
  srcValue = "";
  settled = false;
  set src(value: string) {
    this.srcValue = value;
    StubImage.instances.push(this);
  }
  get src() {
    return this.srcValue;
  }
  load() {
    this.settled = true;
    this.onload?.();
  }
  fail() {
    this.settled = true;
    this.onerror?.();
  }
  zoom(): number {
    const match = /\/tile\/(\d+)\//.exec(this.srcValue);
    return match === null ? -1 : Number(match[1]);
  }
}

function stubImages() {
  StubImage.instances = [];
  vi.stubGlobal("Image", StubImage);
}

function enableWithAckAndKey() {
  window.localStorage.setItem("survem.basemap.privacyAck", "1");
  process.env.NEXT_PUBLIC_ESRI_API_KEY = "TESTKEY";
  fireEvent.click(screen.getByLabelText(/Esri basemap/));
}

describe("basemap controls (PS-19)", () => {
  afterEach(() => cleanup());
  beforeEach(() => {
    window.localStorage.clear();
    delete process.env.NEXT_PUBLIC_ESRI_API_KEY;
  });

  it("default off; first toggle shows privacy disclosure, no tiles requested", () => {
    const imageSpy = vi.fn();
    vi.stubGlobal(
      "Image",
      class {
        set src(_value: string) {
          imageSpy();
        }
      },
    );
    renderCanvas("EPSG:32636");
    const toggle = screen.getByLabelText(/Esri basemap/);
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    expect(screen.getByText(/Before the basemap turns on/)).toBeTruthy();
    expect(imageSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("confirming with no API key declares unavailable, never keyless", () => {
    renderCanvas("EPSG:32636");
    fireEvent.click(screen.getByLabelText(/Esri basemap/));
    fireEvent.click(screen.getByText(/I understand/));
    expect(screen.getByText(/no Esri API key is configured/)).toBeTruthy();
  });

  it("Egypt 1907 is blocked by name after confirm", () => {
    renderCanvas("EPSG:22992");
    fireEvent.click(screen.getByLabelText(/Esri basemap/));
    fireEvent.click(screen.getByText(/I understand/));
    expect(screen.getByText(/blocked on Egypt 1907/)).toBeTruthy();
  });

  it("B1: switching dataset derives OFF in render, no tile leak", () => {
    stubImages();
    window.localStorage.setItem("survem.basemap.privacyAck", "1");
    process.env.NEXT_PUBLIC_ESRI_API_KEY = "TESTKEY";
    const { rerender } = render(canvasElement("EPSG:32636", "d1"));
    fireEvent.click(screen.getByLabelText(/Esri basemap/));
    const requestedForD1 = StubImage.instances.length;
    expect(requestedForD1).toBeGreaterThan(0);
    rerender(canvasElement("EPSG:32636", "d2"));
    expect(
      (screen.getByLabelText(/Esri basemap/) as HTMLInputElement).checked,
    ).toBe(false);
    expect(StubImage.instances.length).toBe(requestedForD1);
    vi.unstubAllGlobals();
  });

  it("M1/m7: disclosure always reachable, Escape dismisses, ack revocable", () => {
    renderCanvas("EPSG:32636");
    fireEvent.click(screen.getByText("Privacy"));
    expect(screen.getByText(/Before the basemap turns on/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByText(/Before the basemap turns on/)).toBeNull();
    // Confirm once (no key: named unavailable), then withdraw.
    fireEvent.click(screen.getByLabelText(/Esri basemap/));
    fireEvent.click(screen.getByText(/I understand/));
    expect(screen.getByText(/no Esri API key is configured/)).toBeTruthy();
    fireEvent.click(screen.getByText("Privacy"));
    fireEvent.click(screen.getByText(/Withdraw acknowledgement/));
    expect(
      (screen.getByLabelText(/Esri basemap/) as HTMLInputElement).checked,
    ).toBe(false);
    // Next enable asks again.
    fireEvent.click(screen.getByLabelText(/Esri basemap/));
    expect(screen.getByText(/Before the basemap turns on/)).toBeTruthy();
  });

  it("M3: tile 404 falls back to the parent zoom tile", () => {
    stubImages();
    renderCanvas("EPSG:32636");
    enableWithAckAndKey();
    const firstZoom = StubImage.instances[0].zoom();
    expect(firstZoom).toBeGreaterThan(0);
    act(() => {
      for (const image of [...StubImage.instances]) image.fail();
    });
    const parents = StubImage.instances.filter(
      (image) => !image.settled,
    );
    expect(parents.length).toBeGreaterThan(0);
    expect(parents.every((image) => image.zoom() === firstZoom - 1)).toBe(
      true,
    );
    act(() => {
      for (const image of parents) image.load();
    });
    expect(screen.getByText(/Powered by Esri/)).toBeTruthy();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("M3: declared maximum zoom is surfaced", () => {
    stubImages();
    window.localStorage.setItem("survem.basemap.privacyAck", "1");
    process.env.NEXT_PUBLIC_ESRI_API_KEY = "TESTKEY";
    render(canvasElement("EPSG:32636", "d1", 1000));
    fireEvent.click(screen.getByLabelText(/Esri basemap/));
    expect(screen.getByText(/Maximum basemap zoom reached/)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("m6: one tile chain failing is partial-error, not full error", () => {
    stubImages();
    renderCanvas("EPSG:32636");
    enableWithAckAndKey();
    act(() => {
      for (const image of [...StubImage.instances]) image.fail();
    });
    // Load every parent except one; keep failing that chain.
    const parents = StubImage.instances.filter((image) => !image.settled);
    act(() => {
      parents.slice(1).forEach((image) => image.load());
      parents[0].fail();
    });
    for (let round = 0; round < 25; round += 1) {
      const pending = StubImage.instances.filter(
        (image) => !image.settled,
      );
      if (pending.length === 0) break;
      act(() => {
        for (const image of pending) image.fail();
      });
    }
    expect(screen.getByText(/Some basemap tiles could not be loaded/))
      .toBeTruthy();
    expect(screen.getByText(/Powered by Esri/)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("M4: hung tiles time out to error and retry re-requests", () => {
    vi.useFakeTimers();
    try {
      stubImages();
      renderCanvas("EPSG:32636");
      enableWithAckAndKey();
      expect(StubImage.instances.length).toBeGreaterThan(0);
      // Never settle: each timeout descends one zoom level
      // until the declared floor fails into the error state.
      for (let round = 0; round < 25; round += 1) {
        act(() => {
          vi.advanceTimersByTime(16_000);
        });
        if (screen.queryByText(/Retry tiles/) !== null) break;
      }
      expect(screen.getByText(/could not be loaded/)).toBeTruthy();
      const beforeRetry = StubImage.instances.length;
      fireEvent.click(screen.getByText(/Retry tiles/));
      expect(StubImage.instances.length).toBeGreaterThan(beforeRetry);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
