import { describe, expect, it } from "vitest";
import {
  validateDataset,
  validateDatasetScopedRecord,
  validateDatasetVersionedRecord,
  validateProject,
} from "../validation";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const DATASET_ID = "22222222-2222-4222-8222-222222222222";
const NOW = 1764800000000;

function validProject() {
  return {
    id: PROJECT_ID,
    name: "Cairo Metro Line 4",
    description: "Control and as-built surveys",
    status: "active",
    createdBy: "user-1",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function validDataset() {
  return {
    id: DATASET_ID,
    projectId: PROJECT_ID,
    name: "Field Traverse A",
    type: "field",
    status: "active",
    version: 1,
    ownerId: "user-1",
    source: { kind: "total-station", reference: "TS-014" },
    createdAt: NOW,
    updatedAt: NOW,
  };
}

describe("validateProject", () => {
  it("accepts a valid project", () => {
    const result = validateProject(validProject());
    expect(result.ok).toBe(true);
  });

  it("rejects a missing name (FR-01)", () => {
    const result = validateProject({ ...validProject(), name: "   " });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/name is required/);
    }
  });

  it("rejects a non-UUID id", () => {
    const result = validateProject({ ...validProject(), id: "not-a-uuid" });
    expect(result.ok).toBe(false);
  });

  it("rejects an unknown status", () => {
    const result = validateProject({ ...validProject(), status: "deleted" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/active, archived/);
    }
  });

  it("accepts an archived project and a project without description", () => {
    const { description: _description, ...noDescription } = validProject();
    void _description;
    expect(validateProject({ ...noDescription, status: "archived" }).ok).toBe(
      true,
    );
  });

  it("rejects a non-object", () => {
    expect(validateProject(null).ok).toBe(false);
    expect(validateProject("project").ok).toBe(false);
  });
});

describe("validateDataset", () => {
  const noSiblings = { siblingNames: [] as string[] };

  it("accepts a valid dataset", () => {
    expect(validateDataset(validDataset(), noSiblings).ok).toBe(true);
  });

  it("accepts each closed-enum type value (D-02)", () => {
    for (const type of ["field", "design", "as-built", "imported"]) {
      const result = validateDataset({ ...validDataset(), type }, noSiblings);
      expect(result.ok).toBe(true);
    }
  });

  it("rejects a type outside the closed enum (D-02)", () => {
    const result = validateDataset(
      { ...validDataset(), type: "survey" },
      noSiblings,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/closed enum/);
    }
  });

  it("rejects a dataset without a project (projectId required)", () => {
    const { projectId: _projectId, ...noProject } = validDataset();
    void _projectId;
    expect(validateDataset(noProject, noSiblings).ok).toBe(false);
  });

  it("rejects a duplicate name within the same project (D-04)", () => {
    const result = validateDataset(validDataset(), {
      siblingNames: ["Control Points", "Field Traverse A"],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/already exists in this project/);
    }
  });

  it("rejects a duplicate name differing only by case/whitespace", () => {
    const result = validateDataset(validDataset(), {
      siblingNames: ["  field traverse a "],
    });
    expect(result.ok).toBe(false);
  });

  it("allows the same name when it belongs to a different project", () => {
    // Sibling names are scoped to the project: a different project's list
    // simply does not contain the name.
    const result = validateDataset(validDataset(), {
      siblingNames: ["Control Points"],
    });
    expect(result.ok).toBe(true);
  });

  it("rejects version 0 and non-integer versions", () => {
    expect(
      validateDataset({ ...validDataset(), version: 0 }, noSiblings).ok,
    ).toBe(false);
    expect(
      validateDataset({ ...validDataset(), version: 1.5 }, noSiblings).ok,
    ).toBe(false);
  });

  it("rejects a missing source and an empty source.kind", () => {
    const { source: _source, ...noSource } = validDataset();
    void _source;
    expect(validateDataset(noSource, noSiblings).ok).toBe(false);
    expect(
      validateDataset(
        { ...validDataset(), source: { kind: "" } },
        noSiblings,
      ).ok,
    ).toBe(false);
  });

  it("accepts optional lineage fields sourceRecordId / derivedFrom", () => {
    const result = validateDataset(
      {
        ...validDataset(),
        sourceRecordId: "import-42",
        derivedFrom: "33333333-3333-4333-8333-333333333333",
      },
      noSiblings,
    );
    expect(result.ok).toBe(true);
  });
});

describe("validateDatasetScopedRecord (FR-09 / AC-05)", () => {
  it("accepts a record carrying datasetId", () => {
    const result = validateDatasetScopedRecord({
      datasetId: DATASET_ID,
      x: 100,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a record without datasetId", () => {
    const result = validateDatasetScopedRecord({ x: 100 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/datasetId is required/);
    }
  });

  it("rejects an empty datasetId", () => {
    expect(validateDatasetScopedRecord({ datasetId: " " }).ok).toBe(false);
  });
});

describe("validateDatasetVersionedRecord (§4.3)", () => {
  it("accepts datasetId + datasetVersion", () => {
    const result = validateDatasetVersionedRecord({
      datasetId: DATASET_ID,
      datasetVersion: 3,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a missing datasetVersion", () => {
    const result = validateDatasetVersionedRecord({ datasetId: DATASET_ID });
    expect(result.ok).toBe(false);
  });

  it("rejects a missing datasetId even when a version is present", () => {
    const result = validateDatasetVersionedRecord({ datasetVersion: 2 });
    expect(result.ok).toBe(false);
  });
});
