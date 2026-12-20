import { AppError } from "./errors";

export type RepoHost = "github" | "gitlab";

export interface ParsedRepoUrl {
  host: RepoHost;
  owner: string;
  name: string;
  branch?: string;
  /** Canonical https clone URL — never contains credentials. */
  cloneUrl: string;
  webUrl: string;
}

const HOSTS: Record<string, RepoHost> = {
  "github.com": "github",
  "www.github.com": "github",
  "gitlab.com": "gitlab",
  "www.gitlab.com": "gitlab",
};

// GitHub: alphanumerics and single hyphens; GitLab allows dots/underscores too.
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^(?!.*\.\.)(?![\/-])(?!.*\/$)[A-Za-z0-9._\/-]{1,200}$/;

/** Conservative git ref subset; validated again at the process boundary. */
export function validateRepositoryBranch(branch: string): string {
  if (!BRANCH_RE.test(branch) || branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock"))) {
    throw new AppError("VALIDATION_ERROR", "Branch name contains invalid characters");
  }
  return branch;
}

/**
 * Parse and strictly validate a public GitHub/GitLab repository URL.
 * Only https URLs on the known hosts are accepted, which also prevents the
 * clone step from being used to reach arbitrary network locations (SSRF).
 */
export function parseRepositoryUrl(input: string): ParsedRepoUrl {
  const raw = input.trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Enter a valid repository URL, e.g. https://github.com/owner/repo");
  }

  if (url.protocol !== "https:") {
    throw new AppError("VALIDATION_ERROR", "Only https:// repository URLs are supported");
  }
  if (url.username || url.password) {
    throw new AppError("VALIDATION_ERROR", "Repository URLs must not contain credentials");
  }
  if (url.port) {
    throw new AppError("VALIDATION_ERROR", "Custom ports are not supported");
  }
  const host = HOSTS[url.hostname.toLowerCase()];
  if (!host) {
    throw new AppError("VALIDATION_ERROR", "Only github.com and gitlab.com repositories are supported");
  }

  let segments: string[];
  try {
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Repository URL contains invalid escaping");
  }
  if (url.search || url.hash) throw new AppError("VALIDATION_ERROR", "Repository URL must not include a query or fragment");
  // GitLab separates repository paths from tree views with /-/; groups may nest.
  const separator = host === "gitlab" ? segments.indexOf("-") : -1;
  const repoSegments = host === "gitlab" ? (separator < 0 ? segments : segments.slice(0, separator)) : segments.slice(0, 2);
  const rawName = repoSegments.at(-1);
  const owners = repoSegments.slice(0, -1);
  const owner = owners.join("/");
  const rest = host === "gitlab" ? (separator < 0 ? [] : segments.slice(separator + 1)) : segments.slice(2);
  if (!owner || !rawName) {
    throw new AppError("VALIDATION_ERROR", "URL must include both owner and repository name");
  }
  const name = rawName.replace(/\.git$/i, "");
  if (owners.some((part) => !OWNER_RE.test(part)) || !NAME_RE.test(name) || name === "." || name === "..") {
    throw new AppError("VALIDATION_ERROR", "Repository owner or name contains invalid characters");
  }

  let branch: string | undefined;
  // github.com/o/r/tree/<branch>   gitlab.com/o/r/-/tree/<branch>
  if (rest[0] === "tree" && rest.length > 1) {
    branch = validateRepositoryBranch(rest.slice(1).join("/"));
  } else if (rest.length > 0 || separator >= 0) {
    throw new AppError("VALIDATION_ERROR", "Use a repository URL or a /tree/<branch> URL");
  }

  const canonicalHost = host === "github" ? "github.com" : "gitlab.com";
  const webUrl = `https://${canonicalHost}/${owner}/${name}`;
  return { host, owner, name, branch, cloneUrl: `${webUrl}.git`, webUrl };
}
