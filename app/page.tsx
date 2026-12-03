import Link from "next/link";

// Home placeholder. The MVP entry point is /projects (SURVEM-PS-01 §3.2).
export default function HomePage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-bold">SURVEM</h1>
      <p className="mt-4 text-neutral-300">
        Surveying Engineering Platform — under development.
      </p>
      <p className="mt-6">
        <Link href="/projects" className="text-sky-400 underline">
          Go to Projects
        </Link>
      </p>
    </main>
  );
}
