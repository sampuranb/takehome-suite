import { describe, expect, it, vi } from "vitest";

vi.mock("../auth.client", () => ({
  authClient: {
    signIn: { email: vi.fn().mockResolvedValue({ error: null }) },
    signUp: { email: vi.fn().mockResolvedValue({ error: null }) },
  },
}));

import { clientAction } from "./auth";

describe("authentication redirects", () => {
  it("keeps a successful sign-in on the tracker origin", async () => {
    const body = new URLSearchParams({
      intent: "sign-in",
      email: "user@example.com",
      password: "correct-horse-battery-staple",
      next: "/\\evil.example",
    });

    let result: unknown;
    try {
      await clientAction(
        { request: new Request("https://tracker.example/auth", { method: "POST", body }) },
      );
    } catch (error) {
      result = error;
    }

    expect(result).toBeInstanceOf(Response);
    expect((result as Response).headers.get("Location")).toBe("/");
  });
});
