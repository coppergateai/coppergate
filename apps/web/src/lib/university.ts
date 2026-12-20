import { notFound } from "next/navigation";
import { getUniversityBySlug, getWorkspaceForMember, isUniversityPublic } from "@coppergate/db";
import { EPISTEMIC_LABELS, isEpistemicStatus, noveltyLabel, type NoveltyAssessment } from "@coppergate/university";
import { currentUser } from "./auth";
import { db } from "./db";

/**
 * Access for university views. Private by default (workspace members only);
 * a human owner can make the observatory public. Views are always read-only;
 * only `isOwner` unlocks the admin page.
 */
export async function loadUniversityView(slug: string) {
  const found = await getUniversityBySlug(db, slug);
  if (!found) notFound();
  const user = await currentUser();
  const access = user ? await getWorkspaceForMember(db, found.workspaceId, user.id) : null;
  if (!access && !isUniversityPublic(found.university)) notFound();
  return {
    ...found,
    user,
    isMember: Boolean(access),
    isOwner: access?.role === "owner",
    isPublic: isUniversityPublic(found.university),
  };
}

/** Same access rule as loadUniversityView, for route handlers: null means 404. */
export async function universityForDownload(slug: string) {
  const found = await getUniversityBySlug(db, slug);
  if (!found) return null;
  if (isUniversityPublic(found.university)) return found.university;
  const user = await currentUser();
  const access = user ? await getWorkspaceForMember(db, found.workspaceId, user.id) : null;
  return access ? found.university : null;
}

/** A file download response; attachment unless the browser can show it inline. */
export function downloadResponse(file: { name: string; content: string | Uint8Array<ArrayBuffer>; contentType: string; sha256: string }, inline = false) {
  return new Response(file.content, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${file.name.replace(/[^\w.-]/g, "_")}"`,
      "X-Content-SHA256": file.sha256,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=60",
    },
  });
}

export function epistemicLabel(status: string): string {
  return isEpistemicStatus(status) ? EPISTEMIC_LABELS[status] : status;
}

export function noveltyText(n: string): string | null {
  return noveltyLabel(n as NoveltyAssessment);
}

export function formatMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(micros < 10_000 ? 4 : 2)}`;
}

export function formatDate(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export const STATE_LABELS: Record<string, string> = {
  Proposed: "Proposed",
  FeasibilityAssessment: "Feasibility assessment",
  LiteratureReview: "Literature review",
  Approved: "Approved",
  Investigating: "Investigating",
  HypothesisFormulated: "Hypothesis formulated",
  Experimenting: "Experimenting",
  UnderReview: "Under review",
  UnderVerification: "Under verification",
  RevisionRequired: "Revision required",
  Verified: "Verified",
  Published: "Published",
  Rejected: "Rejected",
  Suspended: "Suspended",
};
