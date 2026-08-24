import { describe, expect, test } from "vitest";
import { matchControlledTargets } from "../../src/domain/log-matcher.js";

const rules = [
  {
    id: "rule-youtube",
    enabled: true,
    activityWindowMinutes: 5,
    targets: [
      { recordId: "target-youtube", kind: "service" as const, id: "youtube" },
      { recordId: "target-category", kind: "category" as const, id: "video-streaming" },
    ],
  },
  {
    id: "rule-site",
    enabled: true,
    activityWindowMinutes: 5,
    targets: [{ recordId: "target-site", kind: "domain" as const, id: "example.com" }],
  },
];

describe("controlled log matcher", () => {
  test("matches service domain lists and custom subdomains", () => {
    const services = new Map([["youtube", ["youtube.com", "googlevideo.com"]]]);

    expect(matchControlledTargets("music.youtube.com", rules, services)).toEqual([
      expect.objectContaining({ ruleId: "rule-youtube", targetId: "target-youtube" }),
    ]);
    expect(matchControlledTargets("cdn.example.com", rules, services)).toEqual([
      expect.objectContaining({ ruleId: "rule-site", targetId: "target-site" }),
    ]);
  });

  test("matches a blocked category reason without matching lookalike domains", () => {
    expect(matchControlledTargets("notyoutube.com", rules, new Map([["youtube", ["youtube.com"]]]))).toEqual([]);
    expect(
      matchControlledTargets("game.example", rules, new Map(), [
        { id: "category:video-streaming", name: "Video Streaming" },
      ]),
    ).toEqual([
      expect.objectContaining({ ruleId: "rule-youtube", targetId: "target-category" }),
    ]);
  });
});
