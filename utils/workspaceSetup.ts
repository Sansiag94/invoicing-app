type SetupSession = { access_token: string; user: { id: string; email?: string } };
export type WorkspaceSetupResult = { ok: boolean; status: number; error?: string; retryAt?: number };

let active: { key: string; pending?: Promise<WorkspaceSetupResult>; result?: WorkspaceSetupResult } | null = null;

export function clearWorkspaceSetup() {
  active = null;
}

// Cache only within this browser session and never share readiness across accounts.
export function ensureWorkspaceSetup(session: SetupSession): Promise<WorkspaceSetupResult> {
  const key = `${session.user.id}:${session.user.email ?? ""}`;
  if (active?.key !== key) active = { key };
  const entry = active;
  if (entry.pending) return entry.pending;
  if (entry.result?.ok || (entry.result?.retryAt ?? 0) > Date.now()) {
    return Promise.resolve(entry.result!);
  }
  entry.pending = (async (): Promise<WorkspaceSetupResult> => {
    try {
      const response = await fetch("/api/create-user", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      const retryable = response.status === 429 || response.status >= 500 || response.status === 408;
      const retryHeader = response.headers.get("Retry-After");
      const seconds = retryHeader === null ? NaN : Number(retryHeader);
      const retryAt = Number.isFinite(seconds)
        ? Date.now() + Math.max(1, seconds) * 1000
        : Date.parse(retryHeader ?? "") || Date.now() + 5000;
      entry.result = {
        ok: response.ok,
        status: response.status,
        error: body.error,
        ...(retryable ? { retryAt: Math.max(Date.now() + 1000, retryAt) } : {}),
      };
    } catch {
      entry.result = { ok: false, status: 0, retryAt: Date.now() + 5000 };
    } finally {
      entry.pending = undefined;
    }
    return entry.result!;
  })();
  return entry.pending;
}
