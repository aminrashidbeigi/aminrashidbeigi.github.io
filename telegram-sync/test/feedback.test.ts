import { describe, expect, it } from "vitest";
import { alert, overview, parseFeedbackCallback, report, split, type FeedbackRow } from "../src/feedback";

const row = (fields: Partial<FeedbackRow>): FeedbackRow => ({
  talk: "testing-culture",
  rating: null,
  improve: "",
  takeaway: "",
  share: 0,
  topic: "",
  ...fields,
});

describe("feedback", () => {
  it("alerts with only the answered questions", () => {
    const reply = alert(row({ rating: 4, takeaway: "Pair on tests", share: true }));
    expect(reply.text).toBe(
      "💬 Table talk feedback: testing-culture\nUseful: ★★★★☆ (4/5)\n\nTakeaway (OK to share without a name):\nPair on tests",
    );
    expect(reply.reply_markup?.inline_keyboard[0][0].callback_data).toBe("fb|testing-culture");
  });

  it("groups a session's answers, shareable takeaways first", () => {
    const [text, ...rest] = report("testing-culture", [
      row({ rating: 5, takeaway: "A", share: 1, improve: "Longer" }),
      row({ rating: 3, takeaway: "B", share: 0, topic: "On-call" }),
      row({ takeaway: "C", share: 1 }),
    ]);
    expect(rest).toEqual([]);
    expect(text).toBe(
      [
        "💬 Feedback for testing-culture: 3 responses",
        "Useful: ★ 4.0 from 2 (5★×1 3★×1)",
        "",
        "✅ Takeaways OK to share without names (2)",
        "• A",
        "• C",
        "",
        "🔒 Takeaways not to share (1)",
        "• B",
        "",
        "🔧 Keep or change (1)",
        "• Longer",
        "",
        "💡 Topic ideas (1)",
        "• On-call",
      ].join("\n"),
    );
  });

  it("says so when a session has no feedback", () => {
    expect(report("x", [])).toEqual(["No feedback for x yet."]);
    expect(overview([]).text).toBe("No table talk feedback yet.");
  });

  it("splits long reports at line breaks within the limit", () => {
    const parts = split(["a".repeat(6), "b".repeat(6), "c".repeat(25)].join("\n"), 10);
    expect(parts).toEqual(["aaaaaa", "bbbbbb", "cccccccccc", "cccccccccc", "ccccc"]);
    expect(split("one\ntwo", 10)).toEqual(["one\ntwo"]);
  });

  it("parses buttons", () => {
    expect(parseFeedbackCallback("fb|testing-culture")).toEqual({ talk: "testing-culture" });
    expect(parseFeedbackCallback("fb|")).toEqual({ talk: null });
    expect(parseFeedbackCallback("fb|Bad slug")).toBeNull();
    expect(parseFeedbackCallback("al|x")).toBeNull();
  });
});
