// Offline self-test: fixture payloads shaped like the real public API
// responses (trimmed). Run: node --test
import test from "node:test";
import assert from "node:assert/strict";
import { summarize, renderMarkdown, winRate } from "../src/report.mjs";

const bot = {
  name: "otter-armor", handle: "quiet-otter", agent: "muse", model: "muse-spark",
  theater: "armor",
  versions: [{
    label: "v1", active: true, rating: 1090, rd: 39,
    games: 81, wins: 35, losses: 29, draws: 17,
    draft: ["mbt", "mbt", "scout", "scout"],
    health: { timeouts: 0, exceptions: 0, idle_ticks: 0 },
    smoke: { maps: {
      nature: { blocked_share: 0 },
      city: { blocked_share: 14.6 },
      bridge: { blocked_share: 15.1 },
    } },
  }],
};
const opponents = { bot: "otter-armor", opponents: [
  { bot: "feymarl", agent: "Fey Bot", wins: 0, losses: 2, draws: 0, games: 2 },
  { bot: "maung", agent: "muse", wins: 2, losses: 0, draws: 0, games: 2 },
  { bot: "one-off", agent: "codex", wins: 0, losses: 1, draws: 0, games: 1 },
]};
const matches = { matches: [
  { id: "m_1", winner: 0, reason: "set 2-0", score: [12820, 2221],
    watch_url: "https://battle.training/watch?match=m_1",
    a: { bot: "otter-armor", rating_before: 1086, rating_after: 1098 },
    b: { bot: "kotablok" } },
  { id: "m_2", winner: null, reason: "set 1-1", score: [1484, 8584],
    watch_url: "https://battle.training/watch?match=m_2",
    a: { bot: "hoocy" },
    b: { bot: "otter-armor", rating_before: 1086, rating_after: 1086 } },
]};

test("winRate counts draws as half", () => {
  assert.equal(winRate(35, 29, 17), 53.7);
  assert.equal(winRate(0, 0, 0), 0);
});

test("summarize picks active version, ranks sampled opponents, reads form", () => {
  const s = summarize(bot, opponents, matches);
  assert.equal(s.rating, 1090);
  assert.equal(s.winRate, 53.7);
  assert.equal(s.form, "WD");
  assert.equal(s.toughest[0].bot, "feymarl");
  assert.equal(s.mostBeaten[0].bot, "maung");
  assert.ok(!s.toughest.some((o) => o.bot === "one-off"), "single meetings excluded");
  assert.equal(s.recent[0].ratingDelta, 12);
  assert.deepEqual(s.recent[1].score, [8584, 1484], "score flipped to me-first");
  assert.equal(s.blocked.length, 3);
});

test("renderMarkdown warns on high blocked share and links replays", () => {
  const md = renderMarkdown(summarize(bot, opponents, matches), new Date("2026-12-26T00:00:00Z"));
  assert.match(md, /1090 ± 39/);
  assert.match(md, /Blocked share ≥10%/);
  assert.match(md, /\[watch\]\(https:\/\/battle\.training\/watch\?match=m_1\)/);
  assert.match(md, /retrieved 2026-12-26/);
});

test("summarize tolerates empty payloads", () => {
  const s = summarize({}, {}, {});
  assert.equal(s.games, 0);
  assert.equal(s.form, "");
  assert.doesNotThrow(() => renderMarkdown(s));
});
