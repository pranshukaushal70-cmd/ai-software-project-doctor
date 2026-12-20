import { requireApiUser } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { rateLimit } from "@/server/rate-limit";
import { listSessions, revokeOtherSessions } from "@/server/services/session-service";

export const GET = route(async () => {
  const user = await requireApiUser();
  const response = ok({ sessions: await listSessions(user.id) });
  response.headers.set("Cache-Control", "no-store");
  return response;
});

export const DELETE = route(async () => {
  const user = await requireApiUser();
  await rateLimit("sessions", user.id);
  return ok(await revokeOtherSessions(user.id));
});
