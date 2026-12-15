/**
 * Batch6 strings: theme toggle, points search/sort, onboarding
 * demo project, project backup export/import.
 */

export const enBatch6 = {
  // Theme toggle (header)
  "theme.label": "Theme",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "theme.toLight": "Switch to light theme (sunlight)",
  "theme.toDark": "Switch to dark theme",

  // Points table search + sort
  "points.search": "Search points",
  "points.searchPlaceholder": "Code or description…",
  "points.sortBy": "Sort by {column}",
  "points.sortAsc": "ascending",
  "points.sortDesc": "descending",
  "points.matching": "{count} matching point(s)",
  "points.noMatches": "No points match this search.",

  // Onboarding demo project
  "demo.title": "Try a demo project",
  "demo.body":
    "Creates a clearly-labelled sample project on this device only — one dataset with sample points you can explore, then delete.",
  "demo.create": "Create demo project",
  "demo.creating": "Creating demo…",
  "demo.badge": "Demo",
  "demo.projectName": "Demo project (sample data)",
  "demo.projectDescription":
    "Sample data created by SURVEM for onboarding. Safe to delete. [survem-demo]",
  "demo.datasetName": "Demo field survey",
  "demo.delete": "Delete demo project",
  "demo.deleteConfirm":
    "Delete this demo project and all its sample data from this device?",
  "demo.deleted": "Demo project deleted.",
  "demo.open": "Open demo project",

  // Project backup export/import
  "backup.title": "Project backup",
  "backup.body":
    "Download the full project (datasets, points and records) as one JSON file, or restore a backup file as a new project.",
  "backup.export": "Download backup (JSON)",
  "backup.exporting": "Preparing backup…",
  "backup.import": "Restore backup file…",
  "backup.importing": "Restoring backup…",
  "backup.imported": "Backup restored as new project “{name}”.",
  "backup.exported": "Backup downloaded — SHA-256 {hash}",
  "backup.note":
    "Restore always creates a new project with new IDs; nothing existing is overwritten. Device-only data (field photos, point-cloud points, sync/audit state) is not in the file.",
  "backup.adminOnly": "Backup download is admin-only.",
  // Batch6 data-layer messages (English = message itself)
  "demo.pointDescription": "Demo sample point",
  "demo.sourceReference": "SURVEM onboarding sample",
  "error.demoDeleteAdmin":
    "deleting the demo project requires an admin of the project",
  "error.demoDeleteOnly":
    "only a demo project can be deleted; real projects are archived",
  "error.backupExportAdmin":
    "project backup export requires an admin of the project",
  "error.backupNotJson": "backup file is not valid JSON",
  "error.backupNotObject": "backup file must be a JSON object",
  "error.backupMissingHash": "backup file is missing its hash/tables",
  "error.backupHashMismatch":
    "backup content hash mismatch — the file is corrupt or altered",
  "error.backupDatasetForeign":
    "a dataset in the backup belongs to another project",
  "error.backupTooLarge": "backup file exceeds the {count} byte cap",
  "error.backupUnsupported":
    "unsupported backup format/version (expected {format} v{version})",
  "error.backupProjectPrefix": "project: {message}",
  "error.backupDatasetPrefix": "dataset: {message}",
  "error.backupPointPrefix": "point: {message}",
  "error.backupRecordNoId": "{table} contains a record without a UUID id",
  "error.backupDuplicateId": "duplicate record id {id} in backup",
  "error.backupRecordForeign": "{table} contains a record of another project",
  "error.backupRecordUnknownDataset":
    "{table} contains a record of an unknown dataset",
  "error.backupTableNotArray": "{table} must be an array",
} as const;

export type EnBatch6 = typeof enBatch6;
