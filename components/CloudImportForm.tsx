/**
 * Point-cloud import form — SURVEM-PS-20: file -> dry-run
 * stats (FR-01) -> declaration (D-281) -> decimation
 * (D-274) -> save. Split from CloudPanel by the 500-line
 * rule; state lives in the panel.
 */
"use client";
import { useState, type ReactNode } from "react";
import { CRS_IDS } from "../lib/crs-types";
import { checkCloudFileSize, type CloudDryRun } from "../lib/cloud-parse";
import {
  CLOUD_DECIMATION_METHODS, CLOUD_SOURCES,
  type CloudDecimationMethod, type CloudSource,
} from "../lib/cloud-types";
import {
  CLOUD_DECIMATION_KEYS, CLOUD_SOURCE_KEYS, HEIGHT_KIND_KEYS,
} from "../lib/i18n/enum-keys";
import type { MessageKey } from "../lib/i18n/en";
import { useT } from "../lib/i18n/provider";
import { HEIGHT_KINDS, type HeightKind } from "../lib/types";
import { Ltr } from "./Iso";
const inputClass = "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const buttonClass = "rounded bg-neutral-100 px-3 py-1 text-sm font-semibold text-neutral-900 disabled:opacity-50";
const noteClass = "text-sm text-neutral-400";
const warnClass = "text-sm text-amber-300";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm text-neutral-300">{label}{children}</label>;
}
export interface CloudImportFormProps {
  working: boolean;
  dry: CloudDryRun | null;
  fileName: string;
  fileSize: number;
  crs: string; setCrs: (v: string) => void;
  heightKind: HeightKind; setHeightKind: (v: HeightKind) => void;
  source: CloudSource; setSource: (v: CloudSource) => void;
  capturedAt: string; setCapturedAt: (v: string) => void;
  decMethod: CloudDecimationMethod; setDecMethod: (v: CloudDecimationMethod) => void;
  decCell: string; setDecCell: (v: string) => void;
  decSeed: string; setDecSeed: (v: string) => void;
  decTarget: string; setDecTarget: (v: string) => void;
  onFile: (file: File | undefined) => void;
  onSaveImport: () => void;
}
export default function CloudImportForm(props: CloudImportFormProps) {
  const { t } = useT();
  const [fileTooLarge, setFileTooLarge] = useState(false);
  const { working, dry, fileName, fileSize, crs, setCrs, heightKind,
    setHeightKind, source, setSource, capturedAt, setCapturedAt,
    decMethod, setDecMethod, decCell, setDecCell, decSeed, setDecSeed,
    decTarget, setDecTarget, onFile, onSaveImport } = props;
  const select = (value: string, onChange: (v: string) => void,
    options: readonly string[], keys: Record<string, MessageKey>) => (
    <select className={inputClass} value={value} disabled={working}
      onChange={(e) => onChange(e.target.value)}>
      {options.map((option) => (
        <option key={option} value={option}>{t(keys[option] as MessageKey)}</option>
      ))}
    </select>
  );
  const numInput = (value: string, onChange: (v: string) => void) => (
    <input className={inputClass} value={value} disabled={working}
      inputMode="decimal" dir="ltr" onChange={(e) => onChange(e.target.value)} />
  );
  return (
<div className="space-y-3">
  <h3 className="text-sm font-semibold text-neutral-200">{t("cloud.importTitle")}</h3>
  <Field label={t("cloud.importFile")}>
    <input type="file" accept=".las,.xyz,.csv,.txt,.laz" className={inputClass} disabled={working}
      onChange={(e) => {
        const file = e.target.files?.[0];
        // M2: refuse by name from file.size BEFORE onFile
        // reads the bytes (arrayBuffer in the panel).
        if (file !== undefined && checkCloudFileSize(file.size) !== null) {
          setFileTooLarge(true);
          e.target.value = "";
          return;
        }
        setFileTooLarge(false);
        onFile(file);
      }} />
  </Field>
  {fileTooLarge && (
    <p role="alert" className={warnClass}>{t("cloud.error.cloud-file-too-large")}</p>
  )}
  {dry !== null && (
    <div className="space-y-3 text-sm text-neutral-300">
      <p className="font-semibold text-neutral-200">{t("cloud.dryRun")}</p>
      <ul className="space-y-1">
        <li><Ltr>{`${t("cloud.stats.fileName")}: ${fileName} • ${t("cloud.stats.fileSize")}: ${fileSize}`}</Ltr></li>
        <li><Ltr>{`${t("cloud.stats.format")}: ${dry.format}${dry.formatVersion === null ? "" : ` ${dry.formatVersion}`} • ${t("cloud.stats.rawCount")}: ${dry.stats.rawCount}`}</Ltr></li>
        <li><Ltr>{`${t("cloud.stats.eastingRange")}: ${dry.stats.minEasting} – ${dry.stats.maxEasting}`}</Ltr></li>
        <li><Ltr>{`${t("cloud.stats.northingRange")}: ${dry.stats.minNorthing} – ${dry.stats.maxNorthing}`}</Ltr></li>
        <li><Ltr>{`${t("cloud.stats.elevationRange")}: ${dry.stats.minElevation} – ${dry.stats.maxElevation}`}</Ltr></li>
        <li><Ltr>{`${t("cloud.stats.classCounts")}: ${Object.entries(dry.stats.classCounts).map(([k, v]) => `${k}: ${v}`).join(", ")}`}</Ltr></li>
        <li>{dry.stats.hasIntensity ? t("cloud.stats.hasIntensity") : t("cloud.stats.noIntensity")}</li>
      </ul>
      {dry.stats.unclassified && <p className={warnClass}>{t("cloud.stats.unclassified")}</p>}
      <p className="font-semibold text-neutral-200">{t("cloud.declareTitle")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("cloud.crs")}>
          <select className={inputClass} value={crs} disabled={working}
            onChange={(e) => setCrs(e.target.value)}>
            <option value="">{t("cloud.crsChoose")}</option>
            {CRS_IDS.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
          {crs === "" && <span className="mt-1 block text-amber-300">{t("cloud.crsRequired")}</span>}
        </Field>
        <Field label={t("cloud.heightKind")}>{select(heightKind, (v) => setHeightKind(v as HeightKind), HEIGHT_KINDS, HEIGHT_KIND_KEYS)}</Field>
        <Field label={t("cloud.source")}>{select(source, (v) => setSource(v as CloudSource), CLOUD_SOURCES, CLOUD_SOURCE_KEYS)}</Field>
        <Field label={t("cloud.capturedAt")}>
          <input type="date" className={inputClass} value={capturedAt} disabled={working}
            onChange={(e) => setCapturedAt(e.target.value)} />
        </Field>
      </div>
      {heightKind !== "orthometric" && <p className={warnClass}>{t("cloud.heightUncertain")}</p>}
      <p className="font-semibold text-neutral-200">{t("cloud.decimationTitle")}</p>
      <p className={noteClass}>{t("cloud.decimationNote")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("cloud.decimationMethod")}>
          {select(decMethod, (v) => setDecMethod(v as CloudDecimationMethod),
            CLOUD_DECIMATION_METHODS, CLOUD_DECIMATION_KEYS)}
        </Field>
        {decMethod.startsWith("grid") && (
          <Field label={t("cloud.decimationCellSize")}>{numInput(decCell, setDecCell)}</Field>
        )}
        {decMethod === "seeded-sample" && (
          <Field label={t("cloud.decimationSeed")}>{numInput(decSeed, setDecSeed)}</Field>
        )}
        <Field label={t("cloud.decimationTarget")}>{numInput(decTarget, setDecTarget)}</Field>
      </div>
      <button type="button" className={buttonClass} disabled={working || crs === ""}
        onClick={onSaveImport}>
        {t("cloud.saveImport")}
      </button>
    </div>
  )}
</div>
  );
}
