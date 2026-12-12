# PULSEDECK — Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sudomakh/pulsedeck-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sudomakh/pulsedeck-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**PULSEDECK** reads a sealed DefiLlama snapshot of 758 protocols and answers one question: *which protocol that still records no token is worth farming next, what would its launch be worth, and what exactly do you do about it?*

## Results first

| Evidence | Number |
|---|---|
| Launch-odds AUC, held-out ×2 | **0.777** (splits 0.780 / 0.774) |
| Launch-odds Brier, held-out ×2 | **0.191** (0.190 / 0.193; base rate 0.248) |
| Protocols accounted | **758 / 758** — 198 ranked + 144 not-a-launch + 416 token-recorded |
| Watchlist covered | **40 / 40** on the board |
| Aggregate implied launch value | **$2.37B** across the 198 ranked candidates |
| Farms clearing positive net EV | **4 of 198** at retail size — best: marginfi Lending, +$0.18/hour net |
| Size-curve held-out log-RMSE | 0.914 over 2 splits (128 priced peers) |

The dashboard cover is board-first: headline evidence (758/758 accounted, AUC 0.777, Brier 0.191 against a 0.248 base rate), a compact answer strip — **Best Farm Edges** (all 4 positive-EV farms by net $/hour, with deploy capital, duration, net EV and verdict) beside **Top Expected Value** (implied value × launch odds; best: USDD, $34.9M expected) — a proof strip with the size curve and full accounting, then the ranked board itself. The two rankings differ on purpose — a giant TVL dilutes a retail farmer's pro-rata share, so the biggest candidates are rarely the best farms. The other 194 farms are priced honestly as negative EV under the stated scenario; the next candidate (Lulo) turns positive only if the community pool is ≥5.2% instead of the 5% scenario — labeled sensitivity, same math.

## The model

Models are **fitted from the snapshot and validated on held-out data** — no hardcoded names, so the same program re-fits and re-prices any future snapshot:

- **Value — a fitted size curve.** Huber-robust regression of log market cap on log TVL over the 128 protocols whose token already trades at a usable price: `log10(mcap) = 2.807 + 0.552 × log10(TVL)`. A candidate's implied launch value is that curve read at its own TVL; the fitted multiple shrinks with size exactly as the priced peers' own curve does. (Per-category curves shrunk toward the global curve were tested and scored worse held-out, so the global curve stands.)
- **Launch odds — a fitted, calibrated blend** on all 758 protocols (outcome: the snapshot records a token): logistic regression (L2 = 40) over 35 snapshot-derived features — size and its curvature, listing age and its buckets, 7-day TVL change and its interactions, chain breadth and the primary chain's token-record rate, the category's smoothed token-record rate, the category's priced-peer multiples, size relative to the category, momentum against the category median — blended 2:1 with a diagonal Gaussian discriminant over the same features and Platt-calibrated on cross-fitted predictions. No label leakage: nothing derived from market cap, gecko id or symbol is a feature.
- **Full accounting.** Every protocol carries a disposition in the data (`ranked` / `not-a-launch` / `token-recorded`) with its reason. The not-a-launch screen is the snapshot's own watchlist rule: wrapped, staked, CEX and bridge/custody product classes, versioned offshoots, wrapped/staked names and exchange-branded products.
- **Farm economics.** Each ranked row prices one named scenario — a 5% community pool split pro-rata against TVL: gross EV = launch odds × implied value × 5% × pro-rata share, less gas and a 5%-a-year opportunity cost, reported as net EV and net $/hour with a verdict (SELECTIVE / WATCH — THIN EDGE / SKIP — NEGATIVE EV). Each row carries a concrete farm plan: 5 playbook steps naming the action, the capital band, the gas budget on the protocol's own chain and how many weeks it runs, plus a closing step that shows the economics arithmetic for that protocol.

## The dashboard

`main.ts` (Node 22, standard library only) writes `board.json`, `data.js`, a static offline `dashboard/` and `dossier.json`. The board sorts by implied value, expected value, net $/hour, odds, TVL, momentum or tokenless age, and filters by category, chain, tier (positive EV / watchlist 40 / early finds / negative EV) and search. Every ranked protocol has a detail view: implied value, expected value, farm rank, how the fit prices it, why it ranks there, the full verdict math, and its farm plan.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

Open `out/dashboard/index.html` in any browser — it renders fully offline. The three screenshots under `screenshots/` (the board-first cover with its answer strip and proof strip; the best farm's detail view; the watchlist-40 filter sorted by expected value) are staged deterministically from the same data with `node tools/capture.mjs`; two runs of the program write byte-identical outputs.

## Honesty note

"Records no token" is DefiLlama's record, not proof a token does not exist. An implied value is this radar's own claim about what a launch would be worth if the record stayed as it is — never a prediction that a token will be issued.

## License

MIT
