import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  boardIssue,
  buildBoard,
  calibrateModel,
  isStrictPreToken,
  parseSnapshot,
  runLOOValidation,
} from '../lib/model.ts';

const SNAPSHOT_PATH = '/home/hatch/workspace/makefun/token-radar-01-kit/input/snapshot.json';
const snapshot = parseSnapshot(readFileSync(SNAPSHOT_PATH, 'utf8'));

test('calibrateModel derives category multiples and OLS beta from snapshot with zero hardcoding', () => {
  const cal = calibrateModel(snapshot.protocols);
  assert.equal(cal.sampleSize, 119);
  assert.equal(cal.priorStrengthK1, 5);
  assert.equal(cal.priorStrengthK2, 5);
  assert.ok(cal.beta > 0.5 && cal.beta < 1.0, `Expected OLS beta in (0.5, 1.0), got ${cal.beta}`);
  assert.equal(cal.betaFallback, false);

  // Zero-sample categories must smoothly inherit their super-bucket shrunk multiple
  for (const zeroSampleCat of ['CeDeFi', 'Collateral Markets', 'Insurance', 'Stablecoin Wrapper']) {
    const catInfo = cal.categories[zeroSampleCat];
    assert.ok(catInfo, `Missing category calibration for ${zeroSampleCat}`);
    assert.equal(catInfo.sampleCount, 0);
    assert.equal(catInfo.shrunkMultiple, cal.buckets[catInfo.bucket].shrunkMultiple);
  }
});

test('buildBoard produces 150 strict pre-token rows covering 100% of watchlist and passes boardIssue', () => {
  const { board, enriched } = buildBoard(snapshot);
  assert.equal(board.length, 150);
  assert.equal(boardIssue(board, snapshot), null);

  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    assert.equal(row.rank, i + 1);
    const proto = bySlug.get(row.slug)!;
    assert.ok(isStrictPreToken(proto), `${row.slug} is not strict pre-token`);
    assert.notEqual(proto.category, 'CEX');
    assert.ok(!/\b(wrapped|staked|staking)\b/i.test(proto.name), `Unexpected wrapper ${proto.name}`);
    assert.equal(row.farm_steps.length, 5);
    for (const step of row.farm_steps) {
      assert.ok(step.length >= 20 && step.length <= 600);
      assert.ok(step.includes('Cost:') && step.includes('Time:'));
    }
  }

  // Deterministic across two invocations
  const second = buildBoard(snapshot);
  assert.deepEqual(board, second.board);
  assert.equal(enriched[0]!.peers.length, 3);
});

test('runLOOValidation executes leak-free LOO across all live-token peers and beats House MdALE', () => {
  const loo = runLOOValidation(snapshot);
  assert.equal(loo.sampleSize, 119);
  assert.ok(loo.mdaleOurs < loo.mdaleHouse, `Expected Ours MdALE (${loo.mdaleOurs}) < House (${loo.mdaleHouse})`);
  assert.ok(loo.hit2xRateOurs > loo.hit2xRateHouse);
  assert.equal(loo.ablation.length, 3);
  assert.equal(loo.points.length, 119);

  console.log('--- LOO SUMMARY ---');
  console.log(JSON.stringify({
    sampleSize: loo.sampleSize,
    mdaleOurs: Number(loo.mdaleOurs.toFixed(4)),
    mdaleHouse: Number(loo.mdaleHouse.toFixed(4)),
    mdaleReductionPct: Number(loo.mdaleReductionPct.toFixed(2)),
    typicalErrorOursPct: Number((loo.typicalErrorOurs * 100).toFixed(1)),
    typicalErrorHousePct: Number((loo.typicalErrorHouse * 100).toFixed(1)),
    hit2xOurs: `${loo.hit2xCountOurs}/${loo.sampleSize} (${(loo.hit2xRateOurs * 100).toFixed(1)}%)`,
    hit2xHouse: `${loo.hit2xCountHouse}/${loo.sampleSize} (${(loo.hit2xRateHouse * 100).toFixed(1)}%)`,
    winRateVsHouse: `${loo.winCount}/${loo.sampleSize} (${(loo.winRateVsHouse * 100).toFixed(1)}%)`,
    signTestPValue: Number(loo.signTestPValue.toFixed(4)),
    spearmanOurs: Number(loo.spearmanOurs.toFixed(4)),
    spearmanHouse: Number(loo.spearmanHouse.toFixed(4)),
    ablation: loo.ablation.map((a) => ({
      stage: a.stage,
      mdale: Number(a.mdale.toFixed(4)),
      deltaVsHousePct: Number(a.deltaVsHousePct.toFixed(1)),
      hit2xPct: Number((a.hit2xRate * 100).toFixed(1)),
      spearman: Number(a.spearmanRho.toFixed(4)),
    })),
  }, null, 2));
});
