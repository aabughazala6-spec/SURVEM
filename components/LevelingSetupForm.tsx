/**
 * One leveling setup row — SURVEM-PS-12 P-04 (§4.1, §6.1).
 *
 * From/to station codes (datalist suggestions live in the
 * panel), the backsight/foresight staff readings, the optional
 * setup distance (D-138/D-140), the optional linked `level`
 * observation (D-141), and the optional intermediate sights
 * (D-139) — each intermediate is observed from this setup's
 * instrument height and takes this setup's correction; it has
 * no role in the closure.
 */

"use client";

import { useT } from "../lib/i18n/provider";
import type { LevelingSetupDraft } from "../lib/leveling-request";

const INPUT_CLASS =
  "block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm";
const LABEL_CLASS =
  "mb-1 mt-2 block text-sm font-medium text-neutral-300";

export default function LevelingSetupForm({
  index,
  setup,
  disabled,
  canRemove,
  onField,
  onRemove,
  onAddIntermediate,
  onIntermediateField,
  onRemoveIntermediate,
}: {
  index: number;
  setup: LevelingSetupDraft;
  disabled: boolean;
  canRemove: boolean;
  onField: (
    field:
      | "fromCode"
      | "toCode"
      | "backsight"
      | "foresight"
      | "distance"
      | "observationId",
    value: string,
  ) => void;
  onRemove: () => void;
  onAddIntermediate: () => void;
  onIntermediateField: (
    intermediateIndex: number,
    field: "code" | "reading",
    value: string,
  ) => void;
  onRemoveIntermediate: (intermediateIndex: number) => void;
}) {
  const { t } = useT();
  const n = index + 1;
  return (
    <div className="mt-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <p className="text-sm font-medium text-neutral-300">
        {t("level.setupN", { n })}
      </p>
      <label htmlFor={`leveling-setup-${index}-from`} className={LABEL_CLASS}>
        {t("level.setupFrom", { n })}
      </label>
      <input
        id={`leveling-setup-${index}-from`}
        dir="ltr"
        className={INPUT_CLASS}
        list="leveling-point-codes"
        value={setup.fromCode}
        disabled={disabled}
        onChange={(event) => onField("fromCode", event.target.value)}
      />
      <label htmlFor={`leveling-setup-${index}-to`} className={LABEL_CLASS}>
        {t("level.setupTo", { n })}
      </label>
      <input
        id={`leveling-setup-${index}-to`}
        dir="ltr"
        className={INPUT_CLASS}
        list="leveling-point-codes"
        value={setup.toCode}
        disabled={disabled}
        onChange={(event) => onField("toCode", event.target.value)}
      />
      <label
        htmlFor={`leveling-setup-${index}-backsight`}
        className={LABEL_CLASS}
      >
        {t("level.setupBacksight", { n })}
      </label>
      <input
        id={`leveling-setup-${index}-backsight`}
        inputMode="decimal"
        dir="ltr"
        className={INPUT_CLASS}
        value={setup.backsight}
        disabled={disabled}
        onChange={(event) => onField("backsight", event.target.value)}
      />
      <label
        htmlFor={`leveling-setup-${index}-foresight`}
        className={LABEL_CLASS}
      >
        {t("level.setupForesight", { n })}
      </label>
      <input
        id={`leveling-setup-${index}-foresight`}
        inputMode="decimal"
        dir="ltr"
        className={INPUT_CLASS}
        value={setup.foresight}
        disabled={disabled}
        onChange={(event) => onField("foresight", event.target.value)}
      />
      <label
        htmlFor={`leveling-setup-${index}-distance`}
        className={LABEL_CLASS}
      >
        {t("level.setupDistance", { n })}
      </label>
      <input
        id={`leveling-setup-${index}-distance`}
        inputMode="decimal"
        dir="ltr"
        className={INPUT_CLASS}
        value={setup.distance}
        disabled={disabled}
        onChange={(event) => onField("distance", event.target.value)}
      />
      <label
        htmlFor={`leveling-setup-${index}-observation`}
        className={LABEL_CLASS}
      >
        {t("level.setupObservation", { n })}
      </label>
      <input
        id={`leveling-setup-${index}-observation`}
        dir="ltr"
        className={INPUT_CLASS}
        list="leveling-observation-ids"
        value={setup.observationId}
        disabled={disabled}
        onChange={(event) => onField("observationId", event.target.value)}
      />

      {setup.intermediates.length > 0 && (
        <p className="mt-3 text-sm font-medium text-neutral-300">
          {t("level.intermediates")}
        </p>
      )}
      {setup.intermediates.map((intermediate, m) => (
        <div key={m}>
          <label
            htmlFor={`leveling-setup-${index}-intermediate-${m}-code`}
            className={LABEL_CLASS}
          >
            {t("level.intermediateCode", { n, m: m + 1 })}
          </label>
          <input
            id={`leveling-setup-${index}-intermediate-${m}-code`}
            dir="ltr"
            className={INPUT_CLASS}
            list="leveling-point-codes"
            value={intermediate.code}
            disabled={disabled}
            onChange={(event) =>
              onIntermediateField(m, "code", event.target.value)
            }
          />
          <label
            htmlFor={`leveling-setup-${index}-intermediate-${m}-reading`}
            className={LABEL_CLASS}
          >
            {t("level.intermediateReading", { n, m: m + 1 })}
          </label>
          <input
            id={`leveling-setup-${index}-intermediate-${m}-reading`}
            inputMode="decimal"
            dir="ltr"
            className={INPUT_CLASS}
            value={intermediate.reading}
            disabled={disabled}
            onChange={(event) =>
              onIntermediateField(m, "reading", event.target.value)
            }
          />
          <button
            type="button"
            className="mt-2 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
            disabled={disabled}
            onClick={() => onRemoveIntermediate(m)}
          >
            {t("level.removeIntermediate", { n, m: m + 1 })}
          </button>
        </div>
      ))}
      <button
        type="button"
        className="mt-3 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
        disabled={disabled}
        onClick={onAddIntermediate}
      >
        {t("level.addIntermediate", { n })}
      </button>

      {canRemove && (
        <button
          type="button"
          className="ms-2 mt-3 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
          disabled={disabled}
          onClick={onRemove}
        >
          {t("level.removeSetup", { n })}
        </button>
      )}
    </div>
  );
}
