/**
 * Import mapping step (step 2) — SURVEM-PS-03 P-05 (§4.2, §4.4, §6.4).
 *
 * Lets the user correct the auto-detected mapping before the
 * preview: every field binds to one file column (header name, or
 * "Column N" for positional files), the code source is a column, a
 * generated prefix, or reject (§4.4), and the height kind is a
 * column, a constant for the whole file, or omitted (unknown, D-09).
 *
 * The mapping is validated locally with `validateMapping` before
 * the preview runs: a column bound twice is rejected here, and the
 * required mapping must be complete before preview (§4.2). A
 * mapping that fails here never reaches the data layer, and no
 * session is recorded for it.
 *
 * A headerless file shows its first data rows as a sample table
 * and requires the user to confirm the positional mapping before
 * the preview runs (P-08 m3): the positional default (E=col0,
 * N=col1, Z=col2) is silent acceptance otherwise, and a numeric
 * code in the first column can look like an easting.
 */

"use client";

import { useState } from "react";
import { validateMapping } from "../lib/import-mapping";
import { useSurvemStore } from "../lib/store";
import type {
  ImportColumnRef,
  ImportMapping,
} from "../lib/import-types";

/** A ref that is deliberately unmapped: rejected by validateMapping. */
const UNMAPPED: ImportColumnRef = { by: "index", index: -1 };

type CodeMode = "column" | "generated" | "reject";

function optionFromRef(
  ref: ImportColumnRef | undefined,
): string {
  if (ref === undefined) return "";
  if (ref.by === "header") return `header:${ref.name}`;
  if (ref.index < 0) return "";
  return `index:${ref.index}`;
}

function refFromOption(value: string): ImportColumnRef {
  if (value === "") return UNMAPPED;
  if (value.startsWith("header:")) {
    return { by: "header", name: value.slice("header:".length) };
  }
  return { by: "index", index: Number(value.slice("index:".length)) };
}

function refLabel(ref: ImportColumnRef): string {
  return ref.by === "header" ? `"${ref.name}"` : `Column ${ref.index + 1}`;
}

export default function ImportMappingStep() {
  const headers = useSurvemStore((s) => s.importHeaders);
  const fieldCount = useSurvemStore((s) => s.importFieldCount);
  const sampleRows = useSurvemStore((s) => s.importSampleRows);
  const mapping = useSurvemStore((s) => s.importMapping);
  const working = useSurvemStore((s) => s.importWorking);
  const setImportMapping = useSurvemStore((s) => s.setImportMapping);
  const setImportStep = useSurvemStore((s) => s.setImportStep);
  const runImportPreview = useSurvemStore((s) => s.runImportPreview);
  const [localError, setLocalError] = useState<string | null>(null);
  // m3: the user must confirm the positional mapping of a
  // headerless file against the sample rows before preview.
  const [positionalConfirmed, setPositionalConfirmed] = useState(false);

  if (mapping === null) {
    return <p className="mt-4 text-neutral-400">No mapping to edit.</p>;
  }

  // Column options: header names when the file has a header, else
  // positional "Column N" options.
  const columns: Array<{ value: string; label: string }> =
    headers !== null
      ? headers.map((header) => ({
          value: `header:${header}`,
          label: header,
        }))
      : Array.from({ length: fieldCount }, (_, index) => ({
          value: `index:${index}`,
          label: `Column ${index + 1}`,
        }));

  // Const arrows (not hoisted `function` declarations), so the
  // `mapping === null` early return above still narrows `mapping`
  // inside them. `update` takes the whole next mapping: spreading
  // a `Partial<ImportMapping>` would make every field optional.
  const update = (next: ImportMapping): void => {
    setImportMapping(next);
    setLocalError(null);
  };

  const updateAccuracy = (
    patch: Partial<NonNullable<ImportMapping["accuracy"]>>,
  ): void => {
    const accuracy = { ...(mapping.accuracy ?? {}), ...patch };
    // Drop keys the user unmapped, so the mapping never carries a
    // stale sentinel for a field it no longer binds.
    for (const key of Object.keys(accuracy) as Array<
      keyof typeof accuracy
    >) {
      const ref = accuracy[key];
      if (ref !== undefined && ref.by === "index" && ref.index < 0) {
        delete accuracy[key];
      }
    }
    update({
      ...mapping,
      accuracy:
        Object.keys(accuracy).length > 0 ? accuracy : undefined,
    });
  };

  const updateOptional = (
    field: "elevation" | "description",
    value: string,
  ): void => {
    const ref = refFromOption(value);
    const next: ImportMapping = { ...mapping };
    if (ref.by === "index" && ref.index < 0) {
      delete next[field];
    } else {
      next[field] = ref;
    }
    update(next);
  };

  const codeMode: CodeMode =
    mapping.code.kind === "column"
      ? "column"
      : mapping.code.kind === "generated"
        ? "generated"
        : "reject";
  const codePrefix =
    mapping.code.kind === "generated" ? mapping.code.prefix : "IMP-";

  // Height kind: "" = omitted (unknown), "const:<kind>" = one value
  // for the whole file, otherwise a column ref.
  const heightKindValue =
    mapping.heightKind === undefined
      ? ""
      : mapping.heightKind.kind === "constant"
        ? `const:${mapping.heightKind.value}`
        : optionFromRef(mapping.heightKind.column);

  const setCodeMode = (mode: CodeMode): void => {
    if (mode === "column") {
      update({
        ...mapping,
        code: {
          kind: "column",
          column: columns.length > 0 ? refFromOption(columns[0].value) : UNMAPPED,
        },
      });
    } else if (mode === "generated") {
      update({ ...mapping, code: { kind: "generated", prefix: "IMP-" } });
    } else {
      update({ ...mapping, code: { kind: "reject" } });
    }
  };

  const setHeightKind = (value: string): void => {
    if (value === "") {
      update({ ...mapping, heightKind: undefined });
    } else if (value.startsWith("const:")) {
      update({
        ...mapping,
        heightKind: {
          kind: "constant",
          value: value.slice("const:".length) as
            | "orthometric"
            | "ellipsoidal"
            | "unknown",
        },
      });
    } else {
      update({
        ...mapping,
        heightKind: { kind: "column", column: refFromOption(value) },
      });
    }
  };

  const runPreview = (): void => {
    const checked = validateMapping(mapping, headers);
    if (!checked.ok) {
      setLocalError(checked.errors.join("; "));
      return;
    }
    setLocalError(null);
    void runImportPreview();
  }

  const selectClass =
    "mt-1 block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm";
  const fieldRow = "mt-3";
  const labelClass = "block text-sm font-medium text-neutral-300";

  return (
    <div className="mt-4">
      <h3 className="text-lg font-semibold">Step 2 of 4: Map columns</h3>
      <p className="mt-1 text-sm text-neutral-400">
        Check the detected mapping and correct it. Easting and
        northing are required; the rest are optional.
      </p>

      <div className={fieldRow}>
        <span className={labelClass}>Point code</span>
        <div className="mt-1 flex flex-wrap gap-4 text-sm">
          <label>
            <input
              type="radio"
              name="code-mode"
              checked={codeMode === "column"}
              onChange={() => setCodeMode("column")}
            />{" "}
            Code column
          </label>
          <label>
            <input
              type="radio"
              name="code-mode"
              checked={codeMode === "generated"}
              onChange={() => setCodeMode("generated")}
            />{" "}
            Generate codes
          </label>
          <label>
            <input
              type="radio"
              name="code-mode"
              checked={codeMode === "reject"}
              onChange={() => setCodeMode("reject")}
            />{" "}
            Reject rows without a code
          </label>
        </div>
        {codeMode === "column" && (
          <select
            aria-label="Code column"
            className={selectClass}
            value={
              mapping.code.kind === "column"
                ? optionFromRef(mapping.code.column)
                : ""
            }
            onChange={(event) =>
              update({
                ...mapping,
                code: {
                  kind: "column",
                  column: refFromOption(event.target.value),
                },
              })
            }
          >
            <option value="">Not mapped</option>
            {columns.map((column) => (
              <option key={column.value} value={column.value}>
                {column.label}
              </option>
            ))}
          </select>
        )}
        {codeMode === "generated" && (
          <label className="mt-2 block text-sm">
            Prefix (codes become PREFIX-0001, PREFIX-0002, …)
            <input
              aria-label="Code prefix"
              className={selectClass}
              value={codePrefix}
              onChange={(event) =>
                update({
                  ...mapping,
                  code: { kind: "generated", prefix: event.target.value },
                })
              }
            />
          </label>
        )}
        {codeMode === "reject" && (
          <p className="mt-1 text-sm text-neutral-400">
            Rows without a code will be rejected in the preview (§4.4).
          </p>
        )}
      </div>

      {(
        [
          ["easting", "Easting (X)", true],
          ["northing", "Northing (Y)", true],
          ["elevation", "Elevation (Z)", false],
          ["description", "Description", false],
        ] as const
      ).map(([field, label, required]) => (
        <div key={field} className={fieldRow}>
          <label className={labelClass} htmlFor={`mapping-${field}`}>
            {label}
            {required ? " (required)" : ""}
          </label>
          <select
            id={`mapping-${field}`}
            className={selectClass}
            value={optionFromRef(mapping[field])}
            onChange={(event) => {
              const ref = refFromOption(event.target.value);
              if (field === "easting") {
                update({ ...mapping, easting: ref });
              } else if (field === "northing") {
                update({ ...mapping, northing: ref });
              } else {
                updateOptional(field, event.target.value);
              }
            }}
          >
            <option value="">Not mapped</option>
            {columns.map((column) => (
              <option key={column.value} value={column.value}>
                {column.label}
              </option>
            ))}
          </select>
        </div>
      ))}

      <div className={fieldRow}>
        <label className={labelClass} htmlFor="mapping-heightKind">
          Height kind
        </label>
        <select
          id="mapping-heightKind"
          className={selectClass}
          value={heightKindValue}
          onChange={(event) => setHeightKind(event.target.value)}
        >
          <option value="">Unknown (default)</option>
          <option value="const:orthometric">Constant: orthometric</option>
          <option value="const:ellipsoidal">Constant: ellipsoidal</option>
          <option value="const:unknown">Constant: unknown</option>
          {columns.map((column) => (
            <option key={column.value} value={column.value}>
              Column: {column.label}
            </option>
          ))}
        </select>
      </div>

      {(
        [
          ["sigmaE", "Accuracy σE"],
          ["sigmaN", "Accuracy σN"],
          ["sigmaH", "Accuracy σH"],
          ["fix", "Fix"],
        ] as const
      ).map(([field, label]) => (
        <div key={field} className={fieldRow}>
          <label className={labelClass} htmlFor={`mapping-${field}`}>
            {label}
          </label>
          <select
            id={`mapping-${field}`}
            className={selectClass}
            value={optionFromRef(mapping.accuracy?.[field])}
            onChange={(event) =>
              updateAccuracy({ [field]: refFromOption(event.target.value) })
            }
          >
            <option value="">Not mapped</option>
            {columns.map((column) => (
              <option key={column.value} value={column.value}>
                {column.label}
              </option>
            ))}
          </select>
        </div>
      ))}

      {mapping.ignoredColumns.length > 0 && (
        <p className="mt-4 text-sm text-amber-300">
          Ignored columns (reported as warnings, never blocking):{" "}
          {mapping.ignoredColumns.map(refLabel).join(", ")}
        </p>
      )}

      {headers === null && (
        <div className="mt-4 rounded border border-neutral-700 p-3">
          <p className="text-sm font-medium text-neutral-300">
            No header row — the mapping is positional. Check the
            sample rows below, then confirm the column order before
            running the preview.
          </p>
          <p className="mt-1 text-sm text-neutral-400">
            A numeric code in the first column can look like an
            easting: if the first column is a code, map it as the
            code column (or reject rows without a code) and do not
            leave it as easting.
          </p>
          <table className="mt-2 w-full text-left text-sm">
            <thead>
              <tr>
                {Array.from({ length: fieldCount }, (_, index) => (
                  <th
                    key={index}
                    className="px-2 py-1 font-medium text-neutral-300"
                  >
                    Column {index + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sampleRows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {Array.from({ length: fieldCount }, (_, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="px-2 py-1 text-neutral-400"
                    >
                      {row[cellIndex] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <label className="mt-2 block text-sm">
            <input
              type="checkbox"
              checked={positionalConfirmed}
              onChange={(event) =>
                setPositionalConfirmed(event.target.checked)
              }
            />{" "}
            I checked the sample rows — the columns are mapped
            correctly
          </label>
        </div>
      )}

      {localError !== null && (
        <p role="alert" className="mt-4 text-sm text-red-400">
          {localError}
        </p>
      )}

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          className="rounded border border-neutral-600 px-3 py-1 text-sm"
          disabled={working}
          onClick={() => setImportStep("file")}
        >
          Back
        </button>
        <button
          type="button"
          className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={working || (headers === null && !positionalConfirmed)}
          onClick={runPreview}
        >
          {working ? "Running preview…" : "Run preview"}
        </button>
      </div>
    </div>
  );
}
