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
import type { TranslateFn } from "../lib/i18n";
import {
  HEIGHT_KIND_RAW_KEYS,
  VALIDATION_STATUS_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { selectActiveDataset, useSurvemStore } from "../lib/store";

function axisLines(
  t: TranslateFn,
  coordinate: CrsCoordinate,
  units: "metres" | "degrees",
): string[] {
  return coordinate.kind === "geographic"
    ? [
        t("crs.axisLongitude", {
          value: formatCrsValue(coordinate.longitude, units),
        }),
        t("crs.axisLatitude", {
          value: formatCrsValue(coordinate.latitude, units),
        }),
      ]
    : [
        t("crs.axisEasting", {
          value: formatCrsValue(coordinate.easting, units),
        }),
        t("crs.axisNorthing", {
          value: formatCrsValue(coordinate.northing, units),
        }),
      ];
}

function ContextLine({ context }: { context: CrsConversionContext }) {
  const { t } = useT();
  return (
    <p className="mt-1 text-xs text-neutral-400">
      {t("crs.contextLine", {
        source: context.sourceCrs,
        target: context.targetCrs,
        version: context.parameterSetVersion,
        status: t(VALIDATION_STATUS_KEYS[context.validationStatus]),
        identity: context.identity ? t("crs.contextIdentity") : "",
        dataset:
          context.datasetVersion !== undefined
            ? t("crs.contextDataset", { version: context.datasetVersion })
            : "",
      })}
    </p>
  );
}

function WarningLine({ warning }: { warning: string | null }) {
  const { t } = useT();
  if (warning === null) return null;
  return (
    <p
      role="note"
      className="mt-2 rounded border border-amber-900 bg-amber-950 px-2 py-1 text-amber-200"
    >
      {t("export.warning", { message: localizeMessage(t, warning) })}
    </p>
  );
}

export default function CrsPanel() {
  const { t } = useT();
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
    <section aria-label={t("crs.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("crs.title")}</h2>
      <p className="mt-1 text-sm text-neutral-400">
        {t("crs.datasetLine", {
          crs:
            datasetCrs === null
              ? t("crs.notDeclaredNote")
              : crsLabel(datasetCrs),
          version: CRS_PARAMETER_SET_VERSION,
        })}
      </p>
      {touchesEgypt && (
        <WarningLine warning={EGYPT_1907_UNVALIDATED_WARNING} />
      )}

      <div className="mt-4">
        <label htmlFor="crs-target" className="block text-sm text-neutral-300">
          {t("crs.convertTo")}
        </label>
        <select
          id="crs-target"
          className="mt-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
        className="mt-4 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={crsWorking || datasetCrs === null}
        onClick={() => void convertSelectedPointAction()}
      >
        {t("crs.convertSelected")}
      </button>
      {selectedPointId === null && (
        <p className="mt-1 text-xs text-neutral-500">
          {t("crs.selectFirst")}
        </p>
      )}
      {crsWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {t("crs.converting")}
        </p>
      )}
      {crsError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, crsError)}
        </p>
      )}

      {crsReadout !== null && (
        <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm">
          <p className="font-medium">
            {t(
              readoutStale ? "crs.readoutTitleStale" : "crs.readoutTitle",
              { code: crsReadout.code },
            )}
          </p>
          {readoutStale && (
            <p role="note" className="mt-1 text-amber-300">
              {t("crs.staleNote")}
            </p>
          )}
          <p className="mt-1 text-neutral-400">
            {t("crs.original", {
              crs: crsReadout.context.sourceCrs,
              values: axisLines(
                t,
                crsReadout.original,
                crsReadout.context.sourceUnits,
              ).join(" • "),
            })}
          </p>
          <p className="mt-1 text-neutral-200">
            {t("crs.converted", {
              crs: crsReadout.context.targetCrs,
              values: axisLines(
                t,
                crsReadout.converted,
                crsReadout.context.targetUnits,
              ).join(" • "),
            })}
          </p>
          <p className="mt-1 text-neutral-400">
            {t("crs.elevationLine", {
              value:
                crsReadout.elevation === null
                  ? t("crs.elevationNotRecorded")
                  : t("crs.elevationValue", {
                      value: crsReadout.elevation,
                      heightKind: t(
                        HEIGHT_KIND_RAW_KEYS[crsReadout.heightKind],
                      ),
                    }),
            })}
          </p>
          <ContextLine context={crsReadout.context} />
          <WarningLine warning={crsReadout.warning} />
        </div>
      )}

      <div className="mt-6">
        <h3 className="font-medium">{t("crs.manualTitle")}</h3>
        <div className="mt-2">
          <label
            htmlFor="crs-manual-source"
            className="block text-sm text-neutral-300"
          >
            {t("crs.manualSource")}
          </label>
          <select
            id="crs-manual-source"
            className="mt-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
              {crsManualSource === "EPSG:4326" ? t("crs.longitude") : t("common.easting")}
            </label>
            <input
              id="crs-manual-first"
              type="text"
              dir="ltr"
              inputMode="decimal"
              className="mt-1 w-40 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
              value={crsManualFirst}
              onChange={(event) => setCrsManualAxis("first", event.target.value)}
            />
          </div>
          <div>
            <label
              htmlFor="crs-manual-second"
              className="block text-sm text-neutral-300"
            >
              {crsManualSource === "EPSG:4326" ? t("crs.latitude") : t("common.northing")}
            </label>
            <input
              id="crs-manual-second"
              type="text"
              dir="ltr"
              inputMode="decimal"
              className="mt-1 w-40 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
              value={crsManualSecond}
              onChange={(event) =>
                setCrsManualAxis("second", event.target.value)
              }
            />
          </div>
        </div>
        <button
          type="button"
          className="mt-3 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={crsWorking}
          onClick={() => convertManualAction()}
        >
          {t("crs.convertManual")}
        </button>
        {crsManualResult !== null && (
          <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm">
            <p className="text-neutral-400">
              {t("crs.original", {
                crs: crsManualResult.context.sourceCrs,
                values: axisLines(
                  t,
                  crsManualResult.original,
                  crsManualResult.context.sourceUnits,
                ).join(" • "),
              })}
            </p>
            <p className="mt-1 text-neutral-200">
              {t("crs.converted", {
                crs: crsManualResult.context.targetCrs,
                values: axisLines(
                  t,
                  crsManualResult.converted,
                  crsManualResult.context.targetUnits,
                ).join(" • "),
              })}
            </p>
            <ContextLine context={crsManualResult.context} />
            <WarningLine warning={crsManualResult.warning} />
          </div>
        )}
      </div>
    </section>
  );
}
