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
import { formatDateTime } from "../lib/i18n";
import { COGO_FN_SHORT_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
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
  const { t } = useT();
  return (
    <>
      <p className="mt-1 text-sm">
        {t("cogo.eastingValue", {
          value: displayRounded(point.easting, 3, fullPrecision),
        })}
      </p>
      <p className="mt-1 text-sm">
        {t("cogo.northingValue", {
          value: displayRounded(point.northing, 3, fullPrecision),
        })}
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
  const { t } = useT();
  switch (result.function) {
    case "inverse": {
      const out = asInverse(result.outputs);
      if (out === null) return <p className="text-sm">{t("cogo.noOutputs")}</p>;
      return (
        <>
          <p className="mt-1 text-sm">
            {t("cogo.horizontalDistance", {
              value: displayRounded(out.distance, 3, fullPrecision),
            })}
          </p>
          <p className="mt-1 text-sm">
            {t("cogo.azimuthValue", {
              value: displayAzimuth(out.azimuth, fullPrecision),
            })}
          </p>
          {out.deltaH !== undefined && (
            <p className="mt-1 text-sm">
              {t("cogo.verticalDifference", {
                value: displayRounded(out.deltaH, 3, fullPrecision),
              })}
            </p>
          )}
          {out.distance3d !== undefined && (
            <p className="mt-1 text-sm">
              {t("cogo.distance3d", {
                value: displayRounded(out.distance3d, 3, fullPrecision),
              })}
            </p>
          )}
        </>
      );
    }
    case "forward":
    case "bearingBearing":
    case "offset": {
      if (!isCogoPoint(result.outputs)) {
        return <p className="text-sm">{t("cogo.noOutputs")}</p>;
      }
      return (
        <CoordinateRows point={result.outputs} fullPrecision={fullPrecision} />
      );
    }
    case "angle": {
      const out = asAngle(result.outputs);
      if (out === null) return <p className="text-sm">{t("cogo.noOutputs")}</p>;
      return (
        <p className="mt-1 text-sm">
          {t("cogo.angleValue", {
            value: displayAzimuth(out.angle, fullPrecision),
          })}
        </p>
      );
    }
    case "distanceDistance": {
      const out = asDistanceDistance(result.outputs);
      if (out === null) return <p className="text-sm">{t("cogo.noOutputs")}</p>;
      return (
        <>
          <p className="mt-1 text-sm">
            {t(
              out.solutions.length === 1
                ? "cogo.solutionsOne"
                : "cogo.solutionsMany",
              { count: out.solutions.length },
            )}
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
                className="me-2"
              />
              {t("cogo.solutionN", {
                n: index + 1,
                easting: displayRounded(solution.easting, 3, fullPrecision),
                northing: displayRounded(solution.northing, 3, fullPrecision),
              })}
            </label>
          ))}
        </>
      );
    }
    case "polygon": {
      const out = asPolygon(result.outputs);
      if (out === null) return <p className="text-sm">{t("cogo.noOutputs")}</p>;
      return (
        <>
          <p className="mt-1 text-sm">
            {t("cogo.areaValue", {
              value: displayRounded(out.area, 3, fullPrecision),
            })}
          </p>
          <p className="mt-1 text-sm">
            {t("cogo.perimeterValue", {
              value: displayRounded(out.perimeter, 3, fullPrecision),
            })}
          </p>
          <p className="mt-1 text-sm">{t("cogo.centroid")}</p>
          <div className="ms-3">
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
  const { t, locale } = useT();
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h3 className="text-lg font-semibold">
        {t("cogo.resultTitle", { fn: t(COGO_FN_SHORT_KEYS[result.function]) })}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t("cogo.resultMeta", {
          crs: result.crs,
          version: result.datasetVersion,
          distanceUnit: t("cogo.unit.metres"),
          angleUnit: t("cogo.unit.degrees"),
          time: formatDateTime(locale, result.computedAt),
        })}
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
          className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm disabled:opacity-50"
          onClick={onUseAsFrom}
        >
          {t("cogo.useAsFrom")}
        </button>
      )}
      <p className="mt-2 text-sm text-neutral-400">
        {t("cogo.roundingNote")}
      </p>
      <button
        type="button"
        className="mt-1 text-sm text-sky-400 underline"
        onClick={onTogglePrecision}
      >
        {fullPrecision ? t("cogo.showRounded") : t("cogo.showFull")}
      </button>

      {savable && (
        <div className="mt-4 border-t border-neutral-700 pt-3">
          <h4 className="font-semibold">{t("cogo.saveDerivedTitle")}</h4>
          {!canSave && (
            <p className="mt-1 text-sm text-neutral-400">
              {t("cogo.saveRoleNote")}
            </p>
          )}
          {canSave && saveFrozen && (
            <p className="mt-1 text-sm text-neutral-400">
              {t("cogo.saveFrozenNote")}
            </p>
          )}
          {canSave && !saveFrozen && savedPoint === null && (
            <>
              <label
                htmlFor="cogo-save-code"
                className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
              >
                {t("cogo.derivedCode")}
              </label>
              <input
                id="cogo-save-code"
                type="text"
                dir="ltr"
                value={saveCode}
                disabled={saving}
                autoComplete="off"
                onChange={(event) => onSaveCodeChange(event.target.value)}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
              />
              <label
                htmlFor="cogo-save-description"
                className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
              >
                {t("cogo.derivedDescription")}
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
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
              />
              <button
                type="button"
                className="mt-3 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
                disabled={saving}
                onClick={onSave}
              >
                {t("cogo.saveDerived")}
              </button>
            </>
          )}
          {savedPoint !== null && (
            <p className="mt-2 text-sm text-green-400">
              {t("cogo.savedAs", { code: savedPoint.code })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
