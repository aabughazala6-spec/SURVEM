/**
 * COGO result view — SURVEM-PS-04 P-04 (§4.1, §5.4, §6.4).
 *
 * Shows a run result WITH its context (function, inputs, CRS,
 * dataset version at compute time, units), the outputs rounded for
 * display (§5.4: distances 3, azimuths 4, areas 3, coordinates 3
 * decimals), and — for the functions that produce a coordinate —
 * the save-as-derived-point form (§4.4). The full-precision values
 * are one toggle away (§6.4: "the full value shows on request").
 * Display only: the result itself is never stored (D-27).
 */

"use client";

import { formatAzimuth, roundForDisplay } from "../lib/cogo-angles";
import type {
  AngleOutput,
  CogoPoint,
  CogoResult,
  DistanceDistanceOutput,
  InverseOutput,
  PolygonOutput,
} from "../lib/cogo-types";
import type { SurveyPoint } from "../lib/types";

/**
 * A formatted number: rounded display, or the full value on request.
 * The rounded path goes through the P-02 formatters (azimuths
 * re-normalize after rounding, so 359.99999° shows as 0.0000, not
 * 360.0000); the full-precision path shows the raw stored value.
 */
function displayAzimuth(value: number, fullPrecision: boolean): string {
  return fullPrecision ? String(value) : formatAzimuth(value).toFixed(4);
}

function displayRounded(
  value: number,
  decimals: number,
  fullPrecision: boolean,
): string {
  return fullPrecision
    ? String(value)
    : roundForDisplay(value, decimals).toFixed(decimals);
}

function isCogoPoint(value: unknown): value is CogoPoint {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).easting === "number" &&
    typeof (value as Record<string, unknown>).northing === "number"
  );
}

function asInverse(value: unknown): InverseOutput | null {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as Record<string, unknown>).distance !== "number" ||
    typeof (value as Record<string, unknown>).azimuth !== "number"
  ) {
    return null;
  }
  return value as InverseOutput;
}

function asAngle(value: unknown): AngleOutput | null {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as Record<string, unknown>).angle !== "number"
  ) {
    return null;
  }
  return value as AngleOutput;
}

function asDistanceDistance(value: unknown): DistanceDistanceOutput | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !Array.isArray((value as Record<string, unknown>).solutions)
  ) {
    return null;
  }
  return value as DistanceDistanceOutput;
}

function asPolygon(value: unknown): PolygonOutput | null {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as Record<string, unknown>).area !== "number" ||
    typeof (value as Record<string, unknown>).perimeter !== "number" ||
    !isCogoPoint((value as Record<string, unknown>).centroid)
  ) {
    return null;
  }
  return value as PolygonOutput;
}

function CoordinateRows({
  point,
  fullPrecision,
}: {
  point: CogoPoint;
  fullPrecision: boolean;
}) {
  return (
    <>
      <p className="mt-1 text-sm">
        Easting:{" "}
        {displayRounded(point.easting, 3, fullPrecision)}{" "}
        m
      </p>
      <p className="mt-1 text-sm">
        Northing:{" "}
        {displayRounded(point.northing, 3, fullPrecision)}{" "}
        m
      </p>
    </>
  );
}

function Outputs({
  result,
  fullPrecision,
  solutionIndex,
  onSolutionChange,
}: {
  result: CogoResult;
  fullPrecision: boolean;
  solutionIndex: number;
  onSolutionChange: (index: number) => void;
}) {
  switch (result.function) {
    case "inverse": {
      const out = asInverse(result.outputs);
      if (out === null) return <p className="text-sm">No outputs.</p>;
      return (
        <>
          <p className="mt-1 text-sm">
            Horizontal distance:{" "}
            {displayRounded(out.distance, 3, fullPrecision)}{" "}
            m
          </p>
          <p className="mt-1 text-sm">
            Azimuth:{" "}
            {displayAzimuth(out.azimuth, fullPrecision)}°
          </p>
          {out.deltaH !== undefined && (
            <p className="mt-1 text-sm">
              Vertical difference:{" "}
              {displayRounded(out.deltaH, 3, fullPrecision)}{" "}
              m
            </p>
          )}
          {out.distance3d !== undefined && (
            <p className="mt-1 text-sm">
              3D distance:{" "}
              {displayRounded(out.distance3d, 3, fullPrecision)}{" "}
              m
            </p>
          )}
        </>
      );
    }
    case "forward":
    case "bearingBearing":
    case "offset": {
      if (!isCogoPoint(result.outputs)) {
        return <p className="text-sm">No outputs.</p>;
      }
      return (
        <CoordinateRows point={result.outputs} fullPrecision={fullPrecision} />
      );
    }
    case "angle": {
      const out = asAngle(result.outputs);
      if (out === null) return <p className="text-sm">No outputs.</p>;
      return (
        <p className="mt-1 text-sm">
          Angle: {displayAzimuth(out.angle, fullPrecision)}°
        </p>
      );
    }
    case "distanceDistance": {
      const out = asDistanceDistance(result.outputs);
      if (out === null) return <p className="text-sm">No outputs.</p>;
      return (
        <>
          <p className="mt-1 text-sm">
            {out.solutions.length} solution
            {out.solutions.length === 1 ? "" : "s"} — pick one to save:
          </p>
          {out.solutions.map((solution, index) => (
            <label
              key={index}
              className="mt-2 block rounded border border-neutral-700 p-2 text-sm"
            >
              <input
                type="radio"
                name="cogo-solution"
                checked={solutionIndex === index}
                onChange={() => onSolutionChange(index)}
                className="mr-2"
              />
              Solution {index + 1} — E{" "}
              {displayRounded(solution.easting, 3, fullPrecision)}
              , N{" "}
              {displayRounded(solution.northing, 3, fullPrecision)}{" "}
              m
            </label>
          ))}
        </>
      );
    }
    case "polygon": {
      const out = asPolygon(result.outputs);
      if (out === null) return <p className="text-sm">No outputs.</p>;
      return (
        <>
          <p className="mt-1 text-sm">
            Area: {displayRounded(out.area, 3, fullPrecision)} m²
          </p>
          <p className="mt-1 text-sm">
            Perimeter:{" "}
            {displayRounded(out.perimeter, 3, fullPrecision)}{" "}
            m
          </p>
          <p className="mt-1 text-sm">Centroid:</p>
          <div className="ml-3">
            <CoordinateRows
              point={out.centroid}
              fullPrecision={fullPrecision}
            />
          </div>
        </>
      );
    }
  }
}

export default function CogoResultView({
  result,
  fullPrecision,
  onTogglePrecision,
  solutionIndex,
  onSolutionChange,
  savable,
  canSave,
  saveFrozen,
  saveCode,
  saveDescription,
  onSaveCodeChange,
  onSaveDescriptionChange,
  onSave,
  saving,
  savedPoint,
  chainable,
  onUseAsFrom,
}: {
  result: CogoResult;
  fullPrecision: boolean;
  onTogglePrecision: () => void;
  solutionIndex: number;
  onSolutionChange: (index: number) => void;
  /** True when the function produces a coordinate to save (§4.4). */
  savable: boolean;
  /** True when the acting user may save (Admin/Engineer, D-31). */
  canSave: boolean;
  /** True while the project or dataset is archived (F-03/F-08). */
  saveFrozen: boolean;
  saveCode: string;
  saveDescription: string;
  onSaveCodeChange: (value: string) => void;
  onSaveDescriptionChange: (value: string) => void;
  onSave: () => void;
  saving: boolean;
  savedPoint: SurveyPoint | null;
  /** True when the result carries a coordinate to chain (§4.2). */
  chainable: boolean;
  /** Feed the result's coordinate into the next run as From. */
  onUseAsFrom: () => void;
}) {
  return (
    <div className="mt-4 rounded border border-neutral-700 p-3">
      <h3 className="text-lg font-semibold">Result — {result.function}</h3>
      <p className="mt-1 text-sm text-neutral-400">
        CRS {result.crs} • dataset v{result.datasetVersion} •{" "}
        {result.units.distance} / {result.units.angle} • computed{" "}
        {new Date(result.computedAt).toLocaleTimeString()}
      </p>
      <Outputs
        result={result}
        fullPrecision={fullPrecision}
        solutionIndex={solutionIndex}
        onSolutionChange={onSolutionChange}
      />
      {chainable && (
        <button
          type="button"
          className="mt-3 rounded border border-neutral-600 px-3 py-1 text-sm disabled:opacity-50"
          onClick={onUseAsFrom}
        >
          Use this coordinate as the From point for the next
          calculation (§4.2)
        </button>
      )}
      <p className="mt-2 text-sm text-neutral-400">
        Displayed values are rounded (distances 3, azimuths 4, areas 3,
        coordinates 3 decimals — §5.4); stored values keep full
        precision.
      </p>
      <button
        type="button"
        className="mt-1 text-sm text-sky-400 underline"
        onClick={onTogglePrecision}
      >
        {fullPrecision ? "Show rounded values" : "Show full precision"}
      </button>

      {savable && (
        <div className="mt-4 border-t border-neutral-700 pt-3">
          <h4 className="font-semibold">Save as derived point</h4>
          {!canSave && (
            <p className="mt-1 text-sm text-neutral-400">
              Only Admin or Engineer can save this result as a derived
              point — run only for your role (D-31).
            </p>
          )}
          {canSave && saveFrozen && (
            <p className="mt-1 text-sm text-neutral-400">
              Saving is frozen while the project or dataset is archived.
            </p>
          )}
          {canSave && !saveFrozen && savedPoint === null && (
            <>
              <label
                htmlFor="cogo-save-code"
                className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
              >
                Derived point code
              </label>
              <input
                id="cogo-save-code"
                type="text"
                value={saveCode}
                disabled={saving}
                autoComplete="off"
                onChange={(event) => onSaveCodeChange(event.target.value)}
                className="w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
              />
              <label
                htmlFor="cogo-save-description"
                className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
              >
                Derived point description
              </label>
              <input
                id="cogo-save-description"
                type="text"
                value={saveDescription}
                disabled={saving}
                autoComplete="off"
                onChange={(event) =>
                  onSaveDescriptionChange(event.target.value)
                }
                className="w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
              />
              <button
                type="button"
                className="mt-3 rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
                disabled={saving}
                onClick={onSave}
              >
                Save derived point
              </button>
            </>
          )}
          {savedPoint !== null && (
            <p className="mt-2 text-sm text-green-400">
              Saved as {savedPoint.code} (origin: derived) — the point
              shows in the table above.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
