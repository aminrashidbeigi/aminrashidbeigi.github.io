import { afterEach, describe, expect, it, vi } from "vitest";
import { eventToSync, nextGuests, setGuest, syncInvite } from "../src/calendar";

const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", GOOGLE_REFRESH_TOKEN: "refresh" };
const session = { slug: "testing-culture", seats: 7, eventstart: "2026-12-02T18:30:00+01:00", calendarevent: "ev1" };

// A fake Google: the token endpoint, then the event read and written with an ETag.
function fakeGoogle(attendees: { email: string }[], conflicts = 0) {
  const event = { etag: '"1"', attendees };
  const patches: { attendees: { email: string }[]; url: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "t" });
    if (init?.method === "PATCH") {
      if (conflicts-- > 0) return new Response(null, { status: 412 });
      const body = JSON.parse(String(init.body));
      patches.push({ ...body, url });
      event.attendees = body.attendees;
      return Response.json({ etag: '"2"' });
    }
    return Response.json(event);
  }));
  return { event, patches };
}

afterEach(() => vi.unstubAllGlobals());

describe("nextGuests", () => {
  it("adds a new guest and keeps the others", () => {
    expect(nextGuests([{ email: "a@x.com" }], "b@x.com", true)).toEqual([{ email: "a@x.com" }, { email: "b@x.com" }]);
  });
  it("removes a guest whatever the case of the email", () => {
    expect(nextGuests([{ email: "A@x.com" }, { email: "b@x.com" }], "a@X.com", false)).toEqual([{ email: "b@x.com" }]);
  });
  it("changes nothing when the guest is already in or already out", () => {
    expect(nextGuests([{ email: "a@x.com" }], "A@x.com", true)).toBeNull();
    expect(nextGuests([], "a@x.com", false)).toBeNull();
  });
});

describe("eventToSync", () => {
  const before = Date.parse("2026-12-01T12:00:00Z");
  it("uses the event before the session starts", () => {
    expect(eventToSync(session, before)).toBe("ev1");
  });
  it("leaves the event alone once the session started, so no-shows get no cancellation", () => {
    expect(eventToSync(session, Date.parse("2026-12-02T18:00:00Z"))).toBeUndefined();
  });
  it("does nothing for a session without an event", () => {
    expect(eventToSync({ ...session, calendarevent: null }, before)).toBeUndefined();
    expect(eventToSync(undefined, before)).toBeUndefined();
  });
});

describe("setGuest", () => {
  it("invites with sendUpdates=all so Google emails the invitation", async () => {
    const { patches } = fakeGoogle([{ email: "a@x.com" }]);
    expect(await setGuest(google, "ev1", "b@x.com", true)).toBe("invited");
    expect(patches).toHaveLength(1);
    expect(patches[0].url).toContain("/events/ev1?sendUpdates=all");
    expect(patches[0].attendees.map((a) => a.email)).toEqual(["a@x.com", "b@x.com"]);
  });

  it("reads again when someone else changed the event in between", async () => {
    const { patches } = fakeGoogle([], 1);
    expect(await setGuest(google, "ev1", "b@x.com", true)).toBe("invited");
    expect(patches).toHaveLength(1);
  });

  it("does not write when nothing changes", async () => {
    const { patches } = fakeGoogle([{ email: "b@x.com" }]);
    expect(await setGuest(google, "ev1", "b@x.com", true)).toBe("unchanged");
    expect(patches).toHaveLength(0);
  });
});

describe("syncInvite", () => {
  it("is a no-op without Google credentials", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await syncInvite({}, { ...session, eventstart: "2999-01-01T00:00:00Z" }, "a@x.com", true)).toBe("");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports a failure instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "invalid_grant" }, { status: 400 })));
    const note = await syncInvite(google, { ...session, eventstart: "2999-01-01T00:00:00Z" }, "a@x.com", true);
    expect(note).toBe("⚠️ calendar invite not updated: Google sign-in: invalid_grant");
  });
});
