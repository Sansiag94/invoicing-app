import { beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({ getSupabaseUrl: () => "https://example.supabase.co", getSupabaseAnonKey: () => "public-key" }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser } }) }));
import { AuthenticationError, getAuthenticatedUser } from "@/lib/auth";

beforeEach(() => getUser.mockReset());
const request = () => new Request("https://example.com/api/invoices", { headers: { Authorization: "Bearer token" } });

describe("auth service availability", () => {
  it.each([0, 429, 500, 503])("does not classify service status %s as an invalid session", async (status) => {
    getUser.mockResolvedValue({ data: { user: null }, error: { status } });
    const error = await getAuthenticatedUser(request()).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(AuthenticationError);
  });
  it("still rejects invalid credentials", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    await expect(getAuthenticatedUser(request())).rejects.toBeInstanceOf(AuthenticationError);
  });
  it("still requires email confirmation", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "user-a" } }, error: null });
    await expect(getAuthenticatedUser(request())).rejects.toBeInstanceOf(AuthenticationError);
  });
  it("accepts a verified session", async () => {
    const user = { id: "user-a", email_confirmed_at: "2026-01-01" };
    getUser.mockResolvedValue({ data: { user }, error: null });
    await expect(getAuthenticatedUser(request())).resolves.toEqual(user);
  });
});
