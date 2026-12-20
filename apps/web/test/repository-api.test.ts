import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: "u1" as string | null, owned: true, active: false, status: "FAILED", source: "GITHUB", queueFails: false,
  creates: [] as unknown[], updates: [] as unknown[], enqueued: [] as string[], deleted: 0, predicates: [] as unknown[] }));
vi.mock("@/server/auth/session", async () => {
  const { AppError } = await import("@pd/shared");
  return { requireApiUser: async () => { if (!state.user) throw new AppError("UNAUTHENTICATED", "Sign in"); return { id: state.user }; } };
});
vi.mock("@/server/rate-limit", () => ({ rateLimit: async () => undefined }));
vi.mock("@/server/queue", () => ({ enqueueAnalysis: async (id: string) => { if (state.queueFails) throw new Error("offline"); state.enqueued.push(id); } }));
vi.mock("@pd/db", () => {
  const db = {
    repository: {
      findFirst: async ({ where }: { where: { userId: string } }) => state.owned && where.userId === "u1" ? { id: "r1", name: "repo", source: state.source, uploadKey: null } : null,
      deleteMany: async ({ where }: { where: unknown }) => { state.predicates.push(where); if (state.active) return { count: 0 }; state.deleted++; return { count: 1 }; },
    },
    analysis: {
      findFirst: async ({ where }: { where: { repository: { userId: string } } }) => state.owned && where.repository.userId === "u1" ? { status: state.status, mode: "LOCAL_ONLY", repositoryId: "r1", repository: { source: state.source, uploadKey: null } } : null,
      count: async () => 2,
      findMany: async (args: unknown) => { state.predicates.push(args); return [{ id: "a1", status: "FAILED" }]; },
      create: async (args: unknown) => { state.creates.push(args); return { id: "new1" }; },
      update: async (args: unknown) => { state.updates.push(args); return {}; },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return { getPrisma: () => db };
});
const history = await import("@/app/api/repositories/[id]/analyses/route");
const deletion = await import("@/app/api/repositories/[id]/route");
const retry = await import("@/app/api/analysis/[id]/retry/route");
const origin = "http://localhost:3000";
const ctx = { params: Promise.resolve({ id: "r1" }) };
function req(method: string, suffix = "", from = origin) { return new NextRequest(`${origin}/api/repositories/r1${suffix}`, { method, headers: { origin: from } }); }

beforeEach(() => { Object.assign(state, { user: "u1", owned: true, active: false, status: "FAILED", source: "GITHUB", queueFails: false, creates: [], updates: [], enqueued: [], deleted: 0, predicates: [] }); });

describe("repository lifecycle API", () => {
  it("returns owner-scoped, paginated history", async () => {
    const res = await history.GET(req("GET", "/analyses?page=2&pageSize=1"), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).data).toMatchObject({ total: 2, page: 2, pageSize: 1, items: [{ id: "a1" }] });
    expect(state.predicates[0]).toMatchObject({ where: { repositoryId: "r1", repository: { userId: "u1" } }, skip: 1, take: 1 });
  });
  it("requires authentication and hides other owners' resources on every endpoint", async () => {
    for (const owned of [true, false]) {
      state.owned = owned;
      state.user = owned ? null : "u2";
      const expected = owned ? 401 : 404;
      expect((await history.GET(req("GET"), ctx)).status).toBe(expected);
      expect((await retry.POST(req("POST"), ctx)).status).toBe(expected);
      expect((await deletion.DELETE(req("DELETE"), ctx)).status).toBe(expected);
    }
    expect(state.creates).toEqual([]);
    expect(state.deleted).toBe(0);
  });
  it("validates pagination and prevents cross-site writes", async () => {
    expect((await history.GET(req("GET", "?pageSize=1000"), ctx)).status).toBe(400);
    expect((await retry.POST(req("POST", "", "https://evil.invalid"), ctx)).status).toBe(403);
    expect((await deletion.DELETE(req("DELETE", "", "https://evil.invalid"), ctx)).status).toBe(403);
  });
  it("retries into a new analysis and preserves the failed record", async () => {
    const res = await retry.POST(req("POST"), ctx);
    expect(res.status).toBe(202);
    expect((await res.json()).data).toEqual({ analysisId: "new1", status: "queued" });
    expect(state.enqueued).toEqual(["new1"]);
    expect(state.updates).toEqual([]);
    state.status = "COMPLETED";
    expect((await retry.POST(req("POST"), ctx)).status).toBe(409);
    expect(state.creates).toHaveLength(1);
  });
  it("reports missing ZIP archives and queue failures honestly", async () => {
    state.source = "ZIP";
    expect((await retry.POST(req("POST"), ctx)).status).toBe(409);
    expect(state.creates).toEqual([]);
    state.source = "GITHUB";
    state.queueFails = true;
    expect((await retry.POST(req("POST"), ctx)).status).toBe(500);
    expect(state.updates).toEqual([expect.objectContaining({ where: { id: "new1" }, data: expect.objectContaining({ status: "FAILED", finishedAt: expect.any(Date) }) })]);
  });
  it("refuses deletion during active work and deletes an idle owned repository", async () => {
    state.active = true;
    expect((await deletion.DELETE(req("DELETE"), ctx)).status).toBe(409);
    expect(state.deleted).toBe(0);
    expect(state.predicates[0]).toMatchObject({ id: "r1", userId: "u1", analyses: { none: { OR: expect.any(Array) } } });
    state.active = false;
    expect((await deletion.DELETE(req("DELETE"), ctx)).status).toBe(200);
    expect(state.deleted).toBe(1);
  });
});
