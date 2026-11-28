# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sssomeone/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sssomeone/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the pre-token ones by an implied value the model derives from the snapshot's own figures, and gives every ranked protocol a concrete farm plan. Static dashboard, no network, no framework.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

Node 22.18 or later, standard library only. The program writes `out/board.json`,
`out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`, and runs
deterministically: two runs write the same bytes.

---

<sub>Entered on [make.fun](https://make.fun/?ref=sssomeone&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

## The model (radar-2)

`implied = round( tvl_usd × multiple × (1 + clamp(change_7d, −60, 120) / 100 × 0.5) × (0.6 + min(age_days, 1095) / 1095 × 0.4) )`

- **multiple** — the median market-cap-to-TVL ratio across the snapshot's own live-token
  protocols (128 carry a market cap here; the median is 0.2138). It is computed from the
  snapshot at run time, never assumed: it is what the market itself pays for a dollar of TVL.
- **TVL** — the protocol's total value locked, the size of the record a token would price.
- **growth** — its seven-day TVL change, clamped so one week's spike (the largest pre-token
  jump in this snapshot is +4,448%) cannot carry a row on its own; a missing figure counts as 0.
- **maturity** — the time since DefiLlama first listed the protocol, the best record of how
  long it has run with no token; it rises from 0.6 to 1.0 over three years, and an unlisted
  age uses 365 days.

No protocol name is special-cased: the same function scores every row, and the dashboard
recomputes each row from the same figures and checks the number `board.json` carries.

## The board

- The watchlist is the floor: all 40 of its slugs are ranked.
- The early radar adds every other rankable pre-token protocol below the $50M floor — 138
  rows here — that passes the same exclusions as the watchlist itself: no bridges, no liquid
  staking or restaking, no wrapped or staked products, no exchange products, no versioned
  pools, no CEX. The board holds 178 rows.
- The 24 largest live-token protocols are set aside in their own view, with their market caps
  shown as facts, never mixed into the ranking.

## The farm plan

Seven steps per protocol, derived from its own record — category picks the action, the first
chain sets the gas (Ethereum ≈ $8 a transaction, rollups ≈ $0.50, Solana ≈ $0.05), TVL sets
the capital ($50–$250), age sets the hold (30–60 days). Each step states what it costs and how
long it takes. The dashboard renders the plan `board.json` itself carries; `main.ts` checks
the two agree before the dossier is written.

## Files

- `main.ts` — entrypoint: reads the snapshot, scores the board, writes the outputs.
- `lib/model.ts` — the model, the farm plans, the snapshot parser, the gate self-check.
- `dashboard/` — `index.html`, `app.css`, `app.js`: the static page (source under 64 KB).
- `screenshots/` — the three screenshots: the board, a detail view, a filtered view.
- `vendor/makefun-board.ts` — the vendored make.fun dossier library.
