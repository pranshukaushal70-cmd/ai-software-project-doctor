import { describe, expect, it } from "vitest";
import { loadWorkerConfig } from "./config";

describe("worker process roles", () => {
  it("keeps the existing combined process as default", () => {
    expect(loadWorkerConfig({})).toEqual({ analysis: true, engineering: true, analysisConcurrency: 2, engineeringConcurrency: 1 });
  });
  it("isolates analysis and engineering consumers", () => {
    expect(loadWorkerConfig({ WORKER_ROLE: "analysis" })).toMatchObject({ analysis: true, engineering: false });
    expect(loadWorkerConfig({ WORKER_ROLE: "engineering", ENGINE_CONCURRENCY: "3" })).toMatchObject({ analysis: false, engineering: true, engineeringConcurrency: 3 });
  });
  it.each(["0", "-1", "NaN", "Infinity", "1.5", "33", "2x"])("fails fast for invalid concurrency %s", (value) => {
    expect(() => loadWorkerConfig({ WORKER_CONCURRENCY: value })).toThrow("WORKER_CONCURRENCY");
    expect(() => loadWorkerConfig({ ENGINE_CONCURRENCY: value })).toThrow("ENGINE_CONCURRENCY");
  });
  it("rejects unknown roles", () => expect(() => loadWorkerConfig({ WORKER_ROLE: "typo" })).toThrow("WORKER_ROLE"));
});
