// Table talk calendar invites. Each session has one Google Calendar event on Amin's calendar
// (`calendarevent` in its front matter, published in /table-talks/index.json). Confirmed
// applicants are guests of that event, so Google emails them the invitation with the date and
// the Meet link; anyone moved to another state is removed, and Google emails a cancellation.
// Used by worker/ for new applications and by the bot's buttons for state changes.

export interface Google {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REFRESH_TOKEN?: string;
}

export interface Session {
  slug: string;
  seats: number;
  eventstart: string;
  calendarevent?: string | null;
}

interface Attendee {
  email: string;
  [key: string]: unknown;
}

export type GuestChange = "invited" | "removed" | "unchanged";

const TIMEOUT_MS = 10_000;
const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export function configured(google: Google): boolean {
  return Boolean(google.GOOGLE_CLIENT_ID && google.GOOGLE_CLIENT_SECRET && google.GOOGLE_REFRESH_TOKEN);
}

// The session's Google Calendar event, while it can still change: not before the session has an
// event, and not after it started (marking a no-show must not email them a cancellation).
export function eventToSync(session: Session | undefined, now = Date.now()): string | undefined {
  if (!session?.calendarevent) return undefined;
  return Date.parse(session.eventstart) > now ? session.calendarevent : undefined;
}

// The guest list after inviting or removing one email, or null when nothing changes.
export function nextGuests(attendees: Attendee[], email: string, invited: boolean): Attendee[] | null {
  const same = (a: Attendee) => a.email.toLowerCase() === email.toLowerCase();
  const present = attendees.some(same);
  if (invited === present) return null;
  return invited ? [...attendees, { email }] : attendees.filter((a) => !same(a));
}

// Invites or removes one guest. The event is read and written with its ETag, so two changes at
// the same moment cannot overwrite each other; on a conflict it reads again.
export async function setGuest(google: Google, eventId: string, email: string, invited: boolean): Promise<GuestChange> {
  const token = await accessToken(google);
  const url = `${API}/${encodeURIComponent(eventId)}`;
  const headers = { Authorization: `Bearer ${token}` };
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await fetch(`${url}?fields=etag,attendees`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!read.ok) throw new Error(`reading the event: HTTP ${read.status}`);
    const event = (await read.json()) as { etag: string; attendees?: Attendee[] };
    const guests = nextGuests(event.attendees ?? [], email, invited);
    if (!guests) return "unchanged";
    const write = await fetch(`${url}?sendUpdates=all&fields=etag`, {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json", "If-Match": event.etag },
      body: JSON.stringify({ attendees: guests }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (write.status === 412) continue;
    if (!write.ok) throw new Error(`updating the event: HTTP ${write.status}`);
    return invited ? "invited" : "removed";
  }
  throw new Error("the event kept changing; try again");
}

async function accessToken(google: Google): Promise<string> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: google.GOOGLE_CLIENT_ID ?? "",
      client_secret: google.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: google.GOOGLE_REFRESH_TOKEN ?? "",
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json()) as { access_token?: string; error?: string };
  if (!body.access_token) throw new Error(`Google sign-in: ${body.error ?? `HTTP ${response.status}`}`);
  return body.access_token;
}

// Keeps one applicant's invitation in line with their state. Returns a short note for Amin,
// or "" when there is nothing to say.
export async function syncInvite(
  google: Google,
  session: Session | undefined,
  email: string,
  confirmed: boolean,
): Promise<string> {
  const eventId = eventToSync(session);
  if (!eventId || !configured(google)) return "";
  try {
    const change = await setGuest(google, eventId, email, confirmed);
    return change === "invited" ? "calendar invite sent" : change === "removed" ? "removed from the calendar invite" : "";
  } catch (error) {
    return `⚠️ calendar invite not updated: ${error instanceof Error ? error.message : String(error)}`;
  }
}
