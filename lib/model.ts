// PULSEDECK model: turns the sealed DefiLlama snapshot into a launch radar.
//
// The board is every protocol in the snapshot that records no token yet. Each one is ranked by an
// implied launch value derived only from the snapshot's own figures:
//
//   implied = TVL x peer multiple x momentum x maturity x originality
//
// - peer multiple: the median market-cap/TVL of the protocols in the same category whose token
//   already trades, computed from the snapshot itself (the "live set"). Protocols whose token
//   records a $0 market cap price nothing and stay out of the peer set. A category with fewer
//   than three live peers falls back to the snapshot-wide median. Clamped so one outlier
//   cannot bend the board.
// - momentum: the protocol's 7-day TVL change, clamped to +/-30%, worth up to +/-15% of value.
// - maturity: how long DefiLlama has tracked the protocol with no token recorded. A launch is
//   worth more from a protocol that has run for years than from one listed last month.
// - originality: 1 for a standalone protocol. A versioned, wrapped, staked or exchange-custody
//   product of a token that already trades records no token of its own but is not an independent
//   launch, and neither is a custody bridge: a bridge's TVL is other tokens' value in transit
//   (WBTC is Bitcoin, an exchange bridge is the exchange's wrapped asset), so those implied
//   values are discounted to 8% and the board says why.
//
// Nothing here is a hardcoded list of names: feed the model a future snapshot and it re-derives
// every multiple, factor and rank from that file alone.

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
  peer_multiple: number;
  momentum: number;
  maturity: number;
  originality: number;
  conviction: number;
  verdict: string;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  stats: {
    scanned: number;
    pretoken: number;
    watchlist: number;
    watchlist_covered: number;
    live_set_aside: number;
    aggregate_implied_usd: number;
    median_multiple: number;
  };
  categories: { category: string; multiple: number; peers: number }[];
  rows: BoardRow[];
}

const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const CUSTODY_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge']);
const MULTIPLE_MIN = 0.02;
const MULTIPLE_MAX = 1.5;
const PRODUCT_ORIGINALITY = 0.08;

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must be arrays');
  }
  return raw;
}

/** A protocol is pre-token when the snapshot records no token for it at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * A pre-token protocol is a "product" when it is a versioned, wrapped, staked or exchange-custody
 * offshoot of something whose token already trades: it records no token of its own, but nobody
 * should farm it as an independent launch.
 */
export function isProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && CUSTODY_CATEGORIES.has(p.category)) return true;
  if (VERSION_MARKER.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export interface PeerMultiples {
  byCategory: Map<string, { multiple: number; peers: number }>;
  global: number;
}

/** Median market-cap/TVL of the live (tokenized) set, per category and overall. */
export function peerMultiples(snapshot: Snapshot): PeerMultiples {
  const perCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    if (p.category !== null) {
      const list = perCategory.get(p.category) ?? [];
      list.push(ratio);
      perCategory.set(p.category, list);
    }
  }
  const global = all.length > 0 ? median(all) : 0.15;
  const byCategory = new Map<string, { multiple: number; peers: number }>();
  for (const [category, ratios] of perCategory) {
    byCategory.set(category, {
      multiple: Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, median(ratios))),
      peers: ratios.length,
    });
  }
  return { byCategory, global: Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, global)) };
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

export interface Factors {
  multiple: number;
  momentum: number;
  maturity: number;
  originality: number;
  age: number | null;
}

export function factorsFor(p: SnapshotProtocol, snapshot: Snapshot, peers: PeerMultiples): Factors {
  const cat = p.category !== null ? peers.byCategory.get(p.category) : undefined;
  const multiple = cat !== undefined && cat.peers >= 3 ? cat.multiple : peers.global;
  const change = p.change_7d === null ? 0 : Math.max(-30, Math.min(30, p.change_7d));
  const momentum = 1 + change * 0.005;
  const age = ageDays(snapshot.as_of, p.listed_at);
  const maturity = age === null ? 0.7 : Math.min(1, 0.55 + (age / 365.25) * 0.15);
  const originality = isProduct(p) ? PRODUCT_ORIGINALITY : 1;
  return { multiple, momentum, maturity, originality, age };
}

export function impliedValue(p: SnapshotProtocol, f: Factors): number {
  const raw = p.tvl_usd * f.multiple * f.momentum * f.maturity * f.originality;
  return Math.max(1, Math.round(raw));
}

/** A 0-100 display score for the dashboard: size, momentum and track record, nothing else. */
export function conviction(p: SnapshotProtocol, f: Factors, maxTvl: number): number {
  if (f.originality < 1) return Math.min(20, Math.round(20 * f.maturity));
  const logShare = Math.log(Math.max(1, p.tvl_usd) / 5_000_000) / Math.log(Math.max(2, maxTvl) / 5_000_000);
  const momNorm = (f.momentum - 0.85) / 0.3;
  const score = 100 * (0.5 * Math.min(1, Math.max(0, logShare)) + 0.25 * Math.min(1, Math.max(0, momNorm)) + 0.25 * f.maturity);
  return Math.round(Math.min(100, Math.max(1, score)));
}

export function verdictFor(score: number, product: boolean): string {
  if (product) return 'NOT A LAUNCH';
  if (score >= 75) return 'PRIME TARGET';
  if (score >= 58) return 'STRONG';
  if (score >= 40) return 'WATCH';
  return 'LONG SHOT';
}

// ---------------------------------------------------------------------------
// Farm plans. Every plan is generated from the protocol's own snapshot row:
// its category picks the playbook, its chains pick the gas budget, its TVL
// picks the capital band, and its name is in the steps. Each step states an
// action, what it costs and how long it runs — no slogans.
// ---------------------------------------------------------------------------

interface FarmContext {
  capital: string;
  gas: string;
  chain: string;
  weeks: string;
  tvlText: string;
}

const GAS_BY_CHAIN: Record<string, string> = {
  Ethereum: '$15-$60 in Ethereum gas',
  Solana: 'under $2 in Solana fees',
  Bitcoin: '$5-$25 in Bitcoin network fees',
  Base: '$1-$8 in Base gas',
  Arbitrum: '$1-$8 in Arbitrum gas',
  Optimism: '$1-$8 in Optimism gas',
  Polygon: 'under $3 in Polygon gas',
  BSC: '$2-$10 in BSC gas',
  Binance: '$2-$10 in BSC gas',
  Avalanche: '$2-$10 in Avalanche gas',
  Tron: '$3-$12 in Tron energy fees',
};

function money(v: number): string {
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}K`;
  return `$${v}`;
}

function farmContext(p: SnapshotProtocol): FarmContext {
  const chain = p.chains[0] ?? 'Ethereum';
  const capital =
    p.tvl_usd >= 1_000_000_000
      ? '$1,000-$5,000'
      : p.tvl_usd >= 100_000_000
        ? '$500-$2,500'
        : p.tvl_usd >= 20_000_000
          ? '$250-$1,000'
          : '$100-$500';
  const weeks =
    p.tvl_usd >= 100_000_000 ? '8-12 weeks' : p.tvl_usd >= 20_000_000 ? '6-10 weeks' : '4-8 weeks';
  return {
    capital,
    gas: GAS_BY_CHAIN[chain] ?? `$2-$15 in ${chain} gas`,
    chain,
    weeks,
    tvlText: money(p.tvl_usd),
  };
}

type StepBuilder = (p: SnapshotProtocol, c: FarmContext) => string;

const PLAYBOOKS: Record<string, StepBuilder[]> = {
  dex: [
    (p, c) => `Open ${p.name} on ${c.chain} and make your first swaps: 3-5 trades of $50-$200 each in its deepest pools this week, about ${c.gas}, so the wallet starts a real trading history.`,
    (p, c) => `Add ${c.capital} of liquidity to a top-three pool on ${p.name} and keep it there for ${c.weeks}; rebalance weekly and never let one position be more than half the position's range.`,
    (p, c) => `Trade on ${p.name} every week for the whole plan: 2-3 sessions, $300-$1,500 of volume a week, varying pairs and sizes so the activity reads as a user, not a script. Total volume target: $8,000+.`,
    (p, c) => `Use every surface ${p.name} ships during the plan: limit orders, aggregators or perps if offered, plus its governance forum and any points page; screenshot your points rank monthly as proof of activity.`,
    (p, c) => `From week 6, check ${p.name}'s points or rewards page weekly and keep the position live through any snapshot announcement; budget the full ${c.weeks} before judging whether the farm paid.`,
  ],
  lending: [
    (p, c) => `Supply ${c.capital} to ${p.name} on ${c.chain} in its largest market (ETH or a major stablecoin first), about ${c.gas}, and leave it supplied for the full ${c.weeks}.`,
    (p, c) => `Borrow 30-40% against the position on ${p.name} and re-supply the borrowed asset once; keep the health factor above 2.0 and check it twice a week so the loop never risks liquidation.`,
    (p, c) => `Rotate one position a week on ${p.name}: repay, move to the market with the best supply rate, re-borrow. 10 minutes a session, and each rotation is another week of genuine lending history.`,
    (p, c) => `Hold the position through ${c.weeks} without a full withdrawal; partial top-ups of $50-$100 in strong weeks grow the average balance that most points programs weight.`,
    (p, c) => `Follow ${p.name}'s governance and incentives page from week 1: vote when gas is cheap or delegate, and be positioned before any points season start date is announced, not after.`,
  ],
  bridge: [
    (p, c) => `Bridge $200-$500 to a new chain through ${p.name} this week, about ${c.gas}, and actually use the funds on the far side for a day instead of bridging straight back.`,
    (p, c) => `Route one bridge a week through ${p.name} for ${c.weeks}: vary the corridors and amounts ($100-$800), and keep each trip's funds working on the destination chain for at least 48 hours.`,
    (p, c) => `Grow to ${c.capital} of cumulative bridged volume by mid-plan; use ${p.name} for real payments or LP moves between chains so the volume is spread across months, not one afternoon.`,
    (p, c) => `If ${p.name} offers relayer, staking or liquidity roles, take the smallest one: providing bridge liquidity or staking to secure routes is the activity most likely to be weighted at a launch.`,
    (p, c) => `Keep a log of every ${p.name} transaction hash and date; if a retroactive program is announced, that log is your claim checklist. Review it monthly against the protocol's own explorer.`,
  ],
  staking: [
    (p, c) => `Stake ${c.capital} of the base asset through ${p.name} on ${c.chain}, about ${c.gas}, and hold the receipt token in the same wallet for the full ${c.weeks}.`,
    (p, c) => `Put the receipt token to work once: lend it or pair it in a low-risk pool ${p.name} itself points to, so the wallet shows both staking and DeFi activity without leaving the ecosystem.`,
    (p, c) => `Top up the stake by $50-$150 every two weeks on ${p.name}; a rising, months-long balance is the pattern staking programs reward, and it costs only the top-up gas each time.`,
    (p, c) => `Run one full unstake and restake cycle near the end of the plan to prove the position is live, then restake at least 80% so the final balance still counts at any snapshot.`,
    (p, c) => `Track ${p.name}'s points or rewards dashboard weekly from week 1 and keep staking through any announced snapshot window; total time in market matters more than the final week's balance.`,
  ],
  yield: [
    (p, c) => `Deposit ${c.capital} into ${p.name}'s flagship vault on ${c.chain}, about ${c.gas}, and leave it for the full ${c.weeks} — vault share age is what these programs measure.`,
    (p, c) => `Split the position across two or three of ${p.name}'s vaults or strategies by week 3, keeping at least 60% in the flagship, so the wallet shows breadth as well as size.`,
    (p, c) => `Harvest and re-deposit rewards on ${p.name} every two weeks instead of selling them; compounding on-platform is visible, costs little gas, and grows the average balance.`,
    (p, c) => `Add $50-$150 in weeks when ${p.name}'s TVL grows (its 7-day change is the tell) and hold steady when it falls; you are farming the position's duration, not timing the yield.`,
    (p, c) => `From week 6, watch ${p.name}'s governance and points pages weekly and keep the vault shares unstaked-out through any snapshot window; most vault programs snapshot without warning.`,
  ],
  derivatives: [
    (p, c) => `Open your first position on ${p.name} on ${c.chain}: a small $50-$100 margin trade, about ${c.gas}, closed the same day so the wallet starts a real trading record.`,
    (p, c) => `Trade ${p.name} 2-3 times a week for ${c.weeks} with $100-$400 of margin, mixed long and short, holding some positions overnight; target $10,000+ of cumulative volume by the end.`,
    (p, c) => `Keep ${c.capital} of collateral parked on ${p.name} between trades from week 2; idle margin that stays is a loyalty signal volume alone does not give.`,
    (p, c) => `Use one advanced surface ${p.name} offers — a second market, a limit order type or its vault — at least twice during the plan, and join its trading competition if one runs.`,
    (p, c) => `Review your ${p.name} stats page monthly (volume, trades, active days) and keep the weekly cadence through any points announcement; consistency across months is the metric that survives sybil filters.`,
  ],
  rwa: [
    (p, c) => `Complete ${p.name}'s onboarding and KYC if its ${c.chain} product requires it (30-60 minutes, usually no fee), then make a first ${c.capital} allocation to its flagship real-world asset.`,
    (p, c) => `Hold the ${p.name} position untouched for the full ${c.weeks}; RWA programs weight holding duration and verified identity far above transaction count.`,
    (p, c) => `Add a second, smaller position in a different ${p.name} offering by week 4 ($100-$300) so the account shows a portfolio, not a single test deposit.`,
    (p, c) => `Collect every yield or interest payout ${p.name} offers on schedule and keep the payout history in the account; a clean record is what a launch would reward.`,
    (p, c) => `Stay current on ${p.name}'s investor updates and attestations during the plan and keep documents ready: if a token is ever issued to holders, verified holders are the first list it uses.`,
  ],
  product: [
    (p, c) => `Know what ${p.name} is before spending anything: it records no token of its own because it is a product of a parent whose token already trades — farm the parent, not this entry.`,
    (p, c) => `If you use ${p.name} at all, use it as part of the parent's ecosystem on ${c.chain} with at most ${c.capital}, about ${c.gas}, and count the activity toward the parent's programs.`,
    (p, c) => `Do not build a position here expecting a separate launch: any reward for ${p.name} activity would arrive through the parent's token, on the parent's terms and timetable.`,
    (p, c) => `Spend the ${c.weeks} this plan would take on a standalone protocol in the same category instead — the radar ranks several above this one with the same playbook and a real launch ahead of them.`,
  ],
  generic: [
    (p, c) => `Start on ${p.name}'s main product on ${c.chain} with ${c.capital}, about ${c.gas}: make the core deposit, stake or trade it offers and hold it for ${c.weeks}.`,
    (p, c) => `Use ${p.name} once a week for the whole plan — a top-up, a rebalance or a second product surface — 10 minutes a session, so the wallet's history spans months instead of one day.`,
    (p, c) => `Grow the position by $50-$150 every two weeks while ${p.name}'s TVL trend is positive, and hold steady when it is not; average balance over time is the figure programs weight.`,
    (p, c) => `Join ${p.name}'s governance, points or waitlist surface in week 1 (forum account, vote or quest page) and stay visible: launches reward wallets they can already see.`,
    (p, c) => `From week 6, check ${p.name}'s announcements weekly and keep the position live through any snapshot window; judge the farm only after the full ${c.weeks} have run.`,
  ],
};

function playbookFor(p: SnapshotProtocol): StepBuilder[] {
  if (isProduct(p)) return PLAYBOOKS.product!;
  switch (p.category) {
    case 'Dexs':
      return PLAYBOOKS.dex!;
    case 'Lending':
    case 'CDP':
      return PLAYBOOKS.lending!;
    case 'Bridge':
    case 'Canonical Bridge':
    case 'Cross Chain Bridge':
      return PLAYBOOKS.bridge!;
    case 'Liquid Staking':
    case 'Staking Pool':
    case 'Liquid Restaking':
      return PLAYBOOKS.staking!;
    case 'Yield':
    case 'Yield Aggregator':
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Basis Trading':
      return PLAYBOOKS.yield!;
    case 'Derivatives':
      return PLAYBOOKS.derivatives!;
    case 'RWA':
      return PLAYBOOKS.rwa!;
    default:
      return PLAYBOOKS.generic!;
  }
}

export function farmSteps(p: SnapshotProtocol): string[] {
  const c = farmContext(p);
  return playbookFor(p).map((build) => build(p, c));
}

// ---------------------------------------------------------------------------
// Board + radar assembly, gate self-check, dashboard data script.
// ---------------------------------------------------------------------------

export function buildBoard(snapshot: Snapshot, peers: PeerMultiples): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const preToken = snapshot.protocols.filter(isPreToken);
  // Conviction measures size against the largest standalone launch candidate, not against a
  // custody giant like an exchange, whose TVL would crush every real candidate's score.
  const maxTvl = Math.max(...preToken.filter((p) => !isProduct(p)).map((p) => p.tvl_usd));
  const rows: BoardRow[] = preToken.map((p) => {
    const f = factorsFor(p, snapshot, peers);
    const score = conviction(p, f, maxTvl);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: impliedValue(p, f),
      farm_steps: farmSteps(p),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      watchlist: watch.has(p.slug),
      peer_multiple: Math.round(f.multiple * 1000) / 1000,
      momentum: Math.round(f.momentum * 1000) / 1000,
      maturity: Math.round(f.maturity * 1000) / 1000,
      originality: f.originality,
      conviction: score,
      verdict: verdictFor(score, isProduct(p)),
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

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = peerMultiples(snapshot);
  const board = buildBoard(snapshot, peers);
  const watch = new Set(snapshot.watchlist);
  const categories = [...peers.byCategory.entries()]
    .map(([category, v]) => ({ category, multiple: Math.round(v.multiple * 1000) / 1000, peers: v.peers }))
    .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    stats: {
      scanned: snapshot.protocols.length,
      pretoken: board.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: board.filter((r) => watch.has(r.slug)).length,
      live_set_aside: snapshot.protocols.length - board.length,
      aggregate_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
      median_multiple: Math.round(peers.global * 1000) / 1000,
    },
    categories,
    rows: board,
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
