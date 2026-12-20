import { afterEach, describe, expect, it } from "vitest";
import { startWorkerHealthServer } from "./health";

describe("worker health endpoint", () => {
  let server: Awaited<ReturnType<typeof startWorkerHealthServer>> | undefined;
  afterEach(async () => {
    if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    server = undefined;
  });

  it("returns only a generic healthy result for the Docker health path", async () => {
    server = await startWorkerHealthServer(async () => true, 0);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("health server did not bind a TCP port");
    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect((await fetch(`http://127.0.0.1:${address.port}/other`)).status).toBe(404);
  });

  it("reports unhealthy dependencies without disclosing error details", async () => {
    server = await startWorkerHealthServer(async () => { throw new Error("database password must not appear"); }, 0);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("health server did not bind a TCP port");
    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"ok":false}');
  });
});
