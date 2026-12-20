import "server-only";
import { cookies } from "next/headers";
import { getPrisma } from "@pd/db";
import { AppError } from "@pd/shared";
import { sessionSecret } from "../env";
import { hashSessionToken, isWellFormedToken, SESSION_COOKIE } from "../auth/token";

async function currentHash() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!isWellFormedToken(token)) throw new AppError("UNAUTHENTICATED", "Sign in to continue");
  return hashSessionToken(token, sessionSecret());
}

export async function listSessions(userId: string) {
  const hash = await currentHash();
  const rows = await getPrisma().session.findMany({
    where: { userId, expiresAt: { gt: new Date() } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
    select: { id: true, tokenHash: true, createdAt: true, expiresAt: true, userAgent: true },
  });
  return rows.map(({ tokenHash, ...row }) => ({ ...row, current: tokenHash === hash }));
}

/** Revokes other sessions immediately; the current browser stays signed in. */
export async function revokeOtherSessions(userId: string) {
  const hash = await currentHash();
  const { count } = await getPrisma().session.deleteMany({ where: { userId, tokenHash: { not: hash } } });
  return { revoked: count };
}
