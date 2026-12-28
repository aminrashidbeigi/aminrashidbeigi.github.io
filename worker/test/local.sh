#!/bin/sh
# End-to-end check against `wrangler dev` with a local D1 database.
# Serves test/fixtures as the site (one open, one full and one finished session)
# and posts the application form to the Worker in each scenario.
set -eu
cd "$(dirname "$0")/.."

SITE_PORT=8799
WORKER_PORT=8798
WORKER="http://localhost:$WORKER_PORT/api"
STATE=$(mktemp -d)

cleanup() { kill "$SITE_PID" "$WORKER_PID" 2>/dev/null || true; rm -rf "$STATE"; }
trap cleanup EXIT

# The fixtures plus recent-talk, which started yesterday, so its feedback form is open.
mkdir -p "$STATE/site/table-talks"
python3 - test/fixtures/table-talks/index.json "$STATE/site/table-talks/index.json" <<'PY'
import datetime, json, sys
talks = json.load(open(sys.argv[1]))
start = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%S+00:00")
talks += [{"slug": "recent-talk", "lang": lang, "seats": 7, "status": "done", "eventstart": start} for lang in ("en", "fa")]
# Past, but nobody marked it done.
talks += [{"slug": "past-talk", "lang": lang, "seats": 7, "status": "open", "eventstart": start} for lang in ("en", "fa")]
json.dump(talks, open(sys.argv[2], "w"))
PY
python3 -m http.server "$SITE_PORT" -d "$STATE/site" >/dev/null 2>&1 & SITE_PID=$!
npx wrangler d1 execute DB --local --persist-to "$STATE" --file schema.sql >/dev/null
npx wrangler dev --port "$WORKER_PORT" --persist-to "$STATE" \
  --var "SITE_ORIGIN:http://localhost:$SITE_PORT" --test-scheduled >"$STATE/dev.log" 2>&1 & WORKER_PID=$!
until curl -s -o /dev/null "http://localhost:$WORKER_PORT/"; do sleep 0.5; done

failures=0
apply() { # expected-location-suffix, form fields...
  expected=$1; shift
  location=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$@" "$WORKER/apply")
  case "$location" in
    "303 http://localhost:$SITE_PORT$expected") echo "ok    $expected" ;;
    *) echo "FAIL  expected 303 $expected, got $location"; failures=$((failures + 1)) ;;
  esac
}
valid() { # talk, email, lang, [experience]
  echo -d talk="$1" -d lang="$3" -d email="$2" -d role=Engineer -d workplace=Startup/Germany -d experience="${4:-3-5}"
}
sql() { npx wrangler d1 execute DB --local --persist-to "$STATE" --json --command "$1" | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["results"])'; }

echo "valid submit";            apply "/fa/table-talks/thanks/"                                $(valid open-talk sara@example.com fa)
echo "full session";            apply "/table-talks/thanks/?waitlist=1"                        $(valid full-talk omid@example.com en)
echo "trap field";              apply "/fa/table-talks/thanks/"                                $(valid open-talk bot@example.com fa) -d website=http://spam.example
echo "unknown talk";            apply "/fa/table-talks/?error=closed"                          $(valid no-such-talk sara@example.com fa)
echo "finished talk";           apply "/fa/table-talks/done-talk/?error=closed#apply"          $(valid done-talk sara@example.com fa)
echo "past, still marked open"; apply "/fa/table-talks/past-talk/?error=closed#apply"        $(valid past-talk sara@example.com fa)
echo "duplicate (case differs)"; apply "/fa/table-talks/open-talk/?error=duplicate#apply"      $(valid open-talk SARA@example.com fa)
echo "invalid choice";          apply "/fa/table-talks/open-talk/?error=1#apply"               $(valid open-talk neda@example.com fa 40)
echo "email only";              apply "/fa/table-talks/thanks/"                                -d talk=open-talk -d lang=fa -d email=mina@example.com
confirmed=$(sql "SELECT email FROM applications WHERE talk = 'open-talk' AND state = 'confirmed' ORDER BY id")
[ "$confirmed" = "[{'email': 'sara@example.com'}, {'email': 'mina@example.com'}]" ] && echo "ok    open session confirms applicants" || { echo "FAIL  confirmed $confirmed"; failures=$((failures + 1)); }
echo "last seat";               apply "/table-talks/thanks/"                                   $(valid open-talk last@example.com en)
sql "INSERT INTO applications (talk, lang, email, state) SELECT 'open-talk', 'fa', 'p' || value || '@example.com', 'confirmed' FROM json_each('[1,2,3,4]')" >/dev/null
echo "open but seats confirmed"; apply "/table-talks/thanks/?waitlist=1"                       $(valid open-talk late@example.com en)

echo
echo "stored rows:"
sql "SELECT talk, email, workplace, state FROM applications WHERE email NOT LIKE 'p_@example.com' ORDER BY id"
rows=$(sql "SELECT COUNT(*) AS n FROM applications WHERE email = 'bot@example.com'")
[ "$rows" = "[{'n': 0}]" ] && echo "ok    trap submission not stored" || { echo "FAIL  trap submission stored"; failures=$((failures + 1)); }

seats=$(curl -s -D "$STATE/h" "$WORKER/seats?talk=open-talk")
[ "$seats" = '{"confirmed":7,"waitlist":1}' ] && echo "ok    /seats -> $seats" || { echo "FAIL  /seats -> $seats"; failures=$((failures + 1)); }
grep -qi "access-control-allow-origin: http://localhost:$SITE_PORT" "$STATE/h" && echo "ok    CORS header" || { echo "FAIL  CORS header"; failures=$((failures + 1)); }
code=$(curl -s -o /dev/null -w '%{http_code}' "$WORKER/other")
[ "$code" = 404 ] && echo "ok    other paths -> 404" || { echo "FAIL  other paths -> $code"; failures=$((failures + 1)); }

feedback() { # expected-location-suffix, form fields...
  expected=$1; shift
  location=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$@" "$WORKER/feedback")
  case "$location" in
    "303 http://localhost:$SITE_PORT$expected") echo "ok    $expected" ;;
    *) echo "FAIL  expected 303 $expected, got $location"; failures=$((failures + 1)) ;;
  esac
}
echo "feedback, full";          feedback "/fa/table-talks/feedback/?talk=recent-talk&sent=1"     -d talk=recent-talk -d lang=fa -d rating=4 -d improve=More -d takeaway=Pair -d share=1 -d topic=On-call
echo "feedback, rating only";   feedback "/table-talks/feedback/?talk=recent-talk&sent=1"        -d talk=recent-talk -d lang=en -d rating=5
echo "feedback, empty";         feedback "/fa/table-talks/feedback/?talk=recent-talk&error=1"    -d talk=recent-talk -d lang=fa -d improve=" "
echo "feedback, bad rating";    feedback "/fa/table-talks/feedback/?talk=recent-talk&error=1"    -d talk=recent-talk -d lang=fa -d rating=9
echo "feedback, not started";   feedback "/fa/table-talks/feedback/?talk=open-talk&error=closed" -d talk=open-talk -d lang=fa -d rating=4
echo "feedback, over a week after"; feedback "/table-talks/feedback/?talk=done-talk&error=closed" -d talk=done-talk -d lang=en -d rating=4
echo "feedback, unknown talk";  feedback "/fa/table-talks/feedback/?talk=no-such-talk&error=closed" -d talk=no-such-talk -d lang=fa -d rating=4
echo "feedback, trap field";    feedback "/fa/table-talks/feedback/?talk=recent-talk&sent=1"     -d talk=recent-talk -d lang=fa -d rating=1 -d website=http://spam.example
stored=$(sql "SELECT talk, lang, rating, improve, takeaway, share, topic FROM feedback ORDER BY id")
[ "$stored" = "[{'talk': 'recent-talk', 'lang': 'fa', 'rating': 4, 'improve': 'More', 'takeaway': 'Pair', 'share': 1, 'topic': 'On-call'}, {'talk': 'recent-talk', 'lang': 'en', 'rating': 5, 'improve': '', 'takeaway': '', 'share': 0, 'topic': ''}]" ] \
  && echo "ok    feedback stored, rejected and trap responses not stored"
dates=$(sql "SELECT COUNT(*) AS n FROM feedback WHERE created_at = date('now')")
[ "$dates" = "[{'n': 2}]" ] && echo "ok    feedback stores the date only" || { echo "FAIL  feedback dates $dates"; failures=$((failures + 1)); } || { echo "FAIL  feedback rows $stored"; failures=$((failures + 1)); }

testimonial() { # expected-location-suffix, form fields...
  expected=$1; shift
  location=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$@" "$WORKER/testimonial")
  case "$location" in
    "303 http://localhost:$SITE_PORT$expected") echo "ok    $expected" ;;
    *) echo "FAIL  expected 303 $expected, got $location"; failures=$((failures + 1)) ;;
  esac
}
echo "testimonial, full";       testimonial "/fa/mentoring/testimonial/?sent=1"  -d lang=fa -d name=Sara -d situation=Stuck -d worked=CV -d outcome=Offer -d recommend=Engineers -d display=short -d role="Engineer, Berlin" -d link=https://www.linkedin.com/in/sara -d consent=1
echo "testimonial, one answer"; testimonial "/mentoring/testimonial/?sent=1"     -d lang=en -d name=Omid -d worked=Interviews -d display=anonymous -d consent=1
echo "testimonial, no answer";  testimonial "/mentoring/testimonial/?error=1"    -d lang=en -d name=Omid -d recommend=All -d display=full -d consent=1
echo "testimonial, no consent"; testimonial "/fa/mentoring/testimonial/?error=1" -d lang=fa -d name=Sara -d outcome=Offer -d display=full
echo "testimonial, bad link";   testimonial "/mentoring/testimonial/?error=1"    -d lang=en -d name=Sara -d outcome=Offer -d display=full -d consent=1 -d link=javascript:alert
echo "testimonial, trap field"; testimonial "/mentoring/testimonial/?sent=1"     -d lang=en -d name=Bot -d outcome=Spam -d display=full -d consent=1 -d website=http://spam.example
stored=$(sql "SELECT lang, name, situation, worked, outcome, display, role, link FROM testimonials ORDER BY id")
[ "$stored" = "[{'lang': 'fa', 'name': 'Sara', 'situation': 'Stuck', 'worked': 'CV', 'outcome': 'Offer', 'display': 'short', 'role': 'Engineer, Berlin', 'link': 'https://www.linkedin.com/in/sara'}, {'lang': 'en', 'name': 'Omid', 'situation': '', 'worked': 'Interviews', 'outcome': '', 'display': 'anonymous', 'role': '', 'link': ''}]" ] \
  && echo "ok    testimonials stored, rejected and trap responses not stored" || { echo "FAIL  testimonial rows $stored"; failures=$((failures + 1)); }

echo "retention cleanup"
sql "INSERT INTO applications (talk, lang, email, created_at) VALUES
  ('old-talk', 'en', 'old', datetime('now', '-200 days')),
  ('gone-talk', 'en', 'orphan', datetime('now', '-200 days')),
  ('gone-talk', 'en', 'recent-orphan', datetime('now', '-10 days'))" >/dev/null
sql "INSERT INTO feedback (talk, lang, rating, topic, created_at) VALUES
  ('old-talk', 'en', 3, 'old', datetime('now', '-200 days')),
  ('gone-talk', 'en', 3, 'orphan', datetime('now', '-200 days'))" >/dev/null
sql "INSERT INTO testimonials (lang, name, outcome, display, created_at) VALUES ('en', 'Old mentee', 'Offer', 'full', date('now', '-1000 days'))" >/dev/null
curl -s -o /dev/null "http://localhost:$WORKER_PORT/__scheduled?cron=17+3+*+*+*"
left=$(sql "SELECT email FROM applications WHERE email IN ('old', 'orphan', 'recent-orphan', 'sara@example.com') ORDER BY email")
[ "$left" = "[{'email': 'recent-orphan'}, {'email': 'sara@example.com'}]" ] && echo "ok    cleanup kept recent rows, deleted expired ones" || { echo "FAIL  cleanup left $left"; failures=$((failures + 1)); }

left=$(sql "SELECT topic FROM feedback WHERE topic IN ('old', 'orphan', 'On-call') ORDER BY topic")
[ "$left" = "[{'topic': 'On-call'}, {'topic': 'old'}, {'topic': 'orphan'}]" ] && echo "ok    cleanup kept feedback" || { echo "FAIL  feedback cleanup left $left"; failures=$((failures + 1)); }

left=$(sql "SELECT name FROM testimonials ORDER BY id")
[ "$left" = "[{'name': 'Sara'}, {'name': 'Omid'}, {'name': 'Old mentee'}]" ] && echo "ok    cleanup kept every testimonial" || { echo "FAIL  testimonials after cleanup $left"; failures=$((failures + 1)); }

echo
[ "$failures" -eq 0 ] && echo "all local checks passed" || { echo "$failures local check(s) failed"; exit 1; }
