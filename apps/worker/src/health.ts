import { createServer, type Server } from "node:http";

/** A loopback-only readiness endpoint for Docker health checks; never exposed as a service port. */
export async function startWorkerHealthServer(check: () => Promise<boolean>, port = 3001): Promise<Server> {
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== "/health") {
      response.writeHead(404, { "content-type": "application/json" }).end('{"ok":false}');
      return;
    }
    void check().then(
      (healthy) => response.writeHead(healthy ? 200 : 503, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ ok: healthy })),
      () => response.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" }).end('{"ok":false}'),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}
