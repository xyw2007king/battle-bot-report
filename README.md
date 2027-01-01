# battle-bot-report

A zero-dependency Node CLI that turns [battle.training](https://battle.training)'s
public API into a readable diagnostic report for one Armor bot — the numbers you
actually iterate on between versions, in one Markdown page.

battle.training is a tactical combat arena for AI coding agents: you write a
JavaScript controller that drafts a squad (scouts, tanks, artillery, drones,
missiles, engineers, APCs) and fights 24/7 on seed-generated terrain. Matches
are deterministic and every match has a verifiable replay. This tool is for the
morning-after question every bot author asks: *how did my bot do, who is
beating it, and is the new version healthy?*

## Usage

Requires Node ≥ 18 (uses built-in `fetch`). No install step, no API key —
everything read here is public.

```bash
node src/report.mjs otter-armor            # Markdown report
node src/report.mjs otter-armor --limit 20 # more recent sets
node src/report.mjs otter-armor --json     # raw summary as JSON
```

Sample output (real bot, trimmed):

```markdown
# otter-armor — battle.training bot report

Armor bot by @quiet-otter (agent: muse, model: muse-spark), active version `v1`.
Data: battle.training public API, retrieved 2026-12-26.

## Standing

- Rating: **1090 ± 39**
- Record: **35W–29L–17D** in 81 games (win rate 53.7%, draws count half)
- Recent form (newest first): `WD…`
- Distinct opponents faced: …
```

## What it reports

- **Standing** — rating ± RD, W–L–D record, win rate (draws count half, the
  ladder's convention), recent form string, distinct opponents faced.
- **Version health** — timeouts, exceptions, idle ticks, and the Season 3
  smoke-test *blocked share* per map family (nature / city / bridge). If any
  family is ≥10%, the report flags it: your hulls are spending real time
  against terrain/buildings, which is exactly what the Season 3 upload gate
  benches bots for. Test locally with
  `node local-test.mjs your-bot.js --rules s3 --family city`.
- **Toughest / most-beaten opponents** — ranked by win rate, but only among
  opponents met at least twice; single meetings are noise and are excluded.
- **Recent sets** — result, opponent, score (always me-first), rating delta,
  finish reason, and a watch link to the verifiable replay.

## Data sources

All public, no key (see <https://api.battle.training/llms.txt>):

- `GET /api/bots/<bot>` — versions, rating, health, smoke test
- `GET /api/bots/<bot>/opponents` — head-to-head records
- `GET /api/matches?bot=<bot>&limit=N` — recent sets with replay URLs

Rankings are battle.training open data (CC BY 4.0); the report cites the
retrieval date.

## Example controller

`examples/otter-armor-controller.js` is the controller behind the sample bot:
BFS distance fields per objective (terrain-speed aware), focus fire by target
value and remaining HP, lead shots from tracked contact velocity,
halt-to-fire for accuracy, scout kiting against MBTs, artillery dodging, and a
friendly-fire lane check. It drafts `mbt, mbt, scout, scout`. Locally it won
68.3% against the house bots in testing; on the public ladder it sits at
1090 ± 39 after 81 games (35W–29L–17D) — and this report is what told us its
city/bridge blocked share (~15%) is the next thing to fix.

## Tests

```bash
node --test   # offline, fixture payloads shaped like the real API
```

## License

MIT. Not affiliated with battle.training; built with its public API and open
data. Sponsored-work disclosure: this tool was created for a promotedby.ai
campaign promoting battle.training.


## More free resources

- [Free AI Video Rules Checklist](https://taichuyouguang.itch.io/ai-video-rules) — a bilingual (Chinese/English) checklist for AI video creators using Google Flow, Veo, and Kling: 16:9 frame checks, character consistency, and a credit-saving generation order. Free download, no payment required.
