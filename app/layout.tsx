import type { Metadata } from "next";
import Link from "next/link";
import AuthForm from "../components/AuthForm";
import AuthProvider from "../components/AuthProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: "SURVEM",
  description:
    "Surveying Engineering Platform — project and multi-dataset foundation (SURVEM-PS-01).",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-neutral-950 text-neutral-100 antialiased">
        <AuthProvider>
          <header className="border-b border-neutral-800">
            <nav className="mx-auto flex max-w-3xl flex-wrap items-center gap-6 px-6 py-3">
              <Link href="/" className="font-bold">
                SURVEM
              </Link>
              <Link href="/projects" className="text-sm text-sky-400">
                Projects
              </Link>
              <span className="ml-auto">
                <AuthForm />
              </span>
            </nav>
          </header>
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}
