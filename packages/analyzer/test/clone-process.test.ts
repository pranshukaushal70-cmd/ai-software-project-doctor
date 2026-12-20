import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ calls: [] as string[][], commit: "a".repeat(40), bytes: 8 }));
vi.mock("node:child_process", () => ({ spawn: (_command: string, args: string[]) => {
  state.calls.push(args);
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(), pid: undefined });
  queueMicrotask(() => { void (async () => {
    if (args.includes("clone")) {
      const dir = args.at(-1)!;
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "source"), Buffer.alloc(state.bytes));
    } else child.stdout.emit("data", Buffer.from(state.commit));
    child.emit("close", 0);
  })(); });
  return child;
} }));
const { cloneRepository } = await import("../src/ingest/clone");
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); state.calls = []; state.bytes = 8; state.commit = "a".repeat(40); });
async function clone(maxBytes: number) {
  const destDir = await mkdtemp(path.join(os.tmpdir(), "pd-clone-process-")); dirs.push(destDir);
  return cloneRepository({ url: "https://github.com/owner/repo", branch: "main", depth: 1, timeoutMs: 1000, maxBytes, destDir });
}
describe("hardened clone process", () => {
  it("uses credential-free allowlisted URLs, disables redirects and verifies the commit", async () => {
    expect((await clone(100)).commitSha).toBe("a".repeat(40));
    expect(state.calls[0]).toContain("http.followRedirects=false");
    expect(state.calls[0]).toContain("protocol.allow=never");
    expect(state.calls[0]).toContain("--branch=main");
    expect(state.calls[0]!.slice(-3, -1)).toEqual(["--", "https://github.com/owner/repo.git"]);
  });
  it("rejects clones exceeding disk limits even when they finish between polls", async () => {
    state.bytes = 100;
    await expect(clone(10)).rejects.toMatchObject({ code: "CLONE_FAILED", message: expect.stringContaining("size limit") });
    expect(state.calls).toHaveLength(1);
  });
  it("rejects successful git exits that do not resolve to a valid commit", async () => {
    state.commit = "not-a-commit";
    await expect(clone(100)).rejects.toMatchObject({ code: "CLONE_FAILED", message: "Could not verify the repository commit" });
  });
});
