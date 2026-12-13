/**
 * Traverse application-layer tests — SURVEM-PS-05 P-03 (§6.3, §8).
 *
 * saveTraverseRun (stored run record, no version bump — D-44/D-47,
 * AC-04) and the run-record reads.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import { archiveProject } from "../projects";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  datasetVersion,
  runCount,
  savedSquareRun,
  seedSquare,
  squareDefinition,
} from "./traverse-runs-helpers";
import {
  computeTraverse,
  saveTraverseRun,
} from "../traverse-runs";
import { getTraverseRun, listTraverseRuns } from "../traverse-apply";


let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const MM = 3; // 1 mm tolerance, §5.4
const DEG = 4; // 0.0003° tolerance, §5.4
describe("saveTraverseRun (D-44/D-47, AC-04)", () => {
  it("saves the run with no version bump and lists it", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const saved = await savedSquareRun(db, project.id, dataset.id);
    expect(saved.name).toBe("TR-01");
    expect(saved.status).toBe("computed");
    expect(saved.datasetVersion).toBe(before);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
    expect(await runCount(db, project.id, dataset.id)).toBe(1);
    const listed = await listTraverseRuns(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value[0].id).toBe(saved.id);
    expect(listed.value[0].angularMisclosure).toBeCloseTo(0, DEG);
    const fetched = await getTraverseRun(
      project.id,
      dataset.id,
      saved.id,
      db,
      ADMIN_ID,
    );
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value).toEqual(saved);
  });

  it("rejects a duplicate run name, case-insensitively", async () => {
    const { project, dataset } = await seedSquare(db);
    await savedSquareRun(db, project.id, dataset.id, "TR-01");
    const computed = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const dupe = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "tr-01" },
      db,
      ADMIN_ID,
    );
    expect(dupe.ok).toBe(false);
    if (!dupe.ok) {
      expect(dupe.errors).toContain(
        'traverse run name "tr-01" already exists in this Dataset',
      );
    }
    expect(await runCount(db, project.id, dataset.id)).toBe(1);
  });

  it("rejects an empty or over-long name, and a run from another dataset", async () => {
    const { project, dataset } = await seedSquare(db);
    const computed = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const empty = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "   " },
      db,
      ADMIN_ID,
    );
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.errors).toContain("run name must be 1–64 characters");
    }
    // A second dataset in the SAME project: the run belongs to the
    // first dataset, so saving it here must fail on ownership, not on
    // scope (a dataset in another project would fail as not-found).
    const other = await makeDatasetAs(db, project.id, ADMIN_ID, "Dataset B", "field", {
      id: "EPSG:22992",
      name: "Egypt 1907 / UTM zone 36N",
      family: "egypt-1907",
    });
    const foreign = await saveTraverseRun(
      project.id,
      other.id,
      { run: computed.value, name: "TR-02" },
      db,
      ADMIN_ID,
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.errors[0]).toContain("belongs to dataset");
    }
  });

  it("lets Field compute but not save; a non-member sees not-found", async () => {
    const { project, dataset } = await seedSquare(db);
    const computed = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      FIELD_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const fieldSave = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "TR-01" },
      db,
      FIELD_ID,
    );
    expect(fieldSave.ok).toBe(false);
    if (!fieldSave.ok) {
      expect(fieldSave.errors).toContain(
        "permission denied: saveTraverseRun requires admin or engineer",
      );
    }
    const outsiderSave = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "TR-01" },
      db,
      OUTSIDER_ID,
    );
    expect(outsiderSave.ok).toBe(false);
    if (!outsiderSave.ok) {
      expect(outsiderSave.errors).toContain(
        `dataset ${dataset.id} not found in project ${project.id}`,
      );
    }
    expect(await runCount(db, project.id, dataset.id)).toBe(0);
  });

  it("freezes saves in an archived dataset and an archived project", async () => {
    const { project, dataset } = await seedSquare(db);
    const computed = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const frozen = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "TR-01" },
      db,
      ADMIN_ID,
    );
    expect(frozen.ok).toBe(false);
    if (!frozen.ok) {
      expect(frozen.errors).toContain(
        "dataset is archived — unarchive it before changing its points (F-08)",
      );
    }
    const { project: project2, dataset: dataset2 } = await seedSquare(db);
    const computed2 = await computeTraverse(
      project2.id,
      dataset2.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(computed2.ok).toBe(true);
    if (!computed2.ok) return;
    const archivedProject = await archiveProject(project2.id, db, ADMIN_ID);
    expect(archivedProject.ok).toBe(true);
    const frozenProject = await saveTraverseRun(
      project2.id,
      dataset2.id,
      { run: computed2.value, name: "TR-01" },
      db,
      ADMIN_ID,
    );
    expect(frozenProject.ok).toBe(false);
    if (!frozenProject.ok) {
      expect(frozenProject.errors).toContain(
        "project is archived — unarchive the project before changing its datasets (FR-03)",
      );
    }
  });

  it("lists only the dataset's own runs, newest first (P-07 m5)", async () => {
    const { project, dataset } = await seedSquare(db);
    const other = await seedCrsProject(db, "Other project");
    await savedSquareRun(db, project.id, dataset.id, "TR-01");
    await savedSquareRun(db, project.id, dataset.id, "TR-02");
    const listed = await listTraverseRuns(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((run) => run.name)).toEqual(["TR-02", "TR-01"]);
    const otherListed = await listTraverseRuns(
      other.project.id,
      other.dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(otherListed.ok).toBe(true);
    if (!otherListed.ok) return;
    expect(otherListed.value).toEqual([]);
    const missing = await getTraverseRun(
      project.id,
      dataset.id,
      "99999999-9999-4999-8999-999999999999",
      db,
      ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
  });
});
