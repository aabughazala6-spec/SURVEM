/**
 * Report store state — SURVEM-PS-13 P-04/P-05.
 * Split out of `lib/report-store.ts` by the 500-line rule (the
 * export-state pattern): shape, initial data, display gating.
 */
import type {
  GeneratedReport,
  ReportPreview,
} from "./report-runs";
import type {
  ReportLanguage,
  ReportOrientation,
  ReportRecord,
  ReportType,
} from "./report-types";
import { canPerform } from "./permissions";
import type { ProjectRole } from "./types";

/** One selectable source run (traverse, QA or leveling). */
export interface ReportSourceRunOption {
  id: string;
  name: string;
}

export interface ReportFormInputs {
  reportType: ReportType;
  /** "" = none chosen yet. */
  sourceRecordId: string;
  language: ReportLanguage;
  includeArchived: boolean;
  orientation: ReportOrientation;
  organizationName: string;
  /** Surface report contour interval, metres as text (D-201). */
  contourIntervalM: string;
}

export interface ReportStateData {
  reportInputs: ReportFormInputs;
  reportPreview: ReportPreview | null;
  reportWorking: boolean;
  reportError: string | null;
  reportRole: ProjectRole | null;
  reportRoleLoaded: boolean;
  reportRecords: ReportRecord[];
  reportRecordsLoaded: boolean;
  reportRecordsHasMore: boolean;
  reportRecordsError: string | null;
  /** Last generated (or reprinted) report for the print view. */
  reportPrint: GeneratedReport | null;
  reportTraverseRuns: ReportSourceRunOption[];
  reportQaRuns: ReportSourceRunOption[];
  reportLevelingRuns: ReportSourceRunOption[];
  reportStakeoutRuns: ReportSourceRunOption[];
  reportSurfaces: ReportSourceRunOption[];
  reportVolumes: ReportSourceRunOption[];
  reportClouds: ReportSourceRunOption[];
  reportSourceRunsLoaded: boolean;
  reportSourceRunsHasMore: boolean;
}

export interface ReportStateActions {
  setReportType: (reportType: ReportType) => void;
  setReportSourceRunId: (id: string) => void;
  setReportLanguage: (language: ReportLanguage) => void;
  setReportIncludeArchived: (include: boolean) => void;
  setReportOrientation: (orientation: ReportOrientation) => void;
  setReportOrganizationName: (name: string) => void;
  setReportContourInterval: (value: string) => void;
  loadReportRole: () => Promise<void>;
  loadReportRecords: () => Promise<void>;
  loadMoreReportRecords: () => Promise<void>;
  loadReportSourceRuns: () => Promise<void>;
  loadMoreReportSourceRuns: () => Promise<void>;
  previewReportAction: () => Promise<void>;
  generateReportAction: () => Promise<GeneratedReport | null>;
  reprintReportAction: (record: ReportRecord) => Promise<void>;
  clearReport: () => void;
}

export type ReportState = ReportStateData & ReportStateActions;

export const REPORT_RECORDS_PAGE_SIZE = 100;

/** localStorage key for the optional letterhead name (D-157):
 * a device-local display preference, like the locale (D-132). */
export const REPORT_ORGANIZATION_STORAGE_KEY = "survem.reportOrganization";

export function readStoredOrganizationName(): string {
  try {
    if (typeof window === "undefined") return "";
    return window.localStorage.getItem(REPORT_ORGANIZATION_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storeOrganizationName(name: string): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(REPORT_ORGANIZATION_STORAGE_KEY, name);
    }
  } catch {
    // Storage unavailable: the choice still applies this session.
  }
}

export function initialReportData(): ReportStateData {
  return {
    reportInputs: {
      reportType: "coordinate-table",
      sourceRecordId: "",
      language: "ar",
      includeArchived: false,
      orientation: "portrait",
      organizationName: readStoredOrganizationName(),
      contourIntervalM: "1",
    },
    reportPreview: null,
    reportWorking: false,
    reportError: null,
    reportRole: null,
    reportRoleLoaded: false,
    reportRecords: [],
    reportRecordsLoaded: false,
    reportRecordsHasMore: false,
    reportRecordsError: null,
    reportPrint: null,
    reportTraverseRuns: [],
    reportQaRuns: [],
    reportLevelingRuns: [],
    reportStakeoutRuns: [],
    reportSurfaces: [],
    reportVolumes: [],
    reportClouds: [],
    reportSourceRunsLoaded: false,
    reportSourceRunsHasMore: false,
  };
}

/** Display gating only (D-160) — the data layer is the guard. */
export function canGenerateReport(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("generateReport", role);
}
