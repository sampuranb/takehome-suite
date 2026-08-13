import { describe, expect, it } from "vitest";
import { monthGuardKey } from "./locks.key";

describe("month guard keys", () => {
  it("is deterministic for one tenant and month", () => {
    expect(monthGuardKey("user-a", "2026-01-01")).toBe(
      monthGuardKey("user-a", "2026-01-01"),
    );
  });

  it("separates tenant and month inputs", () => {
    const key = monthGuardKey("user-a", "2026-01-01");
    expect(monthGuardKey("user-b", "2026-01-01")).not.toBe(key);
    expect(monthGuardKey("user-a", "2026-02-01")).not.toBe(key);
  });

  it("cannot confuse concatenated inputs", () => {
    expect(monthGuardKey("ab", "c")).not.toBe(monthGuardKey("a", "bc"));
  });
});
