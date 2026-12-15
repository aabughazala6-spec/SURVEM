/**
 * PS-18 review M7 render regression: GPS accuracy and
 * check deviation interpolate as numbers, never literal
 * code text.
 */
import "./ui-setup";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "../../lib/i18n/provider";
import { useSurvemStore } from "../../lib/store";
import type { SurveyPoint } from "../../lib/types";
import PointsTable from "../PointsTable";

describe("PS-18 GPS mark rendering (M7)", () => {
  it("shows interpolated accuracy, not literal code", () => {
    const point: SurveyPoint = {
      id: "p1", datasetId: "d1", code: "A1", easting: 500000,
      northing: 3300000, elevation: null, heightKind: "unknown",
      crs: "EPSG:32636", origin: "field", status: "active",
      gps: {
        source: "phone", accuracyM: 4.56,
        capturedAt: 1700000000000, latitude: 30, longitude: 31,
      },
      createdBy: "field-1", createdAt: 1, updatedAt: 1,
    };
    useSurvemStore.setState({ points: [point] });
    render(
      <LocaleProvider>
        <PointsTable onEdit={() => undefined} />
      </LocaleProvider>,
    );
    expect(screen.getByText(/4\.6 m/)).toBeDefined();
    expect(screen.queryByText(/accuracyM\.toFixed/)).toBeNull();
  });
});
