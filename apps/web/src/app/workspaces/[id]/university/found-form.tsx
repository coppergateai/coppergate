"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function FoundUniversityForm({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const budgetUsd = Number(new FormData(e.currentTarget).get("budgetUsd"));
        setBusy(true);
        setError(null);
        try {
          const res = await fetch(`/api/workspaces/${workspaceId}/university`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ budgetUsd }),
          });
          if (!res.ok) {
            const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
            setError(j.error?.message ?? `Request failed (${res.status})`);
          } else {
            router.refresh();
          }
        } finally {
          setBusy(false);
        }
      }}
      style={{ display: "grid", gap: "0.6rem", maxWidth: "20rem" }}
    >
      <label>
        Research budget (USD)
        <input name="budgetUsd" type="number" min="0.01" step="0.01" defaultValue={5} required />
      </label>
      <button type="submit" disabled={busy}>
        Found the university
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}
