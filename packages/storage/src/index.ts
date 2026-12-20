import { createReadStream } from "node:fs";
import os from "node:os";
import { lstat, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { addAbortSignal, Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { uploadPath, uploadsDir } from "@pd/analyzer";

const KEY_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ZIP_SUFFIX = ".zip";

export interface StoredUpload {
  key: string;
  lastModifiedMs: number;
  size: number;
}

/** Server-side artifact operations. Upload keys are opaque UUIDs stored only in the owned Repository row. */
export interface ArtifactStore {
  putUpload(key: string, bytes: Uint8Array): Promise<void>;
  readUpload(key: string, maxBytes: number): Promise<Buffer>;
  hasUpload(key: string): Promise<boolean>;
  deleteUpload(key: string): Promise<void>;
  listUploads(): Promise<StoredUpload[]>;
  close(): Promise<void>;
}

export class MissingUploadError extends Error {
  constructor() {
    super("Uploaded archive is not available");
    this.name = "MissingUploadError";
  }
}

export class UploadTooLargeError extends Error {
  constructor() {
    super("Stored archive exceeds the configured upload limit");
    this.name = "UploadTooLargeError";
  }
}

export interface S3StoreOptions {
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  forcePathStyle: boolean;
  prefix: string;
  requestTimeoutMs?: number;
}

function validateKey(key: string): void {
  if (!KEY_RE.test(key)) throw new Error("Invalid upload key");
}

function prefixPart(prefix: string): string {
  const clean = prefix.trim().replace(/^\/+|\/+$/g, "");
  if (!clean) return "";
  if (clean.split("/").some((part) => !part || part === "." || part === ".." || !/^[A-Za-z0-9._-]+$/.test(part))) {
    throw new Error("S3_PREFIX must contain only safe path components");
  }
  return `${clean}/`;
}

function isMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.Code === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

async function collectBounded(chunks: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new UploadTooLargeError();
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts, total);
}

export class LocalArtifactStore implements ArtifactStore {
  constructor(readonly workspaceDir: string) {}

  async putUpload(key: string, bytes: Uint8Array): Promise<void> {
    validateKey(key);
    await mkdir(uploadsDir(this.workspaceDir), { recursive: true, mode: 0o700 });
    await writeFile(uploadPath(this.workspaceDir, key), bytes, { flag: "wx", mode: 0o600 });
  }

  async readUpload(key: string, maxBytes: number): Promise<Buffer> {
    validateKey(key);
    const file = uploadPath(this.workspaceDir, key);
    const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") throw new MissingUploadError();
      throw error;
    });
    if (!info.isFile()) throw new MissingUploadError();
    if (info.size > maxBytes) throw new UploadTooLargeError();
    return collectBounded(createReadStream(file), maxBytes);
  }

  async hasUpload(key: string): Promise<boolean> {
    validateKey(key);
    const info = await lstat(uploadPath(this.workspaceDir, key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    return !!info?.isFile();
  }

  async deleteUpload(key: string): Promise<void> {
    validateKey(key);
    await rm(uploadPath(this.workspaceDir, key), { force: true });
  }

  async listUploads(): Promise<StoredUpload[]> {
    const dir = uploadsDir(this.workspaceDir);
    const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const result: StoredUpload[] = [];
    for (const name of names) {
      if (!name.endsWith(ZIP_SUFFIX)) continue;
      const key = name.slice(0, -ZIP_SUFFIX.length);
      if (!KEY_RE.test(key)) continue;
      const info = await lstat(path.join(dir, name));
      if (info.isFile()) result.push({ key, lastModifiedMs: info.mtimeMs, size: info.size });
    }
    return result;
  }

  async close(): Promise<void> {}
}

export class S3ArtifactStore implements ArtifactStore {
  readonly #client: S3Client;
  readonly #uploadsPrefix: string;

  constructor(readonly options: S3StoreOptions) {
    if (!options.region.trim() || !options.bucket.trim() || !options.accessKeyId.trim() || !options.secretAccessKey) {
      throw new Error("S3 region, bucket and credentials are required");
    }
    if (options.endpoint) {
      const endpoint = new URL(options.endpoint);
      if (!["https:", "http:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw new Error("S3_ENDPOINT must be an HTTP(S) origin without credentials, query or fragment");
      }
      if (endpoint.protocol === "http:" && !["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname)) {
        throw new Error("S3_ENDPOINT must use HTTPS except for a loopback development endpoint");
      }
    }
    if (options.requestTimeoutMs !== undefined && (!Number.isInteger(options.requestTimeoutMs) || options.requestTimeoutMs < 1000 || options.requestTimeoutMs > 120_000)) {
      throw new Error("S3 request timeout must be an integer from 1000 to 120000 ms");
    }
    this.#client = new S3Client({
      region: options.region,
      endpoint: options.endpoint,
      forcePathStyle: options.forcePathStyle,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
        ...(options.sessionToken ? { sessionToken: options.sessionToken } : {}),
      },
    });
    this.#uploadsPrefix = `${prefixPart(options.prefix)}uploads/`;
  }

  #key(key: string): string {
    validateKey(key);
    return `${this.#uploadsPrefix}${key}${ZIP_SUFFIX}`;
  }

  #send(command: unknown): Promise<unknown> {
    return this.#client.send(command as never, { abortSignal: AbortSignal.timeout(this.options.requestTimeoutMs ?? 30_000) });
  }

  async putUpload(key: string, bytes: Uint8Array): Promise<void> {
    await this.#send(new PutObjectCommand({ Bucket: this.options.bucket, Key: this.#key(key), Body: bytes, ContentType: "application/zip" }));
  }

  async readUpload(key: string, maxBytes: number): Promise<Buffer> {
    const signal = AbortSignal.timeout(this.options.requestTimeoutMs ?? 30_000);
    try {
      const result = await this.#client.send(
        new GetObjectCommand({ Bucket: this.options.bucket, Key: this.#key(key) }),
        { abortSignal: signal },
      );
      const body = result.Body;
      if (!body) throw new MissingUploadError();
      if (!(body instanceof Readable)) throw new Error("S3 response is not a Node.js readable stream");
      if (result.ContentLength !== undefined && result.ContentLength > maxBytes) {
        body.destroy();
        throw new UploadTooLargeError();
      }
      // The SDK returns the response at headers. Keep the same deadline for the body.
      return await collectBounded(addAbortSignal(signal, body), maxBytes);
    } catch (error) {
      if (isMissing(error)) throw new MissingUploadError();
      throw error;
    }
  }

  async hasUpload(key: string): Promise<boolean> {
    try {
      await this.#send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: this.#key(key) }));
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  async deleteUpload(key: string): Promise<void> {
    await this.#send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: this.#key(key) }));
  }

  async listUploads(): Promise<StoredUpload[]> {
    const result: StoredUpload[] = [];
    let token: string | undefined;
    do {
      const page = await this.#send(new ListObjectsV2Command({
        Bucket: this.options.bucket,
        Prefix: this.#uploadsPrefix,
        ContinuationToken: token,
      })) as { Contents?: Array<{ Key?: string; LastModified?: Date; Size?: number }>; IsTruncated?: boolean; NextContinuationToken?: string };
      for (const object of page.Contents ?? []) {
        const keyName = object.Key?.slice(this.#uploadsPrefix.length);
        if (!keyName?.endsWith(ZIP_SUFFIX)) continue;
        const key = keyName.slice(0, -ZIP_SUFFIX.length);
        if (!KEY_RE.test(key) || !object.LastModified) continue;
        result.push({ key, lastModifiedMs: object.LastModified.getTime(), size: object.Size ?? 0 });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return result;
  }

  async close(): Promise<void> {
    this.#client.destroy();
  }
}

export interface ArtifactStoreConfig {
  driver: "local" | "s3";
  workspaceDir: string;
  s3?: S3StoreOptions;
}

export function createArtifactStore(config: ArtifactStoreConfig): ArtifactStore {
  if (config.driver === "local") return new LocalArtifactStore(config.workspaceDir);
  if (!config.s3) throw new Error("S3 artifact storage is not configured");
  return new S3ArtifactStore(config.s3);
}

export function artifactStoreFromEnv(env: NodeJS.ProcessEnv = process.env): ArtifactStore {
  const driver = env.ARTIFACT_STORAGE_DRIVER?.trim().toLowerCase() || "local";
  const configuredWorkspace = env.WORKSPACE_DIR?.trim();
  // The path is supplied by the operator at runtime; it is a mounted data directory,
  // not an application asset that Next.js should recursively include in its trace.
  const workspaceDir = configuredWorkspace
    ? path.resolve(/* turbopackIgnore: true */ configuredWorkspace)
    : path.join(os.tmpdir(), "project-doctor");
  if (driver === "local") return new LocalArtifactStore(workspaceDir);
  if (driver !== "s3") throw new Error("ARTIFACT_STORAGE_DRIVER must be local or s3");
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required when ARTIFACT_STORAGE_DRIVER=s3`);
    return value;
  };
  const forcePathStyle = (env.S3_FORCE_PATH_STYLE ?? "false").trim().toLowerCase();
  if (!["true", "false"].includes(forcePathStyle)) throw new Error("S3_FORCE_PATH_STYLE must be true or false");
  return new S3ArtifactStore({
    endpoint: env.S3_ENDPOINT?.trim() || undefined,
    region: required("S3_REGION"),
    bucket: required("S3_BUCKET"),
    accessKeyId: required("S3_ACCESS_KEY_ID"),
    secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
    sessionToken: env.S3_SESSION_TOKEN?.trim() || undefined,
    forcePathStyle: forcePathStyle === "true",
    prefix: env.S3_PREFIX?.trim() || "project-doctor",
    requestTimeoutMs: env.S3_REQUEST_TIMEOUT_MS?.trim() ? Number(env.S3_REQUEST_TIMEOUT_MS) : 30_000,
  });
}
