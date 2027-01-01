import { describe, expect, it } from "vitest";
import { initials, timeAgo } from "./format";

describe("timeAgo", () => {
  const now = Date.parse("2026-12-27T12:00:00Z");
  it.each([
    ["2026-12-27T12:00:30Z", "just now"], // a publisher's clock may run ahead
    ["2026-12-27T11:59:01Z", "just now"],
    ["2026-12-27T11:59:00Z", "1 min ago"],
    ["2026-12-27T11:00:01Z", "59 min ago"],
    ["2026-12-27T11:00:00Z", "1 hr ago"],
    ["2026-12-26T12:00:01Z", "23 hr ago"],
    ["2026-12-26T12:00:00Z", "1 day ago"],
    ["2026-12-25T11:00:00Z", "2 days ago"],
  ])("%s is %s", (iso, label) => {
    expect(timeAgo(iso, now)).toBe(label);
  });
});

describe("initials", () => {
  it.each([
    ["High trader", "HT"],
    ["  asha   devi  rao ", "AR"],
    ["Asha", "AS"],
    ["A", "A"],
    ["   ", "ME"],
    [null, "ME"],
  ])("%j is %s", (name, letters) => {
    expect(initials({ name, email: "me@example.com" })).toBe(letters);
  });
});
