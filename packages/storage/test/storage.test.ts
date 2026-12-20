import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalArtifactStore, MissingUploadError, S3ArtifactStore, UploadTooLargeError } from "../src";

const KEY = "f3f4e1e8-278e-4a0f-9bd0-a02de46a77b1";

let workspace: string;
beforeEach(async () => { workspace = await mkdtemp(path.join(os.tmpdir(), "pd-artifacts-")); });
afterEach(async () => { await rm(workspace, { recursive: true, force: true }); });

describe("local upload artifacts", () => {
  it("stores, lists, reads within a byte limit and deletes an opaque key", async () => {
    const store = new LocalArtifactStore(workspace);
    await store.putUpload(KEY, Buffer.from("zip-bytes"));
    expect(await store.hasUpload(KEY)).toBe(true);
    expect(await store.readUpload(KEY, 9)).toEqual(Buffer.from("zip-bytes"));
    await expect(store.readUpload(KEY, 8)).rejects.toBeInstanceOf(UploadTooLargeError);
    expect(await store.listUploads()).toMatchObject([{ key: KEY, size: 9 }]);
    await store.deleteUpload(KEY);
    expect(await store.hasUpload(KEY)).toBe(false);
    await expect(store.readUpload(KEY, 9)).rejects.toBeInstanceOf(MissingUploadError);
  });

  it("rejects non-UUID keys before touching the workspace", async () => {
    const store = new LocalArtifactStore(workspace);
    await expect(store.putUpload("../../escape", Buffer.from("x"))).rejects.toThrow("Invalid upload key");
    expect(await store.listUploads()).toEqual([]);
  });
});

describe("S3-compatible HTTP adapter", () => {
  const objects = new Map<string, { body: Buffer; modified: Date }>();
  let server: ReturnType<typeof createServer>;
  let endpoint: string;
  let store: S3ArtifactStore;
  let holdDownloadOpen: boolean;
  let downloadClosed: boolean;

  beforeEach(async () => {
    objects.clear();
    holdDownloadOpen = false;
    downloadClosed = false;
    server = createServer((req, res) => { void handle(req, res); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("test S3 server has no TCP address");
    endpoint = `http://127.0.0.1:${address.port}`;
    store = new S3ArtifactStore({
      endpoint, region: "us-east-1", bucket: "private-tests", accessKeyId: "test-access", secretAccessKey: "test-secret",
      forcePathStyle: true, prefix: "tenant-a/project-doctor", requestTimeoutMs: 1_000,
    });
  });

  it("requires TLS for non-loopback S3 endpoints", () => {
    expect(() => new S3ArtifactStore({
      endpoint: "http://objects.example.invalid", region: "us-east-1", bucket: "private-tests",
      accessKeyId: "test-access", secretAccessKey: "test-secret", forcePathStyle: false, prefix: "test",
    })).toThrow("S3_ENDPOINT must use HTTPS");
  });

  afterEach(async () => {
    await store.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it("signs server-side PUT/HEAD/GET/LIST/DELETE requests and scopes all keys to its configured prefix", async () => {
    await store.putUpload(KEY, Buffer.from("private-archive"));
    expect(await store.hasUpload(KEY)).toBe(true);
    expect(await store.readUpload(KEY, 100)).toEqual(Buffer.from("private-archive"));
    expect(await store.listUploads()).toMatchObject([{ key: KEY, size: 15 }]);
    expect([...objects.keys()]).toEqual([`tenant-a/project-doctor/uploads/${KEY}.zip`]);
    await store.deleteUpload(KEY);
    expect(await store.hasUpload(KEY)).toBe(false);
    await expect(store.readUpload(KEY, 100)).rejects.toBeInstanceOf(MissingUploadError);
  });

  it("enforces the read limit and rejects unsafe keys without issuing requests", async () => {
    await store.putUpload(KEY, Buffer.from("12345"));
    await expect(store.readUpload(KEY, 4)).rejects.toBeInstanceOf(UploadTooLargeError);
    const before = objects.size;
    await expect(store.hasUpload("../../escape")).rejects.toThrow("Invalid upload key");
    expect(objects.size).toBe(before);
  });

  it("closes an oversized response without waiting for the object body", async () => {
    await store.putUpload(KEY, Buffer.from("12345"));
    holdDownloadOpen = true;
    await expect(store.readUpload(KEY, 4)).rejects.toBeInstanceOf(UploadTooLargeError);
    await expect.poll(() => downloadClosed, { timeout: 1_500 }).toBe(true);
  });

  it("enforces the download deadline after the response headers arrive", async () => {
    await store.putUpload(KEY, Buffer.from("12345"));
    holdDownloadOpen = true;
    await expect(store.readUpload(KEY, 5)).rejects.toMatchObject({ name: "AbortError" });
    await expect.poll(() => downloadClosed, { timeout: 1_500 }).toBe(true);
  });

  it("shares an uploaded object with an independently configured worker client", async () => {
    await store.putUpload(KEY, Buffer.from("worker-can-read-this"));
    const workerStore = new S3ArtifactStore({
      endpoint, region: "us-east-1", bucket: "private-tests", accessKeyId: "worker-read", secretAccessKey: "worker-test-secret",
      forcePathStyle: true, prefix: "tenant-a/project-doctor",
    });
    try {
      expect(await workerStore.readUpload(KEY, 100)).toEqual(Buffer.from("worker-can-read-this"));
    } finally {
      await workerStore.close();
    }
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!/^AWS4-HMAC-SHA256 Credential=(?:test-access|worker-read)\//.test(req.headers.authorization ?? "")) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url ?? "/", endpoint);
    const objectKey = url.pathname.replace(/^\/private-tests\//, "");
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const contents = [...objects.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, item]) =>
        `<Contents><Key>${key.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</Key><LastModified>${item.modified.toISOString()}</LastModified><Size>${item.body.length}</Size></Contents>`).join("");
      res.writeHead(200, { "content-type": "application/xml" }).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`);
      return;
    }
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      objects.set(objectKey, { body: Buffer.concat(chunks), modified: new Date() });
      res.writeHead(200, { etag: '"stored"' }).end();
      return;
    }
    const item = objects.get(objectKey);
    if (req.method === "HEAD") {
      res.writeHead(item ? 200 : 404, item ? { "content-length": item.body.length, "last-modified": item.modified.toUTCString() } : {}).end();
      return;
    }
    if (req.method === "GET") {
      if (!item) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": "application/zip", "content-length": item.body.length });
      if (holdDownloadOpen) {
        res.once("close", () => { downloadClosed = true; });
        res.flushHeaders();
        return;
      }
      res.end(item.body);
      return;
    }
    if (req.method === "DELETE") {
      objects.delete(objectKey);
      res.writeHead(204).end();
      return;
    }
    res.writeHead(405).end();
  }
});
