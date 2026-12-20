import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@pd/db";
import { reconcileQueuedJobs } from "./reconcile";

function setup() {
  const analysis = { findMany: vi.fn(async () => [{ id: "a1" }]) };
  const engineeringPlan = { findMany: vi.fn(async () => [{ id: "p1" }]) };
  const engineeringRun = { findMany: vi.fn(async () => [{ id: "r1" }]) };
  const prisma = { analysis, engineeringPlan, engineeringRun } as unknown as PrismaClient;
  const queues = { analysis: { add: vi.fn(async () => undefined) }, engineering: { add: vi.fn(async () => undefined) } };
  return { prisma, queues, analysis, engineeringPlan, engineeringRun };
}
describe("pending job reconciliation", () => {
  it("recovers pending records with the same IDs used by the web publisher", async () => {
    const { prisma, queues, analysis, engineeringPlan, engineeringRun } = setup();
    expect(await reconcileQueuedJobs(prisma, queues, 100_000)).toBe(3);
    expect(analysis.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "QUEUED", createdAt: { lt: new Date(70_000) } }, take: 100 }));
    expect(engineeringPlan.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "PENDING", createdAt: { lt: new Date(70_000) } } }));
    expect(engineeringRun.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "QUEUED", createdAt: { lt: new Date(70_000) }, plan: { approvedAt: { not: null } } } }));
    expect(queues.analysis.add).toHaveBeenCalledWith("analyze", { analysisId: "a1" }, expect.objectContaining({ jobId: "a1" }));
    expect(queues.engineering.add).toHaveBeenCalledWith("plan", { type: "plan", planId: "p1" }, expect.objectContaining({ jobId: "plan-p1" }));
    expect(queues.engineering.add).toHaveBeenCalledWith("run", { type: "run", runId: "r1", phase: "start" }, expect.objectContaining({ jobId: "run-r1-start" }));
  });
  it("respects isolated worker roles and never queries execution states", async () => {
    const { prisma, queues, analysis, engineeringPlan, engineeringRun } = setup();
    await reconcileQueuedJobs(prisma, { analysis: queues.analysis });
    expect(engineeringPlan.findMany).not.toHaveBeenCalled(); expect(engineeringRun.findMany).not.toHaveBeenCalled();
    analysis.findMany.mockClear();
    await reconcileQueuedJobs(prisma, { engineering: queues.engineering });
    expect(analysis.findMany).not.toHaveBeenCalled();
  });
  it("propagates publishing failure so the scheduler can log it and retry next interval", async () => {
    const { prisma, queues } = setup();
    queues.analysis.add.mockRejectedValueOnce(new Error("redis unavailable"));
    await expect(reconcileQueuedJobs(prisma, queues)).rejects.toThrow("redis unavailable");
    expect(await reconcileQueuedJobs(prisma, queues)).toBe(3);
  });
});
