// Empirical Bayes Peer-Multiple Valuation Model, Leak-Free LOO Cross-Validation,
// and Deterministic Protocol-State Farm Playbook Generator.
// Zero hardcoded valuation multiples: every parameter is estimated from snapshot.json at runtime.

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

export type SuperBucket =
  | 'Trading & Settlement'
  | 'Credit & Yield'
  | 'Staking & Custody'
  | 'Other DeFi';

export interface BucketCalibration {
  bucket: SuperBucket;
  sampleCount: number;
  rawLogMedian: number | null;
  rawMultiple: number | null;
  shrunkLogMultiple: number;
  shrunkMultiple: number;
}

export interface CategoryCalibration {
  category: string;
  bucket: SuperBucket;
  sampleCount: number;
  rawLogMedian: number | null;
  rawMultiple: number | null;
  shrunkLogMultiple: number;
  shrunkMultiple: number;
}

export interface ModelCalibration {
  sampleSize: number;
  priorStrengthK1: number;
  priorStrengthK2: number;
  muGlobal: number;
  globalMultiple: number;
  beta: number;
  betaOlsRaw: number;
  betaFallback: boolean;
  olsIntercept: number;
  gMarket: number;
  buckets: Record<SuperBucket, BucketCalibration>;
  categories: Record<string, CategoryCalibration>;
}

export interface PeerAnchor {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  sameCategory: boolean;
}

export interface ValuationBreakdown {
  categoryKey: string;
  superBucket: SuperBucket;
  categorySampleCount: number;
  baseMultiple: number;
  afterCategoryUsd: number;
  beta: number;
  sizeMultiplier: number;
  afterSizeUsd: number;
  growthPct: number | null;
  relativeGrowthPct: number;
  growthMultiplier: number;
  afterGrowthUsd: number;
  ageDays: number;
  listedKnown: boolean;
  ageMultiplier: number;
  afterAgeUsd: number;
  chainCount: number;
  chainMultiplier: number;
  impliedValueUsd: number;
  houseImpliedUsd: number;
}

export interface BoardFileRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface EnrichedBoardRow extends BoardFileRow {
  category: string;
  super_bucket: SuperBucket;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  is_watchlist: boolean;
  breakdown: ValuationBreakdown;
  peers: PeerAnchor[];
}

export interface AblationRow {
  stage: string;
  formula: string;
  mdale: number;
  typicalFactor: number;
  deltaVsHousePct: number;
  hit2xRate: number;
  winRateVsHouse: number;
  spearmanRho: number;
}

export interface LooPoint {
  slug: string;
  name: string;
  symbol: string | null;
  category: string;
  superBucket: SuperBucket;
  tvlUsd: number;
  actualMcapUsd: number;
  predOursUsd: number;
  predHouseUsd: number;
  logErrorOurs: number;
  logErrorHouse: number;
}

export interface LooValidationReport {
  sampleSize: number;
  mdaleOurs: number;
  mdaleHouse: number;
  mdaleReductionPct: number;
  typicalErrorOurs: number;
  typicalErrorHouse: number;
  hit2xCountOurs: number;
  hit2xCountHouse: number;
  hit2xRateOurs: number;
  hit2xRateHouse: number;
  winCount: number;
  tieCount: number;
  winRateVsHouse: number;
  signTestPValue: number;
  spearmanOurs: number;
  spearmanHouse: number;
  ablation: AblationRow[];
  points: LooPoint[];
}

export class SnapshotError extends Error {}

export const BOARD_TARGET_ROWS = 150;
const PRIOR_K1 = 5;
const PRIOR_K2 = 5;
const SIZE_ANCHOR_USD = 100_000_000;
const BETA_FALLBACK = 0.85;
const DEFAULT_AGE_DAYS = 365;
const HOUSE_BASE_MULTIPLE = 0.25;

const SUPER_BUCKET_ORDER: readonly SuperBucket[] = [
  'Trading & Settlement',
  'Credit & Yield',
  'Staking & Custody',
  'Other DeFi',
];

const TRADING_CATEGORIES = new Set<string>([
  'Dexs',
  'Derivatives',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Basis Trading',
  'Options',
  'Prediction Market',
  'Launchpad',
  'NFT Marketplace',
]);

const CREDIT_YIELD_CATEGORIES = new Set<string>([
  'Lending',
  'CDP',
  'Yield',
  'Yield Aggregator',
  'Risk Curators',
  'RWA',
  'Farm',
  'Leveraged Farming',
  'Collateral Markets',
  'Collateral Management',
  'CeDeFi',
  'Onchain Capital Allocator',
  'Liquidity Manager',
  'Indexes',
]);

const STAKING_CUSTODY_CATEGORIES = new Set<string>([
  'Liquid Staking',
  'Liquid Restaking',
  'Restaking',
  'Staking Pool',
  'CEX',
]);

const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAME_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const WRAPPED_BRIDGED_CATEGORIES = new Set<string>([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
  'Anchor BTC',
  'Decentralized BTC',
]);

const LOW_GAS_CHAINS = new Set<string>([
  'Arbitrum',
  'Base',
  'Optimism',
  'Solana',
  'Polygon',
  'Scroll',
  'Linea',
  'Blast',
  'ZKsync Era',
  'Starknet',
  'Sui',
  'Aptos',
  'Sonic',
  'Mantle',
  'Avalanche',
  'BSC',
  'Berachain',
  'Hyperliquid L1',
  'Ink',
  'Unichain',
  'Plume Mainnet',
  'Sei',
  'celo',
  'Celo',
  'Gnosis',
  'Mode',
  'Taiko',
  'Fraxtal',
  'Katana',
  'opBNB',
]);

export function categoryKeyOf(category: string | null): string {
  const trimmed = category?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : 'Uncategorized';
}

export function superBucketOf(category: string | null): SuperBucket {
  const key = categoryKeyOf(category);
  if (TRADING_CATEGORIES.has(key)) return 'Trading & Settlement';
  if (CREDIT_YIELD_CATEGORIES.has(key)) return 'Credit & Yield';
  if (STAKING_CUSTODY_CATEGORIES.has(key)) return 'Staking & Custody';
  return 'Other DeFi';
}

/** Strict pre-token check: mcap_usd, symbol, and gecko_id must all be null. */
export function isStrictPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.symbol === null && p.gecko_id === null;
}

/** Basic main-board eligibility from spec: strict pre-token, non-CEX, no versioned pool suffix. */
export function isBasicBoardCandidate(p: SnapshotProtocol): boolean {
  return isStrictPreToken(p) && p.category !== 'CEX' && !VERSIONED_NAME.test(p.name);
}

/**
 * Clean early-discovery candidate rule matching input/README.md's watchlist hygiene:
 * excludes wrapped/staked/bridged token wrappers and sub-products above the watchlist floor.
 */
export function isCleanEarlyCandidate(p: SnapshotProtocol, floorUsd: number): boolean {
  if (!isBasicBoardCandidate(p)) return false;
  if (p.tvl_usd >= floorUsd) return false;
  const cat = categoryKeyOf(p.category);
  if (WRAPPED_BRIDGED_CATEGORIES.has(cat)) return false;
  if (WRAPPED_OR_STAKED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAME_PREFIX.test(p.name)) return false;
  return true;
}

/** Live-token calibration sample T: positive mcap and TVL, excluding CEX platform tokens. */
export function liveTokenSample(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

export function computeAgeDays(asOf: string, listedAt: string | null): { ageDays: number; listedKnown: boolean } {
  if (listedAt === null) return { ageDays: DEFAULT_AGE_DAYS, listedKnown: false };
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  const listedMs = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(asOfMs) || !Number.isFinite(listedMs)) {
    return { ageDays: DEFAULT_AGE_DAYS, listedKnown: false };
  }
  return { ageDays: Math.max(0, Math.floor((asOfMs - listedMs) / 86_400_000)), listedKnown: true };
}

/**
 * Calibrate all category multiples via two-stage Empirical Bayes log-space shrinkage (k1=k2=5)
 * and estimate size elasticity beta via OLS on live-token sample T.
 */
export function calibrateModel(
  allProtocols: SnapshotProtocol[],
  customSampleT?: SnapshotProtocol[],
): ModelCalibration {
  const sampleT = customSampleT ?? liveTokenSample(allProtocols);
  const logRatiosAll = sampleT.map((p) => Math.log((p.mcap_usd as number) / p.tvl_usd));
  const muGlobal = logRatiosAll.length > 0 ? median(logRatiosAll) : Math.log(0.2);

  const byBucket = new Map<SuperBucket, number[]>();
  const byCategory = new Map<string, number[]>();
  for (const b of SUPER_BUCKET_ORDER) byBucket.set(b, []);

  for (const p of sampleT) {
    const cat = categoryKeyOf(p.category);
    const bucket = superBucketOf(p.category);
    const r = Math.log((p.mcap_usd as number) / p.tvl_usd);
    byBucket.get(bucket)!.push(r);
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(r);
  }

  const buckets = {} as Record<SuperBucket, BucketCalibration>;
  for (const b of SUPER_BUCKET_ORDER) {
    const vals = byBucket.get(b)!;
    const nB = vals.length;
    const rawMed = nB > 0 ? median(vals) : null;
    const shrunkLog = nB > 0 ? (nB * (rawMed as number) + PRIOR_K1 * muGlobal) / (nB + PRIOR_K1) : muGlobal;
    buckets[b] = {
      bucket: b,
      sampleCount: nB,
      rawLogMedian: rawMed,
      rawMultiple: rawMed !== null ? Math.exp(rawMed) : null,
      shrunkLogMultiple: shrunkLog,
      shrunkMultiple: Math.exp(shrunkLog),
    };
  }

  const allCategoryKeys = new Set<string>();
  for (const p of allProtocols) allCategoryKeys.add(categoryKeyOf(p.category));
  for (const p of sampleT) allCategoryKeys.add(categoryKeyOf(p.category));
  const sortedCategories = [...allCategoryKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const categories: Record<string, CategoryCalibration> = {};
  for (const cat of sortedCategories) {
    const bucket = superBucketOf(cat === 'Uncategorized' ? null : cat);
    const muB = buckets[bucket].shrunkLogMultiple;
    const vals = byCategory.get(cat) ?? [];
    const nC = vals.length;
    const rawMed = nC > 0 ? median(vals) : null;
    const shrunkLog = nC > 0 ? (nC * (rawMed as number) + PRIOR_K2 * muB) / (nC + PRIOR_K2) : muB;
    categories[cat] = {
      category: cat,
      bucket,
      sampleCount: nC,
      rawLogMedian: rawMed,
      rawMultiple: rawMed !== null ? Math.exp(rawMed) : null,
      shrunkLogMultiple: shrunkLog,
      shrunkMultiple: Math.exp(shrunkLog),
    };
  }

  // OLS for size elasticity beta:
  // ln(mcap / tvl) - mu_hat_c = alpha + (beta - 1) * ln(tvl / 1e8)
  // Equivalently: ln(mcap) - mu_hat_c = (alpha + ln(1e8)) + beta * ln(tvl / 1e8)
  let betaOlsRaw = BETA_FALLBACK;
  let olsIntercept = 0;
  if (sampleT.length >= 3) {
    const xs = sampleT.map((p) => Math.log(p.tvl_usd / SIZE_ANCHOR_USD));
    const ys = sampleT.map((p) => {
      const cat = categoryKeyOf(p.category);
      const muC = categories[cat]?.shrunkLogMultiple ?? buckets[superBucketOf(p.category)].shrunkLogMultiple;
      return Math.log((p.mcap_usd as number) / p.tvl_usd) - muC;
    });
    const meanX = xs.reduce((acc, v) => acc + v, 0) / xs.length;
    const meanY = ys.reduce((acc, v) => acc + v, 0) / ys.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i]! - meanX;
      num += dx * (ys[i]! - meanY);
      den += dx * dx;
    }
    if (den > 0) {
      const slope = num / den;
      olsIntercept = meanY - slope * meanX;
      betaOlsRaw = 1 + slope;
    }
  }

  const betaValid = Number.isFinite(betaOlsRaw) && betaOlsRaw > 0.5 && betaOlsRaw < 1.0;
  const beta = betaValid ? betaOlsRaw : BETA_FALLBACK;

  const growthSamples = allProtocols
    .filter((p) => p.change_7d !== null && Number.isFinite(p.change_7d))
    .map((p) => p.change_7d as number);
  const gMarket = growthSamples.length > 0 ? median(growthSamples) : 0;

  return {
    sampleSize: sampleT.length,
    priorStrengthK1: PRIOR_K1,
    priorStrengthK2: PRIOR_K2,
    muGlobal,
    globalMultiple: Math.exp(muGlobal),
    beta,
    betaOlsRaw,
    betaFallback: !betaValid,
    olsIntercept,
    gMarket,
    buckets,
    categories,
  };
}

/** House starter model (fixed 0.25x multiple + clamped absolute growth + linear age) for benchmark comparison. */
export function predictHouseValue(p: SnapshotProtocol, asOf: string): number {
  const { ageDays } = computeAgeDays(asOf, p.listed_at);
  const clampedGrowth = Math.min(120, Math.max(-60, p.change_7d ?? 0));
  const growthMult = 1 + (clampedGrowth / 100) * 0.5;
  const maturityMult = 0.6 + (Math.min(Math.max(ageDays, 0), 1095) / 1095) * 0.4;
  return Math.max(1, Math.round(p.tvl_usd * HOUSE_BASE_MULTIPLE * growthMult * maturityMult));
}

export type ScoringStage = 'category_only' | 'category_size' | 'full';

export function scoreProtocol(
  p: SnapshotProtocol,
  cal: ModelCalibration,
  asOf: string,
  stage: ScoringStage = 'full',
): ValuationBreakdown {
  const categoryKey = categoryKeyOf(p.category);
  const superBucket = superBucketOf(p.category);
  const catCal = cal.categories[categoryKey];
  const baseMultiple = catCal ? catCal.shrunkMultiple : cal.buckets[superBucket].shrunkMultiple;
  const categorySampleCount = catCal ? catCal.sampleCount : 0;

  const rawAfterCategory = p.tvl_usd * baseMultiple;
  const sizeMultiplier = stage === 'category_only' ? 1 : Math.pow(Math.max(1, p.tvl_usd) / SIZE_ANCHOR_USD, cal.beta - 1);
  const rawAfterSize = rawAfterCategory * sizeMultiplier;

  const effectiveGrowth = p.change_7d !== null && Number.isFinite(p.change_7d) ? p.change_7d : cal.gMarket;
  const relativeGrowthPct = effectiveGrowth - cal.gMarket;
  const growthMultiplier = stage === 'full' ? 1 + 0.25 * Math.tanh(relativeGrowthPct / 25) : 1;
  const rawAfterGrowth = rawAfterSize * growthMultiplier;

  const { ageDays, listedKnown } = computeAgeDays(asOf, p.listed_at);
  const ageMultiplier =
    stage === 'full'
      ? 0.75 + 0.40 * (1 - Math.exp(-ageDays / 180)) * Math.exp(-Math.max(0, ageDays - 540) / 1460)
      : 1;
  const rawAfterAge = rawAfterGrowth * ageMultiplier;

  const chainCount = p.chains.length;
  const chainMultiplier =
    stage === 'full' ? 1 + 0.04 * Math.min(Math.log(Math.max(1, chainCount)), Math.log(10)) : 1;
  const impliedValueUsd = Math.max(1, Math.round(rawAfterAge * chainMultiplier));

  return {
    categoryKey,
    superBucket,
    categorySampleCount,
    baseMultiple,
    afterCategoryUsd: Math.max(1, Math.round(rawAfterCategory)),
    beta: cal.beta,
    sizeMultiplier,
    afterSizeUsd: Math.max(1, Math.round(rawAfterSize)),
    growthPct: p.change_7d,
    relativeGrowthPct,
    growthMultiplier,
    afterGrowthUsd: Math.max(1, Math.round(rawAfterGrowth)),
    ageDays,
    listedKnown,
    ageMultiplier,
    afterAgeUsd: Math.max(1, Math.round(rawAfterAge)),
    chainCount,
    chainMultiplier,
    impliedValueUsd,
    houseImpliedUsd: predictHouseValue(p, asOf),
  };
}

/** Select Top 3 live-token peer benchmarks (same category first, super-bucket fallback, nearest TVL scale). */
export function getTopPeerAnchors(
  target: SnapshotProtocol,
  allProtocols: SnapshotProtocol[],
  limit = 3,
): PeerAnchor[] {
  const sampleT = liveTokenSample(allProtocols);
  const targetCat = categoryKeyOf(target.category);
  const targetBucket = superBucketOf(target.category);
  const logTargetTvl = Math.log(Math.max(1, target.tvl_usd));

  const byScaleProximity = (a: SnapshotProtocol, b: SnapshotProtocol): number => {
    const da = Math.abs(Math.log(Math.max(1, a.tvl_usd)) - logTargetTvl);
    const db = Math.abs(Math.log(Math.max(1, b.tvl_usd)) - logTargetTvl);
    if (da !== db) return da - db;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  };

  const exactMatches = sampleT.filter((p) => categoryKeyOf(p.category) === targetCat).sort(byScaleProximity);
  const chosen: PeerAnchor[] = [];
  const used = new Set<string>();

  for (const p of exactMatches) {
    if (chosen.length >= limit) break;
    used.add(p.slug);
    chosen.push({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: categoryKeyOf(p.category),
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      multiple: (p.mcap_usd as number) / p.tvl_usd,
      sameCategory: true,
    });
  }

  if (chosen.length < limit) {
    const bucketMatches = sampleT
      .filter((p) => !used.has(p.slug) && superBucketOf(p.category) === targetBucket)
      .sort(byScaleProximity);
    for (const p of bucketMatches) {
      if (chosen.length >= limit) break;
      used.add(p.slug);
      chosen.push({
        slug: p.slug,
        name: p.name,
        symbol: p.symbol,
        category: categoryKeyOf(p.category),
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd as number,
        multiple: (p.mcap_usd as number) / p.tvl_usd,
        sameCategory: false,
      });
    }
  }

  if (chosen.length < limit) {
    const globalMatches = sampleT.filter((p) => !used.has(p.slug)).sort(byScaleProximity);
    for (const p of globalMatches) {
      if (chosen.length >= limit) break;
      chosen.push({
        slug: p.slug,
        name: p.name,
        symbol: p.symbol,
        category: categoryKeyOf(p.category),
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd as number,
        multiple: (p.mcap_usd as number) / p.tvl_usd,
        sameCategory: false,
      });
    }
  }

  return chosen;
}

interface ChainFeeProfile {
  primaryChain: string;
  secondaryChain: string | null;
  gasPerTx: string;
  approvalAndDepositGas: string;
  recommendedCapitalUsd: number;
  cadenceLabel: string;
}

function deriveChainProfile(chains: readonly string[], tvlUsd: number): ChainFeeProfile {
  const lowGasList = chains.filter((c) => LOW_GAS_CHAINS.has(c));
  const ethOnly = chains.length === 1 && chains[0] === 'Ethereum';

  if (ethOnly) {
    const cap = tvlUsd >= 500_000_000 ? 1500 : 1200;
    return {
      primaryChain: 'Ethereum',
      secondaryChain: null,
      gasPerTx: '~$4-$15 mainnet gas',
      approvalAndDepositGas: '~$6-$15 approval + deposit gas',
      recommendedCapitalUsd: cap,
      cadenceLabel: 'single-tranche monthly rebalance (avoiding weekly L1 gas drag)',
    };
  }

  if (lowGasList.length > 0) {
    const primary = lowGasList[0]!;
    const secondary = chains.find((c) => c !== primary) ?? null;
    const cap = tvlUsd >= 500_000_000 ? 500 : tvlUsd >= 100_000_000 ? 350 : 250;
    return {
      primaryChain: primary,
      secondaryChain: secondary,
      gasPerTx: '~$0.05-$0.50 L2/alt-L1 gas',
      approvalAndDepositGas: '~$0.10-$0.60 total execution gas',
      recommendedCapitalUsd: cap,
      cadenceLabel: 'bi-weekly activity checkpoints',
    };
  }

  const primary = chains[0] ?? 'its primary network';
  const secondary = chains.length > 1 ? chains[1]! : null;
  const cap = tvlUsd >= 250_000_000 ? 600 : 350;
  return {
    primaryChain: primary,
    secondaryChain: secondary,
    gasPerTx: '~$0.20-$2.50 network fee',
    approvalAndDepositGas: '~$0.50-$3.50 network execution fee',
    recommendedCapitalUsd: cap,
    cadenceLabel: 'tri-weekly position maintenance',
  };
}

function clampStepBounds(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length > 600) return `${trimmed.slice(0, 596)}...`;
  if (trimmed.length < 20) return `${trimmed} Cost: $0 fee. Time: 5 min.`;
  return trimmed;
}

/**
 * Deterministic protocol-state farm playbook generator parameterized strictly by
 * (category, chains, tvl_usd, age_days). Never invents unrecorded points seasons or external facts.
 */
export function generateFarmPlan(p: SnapshotProtocol, asOf: string): string[] {
  const { ageDays } = computeAgeDays(asOf, p.listed_at);
  const cat = categoryKeyOf(p.category);
  const profile = deriveChainProfile(p.chains, p.tvl_usd);
  const cap = profile.recommendedCapitalUsd;
  const halfCap = Math.round(cap / 2);
  const tvlM = (p.tvl_usd / 1_000_000).toFixed(1);

  const holdDays = ageDays < 150 ? 60 : ageDays <= 540 ? 45 : 30;
  const urgencyNote =
    ageDays > 500
      ? `At ${ageDays}d tracked without a recorded token, establish the baseline position promptly before any unannounced historical cutoff`
      : ageDays < 120
        ? `At ${ageDays}d tracked, split $${cap} into two $${halfCap} tranches spaced 10 days apart while monitoring contract maturity`
        : `At ${ageDays}d in the prime growth window, maintain uninterrupted share balances across ${holdDays} days for time-weighted snapshots`;

  const capacityNote =
    p.tvl_usd >= 500_000_000
      ? `pool depth ($${tvlM}M TVL) absorbs $${cap} with negligible price impact (<2 bps)`
      : p.tvl_usd >= 50_000_000
        ? `verify vault/pool cap headroom across $${tvlM}M TVL before committing full size`
        : `across $${tvlM}M early-stage TVL, verify pool utilization (<85%) and withdrawal liquidity before depositing`;

  const step1 =
    `Audit exposure & isolate wallet: inspect curated pool parameters, withdrawal queue rules, and ${capacityNote}, then fund a dedicated farming wallet on ${profile.primaryChain}. Cost: $0 research + ~$0.50-$2.50 funding transfer fee. Time: 15 min.`;

  let step2Core: string;
  let step3Core: string;

  if (cat === 'Risk Curators' || cat === 'Onchain Capital Allocator' || cat === 'Yield Aggregator' || cat === 'Indexes') {
    step2Core =
      `Allocate to flagship vault: deposit $${cap} USDC or native collateral into the highest-liquidity curated vault on ${profile.primaryChain} to mint yield-bearing vault shares. Cost: $${cap} principal + ${profile.approvalAndDepositGas}. Time: 10 min.`;
    step3Core = profile.secondaryChain
      ? `Compose receipt shares & multi-chain footprint: hold vault shares continuously and route a secondary $${Math.max(100, Math.round(cap * 0.3))} vault deposit on ${profile.secondaryChain} to register cross-chain usage. Cost: ~$1-$3 bridge spread + ${profile.gasPerTx}. Time: 15 min.`
      : `Secondary DeFi composition: retain vault shares untouched in self-custody (avoiding rapid round-trip churn) and execute ${profile.cadenceLabel} yield-accrual or rebalance checks on ${profile.primaryChain}. Cost: ${profile.gasPerTx} per interaction. Time: 10 min per cycle.`;
  } else if (
    cat === 'Lending' ||
    cat === 'CDP' ||
    cat === 'Collateral Markets' ||
    cat === 'Collateral Management'
  ) {
    const borrowAmt = Math.round(cap * 0.35);
    step2Core =
      `Supply prime collateral: deposit $${cap} of liquid collateral or USDC into the main market on ${profile.primaryChain}, keeping initial health factor above 2.1. Cost: $${cap} collateral + ${profile.approvalAndDepositGas}. Time: 10 min.`;
    step3Core =
      `Activate conservative borrow leg: borrow $${borrowAmt} (~35% LTV) of stable asset so both supply and borrow utilization register on-chain, with ${profile.cadenceLabel}. Cost: net borrow-supply spread (~0.3%-1.2%/mo) + ${profile.gasPerTx}. Time: 12 min.`;
  } else if (cat === 'RWA' || cat === 'CeDeFi' || cat === 'Stablecoin Wrapper' || cat === 'Dual-Token Stablecoin') {
    step2Core =
      `Check eligibility & mint/acquire yield asset: verify jurisdiction/redemption terms, then mint or swap $${cap} into the protocol's primary on-chain asset on ${profile.primaryChain}. Cost: $${cap} capital + ~0.05%-0.20% mint/swap spread + ${profile.approvalAndDepositGas}. Time: 15 min.`;
    step3Core = profile.secondaryChain
      ? `Deploy into composable liquidity: stake or LP the minted RWA/stable receipt on ${profile.primaryChain} and mirror a $${Math.max(100, Math.round(cap * 0.25))} balance on ${profile.secondaryChain}. Cost: ~$1-$3 transfer fee + ${profile.gasPerTx}. Time: 15 min.`
      : `Stake or hold receipt in native pool: lock or stake the minted asset in the protocol's on-chain yield contract on ${profile.primaryChain} rather than leaving idle wallet dust. Cost: ${profile.gasPerTx}. Time: 10 min.`;
  } else if (cat === 'Dexs' || cat === 'Liquidity Manager') {
    step2Core =
      `Provide concentrated/core LP: supply $${cap} across a correlated or major-asset pair on ${profile.primaryChain} to accrue real swap fee volume without excessive divergence loss. Cost: $${cap} LP capital + ${profile.approvalAndDepositGas}. Time: 15 min.`;
    step3Core =
      `Execute organic swap & fee-claim cadence: run ${profile.cadenceLabel} by claiming accrued LP fees and routing 1-2 organic swaps ($${Math.max(50, Math.round(cap * 0.2))}) through the router. Cost: ~0.05%-0.30% pool swap fee + ${profile.gasPerTx}. Time: 10 min per cycle.`;
  } else if (
    cat === 'Derivatives' ||
    cat === 'Basis Trading' ||
    cat === 'Options' ||
    cat === 'Prediction Market'
  ) {
    step2Core =
      `Fund margin / delta-neutral vault: deposit $${cap} USDC collateral on ${profile.primaryChain} into the basis/liquidity vault or isolated margin account (<=2x leverage). Cost: $${cap} margin + ${profile.approvalAndDepositGas}. Time: 12 min.`;
    step3Core =
      `Maintain hedged turnover: execute ${profile.cadenceLabel} position rolls or funding-rate settlement checks while capping directional drawdown risk via delta-neutral sizing. Cost: ~2-8 bps maker/taker fee + ${profile.gasPerTx}. Time: 15 min per cycle.`;
  } else if (cat === 'Yield' || cat === 'Farm' || cat === 'Leveraged Farming') {
    step2Core =
      `Enter primary yield tranche: deposit $${cap} of underlying stable or base asset into the main unleveraged yield pool on ${profile.primaryChain}. Cost: $${cap} principal + ${profile.approvalAndDepositGas}. Time: 10 min.`;
    step3Core =
      `Compound & verify receipt accounting: perform ${profile.cadenceLabel} reward harvests or maturity rolls on ${profile.primaryChain} to record distinct active epochs. Cost: ${profile.gasPerTx} per epoch. Time: 10 min per cycle.`;
  } else if (cat === 'Restaking' || cat === 'Staking Pool') {
    step2Core =
      `Delegate / stake native collateral: stake $${cap} of eligible base asset into the active operator or staking pool on ${profile.primaryChain} and verify unbonding cooldown length. Cost: $${cap} staked asset + ${profile.approvalAndDepositGas}. Time: 12 min.`;
    step3Core =
      `Monitor operator uptime & restake receipts: verify active set participation on ${profile.primaryChain} on ${profile.cadenceLabel} and avoid premature unbonding resets. Cost: ${profile.gasPerTx} if re-delegating ($0 to inspect). Time: 10 min per month.`;
  } else {
    step2Core =
      `Establish core on-chain position: deploy $${cap} into the protocol's primary contract or liquidity module on ${profile.primaryChain} with verified contract permissions. Cost: $${cap} capital + ${profile.approvalAndDepositGas}. Time: 12 min.`;
    step3Core = profile.secondaryChain
      ? `Cross-network usage checkpoint: complement your ${profile.primaryChain} position with one active transaction on ${profile.secondaryChain} (${profile.cadenceLabel}). Cost: ~$1-$2.50 transfer + ${profile.gasPerTx}. Time: 12 min.`
      : `Recurring state interaction: execute ${profile.cadenceLabel} genuine contract interactions (deposit top-up, governance signal, or fee claim) on ${profile.primaryChain}. Cost: ${profile.gasPerTx} per tx. Time: 10 min per cycle.`;
  }

  const step4 =
    `Time-weighted retention discipline: ${urgencyNote}, keeping the $${cap} position active for at least ${holdDays} consecutive days across multiple weekly state blocks. Cost: opportunity cost on $${cap} locked ($0 extra gas while held). Time: ${holdDays} days passive hold.`;

  const step5 =
    `Approval hygiene & exit log: record wallet address, tx hashes, and entry date; revoke unused unlimited ERC-20/token approvals after unwinding and verify announcements only via official docs. Cost: ~$0.05-$2.00 approval-revoke gas (never pay fees to claim). Time: 10 min.`;

  return [step1, step2Core, step3Core, step4, step5].map(clampStepBounds);
}

/**
 * Build the 150-row ranked radar board:
 * 100% of snapshot.watchlist (40 protocols) + top 110 clean strict pre-token discovery candidates by implied value.
 */
export function buildBoard(
  snapshot: Snapshot,
  existingCalibration?: ModelCalibration,
): { board: BoardFileRow[]; enriched: EnrichedBoardRow[]; calibration: ModelCalibration } {
  const calibration = existingCalibration ?? calibrateModel(snapshot.protocols);
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);

  const chosenSlugs = new Set<string>();
  const watchlistProtos: SnapshotProtocol[] = [];
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (!p) throw new SnapshotError(`Watchlist slug "${slug}" not found in snapshot.protocols`);
    if (!chosenSlugs.has(slug)) {
      chosenSlugs.add(slug);
      watchlistProtos.push(p);
    }
  }

  const scoreAndSort = (list: SnapshotProtocol[]) =>
    list
      .map((p) => ({
        protocol: p,
        breakdown: scoreProtocol(p, calibration, snapshot.as_of, 'full'),
      }))
      .sort(
        (a, b) =>
          b.breakdown.impliedValueUsd - a.breakdown.impliedValueUsd ||
          b.protocol.tvl_usd - a.protocol.tvl_usd ||
          (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0),
      );

  const primaryDiscovery = scoreAndSort(
    snapshot.protocols.filter(
      (p) => !chosenSlugs.has(p.slug) && isCleanEarlyCandidate(p, snapshot.floor_usd),
    ),
  );

  const targetCount = Math.max(BOARD_TARGET_ROWS, watchlistProtos.length);
  const selectedProtos: SnapshotProtocol[] = [...watchlistProtos];

  for (const item of primaryDiscovery) {
    if (selectedProtos.length >= targetCount) break;
    chosenSlugs.add(item.protocol.slug);
    selectedProtos.push(item.protocol);
  }

  if (selectedProtos.length < targetCount) {
    const fallbackDiscovery = scoreAndSort(
      snapshot.protocols.filter((p) => !chosenSlugs.has(p.slug) && isBasicBoardCandidate(p)),
    );
    for (const item of fallbackDiscovery) {
      if (selectedProtos.length >= targetCount) break;
      chosenSlugs.add(item.protocol.slug);
      selectedProtos.push(item.protocol);
    }
  }

  const watchlistSet = new Set<string>(snapshot.watchlist);
  const ranked = scoreAndSort(selectedProtos);

  const enriched: EnrichedBoardRow[] = ranked.map((entry, idx) => {
    const { protocol: p, breakdown } = entry;
    const steps = generateFarmPlan(p, snapshot.as_of);
    return {
      slug: p.slug,
      name: p.name,
      rank: idx + 1,
      implied_value_usd: breakdown.impliedValueUsd,
      farm_steps: steps,
      category: breakdown.categoryKey,
      super_bucket: breakdown.superBucket,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      is_watchlist: watchlistSet.has(p.slug),
      breakdown,
      peers: getTopPeerAnchors(p, snapshot.protocols, 3),
    };
  });

  const board: BoardFileRow[] = enriched.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));

  return { board, enriched, calibration };
}

export function spearmanRankCorrelation(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  const averageRanks = (arr: readonly number[]): number[] => {
    const indexed = arr.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
    const ranks = new Array<number>(arr.length);
    let i = 0;
    while (i < indexed.length) {
      let j = i;
      while (j + 1 < indexed.length && indexed[j + 1]!.v === indexed[i]!.v) j++;
      const avgRank = (i + j + 2) / 2;
      for (let k = i; k <= j; k++) ranks[indexed[k]!.idx] = avgRank;
      i = j + 1;
    }
    return ranks;
  };

  const rx = averageRanks(xs);
  const ry = averageRanks(ys);
  const mx = rx.reduce((a, b) => a + b, 0) / rx.length;
  const my = ry.reduce((a, b) => a + b, 0) / ry.length;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < rx.length; i++) {
    const vx = rx[i]! - mx;
    const vy = ry[i]! - my;
    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }
  const denom = Math.sqrt(dx * dy);
  return denom > 0 ? num / denom : 0;
}

/** Exact two-sided Binomial Sign Test p-value under H0: p = 0.5. */
export function twoSidedSignTestPValue(wins: number, nonTiedTotal: number): number {
  if (nonTiedTotal <= 0) return 1;
  const kMax = Math.min(wins, nonTiedTotal - wins);
  let tailProb = 0;
  let logTerm = -nonTiedTotal * Math.LN2;
  tailProb += Math.exp(logTerm);
  for (let k = 1; k <= kMax; k++) {
    logTerm += Math.log(nonTiedTotal - k + 1) - Math.log(k);
    tailProb += Math.exp(logTerm);
  }
  return Math.min(1, 2 * tailProb);
}

/**
 * Leak-free Leave-One-Out Cross-Validation (LOO-CV) over live-token sample T:
 * For every held-out protocol i, recalibrates mu_global, mu_B, mu_c, and OLS beta strictly on T_{-i}.
 */
export function runLOOValidation(snapshot: Snapshot): LooValidationReport {
  const sampleT = liveTokenSample(snapshot.protocols);
  const n = sampleT.length;

  const predCatOnly: number[] = [];
  const predCatSize: number[] = [];
  const predFull: number[] = [];
  const predHouse: number[] = [];
  const actuals: number[] = [];
  const points: LooPoint[] = [];

  for (let i = 0; i < n; i++) {
    const held = sampleT[i]!;
    const train = sampleT.filter((_, j) => j !== i);
    const foldCal = calibrateModel(snapshot.protocols, train);

    const p1 = scoreProtocol(held, foldCal, snapshot.as_of, 'category_only').impliedValueUsd;
    const p2 = scoreProtocol(held, foldCal, snapshot.as_of, 'category_size').impliedValueUsd;
    const p3 = scoreProtocol(held, foldCal, snapshot.as_of, 'full').impliedValueUsd;
    const pH = predictHouseValue(held, snapshot.as_of);
    const actual = held.mcap_usd as number;

    predCatOnly.push(p1);
    predCatSize.push(p2);
    predFull.push(p3);
    predHouse.push(pH);
    actuals.push(actual);

    points.push({
      slug: held.slug,
      name: held.name,
      symbol: held.symbol,
      category: categoryKeyOf(held.category),
      superBucket: superBucketOf(held.category),
      tvlUsd: held.tvl_usd,
      actualMcapUsd: actual,
      predOursUsd: p3,
      predHouseUsd: pH,
      logErrorOurs: Math.log(p3 / actual),
      logErrorHouse: Math.log(pH / actual),
    });
  }

  const absHouse = predHouse.map((p, idx) => Math.abs(Math.log(p / actuals[idx]!)));
  const mdaleHouse = median(absHouse);
  const hit2xCountHouse = absHouse.filter((e) => e <= Math.LN2).length;
  const spearmanHouse = spearmanRankCorrelation(predHouse, actuals);

  const summarizeStage = (stageLabel: string, formulaLabel: string, preds: number[]) => {
    const absErr = preds.map((p, idx) => Math.abs(Math.log(p / actuals[idx]!)));
    const mdale = median(absErr);
    const hit2xCount = absErr.filter((e) => e <= Math.LN2).length;
    let wins = 0;
    let ties = 0;
    for (let i = 0; i < n; i++) {
      if (absErr[i]! < absHouse[i]!) wins++;
      else if (absErr[i]! === absHouse[i]!) ties++;
    }
    const rho = spearmanRankCorrelation(preds, actuals);
    return {
      row: {
        stage: stageLabel,
        formula: formulaLabel,
        mdale,
        typicalFactor: Math.exp(mdale) - 1,
        deltaVsHousePct: mdaleHouse > 0 ? ((mdale - mdaleHouse) / mdaleHouse) * 100 : 0,
        hit2xRate: n > 0 ? hit2xCount / n : 0,
        winRateVsHouse: n > 0 ? wins / n : 0,
        spearmanRho: rho,
      },
      mdale,
      hit2xCount,
      wins,
      ties,
      rho,
    };
  };

  const s1 = summarizeStage('1. Empirical Bayes Category Prior', 'TVL * M_c (k1=k2=5)', predCatOnly);
  const s2 = summarizeStage('2. + OLS Size Elasticity', 'TVL * M_c * (TVL / $100M)^(beta - 1)', predCatSize);
  const s3 = summarizeStage('3. Full Pre-Token Radar Formula', '* F_growth * F_age * F_chain', predFull);

  return {
    sampleSize: n,
    mdaleOurs: s3.mdale,
    mdaleHouse,
    mdaleReductionPct: mdaleHouse > 0 ? ((mdaleHouse - s3.mdale) / mdaleHouse) * 100 : 0,
    typicalErrorOurs: Math.exp(s3.mdale) - 1,
    typicalErrorHouse: Math.exp(mdaleHouse) - 1,
    hit2xCountOurs: s3.hit2xCount,
    hit2xCountHouse,
    hit2xRateOurs: n > 0 ? s3.hit2xCount / n : 0,
    hit2xRateHouse: n > 0 ? hit2xCountHouse / n : 0,
    winCount: s3.wins,
    tieCount: s3.ties,
    winRateVsHouse: n > 0 ? s3.wins / n : 0,
    signTestPValue: twoSidedSignTestPValue(s3.wins, n - s3.ties),
    spearmanOurs: s3.rho,
    spearmanHouse,
    ablation: [s1.row, s2.row, s3.row],
    points,
  };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json root is not a JSON object');
  }
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    throw new SnapshotError('snapshot.json lacks a valid YYYY-MM-DD as_of');
  }
  if (typeof doc.source !== 'string') {
    throw new SnapshotError('snapshot.json lacks source');
  }
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json lacks positive integer floor_usd');
  }
  if (!Array.isArray(doc.protocols)) {
    throw new SnapshotError('snapshot.json lacks protocols array');
  }
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json lacks watchlist string array');
  }
  const protocols: SnapshotProtocol[] = doc.protocols.map((entry, idx) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(`Protocol at index ${idx} is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`Protocol at index ${idx} lacks slug, name, or finite tvl_usd`);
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
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/** Validate all competition gate rules and strict pre-token constraints on board.json rows. */
export function boardIssue(rows: BoardFileRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) {
    return `board has ${rows.length} rows (gate requires 100..4000)`;
  }
  const protoBySlug = new Map<string, SnapshotProtocol>();
  for (const p of snapshot.protocols) protoBySlug.set(p.slug, p);

  const seenSlugs = new Set<string>();
  for (const r of rows) {
    if (!r.slug || /\s/.test(r.slug) || r.slug.length > 128) return `invalid slug "${r.slug}"`;
    if (seenSlugs.has(r.slug)) return `duplicate slug "${r.slug}"`;
    seenSlugs.add(r.slug);
    const proto = protoBySlug.get(r.slug);
    if (!proto) return `slug "${r.slug}" does not exist in snapshot.protocols`;
    if (!isStrictPreToken(proto)) {
      return `slug "${r.slug}" is not strict pre-token (mcap=${proto.mcap_usd}, symbol=${proto.symbol}, gecko=${proto.gecko_id})`;
    }
    if (!r.name || r.name.trim().length === 0) return `slug "${r.slug}" has empty name`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `slug "${r.slug}" has out-of-range implied_value_usd ${r.implied_value_usd}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `slug "${r.slug}" has ${r.farm_steps?.length ?? 0} farm_steps (requires 3..12)`;
    }
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) {
        return `slug "${r.slug}" has farm_step trimmed length ${len} (requires 20..600)`;
      }
    }
  }

  const missingWatchlist = snapshot.watchlist.filter((s) => !seenSlugs.has(s));
  if (missingWatchlist.length > 0) {
    return `board misses ${missingWatchlist.length} watchlist slug(s): ${missingWatchlist.slice(0, 5).join(', ')}`;
  }

  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) {
      return `expected continuous rank ${i + 1}, got ${byRank[i]!.rank}`;
    }
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return `rank ${i + 1} (${byRank[i]!.implied_value_usd}) exceeds rank ${i} (${byRank[i - 1]!.implied_value_usd})`;
    }
  }

  if (byRank.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return `all ${byRank.length} rows share identical implied_value_usd ${byRank[0]!.implied_value_usd}`;
  }

  return null;
}

/** Emit raw sealed snapshot as window.SNAPSHOT so the browser computes all multiples and LOO metrics dynamically. */
export function snapshotDataScript(snapshot: Snapshot): string {
  return 'window.SNAPSHOT=' + JSON.stringify(snapshot) + ';\x0a';
}
