import Link from "next/link";
import { listPublications } from "@coppergate/db";
import { INTERNAL_PUBLICATION_NOTICE, JOURNAL_NAME } from "@coppergate/university";
import { db } from "@/lib/db";
import { epistemicLabel, formatDate, loadUniversityView, noveltyText } from "@/lib/university";
import s from "../university.module.css";

export default async function JournalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { university } = await loadUniversityView(slug);
  const pubs = await listPublications(db, university.id, 200);
  return (
    <>
      <h1 className={s.h1}>{JOURNAL_NAME}</h1>
      <p className={s.notice}>{INTERNAL_PUBLICATION_NOTICE}</p>
      <ul className={s.list}>
        {pubs.length === 0 ? <li className={s.muted}>No publications yet.</li> : null}
        {pubs.map((p) => (
          <li key={p.id}>
            <div className={s.row}>
              <Link href={`/university/${slug}/journal/${p.slug}`} style={{ fontFamily: "var(--u-serif)", fontSize: "1.1rem" }}>
                {p.current?.title ?? p.slug}
              </Link>
              <span>
                <span className={`${s.badge} ${s.ok}`}>{epistemicLabel(p.epistemicStatus)}</span>{" "}
                {noveltyText(p.novelty) ? <span className={s.badge}>{noveltyText(p.novelty)}</span> : null}
              </span>
            </div>
            <p className={s.muted}>{p.current?.abstract.slice(0, 280)}</p>
            <p className={s.muted}>
              v{p.currentVersion} · {formatDate(p.publishedAt)}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
