/**
 * PS-20 review M9: uniform (equal x/y) letterboxed canvas
 * scale, and the point-cloud report type is offered in the
 * ReportPanel picker (was filtered out / unreachable).
 */
import "./ui-setup";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { uniformScaleTransform } from "../CloudPanel";
import ReportPanel from "../ReportPanel";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makeProject,
} from "../../lib/__tests__/db-helpers";

describe("uniformScaleTransform", () => {
  it("wide span: x fills, y letterboxes, one scale for both axes", () => {
    const view = uniformScaleTransform(640, 400, 100, 10);
    expect(view.scale).toBeCloseTo(632 / 100);
    expect(view.offsetX).toBeCloseTo(4);
    // Drawn height 10*scale centred: bottom offset below centre.
    expect(view.offsetY).toBeCloseTo((400 + 10 * view.scale) / 2);
    expect(view.offsetY).toBeLessThan(400 - 4);
  });

  it("tall span: y fills, x letterboxes", () => {
    const view = uniformScaleTransform(640, 400, 10, 100);
    expect(view.scale).toBeCloseTo(392 / 100);
    expect(view.offsetY).toBeCloseTo(400 - 4);
    expect(view.offsetX).toBeCloseTo((640 - 10 * view.scale) / 2);
    expect(view.offsetX).toBeGreaterThan(4);
  });

  it("zero spans centre instead of dividing by zero", () => {
    const view = uniformScaleTransform(640, 400, 0, 0);
    expect(view).toEqual({ scale: 1, offsetX: 320, offsetY: 200 });
    const line = uniformScaleTransform(640, 400, 0, 50);
    expect(line.scale).toBeCloseTo(392 / 50);
    expect(line.offsetX).toBe(320);
  });
});

describe("report picker", () => {
  it("offers the point-cloud report type", async () => {
    useSurvemStore.getState().setActingUserId("local-user");
    const project = await makeProject(db, "Cairo Metro");
    const dataset = await makeDataset(
      db, project.id, "Cloud", "point-cloud", TEST_CRS,
    );
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(dataset.id);
    render(<ReportPanel />);
    expect(
      await screen.findByRole("option", { name: "Point cloud report" }),
    ).toBeTruthy();
  });
});
