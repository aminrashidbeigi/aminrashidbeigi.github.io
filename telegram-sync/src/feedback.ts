// Anonymous table talk feedback in the bot. worker/ stores each response in the
// aminrb-table-talks database (bound here as TALKS_DB) and sends alert() to Amin. /feedback (or
// the "Feedback" key) shows one button per session; a session's report collects every answer,
// with the takeaways people allowed to share in their own block, ready for the channel summary.

import type { Reply } from "./applications";

export interface FeedbackRow {
  talk: string;
  rating: number | null;
  improve: string;
  takeaway: string;
  share: number | boolean;
  topic: string;
}

interface Db {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      all<T>(): Promise<{ results: T[] }>;
    };
  };
}

// Telegram allows 4096 characters per message; a report longer than this is split.
const MESSAGE_CHARS = 4000;

// Callback data: fb|<slug> a session's report, fb| all sessions.
export function isFeedbackCallback(data: string | undefined): boolean {
  return /^fb\|/.test(data ?? "");
}

export function parseFeedbackCallback(data: string | undefined): { talk: string | null } | null {
  const [prefix, talk] = (data ?? "").split("|");
  if (prefix !== "fb") return null;
  if (!talk) return { talk: null };
  return /^[a-z0-9-]+$/.test(talk) ? { talk } : null;
}

function stars(rating: number): string {
  return `${"★".repeat(rating)}${"☆".repeat(5 - rating)} (${rating}/5)`;
}

// The private message Amin gets for each response.
export function alert(row: FeedbackRow): Reply {
  const lines = [`💬 Table talk feedback: ${row.talk}`];
  if (row.rating) lines.push(`Useful: ${stars(row.rating)}`);
  if (row.improve) lines.push(`\nKeep or change:\n${row.improve}`);
  if (row.takeaway) lines.push(`\nTakeaway (${row.share ? "OK to share without a name" : "not to share"}):\n${row.takeaway}`);
  if (row.topic) lines.push(`\nTopic idea:\n${row.topic}`);
  const button = `fb|${row.talk}`;
  return {
    text: lines.join("\n"),
    reply_markup:
      button.length <= 64 ? { inline_keyboard: [[{ text: `All feedback for ${row.talk}`, callback_data: button }]] } : undefined,
  };
}

export function overview(rows: { talk: string; n: number; avg: number | null }[]): Reply {
  if (!rows.length) return { text: "No table talk feedback yet." };
  const lines = rows.map((r) => `${r.talk}: ${r.n} ${r.n === 1 ? "response" : "responses"}${r.avg ? ` · ★ ${r.avg.toFixed(1)}` : ""}`);
  return {
    text: `💬 Table talk feedback\n\n${lines.join("\n")}\n\nTap a session for everything people wrote.`,
    reply_markup: {
      inline_keyboard: rows.filter((r) => `fb|${r.talk}`.length <= 64).map((r) => [{ text: r.talk, callback_data: `fb|${r.talk}` }]),
    },
  };
}

// Everything for one session, grouped by question. Returns one or more message texts.
export function report(talk: string, rows: FeedbackRow[]): string[] {
  if (!rows.length) return [`No feedback for ${talk} yet.`];
  const rated = rows.filter((r) => r.rating).map((r) => r.rating as number);
  const average = rated.length ? (rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(1) : "";
  const spread = [5, 4, 3, 2, 1]
    .map((n) => [n, rated.filter((r) => r === n).length])
    .filter(([, count]) => count)
    .map(([n, count]) => `${n}★×${count}`)
    .join(" ");

  const section = (title: string, items: string[]) =>
    items.length ? [`\n${title} (${items.length})`, ...items.map((t) => `• ${t}`)] : [];

  const lines = [
    `💬 Feedback for ${talk}: ${rows.length} ${rows.length === 1 ? "response" : "responses"}`,
    average ? `Useful: ★ ${average} from ${rated.length} (${spread})` : "No ratings.",
    ...section("✅ Takeaways OK to share without names", rows.filter((r) => r.takeaway && r.share).map((r) => r.takeaway)),
    ...section("🔒 Takeaways not to share", rows.filter((r) => r.takeaway && !r.share).map((r) => r.takeaway)),
    ...section("🔧 Keep or change", rows.filter((r) => r.improve).map((r) => r.improve)),
    ...section("💡 Topic ideas", rows.filter((r) => r.topic).map((r) => r.topic)),
  ];
  return split(lines.join("\n"));
}

// Splits at line breaks so no message is longer than Telegram allows.
export function split(text: string, limit = MESSAGE_CHARS): string[] {
  const parts: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    for (let piece = line; ; ) {
      const room = limit - (current ? current.length + 1 : 0);
      if (piece.length <= room) {
        current = current ? `${current}\n${piece}` : piece;
        break;
      }
      if (current) {
        parts.push(current);
        current = "";
        continue;
      }
      parts.push(piece.slice(0, limit));
      piece = piece.slice(limit);
    }
  }
  if (current) parts.push(current);
  return parts;
}

export async function sessions(db: Db): Promise<Reply> {
  const { results } = await db
    .prepare("SELECT talk, COUNT(*) AS n, AVG(rating) AS avg FROM feedback GROUP BY talk ORDER BY MAX(created_at) DESC")
    .bind()
    .all<{ talk: string; n: number; avg: number | null }>();
  return overview(results);
}

export async function sessionReport(db: Db, talk: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT talk, rating, improve, takeaway, share, topic FROM feedback WHERE talk = ? ORDER BY id")
    .bind(talk)
    .all<FeedbackRow>();
  return report(talk, results);
}
