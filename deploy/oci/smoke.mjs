// CI only. The isolated runner trusts its own temporary Caddy CA.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const origin = "https://localhost";
async function request(path, status, cookie = "", body, from = origin) {
  const response = await fetch(origin + path, {
    method: body ? "POST" : "GET",
    headers: { cookie, origin: from, ...(body instanceof FormData ? {} : { "content-type": "application/json" }) },
    body: body instanceof FormData ? body : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, status, path + " returned " + response.status);
  return { data: (await response.json()).data, cookie: response.headers.get("set-cookie") };
}

async function login() {
  const credentials = { email: randomUUID() + "@example.com", password: randomUUID() };
  const signup = await request("/api/auth/signup", 201, "", { ...credentials, name: "ARM smoke" });
  await request("/api/auth/logout", 200, signup.cookie.split(";")[0], {});
  const session = await request("/api/auth/login", 200, "", credentials);
  for (const flag of ["secure", "httponly", "samesite=lax"]) {
    assert.ok(session.cookie.toLowerCase().includes(flag), "Missing cookie flag " + flag);
  }
  return session.cookie.split(";")[0];
}

assert.equal((await request("/api/health", 200)).data.status, "ok");
await request("/api/repositories", 401);
const owner = await login();
const other = await login();
await request("/api/analysis/demo", 403, owner, {}, "https://untrusted.invalid");
await request("/api/analysis", 403, owner, new FormData());
const job = await request("/api/analysis/demo", 202, owner, {});
const path = "/api/analysis/" + job.data.analysisId;
await request(path, 404, other);
let analysis;
for (let i = 0; i < 90; i++) {
  analysis = (await request(path, 200, owner)).data;
  if (analysis.status === "COMPLETED" || analysis.status === "FAILED") break;
  await delay(1000);
}
assert.equal(analysis.status, "COMPLETED");
assert.ok(Number.isInteger(analysis.healthScore));
const findings = (await request(path + "/findings", 200, owner)).data;
assert.ok(findings.total > 0);
await request(path + "/findings", 404, other);
for (const cookie of [owner, other]) {
  await request("/api/auth/logout", 200, cookie, {});
  await request("/api/auth/me", 401, cookie);
}
console.log("ARM64 HTTPS, auth, ownership, ZIP gate and analysis passed", analysis.healthScore, findings.total);
