/**
 * Declared first-sync scan — SURVEM-PS-10 review fix B3.
 *
 * Records written before Dexie v9 (or otherwise lacking both a
 * sync-state entry and an outbox intent) must never be assumed
 * synced: a sync that reports "completed" over an empty cloud
 * while local records never moved is a false claim. Before
 * every sync run (and, read-only, in the preview), this scan
 * finds every record of the project that has neither confirmed
 * sync state nor a pending intent, and the execute path gives
 * each one an intent — for ALL projects, not only adoption.
 *
 * A dataset counts as confirmed only when its state entry has
 * a lastSyncedVersion AND a content fingerprint and no
 * partial push outstanding; anything less re-scans its records
 * (re-confirming an already-pushed record is an idempotent
 * no-op, B4). Declared local-only datasets (conflict copies)
 * and local-only audit rows are never scanned. Audit rows
 * that are neither synced nor local-only and lack an intent
 * get one (transport recovery), whoever authored them — the
 * push holds another actor's rows by name.
 */

import type { SurvemDb } from "./db";
import {
  datasetFingerprint,
  legacyDatasetFingerprints,
  projectFingerprint,
} from "./sync-fingerprint";
import {
  DATASET_SCOPED_ENTITIES,
  PROJECT_SCOPED_ENTITIES,
  EMPTY_CONTENT_GROUP,
  groupLocalContent,
  type LocalProjectData,
} from "./sync-local";
import type { SyncEntity, SyncOutboxEntry } from "./sync-types";

export interface ScanCandidate {
  entity: SyncEntity;
  recordId: string;
  datasetId?: string;
}

/** Pure: which records lack confirmed state and an intent. */
export function firstSyncScanCandidates(
  local: LocalProjectData,
): ScanCandidate[] {
  const pending = new Set(
    local.outbox.map((entry) => `${entry.entity}:${entry.recordId}`),
  );
  const candidates: ScanCandidate[] = [];
  const add = (
    entity: SyncEntity,
    recordId: string,
    datasetId?: string,
  ) => {
    if (pending.has(`${entity}:${recordId}`)) return;
    candidates.push({
      entity,
      recordId,
      ...(datasetId !== undefined ? { datasetId } : {}),
    });
  };

  const state = local.state;
  const projectConfirmed =
    state !== undefined &&
    state.projectFingerprint !== undefined &&
    state.membershipRoles !== undefined;
  if (local.project !== undefined) {
    if (
      !projectConfirmed ||
      projectFingerprint(local.project) !== state?.projectFingerprint
    ) {
      add("projects", local.project.id);
    }
    const rolesChanged =
      !projectConfirmed ||
      local.memberships.some(
        (member) => state?.membershipRoles?.[member.userId] !== member.role,
      ) ||
      Object.keys(state?.membershipRoles ?? {}).length !==
        local.memberships.length;
    if (rolesChanged) {
      for (const member of local.memberships) {
        add("memberships", member.id);
      }
    }
  }

  // Content grouping (hashing every record) only when a
  // confirmed dataset needs its fingerprint re-checked —
  // the common first-sync case must not pay for it twice
  // (assessments hash again; AC-09 prepare bar).
  const anyConfirmed = local.datasets.some((dataset) => {
    const entry = (state?.datasets ?? []).find(
      (candidate) => candidate.datasetId === dataset.id,
    );
    return (
      entry !== undefined &&
      entry.localOnly !== true &&
      entry.lastSyncedVersion !== null &&
      entry.fingerprint !== undefined &&
      entry.partialPush === undefined &&
      entry.conflict === undefined
    );
  });
  const localGroups = anyConfirmed
    ? groupLocalContent(local)
    : new Map();
  const stateByDataset = new Map(
    (state?.datasets ?? []).map((entry) => [entry.datasetId, entry]),
  );
  const scopedIndex = new Map<string, { id: string }[]>();
  const scopedByDataset = (
    entity: (typeof DATASET_SCOPED_ENTITIES)[number],
    datasetId: string,
  ): { id: string }[] => {
    const key = `${entity}:${datasetId}`;
    let found = scopedIndex.get(key);
    if (found === undefined) {
      found = local.scoped[entity].filter(
        (record) =>
          (record as { datasetId?: string }).datasetId === datasetId,
      );
      scopedIndex.set(key, found);
    }
    return found;
  };
  for (const dataset of local.datasets) {
    const entry = stateByDataset.get(dataset.id);
    if (entry?.localOnly === true) continue;
    const confirmed =
      entry !== undefined &&
      entry.lastSyncedVersion !== null &&
      entry.fingerprint !== undefined &&
      entry.partialPush === undefined &&
      entry.conflict === undefined;
    if (confirmed) {
      // A record that appeared without an intent after the
      // dataset was confirmed (old app version, direct write)
      // changes the content fingerprint — scan it rather than
      // claim synced over it (B3).
      const group = localGroups.get(dataset.id) ?? EMPTY_CONTENT_GROUP;
      const current = datasetFingerprint(
        dataset,
        group.counts,
        group.hashes,
      );
      if (current === entry.fingerprint) continue;
      // PS-13 P-07 B1: a stored fingerprint from a previous
      // formula era (pre-PS-12 leveling / PS-12 reports) that
      // matches this exact state under that era's formula is
      // confirmed, not unscanned — an upgrade alone must not
      // intent every record. Legacy variants are only offered
      // when the excluded entities are absent, so a genuinely
      // new report/leveling record still scans.
      if (
        entry.fingerprint !== undefined &&
        legacyDatasetFingerprints(dataset, group.counts, group.hashes).includes(
          entry.fingerprint,
        )
      ) {
        continue;
      }
    }
    add("datasets", dataset.id, dataset.id);
    for (const entity of DATASET_SCOPED_ENTITIES) {
      for (const record of scopedByDataset(entity, dataset.id)) {
        add(entity, record.id, dataset.id);
      }
    }
  }

  // PS-18 project-scoped append-only records: candidate
  // unless confirmed cloud-side (state list) or already
  // intented. Pulled records land in the confirmed list via
  // the post-run state update, so settled handoff history
  // does not re-intent every run.
  const confirmedProject = new Set(
    state?.confirmedProjectRecordIds ?? [],
  );
  for (const entity of PROJECT_SCOPED_ENTITIES) {
    for (const record of local.projectScoped?.[entity] ?? []) {
      if (confirmedProject.has(`${entity}:${record.id}`)) continue;
      add(entity, record.id);
    }
  }

  for (const entry of local.audit) {
    if (entry.localOnly === true || entry.syncedAt !== undefined) {
      continue;
    }
    add("auditLog", entry.id, entry.datasetId);
  }
  return candidates;
}

/**
 * Write intents for every scan candidate. Returns how many
 * were created. Declared in the sync report by the caller —
 * never silent.
 */
export async function ensureFirstSyncIntents(
  dbInstance: SurvemDb,
  local: LocalProjectData,
  projectId: string,
  actorId: string,
  stamp: number,
): Promise<number> {
  const candidates = firstSyncScanCandidates(local);
  if (candidates.length === 0) return 0;
  const intents: SyncOutboxEntry[] = candidates.map((candidate) => ({
    id: crypto.randomUUID(),
    projectId,
    ...(candidate.datasetId !== undefined
      ? { datasetId: candidate.datasetId }
      : {}),
    entity: candidate.entity,
    recordId: candidate.recordId,
    operation: "upsert",
    actorId,
    createdAt: stamp,
    attempts: 0,
  }));
  await dbInstance.syncOutbox.bulkAdd(intents);
  return intents.length;
}
