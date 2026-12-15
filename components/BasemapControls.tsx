/**
 * Basemap controls — SURVEM-PS-19 (D-255/D-256/D-262).
 * Toggle (default off), layer switch, first-enable privacy
 * disclosure with explicit confirm, declared unavailable /
 * blocked / error states with manual retry, and the accuracy
 * note. Attribution itself overlays the canvas in MapCanvas
 * so it is visible whenever tiles show (D-256).
 *
 * Review fixes: the disclosure is reachable at any time via
 * the Privacy button, not only before first enable, and the
 * acknowledgement can be withdrawn (M1, FR-02); the dialog
 * takes focus and Escape dismisses it (m7); the declared
 * maximum zoom and partial tile failure are surfaced (M3/m6).
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { BASEMAP_LAYER_IDS, type BasemapLayerId } from "../lib/basemap";
import { useT } from "../lib/i18n/provider";
import type { UseBasemap } from "./use-basemap";

export default function BasemapControls({ basemap }: { basemap: UseBasemap }) {
  const { t } = useT();
  const { status } = basemap;
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const showDisclosure = status === "confirming" || disclosureOpen;

  // m7: move focus into the dialog when it opens so keyboard
  // and screen-reader users land on the decision, and let
  // Escape dismiss it (cancelling a pending confirm).
  useEffect(() => {
    if (showDisclosure) dialogRef.current?.focus();
  }, [showDisclosure]);

  const dismissDisclosure = () => {
    setDisclosureOpen(false);
    if (status === "confirming") basemap.cancelPrivacy();
  };

  return (
    <div className="mb-2 text-sm">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={basemap.enabled}
            onChange={(event) => basemap.requestToggle(event.target.checked)}
          />
          {t("basemap.toggle")}
        </label>
        {basemap.enabled && (
          <label className="flex items-center gap-1">
            <span className="text-neutral-400">{t("basemap.layer")}</span>
            <select
              className="rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
              value={basemap.layer}
              onChange={(event) =>
                basemap.setLayer(event.target.value as BasemapLayerId)
              }
            >
              {BASEMAP_LAYER_IDS.map((id) => (
                <option key={id} value={id}>
                  {t(`basemap.layer.${id}`)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className="rounded bg-neutral-800 px-2 py-0.5 text-xs"
          aria-expanded={showDisclosure}
          onClick={() => setDisclosureOpen((open) => !open)}
        >
          {t("basemap.privacyShow")}
        </button>
        {status === "loading" && (
          <span role="status" className="text-neutral-400">
            {t("basemap.loading")}
          </span>
        )}
      </div>

      {showDisclosure && (
        <div
          ref={dialogRef}
          tabIndex={-1}
          role="alertdialog"
          aria-label={t("basemap.privacyTitle")}
          className="mt-2 rounded border border-amber-700 bg-neutral-900 p-3 focus:outline-none focus:ring-2 focus:ring-sky-600"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              dismissDisclosure();
            }
          }}
        >
          <p className="font-semibold">{t("basemap.privacyTitle")}</p>
          <p className="mt-1 text-neutral-300">{t("basemap.privacyBody")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {status === "confirming" || !basemap.privacyAcked ? (
              <button
                type="button"
                className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-white"
                onClick={() => {
                  setDisclosureOpen(false);
                  basemap.confirmPrivacy();
                }}
              >
                {t("basemap.privacyConfirm")}
              </button>
            ) : (
              <button
                type="button"
                className="rounded bg-neutral-800 px-3 py-1"
                onClick={() => {
                  setDisclosureOpen(false);
                  basemap.revokePrivacy();
                }}
              >
                {t("basemap.privacyRevoke")}
              </button>
            )}
            <button
              type="button"
              className="rounded bg-neutral-800 px-3 py-1"
              onClick={dismissDisclosure}
            >
              {status === "confirming"
                ? t("basemap.privacyCancel")
                : t("basemap.privacyClose")}
            </button>
          </div>
        </div>
      )}

      {status === "unavailable-no-key" && (
        <p role="status" className="mt-1 text-amber-300">
          {t("basemap.unavailableNoKey")}
        </p>
      )}
      {status === "blocked-egypt-1907" && (
        <p role="status" className="mt-1 text-amber-300">
          {t("basemap.blockedEgypt1907")}
        </p>
      )}
      {status === "crs-undeclared" && (
        <p role="status" className="mt-1 text-amber-300">
          {t("basemap.crsUndeclared")}
        </p>
      )}
      {status === "error" && (
        <p role="status" className="mt-1 text-amber-300">
          {t("basemap.loadError")}{" "}
          <button
            type="button"
            className="rounded bg-neutral-800 px-2 py-0.5 text-xs"
            onClick={basemap.retry}
          >
            {t("basemap.retry")}
          </button>
        </p>
      )}
      {status === "partial-error" && (
        <p role="status" className="mt-1 text-amber-300">
          {t("basemap.partialError")}{" "}
          <button
            type="button"
            className="rounded bg-neutral-800 px-2 py-0.5 text-xs"
            onClick={basemap.retry}
          >
            {t("basemap.retry")}
          </button>
        </p>
      )}
      {basemap.enabled && basemap.atMaxZoom && (
        <p role="status" className="mt-1 text-xs text-neutral-400">
          {t("basemap.maxZoom")}
        </p>
      )}
      {basemap.enabled && status !== "confirming" && (
        <p className="mt-1 text-xs text-neutral-500">
          {t("basemap.accuracyNote")}
        </p>
      )}
    </div>
  );
}
