/** Fail startup rather than silently running NaN, negative or excessive concurrency. */
export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env) {
  const role = env.WORKER_ROLE || "all";
  if (!["all", "analysis", "engineering"].includes(role)) throw new Error("WORKER_ROLE must be all, analysis or engineering");
  const concurrency = (key: string, fallback: number) => {
    const raw = env[key];
    if (!raw) return fallback;
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 32) throw new Error(`${key} must be an integer between 1 and 32`);
    return Number(raw);
  };
  return { analysis: role !== "engineering", engineering: role !== "analysis", analysisConcurrency: concurrency("WORKER_CONCURRENCY", 2), engineeringConcurrency: concurrency("ENGINE_CONCURRENCY", 1) };
}
