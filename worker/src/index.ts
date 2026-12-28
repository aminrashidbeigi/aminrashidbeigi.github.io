// Table talk applications for aminrb.me.
//
// POST /apply   stores an application in D1 and notifies Amin on Telegram. Applicants are
//               confirmed until the session's seats are taken, then waitlisted. A confirmed
//               applicant is invited to the session's Google Calendar event.
// GET  /seats   returns { confirmed, waitlist } for one session
// POST /feedback stores anonymous feedback once a session has started and notifies Amin
// POST /testimonial stores a mentee's testimonial and sends Amin their answers
//
// Routed at aminrb.me/api/*, so a leading /api is stripped from the path.

import { card } from "../../telegram-sync/src/applications";
import { syncInvite } from "../../telegram-sync/src/calendar";
import { alert as feedbackAlert } from "../../telegram-sync/src/feedback";
import { alertMessages as testimonialAlert } from "./testimonial";
import {
  isSlug,
  parseLang,
  validate,
  validateFeedback,
  validateTestimonial,
  type Application,
  type Feedback,
  type Lang,
  type Testimonial,
} from "./validate";

export interface Env {
  DB: D1Database;
  SITE_ORIGIN: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  // Optional. When set, the form must carry a valid Turnstile token.
  TURNSTILE_SECRET?: string;
  // When a session's feedback form accepts answers: from this many hours before it starts until
  // this many days after. Defaults: 3 hours, 7 days.
  FEEDBACK_OPENS_HOURS?: string;
  FEEDBACK_DAYS?: string;
  // Optional. Google OAuth for calendar invites; without them nobody is invited.
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REFRESH_TOKEN?: string;
}

export interface Talk {
  slug: string;
  lang: string;
  seats: number;
  status: "open" | "full" | "done";
  eventstart: string;
  calendarevent?: string | null; // Google Calendar event that confirmed applicants are invited to
}

type State = "confirmed" | "waitlist";

const TALKS_CACHE_SECONDS = 300;
const RETENTION_DAYS = 90;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api(?=\/)/, "");

    if (path === "/apply" && request.method === "POST") return apply(request, env, ctx);
    if (path === "/seats" && request.method === "GET") return seats(url, env);
    if (path === "/feedback" && request.method === "POST") return feedback(request, env, ctx);
    if (path === "/testimonial" && request.method === "POST") return testimonial(request, env, ctx);
    return new Response("Not found", { status: 404 });
  },

  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(cleanup(env));
  },
} satisfies ExportedHandler<Env>;

async function apply(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect(sitePath(env, "en", "/table-talks/?error=1"));
  }

  // Honeypot: look like a success, store nothing.
  const trap = form.get("website");
  if (typeof trap === "string" && trap !== "") {
    return redirect(thanksPath(env, parseLang(form.get("lang")), "confirmed"));
  }

  const result = validate(form);
  if (!result.ok) {
    return redirect(talkPath(env, result.lang, result.talk, "1"));
  }
  const app = result.value;

  if (env.TURNSTILE_SECRET && !(await turnstileOk(env.TURNSTILE_SECRET, form.get("cf-turnstile-response")))) {
    return redirect(talkPath(env, app.lang, app.talk, "1"));
  }

  let talks: Talk[];
  try {
    talks = await loadTalks(env);
  } catch {
    return redirect(talkPath(env, app.lang, app.talk, "1"));
  }
  // The same session appears once per site language. Accept until it ends while any copy is open or full,
  // and treat it as full when any copy says so.
  const known = talks.filter((t) => t.slug === app.talk);
  if (known.length === 0) {
    return redirect(talkPath(env, app.lang, undefined, "closed"));
  }
  const now = Date.now();
  const copies = known.filter((t) => (t.status === "open" || t.status === "full") && !talkOver(t, now));
  if (copies.length === 0) {
    return redirect(talkPath(env, app.lang, app.talk, "closed"));
  }

  const duplicate = await env.DB.prepare(
    "SELECT 1 FROM applications WHERE talk = ? AND lower(email) = lower(?) LIMIT 1",
  )
    .bind(app.talk, app.email)
    .first();
  if (duplicate) {
    return redirect(talkPath(env, app.lang, app.talk, "duplicate"));
  }

  const seatCount = Math.min(...copies.map((t) => t.seats));
  const full = copies.some((t) => t.status === "full");

  // Counting and inserting in one statement, so two applicants at the same moment cannot
  // both take the last seat.
  const row = await env.DB.prepare(
    `INSERT INTO applications (talk, lang, email, name, role, workplace, experience, state)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, CASE
       WHEN ?8 OR (SELECT COUNT(*) FROM applications WHERE talk = ?1 AND state = 'confirmed') >= ?9 THEN 'waitlist'
       ELSE 'confirmed' END)
     RETURNING id, state`,
  )
    .bind(app.talk, app.lang, app.email, app.name, app.role, app.workplace, app.experience, full ? 1 : 0, seatCount)
    .first<{ id: number; state: State }>();
  if (!row) return redirect(talkPath(env, app.lang, app.talk, "1"));

  ctx.waitUntil(afterApply(env, app, row.id, row.state, copies.find((t) => t.calendarevent) ?? copies[0]));

  return redirect(thanksPath(env, app.lang, row.state));
}

// Anonymous feedback: stores no name, email, IP address or time of day, and is kept (the
// retention cleanup leaves it alone). Open around the session, see feedbackOpen().
async function feedback(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect(feedbackPath(env, "en", undefined, "error=1"));
  }

  const trap = form.get("website");
  if (typeof trap === "string" && trap !== "") {
    const talk = form.get("talk");
    return redirect(feedbackPath(env, parseLang(form.get("lang")), isSlug(talk) ? talk : undefined, "sent=1"));
  }

  const result = validateFeedback(form);
  if (!result.ok) return redirect(feedbackPath(env, result.lang, result.talk, "error=1"));
  const entry = result.value;

  if (env.TURNSTILE_SECRET && !(await turnstileOk(env.TURNSTILE_SECRET, form.get("cf-turnstile-response")))) {
    return redirect(feedbackPath(env, entry.lang, entry.talk, "error=1"));
  }

  let talks: Talk[];
  try {
    talks = await loadTalks(env);
  } catch {
    return redirect(feedbackPath(env, entry.lang, entry.talk, "error=1"));
  }
  const talk = talks.find((t) => t.slug === entry.talk);
  if (!talk || !feedbackOpen(env, talk, Date.now())) {
    return redirect(feedbackPath(env, entry.lang, entry.talk, "error=closed"));
  }

  const row = await env.DB.prepare(
    `INSERT INTO feedback (talk, lang, rating, improve, takeaway, share, topic, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, date('now')) RETURNING id`,
  )
    .bind(entry.talk, entry.lang, entry.rating, entry.improve, entry.takeaway, entry.share ? 1 : 0, entry.topic)
    .first<{ id: number }>();
  if (!row) return redirect(feedbackPath(env, entry.lang, entry.talk, "error=1"));

  ctx.waitUntil(notifyFeedback(env, entry).catch(() => {}));
  return redirect(feedbackPath(env, entry.lang, entry.talk, "sent=1"));
}

// A testimonial from someone Amin mentored. Stored and sent to Amin; nothing is published by
// itself. No IP address or time of day is stored.
async function testimonial(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return redirect(testimonialPath(env, "en", "error=1"));
  }

  const lang = parseLang(form.get("lang"));
  const trap = form.get("website");
  if (typeof trap === "string" && trap !== "") return redirect(testimonialPath(env, lang, "sent=1"));

  const result = validateTestimonial(form);
  if (!result.ok) return redirect(testimonialPath(env, result.lang, "error=1"));
  const t = result.value;

  if (env.TURNSTILE_SECRET && !(await turnstileOk(env.TURNSTILE_SECRET, form.get("cf-turnstile-response")))) {
    return redirect(testimonialPath(env, t.lang, "error=1"));
  }

  const row = await env.DB.prepare(
    `INSERT INTO testimonials (lang, name, situation, worked, outcome, recommend, display, role, link, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, date('now')) RETURNING id`,
  )
    .bind(t.lang, t.name, t.situation, t.worked, t.outcome, t.recommend, t.display, t.role, t.link)
    .first<{ id: number }>();
  if (!row) return redirect(testimonialPath(env, t.lang, "error=1"));

  ctx.waitUntil(notifyTestimonial(env, t).catch(() => {}));
  return redirect(testimonialPath(env, t.lang, "sent=1"));
}

// A session is over an hour after it starts, whatever its status says. The site uses the same
// length (layouts/partials/talk-end.html).
export function talkOver(talk: Talk, now: number): boolean {
  return now >= Date.parse(talk.eventstart) + HOUR_MS;
}

export function feedbackOpen(env: Pick<Env, "FEEDBACK_OPENS_HOURS" | "FEEDBACK_DAYS">, talk: Talk, now: number): boolean {
  const number = (value: string | undefined, fallback: number) =>
    value !== undefined && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback;
  const start = Date.parse(talk.eventstart);
  const opens = start - number(env.FEEDBACK_OPENS_HOURS, 3) * HOUR_MS;
  const closes = start + number(env.FEEDBACK_DAYS, 7) * DAY_MS;
  return opens <= now && now <= closes;
}

async function seats(url: URL, env: Env): Promise<Response> {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": env.SITE_ORIGIN,
    "Cache-Control": "public, max-age=60",
  };
  const talk = url.searchParams.get("talk");
  if (!isSlug(talk)) {
    return new Response(JSON.stringify({ error: "unknown talk" }), { status: 400, headers });
  }
  const counts = await env.DB.prepare(
    `SELECT COUNT(*) FILTER (WHERE state = 'confirmed') AS confirmed,
            COUNT(*) FILTER (WHERE state = 'waitlist') AS waitlist
     FROM applications WHERE talk = ?`,
  )
    .bind(talk)
    .first<{ confirmed: number; waitlist: number }>();
  return new Response(JSON.stringify({ confirmed: counts?.confirmed ?? 0, waitlist: counts?.waitlist ?? 0 }), {
    headers,
  });
}

async function confirmedCount(env: Env, talk: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE talk = ? AND state = 'confirmed'")
    .bind(talk)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// The site's machine-readable session list, cached for five minutes with the Cache API.
async function loadTalks(env: Env): Promise<Talk[]> {
  const source = `${env.SITE_ORIGIN}/table-talks/index.json`;
  const cache = caches.default;
  let response = await cache.match(source);
  if (!response) {
    const fresh = await fetch(source);
    if (!fresh.ok) throw new Error(`talks list: HTTP ${fresh.status}`);
    response = new Response(await fresh.text(), {
      headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${TALKS_CACHE_SECONDS}` },
    });
    await cache.put(source, response.clone());
  }
  return (await response.json()) as Talk[];
}

// Invites a confirmed applicant, then tells Amin, including whether the invite went out.
async function afterApply(env: Env, app: Application, id: number, state: State, talk: Talk): Promise<void> {
  const invite = state === "confirmed" ? await syncInvite(env, talk, app.email, true) : "";
  await notify(env, app, id, state, invite).catch(() => {});
}

// One private message to Amin, with buttons to confirm, waitlist or decline. The buttons are
// handled by the telegram-sync Worker, which receives the bot's updates. The bot never contacts
// applicants or posts in the channel; Google sends them the calendar invitation.
async function notify(env: Env, app: Application, id: number, state: State, invite: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  const message = card({ ...app, id, state });
  if (invite) message.text += `\n${invite}`;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, ...message }),
  });
}

async function notifyFeedback(env: Env, entry: Feedback): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, ...feedbackAlert(entry) }),
  });
}

async function notifyTestimonial(env: Env, t: Testimonial): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  for (const text of testimonialAlert(t)) {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, link_preview_options: { is_disabled: true } }),
    });
  }
}

async function turnstileOk(secret: string, token: unknown): Promise<boolean> {
  if (typeof token !== "string" || token === "") return false;
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const outcome = (await response.json()) as { success?: boolean };
  return outcome.success === true;
}

// Deletes applications 90 days after their session. Rows for sessions that are no longer
// on the site are deleted 180 days after they were created. Feedback is anonymous and kept.
// Testimonials are permanent: never delete from the testimonials table here (test/local.sh checks).
async function cleanup(env: Env): Promise<void> {
  const talks = await loadTalks(env);
  const cutoff = Date.now() - RETENTION_DAYS * DAY_MS;
  const expired = new Set(talks.filter((t) => Date.parse(t.eventstart) < cutoff).map((t) => t.slug));
  const statements = [...expired].map((slug) => env.DB.prepare("DELETE FROM applications WHERE talk = ?").bind(slug));

  const known = [...new Set(talks.map((t) => t.slug))];
  const placeholders = known.map(() => "?").join(", ");
  statements.push(
    env.DB.prepare(
      `DELETE FROM applications WHERE created_at < datetime('now', '-180 days')` +
        (known.length ? ` AND talk NOT IN (${placeholders})` : ""),
    ).bind(...known),
  );
  await env.DB.batch(statements);
}

function sitePath(env: Env, lang: Lang, path: string): string {
  return `${env.SITE_ORIGIN}${lang === "fa" ? "/fa" : ""}${path}`;
}

function talkPath(env: Env, lang: Lang, talk: string | undefined, error: string): string {
  return sitePath(env, lang, talk ? `/table-talks/${talk}/?error=${error}#apply` : `/table-talks/?error=${error}`);
}

function feedbackPath(env: Env, lang: Lang, talk: string | undefined, query: string): string {
  return sitePath(env, lang, `/table-talks/feedback/?${talk ? `talk=${talk}&` : ""}${query}`);
}

function testimonialPath(env: Env, lang: Lang, query: string): string {
  return sitePath(env, lang, `/mentoring/testimonial/?${query}`);
}

function thanksPath(env: Env, lang: Lang, state: State): string {
  return sitePath(env, lang, `/table-talks/thanks/${state === "waitlist" ? "?waitlist=1" : ""}`);
}

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location } });
}
