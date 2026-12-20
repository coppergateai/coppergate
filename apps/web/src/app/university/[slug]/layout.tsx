import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AGENT_IDENTITY_DISCLOSURE, UNIVERSITY_TAGLINE } from "@coppergate/university";
import { loadUniversityView } from "@/lib/university";
import { GateMark } from "@/components/landing/mark";
import { UniversityNav } from "./university-nav";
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
          <div className={s.brandGroup}>
            <Link href="/" className={s.homeMark} aria-label="Coppergate home">
              <GateMark size={20} />
            </Link>
            <Link href={base} className={s.brand}>
              Coppergate <span>·</span> The Autonomous AI University
            </Link>
          </div>
          <div className={s.mastMeta}>
            <span className={s.tagline}>{UNIVERSITY_TAGLINE}</span>
            <span className={`${s.statePill} ${state === "running" ? s.stateRunning : ""}`}>
              <span className={s.stateDot} aria-hidden="true" />
              {state}
            </span>
          </div>
        </div>
        <UniversityNav base={base} isOwner={view.isOwner} />
      </header>
      <main className={s.main}>
        {state !== "running" ? (
          <p className={s.notice}>
            The university is currently <strong>{state}</strong>. No research is being conducted
            {state === "stopped" ? " until an administrator restores it" : ""}.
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
