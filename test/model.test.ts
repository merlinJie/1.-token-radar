import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {
  boardIssue,
  buildBoard,
  calibrateModel,
  isStrictPreToken,
  parseSnapshot,
  runLOOValidation,
} from '../lib/model.ts';

const SNAPSHOT_PATH = fileURLToPath(new URL('../../token-radar-01-kit/input/snapshot.json', import.meta.url));
const rawSnapshotText = readFileSync(SNAPSHOT_PATH, 'utf8');
const snapshot = parseSnapshot(rawSnapshotText);

test('calibrateModel derives category multiples and OLS beta from snapshot with zero hardcoding', () => {
  const cal = calibrateModel(snapshot.protocols);
  assert.equal(cal.sampleSize, 119);
  assert.equal(cal.priorStrengthK1, 5);
  assert.equal(cal.priorStrengthK2, 5);
  assert.ok(cal.beta > 0.5 && cal.beta < 1.0, `Expected OLS beta in (0.5, 1.0), got ${cal.beta}`);
  assert.equal(cal.betaFallback, false);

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

  const second = buildBoard(snapshot);
  assert.deepEqual(board, second.board);
  assert.equal(enriched[0]!.peers.length, 3);
});

test('runLOOValidation executes leak-free LOO across all live-token peers and beats House MdALE', () => {
  const loo = runLOOValidation(snapshot);
  assert.equal(loo.sampleSize, 119);
  assert.ok(loo.mdaleOurs < loo.mdaleHouse);
  assert.ok(loo.hit2xRateOurs > loo.hit2xRateHouse);
  assert.equal(loo.ablation.length, 3);
  assert.equal(loo.points.length, 119);
});

test('dashboard source stays well under 64KB and computes identical board and LOO metrics in browser runtime', () => {
  const htmlBytes = statSync('dashboard/index.html').size;
  const cssBytes = statSync('dashboard/app.css').size;
  const jsBytes = statSync('dashboard/app.js').size;
  const totalBytes = htmlBytes + cssBytes + jsBytes;
  console.log(`Dashboard bytes: index.html=${htmlBytes}, app.css=${cssBytes}, app.js=${jsBytes}, total=${totalBytes}`);
  assert.ok(totalBytes <= 60_000, `Dashboard source ${totalBytes} bytes exceeds 60KB target`);

  const makeFakeEl = () => ({
    innerHTML: '',
    hidden: true,
    value: '',
    selectionStart: 0,
    classList: { toggle() {}, remove() {} },
    addEventListener() {},
    querySelectorAll() { return []; },
    getAttribute() { return ''; },
    focus() {},
    setSelectionRange() {},
  });

  const elements = new Map<string, ReturnType<typeof makeFakeEl>>();
  const getEl = (id: string) => {
    if (!elements.has(id)) elements.set(id, makeFakeEl());
    return elements.get(id)!;
  };

  const windowObj: any = {
    SNAPSHOT: JSON.parse(rawSnapshotText),
    location: { search: '' },
    addEventListener() {},
  };

  runInNewContext(readFileSync('dashboard/app.js', 'utf8'), {
    window: windowObj,
    document: { getElementById: getEl },
    URLSearchParams,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
  });

  const rt = windowObj.TOKEN_RADAR_RUNTIME;
  assert.ok(rt, 'window.TOKEN_RADAR_RUNTIME was not populated');

  const { board } = buildBoard(snapshot);
  const loo = runLOOValidation(snapshot);

  assert.equal(rt.board.length, board.length);
  for (let i = 0; i < board.length; i++) {
    assert.equal(rt.board[i].slug, board[i]!.slug);
    assert.equal(rt.board[i].rank, board[i]!.rank);
    assert.equal(rt.board[i].implied_value_usd, board[i]!.implied_value_usd);
    assert.deepEqual(Array.from(rt.board[i].farm_steps), board[i]!.farm_steps);
  }
  assert.ok(Math.abs(rt.loo.mdaleOurs - loo.mdaleOurs) < 1e-12);
  assert.ok(Math.abs(rt.loo.mdaleHouse - loo.mdaleHouse) < 1e-12);
  assert.equal(rt.loo.hit2xCountOurs, loo.hit2xCountOurs);
  assert.equal(rt.loo.winCount, loo.winCount);
});
