import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWorkspaceSetup, ensureWorkspaceSetup } from "@/utils/workspaceSetup";

const session = { access_token: "token", user: { id: "user-a", email: "a@example.com" } };
const fetchMock = vi.fn();

beforeEach(() => {
  clearWorkspaceSetup();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("workspace setup", () => {
  it("shares simultaneous requests and reuses readiness across token refreshes", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const first = ensureWorkspaceSetup(session);
    const second = ensureWorkspaceSetup(session);
    expect(first).toBe(second);
    expect((await first).ok).toBe(true);
    await ensureWorkspaceSetup({ ...session, access_token: "refreshed" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honors Retry-After and then allows a successful retry", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(new Response('{"error":"Too many requests"}', {
      status: 429, headers: { "Retry-After": "120" },
    })).mockResolvedValueOnce(new Response("{}"));
    const result = await ensureWorkspaceSetup(session);
    expect(result.status).toBe(429);
    expect(result.retryAt).toBe(Date.now() + 120000);
    await ensureWorkspaceSetup(session);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120001);
    expect((await ensureWorkspaceSetup(session)).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([500, 503, 408])("keeps status %s retryable", async (status) => {
    fetchMock.mockResolvedValue(new Response("unavailable", { status }));
    const result = await ensureWorkspaceSetup(session);
    expect(result.status).toBe(status);
    expect(result.retryAt).toBeGreaterThan(Date.now());
  });

  it("converts a network failure into a retryable result", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    const result = await ensureWorkspaceSetup(session);
    expect(result.status).toBe(0);
    expect(result.retryAt).toBeGreaterThan(Date.now());
  });

  it.each([401, 423, 422])("does not retry access rejection %s automatically", async (status) => {
    fetchMock.mockResolvedValue(new Response("{}", { status }));
    const result = await ensureWorkspaceSetup(session);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(status);
    expect(result.retryAt).toBeUndefined();
  });

  it("does not share readiness across accounts or after logout", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response("{}")));
    await ensureWorkspaceSetup(session);
    await ensureWorkspaceSetup({ ...session, user: { id: "user-b" } });
    clearWorkspaceSetup();
    await ensureWorkspaceSetup(session);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("ignores completion of an old request after logout", async () => {
    let resolve!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done; }));
    const pending = ensureWorkspaceSetup(session);
    clearWorkspaceSetup();
    resolve(new Response("{}"));
    await pending;
    fetchMock.mockResolvedValueOnce(new Response("{}"));
    await ensureWorkspaceSetup(session);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
