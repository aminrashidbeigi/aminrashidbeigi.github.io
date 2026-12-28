import { describe, expect, it } from "vitest";
import { feedbackOpen, talkOver, type Talk } from "../src/index";

const talk = { slug: "t", lang: "fa", seats: 7, status: "open", eventstart: "2026-12-02T18:30:00+01:00" } as Talk;
const at = (iso: string) => Date.parse(iso);

describe("talkOver", () => {
  it("is over sixty minutes after the start", () => {
    expect(talkOver(talk, at("2026-12-02T19:29:00+01:00"))).toBe(false);
    expect(talkOver(talk, at("2026-12-02T19:30:00+01:00"))).toBe(true);
  });
});

describe("feedbackOpen", () => {
  it("opens 3 hours before the session and closes 7 days after", () => {
    expect(feedbackOpen({}, talk, at("2026-12-02T15:29:00+01:00"))).toBe(false);
    expect(feedbackOpen({}, talk, at("2026-12-02T15:30:00+01:00"))).toBe(true);
    expect(feedbackOpen({}, talk, at("2026-12-09T18:30:00+01:00"))).toBe(true);
    expect(feedbackOpen({}, talk, at("2026-12-09T18:31:00+01:00"))).toBe(false);
  });

  it("uses the configured window", () => {
    const env = { FEEDBACK_OPENS_HOURS: "48", FEEDBACK_DAYS: "1" };
    expect(feedbackOpen(env, talk, at("2026-11-30T18:30:00+01:00"))).toBe(true);
    expect(feedbackOpen(env, talk, at("2026-12-03T18:31:00+01:00"))).toBe(false);
    expect(feedbackOpen({ FEEDBACK_OPENS_HOURS: "x", FEEDBACK_DAYS: "" }, talk, at("2026-12-02T15:30:00+01:00"))).toBe(true);
  });
});
