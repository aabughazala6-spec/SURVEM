/**
 * GeoJSON export writer — batch5 points interchange.
 *
 * Pure serializer: snapshot + parameters in, RFC 7946
 * FeatureCollection out. Coordinates are ALWAYS
 * [longitude, latitude, altitude?] in EPSG:4326 — GeoJSON has
 * no CRS member in RFC 7946, so a projected dataset exports
 * only as an explicit converted export to EPSG:4326 (the KML
 * rule, PS-09 D-95; Egypt 1907 conversion stays blocked,
 * D-99), and projected coordinates are never written under a
 * longitude/latitude claim. Context rides in the RFC 7946
 * foreign member `survem` (dataset, version, CRS route,
 * approval) and per-feature properties (code, description,
 * origin, status, heightKind, sigmas, fix) — altitude is as
 * recorded with heightKind declared, no geoid conversion.
 * Numbers: identity at full precision (D-70 pattern), converted
 * at the declared 8-decimal geographic precision (§5.3).
 * Deterministic key order, no timestamp (D-73 pattern).
 */
import type { SurveyPoint } from "./types";
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import { requireExportable } from "./export-assess";
import {
  convertExportSnapshotPoints,
  resolveExportConversion,
} from "./export-convert";
import { approvalHeaderLine } from "./review-state";

function feature(
  point: SurveyPoint,
  lon: number,
  lat: number,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    code: point.code,
    ...(point.description !== undefined && point.description !== ""
      ? { description: point.description }
      : {}),
    origin: point.origin,
    status: point.status,
    heightKind: point.heightKind,
    ...(point.accuracy?.sigmaE !== undefined
      ? { sigmaE: point.accuracy.sigmaE }
      : {}),
    ...(point.accuracy?.sigmaN !== undefined
      ? { sigmaN: point.accuracy.sigmaN }
      : {}),
    ...(point.accuracy?.sigmaH !== undefined
      ? { sigmaH: point.accuracy.sigmaH }
      : {}),
    ...((point.accuracy?.fix ?? "") !== ""
      ? { fix: point.accuracy?.fix }
      : {}),
  };
  return {
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates:
        point.elevation === null
          ? [lon, lat]
          : [lon, lat, point.elevation],
    },
    properties,
  };
}

/** Round a converted axis to the declared 8 decimals (§5.3). */
function declaredDegrees(value: number): number {
  return Number(value.toFixed(8));
}

/** Serialize a GeoJSON export (points only, EPSG:4326 only). */
export function serializeGeoJsonExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  if (parameters.format !== "geojson") {
    throw new ExportError(
      "invalid-export-combination",
      `GeoJSON writer cannot write ${parameters.format}`,
    );
  }
  const { assessment, selection } = requireExportable(snapshot, parameters);
  const points = selection.kind === "points" ? selection.points : [];
  const conversion = resolveExportConversion(snapshot, parameters);
  const axesByIndex = new Map<number, [number, number]>();
  if (conversion.kind === "converted") {
    for (const entry of convertExportSnapshotPoints(
      snapshot,
      points,
      parameters,
      conversion.context,
    ).converted) {
      if (entry.coordinate.kind === "geographic") {
        axesByIndex.set(entry.index, [
          declaredDegrees(entry.coordinate.longitude),
          declaredDegrees(entry.coordinate.latitude),
        ]);
      }
    }
  }
  const survem: Record<string, unknown> = {
    datasetName: snapshot.datasetName,
    datasetVersion: snapshot.datasetVersion,
    crs: "EPSG:4326",
    units: "degrees (elevation metres)",
    kind: parameters.kind,
    recordCount: assessment.recordCount,
    ...(conversion.kind === "converted"
      ? {
          sourceCrs: conversion.context.sourceCrs,
          targetCrs: conversion.context.targetCrs,
          parameterSetVersion: conversion.context.parameterSetVersion,
          validationStatus: conversion.context.validationStatus,
        }
      : {}),
    ...(snapshot.approval !== undefined
      ? {
          approval: approvalHeaderLine(
            snapshot.approval,
            snapshot.datasetVersion,
          ),
        }
      : {}),
  };
  const collection = {
    type: "FeatureCollection",
    survem,
    features: points.map((point, index) => {
      const axes = axesByIndex.get(index);
      return feature(
        point,
        axes?.[0] ?? point.easting,
        axes?.[1] ?? point.northing,
      );
    }),
  };
  return {
    content: `${JSON.stringify(collection)}\n`,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
