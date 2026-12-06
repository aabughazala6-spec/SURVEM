/**
 * COGO input fields — SURVEM-PS-04 P-04 (§6.4, §4.2, §4.3).
 *
 * One field set per function. Point codes are text inputs with a
 * `<datalist>` of the active points on the loaded page — the user
 * can also type any code (a dataset with more than one page of
 * points is not limited to page 1; the data layer resolves the code
 * and reports a missing one by name). Azimuths accept decimal
 * degrees or a strict DMS string (§4.3); distances and radii are
 * metres (D-19). The component holds no state: the store owns the
 * inputs, so a function switch or a dataset switch cannot leave
 * stale fields behind.
 */

"use client";

import type { CogoFunction, CogoPoint } from "../lib/cogo-types";
import type { CogoInputField, CogoInputs } from "../lib/cogo-request";

/** Azimuth hint shown under every azimuth field (§4.3, D-26). */
const AZIMUTH_HINT =
  "Decimal degrees (e.g. 45.1234) or DMS like 45°07'24.2\" — clockwise from grid north, 0–360°.";

function PointCodeField({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-sm font-medium text-neutral-300"
      >
        {label}
      </label>
      <input
        id={id}
        type="text"
        list="cogo-point-codes"
        value={value}
        disabled={disabled}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
      />
    </div>
  );
}

/**
 * The From slot when a transient coordinate is set (§4.2 chaining):
 * read-only — the coordinate came from the last result, not from a
 * stored point — with a clear button that restores the code field.
 */
function TransientFromField({
  point,
  disabled,
  onClear,
}: {
  point: CogoPoint;
  disabled: boolean;
  onClear: () => void;
}) {
  return (
    <div>
      <p className="mb-1 block text-sm font-medium text-neutral-300">
        From point — transient coordinate (§4.2)
      </p>
      <p className="text-sm">
        E {point.easting.toFixed(3)}, N {point.northing.toFixed(3)} m —
        computed, not saved as a point
      </p>
      <button
        type="button"
        className="mt-1 text-sm text-sky-400 underline disabled:opacity-50"
        disabled={disabled}
        onClick={onClear}
      >
        Clear — use a point code instead
      </button>
    </div>
  );
}

function AzimuthField({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-sm font-medium text-neutral-300"
      >
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        disabled={disabled}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
      />
      <p className="mt-1 text-sm text-neutral-400">{AZIMUTH_HINT}</p>
    </div>
  );
}

function NumberField({
  id,
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-sm font-medium text-neutral-300"
      >
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={value}
        disabled={disabled}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
      />
      <p className="mt-1 text-sm text-neutral-400">{hint}</p>
    </div>
  );
}

export default function CogoInputs({
  fn,
  inputs,
  pointCodes,
  disabled,
  transientFrom,
  onClearTransientFrom,
  onInput,
  onVertex,
  onAddVertex,
  onRemoveVertex,
}: {
  fn: CogoFunction;
  inputs: CogoInputs;
  /** Codes of the active points on the loaded page (datalist suggestions). */
  pointCodes: string[];
  /** True while a run or save is in flight. */
  disabled: boolean;
  /** Transient From coordinate (§4.2) — replaces the From code field while set. */
  transientFrom: CogoPoint | null;
  onClearTransientFrom: () => void;
  onInput: (field: CogoInputField, value: string) => void;
  onVertex: (index: number, value: string) => void;
  onAddVertex: () => void;
  onRemoveVertex: (index: number) => void;
}) {
  // The From slot is either a point code or a transient coordinate
  // (§4.2) — never both. Polygon has no From slot, so the transient
  // never renders there.
  const fromField =
    transientFrom !== null ? (
      <TransientFromField
        point={transientFrom}
        disabled={disabled}
        onClear={onClearTransientFrom}
      />
    ) : (
      <PointCodeField
        id="cogo-from"
        label="From point"
        value={inputs.from}
        disabled={disabled}
        onChange={(value) => onInput("from", value)}
      />
    );

  return (
    <div className="mt-4 space-y-3">
      {/* Shared suggestion list for every point-code field. */}
      <datalist id="cogo-point-codes">
        {pointCodes.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>

      {(fn === "inverse" ||
        fn === "forward" ||
        fn === "bearingBearing" ||
        fn === "distanceDistance" ||
        fn === "offset") && fromField}

      {fn === "angle" && (
        <>
          <PointCodeField
            id="cogo-at"
            label="Vertex point"
            value={inputs.at}
            disabled={disabled}
            onChange={(value) => onInput("at", value)}
          />
          {fromField}
        </>
      )}

      {(fn === "inverse" || fn === "angle") && (
        <PointCodeField
          id="cogo-to"
          label="To point"
          value={inputs.to}
          disabled={disabled}
          onChange={(value) => onInput("to", value)}
        />
      )}

      {(fn === "forward" || fn === "offset") && (
        <>
          <AzimuthField
            id="cogo-azimuth"
            label="Azimuth (°)"
            value={inputs.azimuth}
            disabled={disabled}
            onChange={(value) => onInput("azimuth", value)}
          />
          <NumberField
            id="cogo-distance"
            label="Distance (m)"
            hint={
              fn === "offset"
                ? "Signed metres: positive is right of the azimuth, negative is left (D-25). Zero is rejected."
                : "Horizontal metres. Zero or negative is rejected."
            }
            value={inputs.distance}
            disabled={disabled}
            onChange={(value) => onInput("distance", value)}
          />
        </>
      )}

      {fn === "bearingBearing" && (
        <>
          <AzimuthField
            id="cogo-azimuth1"
            label="Azimuth 1 (°)"
            value={inputs.azimuth1}
            disabled={disabled}
            onChange={(value) => onInput("azimuth1", value)}
          />
          <PointCodeField
            id="cogo-to"
            label="To point"
            value={inputs.to}
            disabled={disabled}
            onChange={(value) => onInput("to", value)}
          />
          <AzimuthField
            id="cogo-azimuth2"
            label="Azimuth 2 (°)"
            value={inputs.azimuth2}
            disabled={disabled}
            onChange={(value) => onInput("azimuth2", value)}
          />
        </>
      )}

      {fn === "distanceDistance" && (
        <>
          <NumberField
            id="cogo-radius1"
            label="Radius 1 (m)"
            hint="Radius of the circle around the From point. Zero or negative is rejected."
            value={inputs.radius1}
            disabled={disabled}
            onChange={(value) => onInput("radius1", value)}
          />
          <PointCodeField
            id="cogo-to"
            label="To point"
            value={inputs.to}
            disabled={disabled}
            onChange={(value) => onInput("to", value)}
          />
          <NumberField
            id="cogo-radius2"
            label="Radius 2 (m)"
            hint="Radius of the circle around the To point. Zero or negative is rejected."
            value={inputs.radius2}
            disabled={disabled}
            onChange={(value) => onInput("radius2", value)}
          />
        </>
      )}

      {fn === "polygon" && (
        <>
          <p className="text-sm text-neutral-400">
            Polygon vertices in order (at least 3 distinct points). The
            ring closes automatically; area is always positive and the
            centroid is the same for clockwise and counter-clockwise
            order (D-34).
          </p>
          {inputs.vertices.map((code, index) => (
            <div key={index} className="flex items-end gap-2">
              <div className="flex-1">
                <PointCodeField
                  id={`cogo-vertex-${index}`}
                  label={`Vertex ${index + 1}`}
                  value={code}
                  disabled={disabled}
                  onChange={(value) => onVertex(index, value)}
                />
              </div>
              {inputs.vertices.length > 3 && (
                <button
                  type="button"
                  className="rounded border border-neutral-600 px-2 py-1 text-sm disabled:opacity-50"
                  disabled={disabled}
                  onClick={() => onRemoveVertex(index)}
                  aria-label={`Remove vertex ${index + 1}`}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="rounded border border-neutral-600 px-3 py-1 text-sm disabled:opacity-50"
            disabled={disabled}
            onClick={onAddVertex}
          >
            Add vertex
          </button>
        </>
      )}
    </div>
  );
}
