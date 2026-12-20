import "server-only";
import { artifactStoreFromEnv } from "@pd/storage";

let instance: ReturnType<typeof artifactStoreFromEnv> | undefined;
let instanceConfig: string | undefined;

/** One process-local client; S3 credentials and object URLs never leave server code. */
export function getArtifactStore() {
  const config = [
    process.env.ARTIFACT_STORAGE_DRIVER,
    process.env.WORKSPACE_DIR,
    process.env.S3_ENDPOINT,
    process.env.S3_REGION,
    process.env.S3_BUCKET,
    process.env.S3_ACCESS_KEY_ID,
    process.env.S3_SECRET_ACCESS_KEY,
    process.env.S3_SESSION_TOKEN,
    process.env.S3_FORCE_PATH_STYLE,
    process.env.S3_PREFIX,
    process.env.S3_REQUEST_TIMEOUT_MS,
  ].join("\0");
  if (!instance || instanceConfig !== config) {
    if (instance) void instance.close();
    instance = artifactStoreFromEnv();
    instanceConfig = config;
  }
  return instance;
}
