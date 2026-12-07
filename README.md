# PULSEDECK — Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sudomakh/pulsedeck-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sudomakh/pulsedeck-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**PULSEDECK** is a token launch radar built for the make.fun "Build the best token launch radar" bounty. It reads a sealed DefiLlama snapshot of 758 protocols and answers one question: *which protocol that still records no token is worth farming next, what would its launch be worth, and what exactly do you do about it?*

The program (`main.ts`, Node 22, standard library only) ranks all **342 pre-token protocols** — the snapshot's 40-protocol watchlist fully covered, and 302 early finds below its floor — and writes a static dashboard that shows the board, a detail view for every protocol, and filters by category, chain, tier and search.

## The model

Every implied value is derived from the snapshot's own figures — no hardcoded names, so the same program re-prices any future snapshot:

```
IMPLIED = TVL × PEER MULTIPLE × MOMENTUM × MATURITY × ORIGINALITY
```

- **Peer multiple** — the median market-cap/TVL of the tokenized protocols in the same category (the "live set" the snapshot itself provides; 416 protocols are set aside as peers and never ranked). Categories with fewer than three priced peers fall back to the snapshot-wide median.
- **Momentum** — the protocol's 7-day TVL change, clamped to ±30%, worth up to ±15%.
- **Maturity** — grows with the years a protocol has run with no token recorded.
- **Originality** — 1 for a standalone protocol. Versioned, wrapped, staked, exchange-custody and bridge products of tokens that already trade (WBTC is the textbook case) are discounted to 8%, flagged `NOT A LAUNCH`, and given a farm plan that says to farm the parent instead.

Each row also carries a 0–100 conviction score, a verdict tier (PRIME TARGET / STRONG / WATCH / LONG SHOT / NOT A LAUNCH), and a concrete farm plan: 4–5 steps naming the action, the capital band, the gas budget on the protocol's own chain, and how many weeks it runs.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

This writes `board.json`, `data.js`, `dashboard/` and `dossier.json` into `out/`. Open `out/dashboard/index.html` in any browser — it renders fully offline. The three screenshots under `screenshots/` (the board, a detail view, the watchlist filter) are staged deterministically from the same data with `node tools/capture.mjs`.

## Honesty note

"Records no token" is DefiLlama's record, not proof a token does not exist. An implied value is this radar's own claim about what a launch would be worth if the record stayed as it is — never a prediction that a token will be issued.

## License

MIT
