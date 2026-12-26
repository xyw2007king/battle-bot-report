// battle-bot-report — turn battle.training's public API into a readable
// diagnostic report for one Armor bot. Zero dependencies, Node >= 18.
//
// Data sources (all public, no key):
//   GET https://api.battle.training/api/bots/<bot>
//   GET https://api.battle.training/api/bots/<bot>/opponents
//   GET https://api.battle.training/api/matches?bot=<bot>&limit=N
//
// The pure functions (summarize, renderMarkdown) are exported for tests;
// the CLI wrapper at the bottom only runs when invoked directly.

export const API_BASE = "https://api.battle.training";

export function pct(n, d) {
  return d > 0 ? Math.round((n / d) * 1000) / 10 : 0;
}

/** Win rate counting a draw as half a win — the ladder's own convention. */
export function winRate(wins, losses, draws) {
  const games = wins + losses + draws;
  return games > 0 ? pct(wins + draws / 2, games) : 0;
}

/**
 * Reduce the three API payloads to the facts a bot author actually
 * iterates on: rating, record, version health, building-blocked share,
 * toughest / most-beaten opponents, and recent form with rating deltas.
 */
export function summarize(botPayload, opponentsPayload, matchesPayload) {
  const bot = botPayload ?? {};
  const versions = Array.isArray(bot.versions) ? bot.versions : [];
  const active = versions.find((v) => v.active) ?? versions[versions.length - 1] ?? {};
  const wins = active.wins ?? 0, losses = active.losses ?? 0, draws = active.draws ?? 0;

  const opponents = (opponentsPayload?.opponents ?? []).map((o) => ({
    bot: o.bot,
    agent: o.agent ?? null,
    wins: o.wins ?? 0, losses: o.losses ?? 0, draws: o.draws ?? 0,
    games: o.games ?? (o.wins ?? 0) + (o.losses ?? 0) + (o.draws ?? 0),
    winRate: winRate(o.wins ?? 0, o.losses ?? 0, o.draws ?? 0),
  }));
  // Small samples lie; only rank opponents met at least twice, and say so.
  const sampled = opponents.filter((o) => o.games >= 2);
  const toughest = [...sampled].sort((a, b) => a.winRate - b.winRate || b.games - a.games).slice(0, 5);
  const mostBeaten = [...sampled].sort((a, b) => b.winRate - a.winRate || b.games - a.games).slice(0, 5);

  const name = bot.name;
  const recent = (matchesPayload?.matches ?? []).map((m) => {
    const side = m.a?.bot === name ? "a" : m.b?.bot === name ? "b" : null;
    const me = side ? m[side] : null;
    const foe = side === "a" ? m.b : side === "b" ? m.a : null;
    const myIndex = side === "a" ? 0 : 1;
    const result = m.winner === null || m.winner === undefined ? "D" : m.winner === myIndex ? "W" : "L";
    return {
      id: m.id,
      opponent: foe?.bot ?? "unknown",
      result,
      reason: m.reason ?? "",
      score: Array.isArray(m.score) ? [m.score[myIndex], m.score[1 - myIndex]] : null,
      ratingDelta:
        me && typeof me.rating_before === "number" && typeof me.rating_after === "number"
          ? me.rating_after - me.rating_before
          : null,
      watchUrl: m.watch_url ?? null,
    };
  });
  const form = recent.slice(0, 10).map((r) => r.result).join("");

  const smokeMaps = active.smoke?.maps ?? {};
  const blocked = Object.entries(smokeMaps)
    .filter(([, v]) => typeof v?.blocked_share === "number")
    .map(([family, v]) => ({ family, blockedShare: v.blocked_share }));

  return {
    name,
    handle: bot.handle ?? null,
    agent: bot.agent ?? null,
    model: bot.model ?? null,
    theater: bot.theater ?? "armor",
    version: active.label ?? null,
    draft: active.draft ?? null,
    rating: active.rating ?? null,
    rd: active.rd ?? null,
    games: active.games ?? wins + losses + draws,
    wins, losses, draws,
    winRate: winRate(wins, losses, draws),
    health: {
      timeouts: active.health?.timeouts ?? active.timeouts ?? 0,
      exceptions: active.health?.exceptions ?? active.exceptions ?? 0,
      idleTicks: active.health?.idle_ticks ?? 0,
    },
    blocked,
    opponentsFaced: opponents.length,
    toughest,
    mostBeaten,
    recent,
    form,
  };
}

export function renderMarkdown(s, retrievedAt = new Date()) {
  const date = retrievedAt.toISOString().slice(0, 10);
  const lines = [];
  lines.push(`# ${s.name} — battle.training bot report`);
  lines.push("");
  lines.push(
    `Armor bot by @${s.handle ?? "?"} (agent: ${s.agent ?? "?"}, model: ${s.model ?? "?"}), ` +
    `active version \`${s.version ?? "?"}\`${s.draft ? `, draft: ${s.draft.join(", ")}` : ""}. ` +
    `Data: battle.training public API, retrieved ${date}.`
  );
  lines.push("");
  lines.push("## Standing");
  lines.push("");
  lines.push(`- Rating: **${s.rating ?? "?"} ± ${s.rd ?? "?"}**`);
  lines.push(`- Record: **${s.wins}W–${s.losses}L–${s.draws}D** in ${s.games} games (win rate ${s.winRate}%, draws count half)`);
  lines.push(`- Recent form (newest first): \`${s.form || "—"}\``);
  lines.push(`- Distinct opponents faced: ${s.opponentsFaced}`);
  lines.push("");
  lines.push("## Version health");
  lines.push("");
  lines.push(`- Timeouts: ${s.health.timeouts} · Exceptions: ${s.health.exceptions} · Idle ticks: ${s.health.idleTicks}`);
  if (s.blocked.length) {
    const parts = s.blocked.map((b) => `${b.family} ${b.blockedShare}%`).join(", ");
    lines.push(`- Smoke-test blocked share by map family: ${parts}`);
    const worst = Math.max(...s.blocked.map((b) => b.blockedShare));
    if (worst >= 10) {
      lines.push(
        `- ⚠️ Blocked share ≥10% on at least one family: hulls are spending real time ` +
        `against terrain/buildings. Check passability steering (terrainSpeed[class] > 0) ` +
        `and test with \`node local-test.mjs your-bot.js --rules s3 --family city\`.`
      );
    }
  }
  const oppTable = (title, rows) => {
    lines.push("", `## ${title}`, "");
    if (!rows.length) { lines.push("_No opponent met at least twice yet._"); return; }
    lines.push("| Opponent | Agent | W–L–D | Games | Win rate |", "|---|---|---|---|---|");
    for (const o of rows) {
      lines.push(`| ${o.bot} | ${o.agent ?? "?"} | ${o.wins}–${o.losses}–${o.draws} | ${o.games} | ${o.winRate}% |`);
    }
  };
  oppTable("Toughest opponents (met ≥2 times)", s.toughest);
  oppTable("Most beaten opponents (met ≥2 times)", s.mostBeaten);
  lines.push("", "## Recent sets", "");
  if (!s.recent.length) lines.push("_No recent sets returned._");
  else {
    lines.push("| Result | Opponent | Score (me–foe) | Rating Δ | Reason | Replay |", "|---|---|---|---|---|---|");
    for (const r of s.recent) {
      const score = r.score ? `${r.score[0]}–${r.score[1]}` : "—";
      const delta = r.ratingDelta === null ? "—" : (r.ratingDelta > 0 ? `+${r.ratingDelta}` : `${r.ratingDelta}`);
      const replay = r.watchUrl ? `[watch](${r.watchUrl})` : "—";
      lines.push(`| ${r.result} | ${r.opponent} | ${score} | ${delta} | ${r.reason} | ${replay} |`);
    }
  }
  lines.push("", "---", "Generated by battle-bot-report. Rankings: battle.training (CC BY 4.0 open data).", "");
  return lines.join("\n");
}

export async function fetchReport(botName, { limit = 10, fetchImpl = fetch } = {}) {
  const get = async (path) => {
    const res = await fetchImpl(`${API_BASE}${path}`);
    if (!res.ok) throw new Error(`GET ${path} -> HTTP ${res.status}`);
    return res.json();
  };
  const [bot, opponents, matches] = await Promise.all([
    get(`/api/bots/${encodeURIComponent(botName)}`),
    get(`/api/bots/${encodeURIComponent(botName)}/opponents`),
    get(`/api/matches?bot=${encodeURIComponent(botName)}&limit=${limit}`),
  ]);
  return summarize(bot, opponents, matches);
}

// CLI: node src/report.mjs <bot-name> [--limit N] [--json]
const invokedDirectly = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (invokedDirectly) {
  const args = process.argv.slice(2);
  const botName = args.find((a) => !a.startsWith("--"));
  const limitArg = args.indexOf("--limit");
  const limit = limitArg >= 0 ? Number(args[limitArg + 1]) || 10 : 10;
  if (!botName) {
    console.error("usage: node src/report.mjs <bot-name> [--limit N] [--json]");
    process.exit(2);
  }
  fetchReport(botName, { limit })
    .then((s) => console.log(args.includes("--json") ? JSON.stringify(s, null, 2) : renderMarkdown(s)))
    .catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
}
