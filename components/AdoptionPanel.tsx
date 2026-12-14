/**
 * Adoption + cloud-project panel — SURVEM-PS-10 P-06 (§5.3,
 * D-112/D-118). Lives on the Projects page, because local-user
 * projects are not in the signed-in user's project list until
 * adopted, and cloud projects are not local until pulled.
 *
 * Adoption is per project with an explicit button — no silent
 * absorption; keeping a project local is an equally explicit,
 * recorded decision. Declared unavailable states (unconfigured
 * / signed-out) render as reasons, not dead buttons.
 */

"use client";

import { useEffect } from "react";
import { useSurvemStore } from "../lib/store";

export default function AdoptionPanel() {
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const availability = useSurvemStore((s) => s.syncAvailability);
  const adoptable = useSurvemStore((s) => s.adoptableProjects);
  const cloudProjects = useSurvemStore((s) => s.cloudProjects);
  const busy = useSurvemStore((s) => s.syncBusy);
  const error = useSurvemStore((s) => s.adoptionError);
  const loadAdoption = useSurvemStore((s) => s.loadAdoption);
  const adopt = useSurvemStore((s) => s.adoptSyncProject);
  const decline = useSurvemStore((s) => s.declineSyncAdoption);
  const pullCloud = useSurvemStore((s) => s.pullSyncCloudProject);
  const projects = useSurvemStore((s) => s.projects);
  const localProjectIds = projects.map((project) => project.id);

  useEffect(() => {
    void loadAdoption();
  }, [loadAdoption, actingUserId]);

  if (availability !== "ready") {
    return (
      <section
        aria-label="Cloud adoption"
        className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4"
      >
        <h2 className="text-lg font-semibold">Cloud sync</h2>
        <p role="status" className="mt-2 text-sm text-amber-300">
          {availability === "unconfigured"
            ? "Sync unavailable: Supabase is not configured in this environment. Local work continues (D-118)."
            : "Sync unavailable: sign in to adopt local projects or pull cloud projects. Local work continues (D-118)."}
        </p>
      </section>
    );
  }

  const pullable = cloudProjects.filter(
    (entry) => !localProjectIds.includes(entry.project.id),
  );
  if (adoptable.length === 0 && pullable.length === 0 && error === null) {
    return null;
  }

  return (
    <section
      aria-label="Cloud adoption"
      className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">Cloud sync</h2>
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
      {adoptable.length > 0 && (
        <>
          <h3 className="mt-3 font-semibold">
            Local projects awaiting adoption
          </h3>
          <p className="mt-1 text-sm text-neutral-400">
            Created before sign-in. Adoption creates the cloud
            project under the same id and rewrites local identity
            to your account, audited (D-112). Pre-adoption audit
            rows stay local-only (D-114).
          </p>
          <ul className="mt-3 space-y-2">
            {adoptable.map((entry) => (
              <li
                key={entry.projectId}
                className="rounded border border-neutral-800 p-3 text-sm"
              >
                <span className="font-medium">{entry.name}</span>{" "}
                <span className="text-neutral-400">
                  {entry.status} — {entry.datasetCount} dataset(s),{" "}
                  {entry.recordCount} record(s)
                  {entry.declined ? " — kept local by your decision" : ""}
                  {entry.started
                    ? " — adoption started but not finished; adopt again to finish it"
                    : ""}
                </span>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void adopt(entry.projectId)}
                    className="rounded bg-sky-600 px-3 py-1 text-white disabled:opacity-50"
                  >
                    Adopt {entry.name}
                  </button>
                  {!entry.declined && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void decline(entry.projectId)}
                      className="rounded border border-neutral-700 px-3 py-1 disabled:opacity-50"
                    >
                      Keep local
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {pullable.length > 0 && (
        <>
          <h3 className="mt-4 font-semibold">Cloud projects</h3>
          <ul className="mt-3 space-y-2">
            {pullable.map((entry) => (
              <li
                key={entry.project.id}
                className="rounded border border-neutral-800 p-3 text-sm"
              >
                <span className="font-medium">{entry.project.name}</span>{" "}
                <span className="text-neutral-400">
                  {entry.project.status} — your role: {entry.role}
                </span>
                <div className="mt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pullCloud(entry.project.id)}
                    className="rounded border border-neutral-700 px-3 py-1 disabled:opacity-50"
                  >
                    Pull {entry.project.name} to this device
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
