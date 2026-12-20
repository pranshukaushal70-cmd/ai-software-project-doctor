import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/server/auth/token";

const state = vi.hoisted(() => ({ user: "u1" as string | null, token: "a".repeat(43), query: null as unknown, deletion: null as unknown, rows: [] as unknown[] }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.token }) }) }));
vi.mock("@/server/auth/session", async () => {
  const { AppError } = await import("@pd/shared");
  return { requireApiUser: async () => { if (!state.user) throw new AppError("UNAUTHENTICATED", "Sign in"); return { id: state.user }; } };
});
vi.mock("@/server/rate-limit", () => ({ rateLimit: vi.fn() }));
vi.mock("@pd/db", () => ({ getPrisma: () => ({ session: {
  findMany: async (args: unknown) => { state.query = args; return state.rows; },
  deleteMany: async (args: unknown) => { state.deletion = args; return { count: 2 }; },
} }) }));
const routes = await import("@/app/api/auth/sessions/route");
const ctx = { params: Promise.resolve({}) };
const secret = "test-only-session-secret-of-at-least-32-characters";
const request = (method: string, origin = "http://localhost:3000") => new NextRequest("http://localhost:3000/api/auth/sessions", { method, headers: { origin } });
beforeEach(() => {
  vi.stubEnv("JWT_SECRET", secret);
  state.user = "u1"; state.token = "a".repeat(43); state.query = null; state.deletion = null;
  state.rows = [{ id: "s1", tokenHash: hashSessionToken(state.token, secret), createdAt: new Date(), expiresAt: new Date(), userAgent: "Browser" }, { id: "s2", tokenHash: "another-hash", userAgent: null }];
});
afterEach(() => vi.unstubAllEnvs());
describe("session management", () => {
  it("lists only active owner sessions without returning tokens or their hashes", async () => {
    const response = await routes.GET(request("GET"), ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).not.toMatch(/tokenHash|another-hash/);
    expect(text).not.toContain(state.token);
    expect(JSON.parse(text).data.sessions).toEqual([expect.objectContaining({ id: "s1", current: true }), expect.objectContaining({ id: "s2", current: false })]);
    expect(state.query).toMatchObject({ where: { userId: "u1", expiresAt: { gt: expect.any(Date) } }, take: 100 });
  });
  it("revokes only the owner's other sessions, preserving the current token", async () => {
    const response = await routes.DELETE(request("DELETE"), ctx);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ revoked: 2 });
    expect(state.deletion).toEqual({ where: { userId: "u1", tokenHash: { not: hashSessionToken(state.token, secret) } } });
  });
  it("rejects anonymous and cross-site requests before touching the database", async () => {
    state.user = null;
    expect((await routes.GET(request("GET"), ctx)).status).toBe(401);
    expect((await routes.DELETE(request("DELETE"), ctx)).status).toBe(401);
    state.user = "u1";
    expect((await routes.DELETE(request("DELETE", "https://evil.invalid"), ctx)).status).toBe(403);
    expect(state.query).toBeNull(); expect(state.deletion).toBeNull();
  });
  it("fails closed when the session cookie cannot be hashed safely", async () => {
    state.token = "malformed";
    expect((await routes.DELETE(request("DELETE"), ctx)).status).toBe(401);
    expect(state.deletion).toBeNull();
  });
});
