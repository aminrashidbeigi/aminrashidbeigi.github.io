// The private Telegram message Amin gets for each testimonial: every answer, labelled, so he
// can write the final text from it. Long answers are split over several messages.

import type { Testimonial } from "./validate";

// Telegram allows 4096 characters per message.
const MESSAGE_CHARS = 4000;

const DISPLAY_LABEL = {
  full: "full name",
  short: "first name and initial",
  anonymous: "no name",
} as const;

export function alertMessages(t: Testimonial): string[] {
  const head = [`⭐ New testimonial from ${t.name}`, `Show as: ${DISPLAY_LABEL[t.display]}`];
  if (t.role) head.push(`Role: ${t.role}`);
  if (t.link) head.push(`Link: ${t.link}`);
  const blocks = [head.join("\n")];
  const answers: [string, string][] = [
    ["Before, and why they booked", t.situation],
    ["What we worked on, most useful", t.worked],
    ["What changed afterwards", t.outcome],
    ["Would recommend to", t.recommend],
    ["In their own words", t.quote],
  ];
  for (const [label, text] of answers) if (text) blocks.push(`${label}:\n${text}`);
  if (!t.quote) blocks.push("No text in their own words: write a short version and send it to them to approve.");
  return split(blocks);
}

// Joins blocks into messages of at most MESSAGE_CHARS, cutting a single overlong block.
function split(blocks: string[]): string[] {
  const messages: string[] = [];
  let current = "";
  for (const block of blocks) {
    for (let i = 0; i < block.length; i += MESSAGE_CHARS) {
      const piece = block.slice(i, i + MESSAGE_CHARS);
      if (current && current.length + 2 + piece.length > MESSAGE_CHARS) {
        messages.push(current);
        current = "";
      }
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) messages.push(current);
  return messages;
}
