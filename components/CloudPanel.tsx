/**
 * Point-cloud panel — SURVEM-PS-20 (D-269–D-288). Lazy;
 * honest empty / not-a-point-cloud states (D-270); import
 * form in CloudImportForm.tsx. Decimated uniform-scale
 * canvas + shown-N-of-M (D-276/M9), colour modes (D-277),
 * DTM (D-284) + section (D-283), ground named exactly
 * (D-278). Original + points LOCAL ONLY (D-273a/D-279);
 * LAZ refused (D-275); archived frozen (D-286); Field
 * view-only; exports gated + recorded (M8). Display only.
 */
"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CRS_IDS } from "../lib/crs-types";
import { chooseDecimation, decimateCloud, displayDecimate } from "../lib/cloud-decimate";
import { cloudColor, deriveDtm, deriveSection } from "../lib/cloud-derive";
import { checkCloudFileSize, dryRunCloudFile, parseCloudFile, sha256Hex, type CloudDryRun } from "../lib/cloud-parse";
import { getCloudPoints, listCloudProducts, listClouds, saveCloudImport, saveCloudProduct, } from "../lib/cloud-records";
import { CLOUD_COLOR_MODES, CLOUD_DECIMATION_METHODS, CLOUD_DTM_CELL_RULES, CLOUD_GROUND_SELECTIONS, CLOUD_MAX_STORED_POINTS, CLOUD_SOURCES, type CloudColorMode, type CloudDecimationMethod, type CloudDtmCellRule, type CloudDtmParams, type CloudDtmResult, type CloudGroundSelection, type CloudPointArrays, type CloudProductRecord, type CloudRefusal, type CloudSectionParams, type CloudSectionResult, type CloudSource, type PointCloudRecord, } from "../lib/cloud-types";
import { generateCloudExport } from "../lib/export-cloud";
import { localizeMessage } from "../lib/i18n/errors";
import { CLOUD_COLOR_KEYS, CLOUD_DECIMATION_KEYS, CLOUD_DTM_RULE_KEYS, CLOUD_GROUND_KEYS, CLOUD_PRODUCT_KEYS, CLOUD_SOURCE_KEYS, HEIGHT_KIND_KEYS, } from "../lib/i18n/enum-keys";
import type { MessageKey } from "../lib/i18n/en";
import { useT } from "../lib/i18n/provider";
import { getMembershipRole } from "../lib/memberships";
import { selectActiveDataset, selectActiveProject, useSurvemStore } from "../lib/store";
import { THEME_EVENT, currentTheme, type Theme } from "../lib/theme";
import { HEIGHT_KINDS, type HeightKind, type ProjectRole } from "../lib/types";
import { Ltr } from "./Iso";
import CloudImportForm from "./CloudImportForm";
const inputClass = "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const buttonClass = "rounded bg-neutral-100 px-3 py-1 text-sm font-semibold text-neutral-900 disabled:opacity-50";
const labelClass = "block text-sm text-neutral-300";
const noteClass = "text-sm text-neutral-400";
const warnClass = "text-sm text-amber-300";
function parseNum(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}
function download(fileName: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  // Deferred revoke (immediate can cancel the download).
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Uniform (equal x/y) scale, letterbox-centred — never
 *  stretched (M9). x=offsetX+(v-minX)*scale,
 *  y=offsetY-(v-minY)*scale; zero spans centre. */
export function uniformScaleTransform(
  width: number, height: number, spanX: number, spanY: number, pad = 4,
): { scale: number; offsetX: number; offsetY: number } {
  const availW = Math.max(width - 2 * pad, 1);
  const availH = Math.max(height - 2 * pad, 1);
  const scaleX = spanX > 0 ? availW / spanX : Infinity;
  const scaleY = spanY > 0 ? availH / spanY : Infinity;
  const scale = Number.isFinite(Math.min(scaleX, scaleY))
    ? Math.min(scaleX, scaleY) : 1;
  const drawnW = Math.max(spanX, 0) * scale;
  const drawnH = Math.max(spanY, 0) * scale;
  return { scale, offsetX: (width - drawnW) / 2, offsetY: (height + drawnH) / 2 };
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className={labelClass}>{label}{children}</label>;
}
type CloudExportKind = "cloud-xyz" | "cloud-section";

export default function CloudPanel() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  // Batch6: profile-canvas ink follows the theme (ramps are
  // mid-tone and legible in both; intensity white end declared).
  const [theme, setTheme] = useState<Theme>(() => currentTheme());
  useEffect(() => {
    const onTheme = (event: Event) => setTheme((event as CustomEvent<Theme>).detail);
    window.addEventListener(THEME_EVENT, onTheme);
    return () => window.removeEventListener(THEME_EVENT, onTheme);
  }, []);
  const projectId = useSurvemStore((s) => s.activeProjectId);
  const datasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const project = useSurvemStore((s) => selectActiveProject(s));
  const archived = dataset?.status === "archived" || project?.status === "archived";
  const [role, setRole] = useState<ProjectRole | null>(null); const [roleLoaded, setRoleLoaded] = useState(false);
  const [clouds, setClouds] = useState<PointCloudRecord[]>([]); const [products, setProducts] = useState<CloudProductRecord[]>([]);
  const [selectedId, setSelectedId] = useState(""); const [points, setPoints] = useState<CloudPointArrays | null>(null);
  const [pointsChecked, setPointsChecked] = useState(false); const [colorMode, setColorMode] = useState<CloudColorMode>("height");
  const [error, setError] = useState<CloudRefusal | null>(null); const [exportError, setExportError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const bytesRef = useRef<Uint8Array | null>(null);
  const loadSeqRef = useRef(0);
  const [fileName, setFileName] = useState(""); const [fileSize, setFileSize] = useState(0);
  const [dry, setDry] = useState<CloudDryRun | null>(null); const [crs, setCrs] = useState("");
  const [heightKind, setHeightKind] = useState<HeightKind>("unknown"); const [source, setSource] = useState<CloudSource>("drone");
  const [capturedAt, setCapturedAt] = useState(""); const [decMethod, setDecMethod] = useState<CloudDecimationMethod>("none");
  const [decCell, setDecCell] = useState("1"); const [decSeed, setDecSeed] = useState("42");
  const [decTarget, setDecTarget] = useState(String(CLOUD_MAX_STORED_POINTS)); const [ground, setGround] = useState<CloudGroundSelection>("ground-class");
  const [groundCell, setGroundCell] = useState("2"); const [dtmCell, setDtmCell] = useState("1");
  const [dtmRule, setDtmRule] = useState<CloudDtmCellRule>("min"); const [dtmPreview, setDtmPreview] = useState<{ params: CloudDtmParams; result: CloudDtmResult } | null>(null);
  const [sec, setSec] = useState({ sE: "", sN: "", eE: "", eN: "", strip: "2" });
  const [sectionPreview, setSectionPreview] = useState<{ params: CloudSectionParams; result: CloudSectionResult } | null>(null);
  const planRef = useRef<HTMLCanvasElement | null>(null);
  const profileRef = useRef<HTMLCanvasElement | null>(null);
  const selected = clouds.find((c) => c.id === selectedId) ?? null;
  const canWrite = role === "admin" || role === "engineer";
  const frozen = archived || !canWrite;
  async function loadPoints(cloudId: string, seq: number): Promise<void> {
    setPointsChecked(false);
    if (cloudId === "" || projectId === null || datasetId === null) {
      setPoints(null); setPointsChecked(true); return;
    }
    const result = await getCloudPoints(projectId, datasetId, cloudId, undefined, actingUserId);
    if (seq !== loadSeqRef.current) return; // stale load
    setPoints(result.ok ? result.value : null);
    if (!result.ok && result.refusal.code !== "cloud-points-not-local") setError(result.refusal);
    setPointsChecked(true);
  }
  async function reload(selectId?: string): Promise<void> {
    if (projectId === null || datasetId === null) return;
    const seq = ++loadSeqRef.current;
    const [loadedRole, cloudsResult, productsResult] = await Promise.all([
      getMembershipRole(projectId, actingUserId),
      listClouds(projectId, datasetId, {}, undefined, actingUserId),
      listCloudProducts(projectId, datasetId, {}, undefined, actingUserId)]);
    if (seq !== loadSeqRef.current) return; // stale load
    setRole(loadedRole);
    setRoleLoaded(true);
    const loadedClouds = cloudsResult.ok ? cloudsResult.value : [];
    if (!cloudsResult.ok) setError(cloudsResult.refusal);
    setClouds(loadedClouds);
    setProducts(productsResult.ok ? productsResult.value : []);
    const nextId = selectId ?? (loadedClouds[0]?.id ?? "");
    setSelectedId(nextId);
    await loadPoints(nextId, seq);
  }
  useEffect(() => {
    if (!open) return;
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId, datasetId, actingUserId]);
  const display = useMemo(
    () => (points === null ? null : displayDecimate(points)), [points]);
  useEffect(() => {
    const canvas = planRef.current;
    if (canvas === null || display === null || selected === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const { minEasting, maxEasting, minNorthing, maxNorthing } = selected.stats;
    const view = uniformScaleTransform(canvas.width, canvas.height,
      maxEasting - minEasting, maxNorthing - minNorthing);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < display.points.count; i += 1) {
      const x = view.offsetX + ((display.points.easting[i] ?? 0) - minEasting) * view.scale;
      const y = view.offsetY - ((display.points.northing[i] ?? 0) - minNorthing) * view.scale;
      ctx.fillStyle = cloudColor(display.points, i, colorMode, selected.stats);
      ctx.fillRect(x, y, 2, 2);
    }
  }, [display, colorMode, selected]);
  useEffect(() => {
    const canvas = profileRef.current;
    if (canvas === null || sectionPreview === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    const pts = sectionPreview.result.points;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (pts.length === 0) return;
    let minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minZ = Math.min(minZ, p.elevation); maxZ = Math.max(maxZ, p.elevation); }
    const view = uniformScaleTransform(canvas.width, canvas.height,
      sectionPreview.result.lengthM, maxZ - minZ);
    ctx.fillStyle = theme === "light" ? "#131e2c" : "#e5e5e5";
    for (const p of pts) {
      ctx.fillRect(view.offsetX + p.chainageM * view.scale,
        view.offsetY - (p.elevation - minZ) * view.scale, 2, 2);
    }
  }, [sectionPreview, theme]);
  async function onFile(file: File | undefined): Promise<void> {
    if (file === undefined) return;
    const sizeRefusal = checkCloudFileSize(file.size);
    if (sizeRefusal !== null) { setError(sizeRefusal); return; }
    setWorking(true); setError(null); setDry(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      bytesRef.current = bytes;
      setFileName(file.name); setFileSize(file.size);
      const result = dryRunCloudFile(bytes, file.name);
      if (!result.ok) { setError(result.refusal); return; }
      setDry(result.value);
      const suggested = chooseDecimation(result.value.stats.rawCount, result.value.stats, crs !== "" ? crs : dataset?.crs?.id);
      setDecMethod(suggested.method);
      if (suggested.cellSizeM !== null) setDecCell(String(suggested.cellSizeM));
      setDecTarget(String(suggested.targetCount));
      if (crs === "" && dataset?.crs !== undefined) setCrs(dataset.crs.id);
    } finally { setWorking(false); }
  }
  async function onSaveImport(): Promise<void> {
    const bytes = bytesRef.current;
    if (bytes === null || dry === null || projectId === null || datasetId === null || dataset === null) return;
    if (crs === "") {
      setError({ code: "cloud-crs-undeclared", message: t("cloud.crsRequired") });
      return;
    }
    const cell = parseNum(decCell), seed = parseNum(decSeed), target = parseNum(decTarget);
    if (target === null || (decMethod.startsWith("grid") && cell === null) ||
        (decMethod === "seeded-sample" && seed === null)) {
      setError({ code: "cloud-input-invalid", message: t("cloud.invalidNumber") });
      return;
    }
    setWorking(true); setError(null);
    try {
      const parsed = parseCloudFile(bytes, fileName);
      if (!parsed.ok) { setError(parsed.refusal); return; }
      const decimation = {
        method: decMethod,
        cellSizeM: decMethod.startsWith("grid") ? cell : null,
        seed: decMethod === "seeded-sample" ? seed : null,
        targetCount: Math.floor(target),
      };
      const decimated = decimateCloud(parsed.value.points, decimation, crs);
      if (!decimated.ok) { setError(decimated.refusal); return; }
      const captured = capturedAt === "" ? null : Date.parse(capturedAt);
      const saved = await saveCloudImport(projectId, datasetId, {
        format: dry.format, formatVersion: dry.formatVersion, source,
        capturedAt: captured !== null && Number.isFinite(captured) ? captured : null,
        originalFileName: fileName, originalSizeBytes: fileSize,
        originalHash: await sha256Hex(bytes), crs, heightKind, decimation,
        stats: { ...dry.stats, storedCount: decimated.value.count },
      }, decimated.value, undefined, actingUserId);
      if (!saved.ok) { setError(saved.refusal); return; }
      setDry(null); bytesRef.current = null;
      await reload(saved.value.id);
    } finally { setWorking(false); }
  }
  function groundParams(): { groundSelection: CloudGroundSelection; groundCellSizeM: number | null } | null {
    if (ground !== "lowest-in-cell") return { groundSelection: ground, groundCellSizeM: null };
    const cell = parseNum(groundCell);
    if (cell === null) {
      setError({ code: "cloud-input-invalid", message: t("cloud.invalidNumber") });
      return null;
    }
    return { groundSelection: ground, groundCellSizeM: cell };
  }
  function onDeriveDtm(): void {
    if (points === null) return;
    const cell = parseNum(dtmCell), g = groundParams();
    if (cell === null || g === null) {
      if (cell === null) setError({ code: "cloud-input-invalid", message: t("cloud.invalidNumber") });
      return;
    }
    const params: CloudDtmParams = { cellSizeM: cell, cellRule: dtmRule, ...g };
    const result = deriveDtm(points, params, selected?.crs);
    if (!result.ok) { setError(result.refusal); return; }
    setError(null); setDtmPreview({ params, result: result.value });
  }
  function onDeriveSection(): void {
    if (points === null) return;
    const values = [sec.sE, sec.sN, sec.eE, sec.eN, sec.strip].map(parseNum);
    const g = groundParams();
    if (values.some((v) => v === null) || g === null) {
      if (values.some((v) => v === null)) setError({ code: "cloud-input-invalid", message: t("cloud.invalidNumber") });
      return;
    }
    const [sE, sN, eE, eN, strip] = values as number[];
    const params: CloudSectionParams = {
      line: [[sE ?? 0, sN ?? 0], [eE ?? 0, eN ?? 0]],
      stripWidthM: strip ?? 0, ...g,
    };
    const result = deriveSection(points, params, selected?.crs);
    if (!result.ok) { setError(result.refusal); return; }
    setError(null); setSectionPreview({ params, result: result.value });
  }
  async function onSaveProduct(kind: "dtm-grid" | "cross-section"): Promise<void> {
    if (selected === null || projectId === null || datasetId === null || dataset === null) return;
    setWorking(true); setError(null);
    try {
      const groundSelection = kind === "dtm-grid"
        ? dtmPreview?.params.groundSelection
        : sectionPreview?.params.groundSelection;
      const saved = await saveCloudProduct(projectId, datasetId, {
        cloudId: selected.id, originalHash: selected.originalHash, kind,
        crs: selected.crs, heightKind: selected.heightKind,
        unclassifiedWarning: selected.stats.unclassified || groundSelection === "all-points",
        dtmParams: kind === "dtm-grid" ? dtmPreview?.params ?? null : null,
        dtmResult: kind === "dtm-grid" ? dtmPreview?.result ?? null : null,
        sectionParams: kind === "cross-section" ? sectionPreview?.params ?? null : null,
        sectionResult: kind === "cross-section" ? sectionPreview?.result ?? null : null,
      }, undefined, actingUserId);
      if (!saved.ok) { setError(saved.refusal); return; }
      await reload(selected.id);
    } finally { setWorking(false); }
  }
  async function onSelect(id: string): Promise<void> {
    if (id === "") { return; }
    setSelectedId(id); setDtmPreview(null); setSectionPreview(null);
    setError(null); setExportError(null);
    await loadPoints(id, ++loadSeqRef.current);
  }
  // M8: downloads go through the gated export (role +
  // archived freeze + ExportRecord/audit) — never direct.
  async function onExport(kind: CloudExportKind, productId: string | undefined) {
    if (selected === null || projectId === null || datasetId === null) return;
    setWorking(true); setExportError(null);
    try {
      const result = await generateCloudExport(projectId, datasetId,
        kind === "cloud-xyz"
          ? { kind, cloudId: selected.id }
          : { kind, cloudId: selected.id, productId: productId ?? "" },
        undefined, actingUserId);
      if (!result.ok) { setExportError(result.errors.join("; ")); return; }
      // Context moved mid-export: record stands, download withheld.
      const nowState = useSurvemStore.getState();
      if (nowState.activeProjectId !== projectId || nowState.activeDatasetId !== datasetId) return;
      download(result.value.file.fileName, result.value.bytes);
    } finally { setWorking(false); }
  }
  const select = (value: string, onChange: (v: string) => void, options: readonly string[],
    keys: Record<string, MessageKey>) => (
    <select className={inputClass} value={value} disabled={working}
      onChange={(e) => onChange(e.target.value)}>
      {options.map((option) => (
        <option key={option} value={option}>{t(keys[option] as MessageKey)}</option>
      ))}
    </select>
  );
  const numInput = (value: string, onChange: (v: string) => void) => (
    <input className={inputClass} value={value} disabled={working} inputMode="decimal" dir="ltr"
      onChange={(e) => onChange(e.target.value)} />
  );
  const cloudProducts = products.filter((p) => p.cloudId === selectedId);
  return (
    <section aria-label={t("cloud.title")} className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm">
      <h2 className="text-base font-semibold text-neutral-100">{t("cloud.title")}</h2>
      <button type="button" className={`${buttonClass} mt-2`} aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>{open ? t("cloud.closePanel") : t("cloud.openPanel")}</button>
      {!open ? null : !roleLoaded ? (
        <p className={`mt-2 ${noteClass}`}>{t("cloud.loading")}</p>
      ) : role === null ? (
        <p className={`mt-2 ${noteClass}`}>{t("import.notMember")}</p>
      ) : dataset !== null && dataset.type !== "point-cloud" ? (
        <p className={`mt-2 ${noteClass}`}>{t("cloud.notPointCloudDataset")}</p>
      ) : (
        <div className="mt-3 space-y-4">
          <p className={warnClass}>{t("cloud.notSpecialist")}</p>
          <p className={noteClass}>{t("cloud.localOnly")}</p>
          <p className={noteClass}>{t("cloud.lazUnsupported")}</p>
          {role === "field" && <p className={noteClass}>{t("cloud.fieldNote")}</p>}
          {archived && <p className={noteClass}>{t("cloud.archivedMark")}</p>}
          {error !== null && (
            <div role="alert" className="text-sm text-red-400">
              <p>{t(`cloud.error.${error.code}` as MessageKey)}</p>
              <p><Ltr>{t("cloud.errorDetail", { detail: error.message })}</Ltr></p>
            </div>
          )}
          {exportError !== null && <p role="alert" className="text-sm text-red-400">{localizeMessage(t, exportError)}</p>}
          {working && <p role="status" className="text-sm text-neutral-300">{t("cloud.working")}</p>}
          {!frozen && (
            <CloudImportForm working={working} dry={dry} fileName={fileName} fileSize={fileSize}
              crs={crs} setCrs={setCrs} heightKind={heightKind} setHeightKind={setHeightKind}
              source={source} setSource={setSource} capturedAt={capturedAt} setCapturedAt={setCapturedAt}
              decMethod={decMethod} setDecMethod={setDecMethod} decCell={decCell} setDecCell={setDecCell}
              decSeed={decSeed} setDecSeed={setDecSeed} decTarget={decTarget} setDecTarget={setDecTarget}
              onFile={(file) => void onFile(file)} onSaveImport={() => void onSaveImport()} />
          )}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-neutral-200">{t("cloud.saved")}</h3>
            {clouds.length === 0 ? (
              <p className={noteClass}>{t("cloud.empty")}</p>
            ) : (
              <Field label={t("cloud.selectCloud")}>
                <select className={inputClass} value={selectedId} disabled={working}
                  onChange={(e) => void onSelect(e.target.value)}>
                  {clouds.map((cloud) => (
                    <option key={cloud.id} value={cloud.id}>{t("cloud.cloudLine", {
                      file: cloud.originalFileName, format: cloud.format,
                      source: t(CLOUD_SOURCE_KEYS[cloud.source]),
                      raw: cloud.stats.rawCount, stored: cloud.stats.storedCount })}</option>
                  ))}
                </select>
              </Field>
            )}
            {selected !== null && (
              <div className="space-y-2 text-sm text-neutral-300">
                <p><Ltr>{`${t("cloud.stats.originalHash")}: ${selected.originalHash}`}</Ltr></p>
                <p><Ltr>{`${t("cloud.crs")}: ${selected.crs} • ${t("cloud.heightKind")}: ${t(HEIGHT_KIND_KEYS[selected.heightKind])}`}</Ltr></p>
                {selected.heightBasisUncertain && <p className={warnClass}>{t("cloud.heightUncertain")}</p>}
                {selected.stats.unclassified && <p className={warnClass}>{t("cloud.stats.unclassified")}</p>}
              </div>
            )}
            {selected !== null && pointsChecked && points === null && (
              <p className={warnClass}>{t("cloud.pointsNotLocal")}</p>
            )}
            {selected !== null && points !== null && display !== null && (
              <div className="space-y-2">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("cloud.colorMode")}>
                    {select(colorMode, (v) => setColorMode(v as CloudColorMode),
                      CLOUD_COLOR_MODES, CLOUD_COLOR_KEYS)}
                  </Field>
                </div>
                <p className={noteClass}>{t("cloud.classificationNote")}</p>
                <canvas ref={planRef} width={640} height={400}
                  className="w-full rounded border border-neutral-800 bg-neutral-900" />
                <p className="text-sm font-semibold text-neutral-200"><Ltr>{t("cloud.shownOf", { shown: display.shown, total: display.total })}</Ltr></p>
                <button type="button" className={buttonClass} disabled={working || frozen}
                  onClick={() => void onExport("cloud-xyz", undefined)}>{t("cloud.downloadXyz")}</button>
              </div>
            )}
          </div>
          {selected !== null && points !== null && !frozen && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("cloud.groundSelection")}>
                  {select(ground, (v) => setGround(v as CloudGroundSelection),
                    CLOUD_GROUND_SELECTIONS, CLOUD_GROUND_KEYS)}
                </Field>
                {ground === "lowest-in-cell" && (
                  <Field label={t("cloud.groundCellSize")}>{numInput(groundCell, setGroundCell)}</Field>
                )}
              </div>
              {ground === "lowest-in-cell" && <p className={warnClass}>{t("cloud.groundLowestLimits")}</p>}
              {ground === "all-points" && <p className={warnClass}>{t("cloud.groundAllWarning")}</p>}
              <h3 className="text-sm font-semibold text-neutral-200">{t("cloud.dtmTitle")}</h3>
              <p className={noteClass}>{t("cloud.dtmEmptyNote")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("cloud.dtmCellSize")}>{numInput(dtmCell, setDtmCell)}</Field>
                <Field label={t("cloud.dtmCellRule")}>
                  {select(dtmRule, (v) => setDtmRule(v as CloudDtmCellRule),
                    CLOUD_DTM_CELL_RULES, CLOUD_DTM_RULE_KEYS)}
                </Field>
              </div>
              <div className="flex gap-2">
                <button type="button" className={buttonClass} disabled={working} onClick={onDeriveDtm}>{t("cloud.deriveDtm")}</button>
                {dtmPreview !== null && (
                  <button type="button" className={buttonClass} disabled={working}
                    onClick={() => void onSaveProduct("dtm-grid")}>{t("cloud.saveProduct")}</button>
                )}
              </div>
              {dtmPreview !== null && (
                <p className="text-sm text-neutral-300"><Ltr>{t("cloud.dtmResult", {
                  columns: dtmPreview.result.columns, rows: dtmPreview.result.rows,
                  empty: dtmPreview.result.emptyCellCount, input: dtmPreview.result.inputPointCount,
                  ground: dtmPreview.result.groundPointCount })}</Ltr></p>
              )}
              <h3 className="text-sm font-semibold text-neutral-200">{t("cloud.sectionTitle")}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("cloud.sectionStartE")}>{numInput(sec.sE, (v) => setSec({ ...sec, sE: v }))}</Field>
                <Field label={t("cloud.sectionStartN")}>{numInput(sec.sN, (v) => setSec({ ...sec, sN: v }))}</Field>
                <Field label={t("cloud.sectionEndE")}>{numInput(sec.eE, (v) => setSec({ ...sec, eE: v }))}</Field>
                <Field label={t("cloud.sectionEndN")}>{numInput(sec.eN, (v) => setSec({ ...sec, eN: v }))}</Field>
                <Field label={t("cloud.sectionStripWidth")}>{numInput(sec.strip, (v) => setSec({ ...sec, strip: v }))}</Field>
              </div>
              <div className="flex gap-2">
                <button type="button" className={buttonClass} disabled={working} onClick={onDeriveSection}>{t("cloud.deriveSection")}</button>
                {sectionPreview !== null && (
                  <button type="button" className={buttonClass} disabled={working}
                    onClick={() => void onSaveProduct("cross-section")}>{t("cloud.saveProduct")}</button>
                )}
              </div>
              {sectionPreview !== null && (
                <div className="space-y-2">
                  <p className="text-sm text-neutral-300"><Ltr>{t("cloud.sectionResult", {
                    length: sectionPreview.result.lengthM.toFixed(3),
                    count: sectionPreview.result.points.length,
                    input: sectionPreview.result.inputPointCount })}</Ltr></p>
                  <canvas ref={profileRef} width={640} height={200}
                    className="w-full rounded border border-neutral-800 bg-neutral-900" />
                </div>
              )}
            </div>
          )}
          {selected !== null && (
            <div>
              <h3 className="text-sm font-semibold text-neutral-200">{t("cloud.products")}</h3>
              {cloudProducts.length === 0 ? (
                <p className={`mt-1 ${noteClass}`}>{t("cloud.productsEmpty")}</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {cloudProducts.map((product) => {
                    const g = product.dtmParams?.groundSelection ??
                      product.sectionParams?.groundSelection;
                    return (
                      <li key={product.id} className="text-sm text-neutral-300">
                        {t("cloud.productLine", { kind: t(CLOUD_PRODUCT_KEYS[product.kind]),
                          ground: g === undefined ? "" : t(CLOUD_GROUND_KEYS[g]) })}
                        {product.unclassifiedWarning && (
                          <span className="text-amber-300"> {t("cloud.unclassifiedWarning")}</span>
                        )}
                        {product.kind === "cross-section" && (
                          <button type="button" className={`${buttonClass} ms-2`} disabled={working || frozen}
                            onClick={() => void onExport("cloud-section", product.id)}>{t("cloud.downloadSectionCsv")}</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
