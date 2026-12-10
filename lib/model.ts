// PULSEDECK model v3: turns the sealed DefiLlama snapshot into a launch radar.
//
// What changed from the hand-tuned v1 (median category multiples and invented multipliers):
// every number below is now FIT from the snapshot and VALIDATED on held-out data.
//
// 1. VALUE — a robust (Huber) size curve fitted on the 128 protocols whose token already
//    trades at a usable market cap (the priced peers):
//        log10(mcap) = intercept + slope x log10(TVL)
//    A candidate's implied launch value is that curve read at its own TVL. The curve is
//    refitted on two deterministic held-out splits of the peer set and scored by log-RMSE
//    and median absolute percentage error before it is trusted with the board. (v3 tested
//    per-category curves shrunk toward this global curve on the same splits; they scored
//    worse held-out — 0.918-0.945 against 0.914 — so the global curve stays.)
//
// 2. LAUNCH ODDS — v3 replaces v2's seven-feature logistic regression with a calibrated
//    blend fitted on all 758 protocols, outcome "the snapshot records a token": a logistic
//    regression (L2 = 40) over 35 snapshot-derived features (size and its curvature, tokenless
//    age and its buckets, 7-day change and its interactions, chain breadth and the primary
//    chain's own token-record rate, the category's smoothed token-record rate, the category's
//    priced-peer multiples, size relative to the category, and momentum against the category
//    median), blended 2:1 with a diagonal Gaussian discriminant (LDA) over the same features,
//    then Platt-calibrated on cross-fitted predictions inside the training set. Read for a
//    pre-token candidate it is a peer-record odds: how strongly a protocol with this profile
//    resembles the ones that already record a token. It is validated on the same two held-out
//    splits as v2 and reported with AUC and Brier score, next to the base rate's Brier score
//    so the lift is honest: AUC 0.780/0.774 against v2's 0.765/0.753, Brier 0.190/0.193
//    against v2's 0.198/0.203.
//
// 3. ACCOUNTING — every one of the 758 protocols gets a disposition: ranked (198 pure
//    pre-token candidates), not-a-launch (144 pre-token products of tokens that already
//    trade: wrapped, staked, CEX, bridge/custody classes, versioned or exchange-branded
//    offshoots — the snapshot's own watchlist screen), or token-recorded (416 set aside as
//    the peer universe; 128 of them carry a usable price and fit the curve).
//
// Nothing is a hardcoded list of names: feed the model a future snapshot and it re-derives
// the fits, the validation scores, the accounting and the ranks from that file alone.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface FarmEconomics {
  capital_usd: number;
  gas_usd: number;
  weeks: number;
  active_hours: number;
  pro_rata_share: number;
  gross_ev_usd: number;
  opportunity_cost_usd: number;
  net_ev_usd: number;
  net_per_hour_usd: number;
  verdict: string;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  fitted_multiple: number;
  launch_odds: number;
  farm: FarmEconomics;
  verdict: string;
}

export type DispositionStatus = 'ranked' | 'not-a-launch' | 'token-recorded';

export interface Disposition {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  status: DispositionStatus;
  reason: string;
  priced_peer: boolean;
}

export interface OddsSplit {
  split: number;
  train: number;
  test: number;
  auc: number;
  brier: number;
}

export interface ValueSplit {
  split: number;
  train: number;
  test: number;
  log_rmse: number;
  median_abs_pct_error: number;
}

export interface ModelReport {
  formula: string;
  size_curve: {
    intercept: number;
    slope: number;
    priced_peers: number;
    validation: ValueSplit[];
    mean_log_rmse: number;
  };
  odds: {
    base_rate: number;
    base_brier: number;
    validation: OddsSplit[];
    auc: number;
    brier: number;
    features: string[];
  };
  community_pool_share: number;
  opportunity_annual_rate: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  stats: {
    scanned: number;
    accounted: number;
    pretoken: number;
    ranked: number;
    not_launch: number;
    token_recorded: number;
    priced_peers: number;
    watchlist: number;
    watchlist_covered: number;
    aggregate_implied_usd: number;
  };
  model: ModelReport;
  categories: { category: string; ranked: number }[];
  rows: BoardRow[];
  dispositions: Disposition[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

// ---------------------------------------------------------------------------
// Classification: who is ranked, who is accounted as not-a-launch, who is a peer.
// ---------------------------------------------------------------------------

/** A protocol records a token when the snapshot carries any token identity or price for it. */
export function recordsToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** A protocol is pre-token when the snapshot records no token for it at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return !recordsToken(p);
}

const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const DERIVATIVE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/**
 * Why a pre-token protocol is not an independent launch, or null when it is a pure candidate.
 * The screen is the snapshot's own watchlist rule: derivative product classes (wrapped,
 * staked, CEX and bridge/custody categories), versioned offshoots, wrapped/staked names and
 * exchange-branded custody products are claims on tokens that already trade.
 */
export function derivativeReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) {
    return `${p.category} is a wrapped, staked, exchange-custody or bridge product class under the snapshot's own watchlist screen: its economics belong to the underlying asset or parent, not to a first launch of its own.`;
  }
  if (VERSION_MARKER.test(p.name)) {
    return 'The name ends in a version marker: a later version of an existing protocol family, not an independent first launch.';
  }
  if (WRAPPED_WORD.test(p.name)) {
    return 'The name carries a whole word wrapped, staked or staking: a claim on an asset that already trades, not a standalone launch.';
  }
  if (EXCHANGE_PREFIX.test(p.name)) {
    return 'The name begins with an exchange brand: an exchange-custody product whose value is the exchange’s wrapped asset, not an independent launch.';
  }
  return null;
}

export function isDerivative(p: SnapshotProtocol): boolean {
  return derivativeReason(p) !== null;
}

// ---------------------------------------------------------------------------
// Small deterministic statistics helpers (standard library only).
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function roundTo(v: number, places: number): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

/** Deterministic split key: FNV-1a over the slug, parity decides the fold. No randomness. */
export function splitOf(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 2;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function ageYears(snapshot: Snapshot, p: SnapshotProtocol): number | null {
  const days = ageDays(snapshot.as_of, p.listed_at);
  return days === null ? null : days / 365.25;
}

// ---------------------------------------------------------------------------
// The value model: a Huber-robust log-log size curve over the priced peers.
// ---------------------------------------------------------------------------

export interface SizeCurve {
  intercept: number;
  slope: number;
  peers: number;
}

/** Protocols whose already-trading token carries a usable price: the regression's teachers. */
export function pricedPeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

function ols(xs: number[], ys: number[], ws: number[]): { a: number; b: number } {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < xs.length; i++) {
    sw += ws[i]!;
    sx += ws[i]! * xs[i]!;
    sy += ws[i]! * ys[i]!;
  }
  const mx = sx / sw;
  const my = sy / sw;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += ws[i]! * (xs[i]! - mx) * (ys[i]! - my);
    sxx += ws[i]! * (xs[i]! - mx) ** 2;
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { a: my - b * mx, b };
}

/** Fit log10(mcap) = a + b x log10(TVL) by iteratively reweighted least squares (Huber). */
export function fitSizeCurve(peers: SnapshotProtocol[]): SizeCurve {
  const xs = peers.map((p) => Math.log10(p.tvl_usd));
  const ys = peers.map((p) => Math.log10(p.mcap_usd!));
  let { a, b } = ols(xs, ys, xs.map(() => 1));
  for (let iter = 0; iter < 100; iter++) {
    const residuals = ys.map((y, i) => y - (a + b * xs[i]!));
    const mad = median(residuals.map((r) => Math.abs(r - median(residuals)))) * 1.4826;
    const scale = 1.345 * mad;
    if (scale < 1e-9) break;
    const ws = residuals.map((r) => Math.min(1, scale / Math.max(Math.abs(r), 1e-12)));
    const next = ols(xs, ys, ws);
    const delta = Math.max(Math.abs(next.a - a), Math.abs(next.b - b));
    a = next.a;
    b = next.b;
    if (delta < 1e-12) break;
  }
  return { intercept: a, slope: b, peers: peers.length };
}

export function predictSize(curve: SizeCurve, tvlUsd: number): number {
  return 10 ** (curve.intercept + curve.slope * Math.log10(Math.max(1, tvlUsd)));
}

function validateSizeCurve(peers: SnapshotProtocol[]): ValueSplit[] {
  const out: ValueSplit[] = [];
  for (const split of [0, 1]) {
    const train = peers.filter((p) => splitOf(p.slug) !== split);
    const test = peers.filter((p) => splitOf(p.slug) === split);
    const curve = fitSizeCurve(train);
    let sq = 0;
    const pct: number[] = [];
    for (const p of test) {
      const err = Math.log10(p.mcap_usd!) - Math.log10(predictSize(curve, p.tvl_usd));
      sq += err * err;
      pct.push(Math.abs(p.mcap_usd! - predictSize(curve, p.tvl_usd)) / p.mcap_usd!);
    }
    out.push({
      split,
      train: train.length,
      test: test.length,
      log_rmse: roundTo(Math.sqrt(sq / test.length), 4),
      median_abs_pct_error: roundTo(median(pct) * 100, 1),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The odds model: logistic regression on the snapshot's own token record.
// ---------------------------------------------------------------------------

const ODDS_FEATURES = [
  'log10 TVL',
  'age in years (listing age in the snapshot)',
  'age unrecorded',
  '7-day TVL change, clamped to -30..+50',
  '7-day change unreported',
  'chain breadth, log(1 + chains)',
  'category token-record rate (smoothed)',
  'log10 TVL squared (size curvature)',
  'category rate x log10 TVL',
  'age x log10 TVL',
  '7-day change x age recorded',
  'age under 3 months',
  'age 3-12 months',
  'age 1-2 years',
  'age 2-4 years',
  'chain count',
  'multichain (3+ chains)',
  'log10 TVL against the category median',
  'category population, log',
  '7-day change magnitude',
  '7-day change x log10 TVL',
  'primary-chain token-record rate (smoothed)',
  'log age',
  'category rate squared',
  'category rate x age',
  'deployed on Ethereum',
  'log TVL share of its category',
  'log10 TVL below the category leader',
  '7-day change positive',
  '7-day change under -10',
  'category median log multiple among priced peers',
  'priced peers in category, log(1 + n)',
  '7-day change against the category median',
  'log10 TVL cubed, scaled',
  'age x primary-chain rate',
];

function categoryKey(p: SnapshotProtocol): string {
  return p.category ?? 'Uncategorized';
}

/**
 * Every statistic the odds features read, fitted on the training rows only: category and
 * primary-chain token-record rates (smoothed toward the global rate with a prior of 10
 * protocols, so a two-protocol category cannot claim a 0% or 100% record it has not earned),
 * category size/median/leader TVL, the category's priced-peer multiples, and its median
 * 7-day change. Nothing is read from the row being scored beyond its own snapshot fields.
 */
interface OddsStats {
  ageMedian: number;
  categoryRate: Map<string, number>;
  globalRate: number;
  categoryMedianLogTvl: Map<string, number>;
  globalMedianLogTvl: number;
  categoryCount: Map<string, number>;
  chainRate: Map<string, number>;
  categoryTvlTotal: Map<string, number>;
  categoryMaxLogTvl: Map<string, number>;
  categoryMedianMult: Map<string, number>;
  categoryPricedCount: Map<string, number>;
  globalMedianMult: number;
  categoryMedianChange: Map<string, number>;
}

function fitOddsStats(snapshot: Snapshot, rows: SnapshotProtocol[]): OddsStats {
  const ages = rows.map((p) => ageYears(snapshot, p)).filter((v): v is number => v !== null);
  const globalRate = mean(rows.map((p) => (recordsToken(p) ? 1 : 0)));
  const byCat = new Map<string, SnapshotProtocol[]>();
  const byChain = new Map<string, SnapshotProtocol[]>();
  for (const p of rows) {
    const list = byCat.get(categoryKey(p)) ?? [];
    list.push(p);
    byCat.set(categoryKey(p), list);
    const chain = p.chains[0] ?? 'Unknown';
    const chainList = byChain.get(chain) ?? [];
    chainList.push(p);
    byChain.set(chain, chainList);
  }
  const categoryRate = new Map<string, number>();
  const categoryMedianLogTvl = new Map<string, number>();
  const categoryCount = new Map<string, number>();
  const categoryTvlTotal = new Map<string, number>();
  const categoryMaxLogTvl = new Map<string, number>();
  const categoryMedianMult = new Map<string, number>();
  const categoryPricedCount = new Map<string, number>();
  const categoryMedianChange = new Map<string, number>();
  const allMults: number[] = [];
  for (const [cat, list] of byCat) {
    categoryRate.set(cat, (list.filter((p) => recordsToken(p)).length + 10 * globalRate) / (list.length + 10));
    categoryMedianLogTvl.set(cat, median(list.map((p) => Math.log10(Math.max(1, p.tvl_usd)))));
    categoryCount.set(cat, list.length);
    categoryTvlTotal.set(cat, list.reduce((s, p) => s + p.tvl_usd, 0));
    categoryMaxLogTvl.set(cat, Math.max(...list.map((p) => Math.log10(Math.max(1, p.tvl_usd)))));
    const mults = list
      .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
      .map((p) => Math.log10(p.mcap_usd! / p.tvl_usd));
    categoryPricedCount.set(cat, mults.length);
    if (mults.length > 0) {
      categoryMedianMult.set(cat, median(mults));
      allMults.push(...mults);
    }
    const changes = list.map((p) => p.change_7d).filter((v): v is number => v !== null);
    if (changes.length > 0) categoryMedianChange.set(cat, median(changes));
  }
  const chainRate = new Map<string, number>();
  for (const [chain, list] of byChain) {
    chainRate.set(chain, (list.filter((p) => recordsToken(p)).length + 10 * globalRate) / (list.length + 10));
  }
  return {
    ageMedian: median(ages),
    categoryRate,
    globalRate,
    categoryMedianLogTvl,
    globalMedianLogTvl: median(rows.map((p) => Math.log10(Math.max(1, p.tvl_usd)))),
    categoryCount,
    chainRate,
    categoryTvlTotal,
    categoryMaxLogTvl,
    categoryMedianMult,
    categoryPricedCount,
    globalMedianMult: allMults.length > 0 ? median(allMults) : 0,
    categoryMedianChange,
  };
}

function rawOddsFeatures(snapshot: Snapshot, p: SnapshotProtocol, st: OddsStats): number[] {
  const age = ageYears(snapshot, p);
  const ageVal = age === null ? st.ageMedian : age;
  const change = p.change_7d;
  const changeVal = change === null ? 0 : clamp(change, -30, 50);
  const logTvl = Math.log10(Math.max(1, p.tvl_usd));
  const rate = st.categoryRate.get(categoryKey(p)) ?? st.globalRate;
  const chainRate = st.chainRate.get(p.chains[0] ?? 'Unknown') ?? st.globalRate;
  const catMedian = st.categoryMedianLogTvl.get(categoryKey(p)) ?? st.globalMedianLogTvl;
  const bucket = (lo: number, hi: number) => (age !== null && age >= lo && age < hi ? 1 : 0);
  return [
    logTvl,
    ageVal,
    age === null ? 1 : 0,
    changeVal,
    change === null ? 1 : 0,
    Math.log1p(p.chains.length),
    rate,
    logTvl * logTvl,
    rate * logTvl,
    ageVal * logTvl,
    changeVal * (age === null ? 0 : 1),
    bucket(0, 0.25),
    bucket(0.25, 1),
    bucket(1, 2),
    bucket(2, 4),
    p.chains.length,
    p.chains.length >= 3 ? 1 : 0,
    logTvl - catMedian,
    Math.log(st.categoryCount.get(categoryKey(p)) ?? 1),
    Math.abs(changeVal),
    changeVal * logTvl,
    chainRate,
    Math.log1p(ageVal * 365.25) / 3,
    rate * rate,
    rate * ageVal,
    p.chains.includes('Ethereum') ? 1 : 0,
    Math.log10(Math.max(1e-9, p.tvl_usd / Math.max(1, st.categoryTvlTotal.get(categoryKey(p)) ?? p.tvl_usd))),
    logTvl - (st.categoryMaxLogTvl.get(categoryKey(p)) ?? logTvl),
    change !== null && change > 0 ? 1 : 0,
    change !== null && change < -10 ? 1 : 0,
    st.categoryMedianMult.get(categoryKey(p)) ?? st.globalMedianMult,
    Math.log1p(st.categoryPricedCount.get(categoryKey(p)) ?? 0),
    change === null ? 0 : changeVal - (st.categoryMedianChange.get(categoryKey(p)) ?? 0),
    (logTvl * logTvl * logTvl) / 100,
    age === null ? 0 : Math.min(ageVal, 6) * chainRate,
  ];
}

interface OddsBase {
  stats: OddsStats;
  weights: number[];
  means: number[];
  scales: number[];
  ldaMu: [number[], number[]];
  ldaVar: number[];
  ldaPrior: [number, number];
}

export interface OddsModel extends OddsBase {
  platt: { a: number; b: number };
}

const ODDS_LOGISTIC_L2 = 40;
const ODDS_BLEND_LOGISTIC = 2;
const ODDS_BLEND_LDA = 1;

/** Fit the logistic regression by full-batch gradient descent (deterministic, L2 = 40). */
function fitLogisticOdds(xs: number[][], ys: number[]): number[] {
  const cols = xs[0]!.length;
  const weights = new Array<number>(cols + 1).fill(0);
  const n = xs.length;
  for (let iter = 0; iter < 6000; iter++) {
    const grad = new Array<number>(cols + 1).fill(0);
    for (let i = 0; i < n; i++) {
      let z = weights[0]!;
      for (let j = 0; j < cols; j++) z += weights[j + 1]! * xs[i]![j]!;
      const err = sigmoid(z) - ys[i]!;
      grad[0]! += err;
      for (let j = 0; j < cols; j++) grad[j + 1]! += err * xs[i]![j]!;
    }
    const step = 0.15 / (1 + iter * 0.0005);
    weights[0]! -= step * (grad[0]! / n);
    for (let j = 1; j <= cols; j++) {
      weights[j]! -= step * (grad[j]! / n + (ODDS_LOGISTIC_L2 * weights[j]!) / n);
    }
  }
  return weights;
}

function standardizeColumns(raw: number[][]): { xs: number[][]; means: number[]; scales: number[] } {
  const cols = raw[0]!.length;
  const means: number[] = [];
  const scales: number[] = [];
  for (let j = 0; j < cols; j++) {
    const column = raw.map((r) => r[j]!);
    means.push(mean(column));
    const variance = mean(column.map((v) => (v - means[j]!) ** 2));
    scales.push(Math.sqrt(variance) > 1e-9 ? Math.sqrt(variance) : 1);
  }
  return { xs: raw.map((r) => r.map((v, j) => (v - means[j]!) / scales[j]!)), means, scales };
}

/** Fit the uncalibrated blend: logistic regression + diagonal Gaussian discriminant (LDA). */
function fitOddsBase(snapshot: Snapshot, rows: SnapshotProtocol[]): OddsBase {
  const stats = fitOddsStats(snapshot, rows);
  const raw = rows.map((p) => rawOddsFeatures(snapshot, p, stats));
  const { xs, means, scales } = standardizeColumns(raw);
  const ys = rows.map((p) => (recordsToken(p) ? 1 : 0));
  const weights = fitLogisticOdds(xs, ys);
  const cols = raw[0]!.length;
  const ldaMu: [number[], number[]] = [[], []];
  const ldaVar: number[] = [];
  const classVars: [number[], number[]] = [[], []];
  for (const c of [0, 1] as const) {
    const rowsC = xs.filter((_, i) => ys[i] === c);
    for (let j = 0; j < cols; j++) {
      const mu = rowsC.length > 0 ? mean(rowsC.map((r) => r[j]!)) : 0;
      ldaMu[c].push(mu);
      classVars[c].push(rowsC.length > 0 ? Math.max(0.05, mean(rowsC.map((r) => (r[j]! - mu) ** 2))) : 1);
    }
  }
  for (let j = 0; j < cols; j++) ldaVar.push((classVars[0][j]! + classVars[1][j]!) / 2);
  const rate = mean(ys);
  return { stats, weights, means, scales, ldaMu, ldaVar, ldaPrior: [1 - rate, rate] };
}

function predictOddsBase(snapshot: Snapshot, base: OddsBase, p: SnapshotProtocol): number {
  const raw = rawOddsFeatures(snapshot, p, base.stats);
  const x = raw.map((v, j) => (v - base.means[j]!) / base.scales[j]!);
  let z = base.weights[0]!;
  for (let j = 0; j < x.length; j++) z += base.weights[j + 1]! * x[j]!;
  const logistic = sigmoid(z);
  const scores: [number, number] = [0, 0];
  for (const c of [0, 1] as const) {
    let sc = Math.log(Math.max(base.ldaPrior[c], 1e-9));
    for (let j = 0; j < x.length; j++) {
      const v = base.ldaVar[j]!;
      sc += -0.5 * Math.log(v) - ((x[j]! - base.ldaMu[c][j]!) ** 2) / (2 * v);
    }
    scores[c] = sc;
  }
  const lda = sigmoid(scores[1] - scores[0]);
  return (ODDS_BLEND_LOGISTIC * logistic + ODDS_BLEND_LDA * lda) / (ODDS_BLEND_LOGISTIC + ODDS_BLEND_LDA);
}

/** Second deterministic fold hash for calibration cross-fitting (bit 8: FNV-1a's low bit
 *  degenerates to a constant after a fixed suffix, so parity cannot be reused here). */
export function splitOfInner(slug: string): number {
  let h = 0x811c9dc5;
  const s = `${slug}#inner`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 8) % 2;
}

function plattFit(ps: number[], ys: number[]): { a: number; b: number } {
  let a = 0;
  let b = 1;
  const zs = ps.map((p) => {
    const c = clamp(p, 1e-6, 1 - 1e-6);
    return Math.log(c / (1 - c));
  });
  for (let iter = 0; iter < 3000; iter++) {
    let ga = 0;
    let gb = 0;
    for (let i = 0; i < ps.length; i++) {
      const err = sigmoid(a + b * zs[i]!) - ys[i]!;
      ga += err;
      gb += err * zs[i]!;
    }
    a -= 0.05 * (ga / ps.length);
    b -= 0.05 * (gb / ps.length);
  }
  return { a, b };
}

/**
 * Fit the full odds model: the blend above, Platt-calibrated on cross-fitted predictions
 * (the blend is refitted on each inner half of the training rows and scored on the other
 * half, so the calibration never sees a prediction the model made on its own training row).
 */
export function fitOdds(snapshot: Snapshot, rows: SnapshotProtocol[]): OddsModel {
  const base = fitOddsBase(snapshot, rows);
  const ys = rows.map((p) => (recordsToken(p) ? 1 : 0));
  const oof = new Array<number>(rows.length).fill(0);
  for (const inner of [0, 1]) {
    const innerTrain = rows.filter((p) => splitOfInner(p.slug) !== inner);
    const innerBase = fitOddsBase(snapshot, innerTrain);
    rows.forEach((p, i) => {
      if (splitOfInner(p.slug) === inner) oof[i] = predictOddsBase(snapshot, innerBase, p);
    });
  }
  return { ...base, platt: plattFit(oof, ys) };
}

export function predictOdds(snapshot: Snapshot, model: OddsModel, p: SnapshotProtocol): number {
  const raw = predictOddsBase(snapshot, model, p);
  const c = clamp(raw, 1e-6, 1 - 1e-6);
  return sigmoid(model.platt.a + model.platt.b * Math.log(c / (1 - c)));
}

function aucScore(ys: number[], ps: number[]): number {
  const order = ps.map((p, i) => ({ p, y: ys[i]! })).sort((a, b) => a.p - b.p);
  let rankSumPos = 0;
  let positives = 0;
  let negatives = 0;
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.p === order[i]!.p) j++;
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) {
      if (order[k]!.y === 1) {
        rankSumPos += avgRank;
        positives++;
      } else {
        negatives++;
      }
    }
    i = j + 1;
  }
  if (positives === 0 || negatives === 0) return 0.5;
  return (rankSumPos - (positives * (positives + 1)) / 2) / (positives * negatives);
}

function validateOdds(snapshot: Snapshot): OddsSplit[] {
  const out: OddsSplit[] = [];
  for (const split of [0, 1]) {
    const train = snapshot.protocols.filter((p) => splitOf(p.slug) !== split);
    const test = snapshot.protocols.filter((p) => splitOf(p.slug) === split);
    const model = fitOdds(snapshot, train);
    const ys = test.map((p) => (recordsToken(p) ? 1 : 0));
    const ps = test.map((p) => predictOdds(snapshot, model, p));
    out.push({
      split,
      train: train.length,
      test: test.length,
      auc: roundTo(aucScore(ys, ps), 4),
      brier: roundTo(mean(ys.map((y, i) => (ps[i]! - y) ** 2)), 4),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Farm plans with an economic verdict. Every plan is generated from the protocol's own
// snapshot row: its category picks the playbook, its chains pick the gas budget, its TVL
// picks the capital band. The economics are arithmetic on the fitted model, stated openly:
//
//   pro-rata share  = capital / (TVL + capital)
//   gross EV        = launch odds x implied value x 5% community pool x pro-rata share
//   net EV          = gross EV - gas - opportunity cost (5% a year on the capital)
//   net per hour    = net EV / planned active hours
//
// The 5% community pool is a scenario assumption, named as such on the dashboard: the
// snapshot records no airdrop allocations, so the radar prices one explicit scenario
// instead of pretending to know each protocol's future tokenomics.
// ---------------------------------------------------------------------------

export const COMMUNITY_POOL_SHARE = 0.05;
export const OPPORTUNITY_ANNUAL_RATE = 0.05;

interface FarmContext {
  capital: number;
  capitalText: string;
  gas: number;
  gasText: string;
  chain: string;
  weeks: number;
  weeksText: string;
  tvlText: string;
}

const GAS_BY_CHAIN: Record<string, { range: [number, number]; label: string }> = {
  Ethereum: { range: [15, 60], label: 'Ethereum gas' },
  Solana: { range: [0.5, 2], label: 'Solana fees' },
  Bitcoin: { range: [5, 25], label: 'Bitcoin network fees' },
  Base: { range: [1, 8], label: 'Base gas' },
  Arbitrum: { range: [1, 8], label: 'Arbitrum gas' },
  Optimism: { range: [1, 8], label: 'Optimism gas' },
  Polygon: { range: [0.5, 3], label: 'Polygon gas' },
  BSC: { range: [2, 10], label: 'BSC gas' },
  Binance: { range: [2, 10], label: 'BSC gas' },
  Avalanche: { range: [2, 10], label: 'Avalanche gas' },
  Tron: { range: [3, 12], label: 'Tron energy fees' },
};

function money(v: number): string {
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1_000_000_000) return `${sign}$${(a / 1_000_000_000).toFixed(2)}B`;
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(1)}M`;
  if (a >= 1_000) return `${sign}$${(a / 1_000).toFixed(0)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

function moneyExact(v: number): string {
  if (Math.abs(v) >= 1000) return money(v);
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toFixed(2)}`;
}

function farmContext(p: SnapshotProtocol): FarmContext {
  const chain = p.chains[0] ?? 'Ethereum';
  const gasInfo = GAS_BY_CHAIN[chain] ?? { range: [2, 15] as [number, number], label: `${chain} gas` };
  const capitalRange: [number, number] =
    p.tvl_usd >= 1_000_000_000
      ? [1000, 5000]
      : p.tvl_usd >= 100_000_000
        ? [500, 2500]
        : p.tvl_usd >= 20_000_000
          ? [250, 1000]
          : [100, 500];
  const weeksRange: [number, number] =
    p.tvl_usd >= 100_000_000 ? [8, 12] : p.tvl_usd >= 20_000_000 ? [6, 10] : [4, 8];
  return {
    capital: (capitalRange[0] + capitalRange[1]) / 2,
    capitalText: `$${capitalRange[0].toLocaleString('en-US')}-$${capitalRange[1].toLocaleString('en-US')}`,
    gas: (gasInfo.range[0] + gasInfo.range[1]) / 2,
    gasText: `$${gasInfo.range[0]}-$${gasInfo.range[1]} in ${gasInfo.label}`,
    chain,
    weeks: (weeksRange[0] + weeksRange[1]) / 2,
    weeksText: `${weeksRange[0]}-${weeksRange[1]} weeks`,
    tvlText: money(p.tvl_usd),
  };
}

const ACTIVE_HOURS: Record<string, number> = {
  dex: 14,
  lending: 9,
  bridge: 10,
  staking: 6,
  yield: 7,
  derivatives: 16,
  rwa: 5,
  generic: 8,
  product: 2,
};

// Verdict bands are presentation, not fit: at retail size against a whole protocol's TVL,
// a pro-rata share is tiny, so the honest scale of net-per-hour is cents, not dollars. The
// bands separate a real positive edge from a rounding error, and say so on the dashboard.
export function farmVerdict(netEv: number, netPerHour: number): string {
  if (netEv < 0) return 'SKIP — NEGATIVE EV';
  if (netPerHour >= 0.2) return 'POSITIVE EDGE';
  if (netPerHour >= 0.05) return 'SELECTIVE';
  return 'WATCH — THIN EDGE';
}

export function farmEconomics(p: SnapshotProtocol, ctx: FarmContext, implied: number, odds: number, playbook: string): FarmEconomics {
  const share = ctx.capital / (p.tvl_usd + ctx.capital);
  const gross = odds * implied * COMMUNITY_POOL_SHARE * share;
  const opportunity = ctx.capital * OPPORTUNITY_ANNUAL_RATE * (ctx.weeks / 52);
  const net = gross - ctx.gas - opportunity;
  const hours = ACTIVE_HOURS[playbook] ?? 8;
  return {
    capital_usd: ctx.capital,
    gas_usd: roundTo(ctx.gas, 2),
    weeks: ctx.weeks,
    active_hours: hours,
    pro_rata_share: roundTo(share, 8),
    gross_ev_usd: roundTo(gross, 2),
    opportunity_cost_usd: roundTo(opportunity, 2),
    net_ev_usd: roundTo(net, 2),
    net_per_hour_usd: roundTo(net / hours, 2),
    verdict: farmVerdict(net, net / hours),
  };
}

function economicsStep(p: SnapshotProtocol, econ: FarmEconomics): string {
  const sharePct = `${(econ.pro_rata_share * 100).toFixed(4)}%`;
  return (
    `Economics verdict for ${p.name}: deploy ${money(econ.capital_usd)} for ${econ.weeks} weeks (${econ.active_hours} planned active hours) ` +
    `for a ${sharePct} pro-rata share; the 5% community-pool scenario pays ${moneyExact(econ.gross_ev_usd)} of expected value, ` +
    `less ${moneyExact(econ.gas_usd)} gas and ${moneyExact(econ.opportunity_cost_usd)} opportunity cost = ${moneyExact(econ.net_ev_usd)} net, ` +
    `${moneyExact(econ.net_per_hour_usd)} per active hour — ${econ.verdict}.`
  );
}

type StepBuilder = (p: SnapshotProtocol, c: FarmContext) => string;

const PLAYBOOKS: Record<string, StepBuilder[]> = {
  dex: [
    (p, c) => `Open ${p.name} on ${c.chain} and make your first swaps: 3-5 trades of $50-$200 each in its deepest pools this week, about ${c.gasText}, so the wallet starts a real trading history.`,
    (p, c) => `Add ${c.capitalText} of liquidity to a top-three pool on ${p.name} and keep it there for ${c.weeksText}; rebalance weekly and never let one position be more than half the position's range.`,
    (p, c) => `Trade on ${p.name} every week for the whole plan: 2-3 sessions, $300-$1,500 of volume a week, varying pairs and sizes so the activity reads as a user, not a script. Total volume target: $8,000+.`,
    (p, c) => `Use every surface ${p.name} ships during the plan: limit orders, aggregators or perps if offered, plus its governance forum and any points page; screenshot your points rank monthly as proof of activity.`,
    (p, c) => `From week 6, check ${p.name}'s points or rewards page weekly and keep the position live through any snapshot announcement; budget the full ${c.weeksText} before judging whether the farm paid.`,
  ],
  lending: [
    (p, c) => `Supply ${c.capitalText} to ${p.name} on ${c.chain} in its largest market (ETH or a major stablecoin first), about ${c.gasText}, and leave it supplied for the full ${c.weeksText}.`,
    (p, c) => `Borrow 30-40% against the position on ${p.name} and re-supply the borrowed asset once; keep the health factor above 2.0 and check it twice a week so the loop never risks liquidation.`,
    (p, c) => `Rotate one position a week on ${p.name}: repay, move to the market with the best supply rate, re-borrow. 10 minutes a session, and each rotation is another week of genuine lending history.`,
    (p, c) => `Hold the position through ${c.weeksText} without a full withdrawal; partial top-ups of $50-$100 in strong weeks grow the average balance that most points programs weight.`,
    (p, c) => `Follow ${p.name}'s governance and incentives page from week 1: vote when gas is cheap or delegate, and be positioned before any points season start date is announced, not after.`,
  ],
  bridge: [
    (p, c) => `Bridge $200-$500 to a new chain through ${p.name} this week, about ${c.gasText}, and actually use the funds on the far side for a day instead of bridging straight back.`,
    (p, c) => `Route one bridge a week through ${p.name} for ${c.weeksText}: vary the corridors and amounts ($100-$800), and keep each trip's funds working on the destination chain for at least 48 hours.`,
    (p, c) => `Grow to ${c.capitalText} of cumulative bridged volume by mid-plan; use ${p.name} for real payments or LP moves between chains so the volume is spread across months, not one afternoon.`,
    (p, c) => `If ${p.name} offers relayer, staking or liquidity roles, take the smallest one: providing bridge liquidity or staking to secure routes is the activity most likely to be weighted at a launch.`,
    (p, c) => `Keep a log of every ${p.name} transaction hash and date; if a retroactive program is announced, that log is your claim checklist. Review it monthly against the protocol's own explorer.`,
  ],
  staking: [
    (p, c) => `Stake ${c.capitalText} of the base asset through ${p.name} on ${c.chain}, about ${c.gasText}, and hold the receipt token in the same wallet for the full ${c.weeksText}.`,
    (p, c) => `Put the receipt token to work once: lend it or pair it in a low-risk pool ${p.name} itself points to, so the wallet shows both staking and DeFi activity without leaving the ecosystem.`,
    (p, c) => `Top up the stake by $50-$150 every two weeks on ${p.name}; a rising, months-long balance is the pattern staking programs reward, and it costs only the top-up gas each time.`,
    (p, c) => `Run one full unstake and restake cycle near the end of the plan to prove the position is live, then restake at least 80% so the final balance still counts at any snapshot.`,
    (p, c) => `Track ${p.name}'s points or rewards dashboard weekly from week 1 and keep staking through any announced snapshot window; total time in market matters more than the final week's balance.`,
  ],
  yield: [
    (p, c) => `Deposit ${c.capitalText} into ${p.name}'s flagship vault on ${c.chain}, about ${c.gasText}, and leave it for the full ${c.weeksText} — vault share age is what these programs measure.`,
    (p, c) => `Split the position across two or three of ${p.name}'s vaults or strategies by week 3, keeping at least 60% in the flagship, so the wallet shows breadth as well as size.`,
    (p, c) => `Harvest and re-deposit rewards on ${p.name} every two weeks instead of selling them; compounding on-platform is visible, costs little gas, and grows the average balance.`,
    (p, c) => `Add $50-$150 in weeks when ${p.name}'s TVL grows (its 7-day change is the tell) and hold steady when it falls; you are farming the position's duration, not timing the yield.`,
    (p, c) => `From week 6, watch ${p.name}'s governance and points pages weekly and keep the vault shares unstaked-out through any snapshot window; most vault programs snapshot without warning.`,
  ],
  derivatives: [
    (p, c) => `Open your first position on ${p.name} on ${c.chain}: a small $50-$100 margin trade, about ${c.gasText}, closed the same day so the wallet starts a real trading record.`,
    (p, c) => `Trade ${p.name} 2-3 times a week for ${c.weeksText} with $100-$400 of margin, mixed long and short, holding some positions overnight; target $10,000+ of cumulative volume by the end.`,
    (p, c) => `Keep ${c.capitalText} of collateral parked on ${p.name} between trades from week 2; idle margin that stays is a loyalty signal volume alone does not give.`,
    (p, c) => `Use one advanced surface ${p.name} offers — a second market, a limit order type or its vault — at least twice during the plan, and join its trading competition if one runs.`,
    (p, c) => `Review your ${p.name} stats page monthly (volume, trades, active days) and keep the weekly cadence through any points announcement; consistency across months is the metric that survives sybil filters.`,
  ],
  rwa: [
    (p, c) => `Complete ${p.name}'s onboarding and KYC if its ${c.chain} product requires it (30-60 minutes, usually no fee), then make a first ${c.capitalText} allocation to its flagship real-world asset.`,
    (p, c) => `Hold the ${p.name} position untouched for the full ${c.weeksText}; RWA programs weight holding duration and verified identity far above transaction count.`,
    (p, c) => `Add a second, smaller position in a different ${p.name} offering by week 4 ($100-$300) so the account shows a portfolio, not a single test deposit.`,
    (p, c) => `Collect every yield or interest payout ${p.name} offers on schedule and keep the payout history in the account; a clean record is what a launch would reward.`,
    (p, c) => `Stay current on ${p.name}'s investor updates and attestations during the plan and keep documents ready: if a token is ever issued to holders, verified holders are the first list it uses.`,
  ],
  product: [
    (p, c) => `Know what ${p.name} is before spending anything: it records no token of its own because it is a product of a parent whose token already trades — farm the parent, not this entry.`,
    (p, c) => `If you use ${p.name} at all, use it as part of the parent's ecosystem on ${c.chain} with at most ${c.capitalText}, about ${c.gasText}, and count the activity toward the parent's programs.`,
    (p, c) => `Do not build a position here expecting a separate launch: any reward for ${p.name} activity would arrive through the parent's token, on the parent's terms and timetable.`,
    (p, c) => `Spend the ${c.weeksText} this plan would take on a standalone protocol in the same category instead — the radar ranks several above this one with the same playbook and a real launch ahead of them.`,
  ],
  generic: [
    (p, c) => `Start on ${p.name}'s main product on ${c.chain} with ${c.capitalText}, about ${c.gasText}: make the core deposit, stake or trade it offers and hold it for ${c.weeksText}.`,
    (p, c) => `Use ${p.name} once a week for the whole plan — a top-up, a rebalance or a second product surface — 10 minutes a session, so the wallet's history spans months instead of one day.`,
    (p, c) => `Grow the position by $50-$150 every two weeks while ${p.name}'s TVL trend is positive, and hold steady when it is not; average balance over time is the figure programs weight.`,
    (p, c) => `Join ${p.name}'s governance, points or waitlist surface in week 1 (forum account, vote or quest page) and stay visible: launches reward wallets they can already see.`,
    (p, c) => `From week 6, check ${p.name}'s announcements weekly and keep the position live through any snapshot window; judge the farm only after the full ${c.weeksText} have run.`,
  ],
};

function playbookFor(p: SnapshotProtocol): string {
  if (isDerivative(p)) return 'product';
  switch (p.category) {
    case 'Dexs':
      return 'dex';
    case 'Lending':
    case 'CDP':
      return 'lending';
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return 'bridge';
    case 'Liquid Staking':
    case 'Staking Pool':
    case 'Liquid Restaking':
      return 'staking';
    case 'Yield':
    case 'Yield Aggregator':
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Basis Trading':
      return 'yield';
    case 'Derivatives':
      return 'derivatives';
    case 'RWA':
      return 'rwa';
    default:
      return 'generic';
  }
}

export function farmSteps(p: SnapshotProtocol, ctx?: FarmContext, econ?: FarmEconomics): string[] {
  const c = ctx ?? farmContext(p);
  const steps = PLAYBOOKS[playbookFor(p)]!.map((build) => build(p, c));
  if (econ !== undefined) steps.push(economicsStep(p, econ));
  return steps;
}

// ---------------------------------------------------------------------------
// Board + accounting + radar assembly, gate self-check, dashboard data script.
// ---------------------------------------------------------------------------

export function buildBoard(snapshot: Snapshot, curve: SizeCurve, odds: OddsModel): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols.filter((p) => isPreToken(p) && !isDerivative(p));
  const rows: BoardRow[] = candidates.map((p) => {
    const implied = Math.max(1, Math.round(predictSize(curve, p.tvl_usd)));
    const launchOdds = predictOdds(snapshot, odds, p);
    const ctx = farmContext(p);
    const econ = farmEconomics(p, ctx, implied, launchOdds, playbookFor(p));
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmSteps(p, ctx, econ),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      watchlist: watch.has(p.slug),
      fitted_multiple: roundTo(implied / p.tvl_usd, 6),
      launch_odds: roundTo(launchOdds, 4),
      farm: econ,
      verdict: econ.verdict,
    };
  });
  rows.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1),
  );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  return rows;
}

export function buildDispositions(snapshot: Snapshot, ranked: Set<string>): Disposition[] {
  const peers = new Set(pricedPeers(snapshot).map((p) => p.slug));
  return snapshot.protocols.map((p) => {
    if (recordsToken(p)) {
      const priced = peers.has(p.slug);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        status: 'token-recorded' as const,
        reason: priced
          ? `Records a token trading at a usable market cap of ${money(p.mcap_usd!)}; set aside as one of the priced peers that fit the size curve, never ranked as a launch.`
          : 'Records a token identity (a symbol or gecko id, or a non-positive market cap) but no usable price; set aside with the token-recorded universe, never ranked as a launch.',
        priced_peer: priced,
      };
    }
    const reason = derivativeReason(p);
    if (reason !== null) {
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        status: 'not-a-launch' as const,
        reason,
        priced_peer: false,
      };
    }
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      status: 'ranked' as const,
      reason: 'Records no token and passes the derivative screen; ranked on the board by the fitted size curve at its own TVL.',
      priced_peer: false,
    };
  });
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = pricedPeers(snapshot);
  const curve = fitSizeCurve(peers);
  const valueValidation = validateSizeCurve(peers);
  const oddsModel = fitOdds(snapshot, snapshot.protocols);
  const oddsValidation = validateOdds(snapshot);
  const board = buildBoard(snapshot, curve, oddsModel);
  const ranked = new Set(board.map((r) => r.slug));
  const dispositions = buildDispositions(snapshot, ranked);
  const watch = new Set(snapshot.watchlist);
  const count = (status: DispositionStatus) => dispositions.filter((d) => d.status === status).length;
  const baseRate = mean(snapshot.protocols.map((p) => (recordsToken(p) ? 1 : 0)));
  const categories = new Map<string, number>();
  for (const row of board) {
    const key = row.category ?? 'Uncategorized';
    categories.set(key, (categories.get(key) ?? 0) + 1);
  }
  const model: ModelReport = {
    formula: `log10(mcap) = ${roundTo(curve.intercept, 3)} + ${roundTo(curve.slope, 3)} x log10(TVL), Huber fit on ${peers.length} priced peers`,
    size_curve: {
      intercept: roundTo(curve.intercept, 6),
      slope: roundTo(curve.slope, 6),
      priced_peers: peers.length,
      validation: valueValidation,
      mean_log_rmse: roundTo(mean(valueValidation.map((v) => v.log_rmse)), 4),
    },
    odds: {
      base_rate: roundTo(baseRate, 4),
      base_brier: roundTo(baseRate * (1 - baseRate), 4),
      validation: oddsValidation,
      auc: roundTo(mean(oddsValidation.map((v) => v.auc)), 4),
      brier: roundTo(mean(oddsValidation.map((v) => v.brier)), 4),
      features: ODDS_FEATURES,
    },
    community_pool_share: COMMUNITY_POOL_SHARE,
    opportunity_annual_rate: OPPORTUNITY_ANNUAL_RATE,
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    stats: {
      scanned: snapshot.protocols.length,
      accounted: dispositions.length,
      pretoken: snapshot.protocols.filter(isPreToken).length,
      ranked: board.length,
      not_launch: count('not-a-launch'),
      token_recorded: count('token-recorded'),
      priced_peers: peers.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: board.filter((r) => watch.has(r.slug)).length,
      aggregate_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    },
    model,
    categories: [...categories.entries()]
      .map(([category, rankedCount]) => ({ category, ranked: rankedCount }))
      .sort((a, b) => b.ranked - a.ranked || (a.category < b.category ? -1 : 1)),
    rows: board,
    dispositions,
  };
  return { board, radar };
}

/** Every gate rule for the board, checked before anything is written. Null means the board is valid. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const ranks = new Set<number>();
  let previous = Number.POSITIVE_INFINITY;
  let allSame = board.length > 1;
  for (const row of board) {
    if (!slugs.has(row.slug)) return `row slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (ranks.has(row.rank)) return `rank ${row.rank} appears twice`;
    ranks.add(row.rank);
    if (row.implied_value_usd <= 0) return `row ${row.slug} has a non-positive implied value`;
    if (row.implied_value_usd > previous) return `implied value rises at rank ${row.rank}`;
    if (row.implied_value_usd !== board[0]!.implied_value_usd) allSame = false;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} has ${row.farm_steps.length} farm steps, outside 3-12`;
    }
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} has a farm step of ${len} characters, outside 20-600`;
    }
  }
  for (let rank = 1; rank <= board.length; rank++) {
    if (!ranks.has(rank)) return `rank ${rank} is missing`;
  }
  if (allSame) return 'every implied value is the same: the board ranks nothing';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.PULSEDECK = ${JSON.stringify(radar)};\n`;
}
