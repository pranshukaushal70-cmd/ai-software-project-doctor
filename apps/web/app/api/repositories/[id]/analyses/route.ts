import { idSchema, paginationSchema } from "@pd/shared";
import { requireApiUser } from "@/server/auth/session";
import { ok, route } from "@/server/http";
import { repositoryHistory } from "@/server/services/repository-service";

export const GET = route<{ id: string }>(async (req, ctx) => {
  const user = await requireApiUser();
  const id = idSchema.parse((await ctx.params).id);
  const page = paginationSchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  const response = ok(await repositoryHistory(user.id, id, page));
  response.headers.set("Cache-Control", "no-store");
  return response;
});
