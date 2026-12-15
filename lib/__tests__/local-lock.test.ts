/**
 * Local data lock tests — batch 4.
 *
 * readLocalReplicaState counts what sign-out would erase;
 * wipeLocalReplica clears every table atomically and keeps the
 * database usable (schema intact, singleton not closed).
 * fake-indexeddb must be the FIRST import (Dexie captures the
 * IndexedDB globals at module load).
 */
import "fake-indexeddb/auto";

import { afterEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  readLocalReplicaState,
  wipeLocalReplica,
} from "../local-lock";
import type { Project } from "../types";

let counter = 0;
let db: SurvemDb | null = null;

function freshDb(): SurvemDb {
  counter += 1;
  db = new SurvemDb(`test-local-lock-${counter}`);
  return db;
}

afterEach(async () => {
  if (db !== null) {
    await db.delete();
    db = null;
  }
});

function project(id: string): Project {
  return {
    id,
    name: `Project ${id}`,
    status: "active",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
  };
}

async function seed(instance: SurvemDb): Promise<void> {
  await instance.projects.add(project("p1"));
  await instance.syncOutbox.add({
    id: "outbox-1",
    projectId: "p1",
    entity: "projects",
    recordId: "p1",
    operation: "upsert",
    actorId: "user-1",
    createdAt: 1,
    attempts: 0,
  });
}

describe("lib/local-lock (batch 4)", () => {
  it("counts pending outbox entries and local projects", async () => {
    const instance = freshDb();
    expect(await readLocalReplicaState(instance)).toEqual({
      pendingOutbox: 0,
      projectCount: 0,
    });
    await seed(instance);
    expect(await readLocalReplicaState(instance)).toEqual({
      pendingOutbox: 1,
      projectCount: 1,
    });
  });

  it("wipe clears every table and the database stays usable", async () => {
    const instance = freshDb();
    await seed(instance);
    await wipeLocalReplica(instance);
    for (const table of instance.tables) {
      expect(await table.count()).toBe(0);
    }
    // Schema intact: writes still work after the wipe.
    await instance.projects.add(project("p2"));
    expect(await instance.projects.count()).toBe(1);
  });
});
