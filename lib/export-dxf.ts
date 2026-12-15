/**
 * DXF export writer — SURVEM-PS-07 P-02 (§5.3, D-65–D-69, D-73,
 * D-75).
 *
 * Pure serializer: snapshot + parameters in, ASCII DXF R2000
 * (AC1015) content out. No Dexie, no scope/role checks (§6.3).
 * Projected-metres datasets only (D-68 — the assessment refuses
 * geographic/undeclared CRS): DXF carries no CRS of its own, so
 * the CRS/units/version context rides in 999 header comments and
 * the export record is the proof (§4.1). One POINT per point on a
 * status layer, optional TEXT code label, SURVEM XDATA lineage;
 * free descriptions are not carried and that omission is declared
 * as a warning, never a silent truncation.
 */
import type { SurveyPoint } from "./types";
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import { requireExportable } from "./export-assess";
import { approvalHeaderLine } from "./review-state";
import {
  dxfEscape,
  formatExportNumber,
} from "./export-format";

const CRLF = "\r\n";

/** Layers (§5.3): status-split points and labels, always declared. */
const LAYERS = [
  { name: "SURVEM_POINTS", color: 7 },
  { name: "SURVEM_POINTS_ARCHIVED", color: 8 },
  { name: "SURVEM_LABELS", color: 2 },
  { name: "SURVEM_LABELS_ARCHIVED", color: 8 },
] as const;

/**
 * Deterministic handle allocator: sequential hex handles from a
 * fixed base, so the same snapshot always produces the same bytes
 * (D-73) — no random or time-derived handles.
 */
class Handles {
  private next = 0x10;
  take(): string {
    const handle = this.next.toString(16).toUpperCase();
    this.next += 1;
    return handle;
  }
  /** Next unused handle, for the $HANDSEED header variable. */
  seed(): string {
    return this.next.toString(16).toUpperCase();
  }
}

type Pair = readonly [number, string];

function render(pairs: Pair[]): string {
  return pairs.map(([code, value]) => `${code}${CRLF}${value}`).join(CRLF) + CRLF;
}

/** Header-comment text: control chars flattened, then ASCII-escaped. */
function commentText(value: string): string {
  return dxfEscape(value.replace(/[\u0000-\u001f\u007f]/g, " "));
}

function headerComments(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
  recordCount: number,
): Pair[] {
  const lines = [
    "SURVEM export",
    `dataset: ${snapshot.datasetName}`,
    `crs: ${snapshot.crs?.id ?? ""}`,
    "units: metres",
    `datasetVersion: ${snapshot.datasetVersion}`,
    `kind: ${parameters.kind}`,
    `recordCount: ${recordCount}`,
    // PS-14 D-171 approval/unapproved header line.
    ...(snapshot.approval !== undefined
      ? [approvalHeaderLine(snapshot.approval, snapshot.datasetVersion)]
      : []),
  ];
  return lines.map((line) => [999, commentText(line)] as const);
}

function headerSection(handSeed: string): Pair[] {
  return [
    [0, "SECTION"],
    [2, "HEADER"],
    [9, "$ACADVER"],
    [1, "AC1015"],
    // Next free handle (P-07 m3): readers use it to allocate new
    // objects without colliding with the handles in this file.
    [9, "$HANDSEED"],
    [5, handSeed],
    [9, "$INSUNITS"],
    [70, "6"], // metres (§5.3)
    [9, "$MEASUREMENT"],
    [70, "1"], // metric
    [0, "ENDSEC"],
  ];
}

interface TableHandles {
  modelSpaceRecord: string;
  paperSpaceRecord: string;
}

function tablesSection(handles: Handles): { pairs: Pair[]; refs: TableHandles } {
  const pairs: Pair[] = [[0, "SECTION"], [2, "TABLES"]];
  const table = (
    name: string,
    entries: Array<{ name: string; extra: Pair[] }>,
  ): string[] => {
    const entryHandles: string[] = [];
    const tableHandle = handles.take();
    pairs.push([0, "TABLE"], [2, name], [5, tableHandle], [70, String(entries.length)]);
    for (const entry of entries) {
      const handle = handles.take();
      entryHandles.push(handle);
      pairs.push(
        [0, name],
        [5, handle],
        // Owner is the containing table (P-07 m3), not "0".
        [330, tableHandle],
        [100, "AcDbSymbolTableRecord"],
        [100, `AcDb${name === "LAYER" ? "Layer" : name === "LTYPE" ? "Linetype" : name === "STYLE" ? "TextStyle" : name === "APPID" ? "RegApp" : "Block"}TableRecord`],
        [2, entry.name],
        [70, "0"],
        ...entry.extra,
      );
    }
    pairs.push([0, "ENDTAB"]);
    return entryHandles;
  };
  table("LTYPE", [
    {
      name: "Continuous",
      extra: [
        [3, "Solid line"],
        [72, "65"],
        [73, "0"],
        [40, "0"],
      ],
    },
  ]);
  table(
    "LAYER",
    LAYERS.map((layer) => ({
      name: layer.name,
      extra: [
        [62, String(layer.color)],
        [6, "Continuous"],
      ] as Pair[],
    })),
  );
  table("STYLE", [
    {
      name: "Standard",
      extra: [
        [40, "0"],
        [41, "1"],
        [50, "0"],
        [71, "0"],
        [42, "2.5"],
        [3, "txt"],
        [4, ""],
      ],
    },
  ]);
  // The SURVEM application id must be registered for XDATA (§5.3).
  table("APPID", [{ name: "SURVEM", extra: [] }]);
  const blockRecords = table("BLOCK_RECORD", [
    { name: "*Model_Space", extra: [] },
    { name: "*Paper_Space", extra: [] },
  ]);
  pairs.push([0, "ENDSEC"]);
  return {
    pairs,
    refs: {
      modelSpaceRecord: blockRecords[0] ?? "0",
      paperSpaceRecord: blockRecords[1] ?? "0",
    },
  };
}

function blocksSection(handles: Handles, refs: TableHandles): Pair[] {
  const block = (name: string, owner: string): Pair[] => [
    [0, "BLOCK"],
    [5, handles.take()],
    [330, owner],
    [100, "AcDbEntity"],
    [8, "0"],
    [100, "AcDbBlockBegin"],
    [2, name],
    [70, "0"],
    [10, "0"],
    [20, "0"],
    [30, "0"],
    [3, name],
    [1, ""],
    [0, "ENDBLK"],
    [5, handles.take()],
    [330, owner],
    [100, "AcDbEntity"],
    [8, "0"],
    [100, "AcDbBlockEnd"],
  ];
  return [
    [0, "SECTION"],
    [2, "BLOCKS"],
    ...block("*Model_Space", refs.modelSpaceRecord),
    ...block("*Paper_Space", refs.paperSpaceRecord),
    [0, "ENDSEC"],
  ];
}

function pointEntity(
  point: SurveyPoint,
  handles: Handles,
  owner: string,
): Pair[] {
  const layer =
    point.status === "archived" ? "SURVEM_POINTS_ARCHIVED" : "SURVEM_POINTS";
  return [
    [0, "POINT"],
    [5, handles.take()],
    [330, owner],
    [100, "AcDbEntity"],
    [8, layer],
    [100, "AcDbPoint"],
    [10, formatExportNumber(point.easting)],
    [20, formatExportNumber(point.northing)],
    // Missing elevation writes Z=0 WITH the explicit flag below —
    // never a claim that the elevation is zero (§5.3).
    [30, formatExportNumber(point.elevation ?? 0)],
    [1001, "SURVEM"],
    [1000, `code=${dxfEscape(point.code)}`],
    [1000, `origin=${point.origin}`],
    [1000, `status=${point.status}`],
    [1000, `heightKind=${point.heightKind}`],
    [1000, `elevationMissing=${point.elevation === null ? "true" : "false"}`],
  ];
}

function labelEntity(
  point: SurveyPoint,
  labelHeightM: number,
  handles: Handles,
  owner: string,
): Pair[] {
  const layer =
    point.status === "archived" ? "SURVEM_LABELS_ARCHIVED" : "SURVEM_LABELS";
  return [
    [0, "TEXT"],
    [5, handles.take()],
    [330, owner],
    [100, "AcDbEntity"],
    [8, layer],
    [100, "AcDbText"],
    // Deterministic offset: one label height east of the point.
    // No label-collision solving in PS-07 (§5.3).
    [10, formatExportNumber(point.easting + labelHeightM)],
    [20, formatExportNumber(point.northing)],
    [30, formatExportNumber(point.elevation ?? 0)],
    [40, formatExportNumber(labelHeightM)],
    [1, dxfEscape(point.code)],
    [7, "Standard"],
  ];
}

/**
 * Serialize a DXF export (points only, projected metres only).
 * Throws the first assessment problem as a named `ExportError`.
 */
export function serializeDxfExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  if (parameters.format !== "dxf") {
    throw new ExportError(
      "invalid-export-combination",
      `DXF writer cannot write ${parameters.format}`,
    );
  }
  const { assessment, selection } = requireExportable(snapshot, parameters);
  const points = selection.kind === "points" ? selection.points : [];
  const handles = new Handles();
  const tables = tablesSection(handles);
  const blocks = blocksSection(handles, tables.refs);
  const entities: Pair[] = [[0, "SECTION"], [2, "ENTITIES"]];
  for (const point of points) {
    entities.push(...pointEntity(point, handles, tables.refs.modelSpaceRecord));
    if (parameters.includeLabels) {
      entities.push(
        ...labelEntity(
          point,
          parameters.labelHeightM,
          handles,
          tables.refs.modelSpaceRecord,
        ),
      );
    }
  }
  entities.push([0, "ENDSEC"], [0, "EOF"]);
  // Header built last so $HANDSEED can name the next free handle
  // after every table/block/entity handle is allocated (P-07 m3).
  const content = render([
    ...headerComments(snapshot, parameters, assessment.recordCount),
    ...headerSection(handles.seed()),
    ...tables.pairs,
    ...blocks,
    ...entities,
  ]);
  return {
    content,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
