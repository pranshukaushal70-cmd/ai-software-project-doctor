import { expect, test } from "@playwright/test";
import { buildZip } from "../../lib/zip";
import { Session, sessionCookie } from "../../lib/client";
import { poll, uploadFixture, users, waitForAnalysis, type AnalysisDto } from "../../lib/flows";

test("a public GitHub repository is cloned and analysed by the worker", async () => {
  const { owner } = users();
  const started = await owner.post<{ analysisId: string }>("/api/analysis", {
    url: "https://github.com/octocat/Hello-World",
    mode: "LOCAL_ONLY",
  });
  expect(started.status).toBe(202);

  const analysis = await waitForAnalysis(owner, started.data.analysisId);
  expect(analysis.repository.source).toBe("GITHUB");
  expect(analysis.healthScore).toEqual(expect.any(Number));
  const files = await owner.get<{ files: { path: string }[] }>(`/api/analysis/${analysis.id}/files?pageSize=100`);
  expect(files.status).toBe(200);
  expect(files.data.files.map((f) => f.path)).toContain("README");
});

test("failed uploaded analyses can be retried and both attempts appear in history", async () => {
  const { owner } = users();
  const zip = buildZip([
    { name: "unsafe/package.json", data: Buffer.from("{}") },
    { name: "unsafe/../../escaped.txt", data: Buffer.from("x") },
  ]);
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(zip)], { type: "application/zip" }), "retry.zip");
  form.set("mode", "LOCAL_ONLY");
  const started = await owner.request<{ analysisId: string }>("POST", "/api/analysis", { form });
  expect(started.status).toBe(202);
  const failed = await poll(
    "unsafe archive analysis to fail",
    async () => (await owner.get<AnalysisDto>(`/api/analysis/${started.data.analysisId}`)).data,
    (a) => a.status === "FAILED" || a.status === "COMPLETED",
  );
  expect(failed.status).toBe("FAILED");

  const retried = await owner.post<{ analysisId: string }>(`/api/analysis/${failed.id}/retry`);
  expect(retried.status).toBe(202);
  const retryResult = await poll(
    "retried unsafe archive analysis to fail",
    async () => (await owner.get<AnalysisDto>(`/api/analysis/${retried.data.analysisId}`)).data,
    (a) => a.status === "FAILED" || a.status === "COMPLETED",
  );
  expect(retryResult.status).toBe("FAILED");

  const history = await owner.get<{ total: number; items: { id: string }[] }>(`/api/repositories/${failed.repository.id}/analyses?pageSize=10`);
  expect(history.status).toBe(200);
  expect(history.data.total).toBeGreaterThanOrEqual(2);
  expect(history.data.items.map((a) => a.id)).toEqual(expect.arrayContaining([failed.id, retried.data.analysisId]));
});

test("repository deletion removes completed repository data, and logout revokes its session", async () => {
  const { owner, ownerUser } = users();
  // This test deletes its repository. Create a unique archive instead of deleting
  // fixtureAnalysis's process-wide cached repository, which later engine/report specs reuse.
  const analysisId = await uploadFixture(owner, "tiny-node");
  const analysis = await waitForAnalysis(owner, analysisId);
  const deleted = await owner.delete(`/api/repositories/${analysis.repository.id}`);
  expect(deleted.status).toBe(200);
  expect((await owner.get(`/api/analysis/${analysis.id}`)).status).toBe(404);
  expect((await owner.get(`/api/repositories/${analysis.repository.id}/analyses`)).status).toBe(404);

  const login = await Session.anonymous().post<{ user: { id: string; email: string } }>("/api/auth/login", {
    email: ownerUser.email,
    password: ownerUser.password,
  });
  expect(login.status).toBe(200);
  const session = new Session(sessionCookie(login.headers), login.data.user);
  expect((await session.get("/api/auth/me")).status).toBe(200);
  expect((await session.post("/api/auth/logout", {})).status).toBe(200);
  expect((await session.get("/api/auth/me")).status).toBe(401);
  // Logging out the additional test session did not revoke the owner's independent session.
  expect((await owner.get("/api/auth/me")).status).toBe(200);
});
