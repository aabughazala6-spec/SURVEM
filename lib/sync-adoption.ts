/**
 * Local-user adoption — SURVEM-PS-10 P-06 (§5.3, decisions
 * D-112/D-114).
 *
 * Work created before any account exists belongs to
 * `local-user`, which is not a cloud identity. Adoption is the
 * one declared bridge: per project, with explicit consent,
 * never silent absorption and never silent refusal. The steps,
 * in order:
 *
 * 1. `adopt_project` RPC creates the cloud project under the
 *    SAME id with the caller as admin (D-111/D-112). It is
 *    called with status `active` even for a locally archived
 *    project, so pending children push before the archived
 *    state lands last (FR-11 sequencing). A same-id collision
 *    under another owner is the RPC's named refusal (§5.8) and
 *    nothing local changes.
 * 2. Only after that cloud confirmation, local identity fields
 *    rewrite local-user -> the account id (project createdBy,
 *    membership, dataset ownerId, record createdBy, QA
 *    resolvedBy), in one transaction, with a `project.adopt`
 *    audit row carrying the original identity in its details.
 *    The spec's §5.3 order lists push before rewrite, but the
 *    cloud insert policies (created_by = auth.uid()) make a
 *    pre-rewrite push impossible; the invariant that matters —
 *    no local rewrite before confirmed cloud creation — is
 *    preserved, and the deviation is declared here.
 * 3. A declared scan (§6.2) gives every record without a
 *    pending intent one, so pre-v9 data is not assumed synced.
 *    Pre-adoption audit rows stay local-only forever (D-114):
 *    they get no intent and are never rewritten.
 * 4. A normal sync pushes the project. If that partially
 *    fails, adoption itself stands (cloud project + rewritten
 *    identity) and the remainder resumes through ordinary
 *    sync — no half-adopted silent state.
 *
 * Declining adoption is recorded on the sync state row: the
 * project stays local, declared as such, and the offer stops
 * nagging. It can still be adopted later.
 */

import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import { describeCloudError, type SyncCloudClient } from "./sync-client";
import { executeSyncProject } from "./sync-engine";
import { projectFingerprint } from "./sync-fingerprint";
import { SIGNED_OUT_ERROR } from "./sync-engine-core";
import { writeSyncHook } from "./sync-hooks";
import {
  DATASET_SCOPED_ENTITIES,
  ensureSyncState,
  loadLocalProject,
  writeSyncState,
} from "./sync-local";
import type { SyncReport, SyncRunOptions } from "./sync-report";
import type {
  SyncEntity,
  SyncOutboxEntry,
} from "./sync-types";
import { now } from "./time";
import { projectNotFoundError } from "./permissions";
import type { ValidationResult } from "./validation";

export interface AdoptableProject {
  projectId: string;
  name: string;
  status: string;
  datasetCount: number;
  recordCount: number;
  /** Owner previously declined; still adoptable, declared. */
  declined: boolean;
  /** A previous attempt reached the cloud but not the local
   *  rewrite (B5): retrying adoption finishes it. */
  started: boolean;
}

/** Local-user projects awaiting an adoption decision. */
export async function listAdoptableProjects(
  dbInstance: SurvemDb,
  actorId: string,
): Promise<ValidationResult<AdoptableProject[]>> {
  if (actorId === LOCAL_USER_ID) {
    return { ok: false, errors: [SIGNED_OUT_ERROR] };
  }
  const projects = await dbInstance.projects.toArray();
  const adoptable: AdoptableProject[] = [];
  for (const project of projects) {
    const memberships = await dbInstance.memberships
      .where("projectId")
      .equals(project.id)
      .toArray();
    // B5: adoptable ONLY when the project was created by
    // local-user (pre-account owner). Mere local-user
    // MEMBERSHIP in someone else's project is not ownership
    // and must never make the project adoptable (hijack).
    void memberships;
    if (project.createdBy !== LOCAL_USER_ID) continue;
    const state = await dbInstance.syncState.get(project.id);
    if (state?.adoptedAt !== undefined) continue;
    const local = await loadLocalProject(dbInstance, project.id);
    const recordCount =
      local.datasets.length +
      DATASET_SCOPED_ENTITIES.reduce(
        (sum, entity) => sum + local.scoped[entity].length,
        0,
      );
    adoptable.push({
      projectId: project.id,
      name: project.name,
      status: project.status,
      datasetCount: local.datasets.length,
      recordCount,
      declined: state?.adoptionDeclinedAt !== undefined,
      started:
        state?.adoptionStartedAt !== undefined &&
        state?.adoptedAt === undefined,
    });
  }
  return { ok: true, value: adoptable };
}

/** Record an explicit keep-local decision (declared, reversible). */
export async function declineAdoption(
  dbInstance: SurvemDb,
  projectId: string,
  actorId: string,
): Promise<ValidationResult<null>> {
  if (actorId === LOCAL_USER_ID) {
    return { ok: false, errors: [SIGNED_OUT_ERROR] };
  }
  const project = await dbInstance.projects.get(projectId);
  if (project === undefined || project.createdBy !== LOCAL_USER_ID) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  const stamp = now();
  const state = ensureSyncState(
    projectId,
    await dbInstance.syncState.get(projectId),
    stamp,
  );
  await writeSyncState(
    dbInstance,
    { ...state, adoptionDeclinedAt: stamp },
    stamp,
  );
  return { ok: true, value: null };
}

export interface AdoptionResult {
  projectId: string;
  /** Identity fields rewritten, by entity. */
  rewritten: Partial<Record<SyncEntity, number>>;
  /** Intents created by the declared adoption scan (§6.2). */
  intentsCreated: number;
  /** The push that followed adoption (may be partial — resumable). */
  sync: SyncReport;
}

/**
 * Adopt one local-user project with explicit consent, then
 * push it. `consent` must be literally true: there is no
 * default-yes path into adoption (D-112).
 */
export async function adoptProject(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  actorId: string,
  consent: boolean,
  options: SyncRunOptions = {},
): Promise<ValidationResult<AdoptionResult>> {
  if (actorId === LOCAL_USER_ID) {
    return { ok: false, errors: [SIGNED_OUT_ERROR] };
  }
  if (consent !== true) {
    return {
      ok: false,
      errors: [
        "adoption requires explicit per-project consent (D-112) — nothing was sent",
      ],
    };
  }
  const local = await loadLocalProject(dbInstance, projectId);
  if (local.project === undefined) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  if (local.project.createdBy !== LOCAL_USER_ID) {
    return {
      ok: false,
      errors: [
        "project was not created by local-user — adoption does not apply (mere local-user membership is not ownership, B5); use normal sync",
      ],
    };
  }
  const stamp = options.now ?? now();

  // B5 half-adopted guard: record the attempt BEFORE the RPC,
  // so a crash/failure after cloud creation is declared state
  // ("adoption started — retry to finish"), never a silent
  // half-adopted project. Cleared on RPC refusal/completion.
  const priorState = ensureSyncState(
    projectId,
    await dbInstance.syncState.get(projectId),
    stamp,
  );
  await writeSyncState(
    dbInstance,
    { ...priorState, adoptionStartedAt: stamp },
    stamp,
  );

  // 1. Cloud creation first, same id, active for sequencing.
  const rpc = await client.rpc("adopt_project", {
    p_id: projectId,
    p_name: local.project.name,
    p_description: local.project.description ?? null,
    p_status: "active",
  });
  if (!rpc.ok) {
    const { adoptionStartedAt: _started, ...cleared } = priorState;
    void _started;
    await writeSyncState(dbInstance, cleared, stamp);
    return {
      ok: false,
      errors: [
        describeCloudError("adopt", "projects", projectId, rpc.error),
      ],
    };
  }

  // 2+3. Identity rewrite + adoption scan + audit, one transaction.
  const rewritten: Partial<Record<SyncEntity, number>> = {};
  let intentsCreated = 0;
  const bump = (entity: SyncEntity) => {
    rewritten[entity] = (rewritten[entity] ?? 0) + 1;
  };
  try {
    await dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.observations,
      dbInstance.imports,
      dbInstance.traverses,
      dbInstance.levelingRuns,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.exports,
      dbInstance.reports,
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
      dbInstance.pointClouds,
      dbInstance.cloudProducts,
      dbInstance.tasks,
      dbInstance.taskEvents,
      dbInstance.fieldNotes,
      dbInstance.fieldChecks,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
      dbInstance.syncState,
    ],
    async () => {
      const fresh = await loadLocalProject(dbInstance, projectId);
      const project = fresh.project as NonNullable<typeof fresh.project>;
      if (project.createdBy === LOCAL_USER_ID) {
        await dbInstance.projects.put({ ...project, createdBy: actorId });
        bump("projects");
      }
      // B5 merge: if the actor is ALREADY a member, the
      // local-user membership is removed and the actor's own
      // row becomes admin — never two memberships for one user.
      const actorMember = fresh.memberships.find(
        (member) => member.userId === actorId,
      );
      const localUserMembers = fresh.memberships.filter(
        (member) => member.userId === LOCAL_USER_ID,
      );
      if (actorMember !== undefined) {
        for (const member of localUserMembers) {
          await dbInstance.memberships.delete(member.id);
          bump("memberships");
        }
        if (actorMember.role !== "admin") {
          await dbInstance.memberships.put({
            ...actorMember,
            role: "admin",
          });
          bump("memberships");
        }
      } else if (localUserMembers.length > 0) {
        const [first, ...extras] = localUserMembers;
        await dbInstance.memberships.put({
          ...(first as NonNullable<typeof first>),
          userId: actorId,
          role: "admin",
        });
        bump("memberships");
        for (const extra of extras) {
          await dbInstance.memberships.delete(extra.id);
          bump("memberships");
        }
      }
      for (const dataset of fresh.datasets) {
        if (dataset.ownerId === LOCAL_USER_ID) {
          await dbInstance.datasets.put({ ...dataset, ownerId: actorId });
          bump("datasets");
        }
      }
      const rewriteCreatedBy = async (
        entity: SyncEntity,
        table: {
          put: (row: never) => Promise<unknown>;
        },
        records: readonly { id: string }[],
      ) => {
        for (const record of records) {
          const row = record as {
            createdBy?: string;
            resolvedBy?: string;
            approval?: { approvedBy?: string | null };
            designApproval?: { approvedBy?: string | null };
            baseApproval?: { approvedBy?: string | null };
            comparisonApproval?: { approvedBy?: string | null } | null;
            parameters?: { approval?: { approvedBy?: string | null } };
          };
          let changed = false;
          const next = { ...record } as Record<string, unknown>;
          if (row.createdBy === LOCAL_USER_ID) {
            next.createdBy = actorId;
            changed = true;
          }
          if (row.resolvedBy === LOCAL_USER_ID) {
            next.resolvedBy = actorId;
            changed = true;
          }
          // P-07 M7: approval marks name their approver; a
          // local-user approval adopted by the account must
          // rewrite approvedBy too (reports.approval and
          // exports.parameters.approval), or the mark stops
          // verifying against the rewritten review record.
          if (row.approval?.approvedBy === LOCAL_USER_ID) {
            next.approval = { ...row.approval, approvedBy: actorId };
            changed = true;
          }
          if (row.designApproval?.approvedBy === LOCAL_USER_ID) {
            next.designApproval = {
              ...row.designApproval,
              approvedBy: actorId,
            };
            changed = true;
          }
          if (row.baseApproval?.approvedBy === LOCAL_USER_ID) {
            next.baseApproval = {
              ...row.baseApproval,
              approvedBy: actorId,
            };
            changed = true;
          }
          if (row.comparisonApproval?.approvedBy === LOCAL_USER_ID) {
            next.comparisonApproval = {
              ...row.comparisonApproval,
              approvedBy: actorId,
            };
            changed = true;
          }
          if (row.parameters?.approval?.approvedBy === LOCAL_USER_ID) {
            next.parameters = {
              ...row.parameters,
              approval: {
                ...row.parameters.approval,
                approvedBy: actorId,
              },
            };
            changed = true;
          }
          if (changed) {
            await table.put(next as never);
            bump(entity);
          }
        }
      };
      const rewriteTables = [
        ["points", dbInstance.points],
        ["observations", dbInstance.observations],
        ["imports", dbInstance.imports],
        ["traverses", dbInstance.traverses],
        ["levelingRuns", dbInstance.levelingRuns],
        ["qaRuns", dbInstance.qaRuns],
        ["qaIssues", dbInstance.qaIssues],
        ["exports", dbInstance.exports],
        ["reports", dbInstance.reports],
        ["reviewRecords", dbInstance.reviewRecords],
        ["stakeoutRuns", dbInstance.stakeoutRuns],
        ["surfaces", dbInstance.surfaces],
        ["volumes", dbInstance.volumes],
        ["pointClouds", dbInstance.pointClouds],
        ["cloudProducts", dbInstance.cloudProducts],
        ["fieldChecks", dbInstance.fieldChecks],
      ] as const;
      for (const [entity, table] of rewriteTables) {
        await rewriteCreatedBy(entity, table, fresh.scoped[entity]);
      }
      // PS-18 project-scoped records: same identity rewrite
      // (assignee references to local-user become the account).
      const projectTables = [
        ["tasks", dbInstance.tasks],
        ["taskEvents", dbInstance.taskEvents],
        ["fieldNotes", dbInstance.fieldNotes],
      ] as const;
      for (const [entity, table] of projectTables) {
        await rewriteCreatedBy(
          entity, table, fresh.projectScoped[entity],
        );
        for (const record of fresh.projectScoped[entity]) {
          const row = record as { assigneeId?: string | null };
          if (row.assigneeId === LOCAL_USER_ID) {
            const current = await table.get(record.id);
            if (current !== undefined) {
              await table.put(
                { ...current, assigneeId: actorId } as never,
              );
            }
          }
        }
      }

      // Outbox intents authored by local-user become the
      // account's (the records they name now carry its identity).
      for (const entry of fresh.outbox) {
        if (entry.actorId === LOCAL_USER_ID) {
          await dbInstance.syncOutbox.put({ ...entry, actorId });
        }
      }
      // Declared scan: every record without a pending intent
      // gets one; local-only audit rows never do (D-114).
      const pendingKeys = new Set(
        fresh.outbox.map((entry) => `${entry.entity}:${entry.recordId}`),
      );
      const scanIntents: SyncOutboxEntry[] = [];
      const scan = (
        entity: SyncEntity,
        recordId: string,
        datasetId?: string,
      ) => {
        if (pendingKeys.has(`${entity}:${recordId}`)) return;
        scanIntents.push({
          id: crypto.randomUUID(),
          projectId,
          ...(datasetId !== undefined ? { datasetId } : {}),
          entity,
          recordId,
          operation: "upsert",
          actorId,
          createdAt: stamp,
          attempts: 0,
        });
      };
      scan("projects", projectId);
      const survivingMembers = await dbInstance.memberships
        .where("projectId")
        .equals(projectId)
        .toArray();
      for (const member of survivingMembers) {
        scan("memberships", member.id);
      }
      for (const dataset of fresh.datasets) {
        scan("datasets", dataset.id, dataset.id);
      }
      for (const entity of ["tasks", "taskEvents", "fieldNotes"] as const) {
        for (const record of fresh.projectScoped[entity]) {
          scan(entity, record.id);
        }
      }
      for (const entity of DATASET_SCOPED_ENTITIES) {
        for (const record of fresh.scoped[entity]) {
          scan(
            entity,
            record.id,
            (record as { datasetId?: string }).datasetId,
          );
        }
      }
      for (const entry of fresh.audit) {
        if (entry.localOnly === true || entry.syncedAt !== undefined) {
          continue;
        }
        scan("auditLog", entry.id, entry.datasetId);
      }
      if (scanIntents.length > 0) {
        await dbInstance.syncOutbox.bulkAdd(scanIntents);
      }
      intentsCreated = scanIntents.length;

      await writeSyncHook(dbInstance, {
        projectId,
        actorId,
        action: "project.adopt",
        entity: "projects",
        recordId: projectId,
        intents: [{ entity: "projects", recordId: projectId }],
        details: {
          originalActor: LOCAL_USER_ID,
          rewritten,
          intentsCreated,
          localOnlyAuditRows: fresh.audit.filter(
            (entry) => entry.localOnly === true,
          ).length,
        },
        at: stamp,
      });
      const state = ensureSyncState(projectId, fresh.state, stamp);
      const { adoptionStartedAt: _done, ...restState } = state;
      void _done;
      await dbInstance.syncState.put({
        ...restState,
        adoptedAt: stamp,
        // Baseline = the cloud row the RPC created (active),
        // so a locally archived project reads as local-moved.
        projectFingerprint: projectFingerprint({
          name: project.name,
          description: project.description,
          status: "active",
          createdBy: actorId,
        }),
        updatedAt: stamp,
      });
    },
    );
  } catch {
    return {
      ok: false,
      errors: [
        "project was created in the cloud but the local identity rewrite did not complete — adoption is declared started; retry adoption to finish it idempotently, nothing was pushed (B5)",
      ],
    };
  }

  // 4. Push everything through the normal declared sync.
  const sync = await executeSyncProject(
    dbInstance,
    client,
    projectId,
    actorId,
    "sync",
    options,
  );
  if (!sync.ok) {
    return {
      ok: false,
      errors: [
        `project adopted in the cloud and identity rewritten, but the first push did not run: ${sync.errors.join("; ")} — run a normal sync to resume`,
      ],
    };
  }
  return {
    ok: true,
    value: { projectId, rewritten, intentsCreated, sync: sync.value },
  };
}
