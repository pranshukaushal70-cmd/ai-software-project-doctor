import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAnalysisFromUrlSchema } from "@pd/shared";

const state = vi.hoisted(() => ({ existing: null as { id: string } | null, lookup: null as unknown, repository: null as unknown, analysis: null as unknown, enqueued: [] as string[] }));
vi.mock("@pd/db", () => ({ getPrisma: () => ({
  repository: {
    findFirst: async (args: unknown) => { state.lookup = args; return state.existing; },
    create: async (args: unknown) => { state.repository = args; return { id: "r1" }; },
    update: async () => ({ id: "r1" }),
  },
  analysis: { create: async (args: unknown) => { state.analysis = args; return { id: "a1", status: "QUEUED" }; }, update: async () => ({}) },
}) }));
vi.mock("@/server/queue", () => ({ enqueueAnalysis: async (id: string) => { state.enqueued.push(id); } }));
const { createAnalysisFromUrl } = await import("@/server/services/analysis-service");
beforeEach(() => { state.existing = null; state.lookup = null; state.repository = null; state.analysis = null; state.enqueued = []; });

describe("branch and commit selection", () => {
  it("retains exact commit selection and canonicalizes nested GitLab repositories", async () => {
    const commitSha = "a".repeat(40);
    await createAnalysisFromUrl("u1", "https://gitlab.com/company/team/repo/-/tree/main", "LOCAL_ONLY", { branch: "release/stable", commitSha });
    expect(state.repository).toMatchObject({ data: { userId: "u1", owner: "company/team", url: "https://gitlab.com/company/team/repo", branch: "release/stable" } });
    expect(state.analysis).toMatchObject({ data: { repositoryId: "r1", commitSha } });
    expect(state.enqueued).toEqual(["a1"]);
  });
  it("reuses the owner's canonical repository and branch instead of duplicating it", async () => {
    state.existing = { id: "r1" };
    await createAnalysisFromUrl("u1", "https://www.github.com/company/repo.git", "LOCAL_ONLY");
    expect(state.lookup).toMatchObject({ where: { userId: "u1", url: "https://github.com/company/repo", branch: null } });
    expect(state.repository).toBeNull();
    expect(state.analysis).toMatchObject({ data: { repositoryId: "r1" } });
  });
  it("validates explicit branches and commits even when called outside the route", async () => {
    for (const selection of [{ branch: "--unsafe" }, { commitSha: "HEAD" }]) {
      await expect(createAnalysisFromUrl("u1", "https://github.com/o/r", "LOCAL_ONLY", selection)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    }
    expect(state.lookup).toBeNull(); expect(state.analysis).toBeNull();
  });
  it("accepts full commit ids and rejects ambiguous abbreviated refs at the API schema", () => {
    expect(createAnalysisFromUrlSchema.parse({ url: "https://github.com/o/r", commitSha: "a".repeat(40) }).commitSha).toBe("a".repeat(40));
    for (const commitSha of ["main", "abc123", "A".repeat(40), "a".repeat(41)]) {
      expect(createAnalysisFromUrlSchema.safeParse({ url: "https://github.com/o/r", commitSha }).success).toBe(false);
    }
  });
});
