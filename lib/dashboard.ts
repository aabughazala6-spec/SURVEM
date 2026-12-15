/**
 * Dashboard derivation — pure functions behind the root page.
 * Headline counts exclude archived projects, datasets and
 * points alike (a point counts only when it is not archived
 * and its dataset and project are not archived either);
 * archived counts are reported separately on the same basis.
 * Recent projects sort by updatedAt desc.
 */

import type { Dataset, Project, SurveyPoint } from "./types";

export interface DashboardSummary {
  projectCount: number;
  archivedProjectCount: number;
  datasetCount: number;
  archivedDatasetCount: number;
  pointCount: number;
  archivedPointCount: number;
  recentProjects: Project[];
}

export function deriveDashboard(
  projects: readonly Project[],
  datasets: readonly Dataset[],
  points: readonly Pick<SurveyPoint, "datasetId" | "status">[],
  recentLimit = 5,
): DashboardSummary {
  const active = projects.filter((p) => p.status !== "archived");
  const activeIds = new Set(active.map((p) => p.id));
  const activeDatasets = datasets.filter(
    (d) => d.status !== "archived" && activeIds.has(d.projectId),
  );
  const activeDatasetIds = new Set(activeDatasets.map((d) => d.id));
  const pointCount = points.filter(
    (point) =>
      point.status !== "archived" && activeDatasetIds.has(point.datasetId),
  ).length;
  return {
    projectCount: active.length,
    archivedProjectCount: projects.length - active.length,
    datasetCount: activeDatasets.length,
    archivedDatasetCount: datasets.length - activeDatasets.length,
    pointCount,
    archivedPointCount: points.length - pointCount,
    recentProjects: [...active]
      .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
      .slice(0, Math.max(0, recentLimit)),
  };
}

export type SyncSummaryKind =
  | "checking"
  | "not-configured"
  | "signed-out"
  | "pending"
  | "up-to-date";

/**
 * Sync summary. Until the session and the local outbox have
 * actually been read (`verified` false) the only honest claim
 * is "checking" — never signed-out or up-to-date by default.
 * "up-to-date" means no local changes are waiting; it is not
 * a claim about the cloud's state.
 */
export function deriveSyncSummary(
  configured: boolean,
  signedIn: boolean,
  pendingCount: number,
  verified = true,
): SyncSummaryKind {
  if (!verified) return "checking";
  if (!configured) return "not-configured";
  if (!signedIn) return "signed-out";
  return pendingCount > 0 ? "pending" : "up-to-date";
}
