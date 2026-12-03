// Placeholder — P-05 (SURVEM-PS-01 §7) will implement the Dataset
// Workspace: an empty shell ready to host Points / Import / Map, plus the
// always-visible Dataset Switcher (FR-06). No dataset-scoped operation may
// run from a route without an explicit datasetId (§6.1).
export default function DatasetWorkspacePage({
  params,
}: {
  params: { projectId: string; datasetId: string };
}) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-2xl font-bold">Dataset Workspace</h1>
      <p className="mt-4 text-neutral-300">
        Placeholder — workspace for dataset{" "}
        <code className="text-neutral-100">{params.datasetId}</code> in project{" "}
        <code className="text-neutral-100">{params.projectId}</code> lands in
        P-05.
      </p>
    </main>
  );
}
