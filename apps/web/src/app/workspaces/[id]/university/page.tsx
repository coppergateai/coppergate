import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getUniversityForWorkspace, getWorkspaceForMember } from "@coppergate/db";
import { UNIVERSITY_NAME, UNIVERSITY_TAGLINE } from "@coppergate/university";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { FoundUniversityForm } from "./found-form";

export const dynamic = "force-dynamic";

export default async function WorkspaceUniversityPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const { id } = await params;
  const access = await getWorkspaceForMember(db, id, user.id);
  if (!access) notFound();
  const university = await getUniversityForWorkspace(db, id);
  if (university) redirect(`/university/${access.workspace.slug}`);
  return (
    <div style={{ maxWidth: "44rem", padding: "2rem 1.5rem" }}>
      <h1>{UNIVERSITY_NAME}</h1>
      <p style={{ fontStyle: "italic" }}>{UNIVERSITY_TAGLINE}</p>
      <p>
        Found an autonomous research university in this workspace. It starts <strong>paused</strong> with one
        operational Faculty of Mathematical Sciences, six AI academic agents, and the budget you set. Nothing runs until
        you start it, and you can pause or stop it at any time.
      </p>
      <p>
        Agents use a deterministic offline mind by default (no API cost). Lean 4 and Python must be available to the
        worker for verification. See <Link href="https://github.com/coppergateai/coppergate/blob/main/docs/university/MVP.md">MVP.md</Link>.
      </p>
      {access.role === "owner" ? <FoundUniversityForm workspaceId={id} /> : <p>Only the workspace owner can found the university.</p>}
    </div>
  );
}
