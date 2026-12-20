import { describe, expect, it, vi } from "vitest";
import { readBoundedBody, readBoundedFormData } from "@/server/body";

describe("bounded request bodies", () => {
  it("reads requests without relying on Content-Length", async () => {
    expect(new TextDecoder().decode(await readBoundedBody(new Request("http://localhost", { method: "POST", body: "hello" }), 5))).toBe("hello");
  });

  it("cancels a chunked producer as soon as its actual bytes exceed the budget", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(4)); }, cancel,
    });
    const request = new Request("http://localhost", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    await expect(readBoundedBody(request, 5)).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(["-1", "NaN", "2x", "9007199254740992"])("rejects invalid declared lengths: %s", async (length) => {
    await expect(readBoundedBody(new Request("http://localhost", { headers: { "content-length": length } }), 10)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("rejects oversized declared bodies before reading", async () => {
    await expect(readBoundedBody(new Request("http://localhost", { headers: { "content-length": "11" } }), 10)).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  });

  it("parses real multipart data and rejects malformed multipart as a client error", async () => {
    const form = new FormData();
    form.set("file", new File(["PK data"], "repo.zip"));
    const parsed = await readBoundedFormData(new Request("http://localhost", { method: "POST", body: form }), 1024);
    expect((parsed.get("file") as File).name).toBe("repo.zip");
    await expect(readBoundedFormData(new Request("http://localhost", { method: "POST", headers: { "content-type": "multipart/form-data" }, body: "broken" }), 1024)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
