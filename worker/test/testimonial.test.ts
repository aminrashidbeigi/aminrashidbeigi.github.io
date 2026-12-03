import { describe, expect, it } from "vitest";
import { alertMessages } from "../src/testimonial";
import { TESTIMONIAL_LIMITS, validateTestimonial } from "../src/validate";

function form(fields: Record<string, string>) {
  const data = new FormData();
  const base = { lang: "fa", name: "Sara", display: "short", consent: "1" };
  for (const [key, value] of Object.entries({ ...base, ...fields })) data.append(key, value);
  return data;
}

describe("validateTestimonial", () => {
  it("accepts a full response and trims text", () => {
    const result = validateTestimonial(
      form({
        situation: " Stuck at mid-level \r\n for years ",
        worked: "CV",
        outcome: "Senior offer",
        recommend: "Engineers in Iran",
        quote: "Very useful",
        role: "Backend Engineer, Berlin",
        link: "https://www.linkedin.com/in/sara",
      }),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        lang: "fa",
        name: "Sara",
        situation: "Stuck at mid-level \n for years",
        worked: "CV",
        outcome: "Senior offer",
        recommend: "Engineers in Iran",
        quote: "Very useful",
        display: "short",
        role: "Backend Engineer, Berlin",
        link: "https://www.linkedin.com/in/sara",
      },
    });
  });

  it("accepts a single answer, or only the text in their own words", () => {
    expect(validateTestimonial(form({ outcome: "Senior offer" })).ok).toBe(true);
    expect(validateTestimonial(form({ quote: "Very useful" })).ok).toBe(true);
  });

  it("rejects a response with no answer (who to recommend to alone is not enough)", () => {
    expect(validateTestimonial(form({ recommend: "Everyone", situation: "  " }))).toEqual({ ok: false, lang: "fa" });
  });

  it("requires a name, a way to show it and consent", () => {
    expect(validateTestimonial(form({ outcome: "x", name: " " })).ok).toBe(false);
    expect(validateTestimonial(form({ outcome: "x", display: "" })).ok).toBe(false);
    expect(validateTestimonial(form({ outcome: "x", display: "nickname" })).ok).toBe(false);
    expect(validateTestimonial(form({ outcome: "x", consent: "" })).ok).toBe(false);
  });

  it("rejects a link that is not a web address", () => {
    expect(validateTestimonial(form({ outcome: "x", link: "javascript:alert(1)" })).ok).toBe(false);
    expect(validateTestimonial(form({ outcome: "x", link: "linkedin.com/in/sara" })).ok).toBe(false);
  });

  it("rejects answers over the limit", () => {
    expect(validateTestimonial(form({ outcome: "x".repeat(TESTIMONIAL_LIMITS.outcome + 1) })).ok).toBe(false);
    expect(validateTestimonial(form({ outcome: "x".repeat(TESTIMONIAL_LIMITS.outcome) })).ok).toBe(true);
  });

  it("rejects an unknown language", () => {
    expect(validateTestimonial(form({ outcome: "x", lang: "de" }))).toEqual({ ok: false, lang: "en" });
  });
});

describe("alertMessages", () => {
  const base = {
    lang: "en" as const,
    name: "Sara",
    situation: "",
    worked: "",
    outcome: "Senior offer",
    recommend: "",
    quote: "",
    display: "full" as const,
    role: "",
    link: "",
  };

  it("lists the answers given and says when the text is left to Amin", () => {
    const [text, ...rest] = alertMessages(base);
    expect(rest).toEqual([]);
    expect(text).toContain("New testimonial from Sara");
    expect(text).toContain("Show as: full name");
    expect(text).toContain("What changed afterwards:\nSenior offer");
    expect(text).not.toContain("Before, and why they booked");
    expect(text).toContain("write a short version");
  });

  it("splits long responses to fit Telegram's limit", () => {
    const long = "x".repeat(TESTIMONIAL_LIMITS.situation);
    const messages = alertMessages({ ...base, situation: long, worked: long, outcome: long, quote: long });
    expect(messages.length).toBeGreaterThan(1);
    for (const m of messages) expect(m.length).toBeLessThanOrEqual(4000);
    expect(messages.join("").replace(/[^x]/g, "").length).toBeGreaterThanOrEqual(4 * long.length);
  });
});
