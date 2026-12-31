import { afterEach, describe, expect, it, vi } from "vitest";
import { runHealthCheck } from "./healthCheck.ts";

const env = { SUPABASE_URL: "https://db.example.test", SUPABASE_ANON_KEY: "anon-key" };
const NOW = "2026-12-30T12:00:00.123456+00:00";
const ok = () => new Response(JSON.stringify(NOW), { status: 200 });

function stubFetch(...replies: Array<() => Response | Promise<Response>>) {
  const mock = vi.fn<typeof fetch>();
  for (const reply of replies) mock.mockImplementationOnce(async () => reply());
  vi.stubGlobal("fetch", mock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runHealthCheck", () => {
  it("retries brief failures and reports the database clock", async () => {
    const mock = stubFetch(
      () => Promise.reject(new TypeError("network down")),
      () => new Response("busy", { status: 503 }),
      ok,
    );
    await expect(runHealthCheck(env, { retryDelaysMs: [0, 0] })).resolves.toMatchObject({
      attempts: 3,
      databaseTime: NOW,
    });
    expect(String(mock.mock.calls[0]?.[0])).toBe(
      "https://db.example.test/rest/v1/rpc/db_health_check",
    );
  });

  it("gives up after the last retry", async () => {
    const down = () => new Response("down", { status: 503 });
    const mock = stubFetch(down, down, down);
    await expect(runHealthCheck(env, { retryDelaysMs: [0, 0] })).rejects.toThrow(
      "Failed after 3 attempt(s): HTTP 503",
    );
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("does not retry a rejected key", async () => {
    const mock = stubFetch(() => new Response("bad key", { status: 401 }));
    await expect(runHealthCheck(env, { retryDelaysMs: [0, 0] })).rejects.toThrow(
      "HTTP 401",
    );
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("does not count a 200 that did not come from the database", async () => {
    stubFetch(() => new Response("<html>Project paused</html>", { status: 200 }));
    await expect(runHealthCheck(env, { retryDelaysMs: [] })).rejects.toThrow(
      "not a database timestamp",
    );
  });

  it("abandons an attempt that hangs", async () => {
    vi.stubGlobal(
      "fetch",
      (_url: unknown, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    await expect(
      runHealthCheck(env, { retryDelaysMs: [], timeoutMs: 10 }),
    ).rejects.toThrow(/timeout/i);
  });
});
