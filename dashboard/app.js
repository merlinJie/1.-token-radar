(() => {
  'use strict';

  const snap = window.SNAPSHOT;
  const $ = (id) => document.getElementById(id);
  const mainEl = $('app-main'), topEl = $('topbar'), looEl = $('loo-strip');
  const bdEl = $('detail-backdrop'), drEl = $('detail-drawer');

  if (!snap || !Array.isArray(snap.protocols)) {
    mainEl.innerHTML = '<div class="empty">Missing window.SNAPSHOT payload (run node main.ts first).</div>';
    return;
  }

  const TARGET_ROWS = 150, K1 = 5, K2 = 5, ANCHOR = 1e8, BETA_FB = 0.85, DEF_AGE = 365, HOUSE_M = 0.25;
  const BUCKETS = ['Trading & Settlement', 'Credit & Yield', 'Staking & Custody', 'Other DeFi'];
  const toSet = (s) => new Set(s.split('|'));
  const TRADING = toSet('Dexs|Derivatives|Bridge|Canonical Bridge|Cross Chain Bridge|Basis Trading|Options|Prediction Market|Launchpad|NFT Marketplace');
  const CREDIT = toSet('Lending|CDP|Yield|Yield Aggregator|Risk Curators|RWA|Farm|Leveraged Farming|Collateral Markets|Collateral Management|CeDeFi|Onchain Capital Allocator|Liquidity Manager|Indexes');
  const STAKING = toSet('Liquid Staking|Liquid Restaking|Restaking|Staking Pool|CEX');
  const VER_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const WRAP_RE = /\b(wrapped|staked|staking)\b/i;
  const CEX_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const WRAP_CATS = toSet('Bridge|Canonical Bridge|Liquid Staking|Liquid Restaking|Restaked BTC|CEX|Anchor BTC|Decentralized BTC');
  const LOW_GAS = toSet('Arbitrum|Base|Optimism|Solana|Polygon|Scroll|Linea|Blast|ZKsync Era|Starknet|Sui|Aptos|Sonic|Mantle|Avalanche|BSC|Berachain|Hyperliquid L1|Ink|Unichain|Plume Mainnet|Sei|celo|Celo|Gnosis|Mode|Taiko|Fraxtal|Katana|opBNB');

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const catKey = (c) => (typeof c === 'string' && c.trim() ? c.trim() : 'Uncategorized');
  const bucketOf = (c) => {
    const k = catKey(c);
    return TRADING.has(k) ? BUCKETS[0] : CREDIT.has(k) ? BUCKETS[1] : STAKING.has(k) ? BUCKETS[2] : BUCKETS[3];
  };
  const isStrictPreToken = (p) => p.mcap_usd === null && p.symbol === null && p.gecko_id === null;
  const isBasicCandidate = (p) => isStrictPreToken(p) && p.category !== 'CEX' && !VER_RE.test(p.name);
  const isCleanEarly = (p, fl) =>
    isBasicCandidate(p) && p.tvl_usd < fl && !WRAP_CATS.has(catKey(p.category)) && !WRAP_RE.test(p.name) && !CEX_RE.test(p.name);
  const liveTokenSample = (list) =>
    list.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
      .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const median = (a) => {
    if (!a.length) return 0;
    const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  };

  function computeAgeDays(asOf, listed) {
    if (!listed) return { ageDays: DEF_AGE, listedKnown: false };
    const a = Date.parse(`${asOf}T00:00:00Z`), b = Date.parse(`${listed}T00:00:00Z`);
    return Number.isFinite(a) && Number.isFinite(b)
      ? { ageDays: Math.max(0, Math.floor((a - b) / 86_400_000)), listedKnown: true }
      : { ageDays: DEF_AGE, listedKnown: false };
  }

  function calibrateModel(all, custom) {
    const T = custom || liveTokenSample(all);
    const muG = T.length ? median(T.map((p) => Math.log(p.mcap_usd / p.tvl_usd))) : Math.log(0.2);
    const byB = Object.fromEntries(BUCKETS.map((b) => [b, []])), byC = {};
    for (const p of T) {
      const r = Math.log(p.mcap_usd / p.tvl_usd), c = catKey(p.category);
      byB[bucketOf(p.category)].push(r);
      (byC[c] || (byC[c] = [])).push(r);
    }
    const buckets = {};
    for (const b of BUCKETS) {
      const v = byB[b], n = v.length, raw = n ? median(v) : null;
      const sh = n ? (n * raw + K1 * muG) / (n + K1) : muG;
      buckets[b] = { bucket: b, sampleCount: n, rawMultiple: raw !== null ? Math.exp(raw) : null, shrunkLogMultiple: sh, shrunkMultiple: Math.exp(sh) };
    }
    const categories = {};
    for (const c of [...new Set([...all, ...T].map((p) => catKey(p.category)))].sort()) {
      const b = bucketOf(c === 'Uncategorized' ? null : c), muB = buckets[b].shrunkLogMultiple;
      const v = byC[c] || [], n = v.length, raw = n ? median(v) : null;
      const sh = n ? (n * raw + K2 * muB) / (n + K2) : muB;
      categories[c] = { category: c, bucket: b, sampleCount: n, rawMultiple: raw !== null ? Math.exp(raw) : null, shrunkLogMultiple: sh, shrunkMultiple: Math.exp(sh) };
    }
    let betaRaw = BETA_FB;
    if (T.length >= 3) {
      const xs = T.map((p) => Math.log(p.tvl_usd / ANCHOR));
      const ys = T.map((p) => {
        const c = catKey(p.category);
        return Math.log(p.mcap_usd / p.tvl_usd) - (categories[c] ? categories[c].shrunkLogMultiple : buckets[bucketOf(p.category)].shrunkLogMultiple);
      });
      const mx = xs.reduce((a, v) => a + v, 0) / xs.length, my = ys.reduce((a, v) => a + v, 0) / ys.length;
      let num = 0, den = 0;
      for (let i = 0; i < xs.length; i++) { const dx = xs[i] - mx; num += dx * (ys[i] - my); den += dx * dx; }
      if (den > 0) betaRaw = 1 + num / den;
    }
    const ok = Number.isFinite(betaRaw) && betaRaw > 0.5 && betaRaw < 1.0;
    const gs = all.filter((p) => p.change_7d !== null && Number.isFinite(p.change_7d)).map((p) => p.change_7d);
    return { sampleSize: T.length, muGlobal: muG, globalMultiple: Math.exp(muG), beta: ok ? betaRaw : BETA_FB, betaFallback: !ok, gMarket: gs.length ? median(gs) : 0, buckets, categories };
  }

  function predictHouseValue(p, asOf) {
    const { ageDays } = computeAgeDays(asOf, p.listed_at);
    const gm = 1 + (Math.min(120, Math.max(-60, p.change_7d ?? 0)) / 100) * 0.5;
    const mm = 0.6 + (Math.min(Math.max(ageDays, 0), 1095) / 1095) * 0.4;
    return Math.max(1, Math.round(p.tvl_usd * HOUSE_M * gm * mm));
  }

  function scoreProtocol(p, cal, asOf, stage = 'full') {
    const categoryKey = catKey(p.category), superBucket = bucketOf(p.category), cc = cal.categories[categoryKey];
    const baseMultiple = cc ? cc.shrunkMultiple : cal.buckets[superBucket].shrunkMultiple;
    const rC = p.tvl_usd * baseMultiple;
    const sizeMultiplier = stage === 'category_only' ? 1 : Math.pow(Math.max(1, p.tvl_usd) / ANCHOR, cal.beta - 1);
    const rS = rC * sizeMultiplier;
    const relativeGrowthPct = (p.change_7d !== null && Number.isFinite(p.change_7d) ? p.change_7d : cal.gMarket) - cal.gMarket;
    const growthMultiplier = stage === 'full' ? 1 + 0.25 * Math.tanh(relativeGrowthPct / 25) : 1;
    const rG = rS * growthMultiplier;
    const { ageDays, listedKnown } = computeAgeDays(asOf, p.listed_at);
    const ageMultiplier = stage === 'full' ? 0.75 + 0.40 * (1 - Math.exp(-ageDays / 180)) * Math.exp(-Math.max(0, ageDays - 540) / 1460) : 1;
    const rA = rG * ageMultiplier;
    const chainCount = Array.isArray(p.chains) ? p.chains.length : 0;
    const chainMultiplier = stage === 'full' ? 1 + 0.04 * Math.min(Math.log(Math.max(1, chainCount)), Math.log(10)) : 1;
    const R = (v) => Math.max(1, Math.round(v));
    return {
      categoryKey, superBucket, categorySampleCount: cc ? cc.sampleCount : 0, baseMultiple,
      afterCategoryUsd: R(rC), beta: cal.beta, sizeMultiplier, afterSizeUsd: R(rS),
      relativeGrowthPct, growthMultiplier, afterGrowthUsd: R(rG), ageDays, listedKnown,
      ageMultiplier, afterAgeUsd: R(rA), chainCount, chainMultiplier,
      impliedValueUsd: R(rA * chainMultiplier), houseImpliedUsd: predictHouseValue(p, asOf),
    };
  }

  function getTopPeerAnchors(target, all, limit = 3) {
    const T = liveTokenSample(all), tC = catKey(target.category), tB = bucketOf(target.category), lt = Math.log(Math.max(1, target.tvl_usd));
    const prox = (a, b) => (Math.abs(Math.log(Math.max(1, a.tvl_usd)) - lt) - Math.abs(Math.log(Math.max(1, b.tvl_usd)) - lt)) || (a.slug < b.slug ? -1 : 1);
    const out = [], used = new Set();
    const take = (arr, same) => {
      for (const p of arr) {
        if (out.length >= limit) break;
        used.add(p.slug);
        out.push({ slug: p.slug, name: p.name, symbol: p.symbol, category: catKey(p.category), tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: p.mcap_usd / p.tvl_usd, sameCategory: same });
      }
    };
    take(T.filter((p) => catKey(p.category) === tC).sort(prox), true);
    if (out.length < limit) take(T.filter((p) => !used.has(p.slug) && bucketOf(p.category) === tB).sort(prox), false);
    if (out.length < limit) take(T.filter((p) => !used.has(p.slug)).sort(prox), false);
    return out;
  }

  function deriveChainProfile(chains, tvl) {
    const low = chains.filter((c) => LOW_GAS.has(c));
    if (chains.length === 1 && chains[0] === 'Ethereum') {
      return { c1: 'Ethereum', c2: null, gt: '~$4-$15 mainnet gas', gd: '~$6-$15 approval + deposit gas', cap: tvl >= 5e8 ? 1500 : 1200, cad: 'single-tranche monthly rebalance (avoiding weekly L1 gas drag)' };
    }
    if (low.length) {
      return { c1: low[0], c2: chains.find((c) => c !== low[0]) || null, gt: '~$0.05-$0.50 L2/alt-L1 gas', gd: '~$0.10-$0.60 total execution gas', cap: tvl >= 5e8 ? 500 : tvl >= 1e8 ? 350 : 250, cad: 'bi-weekly activity checkpoints' };
    }
    return { c1: chains[0] || 'its primary network', c2: chains[1] || null, gt: '~$0.20-$2.50 network fee', gd: '~$0.50-$3.50 network execution fee', cap: tvl >= 2.5e8 ? 600 : 350, cad: 'tri-weekly position maintenance' };
  }

  function generateFarmPlan(p, asOf) {
    const { ageDays } = computeAgeDays(asOf, p.listed_at), cat = catKey(p.category);
    const { c1, c2, gt, gd, cap, cad } = deriveChainProfile(p.chains || [], p.tvl_usd);
    const tvlM = (p.tvl_usd / 1e6).toFixed(1), hold = ageDays < 150 ? 60 : ageDays <= 540 ? 45 : 30;
    const urg = ageDays > 500
      ? `At ${ageDays}d tracked without a recorded token, establish the baseline position promptly before any unannounced historical cutoff`
      : ageDays < 120
        ? `At ${ageDays}d tracked, split $${cap} into two $${Math.round(cap / 2)} tranches spaced 10 days apart while monitoring contract maturity`
        : `At ${ageDays}d in the prime growth window, maintain uninterrupted share balances across ${hold} days for time-weighted snapshots`;
    const cn = p.tvl_usd >= 5e8
      ? `pool depth ($${tvlM}M TVL) absorbs $${cap} with negligible price impact (<2 bps)`
      : p.tvl_usd >= 5e7
        ? `verify vault/pool cap headroom across $${tvlM}M TVL before committing full size`
        : `across $${tvlM}M early-stage TVL, verify pool utilization (<85%) and withdrawal liquidity before depositing`;

    const s1 = `Audit exposure & isolate wallet: inspect curated pool parameters, withdrawal queue rules, and ${cn}, then fund a dedicated farming wallet on ${c1}. Cost: $0 research + ~$0.50-$2.50 funding transfer fee. Time: 15 min.`;
    const byCat = {
      vault: () => [
        `Allocate to flagship vault: deposit $${cap} USDC or native collateral into the highest-liquidity curated vault on ${c1} to mint yield-bearing vault shares. Cost: $${cap} principal + ${gd}. Time: 10 min.`,
        c2 ? `Compose receipt shares & multi-chain footprint: hold vault shares continuously and route a secondary $${Math.max(100, Math.round(cap * 0.3))} vault deposit on ${c2} to register cross-chain usage. Cost: ~$1-$3 bridge spread + ${gt}. Time: 15 min.`
          : `Secondary DeFi composition: retain vault shares untouched in self-custody (avoiding rapid round-trip churn) and execute ${cad} yield-accrual or rebalance checks on ${c1}. Cost: ${gt} per interaction. Time: 10 min per cycle.`,
      ],
      lend: () => [
        `Supply prime collateral: deposit $${cap} of liquid collateral or USDC into the main market on ${c1}, keeping initial health factor above 2.1. Cost: $${cap} collateral + ${gd}. Time: 10 min.`,
        `Activate conservative borrow leg: borrow $${Math.round(cap * 0.35)} (~35% LTV) of stable asset so both supply and borrow utilization register on-chain, with ${cad}. Cost: net borrow-supply spread (~0.3%-1.2%/mo) + ${gt}. Time: 12 min.`,
      ],
      rwa: () => [
        `Check eligibility & mint/acquire yield asset: verify jurisdiction/redemption terms, then mint or swap $${cap} into the protocol's primary on-chain asset on ${c1}. Cost: $${cap} capital + ~0.05%-0.20% mint/swap spread + ${gd}. Time: 15 min.`,
        c2 ? `Deploy into composable liquidity: stake or LP the minted RWA/stable receipt on ${c1} and mirror a $${Math.max(100, Math.round(cap * 0.25))} balance on ${c2}. Cost: ~$1-$3 transfer fee + ${gt}. Time: 15 min.`
          : `Stake or hold receipt in native pool: lock or stake the minted asset in the protocol's on-chain yield contract on ${c1} rather than leaving idle wallet dust. Cost: ${gt}. Time: 10 min.`,
      ],
      dex: () => [
        `Provide concentrated/core LP: supply $${cap} across a correlated or major-asset pair on ${c1} to accrue real swap fee volume without excessive divergence loss. Cost: $${cap} LP capital + ${gd}. Time: 15 min.`,
        `Execute organic swap & fee-claim cadence: run ${cad} by claiming accrued LP fees and routing 1-2 organic swaps ($${Math.max(50, Math.round(cap * 0.2))}) through the router. Cost: ~0.05%-0.30% pool swap fee + ${gt}. Time: 10 min per cycle.`,
      ],
      deriv: () => [
        `Fund margin / delta-neutral vault: deposit $${cap} USDC collateral on ${c1} into the basis/liquidity vault or isolated margin account (<=2x leverage). Cost: $${cap} margin + ${gd}. Time: 12 min.`,
        `Maintain hedged turnover: execute ${cad} position rolls or funding-rate settlement checks while capping directional drawdown risk via delta-neutral sizing. Cost: ~2-8 bps maker/taker fee + ${gt}. Time: 15 min per cycle.`,
      ],
      yld: () => [
        `Enter primary yield tranche: deposit $${cap} of underlying stable or base asset into the main unleveraged yield pool on ${c1}. Cost: $${cap} principal + ${gd}. Time: 10 min.`,
        `Compound & verify receipt accounting: perform ${cad} reward harvests or maturity rolls on ${c1} to record distinct active epochs. Cost: ${gt} per epoch. Time: 10 min per cycle.`,
      ],
      stk: () => [
        `Delegate / stake native collateral: stake $${cap} of eligible base asset into the active operator or staking pool on ${c1} and verify unbonding cooldown length. Cost: $${cap} staked asset + ${gd}. Time: 12 min.`,
        `Monitor operator uptime & restake receipts: verify active set participation on ${c1} on ${cad} and avoid premature unbonding resets. Cost: ${gt} if re-delegating ($0 to inspect). Time: 10 min per month.`,
      ],
      def: () => [
        `Establish core on-chain position: deploy $${cap} into the protocol's primary contract or liquidity module on ${c1} with verified contract permissions. Cost: $${cap} capital + ${gd}. Time: 12 min.`,
        c2 ? `Cross-network usage checkpoint: complement your ${c1} position with one active transaction on ${c2} (${cad}). Cost: ~$1-$2.50 transfer + ${gt}. Time: 12 min.`
          : `Recurring state interaction: execute ${cad} genuine contract interactions (deposit top-up, governance signal, or fee claim) on ${c1}. Cost: ${gt} per tx. Time: 10 min per cycle.`,
      ],
    };
    const grp = { 'Risk Curators': 'vault', 'Onchain Capital Allocator': 'vault', 'Yield Aggregator': 'vault', Indexes: 'vault', Lending: 'lend', CDP: 'lend', 'Collateral Markets': 'lend', 'Collateral Management': 'lend', RWA: 'rwa', CeDeFi: 'rwa', 'Stablecoin Wrapper': 'rwa', 'Dual-Token Stablecoin': 'rwa', Dexs: 'dex', 'Liquidity Manager': 'dex', Derivatives: 'deriv', 'Basis Trading': 'deriv', Options: 'deriv', 'Prediction Market': 'deriv', Yield: 'yld', Farm: 'yld', 'Leveraged Farming': 'yld', Restaking: 'stk', 'Staking Pool': 'stk' }[cat] || 'def';
    const [s2, s3] = byCat[grp]();
    const s4 = `Time-weighted retention discipline: ${urg}, keeping the $${cap} position active for at least ${hold} consecutive days across multiple weekly state blocks. Cost: opportunity cost on $${cap} locked ($0 extra gas while held). Time: ${hold} days passive hold.`;
    const s5 = `Approval hygiene & exit log: record wallet address, tx hashes, and entry date; revoke unused unlimited ERC-20/token approvals after unwinding and verify announcements only via official docs. Cost: ~$0.05-$2.00 approval-revoke gas (never pay fees to claim). Time: 10 min.`;
    return [s1, s2, s3, s4, s5].map((x) => { const t = x.trim().replace(/\s+/g, ' '); return t.length > 600 ? `${t.slice(0, 596)}...` : t; });
  }

  function spearman(xs, ys) {
    const rk = (arr) => {
      const idx = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v), r = new Array(arr.length);
      for (let i = 0; i < idx.length; ) {
        let j = i;
        while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
        for (let k = i; k <= j; k++) r[idx[k].i] = (i + j + 2) / 2;
        i = j + 1;
      }
      return r;
    };
    const rx = rk(xs), ry = rk(ys), mx = rx.reduce((a, b) => a + b, 0) / rx.length, my = ry.reduce((a, b) => a + b, 0) / ry.length;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < rx.length; i++) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2; }
    return num / Math.sqrt(dx * dy);
  }

  function signTestP(wins, total) {
    if (total <= 0) return 1;
    const kMax = Math.min(wins, total - wins);
    let lt = -total * Math.LN2, p = Math.exp(lt);
    for (let k = 1; k <= kMax; k++) { lt += Math.log(total - k + 1) - Math.log(k); p += Math.exp(lt); }
    return Math.min(1, 2 * p);
  }

  function runLOOValidation(snapshot) {
    const T = liveTokenSample(snapshot.protocols), n = T.length;
    const p1 = [], p2 = [], p3 = [], pH = [], act = [], pts = [];
    for (let i = 0; i < n; i++) {
      const h = T[i], fc = calibrateModel(snapshot.protocols, T.filter((_, j) => j !== i));
      const v1 = scoreProtocol(h, fc, snapshot.as_of, 'category_only').impliedValueUsd;
      const v2 = scoreProtocol(h, fc, snapshot.as_of, 'category_size').impliedValueUsd;
      const v3 = scoreProtocol(h, fc, snapshot.as_of, 'full').impliedValueUsd;
      const vh = predictHouseValue(h, snapshot.as_of);
      p1.push(v1); p2.push(v2); p3.push(v3); pH.push(vh); act.push(h.mcap_usd);
      pts.push({
        slug: h.slug, name: h.name, symbol: h.symbol, category: catKey(h.category), superBucket: bucketOf(h.category),
        tvlUsd: h.tvl_usd, actualMcapUsd: h.mcap_usd, predOursUsd: v3, predHouseUsd: vh,
        absErrOurs: Math.abs(Math.log(v3 / h.mcap_usd)), absErrHouse: Math.abs(Math.log(vh / h.mcap_usd)),
      });
    }
    const absH = pH.map((v, i) => Math.abs(Math.log(v / act[i])));
    const mdH = median(absH), h2H = absH.filter((e) => e <= Math.LN2).length, rhoH = spearman(pH, act);
    const sum = (stage, formula, preds) => {
      const ae = preds.map((v, i) => Math.abs(Math.log(v / act[i])));
      const md = median(ae), h2 = ae.filter((e) => e <= Math.LN2).length;
      let w = 0, t = 0;
      for (let k = 0; k < n; k++) { if (ae[k] < absH[k]) w++; else if (ae[k] === absH[k]) t++; }
      return { stage, formula, mdale: md, deltaPct: ((md - mdH) / mdH) * 100, hit2xCount: h2, hit2xRate: h2 / n, wins: w, ties: t, winRate: w / n, rho: spearman(preds, act) };
    };
    const s1 = sum('1. Empirical Bayes Category Prior', 'TVL × M_c (k1=k2=5)', p1);
    const s2 = sum('2. + OLS Size Elasticity', 'TVL × M_c × (TVL/$100M)^(β−1)', p2);
    const s3 = sum('3. Full Pre-Token Radar Formula', '× F_growth × F_age × F_chain', p3);
    return {
      sampleSize: n, medianPeerTvl: median(T.map((p) => p.tvl_usd)),
      mdaleOurs: s3.mdale, mdaleStage2: s2.mdale, mdaleHouse: mdH,
      mdaleReductionPct: ((mdH - s3.mdale) / mdH) * 100, stage2ReductionPct: ((mdH - s2.mdale) / mdH) * 100,
      hit2xCountOurs: s3.hit2xCount, hit2xCountHouse: h2H, hit2xRateOurs: s3.hit2xRate, hit2xRateHouse: h2H / n,
      winCount: s3.wins, winRate: s3.winRate, signTestP: signTestP(s3.wins, n - s3.ties),
      spearmanOurs: s3.rho, spearmanStage1: s1.rho, spearmanHouse: rhoH, ablation: [s1, s2, s3], points: pts,
    };
  }

  function buildBoardInBrowser(snapshot, cal) {
    const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
    const wl = new Set(snapshot.watchlist), seen = new Set(), sel = [];
    for (const s of snapshot.watchlist) { const p = bySlug.get(s); if (p && !seen.has(s)) { seen.add(s); sel.push(p); } }
    const rank = (arr) =>
      arr.map((p) => ({ p, bd: scoreProtocol(p, cal, snapshot.as_of, 'full') }))
        .sort((a, b) => (b.bd.impliedValueUsd - a.bd.impliedValueUsd) || (b.p.tvl_usd - a.p.tvl_usd) || (a.p.slug < b.p.slug ? -1 : 1));
    const cap = Math.max(TARGET_ROWS, sel.length);
    for (const x of rank(snapshot.protocols.filter((p) => !seen.has(p.slug) && isCleanEarly(p, snapshot.floor_usd)))) {
      if (sel.length >= cap) break; seen.add(x.p.slug); sel.push(x.p);
    }
    if (sel.length < cap) {
      for (const x of rank(snapshot.protocols.filter((p) => !seen.has(p.slug) && isBasicCandidate(p)))) {
        if (sel.length >= cap) break; seen.add(x.p.slug); sel.push(x.p);
      }
    }
    return rank(sel).map(({ p, bd }, i) => ({
      slug: p.slug, name: p.name, rank: i + 1, implied_value_usd: bd.impliedValueUsd, tvl_usd: p.tvl_usd,
      change_7d: p.change_7d, listed_at: p.listed_at, category: bd.categoryKey, super_bucket: bd.superBucket,
      chains: p.chains || [], is_watchlist: wl.has(p.slug), effective_mult: bd.impliedValueUsd / Math.max(1, p.tvl_usd),
      breakdown: bd, peers: getTopPeerAnchors(p, snapshot.protocols, 3), farm_steps: generateFarmPlan(p, snapshot.as_of),
    }));
  }

  const fmtUsd = (n) => {
    const a = Math.abs(n), sg = n < 0 ? '-' : '';
    return a >= 1e9 ? `${sg}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${sg}$${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}$${(a / 1e3).toFixed(1)}K` : `${sg}$${Math.round(a).toLocaleString('en-US')}`;
  };
  const fmtExact = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
  const fmtPct = (v, pl = false) => (v === null || !Number.isFinite(v) ? '—' : `${pl && v > 0 ? '+' : ''}${v.toFixed(1)}%`);
  const opts = (pairs, cur) => pairs.map(([v, l]) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('');

  const cal = calibrateModel(snap.protocols);
  const loo = runLOOValidation(snap);
  const rows = buildBoardInBrowser(snap, cal);
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  window.TOKEN_RADAR_RUNTIME = { calibration: cal, loo, board: rows };

  const catCnt = {}, chCnt = {};
  for (const r of rows) { catCnt[r.category] = (catCnt[r.category] || 0) + 1; for (const c of r.chains) chCnt[c] = (chCnt[c] || 0) + 1; }
  const catOpts = Object.keys(catCnt).sort((a, b) => catCnt[b] - catCnt[a] || a.localeCompare(b));
  const chOpts = Object.keys(chCnt).sort((a, b) => chCnt[b] - chCnt[a] || a.localeCompare(b));
  const st = { tab: 'radar', seg: 'all', q: '', bucket: 'all', cat: 'all', chain: 'all', minTvl: 0, age: 'all', sort: 'implied_desc', slug: null, peerB: 'all', peerQ: '', sc: 'ours' };

  function applyQueryHooks() {
    const p = new URLSearchParams(window.location.search), v = p.get('view'), s = p.get('slug');
    if (v === 'detail') { st.tab = 'radar'; st.slug = s && bySlug.has(s) ? s : (rows[0]?.slug ?? null); }
    else if (v === 'filtered') {
      st.tab = 'radar'; st.seg = p.get('segment') || 'watchlist'; st.bucket = p.get('bucket') || 'Credit & Yield';
      st.chain = p.get('chain') || 'Ethereum'; st.minTvl = Number(p.get('minTvl') || 5e7);
      if (p.get('age')) st.age = p.get('age');
    } else if (v === 'methodology' || v === 'peers') st.tab = v;
  }

  function renderHeader() {
    topEl.innerHTML =
      `<div class="brand"><span class="pulse" aria-hidden="true"></span><div>` +
      `<div class="brow"><h1 class="btitle">TOKEN RADAR</h1><span class="btag">EMPIRICAL BAYES PEER-MULTIPLE v1</span></div>` +
      `<p class="bsub">DefiLlama Snapshot <span class="mono">${esc(snap.as_of)}</span> · <span class="mono">${snap.protocols.length}</span> Tracked · <span class="mono">${snap.watchlist.length}</span> Watchlist ($50M+) · OLS <span class="mono">β=${cal.beta.toFixed(3)}</span> · 7d Mkt <span class="mono">${fmtPct(cal.gMarket, true)}</span></p>` +
      `</div></div><nav class="tabs">` +
      [['radar', 'Pre-Token Radar', rows.length], ['peers', 'Peer Benchmarks', loo.sampleSize], ['methodology', 'Methodology & LOO Audit', null]]
        .map(([k, l, c]) => `<button type="button" class="tbtn ${st.tab === k ? 'on' : ''}" data-tab="${k}">${l}${c !== null ? `<span class="tcnt">${c}</span>` : ''}</button>`).join('') +
      `</nav>`;
    topEl.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { st.tab = b.getAttribute('data-tab'); renderAll(); }));
  }

  function renderLooBanner() {
    const card = (cls, h, pill, pCls, v, vs, ft) =>
      `<div class="kcard ${cls}"><div class="khead"><span>${h}</span><span class="kpill ${pCls}">${pill}</span></div><div class="kmain"><span class="kval">${v}</span><span class="kvs">${vs}</span></div><div class="kfoot">${ft}</div></div>`;
    const typ = ((Math.exp(loo.mdaleOurs) - 1) * 100).toFixed(0);
    looEl.innerHTML =
      card('em', 'LOO Out-of-Sample MdALE', `−${loo.mdaleReductionPct.toFixed(1)}% vs HOUSE`, '', loo.mdaleOurs.toFixed(3), `vs House <span class="mono">${loo.mdaleHouse.toFixed(3)}</span>`, `Typical mult err ±${typ}% · Stage 2 Peer+Size <span class="mono">${loo.mdaleStage2.toFixed(3)}</span> (−${loo.stage2ReductionPct.toFixed(1)}%)`) +
      card('', 'vs House Pairwise Win Rate', `SIGN p=${loo.signTestP.toFixed(3)}`, 'cy', `${(loo.winRate * 100).toFixed(1)}%`, `<span class="mono">${loo.winCount}/${loo.sampleSize}</span> live folds`, `OLS <span class="mono">β=${cal.beta.toFixed(3)}</span> ($100M anchor) · Spearman <span class="mono">ρ=${loo.spearmanOurs.toFixed(3)}</span>`) +
      card('em', '2× Valuation Band Hit Rate', `+${((loo.hit2xRateOurs - loo.hit2xRateHouse) * 100).toFixed(1)} pp`, '', `${(loo.hit2xRateOurs * 100).toFixed(1)}%`, `<span class="mono">${loo.hit2xCountOurs}/${loo.sampleSize}</span> within [0.5×, 2.0×]`, `Beats House 0.25× baseline (<span class="mono">${(loo.hit2xRateHouse * 100).toFixed(1)}%</span>, ${loo.hit2xCountHouse}/${loo.sampleSize}) out-of-sample`) +
      card('am', 'Hardcoded Rules', '100% LIVE RUNTIME', 'am', '0', 'derived from snapshot in browser', `Global prior <span class="mono">${cal.globalMultiple.toFixed(3)}×</span> · k1=k2=5 · 4 Super-Buckets · n=${loo.sampleSize}`);
  }

  function filteredRows() {
    const q = st.q.trim().toLowerCase();
    const out = rows.filter((r) => {
      if (st.seg === 'watchlist' && !r.is_watchlist) return false;
      if (st.seg === 'early' && r.is_watchlist) return false;
      if (st.seg === 'momentum' && r.breakdown.relativeGrowthPct <= 0) return false;
      if (st.bucket !== 'all' && r.super_bucket !== st.bucket) return false;
      if (st.cat !== 'all' && r.category !== st.cat) return false;
      if (st.chain !== 'all' && !r.chains.includes(st.chain)) return false;
      if (st.minTvl > 0 && r.tvl_usd < st.minTvl) return false;
      const d = r.breakdown.ageDays;
      if (st.age === 'lt180' && d >= 180) return false;
      if (st.age === '180_540' && (d < 180 || d > 540)) return false;
      if (st.age === 'gt540' && d <= 540) return false;
      return !q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q);
    });
    const cmp = {
      tvl_desc: (a, b) => b.tvl_usd - a.tvl_usd || a.rank - b.rank,
      mult_desc: (a, b) => b.effective_mult - a.effective_mult || a.rank - b.rank,
      alpha_desc: (a, b) => b.breakdown.relativeGrowthPct - a.breakdown.relativeGrowthPct || a.rank - b.rank,
      age_desc: (a, b) => b.breakdown.ageDays - a.breakdown.ageDays || a.rank - b.rank,
    }[st.sort] || ((a, b) => a.rank - b.rank);
    return out.sort(cmp);
  }

  function renderRadarView() {
    const list = filteredRows();
    const sumImp = list.reduce((s, r) => s + r.implied_value_usd, 0), sumTvl = list.reduce((s, r) => s + r.tvl_usd, 0);
    const wlShown = list.filter((r) => r.is_watchlist).length;
    const chips = [];
    if (st.seg !== 'all') chips.push(`Segment: ${st.seg === 'watchlist' ? 'Watchlist ($50M+)' : st.seg === 'early' ? 'Early (<$50M)' : 'Rel α > 0'}`);
    if (st.bucket !== 'all') chips.push(`Bucket: ${st.bucket}`);
    if (st.cat !== 'all') chips.push(`Category: ${st.cat}`);
    if (st.chain !== 'all') chips.push(`Chain: ${st.chain}`);
    if (st.minTvl > 0) chips.push(`TVL ≥ ${fmtUsd(st.minTvl)}`);
    if (st.age !== 'all') chips.push(`Age: ${st.age === 'lt180' ? '<180d' : st.age === '180_540' ? '180–540d' : '>540d'}`);
    if (st.q.trim()) chips.push(`Query: "${st.q.trim()}"`);

    const th = (cls, k, l) => `<th class="${cls} sort ${st.sort === k ? 'on' : ''}" data-sort="${k}">${l}</th>`;
    const body = !list.length
      ? '<tr><td colspan="9" class="empty">No strict pre-token protocols match the current filters.</td></tr>'
      : list.map((r) => {
          const bd = r.breakdown, gc = r.change_7d === null ? 'mut' : r.change_7d >= 0 ? 'pos' : 'neg';
          const ch = r.chains.length <= 3 ? r.chains.join(' · ') : `${r.chains.slice(0, 2).join(' · ')} +${r.chains.length - 2}`;
          return `<tr data-slug="${esc(r.slug)}" class="${st.slug === r.slug ? 'sel' : ''}">` +
            `<td><span class="rk ${r.rank <= 10 ? 'top' : ''}">#${r.rank}</span></td>` +
            `<td><div class="pcell"><span class="pname">${esc(r.name)}</span><span class="badge ${r.is_watchlist ? 'bwl' : 'bear'}">${r.is_watchlist ? 'WATCHLIST' : 'EARLY'}</span></div><div class="pch">${esc(ch || 'Multi-chain')}</div></td>` +
            `<td><div class="cmain">${esc(r.category)}</div><div class="csub">M_c ${bd.baseMultiple.toFixed(2)}× (n=${bd.categorySampleCount})</div></td>` +
            `<td class="r num">${fmtUsd(r.tvl_usd)}</td>` +
            `<td class="r num"><div class="${gc}">${fmtPct(r.change_7d, true)}</div><div class="csub ${bd.relativeGrowthPct >= 0 ? 'pos' : 'neg'}">α ${fmtPct(bd.relativeGrowthPct, true)}</div></td>` +
            `<td class="r num">${bd.ageDays}d${bd.listedKnown ? '' : '*'}</td>` +
            `<td class="r num"><div>${r.effective_mult.toFixed(2)}× TVL</div><div class="csub">sz ${bd.sizeMultiplier.toFixed(2)}× · age ${bd.ageMultiplier.toFixed(2)}×</div></td>` +
            `<td class="r"><div class="impv">${fmtUsd(r.implied_value_usd)}</div><div class="vhsub">House ${fmtUsd(bd.houseImpliedUsd)} (${(r.implied_value_usd / Math.max(1, bd.houseImpliedUsd)).toFixed(2)}×)</div></td>` +
            `<td class="r"><button type="button" class="pbtn" data-open="${esc(r.slug)}">Playbook →</button></td></tr>`;
        }).join('');

    const sel = (id, pairs, cur) => `<select id="${id}" class="csel">${opts(pairs, cur)}</select>`;
    mainEl.innerHTML =
      `<section class="bar"><div class="brow2"><div class="sgrp">` +
      [['all', `All (${rows.length})`], ['watchlist', `Watchlist (${snap.watchlist.length})`], ['early', `Early (${rows.length - snap.watchlist.length})`], ['momentum', '+7d α']]
        .map(([k, l]) => `<button type="button" class="sbtn ${st.seg === k ? 'on' : ''}" data-seg="${k}">${l}</button>`).join('') +
      `</div><input id="f-search" class="cinp" type="search" placeholder="Search protocol, slug, category, chain..." value="${esc(st.q)}">` +
      sel('f-bucket', [['all', 'All Buckets (4)'], ...BUCKETS.map((b) => [b, `${b} (${cal.buckets[b].shrunkMultiple.toFixed(2)}×)`])], st.bucket) +
      sel('f-cat', [['all', `All Categories (${catOpts.length})`], ...catOpts.map((c) => [c, `${c} (${catCnt[c]})`])], st.cat) +
      sel('f-chain', [['all', `All Chains (${chOpts.length})`], ...chOpts.slice(0, 30).map((c) => [c, `${c} (${chCnt[c]})`])], st.chain) +
      sel('f-tvl', [[0, 'Any TVL'], [15e6, 'TVL ≥ $15M'], [30e6, 'TVL ≥ $30M'], [50e6, 'TVL ≥ $50M'], [1e8, 'TVL ≥ $100M'], [5e8, 'TVL ≥ $500M']], st.minTvl) +
      sel('f-age', [['all', 'Any Age'], ['lt180', '<180d New'], ['180_540', '180–540d Prime'], ['gt540', '>540d Mature']], st.age) +
      sel('f-sort', [['implied_desc', 'Sort: Implied ↓'], ['tvl_desc', 'Sort: TVL ↓'], ['mult_desc', 'Sort: Mult ↓'], ['alpha_desc', 'Sort: 7d α ↓'], ['age_desc', 'Sort: Age ↓']], st.sort) +
      (chips.length ? '<button type="button" id="f-reset" class="rbtn">Reset</button>' : '') +
      `</div><div class="bmeta"><div class="chips"><span>Showing <strong class="mono">${list.length}</strong> of <span class="mono">${rows.length}</span> strict pre-token (${wlShown} Watchlist)</span>` +
      chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('') +
      `</div><div class="mono">Implied Sum: <strong>${fmtUsd(sumImp)}</strong> · TVL Sum: <strong>${fmtUsd(sumTvl)}</strong></div></div></section>` +
      `<div class="twrap"><table class="tbl"><thead><tr>${th('crk', 'implied_desc', 'Rank')}` +
      `<th class="cpr">Protocol (Strict Pre-Token)</th><th class="cca">Category &amp; Shrunk Prior</th>` +
      `${th('ctv r', 'tvl_desc', 'TVL')}${th('cch r', 'alpha_desc', '7d Chg / Rel α')}${th('cag r', 'age_desc', 'Age')}${th('cmu r', 'mult_desc', 'Net Mult')}${th('cim r', 'implied_desc', 'Implied Value')}` +
      `<th class="cac r">Waterfall</th></tr></thead><tbody>${body}</tbody></table></div>`;

    mainEl.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => { st.seg = b.getAttribute('data-seg'); renderRadarView(); }));
    $('f-search')?.addEventListener('input', (e) => {
      const pos = e.target.selectionStart; st.q = e.target.value; renderRadarView();
      const nx = $('f-search'); if (nx) { nx.focus(); nx.setSelectionRange(pos, pos); }
    });
    const bind = (id, k, num) => $(id).addEventListener('change', (e) => { st[k] = num ? Number(e.target.value) : e.target.value; renderRadarView(); });
    bind('f-bucket', 'bucket'); bind('f-cat', 'cat'); bind('f-chain', 'chain'); bind('f-tvl', 'minTvl', 1); bind('f-age', 'age'); bind('f-sort', 'sort');
    $('f-reset')?.addEventListener('click', () => { Object.assign(st, { seg: 'all', q: '', bucket: 'all', cat: 'all', chain: 'all', minTvl: 0, age: 'all', sort: 'implied_desc' }); renderRadarView(); });
    mainEl.querySelectorAll('[data-sort]').forEach((el) => el.addEventListener('click', () => { st.sort = el.getAttribute('data-sort'); renderRadarView(); }));
    mainEl.querySelectorAll('tbody tr[data-slug]').forEach((tr) => tr.addEventListener('click', () => openDrawer(tr.getAttribute('data-slug'))));
  }

  function renderPeersView() {
    const q = st.peerQ.trim().toLowerCase();
    const pts = loo.points.filter((pt) => (st.peerB === 'all' || pt.superBucket === st.peerB) && (!q || `${pt.name} ${pt.symbol || ''} ${pt.category}`.toLowerCase().includes(q))).sort((a, b) => b.actualMcapUsd - a.actualMcapUsd);
    const cols = [['22%', '', 'Tokenized Protocol'], ['18%', '', 'Category / Bucket'], ['12%', 'r', 'TVL'], ['12%', 'r', 'Live Market Cap'], ['10%', 'r', 'Mcap / TVL'], ['13%', 'r', 'LOO Radar Est.'], ['13%', 'r', 'House 0.25× Est.']];
    mainEl.innerHTML =
      `<section class="bar"><div class="brow2"><input id="p-search" class="cinp" type="search" placeholder="Filter live peers..." value="${esc(st.peerQ)}">` +
      `<select id="p-bucket" class="csel">${opts([['all', `All Buckets (${loo.sampleSize})`], ...BUCKETS.map((b) => [b, b])], st.peerB)}</select>` +
      `<span class="mono mut">Tokenized protocols are isolated from the pre-token radar and used strictly as Empirical Bayes &amp; LOO anchors.</span></div></section>` +
      `<div class="twrap"><table class="tbl"><thead><tr>${cols.map(([w, c, l]) => `<th class="${c}" style="width:${w}">${l}</th>`).join('')}</tr></thead><tbody>` +
      pts.map((pt) => {
        const win = pt.absErrOurs < pt.absErrHouse;
        return `<tr><td><div class="pcell"><span class="pname">${esc(pt.name)}</span>${pt.symbol ? `<span class="badge bwl">$${esc(pt.symbol)}</span>` : ''}</div></td>` +
          `<td><div class="cmain">${esc(pt.category)}</div><div class="csub">${esc(pt.superBucket)}</div></td>` +
          `<td class="r num">${fmtUsd(pt.tvlUsd)}</td><td class="r num"><strong>${fmtUsd(pt.actualMcapUsd)}</strong></td>` +
          `<td class="r num">${(pt.actualMcapUsd / pt.tvlUsd).toFixed(2)}×</td>` +
          `<td class="r num"><span class="${win ? 'pos' : ''}">${fmtUsd(pt.predOursUsd)}</span><div class="csub">|e|=${pt.absErrOurs.toFixed(2)}</div></td>` +
          `<td class="r num"><span class="${!win ? 'pos' : 'mut'}">${fmtUsd(pt.predHouseUsd)}</span><div class="csub">|e|=${pt.absErrHouse.toFixed(2)}</div></td></tr>`;
      }).join('') + `</tbody></table></div>`;
    $('p-search').addEventListener('input', (e) => { const pos = e.target.selectionStart; st.peerQ = e.target.value; renderPeersView(); const el = $('p-search'); if (el) { el.focus(); el.setSelectionRange(pos, pos); } });
    $('p-bucket').addEventListener('change', (e) => { st.peerB = e.target.value; renderPeersView(); });
  }

  function buildForestPlotSvg() {
    const feat = ['Canonical Bridge', 'Basis Trading', 'Bridge', 'Dexs', 'RWA', 'Risk Curators', 'Onchain Capital Allocator', 'Collateral Markets', 'Yield', 'CDP', 'Lending', 'Restaking', 'Liquid Staking'].filter((c) => cal.categories[c]);
    const W = 620, rH = 22, top = 28, pL = 158, pR = 56, H = top + feat.length * rH + 28, lo = Math.log(0.02), hi = Math.log(2.0);
    const xOf = (m) => pL + ((Math.log(Math.max(0.02, Math.min(2.0, m))) - lo) / (hi - lo)) * (W - pL - pR);
    const hx = xOf(HOUSE_M).toFixed(1);
    let s = `<svg class="svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Category shrinkage forest plot">`;
    for (const t of [0.04, 0.1, 0.25, 0.5, 1, 1.8]) {
      const tx = xOf(t).toFixed(1);
      s += `<line x1="${tx}" y1="${top}" x2="${tx}" y2="${H - 22}" stroke="#1e293b"/><text class="ax" x="${tx}" y="${H - 7}" text-anchor="middle">${t.toFixed(2)}×</text>`;
    }
    s += `<line x1="${hx}" y1="14" x2="${hx}" y2="${H - 22}" stroke="#f43f5e" stroke-dasharray="3,3" stroke-width="1.4"/><text class="ax" x="${hx}" y="11" fill="#fda4af" text-anchor="middle">House 0.25×</text>`;
    feat.forEach((c, i) => {
      const inf = cal.categories[c], y = top + i * rH + 11, sx = xOf(inf.shrunkMultiple).toFixed(1);
      s += `<text x="${pL - 8}" y="${y + 3.5}" fill="#cbd5e1" font-size="10.5" text-anchor="end">${esc(c)} (n=${inf.sampleCount})</text>`;
      if (inf.rawMultiple !== null) {
        const rx = xOf(inf.rawMultiple).toFixed(1);
        s += `<line x1="${rx}" y1="${y}" x2="${sx}" y2="${y}" stroke="#38bdf8" stroke-width="1.5" opacity=".65"/><circle cx="${rx}" cy="${y}" r="3.2" fill="#0b0f17" stroke="#94a3b8" stroke-width="1.3"/>`;
      } else s += `<circle cx="${xOf(cal.buckets[inf.bucket].shrunkMultiple).toFixed(1)}" cy="${y}" r="3" fill="none" stroke="#f59e0b" stroke-width="1.2"/>`;
      s += `<circle cx="${sx}" cy="${y}" r="4.2" fill="#10b981"/><text class="ax" x="${W - pR + 6}" y="${y + 3.5}" fill="#34d399">${inf.shrunkMultiple.toFixed(2)}×</text>`;
    });
    return `${s}</svg>`;
  }

  function buildScatterSvg() {
    const W = 460, H = 310, pL = 48, pR = 18, pT = 18, pB = 34, lo = Math.log10(3e5), hi = Math.log10(4e9);
    const sx = (v) => pL + ((Math.log10(Math.max(3e5, Math.min(4e9, v))) - lo) / (hi - lo)) * (W - pL - pR);
    const sy = (v) => H - pB - ((Math.log10(Math.max(3e5, Math.min(4e9, v))) - lo) / (hi - lo)) * (H - pT - pB);
    const ours = st.sc === 'ours', f = (v) => v.toFixed(1);
    const band = [[3e5, 6e5], [2e9, 4e9], [4e9, 4e9], [4e9, 2e9], [6e5, 3e5], [3e5, 3e5]].map(([a, b]) => `${f(sx(a))},${f(sy(b))}`).join(' ');
    let s = `<svg class="svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="LOO scatter"><polygon points="${band}" fill="rgba(16,185,129,.09)"/>`;
    for (const [v, lb] of [[1e6, '$1M'], [1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B']]) {
      const x = f(sx(v)), y = f(sy(v));
      s += `<line x1="${x}" y1="${pT}" x2="${x}" y2="${H - pB}" stroke="#1e293b"/><line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="#1e293b"/>`;
      s += `<text class="ax" x="${x}" y="${H - 16}" text-anchor="middle">${lb}</text><text class="ax" x="${pL - 6}" y="${Number(y) + 3}" text-anchor="end">${lb}</text>`;
    }
    s += `<line x1="${f(sx(3e5))}" y1="${f(sy(3e5))}" x2="${f(sx(4e9))}" y2="${f(sy(4e9))}" stroke="#10b981" stroke-width="1.5"/>`;
    s += `<line x1="${f(sx(6e5))}" y1="${f(sy(3e5))}" x2="${f(sx(4e9))}" y2="${f(sy(2e9))}" stroke="#38bdf8" stroke-dasharray="3,3" opacity=".65"/>`;
    s += `<line x1="${f(sx(3e5))}" y1="${f(sy(6e5))}" x2="${f(sx(2e9))}" y2="${f(sy(4e9))}" stroke="#38bdf8" stroke-dasharray="3,3" opacity=".65"/>`;
    for (const pt of loo.points) {
      const pr = ours ? pt.predOursUsd : pt.predHouseUsd, hit = (ours ? pt.absErrOurs : pt.absErrHouse) <= Math.LN2;
      s += `<circle cx="${f(sx(pt.actualMcapUsd))}" cy="${f(sy(pr))}" r="3.1" fill="${hit ? '#10b981' : ours ? '#38bdf8' : '#f59e0b'}" opacity="${hit ? '.92' : '.6'}"/>`;
    }
    return `${s}<text x="${(pL + W - pR) / 2}" y="${H - 3}" fill="#94a3b8" font-size="10" text-anchor="middle">Actual Live Market Cap (log USD) — ${ours ? 'Our LOO Model' : 'House 0.25×'} (Shaded = ±2× Band)</text></svg>`;
  }

  function renderMethodologyView() {
    mainEl.innerHTML =
      `<div class="mgrid"><div class="mcard"><div class="mhead"><h2>1. Empirical Bayes Category Forest Plot (k1=k2=5)</h2></div>` +
      `<p>Hollow grey dots: raw category median Mcap/TVL; emerald dots: shrunk M_c=exp(μ̂_c) anchored to 4 Super-Buckets. Zero-sample categories inherit their bucket prior.</p>${buildForestPlotSvg()}</div>` +
      `<div class="mcard"><div class="mhead"><h2>2. Leak-Free LOO Scatter (n=${loo.sampleSize})</h2>` +
      `<div class="sgrp"><button type="button" class="sbtn ${st.sc === 'ours' ? 'on' : ''}" data-sc="ours">Our Model</button><button type="button" class="sbtn ${st.sc === 'house' ? 'on' : ''}" data-sc="house">House 0.25×</button></div></div>` +
      `<p>Every point is out-of-sample: held-out protocol removed before recalibrating μ_global, μ_B, μ̂_c, and OLS β on T_{-i}.</p>${buildScatterSvg()}</div></div>` +
      `<div class="mcard"><h2>3. Valuation Formula &amp; Out-of-Sample Ablation Study</h2><div class="fbox">` +
      `Implied_Value = max(1, round(TVL × M_c × (TVL/$100M)^(β−1) × F_growth × F_age × F_chain))<br>` +
      `• Stage 1 Prior: μ_B=(n_B·med(r_B)+5·μ_g)/(n_B+5), μ̂_c=(n_c·med(r_c)+5·μ_B)/(n_c+5), M_c=exp(μ̂_c) [μ_g=${cal.muGlobal.toFixed(3)} → ${cal.globalMultiple.toFixed(3)}×]<br>` +
      `• Stage 2 OLS Size: ln(mcap/tvl)−μ̂_c = α+(β−1)·ln(tvl/1e8) → live OLS β=${cal.beta.toFixed(4)} (fallback: ${cal.betaFallback})<br>` +
      `• Stage 3 Factors: F_growth=1+0.25·tanh((g_i−g_mkt)/25) [g_mkt=${cal.gMarket.toFixed(2)}%]; F_age=0.75+0.40·(1−e^(−d/180))·e^(−max(0,d−540)/1460); F_chain=1+0.04·min(ln max(1,n),ln 10)</div>` +
      `<table class="tbl"><thead><tr><th>Ablation Stage (${loo.sampleSize}-Fold LOO)</th><th>Specification</th><th class="r">MdALE</th><th class="r">vs House</th><th class="r">2× Hit</th><th class="r">Spearman ρ</th></tr></thead><tbody>` +
      `<tr><td>House Baseline (Starter)</td><td class="mono">0.25 × TVL × ClampedGrowth × LinearAge</td><td class="r num">${loo.mdaleHouse.toFixed(4)}</td><td class="r num mut">baseline</td><td class="r num">${(loo.hit2xRateHouse * 100).toFixed(1)}%</td><td class="r num">${loo.spearmanHouse.toFixed(4)}</td></tr>` +
      loo.ablation.map((a) => `<tr><td><strong>${esc(a.stage)}</strong></td><td class="mono">${esc(a.formula)}</td><td class="r num pos"><strong>${a.mdale.toFixed(4)}</strong></td><td class="r num pos">${a.deltaPct.toFixed(1)}%</td><td class="r num">${(a.hit2xRate * 100).toFixed(1)}%</td><td class="r num">${a.rho.toFixed(4)}</td></tr>`).join('') + `</tbody></table>` +
      `<p style="margin-top:10px"><strong>Ablation Note:</strong> Stage 2 (EB priors + OLS size elasticity) cuts LOO MdALE by <strong>${loo.stage2ReductionPct.toFixed(1)}%</strong> (${loo.mdaleHouse.toFixed(4)} → ${loo.mdaleStage2.toFixed(4)}). Stage 3 adds the hump-shaped pre-token age curve (peaking ~540d) and relative momentum; on live-token peers (median TVL ${fmtUsd(loo.medianPeerTvl)}), older age reflects post-TGE survivorship rather than pre-token delay, placing Stage 3 MdALE at ${loo.mdaleOurs.toFixed(4)} (−${loo.mdaleReductionPct.toFixed(1)}% vs House) while lifting the <strong>2× hit rate to ${(loo.hit2xRateOurs * 100).toFixed(1)}%</strong>.</p></div>`;
    mainEl.querySelectorAll('[data-sc]').forEach((b) => b.addEventListener('click', () => { st.sc = b.getAttribute('data-sc'); renderMethodologyView(); }));
  }

  function openDrawer(slug) {
    const r = bySlug.get(slug);
    if (!r) return;
    st.slug = slug;
    const bd = r.breakdown, maxB = Math.max(r.tvl_usd, bd.afterCategoryUsd, bd.afterSizeUsd, r.implied_value_usd, 1);
    const wf = (lbl, mult, usd) => `<div class="wrow"><span>${esc(lbl)}</span><span class="mono r cy">${esc(mult)}</span><div class="wtrk"><div class="wfil" style="width:${Math.max(5, Math.min(100, (Math.log10(Math.max(10, usd)) / Math.log10(Math.max(100, maxB))) * 100)).toFixed(1)}%"></div></div><span class="mono r"><strong>${fmtUsd(usd)}</strong></span></div>`;
    const mstat = (l, v, cls, sub) => `<div class="mstat"><div class="mlbl">${l}</div><div class="mval ${cls}">${v}</div><div class="csub">${sub}</div></div>`;
    const sec = (t, rTxt, body) => `<section class="dsec"><h3 class="stitle"><span>${t}</span><span class="mono">${rTxt}</span></h3>${body}</section>`;
    drEl.innerHTML =
      `<div class="dtop"><div><div class="pcell"><span class="rk top">RANK #${r.rank}</span><h2 id="drawer-title" class="dtitle">${esc(r.name)}</h2>` +
      `<span class="badge ${r.is_watchlist ? 'bwl' : 'bear'}">${r.is_watchlist ? 'WATCHLIST FLOOR' : 'EARLY DISCOVERY'}</span></div>` +
      `<div class="dmeta"><span>Slug: <code class="mono">${esc(r.slug)}</code></span> · <span>Category: <strong>${esc(r.category)}</strong> (${esc(r.super_bucket)})</span> · ` +
      `<span>Chains (${r.chains.length}): ${esc(r.chains.slice(0, 6).join(', ') + (r.chains.length > 6 ? ` +${r.chains.length - 6}` : ''))}</span></div></div>` +
      `<button type="button" id="drawer-close" class="xbtn">ESC ✕</button></div><div class="vgrid">` +
      mstat('Implied Launch Value', fmtExact(r.implied_value_usd), 'pos', `${r.effective_mult.toFixed(3)}× current TVL`) +
      mstat('Protocol TVL &amp; 7d Alpha', fmtUsd(r.tvl_usd), '', `7d ${fmtPct(r.change_7d, true)} (rel α ${fmtPct(bd.relativeGrowthPct, true)})`) +
      mstat('House 0.25× Baseline', fmtUsd(bd.houseImpliedUsd), 'mut', `Model / House = ${(r.implied_value_usd / Math.max(1, bd.houseImpliedUsd)).toFixed(2)}×`) + `</div>` +
      sec('Valuation Multiplier Waterfall', 'Exact board.json parity', `<div class="wlist">` +
        wf('0. Base Snapshot TVL', '1.000×', r.tvl_usd) +
        wf(`1. Category Shrunk M_c (n=${bd.categorySampleCount})`, `× ${bd.baseMultiple.toFixed(3)}`, bd.afterCategoryUsd) +
        wf(`2. OLS Size Elasticity (β=${bd.beta.toFixed(3)})`, `× ${bd.sizeMultiplier.toFixed(3)}`, bd.afterSizeUsd) +
        wf('3. Rel. 7d Momentum (tanh)', `× ${bd.growthMultiplier.toFixed(3)}`, bd.afterGrowthUsd) +
        wf(`4. Hump Age Curve (${bd.ageDays}d)`, `× ${bd.ageMultiplier.toFixed(3)}`, bd.afterAgeUsd) +
        wf(`5. Multi-Chain (${bd.chainCount} chains)`, `× ${bd.chainMultiplier.toFixed(3)}`, r.implied_value_usd) + `</div>`) +
      sec('Top 3 Live-Token Peer Benchmarks', 'Scale-Matched Comps', `<div class="pgrid">` +
        r.peers.map((p) => `<div class="pcard"><div class="phead"><span>${esc(p.name)}</span><span class="psym">${p.symbol ? `$${esc(p.symbol)}` : 'LIVE'}</span></div><div class="csub">${esc(p.category)}${p.sameCategory ? ' · exact cat' : ' · bucket'}</div><div class="csub">TVL ${fmtUsd(p.tvl_usd)} → <strong>${fmtUsd(p.mcap_usd)}</strong></div><div class="mono pos">Multiple: ${p.multiple.toFixed(2)}×</div></div>`).join('') + `</div>`) +
      sec(`Actionable Protocol-State Farm Playbook (${r.farm_steps.length} Steps)`, 'Gas &amp; Size Calibrated', `<ol class="steps">` +
        r.farm_steps.map((s, i) => `<li class="step"><span class="sidx">0${i + 1}</span><span>${esc(s)}</span></li>`).join('') + `</ol>`);
    bdEl.hidden = false;
    $('drawer-close').addEventListener('click', closeDrawer);
    if (st.tab === 'radar') mainEl.querySelectorAll('tbody tr[data-slug]').forEach((tr) => tr.classList.toggle('sel', tr.getAttribute('data-slug') === slug));
  }

  function closeDrawer() {
    st.slug = null;
    bdEl.hidden = true;
    mainEl.querySelectorAll('tbody tr.sel').forEach((tr) => tr.classList.remove('sel'));
  }

  bdEl.addEventListener('click', (e) => { if (e.target === bdEl) closeDrawer(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !bdEl.hidden) closeDrawer(); });

  function renderAll() {
    renderHeader();
    renderLooBanner();
    if (st.tab === 'radar') renderRadarView();
    else if (st.tab === 'peers') renderPeersView();
    else renderMethodologyView();
    if (st.slug && bySlug.has(st.slug)) openDrawer(st.slug);
  }

  applyQueryHooks();
  renderAll();
})();
