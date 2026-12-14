/**
 * CRS panel — SURVEM-PS-09 P-05 (§6.4).
 *
 * Converted readout in the dataset workspace: dataset CRS
 * context and parameter validation status, target choice,
 * selected-point readout (original beside converted, every
 * value named by axis and unit, full §4.1 context), and manual
 * coordinate conversion. Egypt 1907 readout carries the
 * permanent unvalidated warning (D-99) — it cannot be hidden
 * or dismissed. There is no parameter editor, no validation
 * promotion, and no block override here (§6.4): parameters and
 * validation are code/document facts. Nothing in this panel
 * writes data (D-94) and nothing leaves the system from it;
 * converted files go through the Export panel (Admin/Engineer).
 */

"use client";

import { CRS_CATALOG, crsLabel } from "../lib/crs";
import {
  CRS_PARAMETER_SET_VERSION,
  EGYPT_1907_UNVALIDATED_WARNING,
  formatCrsValue,
} from "../lib/crs-definitions";
import type { CrsConversionContext, CrsCoordinate, CrsId } from "../lib/crs-types";
import { selectActiveDataset, useSurvemStore } from "../lib/store";

function axisLines(
  coordinate: CrsCoordinate,
  units: "metres" | "degrees",
): string[] {
  return coordinate.kind === "geographic"
    ? [
        `Longitude ${formatCrsValue(coordinate.longitude, units)}°`,
        `Latitude ${formatCrsValue(coordinate.latitude, units)}°`,
      ]
    : [
        `Easting ${formatCrsValue(coordinate.easting, units)} m`,
        `Northing ${formatCrsValue(coordinate.northing, units)} m`,
      ];
}

function ContextLine({ context }: { context: CrsConversionContext }) {
  return (
    <p className="mt-1 text-xs text-neutral-400">
      {context.sourceCrs} → {context.targetCrs} • parameters{" "}
      {context.parameterSetVersion} • {context.validationStatus}
      {context.identity
        ? " • same system — no conversion, parameters not applied"
        : ""}
      {context.datasetVersion !== undefined
        ? ` • dataset v${context.datasetVersion}`
        : ""}
    </p>
  );
}

function WarningLine({ warning }: { warning: string | null }) {
  if (warning === null) return null;
  return (
    <p
      role="note"
      className="mt-2 rounded border border-amber-900 bg-amber-950 px-2 py-1 text-amber-200"
    >
      Warning: {warning}
    </p>
  );
}

export default function CrsPanel() {
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const selectedPointId = useSurvemStore((s) => s.selectedPointId);
  const crsTarget = useSurvemStore((s) => s.crsTarget);
  const crsReadout = useSurvemStore((s) => s.crsReadout);
  const crsManualSource = useSurvemStore((s) => s.crsManualSource);
  const crsManualFirst = useSurvemStore((s) => s.crsManualFirst);
  const crsManualSecond = useSurvemStore((s) => s.crsManualSecond);
  const crsManualResult = useSurvemStore((s) => s.crsManualResult);
  const crsWorking = useSurvemStore((s) => s.crsWorking);
  const crsError = useSurvemStore((s) => s.crsError);
  const setCrsTarget = useSurvemStore((s) => s.setCrsTarget);
  const convertSelectedPointAction = useSurvemStore(
    (s) => s.convertSelectedPointAction,
  );
  const setCrsManualSource = useSurvemStore((s) => s.setCrsManualSource);
  const setCrsManualAxis = useSurvemStore((s) => s.setCrsManualAxis);
  const convertManualAction = useSurvemStore((s) => s.convertManualAction);

  const datasetCrs = dataset?.crs ?? null;
  // Identity Egypt→Egypt applies no parameters (P-08 m6):
  // the permanent unvalidated warning belongs to an actual
  // conversion touching Egypt 1907, not to same-system
  // readout, which the D-99 block also does not touch.
  const touchesEgypt =
    datasetCrs !== null &&
    datasetCrs.id !== crsTarget &&
    (datasetCrs.id === "EPSG:22992" || crsTarget === "EPSG:22992");
  // Stale readout (P-08 m1): selection/version moved since
  // the conversion — marked, never shown as current (§6.4).
  const readoutStale =
    crsReadout !== null &&
    (crsReadout.pointId !== selectedPointId ||
      (dataset !== null &&
        crsReadout.context.datasetVersion !== undefined &&
        dataset.version > crsReadout.context.datasetVersion));

  return (
    <section aria-label="CRS conversion">
      <h2 className="text-xl font-semibold">CRS conversion</h2>
      <p className="mt-1 text-sm text-neutral-400">
        Dataset CRS:{" "}
        {datasetCrs === null
          ? "not declared — coordinates cannot be converted until the dataset CRS is declared"
          : `${crsLabel(datasetCrs)}`}{" "}
        • parameters {CRS_PARAMETER_SET_VERSION}
      </p>
      {touchesEgypt && (
        <WarningLine warning={EGYPT_1907_UNVALIDATED_WARNING} />
      )}

      <div className="mt-4">
        <label htmlFor="crs-target" className="block text-sm text-neutral-300">
          Convert to CRS
        </label>
        <select
          id="crs-target"
          className="mt-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
          value={crsTarget}
          disabled={crsWorking}
          onChange={(event) => setCrsTarget(event.target.value as CrsId)}
        >
          {CRS_CATALOG.map((descriptor) => (
            <option key={descriptor.id} value={descriptor.id}>
              {crsLabel(descriptor)}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        className="mt-4 block rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={crsWorking || datasetCrs === null}
        onClick={() => void convertSelectedPointAction()}
      >
        Convert selected point
      </button>
      {selectedPointId === null && (
        <p className="mt-1 text-xs text-neutral-500">
          Select a point in the table or map first.
        </p>
      )}
      {crsWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          Converting…
        </p>
      )}
      {crsError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {crsError}
        </p>
      )}

      {crsReadout !== null && (
        <div className="mt-4 rounded border border-neutral-800 p-3 text-sm">
          <p className="font-medium">
            Point {crsReadout.code} — converted readout
            {readoutStale ? " (stale)" : ""}
          </p>
          {readoutStale && (
            <p role="note" className="mt-1 text-amber-300">
              Stale readout — the point, selection, or dataset
              changed since this conversion; convert again for
              current values.
            </p>
          )}
          <p className="mt-1 text-neutral-400">
            Original ({crsReadout.context.sourceCrs}):{" "}
            {axisLines(crsReadout.original, crsReadout.context.sourceUnits).join(" • ")}
          </p>
          <p className="mt-1 text-neutral-200">
            Converted ({crsReadout.context.targetCrs}):{" "}
            {axisLines(crsReadout.converted, crsReadout.context.targetUnits).join(" • ")}
          </p>
          <p className="mt-1 text-neutral-400">
            Elevation{" "}
            {crsReadout.elevation === null
              ? "not recorded"
              : `${crsReadout.elevation} m (${crsReadout.heightKind}, as recorded — not converted)`}
          </p>
          <ContextLine context={crsReadout.context} />
          <WarningLine warning={crsReadout.warning} />
        </div>
      )}

      <div className="mt-6">
        <h3 className="font-medium">Manual coordinate conversion</h3>
        <div className="mt-2">
          <label
            htmlFor="crs-manual-source"
            className="block text-sm text-neutral-300"
          >
            Manual source CRS
          </label>
          <select
            id="crs-manual-source"
            className="mt-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={crsManualSource}
            onChange={(event) =>
              setCrsManualSource(event.target.value as CrsId)
            }
          >
            {CRS_CATALOG.map((descriptor) => (
              <option key={descriptor.id} value={descriptor.id}>
                {crsLabel(descriptor)}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-2 flex gap-3">
          <div>
            <label
              htmlFor="crs-manual-first"
              className="block text-sm text-neutral-300"
            >
              {crsManualSource === "EPSG:4326" ? "Longitude" : "Easting"}
            </label>
            <input
              id="crs-manual-first"
              type="text"
              inputMode="decimal"
              className="mt-1 w-40 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
              value={crsManualFirst}
              onChange={(event) => setCrsManualAxis("first", event.target.value)}
            />
          </div>
          <div>
            <label
              htmlFor="crs-manual-second"
              className="block text-sm text-neutral-300"
            >
              {crsManualSource === "EPSG:4326" ? "Latitude" : "Northing"}
            </label>
            <input
              id="crs-manual-second"
              type="text"
              inputMode="decimal"
              className="mt-1 w-40 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
              value={crsManualSecond}
              onChange={(event) =>
                setCrsManualAxis("second", event.target.value)
              }
            />
          </div>
        </div>
        <button
          type="button"
          className="mt-3 block rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={crsWorking}
          onClick={() => convertManualAction()}
        >
          Convert manual coordinate
        </button>
        {crsManualResult !== null && (
          <div className="mt-4 rounded border border-neutral-800 p-3 text-sm">
            <p className="text-neutral-400">
              Original ({crsManualResult.context.sourceCrs}):{" "}
              {axisLines(
                crsManualResult.original,
                crsManualResult.context.sourceUnits,
              ).join(" • ")}
            </p>
            <p className="mt-1 text-neutral-200">
              Converted ({crsManualResult.context.targetCrs}):{" "}
              {axisLines(
                crsManualResult.converted,
                crsManualResult.context.targetUnits,
              ).join(" • ")}
            </p>
            <ContextLine context={crsManualResult.context} />
            <WarningLine warning={crsManualResult.warning} />
          </div>
        )}
      </div>
    </section>
  );
}
