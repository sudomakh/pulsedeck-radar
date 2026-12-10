# PULSEDECK — Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sudomakh/pulsedeck-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sudomakh/pulsedeck-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**PULSEDECK** is a token launch radar built for the make.fun "Build the best token launch radar" bounty. It reads a sealed DefiLlama snapshot of 758 protocols and answers one question: *which protocol that still records no token is worth farming next, what would its launch be worth, and what exactly do you do about it?*

The program (`main.ts`, Node 22, standard library only) accounts for **all 758 protocols** in the snapshot and ranks the **198 pure pre-token candidates** — the snapshot's 40-protocol watchlist fully covered — on a static dashboard with the board, a detail view for every ranked protocol, and filters by category, chain, tier and search. The other 560 are accounted, never ranked: 144 pre-token products of tokens that already trade (not-a-launch) and 416 that already record a token.

## The model

v2 replaces v1's hand-set median multiples with models **fitted from the snapshot and validated on held-out data** — no hardcoded names, so the same program re-fits and re-prices any future snapshot:

- **Value — a fitted size curve.** A Huber-robust regression of log market cap on log TVL over the 128 protocols whose token already trades at a usable price: `log10(mcap) = 2.807 + 0.552 × log10(TVL)`. A candidate's implied launch value is that curve read at its own TVL. Held-out over two deterministic splits of the peer set: log-RMSE 0.914.
- **Launch odds — a fitted, calibrated blend** on all 758 protocols (outcome: the snapshot records a token): a logistic regression (L2 = 40) over 35 snapshot-derived features — size and its curvature, listing age and its buckets, 7-day TVL change and its interactions, chain breadth and the primary chain's token-record rate, the category's smoothed token-record rate, the category's priced-peer multiples, size relative to the category, momentum against the category median — blended 2:1 with a diagonal Gaussian discriminant over the same features and Platt-calibrated on cross-fitted predictions. Held-out over the same two splits as v2: **AUC 0.777 (0.780 / 0.774), Brier 0.191 (0.190 / 0.193)**, against a base-rate Brier of 0.248 and v2's AUC 0.759 / Brier 0.200. (v3 also tested per-category size curves shrunk toward the global curve; they scored worse held-out, so the value model above is unchanged.)
- **Full accounting.** Every protocol carries a disposition in the data (`ranked` / `not-a-launch` / `token-recorded`) with its reason. The not-a-launch screen is the snapshot's own watchlist rule: wrapped, staked, CEX and bridge/custody product classes, versioned offshoots, wrapped/staked names and exchange-branded products.
- **Farm economics.** Each ranked row prices one named scenario — a 5% community pool split pro-rata against TVL: gross EV = launch odds × implied value × 5% × pro-rata share, less gas and a 5%-a-year opportunity cost, reported as net EV and net $/hour with a verdict (POSITIVE EDGE / SELECTIVE / WATCH / SKIP — NEGATIVE EV). At retail size most verdicts are honestly negative; the board sorts by net $/hour to surface the few positive edges.

Each row carries a concrete farm plan: 5 playbook steps naming the action, the capital band, the gas budget on the protocol's own chain and how many weeks it runs, plus a closing step that shows the economics arithmetic for that protocol.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

This writes `board.json`, `data.js`, `dashboard/` and `dossier.json` into `out/`. Open `out/dashboard/index.html` in any browser — it renders fully offline. The three screenshots under `screenshots/` (the board with its integrity strip, a detail view, the watchlist filter) are staged deterministically from the same data with `node tools/capture.mjs`; two runs of the program write byte-identical outputs.

## Honesty note

"Records no token" is DefiLlama's record, not proof a token does not exist. An implied value is this radar's own claim about what a launch would be worth if the record stayed as it is — never a prediction that a token will be issued.

## License

MIT
