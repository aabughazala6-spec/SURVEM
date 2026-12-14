/**
 * Conflict resolution — SURVEM-PS-10 §5.4 + B2/M3 fixes:
 * force-push requires a declared conflict, advances version
 * transactionally with outbox+audit (both original versions),
 * clears only confirmed intents, checks every archived-state
 * restore; pull-over-local saves ALL record kinds in the
 * conflict copy and preserves audit transport intents.
 */

import type { SurvemDb } from "./db";
import { datasetNotFoundError } from "./permissions";
import { describeCloudError, type SyncCloudClient } from "./sync-client";
import { saveConflictCopy } from "./sync-conflict-copy";
import { toCloudRecord, type CloudRow } from "./sync-convert";
import {
  buildAssessments,
  gate,
  syncErrorMessage,
  updateSyncStateAfterRun,
  writeSyncAudit,
} from "./sync-engine-core";
import { fetchCloudProject } from "./sync-fetch";
import { writeSyncHook } from "./sync-hooks";
import {
  DATASET_SCOPED_ENTITIES,
  clearIntents,
  loadLocalProject,
} from "./sync-local";
import { planSync } from "./sync-planner";
import { applyPull } from "./sync-pull";
import { executePush, flushOwnAuditRows } from "./sync-push";
import {
  finalizeReport,
  newSyncReport,
  type SyncReport,
  type SyncRunOptions,
} from "./sync-report";
import type { SyncOutboxEntry } from "./sync-types";
import { now } from "./time";
import type { Dataset, Project } from "./types";
import type { ValidationResult } from "./validation";

export async function forcePushDataset(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  datasetId: string,
  actorId: string,
  options: SyncRunOptions = {},
): Promise<ValidationResult<SyncReport>> {
  const gated = await gate(dbInstance, projectId, actorId, "forceSyncProject");
  if (!gated.ok) return gated;
  const stamp = options.now ?? now();
  const dataset = gated.local.datasets.find(
    (candidate) => candidate.id === datasetId,
  );
  if (dataset === undefined) {
    return { ok: false, errors: [datasetNotFoundError(projectId, datasetId)] };
  }
  const fetched = await fetchCloudProject(
    client,
    projectId,
    gated.local.datasets.map((entry) => entry.id),
    true,
  );
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("force-push", "datasets", datasetId, fetched.error),
      ],
    };
  }
  const cloud = fetched.value;
  const report = newSyncReport(projectId, "sync");
  try {
    const { assessments } = buildAssessments(gated.local, cloud);
    const assessment = assessments.find(
      (entry) => entry.datasetId === datasetId,
    );
    if (assessment === undefined || assessment.decision !== "conflict") {
      return {
        ok: false,
        errors: [
          `dataset ${datasetId} is not in a declared conflict — force-push refused; run a normal sync instead (B2)`,
        ],
      };
    }
    report.conflicts = [assessment];
    const originalLocalVersion = dataset.version;
    const originalCloudVersion = assessment.cloudVersion;
    const newVersion =
      originalCloudVersion !== null &&
      originalCloudVersion >= originalLocalVersion
        ? originalCloudVersion + 1
        : originalLocalVersion;
    const localDataset: Dataset = {
      ...dataset,
      version: newVersion,
      updatedAt: stamp,
    };

    let auditId = "";
    await dbInstance.transaction(
      "rw",
      [dbInstance.datasets, dbInstance.syncOutbox, dbInstance.auditLog],
      async () => {
        await dbInstance.datasets.put(localDataset);
        const { audit } = await writeSyncHook(dbInstance, {
          projectId,
          datasetId,
          actorId,
          action: "sync.force-push",
          entity: "datasets",
          recordId: datasetId,
          intents: [
            {
              entity: "datasets",
              recordId: datasetId,
              datasetId,
              datasetVersion: newVersion,
            },
          ],
          details: {
            resolution: "force-push",
            originalLocalVersion,
            originalCloudVersion,
            lastSyncedVersion: assessment.lastSyncedVersion,
            newLocalVersion: newVersion,
          },
          at: stamp,
        });
        auditId = audit.id;
      },
    );
    if (newVersion !== originalLocalVersion) {
      report.notes.push(
        `local dataset version advanced ${originalLocalVersion} -> ${newVersion} (transactional, audited) so the cloud never goes backwards`,
      );
    }

    const cloudProject = cloud.project;
    const projectWasArchived = cloudProject?.status === "archived";
    let projectLifted = false;
    if (projectWasArchived && cloudProject !== null) {
      const lifted = await client.updateRow("projects", projectId, {
        ...cloudProject,
        status: "active",
      });
      if (!lifted.ok || lifted.value === 0) {
        report.errors.push(
          lifted.ok
            ? `sync force-push projects record ${projectId}: unarchive refused by cloud row-level security — force-push did not run`
            : describeCloudError("force-push", "projects", projectId, lifted.error),
        );
        await updateSyncStateAfterRun(
          dbInstance,
          projectId,
          report,
          [assessment],
          {
            stamp,
            confirmed: new Set(),
            pulledDatasetIds: new Set(),
            cloud,
            client,
            projectDecision: "push",
          },
        );
        return { ok: true, value: finalizeReport(report) };
      }
      projectLifted = true;
      cloud.project = { ...cloudProject, status: "active" };
      report.notes.push(
        "cloud project unarchived for the force-push (checked); archived state restored after",
      );
    }

    const localNow = await loadLocalProject(dbInstance, projectId);
    const realIntents = localNow.outbox.filter(
      (entry) =>
        entry.datasetId === datasetId ||
        (entry.entity === "datasets" && entry.recordId === datasetId),
    );
    const realKeys = new Set(
      realIntents.map((entry) => `${entry.entity}:${entry.recordId}`),
    );
    const synthetic: SyncOutboxEntry[] = [];
    const addSynthetic = (
      entity: SyncOutboxEntry["entity"],
      recordId: string,
    ) => {
      if (realKeys.has(`${entity}:${recordId}`)) return;
      synthetic.push({
        id: crypto.randomUUID(),
        projectId,
        datasetId,
        entity,
        recordId,
        operation: "upsert",
        actorId,
        createdAt: stamp,
        attempts: 0,
      });
    };
    addSynthetic("datasets", datasetId);
    for (const entity of DATASET_SCOPED_ENTITIES) {
      for (const record of localNow.scoped[entity]) {
        if ((record as { datasetId?: string }).datasetId === datasetId) {
          addSynthetic(entity, record.id);
        }
      }
    }
    const localCopy = {
      ...localNow,
      datasets: localNow.datasets.map((entry) =>
        entry.id === datasetId ? { ...localDataset, status: "active" as const } : entry,
      ),
      project:
        localNow.project === undefined
          ? undefined
          : { ...localNow.project, status: "active" as const },
    };
    const plan = planSync({
      projectId,
      outbox: [...realIntents, ...synthetic],
      datasets: [
        {
          datasetId,
          localVersion: newVersion,
          cloudVersion: originalCloudVersion,
          lastSyncedVersion: originalCloudVersion,
          hasPendingLocal: true,
        },
      ],
    });
    const confirmed = new Set<string>();
    const outcome = await executePush({
      dbInstance,
      client,
      projectId,
      actorId,
      role: gated.role,
      local: localCopy,
      cloud,
      plan,
      report,
      options,
      stamp,
      confirmed,
    });

    let restoreFailed = false;
    if (dataset.status === "archived" && confirmed.has(`datasets:${datasetId}`)) {
      const restored = await client.updateRow(
        "datasets",
        datasetId,
        toCloudRecord("datasets", localDataset),
        { expected: { version: newVersion } },
      );
      if (!restored.ok || restored.value === 0) {
        restoreFailed = true;
        report.errors.push(
          restored.ok
            ? `sync force-push datasets record ${datasetId}: archived-state restore matched 0 rows — dataset is active in the cloud and its intent stays pending for the next sync`
            : describeCloudError("force-push", "datasets", datasetId, restored.error),
        );
        await dbInstance.syncOutbox.add({
          id: crypto.randomUUID(),
          projectId,
          datasetId,
          entity: "datasets",
          recordId: datasetId,
          operation: "upsert",
          actorId,
          createdAt: stamp,
          attempts: 0,
        });
      } else {
        report.notes.push("dataset archived state restored in the cloud (checked)");
      }
    }
    if (projectLifted && cloudProject !== null) {
      const localProject = gated.local.project as Project;
      const restoreRow: CloudRow =
        localProject.status === "archived"
          ? { ...cloudProject, status: "archived" }
          : toCloudRecord("projects", localProject);
      const restored = await client.updateRow(
        "projects",
        projectId,
        restoreRow,
        { expected: { status: "active" } },
      );
      if (!restored.ok || restored.value === 0) {
        restoreFailed = true;
        report.errors.push(
          restored.ok
            ? `sync force-push projects record ${projectId}: archived-state restore matched 0 rows — project is active in the cloud; re-archive explicitly`
            : describeCloudError("force-push", "projects", projectId, restored.error),
        );
        await dbInstance.syncOutbox.add({
          id: crypto.randomUUID(),
          projectId,
          entity: "projects",
          recordId: projectId,
          operation: "upsert",
          actorId,
          createdAt: stamp,
          attempts: 0,
        });
      } else if (localProject.status === "archived") {
        report.notes.push("project archived state restored in the cloud (checked)");
      }
    }

    if (!confirmed.has(`auditLog:${auditId}`)) {
      await flushOwnAuditRows(dbInstance, client, [auditId], actorId, stamp, report);
    }
    const fullyResolved =
      !outcome.stopped &&
      !report.cancelled &&
      !restoreFailed &&
      report.held.length === 0 &&
      report.errors.length === 0;
    await updateSyncStateAfterRun(
      dbInstance,
      projectId,
      report,
      [
        fullyResolved
          ? { ...assessment, decision: "push" as const }
          : assessment,
      ],
      {
        stamp,
        confirmed,
        pulledDatasetIds: new Set(),
        cloud,
        client,
        projectDecision: "push",
      },
    );
    if (fullyResolved) report.conflicts = [];
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

/**
 * Pull-over-local conflict resolution (§5.4, M3): full local
 * conflict copy first, then cloud applies; superseded data
 * intents clear counted, audit transport intents preserved.
 */
export async function resolveConflictPull(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  datasetId: string,
  actorId: string,
  options: SyncRunOptions = {},
): Promise<ValidationResult<SyncReport>> {
  const gated = await gate(dbInstance, projectId, actorId, "syncProject");
  if (!gated.ok) return gated;
  const stamp = options.now ?? now();
  const dataset = gated.local.datasets.find(
    (candidate) => candidate.id === datasetId,
  );
  if (dataset === undefined) {
    return { ok: false, errors: [datasetNotFoundError(projectId, datasetId)] };
  }
  const fetched = await fetchCloudProject(
    client,
    projectId,
    gated.local.datasets.map((entry) => entry.id),
    gated.role === "admin",
  );
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("pull", "datasets", datasetId, fetched.error),
      ],
    };
  }
  const cloud = fetched.value;
  const report = newSyncReport(projectId, "pull-only");
  try {
    const { assessments, project: projectAssessment } = buildAssessments(
      gated.local,
      cloud,
    );
    const assessment = assessments.find(
      (entry) => entry.datasetId === datasetId,
    );
    if (assessment === undefined || assessment.decision !== "conflict") {
      return {
        ok: false,
        errors: [
          `dataset ${datasetId} is not in a declared conflict — run a normal sync instead`,
        ],
      };
    }
    report.conflicts = [assessment];
    const localRecords: Partial<
      Record<(typeof DATASET_SCOPED_ENTITIES)[number], typeof gated.local.scoped.points>
    > = {};
    for (const entity of DATASET_SCOPED_ENTITIES) {
      localRecords[entity] = gated.local.scoped[entity].filter(
        (record) =>
          (record as { datasetId?: string }).datasetId === datasetId,
      );
    }
    const copyId = await saveConflictCopy(
      dbInstance,
      dataset,
      localRecords,
      stamp,
    );
    const copiedCount = Object.values(localRecords).reduce(
      (sum, rows) => sum + (rows?.length ?? 0),
      0,
    );
    report.notes.push(
      `local conflict copy saved as archived local-only dataset ${copyId} with all ${copiedCount} local record(s) of every kind (exportable, never pushed)`,
    );
    const pullOutcome = await applyPull(
      dbInstance,
      gated.local,
      cloud,
      [{ ...assessment, decision: "pull" }],
      stamp,
      report,
      {
        projectDecision: projectAssessment.decision,
        actorId,
        createExtraIntents: false,
      },
    );
    const superseded = gated.local.outbox.filter(
      (entry) =>
        entry.entity !== "auditLog" &&
        (entry.datasetId === datasetId ||
          (entry.entity === "datasets" && entry.recordId === datasetId)),
    );
    const preservedAuditIntents = gated.local.outbox.filter(
      (entry) => entry.entity === "auditLog" && entry.datasetId === datasetId,
    );
    await clearIntents(
      dbInstance,
      superseded.map((entry) => entry.id),
    );
    report.notes.push(
      `${superseded.length} superseded pending data intent(s) cleared by the explicit pull resolution; ${preservedAuditIntents.length} audit transport intent(s) preserved and still push (M3)`,
    );
    const audit = await writeSyncAudit(
      dbInstance,
      projectId,
      actorId,
      "sync.conflict-resolve",
      datasetId,
      {
        resolution: "pull-over-local",
        conflictCopyDatasetId: copyId,
        localVersion: assessment.localVersion,
        cloudVersion: assessment.cloudVersion,
        lastSyncedVersion: assessment.lastSyncedVersion,
      },
      stamp,
      datasetId,
    );
    await flushOwnAuditRows(dbInstance, client, [audit.id], actorId, stamp, report);
    await updateSyncStateAfterRun(
      dbInstance,
      projectId,
      report,
      [{ ...assessment, decision: "pull" }],
      {
        stamp,
        confirmed: new Set([`auditLog:${audit.id}`]),
        pulledDatasetIds: pullOutcome.pulledDatasetIds,
        cloud,
        client,
        projectDecision: projectAssessment.decision,
      },
    );
    report.conflicts = [];
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}
