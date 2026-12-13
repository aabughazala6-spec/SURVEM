/**
 * Dataset Switcher component tests — SURVEM-PS-01 P-05 (FR-06, FR-07).
 *
 * Covers: the switcher renders name, type, status and version for
 * every dataset; archived datasets are shown marked and selectable
 * (PS-06 P-07 m7 — openable for QA/reads, writes frozen);
 * switching through the switcher changes the active dataset.
 */
import "./ui-setup";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../../lib/datasets";
import { db } from "../../lib/db";
import { useSurvemStore } from "../../lib/store";
import { makeDataset, makeProject } from "../../lib/__tests__/db-helpers";
import DatasetSwitcher from "../DatasetSwitcher";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    children?: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe("DatasetSwitcher (P-05, FR-06)", () => {
  async function seed() {
    const project = await makeProject(db, "Cairo Metro");
    const first = await makeDataset(db, project.id, "Field A", "field");
    const second = await makeDataset(db, project.id, "Design B", "design");
    const store = useSurvemStore.getState();
    await store.loadProjects();
    await store.selectProject(project.id);
    await store.selectDataset(first.id);
    return { project, first, second };
  }

  it("renders name, type, status and version for every dataset", async () => {
    const { first, second } = await seed();
    render(<DatasetSwitcher />);

    const firstOption = await screen.findByRole("option", {
      name: /Field A/,
    });
    expect(firstOption.textContent).toContain("field");
    expect(firstOption.textContent).toContain("draft");
    expect(firstOption.textContent).toContain("v1");
    const secondOption = await screen.findByRole("option", {
      name: /Design B/,
    });
    expect(secondOption.textContent).toContain("design");
    expect(secondOption.textContent).toContain("v1");

    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe(first.id);
    expect(second.id).not.toBe(first.id);
  });

  it("switching changes the store's active dataset", async () => {
    const { second } = await seed();
    render(<DatasetSwitcher />);
    await screen.findByRole("option", { name: /Design B/ });

    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: second.id },
    });
    await waitFor(() =>
      expect(useSurvemStore.getState().activeDatasetId).toBe(second.id),
    );
  });

  it("shows archived datasets marked and selectable (m7)", async () => {
    const { project, second } = await seed();
    render(<DatasetSwitcher />);
    await screen.findByRole("option", { name: /Design B/ });

    const archived = await archiveDataset(project.id, second.id, db);
    expect(archived.ok).toBe(true);
    await useSurvemStore.getState().refreshDatasets();

    const option = await waitFor(() => {
      const found = screen.getByRole("option", { name: /Design B/ });
      if (!found.textContent?.includes("archived")) {
        throw new Error("option not marked archived yet");
      }
      return found;
    });
    expect((option as HTMLOptionElement).disabled).toBe(false);
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: second.id },
    });
    await waitFor(() =>
      expect(useSurvemStore.getState().activeDatasetId).toBe(second.id),
    );
  });
});
