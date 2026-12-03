// Placeholder — P-05 (SURVEM-PS-01 §7) will implement the Dataset
// Registry: create, name, classify, view, edit, archive (§2.1).
export default function DatasetRegistryPage({
  params,
}: {
  params: { projectId: string };
}) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-2xl font-bold">Datasets</h1>
      <p className="mt-4 text-neutral-300">
        Placeholder — the Dataset Registry for project{" "}
        <code className="text-neutral-100">{params.projectId}</code> lands in
        P-05.
      </p>
    </main>
  );
}
