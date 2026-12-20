import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { createEditProvider, createProvider, providerEnvFrom } from "@pd/agent";
import { getPrisma } from "@pd/db";
import { artifactStoreFromEnv } from "@pd/storage";
import { executePlanJob, runEngineJob, scheduleStaleRunSweep } from "@pd/engine";
import { createSandbox, loadSandboxConfig } from "@pd/sandbox";
import { ANALYSIS_QUEUE_NAME, analysisJobSchema, ENGINEERING_QUEUE_NAME, engineeringJobSchema, loadLimits } from "@pd/shared";
import { createLogger } from "@pd/shared/logger";
import { runAnalysis } from "./pipeline";
import { scheduleUploadSweep } from "./uploads";
import { loadWorkerConfig } from "./config";
import { scheduleQueueReconciliation } from "./reconcile";
import { startWorkerHealthServer } from "./health";

process.env.SERVICE_NAME ??= "worker";
const log = createLogger("worker");

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  log.fatal("REDIS_URL is not set");
  process.exit(1);
}

const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
const prisma = getPrisma();
const limits = loadLimits();
const artifactStore = artifactStoreFromEnv({ ...process.env, WORKSPACE_DIR: limits.workspaceDir });
const config = loadWorkerConfig();
const analysisPublisher = config.analysis ? new Queue(ANALYSIS_QUEUE_NAME, { connection }) : undefined;
const engineeringPublisher = config.engineering ? new Queue(ENGINEERING_QUEUE_NAME, { connection }) : undefined;
const stopQueueReconciliation = scheduleQueueReconciliation(prisma, { analysis: analysisPublisher, engineering: engineeringPublisher }, log);
const concurrency = config.analysisConcurrency;

const worker = config.analysis ? new Worker(
  ANALYSIS_QUEUE_NAME,
  async (job) => {
    const { analysisId } = analysisJobSchema.parse(job.data);
    await runAnalysis(analysisId, { prisma, limits, storage: artifactStore, log: log.child({ jobId: job.id }) });
  },
  { connection, concurrency },
) : null;

worker?.on("ready", () => log.info({ queue: ANALYSIS_QUEUE_NAME, concurrency }, "worker ready"));

// Engineering planner and code engine (Phase 8). Credentials come from this process's environment only.
const providerEnv = () => providerEnvFrom(process.env);
const sandboxConfig = loadSandboxConfig();
const sandbox = createSandbox(sandboxConfig);
const engineConcurrency = config.engineeringConcurrency;
const engineeringWorker = config.engineering ? new Worker(
  ENGINEERING_QUEUE_NAME,
  async (job) => {
    const data = engineeringJobSchema.parse(job.data);
    const jobLog = log.child({ jobId: job.id });
    if (data.type === "plan") await executePlanJob(data.planId, { prisma, log: jobLog, provider: () => createProvider(providerEnv()) });
    else await runEngineJob(data.runId, data.phase, { prisma, log: jobLog, limits, storage: artifactStore, sandbox, sandboxConfig, editProvider: () => createEditProvider(providerEnv()) });
  },
  // Runs can take minutes (model calls, sandboxed tests); BullMQ renews the lock while the job is alive.
  { connection, concurrency: engineConcurrency, lockDuration: 120_000 },
) : null;
engineeringWorker?.on("ready", () => log.info({ queue: ENGINEERING_QUEUE_NAME, concurrency: engineConcurrency, sandbox: sandbox.name, install: sandboxConfig.installEnabled }, "engineering worker ready"));
engineeringWorker?.on("failed", (job, err) => log.error({ jobId: job?.id, err }, "engineering job failed"));
const stopStaleRunSweep = config.engineering ? scheduleStaleRunSweep(prisma, log) : () => {};
// Uploaded archives are kept only while an analysis refers to them.
const stopUploadSweep = config.analysis ? scheduleUploadSweep(prisma, artifactStore, log) : () => {};
const healthServer = await startWorkerHealthServer(async () => {
  if (connection.status !== "ready" || (worker && !worker.isRunning()) || (engineeringWorker && !engineeringWorker.isRunning())) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all([connection.ping(), prisma.$queryRaw`SELECT 1`]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("health check timed out")), 3000);
        timer.unref?.();
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
});
worker?.on("failed", (job, err) => log.error({ jobId: job?.id, err }, "job failed"));
// Without these listeners a Redis outage surfaces as unhandled 'error' events; BullMQ reconnects on its own.
// While Redis is down, ioredis retries continuously and BullMQ re-emits every failure,
// so connection errors are logged at most every 30 s. Other worker errors are always logged.
let lastConnectionErrorAt = 0;
const onError = (source: string) => (err: Error) => {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "ETIMEDOUT" || code === "ENOTFOUND") {
    if (Date.now() - lastConnectionErrorAt < 30_000) return;
    lastConnectionErrorAt = Date.now();
    log.warn({ source, code }, "redis unreachable; retrying");
    return;
  }
  log.error({ source, err }, "worker error");
};
worker?.on("error", onError("worker"));
engineeringWorker?.on("error", onError("engineering-worker"));
connection.on("error", onError("connection"));
analysisPublisher?.on("error", onError("analysis-publisher"));
engineeringPublisher?.on("error", onError("engineering-publisher"));

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, "shutting down");
  await new Promise<void>((resolve) => healthServer.close(() => resolve()));
  stopUploadSweep();
  stopStaleRunSweep();
  await stopQueueReconciliation();
  await Promise.all([worker?.close(), engineeringWorker?.close()]);
  await Promise.all([analysisPublisher?.close(), engineeringPublisher?.close()]);
  await artifactStore.close();
  await connection.quit();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
