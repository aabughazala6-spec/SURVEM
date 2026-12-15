/**
 * Service worker registration + declared update banner —
 * SURVEM-PS-18 D-229/D-232. A waiting worker never swaps
 * silently: the banner offers the update and only the
 * operator's click activates it, then the page reloads once.
 */
"use client";

import { useEffect, useState } from "react";
import { useT } from "../lib/i18n/provider";

export default function ServiceWorkerRegister() {
  const { t } = useT();
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }
    let reloaded = false;
    // Review M8: the FIRST controllerchange (initial install
    // claiming the page) must not reload — only an update
    // the operator accepted via the banner may.
    let hadController = navigator.serviceWorker.controller !== null;
    const onControllerChange = () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      onControllerChange,
    );
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          setWaiting(registration.waiting);
        }
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (installing === null) return;
          installing.addEventListener("statechange", () => {
            if (
              installing.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              setWaiting(installing);
            }
          });
        });
      })
      .catch(() => {
        // Offline shell is an enhancement; registration
        // failure must never break the app itself.
      });
    return () => {
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange,
      );
    };
  }, []);

  if (waiting === null) return null;
  return (
    <div
      role="status"
      className="report-no-print flex flex-wrap items-center gap-3 border-b border-amber-700 bg-amber-950 px-6 py-2 text-sm text-amber-100"
    >
      <span>{t("field.updateAvailable")}</span>
      <button
        type="button"
        className="min-h-11 rounded bg-amber-600 px-4 font-semibold text-white"
        onClick={() => waiting.postMessage({ type: "SKIP_WAITING" })}
      >
        {t("field.updateNow")}
      </button>
    </div>
  );
}
