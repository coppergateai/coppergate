import {
  admitUndergraduateCohort,
  approveCourse,
  openDepartment,
  foundUniversity,
  getCourse,
  setMonthlyLlmCap,
  getResearchProject,
  getUniversityForWorkspace,
  resumeSuspendedProject,
  setAgentStatus,
  setUniversityBudget,
  setUniversityState,
  getAcademicAgent,
  updateAgentModelConfig,
  updateUniversityPolicies,
  UniversityError,
} from "@coppergate/db";
import { ApiError } from "@coppergate/errors";
import {
  AGENT_PROVIDERS,
  EducationError,
  GrantError,
  isAgentProvider,
  MAX_MONTHLY_LLM_CAP_MICROS,
  ResearchTransitionError,
  UNIVERSITY_STATES,
  type UniversityState,
} from "@coppergate/university";
import { requireUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { db } from "@/lib/db";
import { correlationIdFrom, jsonError, jsonOk } from "@/lib/http";
import { requireWorkspaceMember, requireWorkspaceOwner } from "@/lib/workspace";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const MAX_BUDGET_MICROS = 10_000 * 1_000_000; // $10k hard ceiling per change

function mapError(err: unknown): never {
  if (err instanceof UniversityError || err instanceof GrantError) throw new ApiError("conflict", err.message);
  if (err instanceof ResearchTransitionError || err instanceof EducationError) throw new ApiError("conflict", err.message);
  throw err;
}

function usdToMicros(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new ApiError("bad_request", "amount must be a positive number of USD");
  const micros = Math.round(v * 1_000_000);
  if (micros > MAX_BUDGET_MICROS) throw new ApiError("bad_request", "amount exceeds the per-change ceiling");
  return micros;
}

/** University summary (member). */
export async function GET(request: Request, context: RouteContext) {
  const correlationId = correlationIdFrom(request);
  try {
    const user = await requireUser(request);
    const { id } = await context.params;
    await requireWorkspaceMember(db, id, user.id);
    const university = await getUniversityForWorkspace(db, id);
    return jsonOk({ university }, { correlationId });
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

/** Found the university (owner). Starts paused. */
export async function POST(request: Request, context: RouteContext) {
  const correlationId = correlationIdFrom(request);
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await context.params;
    await requireWorkspaceOwner(db, id, user.id);
    const body = (await request.json().catch(() => null)) as { budgetUsd?: unknown } | null;
    const budgetMicros = usdToMicros(body?.budgetUsd);
    const { university, created } = await foundUniversity(db, {
      workspaceId: id,
      founderUserId: user.id,
      budgetMicros,
    }).catch(mapError);
    return jsonOk({ university, created }, { status: created ? 201 : 200, correlationId });
  } catch (err) {
    return jsonError(err, correlationId);
  }
}

/** Human administrator controls (owner). Every action is recorded as an institutional decision. */
export async function PATCH(request: Request, context: RouteContext) {
  const correlationId = correlationIdFrom(request);
  try {
    requireCsrf(request);
    const user = await requireUser(request);
    const { id } = await context.params;
    await requireWorkspaceOwner(db, id, user.id);
    const university = await getUniversityForWorkspace(db, id);
    if (!university) throw new ApiError("not_found", "University not founded");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.action !== "string") throw new ApiError("bad_request", "action is required");

    switch (body.action) {
      case "state": {
        const to = body.to;
        if (typeof to !== "string" || !(UNIVERSITY_STATES as readonly string[]).includes(to)) {
          throw new ApiError("bad_request", "to must be paused, running or stopped");
        }
        const u = await setUniversityState(db, {
          universityId: university.id,
          to: to as UniversityState,
          humanUserId: user.id,
          reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : undefined,
        }).catch(mapError);
        return jsonOk({ university: u }, { correlationId });
      }
      case "policies": {
        const limits: Record<string, number> = {};
        if (body.limits && typeof body.limits === "object") {
          for (const [k, v] of Object.entries(body.limits as Record<string, unknown>)) {
            if (typeof v !== "number") throw new ApiError("bad_request", `limit ${k} must be a number`);
            limits[k] = v;
          }
        }
        const u = await updateUniversityPolicies(db, {
          universityId: university.id,
          humanUserId: user.id,
          publicObservatory: typeof body.publicObservatory === "boolean" ? body.publicObservatory : undefined,
          minIndependentAccepts: typeof body.minIndependentAccepts === "number" ? body.minIndependentAccepts : undefined,
          limits,
        }).catch(mapError);
        return jsonOk({ university: u }, { correlationId });
      }
      case "budget": {
        await setUniversityBudget(db, {
          universityId: university.id,
          humanUserId: user.id,
          capMicros: usdToMicros(body.budgetUsd),
        }).catch(mapError);
        return jsonOk({ ok: true }, { correlationId });
      }
      case "agent": {
        if (typeof body.agentId !== "string") throw new ApiError("bad_request", "agentId is required");
        const agent = await getAcademicAgent(db, body.agentId);
        if (!agent || agent.universityId !== university.id) throw new ApiError("not_found", "Agent not found");
        if (typeof body.provider === "string" && typeof body.model === "string") {
          const provider = body.provider.trim();
          if (!isAgentProvider(provider)) {
            throw new ApiError("bad_request", `provider must be one of ${AGENT_PROVIDERS.join(", ")}`);
          }
          await updateAgentModelConfig(db, {
            agentId: agent.id,
            provider,
            model: body.model.trim().slice(0, 120),
            humanUserId: user.id,
          }).catch(mapError);
        }
        if (typeof body.status === "string") {
          if (!["active", "suspended", "retired"].includes(body.status)) throw new ApiError("bad_request", "invalid status");
          await setAgentStatus(db, {
            agentId: agent.id,
            status: body.status as "active" | "suspended" | "retired",
            humanUserId: user.id,
            reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : "",
          }).catch(mapError);
        }
        return jsonOk({ ok: true }, { correlationId });
      }
      case "resume": {
        if (typeof body.projectId !== "string") throw new ApiError("bad_request", "projectId is required");
        const p = await getResearchProject(db, body.projectId);
        if (!p || p.universityId !== university.id) throw new ApiError("not_found", "Project not found");
        const project = await resumeSuspendedProject(db, {
          projectId: p.id,
          humanUserId: user.id,
          additionalGrantMicros: body.additionalGrantUsd === undefined ? undefined : usdToMicros(body.additionalGrantUsd),
        }).catch(mapError);
        return jsonOk({ project }, { correlationId });
      }
      case "approveCourse": {
        if (typeof body.courseId !== "string") throw new ApiError("bad_request", "courseId is required");
        const c = await getCourse(db, { universityId: university.id, courseId: body.courseId });
        if (!c) throw new ApiError("not_found", "Course not found");
        const course = await approveCourse(db, { universityId: university.id, courseId: c.id, humanUserId: user.id }).catch(mapError);
        return jsonOk({ course }, { correlationId });
      }
      case "openDepartment": {
        if (typeof body.departmentKey !== "string") throw new ApiError("bad_request", "departmentKey is required");
        const report = await openDepartment(db, {
          universityId: university.id,
          departmentKey: body.departmentKey,
          humanActorId: user.id,
          reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : undefined,
        }).catch(mapError);
        return jsonOk({ report }, { correlationId });
      }
      case "admitCohort": {
        const size = typeof body.size === "number" ? body.size : 3;
        const admitted = await admitUndergraduateCohort(db, { universityId: university.id, humanUserId: user.id, size }).catch(mapError);
        return jsonOk({ admitted }, { correlationId });
      }
      case "llmCap": {
        const usd = body.monthlyCapUsd;
        if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) throw new ApiError("bad_request", "monthlyCapUsd must be 0 or more");
        const capMicros = Math.round(usd * 1_000_000);
        if (capMicros > MAX_MONTHLY_LLM_CAP_MICROS) throw new ApiError("bad_request", "monthly cap exceeds the ceiling");
        await setMonthlyLlmCap(db, { universityId: university.id, humanUserId: user.id, capMicros }).catch(mapError);
        return jsonOk({ ok: true }, { correlationId });
      }
      default:
        throw new ApiError("bad_request", "unknown action");
    }
  } catch (err) {
    return jsonError(err, correlationId);
  }
}
