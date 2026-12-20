import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ databaseFails: false, updates: [] as unknown[] }));
vi.mock("@pd/db", () => ({ getPrisma: () => ({
  repository: { create: async () => { if (state.databaseFails) throw new Error("database offline"); return { id: "r1" }; } },
  analysis: { create: async () => ({ id: "a1" }), update: async (args: unknown) => { state.updates.push(args); return {}; } },
}) }));
vi.mock("@/server/queue", () => ({ enqueueAnalysis: async () => { throw new Error("queue offline"); } }));
const { createAnalysisFromZip } = await import("@/server/services/analysis-service");
let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "pd-upload-retention-"));
  vi.stubEnv("WORKSPACE_DIR", workspace); state.databaseFails = false; state.updates = [];
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(workspace, { recursive: true, force: true }); });
const archive = () => new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "repo.zip", { type: "application/zip" });
describe("upload retention across publication failure", () => {
  it("keeps a referenced upload when the queue fails so the failed analysis can be retried", async () => {
    await expect(createAnalysisFromZip("u1", archive(), "LOCAL_ONLY")).rejects.toThrow("queue offline");
    expect(await readdir(path.join(workspace, "uploads"))).toHaveLength(1);
    expect(state.updates).toEqual([expect.objectContaining({ where: { id: "a1" }, data: expect.objectContaining({ status: "FAILED", finishedAt: expect.any(Date) }) })]);
  });
  it("removes an upload when no repository record could be created", async () => {
    state.databaseFails = true;
    await expect(createAnalysisFromZip("u1", archive(), "LOCAL_ONLY")).rejects.toThrow("database offline");
    expect(await readdir(path.join(workspace, "uploads"))).toEqual([]);
    expect(state.updates).toEqual([]);
  });
});
