import { EPISTEMIC_LABELS, isEpistemicStatus, noveltyLabel, type NoveltyAssessment } from "@coppergate/university";

/** The university the public landing page reports on. */
export const PUBLIC_UNIVERSITY_SLUG = process.env.PUBLIC_UNIVERSITY_SLUG?.trim() || "coppergate";

export type PublicRecord = {
  slug: string;
  name: string;
  state: string;
  counts: {
    agents: number;
    projects: number;
    published: number;
    rejected: number;
    verifications: number;
    verificationsPassed: number;
  };
  publications: {
    slug: string;
    title: string;
    abstract: string;
    epistemic: string;
    novelty: string | null;
    publishedAt: string;
  }[];
};

/**
 * Live figures for the landing page, read from the recorded activity of the
 * public university. Returns null when the university is missing, private, or
 * the database is unreachable: the page then shows no figures at all rather
 * than placeholders.
 */
export async function loadPublicRecord(): Promise<PublicRecord | null> {
  try {
    const [{ db }, dbm] = await Promise.all([import("./db"), import("@coppergate/db")]);
    const found = await dbm.getUniversityBySlug(db, PUBLIC_UNIVERSITY_SLUG);
    if (!found || !dbm.isUniversityPublic(found.university)) return null;
    const [counts, pubs] = await Promise.all([
      dbm.getUniversityCounts(db, found.university.id),
      dbm.listPublications(db, found.university.id, 4),
    ]);
    return {
      slug: found.slug,
      name: found.workspaceName,
      state: found.university.state,
      counts: {
        agents: counts.agents,
        projects: counts.projects,
        published: counts.published,
        rejected: counts.rejected,
        verifications: counts.verifications,
        verificationsPassed: counts.verifications_passed,
      },
      publications: pubs.map((p) => ({
        slug: p.slug,
        title: p.current?.title ?? p.slug,
        abstract: p.current?.abstract ?? "",
        epistemic: isEpistemicStatus(p.epistemicStatus) ? EPISTEMIC_LABELS[p.epistemicStatus] : p.epistemicStatus,
        novelty: noveltyLabel(p.novelty as NoveltyAssessment),
        publishedAt: new Date(p.publishedAt).toISOString(),
      })),
    };
  } catch {
    return null;
  }
}
