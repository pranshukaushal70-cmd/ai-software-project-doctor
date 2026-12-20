// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RepositoryActions } from "@/components/repository-actions";
import { SessionSettings } from "@/components/session-settings";

const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let calls: { url: string; method: string }[];
let failDeletion = false;
let revoked = false;
const envelope = (data: unknown) => Response.json({ success: true, data });
beforeEach(() => {
  calls = []; failDeletion = false; revoked = false; navigation.push.mockClear(); navigation.refresh.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"; calls.push({ url: input, method });
    if (input.includes("/retry")) return envelope({ analysisId: "new1" });
    if (input.includes("/analyses")) return envelope({ items: [{ id: "a1", status: "FAILED", createdAt: "2026-12-18T00:00:00Z", healthScore: null, error: "Clone failed" }], total: 1, page: 1, pageSize: 10 });
    if (input === "/api/auth/sessions") {
      if (method === "DELETE") { revoked = true; return envelope({ revoked: 1 }); }
      const session = { id: "s1", current: true, userAgent: "Browser", createdAt: "2026-12-18T00:00:00Z", expiresAt: "2026-12-25T00:00:00Z" };
      return envelope({ sessions: revoked ? [session] : [session, { ...session, id: "s2", current: false }] });
    }
    if (method === "DELETE" && failDeletion) return Response.json({ success: false, error: { code: "CONFLICT", message: "An analysis is active" } }, { status: 409 });
    return envelope({ deleted: true });
  }));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
describe("repository management controls", () => {
  it("loads real history and navigates to a new retry analysis", async () => {
    await act(async () => root.render(createElement(RepositoryActions, { repositoryId: "r1", failedAnalysisId: "a1" })));
    await click("Analysis history");
    expect(host.querySelector('a[href="/analysis/a1"]')).toBeTruthy();
    expect(host.textContent).toContain("Clone failed");
    await click("Retry failed analysis");
    expect(calls).toContainEqual({ url: "/api/analysis/a1/retry", method: "POST" });
    expect(navigation.push).toHaveBeenCalledWith("/analysis/new1");
  });
  it("requires deletion confirmation and displays backend safeguards", async () => {
    await act(async () => root.render(createElement(RepositoryActions, { repositoryId: "r1" })));
    await click("Delete repository");
    expect(calls).toEqual([]);
    expect(host.textContent).toContain("cannot be undone");
    failDeletion = true;
    await click("Confirm deletion");
    expect(host.textContent).toContain("An analysis is active");
    expect(navigation.refresh).not.toHaveBeenCalled();
    failDeletion = false;
    await click("Confirm deletion");
    expect(navigation.refresh).toHaveBeenCalledOnce();
  });
});
describe("session settings", () => {
  it("loads current sessions and revokes other browsers through the backend", async () => {
    await act(async () => root.render(createElement(SessionSettings)));
    expect(host.textContent).toContain("This browser");
    expect(host.textContent).toContain("Other browser");
    await click("Sign out other sessions");
    expect(calls).toContainEqual({ url: "/api/auth/sessions", method: "DELETE" });
    expect(host.textContent).toContain("Signed out 1 other session(s).");
    expect(host.textContent).not.toContain("Other browser");
  });
});
