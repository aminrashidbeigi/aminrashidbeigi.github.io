#!/bin/sh
# Browser test of the testimonial form, end to end: builds the real site with Hugo (posting to a
# local Worker, plus one sample testimonial), serves it, runs the Worker with `wrangler dev` and a
# local D1 database, and drives the pages in Google Chrome with Playwright (test/ui/*.ui.ts).
# Telegram and Turnstile are off, so nothing leaves this machine.
set -eu
cd "$(dirname "$0")/.."

SITE_PORT=8797
WORKER_PORT=8796
STATE=$(mktemp -d)

cleanup() { kill "${SITE_PID:-}" "${WORKER_PID:-}" 2>/dev/null || true; rm -rf "$STATE"; }
trap cleanup EXIT

# The site's data, plus one approved testimonial so the mentoring page shows the section.
cp -R ../data "$STATE/data"
python3 - "$STATE/data/testimonials.yaml" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
sample = """items:
  - name:
      en: "Sample Person"
      fa: "شخص نمونه"
    role: "Backend Engineer, Berlin"
    link: "https://www.linkedin.com/in/sample"
    original_lang: fa
    fa: "متن نمونه برای تست."
    en: "A sample testimonial for the UI test."
"""
# Only the sample, whatever is approved: `items` is the last key in the file.
assert text.count("\nitems:") == 1, "data/testimonials.yaml: keep items last; update test/ui.sh"
open(path, "w").write(text[:text.index("\nitems:") + 1] + sample)
PY
HUGO_DATADIR="$STATE/data" HUGO_PARAMS_APPLYENDPOINT="http://localhost:$WORKER_PORT/api" \
  hugo --quiet -s .. -d "$STATE/site" --baseURL "http://localhost:$SITE_PORT/"

python3 -m http.server "$SITE_PORT" -d "$STATE/site" >/dev/null 2>&1 & SITE_PID=$!
npx wrangler d1 execute DB --local --persist-to "$STATE/d1" --file schema.sql >/dev/null
npx wrangler dev --port "$WORKER_PORT" --persist-to "$STATE/d1" \
  --var "SITE_ORIGIN:http://localhost:$SITE_PORT" --var "TELEGRAM_BOT_TOKEN:" --var "TURNSTILE_SECRET:" \
  >"$STATE/dev.log" 2>&1 & WORKER_PID=$!
until curl -s -o /dev/null "http://localhost:$WORKER_PORT/"; do sleep 0.5; done
until curl -s -o /dev/null "http://localhost:$SITE_PORT/"; do sleep 0.2; done

UI_SITE="http://localhost:$SITE_PORT" UI_D1="$STATE/d1" npx playwright test "$@"
