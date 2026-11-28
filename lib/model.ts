// The token radar's model, radar-2: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds every
// other rankable pre-token protocol below the watchlist floor: the early rows the radar exists to find.
// A protocol is pre-token when its index entry records no token (no market cap, no CoinGecko id, no
// symbol); the snapshot's live-token protocols are kept apart and shown as the market's own values,
// never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, in three factors:
//
//   multiple   = the median market-cap-to-TVL ratio across the snapshot's own live-token protocols
//                (128 of them carry a market cap here; the median is 0.223). The multiple is computed
//                from the snapshot at run time, never assumed: it is what the market itself pays for a
//                dollar of TVL, and the same snapshot that ranks the board prices the multiple.
//   base       = tvl_usd x multiple
//   growth     = clamp(change_7d, -60, 120) per cent (null growth counts as 0)
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   implied    = max(1, round(base x growthMult x maturity))
//
// Age is the time since DefiLlama first listed the protocol: the best record of how long it has run
// with no token. A protocol that has held large TVL for years without issuing one is a longer,
// steadier record than a protocol listed last month, so maturity rises with age and caps at three
// years. Growth is clamped so one week's spike (the snapshot's largest pre-token jump is +4,448%)
// cannot carry a row on its own. No protocol name is ever special-cased: the same function scores
// every row, and the dashboard recomputes each row from the same figures.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** How the base multiple was derived from the snapshot, for the dashboard to state. */
export interface MultipleBasis {
  live_count: number;
  median_multiple: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with the farm plan the board carries. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  watchlist: boolean;
  capital_usd: number;
  gas_usd: number;
  hold_days: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  multiple_basis: MultipleBasis;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/**
 * The base multiple, derived from the snapshot itself: the median market-cap-to-TVL ratio across
 * every protocol in the snapshot that records a token market cap. The median, not the mean, so the
 * few tokens trading at many times their TVL do not set the price for the rest. When the snapshot
 * carries no live market cap at all, the model falls back to 0.25 and says so in the basis.
 */
export function deriveBaseMultiple(snapshot: Snapshot): MultipleBasis {
  const ratios = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => (p.mcap_usd as number) / p.tvl_usd)
    .sort((a, b) => a - b);
  if (ratios.length === 0) return { live_count: 0, median_multiple: 0.25 };
  const mid = Math.floor(ratios.length / 2);
  const median = ratios.length % 2 === 1 ? ratios[mid]! : (ratios[mid - 1]! + ratios[mid]!) / 2;
  return { live_count: ratios.length, median_multiple: round4(median) };
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A whole word wrapped, staked or staking in the name: a product of a token that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A name beginning with an exchange's name: the exchange's own product, not a launch. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 * product of a token that already trades, by the same exclusions the watchlist's own rule applies
 * (its parent-protocol check cannot be applied: the snapshot carries no parent field). The watchlist
 * itself passes this test whole: all 40 of its slugs are rankable.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every rankable pre-token protocol below the watchlist floor, by TVL. Never a
  // replacement for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { implied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, model);
    return { p, implied, growthPct, growthMult, maturityMult, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Chains where one transaction costs about fifty cents of gas, from the snapshot's chain names. */
const L2_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'zkSync Era', 'Scroll', 'Linea', 'Blast', 'Mode',
  'Unichain', 'Katana', 'Starknet', 'Mantle', 'Zora', 'World Chain', 'Ink', 'Abstract', 'Soneium',
  'Fraxtal', 'Manta', 'Metis', 'Boba', 'Kroma', 'Lisk', 'Aevo', 'ApeChain', 'Degen', 'Ham',
  'Sanko', 'Xai', 'Proof of Play', 'Berachain', 'Sonic', 'Hyperliquid L1', 'Sei', 'Monad',
]);

/** What one transaction costs on a chain, in dollars: Ethereum is dear, rollups are cheap. */
export function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 8;
  if (chain === 'Solana') return 0.05;
  if (chain === 'Bitcoin') return 3;
  if (L2_CHAINS.has(chain)) return 0.5;
  return 3;
}

/** A dollar figure as the farm plan writes it: cents under a dollar, whole dollars above. */
function gasText(n: number): string {
  return n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`;
}

/** Fill a farm template's {name}, {capital} and {chain} slots. */
function fill(template: string, name: string, capital: number, chain: string): string {
  return template.replaceAll('{name}', name).replaceAll('{capital}', String(capital)).replaceAll('{chain}', chain);
}

/** One category's primary and secondary farm actions. `{capital}`, `{name}` and `{chain}` are filled in. */
interface ActionTemplate {
  match: string[];
  primary: string;
  secondary: string;
}

const ACTIONS: ActionTemplate[] = [
  { match: ['lend', 'cdp', 'collateral'], primary: 'Supply ${capital} of USDC to {name} on {chain} and keep the position open.', secondary: 'Borrow $20 of USDC against the supply and repay it within a week, so the position shows both sides of the market.' },
  { match: ['uncollateralized'], primary: 'Lend ${capital} of USDC through {name} on {chain} and keep the loan open.', secondary: 'Fund a second $10 loan to a different borrower pool on {name}.' },
  { match: ['dex', 'yield', 'leveraged farm'], primary: "Provide ${capital} of liquidity to {name}'s main pool on {chain} and keep the position open.", secondary: 'Swap $10 through the same pool once a week, so the wallet shows trading as well as liquidity.' },
  { match: ['yield aggregator', 'liquidity manager'], primary: "Deposit ${capital} into {name}'s vault on {chain} and keep the shares.", secondary: 'Harvest the yield once and deposit it back into the same vault.' },
  { match: ['bridge'], primary: 'Bridge ${capital} of USDC to {chain} through {name} and use the bridged funds in its app.', secondary: 'Bridge a further $10 the other way through {name}, so the wallet shows both directions.' },
  { match: ['liquid staking', 'restak', 'staking pool'], primary: "Stake ${capital} of the chain's staking asset through {name} and keep the receipt.", secondary: 'Deposit the staking receipt into the restaking vault {name} offers, if it has one.' },
  { match: ['perpetual', 'derivative', 'options'], primary: 'Deposit ${capital} of USDC as margin on {name} and open one small hedge.', secondary: 'Close the hedge and open a fresh one a week later, keeping the margin on the platform.' },
  { match: ['prediction'], primary: 'Fund ${capital} and place one market position on {name}.', secondary: 'Place a second $10 position on a different market, so the wallet shows more than one outcome.' },
  { match: ['rwa'], primary: "Mint ${capital} of the protocol's yield asset on {chain} and hold it.", secondary: 'Top the position up by $10 after the first yield payout lands.' },
  { match: ['insurance'], primary: 'Buy ${capital} of cover from {name} on {chain} and keep the policy.', secondary: 'Extend the cover by one week before it lapses, so the policy never gaps.' },
  { match: ['risk curator', 'capital allocator'], primary: 'Deposit ${capital} into a {name} vault on {chain} and keep the shares.', secondary: 'Deposit a further $10 into a second vault run by a different curator on {name}.' },
  { match: ['basis trading'], primary: "Deposit ${capital} into {name}'s basis vault on {chain}.", secondary: 'Add $10 after the first funding round settles, so the deposit spans two rounds.' },
  { match: ['stablecoin', 'algo-stable'], primary: 'Mint or deposit ${capital} of the stable asset through {name} on {chain}.', secondary: 'Redeem $10 of it and re-mint it, so the wallet shows both sides of the peg.' },
  { match: ['launchpad'], primary: 'Commit ${capital} to a launch on {name} and hold the allocation.', secondary: 'Claim the allocation when it unlocks and hold it for a week before selling.' },
  { match: ['farm'], primary: "Stake ${capital} in {name}'s farm on {chain} and keep it staked.", secondary: 'Harvest the farm rewards once and stake them again instead of selling.' },
  { match: ['token locker'], primary: 'Lock ${capital} of tokens through {name} for the minimum term.', secondary: 'Extend the lock by one week before it expires.' },
  { match: ['indexes'], primary: 'Buy ${capital} of the {name} index on {chain} and hold it.', secondary: 'Rebalance $10 of the index into a second basket it offers.' },
  { match: ['synthetics'], primary: 'Mint ${capital} of the synthetic asset on {name} and hold it.', secondary: 'Burn $10 of the synthetic and re-mint it, so the wallet shows minting twice.' },
  { match: ['governance'], primary: "Lock ${capital} in {name}'s gauge on {chain} and vote once.", secondary: 'Vote again on the next proposal the gauge puts up.' },
  { match: ['payments'], primary: 'Pay ${capital} through {name} on {chain} and keep the receipt.', secondary: 'Make one $10 payment a week through {name}, so the wallet shows steady use.' },
  { match: ['privacy'], primary: 'Deposit ${capital} into {name}\'s shielded pool on {chain}.', secondary: 'Withdraw $10 from the pool and deposit it again a week later.' },
  { match: ['nft marketplace'], primary: 'Buy one item worth about ${capital} on {name} and hold it for a week.', secondary: 'List the item for sale at your buy price, then delist it.' },
  { match: ['otc marketplace'], primary: 'Post one OTC quote of ${capital} on {name}.', secondary: 'Fill a $10 quote another trader posted on {name}.' },
  { match: ['crypto card'], primary: 'Top up ${capital} onto the {name} card and spend $10 with it.', secondary: 'Spend a second $10 with the card the following week.' },
  { match: ['reserve currency'], primary: 'Bond ${capital} through {name} on {chain} and hold the bond.', secondary: 'Claim the bond rewards once and re-bond them.' },
  { match: ['anchor btc', 'decentralized btc', 'restaked btc'], primary: 'Deposit ${capital} worth of BTC into {name} on {chain} and hold the receipt.', secondary: 'Move $10 of the receipt into a second vault {name} offers.' },
  { match: ['interest rate'], primary: 'Open a ${capital} position in {name}\'s rate market on {chain}.', secondary: 'Close half the position and reopen it a week later.' },
  { match: ['cede'], primary: "Deposit ${capital} into {name}'s custodial vault on {chain}.", secondary: 'Withdraw $10 and deposit it again the following week.' },
  { match: ['chain'], primary: 'Bridge ${capital} of USDC to {chain} and use it in {name}\'s own apps.', secondary: 'Use $10 of it in a second app on {chain} the same week.' },
  { match: ['decentralized ai', 'ai agent'], primary: "Stake ${capital} in {name}'s agent pool on {chain}.", secondary: 'Delegate $10 of the stake to a second agent {name} lists.' },
  { match: ['dor'], primary: "Deposit ${capital} into {name}'s pool on {chain}.", secondary: 'Report one data point through {name} the following week.' },
];

const DEFAULT_ACTION: ActionTemplate = {
  match: [],
  primary: 'Deposit ${capital} of USDC into {name} on {chain} and keep the position open.',
  secondary: 'Make a second $10 deposit into the same position the following week.',
};

/** The category's farm actions, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol): ActionTemplate {
  const c = (p.category ?? '').toLowerCase();
  for (const a of ACTIONS) {
    if (a.match.some((m) => c.includes(m))) return a;
  }
  return DEFAULT_ACTION;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names: the category picks the action, the first chain sets the gas, TVL sets the capital, age
 * sets the hold.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const gas = gasFor(chain);
  const hold = holdDaysFor(age);
  const action = actionFor(p);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: fill(action.primary, p.name, capital, chain),
      cost: `$${capital} of capital and about ${gasText(gas)} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: fill(action.secondary, p.name, capital, chain),
      cost: `about ${gasText(gas)} of gas and $10 of funds`,
      time: '10 minutes',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: `about ${gasText(gas)} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Check the protocol's own site for a points or rewards program, and claim only from a link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, carrying the farm plan the board itself holds. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  const chain = row.chains.length > 0 ? row.chains[0]! : 'its main chain';
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    watchlist: watchlist.has(row.slug),
    capital_usd: capitalFor(row),
    gas_usd: gasFor(chain),
    hold_days: holdDaysFor(row.age_days),
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const basis = deriveBaseMultiple(snapshot);
  const model: ModelConstants = { ...MODEL, base_multiple: basis.median_multiple };
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    multiple_basis: basis,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watchlist)),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
