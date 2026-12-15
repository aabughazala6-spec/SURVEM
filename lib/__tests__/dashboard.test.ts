import { describe, expect, it } from "vitest";
import { deriveDashboard, deriveSyncSummary } from "../dashboard";
import type { Dataset, Project } from "../types";

const project = (id: string, updatedAt: number, status: Project["status"] = "active"): Project => ({
  id, name: id, status, createdBy: "u", createdAt: 0, updatedAt,
});
const dataset = (id: string, projectId: string, status: Dataset["status"] = "active"): Dataset =>
  ({ id, projectId, status } as Dataset);
const point = (datasetId: string, status: "active" | "archived" = "active") =>
  ({ datasetId, status });

describe("deriveDashboard", () => {
  it("counts active only, recent sorted desc with limit", () => {
    const s = deriveDashboard(
      [project("a", 1), project("b", 3), project("c", 2, "archived")],
      [dataset("d1", "a"), dataset("d2", "c"), dataset("d3", "b", "archived")],
      [
        point("d1"),
        point("d1", "archived"),
        point("d2"),
        point("d3"),
        point("missing"),
      ],
      1,
    );
    expect(s.projectCount).toBe(2);
    expect(s.archivedProjectCount).toBe(1);
    expect(s.datasetCount).toBe(1);
    expect(s.archivedDatasetCount).toBe(2);
    // Headline points exclude archived points and points in
    // archived datasets/projects, like the other counts.
    expect(s.pointCount).toBe(1);
    expect(s.archivedPointCount).toBe(4);
    expect(s.recentProjects.map((p) => p.id)).toEqual(["b"]);
  });
  it("empty input", () => {
    expect(deriveDashboard([], [], []).recentProjects).toEqual([]);
  });
});

describe("deriveSyncSummary", () => {
  it("kinds", () => {
    expect(deriveSyncSummary(false, false, 0)).toBe("not-configured");
    expect(deriveSyncSummary(true, false, 5)).toBe("signed-out");
    expect(deriveSyncSummary(true, true, 2)).toBe("pending");
    expect(deriveSyncSummary(true, true, 0)).toBe("up-to-date");
    // Nothing is claimed before session + outbox are read.
    expect(deriveSyncSummary(true, true, 0, false)).toBe("checking");
    expect(deriveSyncSummary(false, false, 0, false)).toBe("checking");
  });
});
