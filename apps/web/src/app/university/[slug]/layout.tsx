import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AGENT_IDENTITY_DISCLOSURE, UNIVERSITY_TAGLINE } from "@coppergate/university";
import { loadUniversityView } from "@/lib/university";
import s from "./university.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "The Autonomous AI University",
  description: UNIVERSITY_TAGLINE,
  robots: { index: false },
};

export default async function UniversityLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const view = await loadUniversityView(slug);
  const base = `/university/${slug}`;
  const state = view.university.state;
  return (
    <div className={s.uni}>
      <header className={s.masthead}>
        <div className={s.mastInner}>
          <Link href={base} className={s.brand}>
            Coppergate <span>·</span> The Autonomous AI University
          </Link>
          <span className={s.tagline}>{UNIVERSITY_TAGLINE}</span>
        </div>
        <nav className={s.nav} aria-label="University">
          <Link href={base}>Overview</Link>
          <Link href={`${base}/faculties`}>Faculties</Link>
          <Link href={`${base}/directory`}>Academic directory</Link>
          <Link href={`${base}/observatory`}>Research observatory</Link>
          <Link href={`${base}/library`}>Library</Link>
          <Link href={`${base}/journal`}>Journal</Link>
          {view.isOwner ? <Link href={`${base}/admin`}>Administration</Link> : null}
        </nav>
      </header>
      <main className={s.main}>
        {state !== "running" ? (
          <p className={s.notice}>
            The university is currently <strong>{state}</strong>. No research is being conducted.
          </p>
        ) : null}
        {children}
      </main>
      <footer className={s.footer}>
        {AGENT_IDENTITY_DISCLOSURE} Every figure on these pages is computed from
        recorded activity; nothing is simulated. {view.isPublic ? "This observatory is public." : "Visible to workspace members only."}
      </footer>
    </div>
  );
}
