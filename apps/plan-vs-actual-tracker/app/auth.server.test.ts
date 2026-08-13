import { afterEach, describe, expect, it, vi } from "vitest";
import { getAuthSession, getRequiredUser, safeRedirectTarget } from "./auth.server";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("auth server boundary", () => {
  it("returns the opaque user and relays refresh cookies", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      Response.json(
        {
          user: { id: "auth-user-1", name: "Sam", email: "sam@example.com", image: null },
          session: { id: "session-1" },
        },
        { headers: { "Set-Cookie": "better-auth.session_token=fresh; Path=/; HttpOnly" } },
      ),
    );
    const result = await getRequiredUser(
      new Request("http://localhost:5175/report", { headers: { cookie: "old=value" } }),
    );
    expect(result.user.id).toBe("auth-user-1");
    expect(result.headers.getSetCookie()).toEqual([
      "better-auth.session_token=fresh; Path=/; HttpOnly",
    ]);
  });

  it("redirects a normal missing session", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async () => Response.json(null));
    expect((await getAuthSession(new Request("http://localhost:5175/api/categories"))).user).toBeNull();
    await expect(
      getRequiredUser(new Request("http://localhost:5175/planning?month=2026-01")),
    ).rejects.toMatchObject({ status: 302 });
  });

  it("distinguishes an auth outage", async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(getRequiredUser(new Request("http://localhost:5175/"))).rejects.toMatchObject({
      init: { status: 503 },
    });
  });

  it("rejects open redirects", () => {
    expect(safeRedirectTarget("/report")).toBe("/report");
    expect(safeRedirectTarget("//evil.example")).toBe("/");
    expect(safeRedirectTarget("https://evil.example")).toBe("/");
    const backslashTarget = safeRedirectTarget("/\\evil.example");
    expect(backslashTarget).toBe("/");
    expect(new URL(backslashTarget, "https://tracker.example").origin).toBe(
      "https://tracker.example",
    );
  });
});
