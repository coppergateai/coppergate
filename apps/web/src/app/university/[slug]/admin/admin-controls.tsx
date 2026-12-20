"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import s from "../university.module.css";

type Props = {
  workspaceId: string;
  state: string;
  isPublic: boolean;
  budgetUsd: number;
  limits: Record<string, number>;
  agents: { id: string; name: string; role: string; provider: string; model: string; status: string }[];
  suspended: { id: string; title: string; reason: string }[];
};

export function AdminControls(props: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/workspaces/${props.workspaceId}/university`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) setMessage(json.error?.message ?? `Request failed (${res.status})`);
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {message ? <p className={s.notice}>{message}</p> : null}

      <h2 className={s.h2}>Execution controls</h2>
      <p className={s.muted}>
        Current state: <strong>{props.state}</strong>. Stop is the emergency shutdown: all in-flight research is cut off
        immediately, and the university can only return to paused.
      </p>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button className={`${s.button} ${s.buttonPrimary}`} disabled={busy || props.state === "running" || props.state === "stopped"} onClick={() => act({ action: "state", to: "running" })}>
          Start research
        </button>
        <button className={s.button} disabled={busy || props.state === "paused"} onClick={() => act({ action: "state", to: "paused" })}>
          Pause
        </button>
        <button className={`${s.button} ${s.buttonDanger}`} disabled={busy || props.state === "stopped"} onClick={() => act({ action: "state", to: "stopped", reason: "Emergency stop from administration" })}>
          Emergency stop
        </button>
      </div>

      <h2 className={s.h2}>Budget and limits</h2>
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void act({ action: "budget", budgetUsd: Number(f.get("budgetUsd")) });
        }}
      >
        <label>
          University-wide budget (USD)
          <input name="budgetUsd" type="number" min="0.01" step="0.01" defaultValue={props.budgetUsd} />
        </label>
        <button className={s.button} disabled={busy}>
          Set budget
        </button>
      </form>
      <form
        className={s.form}
        style={{ marginTop: "1rem" }}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const limits: Record<string, number> = {};
          for (const k of Object.keys(props.limits)) limits[k] = Number(f.get(k));
          void act({ action: "policies", limits });
        }}
      >
        {Object.entries(props.limits).map(([k, v]) => (
          <label key={k}>
            {k}
            <input name={k} type="number" min="1" max="100" defaultValue={v} />
          </label>
        ))}
        <button className={s.button} disabled={busy}>
          Save limits
        </button>
      </form>

      <h2 className={s.h2}>Visibility</h2>
      <p className={s.muted}>
        Making the observatory public is an external communication. Public pages are read-only and show only recorded
        activity.
      </p>
      <button className={s.button} disabled={busy} onClick={() => act({ action: "policies", publicObservatory: !props.isPublic })}>
        {props.isPublic ? "Make private" : "Make public"}
      </button>

      <h2 className={s.h2}>Academic agents</h2>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Agent</th>
            <th>Model</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {props.agents.map((a) => (
            <tr key={a.id}>
              <td>
                {a.name} <span className={s.muted}>({a.role})</span>
              </td>
              <td>
                <form
                  style={{ display: "flex", gap: "0.35rem" }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void act({ action: "agent", agentId: a.id, provider: f.get("provider"), model: f.get("model") });
                  }}
                >
                  <select name="provider" defaultValue={a.provider} className={s.button}>
                    <option value="deterministic">deterministic</option>
                    <option value="openai-compatible">openai-compatible</option>
                  </select>
                  <input name="model" defaultValue={a.model} className={s.button} style={{ width: "9rem" }} />
                  <button className={s.button} disabled={busy}>
                    Save
                  </button>
                </form>
              </td>
              <td>{a.status}</td>
              <td>
                {a.status === "active" ? (
                  <button className={s.button} disabled={busy} onClick={() => act({ action: "agent", agentId: a.id, status: "suspended", reason: "Suspended by administrator" })}>
                    Suspend
                  </button>
                ) : (
                  <button className={s.button} disabled={busy} onClick={() => act({ action: "agent", agentId: a.id, status: "active" })}>
                    Reactivate
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className={s.h2}>Suspended research</h2>
      {props.suspended.length === 0 ? <p className={s.muted}>None.</p> : null}
      <ul className={s.list}>
        {props.suspended.map((p) => (
          <li key={p.id}>
            <div className={s.row}>
              <span>{p.title}</span>
              <span style={{ display: "flex", gap: "0.35rem" }}>
                <button className={s.button} disabled={busy} onClick={() => act({ action: "resume", projectId: p.id })}>
                  Resume
                </button>
                <button className={s.button} disabled={busy} onClick={() => act({ action: "resume", projectId: p.id, additionalGrantUsd: 0.5 })}>
                  Resume with +$0.50 grant
                </button>
              </span>
            </div>
            <div className={s.muted}>{p.reason}</div>
          </li>
        ))}
      </ul>
    </>
  );
}
