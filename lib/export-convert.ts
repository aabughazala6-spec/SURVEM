/**
 * Converted-export pure helper — SURVEM-PS-09 P-04 (§4.3/§5.6,
 * D-95/D-99/D-103, approved 2026-12-14).
 *
 * Resolves what a `targetCrs` choice means for one snapshot —
 * no conversion, identity, a real conversion, or the Egypt
 * 1907 ground-truth block — and converts the selected points
 * through the pure CRS engine. The assessment, the writers,
 * and the application layer all resolve through here, so the
 * preview, the file, and the stored record can never disagree
 * about whether a conversion happened or under which
 * parameters (FR-06).
 *
 * The block (FR-05, D-99): a non-identity conversion touching
 * EPSG:22992 is refused in the preview — no file, no record,
 * no override, Admin included — until owner ground-truth
 * validation (§5.4) is approved. That has NOT happened: no
 * control points have been supplied, so the block is live.
 * Converted coordinates are written at the declared §5.3
 * precision (projected 3 decimals, geographic 8); unconverted
 * exports keep PS-07 full precision (D-70) untouched.
 */
import {
  CRS_DEFINITIONS,
  CRS_PARAMETER_SET_VERSION,
  crsValidationStatus,
  formatCrsValue,
  isConvertedExportBlocked,
} from "./crs-definitions";
import { convertBatch, pointCoordinate } from "./crs-engine";
import { isCrsId, type CrsCoordinate, type CrsId } from "./crs-types";
import type {
  ExportConversionContext,
  ExportParameters,
  ExportProblem,
  ExportSnapshot,
} from "./export-types";
import type { SurveyPoint } from "./types";

/** What a target-CRS choice resolves to for one snapshot. */
export type ExportConversionResolution =
  | { kind: "none" }
  | { kind: "identity"; crs: CrsId }
  | { kind: "converted"; context: ExportConversionContext }
  | { kind: "blocked"; sourceCrs: CrsId; targetCrs: CrsId }
  | { kind: "undeclared-source"; targetCrs: CrsId }
  // Unknown/corrupt CRS (P-08 m3): a named refusal in the
  // assessment, never a TypeError or a storage-failure
  // misreport. `sourceCrs` is display text only.
  | { kind: "unknown-source"; sourceCrs: string; targetCrs: CrsId }
  | { kind: "unknown-target"; targetCrs: string };

/** Named block message (FR-05) — shown in preview and refusal. */
export const EXPORT_CONVERSION_BLOCKED_MESSAGE =
  "Egypt 1907 parameters are not ground-truth validated — " +
  "converted export touching EPSG:22992 is blocked for every " +
  "role until owner ground-truth validation is approved (D-99); " +
  "converted readout remains available with a permanent warning";

/**
 * Resolve the conversion for a snapshot + parameters. Pure and
 * total: every combination lands in exactly one declared kind.
 */
export function resolveExportConversion(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportConversionResolution {
  const target = parameters.targetCrs;
  if (target === undefined) return { kind: "none" };
  if (!isCrsId(target)) {
    return { kind: "unknown-target", targetCrs: String(target) };
  }
  if (snapshot.crs === null) {
    return { kind: "undeclared-source", targetCrs: target };
  }
  // The descriptor is typed, but corrupt stored records reach
  // here at runtime: extract the id defensively (m3).
  const descriptor: unknown = snapshot.crs;
  const rawId =
    descriptor !== null && typeof descriptor === "object"
      ? (descriptor as { id?: unknown }).id
      : undefined;
  if (typeof rawId !== "string" || !isCrsId(rawId)) {
    return {
      kind: "unknown-source",
      sourceCrs: typeof rawId === "string" ? rawId : "(corrupt descriptor)",
      targetCrs: target,
    };
  }
  const source: CrsId = rawId;
  if (source === target) return { kind: "identity", crs: target };
  if (isConvertedExportBlocked(source, target)) {
    return { kind: "blocked", sourceCrs: source, targetCrs: target };
  }
  return {
    kind: "converted",
    context: {
      sourceCrs: source,
      targetCrs: target,
      parameterSetVersion: CRS_PARAMETER_SET_VERSION,
      validationStatus: crsValidationStatus(source, target),
      failedCount: 0,
    },
  };
}

/** Effective CRS of the file content (target when converting). */
export function effectiveExportCrs(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): string | null {
  return parameters.targetCrs ?? snapshot.crs?.id ?? null;
}

/** Units the file declares: target units when converting. */
export function effectiveExportUnits(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): "metres" | "degrees" {
  if (parameters.format === "kml" || parameters.format === "geojson")
    return "degrees";
  const target = parameters.targetCrs;
  if (target !== undefined && isCrsId(target) && snapshot.crs !== null) {
    return CRS_DEFINITIONS[target].units;
  }
  return "metres";
}

/** One point with its converted coordinate (original untouched). */
export interface ConvertedExportPoint {
  point: SurveyPoint;
  /** Position in the selected-points array — the join key (M2). */
  index: number;
  coordinate: CrsCoordinate;
}

/** Batch outcome for the selected points (§5.6, D-103). */
export interface ConvertedExportBatch {
  converted: ConvertedExportPoint[];
  failures: { code: string; message: string }[];
}

/**
 * Convert the selected points. Only called for a `converted`
 * resolution; failures are declared by code and count — the
 * assessment refuses the whole export when any exist (D-103:
 * a departing file is complete or it does not exist).
 */
export function convertExportPoints(
  points: readonly SurveyPoint[],
  context: ExportConversionContext,
): ConvertedExportBatch {
  const batch = convertBatch(
    points.map((point) => ({
      code: point.code,
      id: point.id,
      coordinate: pointCoordinate(point, context.sourceCrs),
    })),
    context.sourceCrs,
    context.targetCrs,
  );
  // Join by input index, never by code (P-08 M2): corrupt
  // duplicate exact codes keep their own coordinates.
  return {
    converted: batch.successes.flatMap((success) => {
      const point = points[success.index];
      return point === undefined
        ? []
        : [{ point, index: success.index, coordinate: success.coordinate }];
    }),
    failures: batch.failures.map((failure) => ({
      code: failure.code,
      message: failure.message,
    })),
  };
}

/**
 * Per-snapshot memo of the converted batch (AC-09): one
 * generation assesses the snapshot (batch-converting for the
 * D-103 failure check) and then serializes it (batch-converting
 * again for the writer) — the same pure conversion of the same
 * selected points, twice. Memoizing on the snapshot object
 * (WeakMap: no retention beyond the snapshot's lifetime) halves
 * that cost with identical results. Contract: a snapshot is
 * immutable once assembled (export-runs builds it, then every
 * consumer only reads), and selection is a pure function of
 * snapshot + kind + archived inclusion, which is exactly the
 * cache key beside the conversion route.
 */
const convertedBatchCache = new WeakMap<
  ExportSnapshot,
  Map<string, ConvertedExportBatch>
>();

export function convertExportSnapshotPoints(
  snapshot: ExportSnapshot,
  points: readonly SurveyPoint[],
  parameters: ExportParameters,
  context: ExportConversionContext,
): ConvertedExportBatch {
  const key =
    `${parameters.kind}|${parameters.includeArchived}|` +
    `${context.sourceCrs}->${context.targetCrs}`;
  let byKey = convertedBatchCache.get(snapshot);
  if (byKey === undefined) {
    byKey = new Map();
    convertedBatchCache.set(snapshot, byKey);
  }
  const cached = byKey.get(key);
  if (cached !== undefined) return cached;
  const batch = convertExportPoints(points, context);
  byKey.set(key, batch);
  return batch;
}

/**
 * Converted coordinate as file text at declared precision
 * (§5.3): [first axis, second axis] — easting/northing
 * projected, longitude/latitude geographic.
 */
export function formatConvertedAxes(
  coordinate: CrsCoordinate,
  targetCrs: CrsId,
): [string, string] {
  const units = CRS_DEFINITIONS[targetCrs].units;
  return coordinate.kind === "geographic"
    ? [
        formatCrsValue(coordinate.longitude, units),
        formatCrsValue(coordinate.latitude, units),
      ]
    : [
        formatCrsValue(coordinate.easting, units),
        formatCrsValue(coordinate.northing, units),
      ];
}

/**
 * Conversion context line carried in the file header (§4.3):
 * whoever receives the file outside the system can see it was
 * converted, from where to where, under which parameters.
 */
export function conversionHeaderLine(
  context: ExportConversionContext,
): string {
  const units = CRS_DEFINITIONS[context.targetCrs].units;
  // Axis names follow the target kind (FR-10, P-08 m5):
  // longitude/latitude for a geographic target, never
  // easting/northing labels on degree values. Sigmas are
  // declared honestly: as recorded in the source CRS, in
  // metres, NOT transformed — a converted file must not
  // imply degree sigmas or target-axis sigmas it never
  // computed.
  const axes =
    units === "degrees" ? "longitude,latitude" : "easting,northing";
  return (
    `converted export: sourceCrs=${context.sourceCrs}; ` +
    `targetCrs=${context.targetCrs}; units=${units}; axes=${axes}; ` +
    `parameterSetVersion=${context.parameterSetVersion}; ` +
    `validationStatus=${context.validationStatus}; ` +
    `sigmaE/sigmaN/sigmaH as recorded in source CRS ` +
    `(${context.sourceCrs}), metres, not transformed; ` +
    `elevation as recorded in metres, not converted`
  );
}

/**
 * Assessment half of D-103: conversion failures as a named
 * preview problem (count + first codes), or none.
 */
export function conversionFailureProblems(
  snapshot: ExportSnapshot,
  points: SurveyPoint[],
  parameters: ExportParameters,
): ExportProblem[] {
  const conversion = resolveExportConversion(snapshot, parameters);
  if (conversion.kind !== "converted") return [];
  const batch = convertExportSnapshotPoints(
    snapshot,
    points,
    parameters,
    conversion.context,
  );
  if (batch.failures.length === 0) return [];
  // D-103: one failed point refuses the whole converted
  // export, declared by count and first codes — a departing
  // file is complete or it does not exist.
  return [
    {
      code: "export-conversion-failed",
      message: `points that cannot be converted from ${conversion.context.sourceCrs} to ${conversion.context.targetCrs}: ${batch.failures.length} record(s), first: ${batch.failures
        .slice(0, 3)
        .map((failure) => failure.code)
        .join(", ")} — ${batch.failures[0]?.message ?? ""}`,
      count: batch.failures.length,
      examples: batch.failures.slice(0, 3).map((failure) => failure.code),
    },
  ];
}

