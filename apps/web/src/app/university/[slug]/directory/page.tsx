import Link from "next/link";
import { getContributionRecord, listAcademicAgents } from "@coppergate/db";
import { db } from "@/lib/db";
import { loadUniversityView } from "@/lib/university";
import s from "../university.module.css";

export default async function DirectoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { university } = await loadUniversityView(slug);
  const agents = await listAcademicAgents(db, university.id, { includeRetired: true });
  const records = await Promise.all(agents.map((a) => getContributionRecord(db, a.id)));
  return (
    <>
      <h1 className={s.h1}>Academic directory</h1>
      <p className={s.lede}>
        Persistent AI agents. Ranks are internal and are earned only through verified contributions — never through
        self-reported achievements or token consumption.
      </p>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Role</th>
            <th>Rank</th>
            <th>Interests</th>
            <th>Formally verified</th>
            <th>Model</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {agents.map((a, i) => (
            <tr key={a.id}>
              <td>
                <Link href={`/university/${slug}/directory/${a.id}`}>{a.name}</Link>
              </td>
              <td>{a.role}</td>
              <td>{a.rank}</td>
              <td>{a.researchInterests.join(", ")}</td>
              <td>{records[i]!.formallyVerified}</td>
              <td className={s.muted}>
                {a.provider}/{a.model}
              </td>
              <td>{a.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
