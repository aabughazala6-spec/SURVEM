/**
 * Volume export rows — SURVEM-PS-17 P-05 (D-224).
 *
 * One kind on the PS-07 rails: `volume-records` tabular
 * (CSV/TXT, one row per stored volume with inputs, roles,
 * boundary areas, marks and cut/fill/net exactly as
 * recorded). Deterministic bytes (D-73), byte-identical
 * across languages (D-130): every cell is a raw enum, a
 * user id, or a canonical number. The unknown-height and
 * approval marks are declared columns (D-215/D-219), never
 * buried. Split from lib/export-tabular.ts by the
 * 500-line rule (stakeout pattern).
 */
import {
  formatExportNumber,
  formatExportTimestamp,
  sanitizeTabularText,
} from "./export-format";
import type { ExportProblem } from "./export-types";
import { validateVolumeShape } from "./volume-validate";
import type { VolumeRecord } from "./volume-types";

const txt = sanitizeTabularText;

export const VOLUME_RECORD_COLUMNS = [
  "volumeId",
  "method",
  "purpose",
  "baseSurfaceId",
  "baseDatasetId",
  "baseDatasetVersion",
  "comparisonSurfaceId",
  "comparisonDatasetId",
  "comparisonDatasetVersion",
  "datumLevelM",
  "crs",
  "heightKind",
  "unknownHeightBasis",
  "baseApproval",
  "comparisonApproval",
  "cutM3",
  "fillM3",
  "netM3",
  "intersectionAreaM2",
  "baseHullAreaM2",
  "comparisonHullAreaM2",
  "outsideBaseAreaM2",
  "outsideComparisonAreaM2",
  "fragmentCount",
  "createdAt",
] as const;

function num(value: number | null): string {
  return value === null ? "" : formatExportNumber(value);
}

/** One CSV/TXT row per stored volume, selection order
 *  (createdAt, then id — volumes carry no name). */
export function volumeRecordRows(
  volumes: VolumeRecord[],
): string[][] {
  return volumes.map((volume) => [
    txt(volume.id),
    txt(volume.method),
    txt(volume.purpose),
    txt(volume.baseSurfaceId),
    txt(volume.baseDatasetId),
    formatExportNumber(volume.baseDatasetVersion),
    volume.comparisonSurfaceId === null
      ? ""
      : txt(volume.comparisonSurfaceId),
    volume.comparisonDatasetId === null
      ? ""
      : txt(volume.comparisonDatasetId),
    num(volume.comparisonDatasetVersion),
    num(volume.datumLevelM),
    txt(volume.crs),
    txt(volume.heightKind),
    volume.unknownHeightBasis ? "true" : "false",
    txt(volume.baseApproval.status),
    volume.comparisonApproval === null
      ? ""
      : txt(volume.comparisonApproval.status),
    formatExportNumber(volume.results.cutM3),
    formatExportNumber(volume.results.fillM3),
    formatExportNumber(volume.results.netM3),
    formatExportNumber(volume.results.intersectionAreaM2),
    formatExportNumber(volume.results.baseHullAreaM2),
    num(volume.results.comparisonHullAreaM2),
    formatExportNumber(volume.results.outsideBaseAreaM2),
    num(volume.results.outsideComparisonAreaM2),
    formatExportNumber(volume.results.fragmentCount),
    formatExportTimestamp(volume.createdAt),
  ]);
}

/** Every text cell the volume table would carry. */
export function volumeTextCells(volumes: VolumeRecord[]): string[] {
  const cells: string[] = [];
  for (const volume of volumes) {
    cells.push(
      volume.id,
      volume.method,
      volume.purpose,
      volume.baseSurfaceId,
      volume.baseDatasetId,
      volume.crs,
      volume.heightKind,
      volume.baseApproval.status,
    );
    if (volume.comparisonSurfaceId !== null) {
      cells.push(volume.comparisonSurfaceId);
    }
    if (volume.comparisonDatasetId !== null) {
      cells.push(volume.comparisonDatasetId);
    }
    if (volume.comparisonApproval !== null) {
      cells.push(volume.comparisonApproval.status);
    }
  }
  return cells;
}

/** Representability (D-75): a volume whose stored shape is
 *  internally inconsistent refuses the whole generation. */
export function volumeRepresentabilityProblems(
  volumes: VolumeRecord[],
): ExportProblem[] {
  const bad = volumes
    .filter((volume) => validateVolumeShape(volume).length > 0)
    .map((volume) => volume.id);
  if (bad.length === 0) return [];
  return [
    {
      code: "export-unrepresentable",
      message:
        `volumes with inconsistent stored records cannot be exported: ` +
        `${bad.length} record(s), first: ${bad.slice(0, 3).join(", ")}`,
      count: bad.length,
      examples: bad.slice(0, 3),
    },
  ];
}
