# Token Radar — Empirical Bayes Pre-Token Launch Valuation Terminal

[![make.fun token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/merlinJie/1.-token-radar/rank.svg)](https://make.fun/c/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/merlinJie/1.-token-radar/reward.svg)](https://make.fun/c/token-radar-01)

Entry for the [make.fun Token Launch Radar (`token-radar-01`)](https://make.fun/c/token-radar-01) competition.

## Overview

Token Radar reads the sealed DefiLlama snapshot (`/input/snapshot.json`), isolates **strict pre-token protocols** (`mcap_usd`, `symbol`, and `gecko_id` all `null`, excluding CEXs, versioned token-bearing pools, and wrapped/staked token derivatives), and ranks **150 protocols** (100% of the 40-protocol watchlist + top 110 early-discovery candidates) by implied launch value. Every parameter—category multiples, Super-Bucket shrinkage anchors, OLS size elasticity $\beta$, market median 7-day growth, and 119-fold Leave-One-Out cross-validation metrics—is computed dynamically from the snapshot at runtime with **zero hardcoded multiples**.

## Valuation Model

All calibration is derived live from the non-CEX tokenized sample $T$ ($n = 119$ protocols with `mcap_usd > 0` and `tvl_usd > 0`):

1. **Two-Stage Empirical Bayes Category Shrinkage ($k_1 = k_2 = 5$)** in log-ratio space $r = \ln(\text{mcap}/\text{tvl})$ across 4 business-model Super-Buckets (*Trading & Settlement*, *Credit & Yield*, *Staking & Custody*, *Other DeFi*):
   - Global prior: $\mu_{\text{global}} = \text{median}(r)$
   - Super-Bucket anchor: $\mu_B = \frac{n_B \cdot \text{median}(r_B) + 5\mu_{\text{global}}}{n_B + 5}$
   - Category shrunk prior: $\hat{\mu}_c = \frac{n_c \cdot \text{median}(r_c) + 5\mu_{B(c)}}{n_c + 5}$, $M_c = \exp(\hat{\mu}_c)$
   - Zero-sample categories (e.g., *CeDeFi*, *Collateral Markets*, *Insurance*, *Stablecoin Wrapper*) smoothly inherit their Super-Bucket multiple.
2. **OLS Size Elasticity ($\beta$)** centered at \$100M TVL:
   - $\ln(\text{mcap}/\text{tvl}) - \hat{\mu}_c = \alpha + (\beta - 1)\ln(\text{tvl}/10^8)$ (estimated live $\beta = 0.6428$; fallback $0.85$ if outside $(0.5, 1.0)$).
3. **Relative-Momentum Growth Factor (Market-Beta Neutral)**:
   - $F_{\text{growth}} = 1 + 0.25\tanh\!\big((g_i - g_{\text{mkt}})/25\big)$, where $g_{\text{mkt}}$ is the snapshot-wide median 7-day TVL change (`-8.23%`).
4. **Hump-Shaped Non-Tokenization Age Factor**:
   - $F_{\text{age}}(d) = 0.75 + 0.40(1 - e^{-d/180})e^{-\max(0, d-540)/1460}$ (peaking near ~540 days; missing `listed_at` defaults to 365 days).
5. **Multi-Chain Distribution Factor**:
   - $F_{\text{chain}} = 1 + 0.04\min(\ln\max(1, n_{\text{chains}}), \ln 10)$ (capped at `1.092x` at 10+ chains).

$$\text{Implied\_Value} = \max\!\Big(1,\;\text{round}\big(\text{TVL} \times M_c \times (\text{TVL}/10^8)^{\beta-1} \times F_{\text{growth}} \times F_{\text{age}} \times F_{\text{chain}}\big)\Big)$$

## Leak-Free Leave-One-Out Validation ($n = 119$)

For every live-token protocol $i \in T$, all parameters ($\mu_{\text{global}}, \mu_B, \hat{\mu}_c, \beta$) are re-estimated strictly on $T_{-i}$:

| Model Stage | LOO MdALE | vs House MdALE | 2x Band Hit Rate | Win Rate vs House | Spearman $\rho$ |
| --- | ---: | ---: | ---: | ---: | ---: |
| House Baseline (`0.25x` fixed multiple) | `1.6561` | baseline | `30.3%` (36/119) | — | `0.4068` |
| 1. Empirical Bayes Category Prior (`TVL * M_c`) | `1.4554` | `-12.1%` | `23.5%` (28/119) | `52.9%` | `0.4441` |
| 2. + OLS Size Elasticity (`* (TVL/$100M)^(beta-1)`) | `1.2218` | `-26.2%` | `30.3%` (36/119) | `52.9%` | `0.4075` |
| **3. Full Pre-Token Radar Formula** | **`1.2907`** | **`-22.1%`** | **`33.6%` (40/119)** | **`52.1%` (62/119, p=0.714)** | **`0.4077`** |

## Dashboard & Farm Playbooks

- **Dark Financial Terminal UI** (`dashboard/`, ~59.8KB total source — zero dossier truncation, zero network calls):
  - Live-computed 4-card LOO audit KPI strip, single-row multi-dimensional filter bar (Segment, Search, Super-Bucket, Category, Chain, Min TVL, Age Range, Sort), and isolated *Peer Benchmarks (Tokenized)* tab.
  - Per-protocol **Detail Drawer** with 6-step multiplier waterfall (exact `board.json` parity), Top 3 scale-matched live-token peer benchmarks, and a 5-step deterministic **Farm Playbook** (`generateFarmPlan`) calibrated strictly from `(category, chains, tvl_usd, age_days)` with explicit gas, principal, and hold-time estimates.
  - **Methodology & LOO Audit** tab featuring an SVG Empirical Bayes Category Shrinkage Forest Plot and an interactive log-log LOO scatter plot with shaded $\pm 2\times$ band and *Our Model / House 0.25x* toggle.

## Running Locally

Requires Node.js 22.18+ (standard library only, deterministic, zero network):

```bash
# Run unit tests (calibration, board validation, LOO-CV, browser-runtime parity)
node --test test/model.test.ts

# Generate /output artifacts (board.json, data.js, dashboard/, screenshots/, dossier.json)
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

## License

MIT — see [LICENSE](LICENSE).
