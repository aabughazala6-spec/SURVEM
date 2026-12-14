/**
 * Leveling panel tests — SURVEM-PS-12 P-04 (§6.1, D-137–D-150).
 *
 * The panel in the dataset workspace: evaluate the P-02 hand
 * case (link BM1 → TP1 → BM2, intermediates A1/A2, misclosure
 * +0.008 m, equal distribution), the result with its context
 * and rounded display, saving a run, applying it as NEW
 * adjusted points copying E/N with the station without a point
 * declared not-applied (D-143), the exceeds-tolerance flag
 * that never blocks (D-140), the unknown height-kind warning
 * (FR-06), the Field compute-only gate (D-146), and Arabic
 * rendering with the §10.4 glossary and Western digits.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { LocaleProvider } from "../../lib/i18n/provider";
import { addMember } from "../../lib/memberships";
import { useSurvemStore } from "../../lib/store";
import {
  TEST_CRS,
  makeDataset,
  makePoint,
  makeProject,
} from "../../lib/__tests__/db-helpers";
import LevelingPanel from "../../components/LevelingPanel";

const FIELD_ID = "user-field";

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
  // BM1 (100.000) and BM2 (101.000) orthometric benchmarks;
  // TP1/A2 have points, A1 deliberately has none (D-143).
  const point = (code: string, easting: number, elevation: number) =>
    makePoint(db, project.id, dataset.id, code, {
      easting,
      elevation,
      heightKind: "orthometric",
    });
  await point("BM1", 500000, 100);
  await point("TP1", 500100, 101);
  await point("A2", 500150, 100);
  await point("BM2", 500200, 101);
  return { project, dataset };
}

async function selectWorkspace(projectId: string, datasetId: string) {
  const store = useSurvemStore.getState();
  await store.loadProjects();
  await store.selectProject(projectId);
  await store.selectDataset(datasetId);
}

function setField(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), {
    target: { value },
  });
}

/** Fill the hand-case link form (misclosure +0.008, equal split). */
function fillLinkForm() {
  setField("Start benchmark code", "BM1");
  setField("Closing benchmark code", "BM2");
  fireEvent.click(screen.getByRole("button", { name: "Add setup" }));
  setField("Setup 1 from station", "BM1");
  setField("Setup 1 to station (turning point)", "TP1");
  setField("Setup 1 backsight reading (m)", "1.5");
  setField("Setup 1 foresight reading (m)", "0.5");
  fireEvent.click(
    screen.getByRole("button", {
      name: "Add intermediate sight to setup 1",
    }),
  );
  setField("Setup 1 intermediate 1 station code", "A1");
  setField("Setup 1 intermediate 1 reading (m)", "1");
  setField("Setup 2 from station", "TP1");
  setField("Setup 2 to station (turning point)", "BM2");
  setField("Setup 2 backsight reading (m)", "1.2");
  setField("Setup 2 foresight reading (m)", "1.192");
  fireEvent.click(
    screen.getByRole("button", {
      name: "Add intermediate sight to setup 2",
    }),
  );
  setField("Setup 2 intermediate 1 station code", "A2");
  setField("Setup 2 intermediate 1 reading (m)", "2.2");
}

async function evaluate() {
  fireEvent.click(
    screen.getByRole("button", { name: "Evaluate leveling closure" }),
  );
}

describe("Leveling panel — evaluate, save, apply (P-04)", () => {
  it("evaluates the link hand case and shows the rounded result with context", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<LevelingPanel />);

    fillLinkForm();
    await evaluate();

    await screen.findByText("Result — leveling (link)", undefined, {
      timeout: 5000,
    });
    // Rounded display (§5.4): misclosure/tolerance 3 decimals.
    await screen.findByText(/Misclosure: 0\.008 m/);
    await screen.findByText(/Tolerance: 0\.008 m/);
    await screen.findByText(/Within the declared tolerance/);
    // Context travels with the result (§4.2).
    await screen.findByText(
      /CRS EPSG:22992 • dataset v\d+ • equal per setup distribution • height kind Orthometric/,
    );
    // Corrections table: TP1 adjusted 101.000 − 0.004, A1 keeps
    // its setup correction (0), BM2 lands on its known elevation.
    await screen.findByText("Corrections and adjusted elevations");
    const rows = screen.getAllByRole("row");
    const rowFor = (code: string) =>
      rows.find((row) => (row.textContent ?? "").includes(code));
    expect(rowFor("TP1")?.textContent).toContain("100.996");
    expect(rowFor("A1")?.textContent).toContain("100.500");
    expect(rowFor("A2")?.textContent).toContain("99.996");
    expect(rowFor("BM2")?.textContent).toContain("101.000");
    // Save form is present for Admin.
    expect(screen.getByLabelText("Leveling run name")).not.toBeNull();
  });

  it("saves a run and applies it as NEW adjusted points, declaring the station without a point (D-143)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<LevelingPanel />);

    fillLinkForm();
    await evaluate();
    await screen.findByText("Result — leveling (link)", undefined, {
      timeout: 5000,
    });

    setField("Leveling run name", "LV-01");
    fireEvent.click(
      screen.getByRole("button", { name: "Save leveling run" }),
    );
    await screen.findByText(/Saved as LV-01/);
    await screen.findByText(/leveling \(link\) • computed/);

    fireEvent.click(
      screen.getByRole("button", { name: "Apply leveling run" }),
    );
    // The D-143 semantics are declared before confirming.
    await screen.findByText(
      /creates NEW adjusted points copying the easting\/northing \(E\/N\)/,
    );
    await screen.findByText(/station without an existing point is not applied/);
    expect(screen.getByLabelText("Code for station TP1")).toHaveProperty(
      "value",
      "TP1-ADJ",
    );
    expect(screen.getByLabelText("Code for station A1")).toHaveProperty(
      "value",
      "A1-ADJ",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Apply adjusted points" }),
    );
    await screen.findByText(
      /Applied 2 adjusted points: TP1-ADJ, A2-ADJ — dataset v\d+/,
    );
    // A1 has no existing point: declared not-applied, never invented.
    await screen.findByText(/Not applied \(no existing point\): A1/);
    await screen.findByText(/leveling \(link\) • applied/);
  });

  it("flags an exceeds-tolerance closure without blocking save (D-140)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<LevelingPanel />);

    fillLinkForm();
    // Foresight 1.092 instead of 1.192: misclosure +0.108 m,
    // far past the 6mm√2 tolerance.
    setField("Setup 2 foresight reading (m)", "1.092");
    await evaluate();

    await screen.findByText(/Misclosure: 0\.108 m/, undefined, {
      timeout: 5000,
    });
    await screen.findByText(/Exceeds the declared tolerance — this is a flag, not a block/);
    // Saving stays allowed: the verdict belongs to QA.
    expect(screen.getByLabelText("Leveling run name")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Save leveling run" }),
    ).not.toBeNull();
  });

  it("warns by name when the height kind is unknown (FR-06)", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<LevelingPanel />);

    // Typed benchmarks with no declared kind: unknown, declared.
    setField("Start benchmark code", "BMX");
    setField("Start benchmark elevation (m) — optional", "50");
    setField("Closing benchmark code", "BMY");
    setField("Closing benchmark elevation (m) — optional", "51");
    setField("Setup 1 from station", "BMX");
    setField("Setup 1 to station (turning point)", "BMY");
    setField("Setup 1 backsight reading (m)", "1.5");
    setField("Setup 1 foresight reading (m)", "0.5");
    await evaluate();

    await screen.findByText("Result — leveling (link)", undefined, {
      timeout: 5000,
    });
    await screen.findByText(
      /Warning: the height kind is unknown — the adjusted elevations carry an unknown height kind/,
    );
  });
});

describe("Leveling panel — gates (P-04, D-146)", () => {
  it("Field computes only: no save or apply controls", async () => {
    const { project, dataset } = await seedWorkspace();
    await addMember(project.id, FIELD_ID, "field", db, "local-user");
    const store = useSurvemStore.getState();
    store.setActingUserId(FIELD_ID);
    await selectWorkspace(project.id, dataset.id);
    render(<LevelingPanel />);

    await screen.findByText(/You can evaluate leveling closures/);
    fillLinkForm();
    await evaluate();
    await screen.findByText("Result — leveling (link)", undefined, {
      timeout: 5000,
    });
    expect(screen.queryByLabelText("Leveling run name")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Save leveling run" }),
    ).toBeNull();
    await screen.findByText(
      /Only Admin or Engineer can save this run or apply adjusted points/,
    );
  });

  it("archived freeze hides save but keeps evaluation", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(<LevelingPanel disabled />);

    fillLinkForm();
    await evaluate();
    await screen.findByText("Result — leveling (link)", undefined, {
      timeout: 5000,
    });
    await screen.findByText(
      /Saving is frozen while the project or dataset is archived/,
    );
    expect(screen.queryByLabelText("Leveling run name")).toBeNull();
  });
});

describe("Leveling panel — Arabic rendering (P-04, D-149)", () => {
  it("renders the glossary terms and Western digits in Arabic", async () => {
    const { project, dataset } = await seedWorkspace();
    await selectWorkspace(project.id, dataset.id);
    render(
      <LocaleProvider initialLocale="ar">
        <LevelingPanel />
      </LocaleProvider>,
    );

    await screen.findByRole("heading", { name: "الميزانية" });
    // Interpolated digits ride inside bidi isolates (D-126), so
    // Arabic labels are matched by pattern, not exact text.
    const setAr = (label: string | RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), {
        target: { value },
      });
    setAr("كود محطة المنسوب المرجعي للبداية", "BM1");
    setAr("كود محطة المنسوب المرجعي للإغلاق", "BM2");
    setAr(/الوقفة.*من محطة/, "BM1");
    setAr(/الوقفة.*إلى محطة \(نقطة تحول\)/, "TP1");
    setAr(/الوقفة.*رصدة خلفية/, "1.5");
    setAr(/الوقفة.*رصدة أمامية/, "0.5");
    fireEvent.click(screen.getByRole("button", { name: "إضافة وقفة" }));
    const setArSecond = (label: RegExp, value: string) =>
      fireEvent.change(screen.getAllByLabelText(label)[1], {
        target: { value },
      });
    setArSecond(/الوقفة.*من محطة/, "TP1");
    setArSecond(/الوقفة.*إلى محطة \(نقطة تحول\)/, "BM2");
    setArSecond(/الوقفة.*رصدة خلفية/, "1.2");
    setArSecond(/الوقفة.*رصدة أمامية/, "1.192");
    fireEvent.click(
      screen.getByRole("button", { name: "تقييم إغلاق الميزانية" }),
    );

    // خطأ الإغلاق with Western digits (D-127), never Arabic-Indic.
    const misclosure = await screen.findByText(/خطأ الإغلاق:.*0\.008.*m/);
    expect(misclosure.textContent).not.toMatch(/[٠-٩]/);
    await screen.findByText(/التصحيحات والمناسيب المضبوطة/);
    await screen.findByText(/داخل حد السماح المعلَن/);
  });
});
