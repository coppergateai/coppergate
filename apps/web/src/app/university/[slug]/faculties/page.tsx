import Link from "next/link";
import { listAcademicAgents, listResearchProjects, listUniversityStructure } from "@coppergate/db";
import { db } from "@/lib/db";
import { loadUniversityView, STATE_LABELS } from "@/lib/university";
import s from "../university.module.css";

export default async function FacultiesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { university } = await loadUniversityView(slug);
  const base = `/university/${slug}`;
  const [structure, agents, projects] = await Promise.all([
    listUniversityStructure(db, university.id),
    listAcademicAgents(db, university.id),
    listResearchProjects(db, { universityId: university.id, limit: 200 }),
  ]);
  return (
    <>
      <h1 className={s.h1}>Faculties</h1>
      <p className={s.lede}>
        One school is operational. The others follow the institution&apos;s charter, modelled on a real research university, and will open only when the
        research method has proven reliable.
      </p>
      {structure.map((f) => (
        <section key={f.id}>
          <h2 className={s.h2}>
            {f.name}{" "}
            <span className={`${s.badge} ${f.operational ? s.ok : ""}`}>{f.operational ? "Operational" : "Not yet open"}</span>
          </h2>
          {f.departments.map((d) => {
            const members = agents.filter((a) => a.departmentId === d.id);
            const deptProjects = projects.filter((p) => p.departmentId === d.id);
            return (
              <div key={d.id} className={s.card}>
                <h3>{d.name}</h3>
                {d.groups.map((g) => (
                  <p key={g.id} className={s.muted}>
                    {g.name} — {g.focus}
                  </p>
                ))}
                <p>
                  <strong>Members:</strong>{" "}
                  {members.map((m, i) => (
                    <span key={m.id}>
                      {i ? ", " : ""}
                      <Link href={`${base}/directory/${m.id}`}>{m.name}</Link> ({m.role})
                    </span>
                  ))}
                </p>
                <p>
                  <strong>Projects:</strong> {deptProjects.length}
                </p>
                <ul className={s.list}>
                  {deptProjects.slice(0, 8).map((p) => (
                    <li key={p.id} className={s.row}>
                      <Link href={`${base}/observatory/${p.id}`}>{p.title}</Link>
                      <span className={s.badge}>{STATE_LABELS[p.state] ?? p.state}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}
