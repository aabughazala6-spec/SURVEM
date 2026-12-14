/**
 * Map inspector card — SURVEM-PS-08 P-04 (§3.2, §6.4, D-83).
 *
 * Text inspection of the selected/inspected point: the full
 * record read via `getPoint` (§4.2), shown read-only — editing
 * stays in the point form (D-82). Coincident alternatives from
 * the hit-test are declared with buttons to inspect each
 * (§5.6: overlap is never silently resolved). This card is
 * also the text alternative to the canvas pick (D-90).
 */

"use client";

import {
  HEIGHT_KIND_RAW_KEYS,
  POINT_ORIGIN_KEYS,
  POINT_STATUS_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import type { MapPoint } from "../lib/map-types";
import { Bidi, Ltr } from "./Iso";
import type { SurveyPoint } from "../lib/types";

export interface MapInspectorProps {
  point: SurveyPoint;
  /** Other displayed points within the capture radius (§5.6), capped. */
  alternatives: MapPoint[];
  /**
   * Total displayed points within the capture radius including
   * this one (P-07 M3) — uncapped, so the overlap declaration
   * stays honest above the alternatives cap.
   */
  candidateCount: number;
  /** True when this is a panel-local archived inspection. */
  archivedInspection: boolean;
  onInspectAlternative: (pointId: string) => void;
  onClose: () => void;
}

function accuracyText(
  t: (key: "map.notRecorded" | "map.fixValue", params?: { fix: string }) => string,
  point: SurveyPoint,
): string {
  const accuracy = point.accuracy;
  if (accuracy === undefined) return t("map.notRecorded");
  const parts: string[] = [];
  if (accuracy.sigmaE !== undefined) parts.push(`σE ${accuracy.sigmaE} m`);
  if (accuracy.sigmaN !== undefined) parts.push(`σN ${accuracy.sigmaN} m`);
  if (accuracy.sigmaH !== undefined) parts.push(`σH ${accuracy.sigmaH} m`);
  if (accuracy.fix !== undefined)
    parts.push(t("map.fixValue", { fix: accuracy.fix }));
  return parts.length > 0 ? parts.join(" · ") : t("map.notRecorded");
}

export default function MapInspector(props: MapInspectorProps) {
  const { t } = useT();
  const { point, alternatives, candidateCount, archivedInspection } =
    props;
  const otherTotal = Math.max(candidateCount - 1, alternatives.length);
  return (
    <div
      aria-label={t("map.inspectorLabel")}
      className="mt-3 rounded border border-neutral-800 bg-neutral-900 p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold">
          {t("map.pointTitle", { code: point.code })}
          <span className="ms-2 rounded bg-neutral-800 px-1.5 py-0.5 text-xs font-normal">
            {t(POINT_STATUS_KEYS[point.status])}
          </span>
          {archivedInspection && (
            <span className="ms-2 text-xs font-normal text-neutral-400">
              {t("map.archivedInspectionNote")}
            </span>
          )}
        </p>
        <button
          type="button"
          className="rounded bg-neutral-800 px-2 py-0.5 text-xs"
          onClick={props.onClose}
        >
          {t("map.closeInspector")}
        </button>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-neutral-300">
        <dt className="text-neutral-500">{t("common.easting")}</dt>
        <dd><Ltr>{point.easting}</Ltr></dd>
        <dt className="text-neutral-500">{t("common.northing")}</dt>
        <dd><Ltr>{point.northing}</Ltr></dd>
        <dt className="text-neutral-500">{t("common.elevation")}</dt>
        <dd>
          {point.elevation === null
            ? t("map.elevation2d")
            : t("map.elevationValue", {
                value: point.elevation,
                heightKind: t(HEIGHT_KIND_RAW_KEYS[point.heightKind]),
              })}
        </dd>
        <dt className="text-neutral-500">{t("common.crs")}</dt>
        <dd><Ltr>{point.crs}</Ltr></dd>
        <dt className="text-neutral-500">{t("common.origin")}</dt>
        <dd>{t(POINT_ORIGIN_KEYS[point.origin])}</dd>
        <dt className="text-neutral-500">{t("common.accuracy")}</dt>
        <dd><Ltr>{accuracyText(t, point)}</Ltr></dd>
        {point.description !== undefined && point.description !== "" && (
          <>
            <dt className="text-neutral-500">{t("common.description")}</dt>
            <dd><Bidi>{point.description}</Bidi></dd>
          </>
        )}
        {point.derivedFrom !== undefined && (
          <>
            <dt className="text-neutral-500">{t("map.derivedFrom")}</dt>
            <dd><Ltr>{point.derivedFrom}</Ltr></dd>
          </>
        )}
        {point.sourceRecordId !== undefined && (
          <>
            <dt className="text-neutral-500">{t("map.sourceRecord")}</dt>
            <dd><Ltr>{point.sourceRecordId}</Ltr></dd>
          </>
        )}
      </dl>
      {otherTotal > 0 && (
        <p className="mt-2 text-neutral-400">
          {otherTotal > alternatives.length
            ? t("map.alternativesCapped", {
                shown: alternatives.length,
                total: otherTotal,
              })
            : t(
                otherTotal === 1
                  ? "map.alternativesOne"
                  : "map.alternativesMany",
                { total: otherTotal },
              )}
          {alternatives.map((alternative) => (
            <button
              key={alternative.id}
              type="button"
              className="me-1 rounded bg-neutral-800 px-1.5 py-0.5 text-xs text-sky-300 underline"
              onClick={() => props.onInspectAlternative(alternative.id)}
            >
              {t("map.inspectCode", { code: alternative.code })}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}
