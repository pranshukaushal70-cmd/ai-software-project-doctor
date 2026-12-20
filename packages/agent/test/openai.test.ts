import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { createEditProvider, createProvider, OpenAICompatibleProvider, type FetchLike, type PlanningContext } from "../src";

const context: PlanningContext = {
  task: { request: "Add a subtract function", scope: null, constraints: [] },
  repository: { name: "fixture", primaryLanguage: "javascript", languages: ["javascript"], frameworks: [], testFrameworks: [], packageManagers: [], runtimes: [] },
  evidence: [], stats: { searchHits: 0, candidateFiles: 0, evidence: 0, truncated: false },
};
const key = "test-fixture-not-a-real-key";
function setup(body: unknown, status = 200) {
  const calls: { url: string; init: Parameters<FetchLike>[1] }[] = [];
  const fetch: FetchLike = async (url, init) => { calls.push({ url, init }); return Response.json(body, { status }); };
  const provider = new OpenAICompatibleProvider({ apiKey: key, model: "configured-model", maxRequests: 1, counter: { used: 0 }, fetch });
  return { calls, provider };
}
const response = (extra: Record<string, unknown> = {}) => ({ status: "completed", model: "served-model", output: [{ type: "message", content: [{ type: "output_text", text: '{"taskSummary":"Review"}' }] }], usage: { input_tokens: 100, output_tokens: 50, output_tokens_details: { reasoning_tokens: 30 } }, ...extra });

describe("OpenAI-compatible Responses provider", () => {
  it.each([-1, 1.5, "50", null, Number.MAX_SAFE_INTEGER + 1])("does not credit malformed token usage against execution budgets: %s", async (count) => {
    const { provider } = setup(response({ usage: { input_tokens: count, output_tokens: count } }));
    expect(await provider.generatePlan(context)).toMatchObject({ inputTokens: null, outputTokens: null });
  });
  it("uses strict output, disables storage and counts output tokens once", async () => {
    const { provider, calls } = setup(response());
    expect(await provider.generatePlan(context)).toMatchObject({ model: "served-model", inputTokens: 100, outputTokens: 50, output: { taskSummary: "Review" } });
    expect(calls[0]!.url).toBe("https://api.openai.com/v1/responses");
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({ store: false, text: { format: { type: "json_schema", strict: true } } });
    expect(calls[0]!.init.headers.Authorization).toBe(`Bearer ${key}`);
    expect(calls[0]!.init.body).not.toContain(key);
    expect(JSON.stringify(provider) + inspect(provider)).not.toContain(key);
    await expect(provider.generatePlan(context)).rejects.toMatchObject({ reason: "rate-limited" });
    expect(calls).toHaveLength(1);
  });
  it.each([
    [response({ status: "incomplete" }), 200, "truncated"],
    [response({ output: [{ type: "message", content: [{ type: "refusal" }] }] }), 200, "refused"],
    [response({ output: [{ type: "message", content: [{ type: "output_text", text: "invalid" }] }] }), 200, "invalid-json"],
    [{ error: { message: key } }, 401, "not-configured"],
    [{ error: { message: "busy" } }, 429, "rate-limited"],
  ])("reports failures without retrying or claiming success", async (body, status, reason) => {
    const { provider, calls } = setup(body, status);
    const error = await provider.generatePlan(context).catch((err: unknown) => err);
    expect(error).toMatchObject({ reason });
    expect(JSON.stringify(error)).not.toContain(key);
    expect(calls).toHaveLength(1);
  });
  it("requires explicit credentials/model and secure server-owned endpoints", () => {
    expect(() => createProvider({ AI_PROVIDER: "openai" })).toThrow("OPENAI_API_KEY and OPENAI_MODEL");
    const env = { AI_PROVIDER: "openai", OPENAI_API_KEY: key, OPENAI_MODEL: "configured-model" };
    expect(createProvider(env).name).toBe("openai");
    expect(createEditProvider(env).name).toBe("openai");
    for (const endpoint of ["file:///etc", "http://localhost/v1", "https://user:pass@example.com/v1", "https://example.com/v1?secret=x"]) {
      expect(() => createProvider({ ...env, OPENAI_BASE_URL: endpoint })).toThrow("OPENAI_BASE_URL");
    }
  });
});
