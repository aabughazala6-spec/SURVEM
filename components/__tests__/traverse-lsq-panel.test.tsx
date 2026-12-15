/**
 * Batch7 traverse panel: the adjustment-method selector beside
 * Compass, the sigma inputs with their defaults, and the
 * least-squares statistics/residuals in the result view.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import TraversePanel from "../TraversePanel";

async function seedWorkspace() {
  useSurvemStore.getState().setActingUserId("local-user");
  const project = await makeProject(db, "Cairo Metro");
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    TEST_CRS,
  );
  await makePoint(db, project.id, dataset.id, "S1", {
    easting: 500000,
    northing: 1000000,
  });
  await makePoint(db, project.id, dataset.id, "S2", {
    easting: 500000,
    northing: 1000100,
  });
  await makePoint(db, project.id, dataset.id, "S3", {
    easting: 500100,
    northing: 1000100,
  });
  await makePoint(db, project.id, dataset.id, "S4", {
    easting: 500100,
    northing: 1000000,
  });
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(project.id);
  await store.selectDataset(dataset.id);
}

function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("Traverse panel — least squares (batch7)", () => {
  it("selects least squares, shows default sigmas, evaluates with statistics", async () => {
    await seedWorkspace();
    render(<TraversePanel />);
    await screen.findByRole("button", { name: "Evaluate closure" });

    // Compass is the default; no sigma inputs.
    const method = screen.getByLabelText("Adjustment method") as HTMLSelectElement;
    expect(method.value).toBe("compass");
    expect(screen.queryByLabelText(/Angle sigma/)).toBeNull();

    fireEvent.change(method, { target: { value: "least-squares" } });
    expect(
      (screen.getByLabelText(/Angle sigma/) as HTMLInputElement).value,
    ).toBe("5");
    expect(
      (screen.getByLabelText(/constant term/) as HTMLInputElement).value,
    ).toBe("2");
    expect(
      (screen.getByLabelText(/proportional term/) as HTMLInputElement).value,
    ).toBe("2");

    setField("Start point", "S1");
    setField("Backsight point code", "S4");
    setField("Closing point", "S1");
    fireEvent.click(screen.getByRole("button", { name: "Add leg" }));
    fireEvent.click(screen.getByRole("button", { name: "Add leg" }));
    const legs: [string, string][] = [
      ["S1", "S2"],
      ["S2", "S3"],
      ["S3", "S4"],
      ["S4", "S1"],
    ];
    legs.forEach(([from, to], i) => {
      setField(`Leg ${i + 1} from point`, from);
      setField(`Leg ${i + 1} to point`, to);
      setField(`Leg ${i + 1} interior angle (°)`, "90");
      setField(`Leg ${i + 1} horizontal distance (m)`, "100");
    });
    fireEvent.click(screen.getByRole("button", { name: "Evaluate closure" }));

    await screen.findByText("Result — traverse (closed)", undefined, {
      timeout: 5000,
    });
    await screen.findByText(/least-squares adjustment/);
    await screen.findByText("Least-squares statistics");
    await screen.findByText(/χ² test:/);
    await screen.findByText(/Global test passed/);
    await screen.findByText("Observation residuals (observed − adjusted)");
    await screen.findByText(/Distance S1 → S2/);
  });
});
