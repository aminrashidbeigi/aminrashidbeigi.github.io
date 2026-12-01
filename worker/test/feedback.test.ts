import { describe, expect, it } from "vitest";
import { FEEDBACK_LIMITS, validateFeedback } from "../src/validate";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ talk: "testing-culture", lang: "fa", ...fields })) data.append(key, value);
  return data;
}

describe("validateFeedback", () => {
  it("accepts a full response and trims text", () => {
    expect(
      validateFeedback(form({ rating: "4", improve: " more time \r\n for Q&A ", takeaway: "Pair on tests", share: "1", topic: " On-call " })),
    ).toEqual({
      ok: true,
      value: {
        talk: "testing-culture",
        lang: "fa",
        rating: 4,
        improve: "more time \n for Q&A",
        takeaway: "Pair on tests",
        share: true,
        topic: "On-call",
      },
    });
  });

  it("accepts a single answer", () => {
    const result = validateFeedback(form({ takeaway: "Pair on tests" }));
    expect(result).toMatchObject({ ok: true, value: { rating: null, share: false, improve: "", topic: "" } });
    expect(validateFeedback(form({ rating: "5" }))).toMatchObject({ ok: true, value: { rating: 5 } });
  });

  it("does not mark an empty takeaway as shareable", () => {
    expect(validateFeedback(form({ rating: "3", share: "1" }))).toMatchObject({ ok: true, value: { share: false } });
  });

  it("rejects an empty form", () => {
    expect(validateFeedback(form({ improve: "   ", rating: "" }))).toEqual({ ok: false, talk: "testing-culture", lang: "fa" });
  });

  it("rejects a rating outside 1-5", () => {
    for (const rating of ["0", "6", "4.5", "x"]) expect(validateFeedback(form({ rating })).ok).toBe(false);
  });

  it("rejects answers over the limit", () => {
    expect(validateFeedback(form({ takeaway: "x".repeat(FEEDBACK_LIMITS.takeaway + 1) })).ok).toBe(false);
    expect(validateFeedback(form({ takeaway: "x".repeat(FEEDBACK_LIMITS.takeaway) })).ok).toBe(true);
  });

  it("rejects a bad talk or language", () => {
    expect(validateFeedback(form({ talk: "../x", rating: "4" }))).toEqual({ ok: false, lang: "fa" });
    expect(validateFeedback(form({ lang: "de", rating: "4" }))).toEqual({ ok: false, talk: "testing-culture", lang: "en" });
  });
});
