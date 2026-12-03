// Validation for table talk applications. Fields and limits match the form in
// layouts/partials/apply-form.html: email is required, everything else is optional.

export const LIMITS = {
  email: 120,
  name: 80,
  role: 80,
  workplace: 100,
} as const;

export const CHOICES = {
  experience: ["0-2", "3-5", "6-10", "10+"],
} as const;

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type Lang = "en" | "fa";

export interface Application {
  talk: string;
  lang: Lang;
  email: string;
  // Optional fields are "" when left empty.
  name: string;
  role: string;
  workplace: string;
  experience: string;
}

export type Validation =
  | { ok: true; value: Application }
  // talk and lang are kept when they are valid, so the caller can redirect back to the right page.
  | { ok: false; talk?: string; lang: Lang };

interface FormLike {
  get(name: string): unknown;
}

export function isSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG.test(value);
}

export function parseLang(value: unknown): Lang {
  return value === "fa" ? "fa" : "en";
}

// "" for a missing or blank field, null when the field is too long.
function text(form: FormLike, field: keyof typeof LIMITS): string | null {
  const raw = form.get(field);
  const value = typeof raw === "string" ? raw.trim() : "";
  return value.length > LIMITS[field] ? null : value;
}

// "" for a missing field, null for a value that is not one of the choices.
function choice(form: FormLike, field: keyof typeof CHOICES): string | null {
  const raw = form.get(field);
  const value = typeof raw === "string" ? raw : "";
  return value === "" || (CHOICES[field] as readonly string[]).includes(value) ? value : null;
}

export function validate(form: FormLike): Validation {
  const talk = form.get("talk");
  const rawLang = form.get("lang");
  const lang = parseLang(rawLang);
  const email = text(form, "email");
  const fields = {
    name: text(form, "name"),
    role: text(form, "role"),
    workplace: text(form, "workplace"),
    experience: choice(form, "experience"),
  };

  if (!isSlug(talk)) return { ok: false, lang };
  if (rawLang !== "en" && rawLang !== "fa") return { ok: false, talk, lang };
  if (!email || !EMAIL.test(email)) return { ok: false, talk, lang };
  if (Object.values(fields).some((v) => v === null)) return { ok: false, talk, lang };

  return {
    ok: true,
    value: {
      talk,
      lang,
      email,
      name: fields.name!,
      role: fields.role!,
      workplace: fields.workplace!,
      experience: fields.experience!,
    },
  };
}

// Feedback after a session, from layouts/table-talks/feedback.html. Anonymous: no name or
// email. Every question is optional, but an empty form is rejected.

export const FEEDBACK_LIMITS = {
  improve: 1500,
  takeaway: 1500,
  topic: 300,
} as const;

export interface Feedback {
  talk: string;
  lang: Lang;
  rating: number | null; // 1-5, null when skipped
  improve: string; // what to keep or change next time
  takeaway: string; // a takeaway or decision they leave with
  share: boolean; // the takeaway may be quoted, without a name, in the public summary
  topic: string; // a question for a future table talk
}

export type FeedbackValidation = { ok: true; value: Feedback } | { ok: false; talk?: string; lang: Lang };

function feedbackText(form: FormLike, field: keyof typeof FEEDBACK_LIMITS): string | null {
  const raw = form.get(field);
  const value = typeof raw === "string" ? raw.trim().replace(/\r\n?/g, "\n") : "";
  return value.length > FEEDBACK_LIMITS[field] ? null : value;
}

export function validateFeedback(form: FormLike): FeedbackValidation {
  const talk = form.get("talk");
  const rawLang = form.get("lang");
  const lang = parseLang(rawLang);
  if (!isSlug(talk)) return { ok: false, lang };
  if (rawLang !== "en" && rawLang !== "fa") return { ok: false, talk, lang };

  const rawRating = form.get("rating");
  const rating = typeof rawRating === "string" && rawRating !== "" ? rawRating : null;
  if (rating !== null && !/^[1-5]$/.test(rating)) return { ok: false, talk, lang };

  const improve = feedbackText(form, "improve");
  const takeaway = feedbackText(form, "takeaway");
  const topic = feedbackText(form, "topic");
  if (improve === null || takeaway === null || topic === null) return { ok: false, talk, lang };
  if (rating === null && !improve && !takeaway && !topic) return { ok: false, talk, lang };

  return {
    ok: true,
    value: {
      talk,
      lang,
      rating: rating === null ? null : Number(rating),
      improve,
      takeaway,
      share: takeaway !== "" && form.get("share") === "1",
      topic,
    },
  };
}

// A testimonial from someone Amin mentored, from layouts/mentoring/testimonial.html. Amin sends
// the link himself. The name, a way to show it and consent to publish are required; the four
// questions and the testimonial in their own words are optional, but at least one is answered.

export const TESTIMONIAL_LIMITS = {
  name: 80,
  situation: 1500, // where they were before, and what made them book
  worked: 1500, // what we worked on, and what was most useful
  outcome: 1500, // what changed afterwards
  recommend: 600, // who they would recommend the sessions to
  quote: 1500, // the testimonial in their own words
  role: 100, // role and where they are based, as shown under the quote
  link: 200, // LinkedIn or another profile
} as const;

export const DISPLAY = ["full", "short", "anonymous"] as const;
export type Display = (typeof DISPLAY)[number];

export interface Testimonial {
  lang: Lang;
  name: string;
  situation: string;
  worked: string;
  outcome: string;
  recommend: string;
  quote: string;
  display: Display; // full name | first name and initial | no name
  role: string;
  link: string;
}

export type TestimonialValidation = { ok: true; value: Testimonial } | { ok: false; lang: Lang };

const LINK = /^https?:\/\/[^\s/]+\.[^\s]+$/i;

function testimonialText(form: FormLike, field: keyof typeof TESTIMONIAL_LIMITS): string | null {
  const raw = form.get(field);
  const value = typeof raw === "string" ? raw.trim().replace(/\r\n?/g, "\n") : "";
  return value.length > TESTIMONIAL_LIMITS[field] ? null : value;
}

export function validateTestimonial(form: FormLike): TestimonialValidation {
  const rawLang = form.get("lang");
  const lang = parseLang(rawLang);
  if (rawLang !== "en" && rawLang !== "fa") return { ok: false, lang };

  const fields = Object.fromEntries(
    (Object.keys(TESTIMONIAL_LIMITS) as (keyof typeof TESTIMONIAL_LIMITS)[]).map((k) => [k, testimonialText(form, k)]),
  ) as Record<keyof typeof TESTIMONIAL_LIMITS, string | null>;
  if (Object.values(fields).some((v) => v === null)) return { ok: false, lang };
  const v = fields as Record<keyof typeof TESTIMONIAL_LIMITS, string>;

  if (!v.name) return { ok: false, lang };
  if (!v.situation && !v.worked && !v.outcome && !v.quote) return { ok: false, lang };
  if (v.link && !LINK.test(v.link)) return { ok: false, lang };
  const display = form.get("display");
  if (!(DISPLAY as readonly unknown[]).includes(display)) return { ok: false, lang };
  if (form.get("consent") !== "1") return { ok: false, lang };

  return { ok: true, value: { lang, ...v, display: display as Display } };
}
