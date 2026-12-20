import { idSchema } from "@pd/shared";
import { requireApiUser } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { rateLimit } from "@/server/rate-limit";
import { deleteRepository } from "@/server/services/repository-service";

export const DELETE = route<{ id: string }>(async (_req, ctx) => {
  const user = await requireApiUser();
  const id = idSchema.parse((await ctx.params).id);
  await rateLimit("analysis", user.id);
  return ok(await deleteRepository(user.id, id));
});
