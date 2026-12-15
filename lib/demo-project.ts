/**
 * Onboarding demo project — batch6.
 *
 * Creates a clearly-labelled sample project on this device:
 * one field dataset (WGS84 / UTM zone 36N) with a small grid
 * of sample points, so a first-time user can open the map,
 * table, QA and reports on real-shaped data. The project
 * name/description carry the demo label in the UI language at
 * creation time, and the description ends with the
 * DEMO_MARKER token — that marker is what makes the project
 * deletable (the one hard-delete in the app; real projects
 * are archived, never blind-deleted).
 *
 * Local only, declared: the seed writes directly in one
 * transaction with no outbox intents, so sample data never
 * syncs to the cloud. Every row still passes the existing
 * validators before insert. Deletion is admin-only, marker-
 * guarded, and cascades through every table including
 * local-only/sync rows (lib/project-cascade.ts).
 */

import { db, type SurvemDb } from "./db";
import {
  buildAdminMembership,
  canCreateProject,
  requireProjectAccess,
} from "./memberships";
import {
  permissionDeniedError,
  projectNotFoundError,
  resolveActingUserId,
} from "./permissions";
import { deleteProjectCascade } from "./project-cascade";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { Dataset, Project, SurveyPoint } from "./types";
import {
  isUuid,
  validateDataset,
  validateProject,
  type ValidationResult,
} from "./validation";
import { validatePoint } from "./validation-points";

/** Token ending the demo description; guards hard deletion. */
export const DEMO_MARKER = "[survem-demo]";

export function isDemoProject(project: Pick<Project, "description">): boolean {
  return (project.description ?? "").includes(DEMO_MARKER);
}

export interface DemoSeedLabels {
  projectName: string;
  projectDescription: string;
  datasetName: string;
  pointDescription: string;
  sourceReference: string;
}

/** Sample grid near Cairo in UTM 36N (metres), elevations in m. */
const DEMO_POINTS: readonly {
  code: string;
  easting: number;
  northing: number;
  elevation: number;
}[] = [
  { code: "CP-01", easting: 320000, northing: 3323000, elevation: 24.51 },
  { code: "CP-02", easting: 320060, northing: 3323000, elevation: 24.87 },
  { code: "CP-03", easting: 320120, northing: 3323000, elevation: 25.12 },
  { code: "TP-01", easting: 320000, northing: 3323060, elevation: 25.4 },
  { code: "TP-02", easting: 320060, northing: 3323060, elevation: 25.63 },
  { code: "TP-03", easting: 320120, northing: 3323060, elevation: 25.91 },
  { code: "BM-01", easting: 320060, northing: 3323120, elevation: 26.05 },
  { code: "AX-01", easting: 320030, northing: 3323030, elevation: 24.98 },
];

async function createDemoProjectImpl(
  labels: DemoSeedLabels,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Project>> {
  const actor = resolveActingUserId(actingUserId);
  if (!(await canCreateProject(actor, dbInstance))) {
    return {
      ok: false,
      errors: [permissionDeniedError("createProject", ["admin"])],
    };
  }
  const stamp = now();
  const description = labels.projectDescription.includes(DEMO_MARKER)
    ? labels.projectDescription
    : `${labels.projectDescription} ${DEMO_MARKER}`;
  const project = validateProject({
    id: crypto.randomUUID(),
    name: labels.projectName,
    description,
    status: "active",
    createdBy: actor,
    createdAt: stamp,
    updatedAt: stamp,
  });
  if (!project.ok) return project;
  const dataset = validateDataset(
    {
      id: crypto.randomUUID(),
      projectId: project.value.id,
      name: labels.datasetName,
      type: "field",
      status: "active",
      version: 1,
      ownerId: actor,
      source: { kind: "demo-seed", reference: labels.sourceReference },
      crs: {
        id: "EPSG:32636",
        name: "WGS84 / UTM zone 36N",
        family: "utm",
      },
      createdAt: stamp,
      updatedAt: stamp,
    } satisfies Dataset,
    { siblingNames: [] },
  );
  if (!dataset.ok) return dataset;
  const membership = buildAdminMembership(project.value.id, actor, stamp);
  if (!membership.ok) return membership;
  const points: SurveyPoint[] = [];
  for (const sample of DEMO_POINTS) {
    const point = validatePoint(
      {
        id: crypto.randomUUID(),
        datasetId: dataset.value.id,
        code: sample.code,
        easting: sample.easting,
        northing: sample.northing,
        elevation: sample.elevation,
        heightKind: "orthometric",
        crs: "EPSG:32636",
        description: labels.pointDescription,
        accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.015, fix: "fixed" },
        origin: "manual",
        status: "active",
        createdBy: actor,
        createdAt: stamp,
        updatedAt: stamp,
      } satisfies SurveyPoint,
      { crsFamily: "utm" },
    );
    if (!point.ok) return point;
    points.push(point.value);
  }
  await dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.memberships,
      dbInstance.datasets,
      dbInstance.points,
    ],
    async () => {
      await dbInstance.projects.add(project.value);
      await dbInstance.memberships.add(membership.value);
      await dbInstance.datasets.add(dataset.value);
      await dbInstance.points.bulkAdd(points);
    },
  );
  return project;
}

export const createDemoProject = withStorageErrors(
  "createDemoProject",
  createDemoProjectImpl,
);

/**
 * Delete a demo project and all its data. Refuses anything
 * without the demo marker — this is not a general delete.
 */
async function deleteDemoProjectImpl(
  projectId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<{ projectId: string }>> {
  if (!isUuid(projectId)) {
    return { ok: false, errors: ["projectId must be a valid UUID"] };
  }
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return access;
  }
  if (access.role !== "admin") {
    return {
      ok: false,
      errors: ["deleting the demo project requires an admin of the project"],
    };
  }
  const project = await dbInstance.projects.get(projectId);
  if (project === undefined) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  if (!isDemoProject(project)) {
    return {
      ok: false,
      errors: [
        "only a demo project can be deleted; real projects are archived",
      ],
    };
  }
  await deleteProjectCascade(dbInstance, projectId);
  return { ok: true, value: { projectId } };
}

export const deleteDemoProject = withStorageErrors(
  "deleteDemoProject",
  deleteDemoProjectImpl,
);
