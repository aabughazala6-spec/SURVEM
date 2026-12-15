/**
 * English message dictionary — SURVEM-PS-11 (D-124).
 *
 * This object is the reference key set: `Messages = typeof en`, and
 * the Arabic dictionary is typed `Messages`, so a missing or extra
 * key in Arabic is a compile error, never an empty string at runtime
 * (FR-04). Keys are named by surface (`projects.title`), not by the
 * English text, so rewording English never breaks a key.
 *
 * `{param}` placeholders are filled by `translate()` in ./index.ts.
 * There is no ICU plural machinery (D-124): count sentences are
 * written number-neutrally.
 *
 * Scope note: P-03 covers the core surfaces (header, Auth, projects,
 * datasets, points, observations). Later steps (P-05/P-06) add the
 * remaining panels and the lib error messages (D-125) to this same
 * dictionary; the coverage test's file list grows with them.
 */

export const enCore = {
  // App chrome / metadata / home
  "app.title": "SURVEM",
  "app.description":
    "Surveying Engineering Platform — project and multi-dataset foundation (SURVEM-PS-01).",
  "header.projects": "Projects",
  "header.language": "Language",
  "home.tagline": "Surveying Engineering Platform — under development.",
  "home.goProjects": "Go to Projects",
  "header.dashboard": "Dashboard",
  "dashboard.title": "Dashboard",
  "dashboard.greeting": "Welcome to SURVEM",
  "dashboard.projects": "Projects",
  "dashboard.datasets": "Datasets",
  "dashboard.points": "Points",
  "dashboard.archived": "{count} archived",
  "dashboard.archivedCounts":
    "Archived (not counted above): {projects} project(s), {datasets} dataset(s), {points} point(s).",
  "dashboard.loading": "Loading…",
  "dashboard.loadError": "Could not load the dashboard from this device.",
  "dashboard.retry": "Retry",
  "dashboard.syncChecking": "Checking sync status…",
  "dashboard.recent": "Recent projects",
  "dashboard.noProjects": "No projects yet — create your first project.",
  "dashboard.newProject": "New project",
  "dashboard.openField": "Field",
  "dashboard.sync": "Cloud sync",
  "dashboard.syncNotConfigured": "Cloud is not configured in this environment; local work continues.",
  "dashboard.syncSignedOut": "Sign in to sync with the cloud; local work continues.",
  "dashboard.syncPending": "{count} change(s) waiting to sync.",
  "dashboard.syncUpToDate":
    "No changes waiting to sync on this device.",

  // Shared words
  "common.errorTitle": "Something went wrong",
  "common.errorBody":
    "This page could not be shown. Your saved work on this device is not changed by this error.",
  "common.errorRetry": "Try again",
  "common.notFoundTitle": "Page not found",
  "common.notFoundBody":
    "The page you asked for does not exist or may have moved.",
  "common.goDashboard": "Go to Dashboard",
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.saveChanges": "Save changes",
  "common.saving": "Saving…",
  "common.creating": "Creating…",
  "common.edit": "Edit",
  "common.archive": "Archive",
  "common.unarchive": "Unarchive",
  "common.description": "Description",
  "common.descriptionOptional": "Description (optional)",
  "common.owner": "Owner",
  "common.ownerOptional": "Owner (optional)",
  "common.ownerLabel": "Owner:",
  "common.type": "Type",
  "common.crs": "CRS",
  "common.code": "Code",
  "common.easting": "Easting",
  "common.northing": "Northing",
  "common.elevation": "Elevation",
  "common.elevationM": "Elevation (m)",
  "common.heightKind": "Height kind",
  "common.accuracy": "Accuracy",
  "common.origin": "Origin",
  "common.status": "Status",
  "common.actions": "Actions",
  "common.fix": "Fix",
  "common.sigmaE": "σE",
  "common.sigmaN": "σN",
  "common.sigmaH": "σH",
  "common.couldNotOpenProject": "Could not open this project: {error}",
  "common.backToProjects": "Back to Projects",
  "common.loadingProject": "Loading project…",
  "common.noProjectSelected": "No project selected.",
  "common.loadingDatasets": "Loading datasets…",
  "common.pointsFrozenNote":
    "This project or dataset is archived — point changes are frozen until it is unarchived.",

  // Lifecycle statuses. The English values intentionally match the
  // raw enum text the UI showed before PS-11, so English rendering
  // (and the pinned-English test suite, D-135) is unchanged.
  "common.status.draft": "draft",
  "common.status.active": "active",
  "common.status.archived": "archived",

  // Dataset types: full labels for selects, short forms for list
  // lines (English short forms match the pre-PS-11 raw enum text).
  "common.datasetType.field": "Field survey",
  "common.datasetType.design": "Design",
  "common.datasetType.as-built": "As-built",
  "common.datasetType.imported": "Imported (office)",
  "common.datasetTypeShort.field": "field",
  "common.datasetTypeShort.design": "design",
  "common.datasetTypeShort.as-built": "as-built",
  "common.datasetTypeShort.imported": "imported",

  // Height kinds: select labels and table (raw) forms.
  "common.heightKindValue.orthometric": "Orthometric",
  "common.heightKindValue.ellipsoidal": "Ellipsoidal",
  "common.heightKindValue.unknown": "Unknown",
  "common.heightKindRaw.orthometric": "orthometric",
  "common.heightKindRaw.ellipsoidal": "ellipsoidal",
  "common.heightKindRaw.unknown": "unknown",

  // Point origins (table form; English matches the raw enum).
  "common.originValue.manual": "manual",
  "common.originValue.imported": "imported",
  "common.originValue.derived": "derived",
  "common.originValue.adjusted": "adjusted",

  // Observation methods.
  "common.method.total-station": "Total station",
  "common.method.gnss": "GNSS",
  "common.method.level": "Level",
  "common.method.manual": "Manual",
  "common.method.other": "Other",

  // Dataset source kinds (English matches the stored kind text).
  "common.sourceKind.manual": "manual",
  "common.sourceKind.csv-import": "csv-import",
  "common.sourceKind.design-file": "design-file",
  "common.sourceKind.field": "field",
  "common.sourceKind.total-station": "total-station",

  // Auth (header form; Supabase email templates are out of scope, D-131)
  "auth.notConfigured": "Auth not configured — local-only mode",
  "auth.notConfiguredTitle":
    "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to enable sign-in (see README — never commit keys).",
  "auth.checkingSession": "Checking session…",
  "auth.signOut": "Sign out",
  "auth.signIn": "Sign in",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.signingIn": "Signing in…",
  "auth.creatingAccount": "Creating account…",
  "auth.createAccount": "Create account",
  "auth.createInstead": "Create an account instead",
  "auth.signInInstead": "Sign in instead",
  // Batch 4: password reset + sign-out local-data lock
  "auth.forgotPassword": "Forgot password?",
  "auth.sendResetLink": "Send reset link",
  "auth.sendingResetLink": "Sending…",
  "auth.resetLinkSent":
    "If an account exists for {email}, a password-reset link is on its way. Check your inbox (and spam).",
  "auth.backToSignIn": "Back to sign in",
  "auth.resetTitle": "Set a new password",
  "auth.newPassword": "New password",
  "auth.confirmPassword": "Confirm new password",
  "auth.passwordMismatch": "The two passwords do not match.",
  "auth.updatePassword": "Update password",
  "auth.updatingPassword": "Updating…",
  "auth.passwordUpdated":
    "Password updated. You are signed in — continue to the app.",
  "auth.resetLinkInvalid":
    "This reset link is invalid or has expired. Request a new one from the sign-in form.",
  "auth.resetChecking": "Checking the reset link…",
  "auth.goHome": "Go to the app",
  "auth.signOutPendingWarning":
    "You have {count} unsynced change(s) on this device. Signing out erases the local copy, and those changes will be permanently lost. Sync first if you need them.",
  "auth.signOutEraseWarning":
    "Signing out erases this device's local copy of your data. Synced data will download again when you sign back in.",
  "auth.signOutAndErase": "Sign out and erase",
  "auth.signingOut": "Signing out…",
  "auth.staySignedIn": "Stay signed in",
  "auth.signOutCheckFailed":
    "Could not check for unsynced changes, so sign-out was stopped. Try again.",
  "auth.signOutWipeFailed":
    "Could not erase the local data, so you are still signed in. Nothing was signed out — try again.",

  // Projects list + create form
  "projects.title": "Projects",
  "projects.loading": "Loading projects…",
  "projects.empty": "No projects yet — create the first one above.",
  "projects.meta": "Status: {status} — created {date}",
  "projects.new": "New project",
  "projects.name": "Project name",
  "projects.nameRequired": "Project name is required.",
  "projects.create": "Create project",

  // Project overview
  "overview.title": "Project Overview",
  "overview.meta":
    "Status: {status} — created {created} — last updated {updated}",
  "overview.archiveProject": "Archive project",
  "overview.unarchiveProject": "Unarchive project",
  "overview.datasets": "Datasets",
  "overview.noDatasetsPrefix": "This project has no datasets yet. ",
  "overview.createFirstDataset": "Create the first dataset",
  "overview.noDatasetsSuffix": ".",
  "overview.counts":
    "{total} dataset(s): {draft} draft, {active} active, {archived} archived.",
  "overview.datasetMeta": "— {type} — {status} — v{version}",
  "overview.openRegistry": "Open the Dataset Registry",
  "overview.editProject": "Edit project",
  "overview.archivedNote":
    "This project is archived — unarchive it before editing (FR-03).",

  // Dataset registry + create/edit forms
  "datasets.title": "Datasets",
  "datasets.rowMeta": "{type} — {status} — v{version}",
  "datasets.createdOn": "— created {date}",
  "datasets.crsLine": "CRS: {crs}",
  "datasets.crsNotDeclared":
    "not declared — points cannot be added yet (FR-09)",
  "datasets.name": "Dataset name",
  "datasets.nameRequired": "Dataset name is required.",
  "datasets.unknownCrs": "Unknown CRS selected.",
  "datasets.noCrsYet": "No CRS yet",
  "datasets.crsFrozen":
    "CRS: {crs} — frozen while this dataset has points.",
  "datasets.projectArchivedNote":
    "Project is archived — dataset changes are frozen until it is unarchived.",
  "datasets.archivedNote":
    "Archived — its data is kept, but it cannot be selected as the active dataset.",
  "datasets.empty":
    "This project has no datasets yet — create the first one with the form above.",
  "datasets.new": "New dataset",
  "datasets.createArchivedNote":
    "This project is archived — unarchive it to create datasets.",
  "datasets.crsHelp":
    "Points can only be added once a CRS is declared (FR-09); a dataset without one can gain it later from the registry.",
  "datasets.create": "Create dataset",

  // Dataset switcher
  "switcher.selectProjectFirst":
    "Select a project first — the Dataset Switcher appears once a project is active.",
  "switcher.label": "Dataset",
  "switcher.select": "Select a dataset",
  "switcher.help":
    "The switcher shows name, type, status and version for every dataset (FR-06). Archived datasets can be opened for QA/QC evaluation and reading; their writes stay frozen.",
  "switcher.option": "{name} — {type} — {status} — v{version}",
  "switcher.optionArchived": "{base} (archived)",

  // Dataset workspace shell
  "workspace.title": "Dataset Workspace",
  "workspace.couldNotOpen": "Could not open this dataset: {error}",
  "workspace.backToRegistry": "Back to the Dataset Registry",
  "workspace.loading": "Loading dataset…",
  "workspace.noneSelected": "No dataset selected.",
  "workspace.meta": "Type: {type} — Status: {status} — Version: v{version}",
  "workspace.sourceLabel": "— Source:",
  "workspace.createdOn": "— created {date}",
  "workspace.scopeNote":
    "Every operation here runs against this dataset only (dataset-scoped by construction, FR-07). No dataset-scoped operation may run from a route without an explicit datasetId (§6.1).",
  "workspace.tabsLabel": "Dataset workspace sections",
  "workspace.tab.overview": "Overview",
  "workspace.tab.map": "Map",
  "workspace.tab.transfer": "Import & Export",
  "workspace.tab.compute": "Compute",
  "workspace.tab.qa": "QA/QC",
  "workspace.tab.terrain": "Terrain & Volumes",
  "workspace.tab.review": "Review & Reports",
  "workspace.tab.assistant": "Assistant",
  "workspace.tabLoading": "Loading section…",

  // Points table + create/edit forms
  "points.title": "Points",
  "points.showArchived": "Show archived",
  "points.loading": "Loading points…",
  "points.empty": "No points yet in this dataset.",
  "points.selected": "Selected",
  "points.select": "Select",
  "points.selectAria": "Select point {code}",
  "points.editAria": "Edit point {code}",
  "points.archiveAria": "Archive point {code}",
  "points.unarchiveAria": "Unarchive point {code}",
  "points.previous": "Previous",
  "points.next": "Next",
  "points.page": "Page {page} — {size} per page",
  "points.new": "New point",
  "points.crsReadOnly":
    "CRS: {id} — {name} (read-only; points record the dataset's CRS)",
  "points.noCrsNote":
    "This dataset has no declared CRS — declare it before adding points (FR-09).",
  "points.elevationOptional": "Elevation (m, optional)",
  "points.accuracyLegend": "Accuracy as recorded (optional, metres)",
  "points.add": "Add point",
  "points.adding": "Adding…",
  "points.createdNotice": "Point {code} created.",
  "points.noActiveDatasetCrs": "No active dataset with a declared CRS.",
  "points.fieldRequired": "{field} is required.",
  "points.fieldMustBeNumber": "{field} must be a number.",
  "points.editTitle": "Edit point {code}",
  "points.editNote":
    "CRS and origin are not editable; status changes through Archive/Unarchive in the table.",
  "points.eastingNorthingRequired": "Easting and Northing are required.",

  // Observations
  "obs.title": "Observations",
  "obs.intro":
    "Raw-measurement evidence: observations are never edited — a correction is a new observation. Archive/Unarchive are the only changes.",
  "obs.showingForPoint": "Showing observations for point {code}.",
  "obs.showingForDataset": "Showing observations for this dataset.",
  "obs.showAll": "Show all dataset observations",
  "obs.showOnlyPoint": "Show only point {code}",
  "obs.frozenNote":
    "This project or dataset is archived — observation changes are frozen until it is unarchived.",
  "obs.empty": "No observations yet in this scope.",
  "obs.archiveAria": "Archive observation for {code}",
  "obs.unarchiveAria": "Unarchive observation for {code}",
  "obs.first100": "Showing the first 100 observations in this scope.",
  "obs.new": "New observation",
  "obs.linkedNote":
    "Linked to point {code} (target code pre-filled below — edit it if the field code differs).",
  "obs.targetCode": "Target code",
  "obs.instrument": "Instrument",
  "obs.method": "Method",
  "obs.measuredAt": "Measured at",
  "obs.valuesLabel": "Values (name=value pairs, comma-separated)",
  "obs.valuesPlaceholder": "hzAngle=123.456, vAngle=89.123, slopeDist=45.67",
  "obs.notesOptional": "Notes (optional)",
  "obs.add": "Add observation",
  "obs.recording": "Recording…",
  "obs.recordedNotice": "Observation for {code} recorded.",
  "obs.noActiveDataset": "No active dataset.",
  "obs.valuesRequiredPair":
    "Values are required (at least one name=value pair).",
  "obs.valuesPairError":
    'Values must be name=value pairs separated by commas — "{pair}" has no "=".',
  "obs.valuesFinite": "Values.{name} must be a finite number.",
  "obs.measuredAtInvalid": "Measured at must be a valid date and time.",
  "obs.valuesRequired": "Values are required.",
  "common.role.admin": "admin",
  "common.role.engineer": "engineer",
  "common.role.field": "field",
  "common.entity.projects": "projects",
  "common.entity.datasets": "datasets",
  "common.entity.memberships": "memberships",
  "common.entity.points": "points",
  "common.entity.observations": "observations",
  "common.entity.imports": "imports",
  "common.entity.traverses": "traverses",
  "common.entity.levelingRuns": "leveling runs",
  "common.entity.qaRuns": "qaRuns",
  "common.entity.qaIssues": "qaIssues",
  "common.entity.exports": "exports",
  "common.entity.reports": "reports",
  "common.entity.reviewRecords": "review records",
  "common.entity.auditLog": "auditLog",
  "common.entity.aiUsage": "AI usage",
  "common.entity.aiProjectSettings": "AI settings",
  "common.validationStatus.reference-validated": "reference-validated",
  "common.validationStatus.ground-truth-validated": "ground-truth-validated",
  "common.validationStatus.unvalidated": "unvalidated",
} as const;

export type EnCore = typeof enCore;
