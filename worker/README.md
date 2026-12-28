# Table talk applications and testimonials Worker

A Cloudflare Worker (free plan) that receives the application form on the
table talk pages (email required; name, role, where they work and years of experience
optional), stores applications in D1 and sends Amin a private Telegram
message for each one. Applicants are confirmed automatically until the
session's `seats` are taken (7, plus Amin makes eight), and everyone after
that goes to the waitlist. Confirmed applicants are added as guests to the
session's Google Calendar event, so Google emails them the invitation with the
date and the Meet link; the Worker sends nothing else to applicants and stores
no IP addresses.

| Route | What it does |
| --- | --- |
| `POST /api/apply` | Validates the form, rejects a second application with the same email, stores the row as `confirmed` or `waitlist`, notifies Amin, redirects `303` to the thank-you page |
| `GET /api/seats?talk=<slug>` | `{ "confirmed": n, "waitlist": w }`, used for "n of 7 seats taken · w on the waitlist"; at 7 the form switches to "Join the waitlist" |
| `POST /api/feedback` | Anonymous feedback after a session (see [Feedback](#feedback)): stores it, notifies Amin, redirects `303` back to the form with `sent=1` |
| `POST /api/testimonial` | A mentee's testimonial (see [Testimonials](#testimonials)): stores it, sends Amin the answers, redirects `303` back to the form with `sent=1` |
| anything else | `404` |

The Worker reads `https://aminrb.me/table-talks/index.json` (cached for five
minutes) to check that a session exists and is `open` or `full`. A session
that is `full`, or whose confirmed count has reached `seats`, gets new rows as
`waitlist`; otherwise they are `confirmed`. Counting and inserting is one SQL
statement, so two people submitting at once cannot both take the last seat.

## Setup (once)

```sh
cd worker
npm install
npx wrangler login

# 1. Database: copy the printed database_id into wrangler.jsonc
npx wrangler d1 create aminrb-table-talks
npx wrangler d1 execute DB --remote --file schema.sql

# 2. Telegram: this reuses the telegram-sync bot. Its webhook is unaffected, since this
#    Worker only calls sendMessage, and a reply to an alert just gets the sync bot's help text.
#    TELEGRAM_BOT_TOKEN = the same token as telegram-sync's BOT_TOKEN (@BotFather > /mybots > API Token)
#    TELEGRAM_CHAT_ID   = the same value as telegram-sync's OWNER_ID (your Telegram user id)
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID

# 3. Deploy. The route aminrb.me/api/* works because the domain's DNS is on Cloudflare.
npx wrangler deploy
```

The site posts to `params.applyEndpoint` in `config/_default/config.yml`
(`https://aminrb.me/api`). If the Worker ever moves to its `workers.dev`
address, set `workers_dev: true`, drop `routes`, and point `applyEndpoint` at
that address.

### Calendar invites

Each session has one event on Amin's Google Calendar (a.rashidbeigi@gmail.com) with a
Google Meet link, with guests unable to see each other or invite others. Its ID goes in
the session's front matter (both `index.md` and `index.fa.md`):

```yaml
calendarevent: 9pv35tq6vu0ca8k24irkhdlfjk
```

and is published in `/table-talks/index.json`. The event is in English, whatever the session's
language, and follows this template (18:30–19:30 Europe/Berlin unless the session says
otherwise; no "free" in it):

```text
Title: Table talk: <the session's English title>

An online table talk in <Persian|English>: one question, eight people, sixty minutes.

Cameras on. Nothing is recorded, and what is said stays in the room.

If you can't make it, let me know in advance (just reply to this email) so your seat can go to someone on the waitlist.

Details: https://aminrb.me/table-talks/<slug>/
```

Create it before the session page is published, so the first applicants are invited. A confirmed applicant is added as a guest
(`sendUpdates=all`, so Google sends the invitation). The bot's buttons keep the guest list in
line: **Confirm** adds them, **Move to waitlist** and **Decline** remove them (Google sends a
cancellation). Once the session has started nothing changes, so marking a no-show sends no
email. Amin's Telegram alert says "calendar invite sent", or why it failed. The shared code is
`telegram-sync/src/calendar.ts`.

Access is an OAuth client in the Google Cloud project `aminrb-table-talks` (app "aminrb table
talks", in production and unverified, which is fine since only Amin's account signs in). Both
this Worker and telegram-sync have `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and
`GOOGLE_REFRESH_TOKEN`. Without them nobody is invited and everything else works. If Google
ever revokes the refresh token, get a new one and store it in both Workers:

```sh
node scripts/google-token.mjs client.json token.txt   # client.json: {"client_id", "client_secret"}
npx wrangler secret put GOOGLE_REFRESH_TOKEN < token.txt
(cd ../telegram-sync && npx wrangler secret put GOOGLE_REFRESH_TOKEN < ../worker/token.txt)
rm token.txt
```

### Optional: Turnstile

Off by default. To turn it on, create a Turnstile widget for `aminrb.me` in the
Cloudflare dashboard, then:

```sh
npx wrangler secret put TURNSTILE_SECRET
```

and set `params.turnstileSiteKey` in the site config to the widget's site key.

## Running a session

Everything below works from Telegram:

- Each new application arrives already confirmed or waitlisted, as a card with buttons to
  change that (**Confirm · Move to waitlist · Decline · No-show**).
- **Table talks** (or `/apps`) in the bot chat shows the sessions; tap one to see everyone,
  then tap a person for the same buttons.

The buttons and `/apps` are handled by the telegram-sync Worker, which receives the bot's
updates and has this database bound as `TALKS_DB`. The `wrangler` commands below do the same
from a terminal.

1. Read the applicants:

   ```sh
   npx wrangler d1 execute DB --remote --command \
     "SELECT id, email, name, role, workplace, experience, state FROM applications WHERE talk = '<slug>' ORDER BY created_at"
   ```

2. The first seven are confirmed automatically and get the calendar invitation. To move someone
   by hand (this skips the calendar; use the bot's buttons to keep invites in line):

   ```sh
   npx wrangler d1 execute DB --remote --command \
     "UPDATE applications SET state = 'waitlist' WHERE id IN (...)"
   ```

3. Nothing to do when the seats are taken: new rows arrive as `waitlist` and the form reads
   "Join the waitlist". `status: full` in the front matter (both `index.md` and `index.fa.md`)
   is still there to close the seats early.

4. Someone cancelled: free the seat, then promote the first person on the waitlist:

   ```sh
   npx wrangler d1 execute DB --remote --command \
     "UPDATE applications SET state = 'declined' WHERE id = <cancelled id>"
   npx wrangler d1 execute DB --remote --command \
     "UPDATE applications SET state = 'confirmed' WHERE id = (SELECT id FROM applications WHERE talk = '<slug>' AND state = 'waitlist' ORDER BY created_at LIMIT 1)"
   ```

5. Registration closes by itself an hour after the start, on the site and in the Worker, and the
   site says there is no active table talk when no other session is planned. See who was still waiting (invite them first next time),
   mark no-shows, and set `status: done` in the front matter with the summary as
   the page body:

   ```sh
   npx wrangler d1 execute DB --remote --command \
     "SELECT name, email FROM applications WHERE talk = '<slug>' AND state = 'waitlist' ORDER BY created_at"
   npx wrangler d1 execute DB --remote --command \
     "UPDATE applications SET state = 'no_show' WHERE id IN (...)"
   ```

## Feedback

After a session, share the feedback form in the Meet chat (and later by email):

```text
https://aminrb.me/fa/table-talks/feedback/?talk=<slug>   # Persian session
https://aminrb.me/table-talks/feedback/?talk=<slug>      # English session
```

Without `?talk=`, the page lists the sessions whose feedback has opened, newest first: a card
goes to the form while feedback is open and to the session page once it has closed. The site
reads the window from `feedbackOpensHours` and `feedbackDays` in `config/_default/config.yml`;
keep those in line with the Worker's.

It is anonymous (no name, email, IP address or time of day, only the date) and every question
is optional: how useful it was (1-5), a takeaway or something they learned, whether that
takeaway may be shared without a name in the public summary, what was good and what to change,
and a topic idea. The Worker accepts it from 3 hours before the session's `eventstart` until
7 days after (`FEEDBACK_OPENS_HOURS` and `FEEDBACK_DAYS` in `wrangler.jsonc`), and rejects an
empty form. Each response is stored in the `feedback` table, which is kept (the retention
cleanup leaves it alone), and sent to Amin on Telegram.

In the bot, **Feedback** (or `/feedback`) lists the sessions; tap one, or send
`/feedback <slug>`, for everything people wrote, grouped by question. Takeaways marked as
shareable come first, ready for the channel post and the `status: done` summary on the session
page. Never quote the ones under "not to share".

The same from a terminal:

```sh
npx wrangler d1 execute DB --remote --command \
  "SELECT rating, takeaway, share, improve, topic FROM feedback WHERE talk = '<slug>' ORDER BY id"
```

The table is in `schema.sql`. Running it again (`npx wrangler d1 execute DB --remote --file
schema.sql`) only creates what is missing.

## Testimonials

Send someone you mentored the form, with their first name so it greets them:

```text
https://aminrb.me/mentoring/testimonial/?name=Sara      # English form
https://aminrb.me/fa/mentoring/testimonial/?name=سارا   # Persian form
```

The page is not linked from the site, not in the sitemap and `noindex`. It asks for their name
and four questions (where they were before and why they booked, what we worked on, what changed
afterwards, who they would recommend it to); Amin writes the short testimonial from the answers.
They also choose how their name appears (full name, first name and initial, or no name), and can
add their role and city and a LinkedIn link. Consent to publish is required, and at least one of
the first three questions must be answered.

Each response is stored in the `testimonials` table (no IP address or time of day) and sent to
Amin on Telegram, split over several messages when long. Nothing is published by itself:

1. Write the final 2-4 sentences from their answers, in their words (before, what we did, after).
2. Send it to them and get their OK.
3. Add it to `items` in `data/testimonials.yaml`. The `testimonials` shortcode on the mentoring
   page (both languages) shows the section once there is at least one.

From a terminal:

```sh
npx wrangler d1 execute DB --remote --command \
  "SELECT id, created_at, name, display, role, link, situation, worked, outcome, recommend FROM testimonials ORDER BY id DESC"
```

Testimonials are permanent: the daily retention cleanup never touches the `testimonials` table, and
`npm run test:local` fails if it ever does. The only deletion is by hand, when the person asks for
it (their right under the GDPR, as the privacy policy says):
`DELETE FROM testimonials WHERE id = <id>`, and take the item out of `data/testimonials.yaml`.

## Retention

The application form promises deletion 90 days after the session. A daily Cron Trigger
(included in the Workers free plan) deletes applications of sessions whose `eventstart`
is more than 90 days ago, and rows older than 180 days whose session is no
longer on the site.

If the cron is ever removed, run the same cleanup by hand for each finished session:

```sh
npx wrangler d1 execute DB --remote --command \
  "DELETE FROM applications WHERE talk = '<slug>'"   # once its session is 90 days past
```

## Development

```sh
npm test               # unit tests for validation
npm run typecheck
npm run test:local     # wrangler dev + local D1: valid, email-only, full, trap, unknown,
                       # finished, duplicate, invalid and over-capacity submits, /seats, feedback,
                       # testimonials, cleanup (which must keep every testimonial)
npm run test:ui        # the testimonial form in Chrome (Playwright): builds the real site with
                       # Hugo, fills in and sends the English and Persian forms, checks the stored
                       # rows, the error round trip and the testimonials on the mentoring page
```

`test:ui` uses the installed Google Chrome (`channel: "chrome"`), so it needs Chrome and Hugo but
no Playwright browser download. Neither test sends Telegram messages.

`test/local.sh` serves `test/fixtures` as the site, so it does not need Hugo.
Secrets for local runs go in `.dev.vars` (git-ignored); without them the
Telegram step is skipped.
