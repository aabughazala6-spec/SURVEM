/**
 * Dashboard derivation — pure functions behind the root page.
 * Counts exclude archived projects/datasets from the headline numbers
 * but report them separately; recent projects sort by updatedAt desc.
 */

import type { Dataset, Project } from "./types";

export interface DashboardSummary {
  projectCount: number;
  archivedProjectCount: number;
  datasetCount: number;
  pointCount: number;
  recentProjects: Project[];
}

export function deriveDashboard(
  projects: readonly Project[],
  datasets: readonly Dataset[],
  pointCount: number,
  recentLimit = 5,
): DashboardSummary {
  const active = projects.filter((p) => p.status !== "archived");
  const activeIds = new Set(active.map((p) => p.id));
  return {
    projectCount: active.length,
    archivedProjectCount: projects.length - active.length,
    datasetCount: datasets.filter(
      (d) => d.status !== "archived" && activeIds.has(d.projectId),
    ).length,
    pointCount,
    recentProjects: [...active]
      .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
      .slice(0, Math.max(0, recentLimit)),
  };
}

export type SyncSummaryKind =
  | "not-configured"
  | "signed-out"
  | "pending"
  | "up-to-date";

export function deriveSyncSummary(
  configured: boolean,
  signedIn: boolean,
  pendingCount: number,
): SyncSummaryKind {
  if (!configured) return "not-configured";
  if (!signedIn) return "signed-out";
  return pendingCount > 0 ? "pending" : "up-to-date";
}
