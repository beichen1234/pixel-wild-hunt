/**
 * v3.2 战绩榜单元测试
 * 运行：node --import ./tests/cc-loader.mjs --test tests/rank.test.ts tests/revive.test.ts
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { sys } from 'cc';
import { loadRank, recordRun } from '../assets/scripts/game/Rank.ts';

const KEY = 'dogcat_rank_v1';

beforeEach(() => {
  sys.localStorage.clear();
});

test('loadRank：空存档返回零值', () => {
  const save = loadRank();
  assert.equal(save.bestWave, 0);
  assert.equal(save.bestKills, 0);
  assert.deepEqual(save.runs, []);
});

test('recordRun：写入战绩并更新最高纪录', () => {
  const save = loadRank();
  const isNewBest = recordRun(save, 7, 123, '2026-11-30');

  assert.equal(isNewBest, true);
  assert.equal(save.bestWave, 7);
  assert.equal(save.bestKills, 123);
  assert.equal(save.runs.length, 1);
  assert.deepEqual(save.runs[0], { wave: 7, kills: 123, date: '2026-11-30' });
});

test('recordRun：未超过最高波数时返回 false', () => {
  const save = loadRank();
  recordRun(save, 10, 50, '2026-11-30');

  assert.equal(recordRun(save, 8, 999, '2026-11-30'), false);
  assert.equal(save.bestWave, 10);
  assert.equal(save.bestKills, 999, '击杀纪录应独立更新');
});

test('recordRun：最高击杀与最高波数互不影响', () => {
  const save = loadRank();
  recordRun(save, 5, 300, '2026-11-29');
  recordRun(save, 12, 40, '2026-11-30');

  assert.equal(save.bestWave, 12);
  assert.equal(save.bestKills, 300);
});

test('recordRun：战绩按波数降序、同波数按击杀降序排列', () => {
  const save = loadRank();
  recordRun(save, 3, 10, '2026-11-28');
  recordRun(save, 9, 20, '2026-11-29');
  recordRun(save, 9, 80, '2026-11-30');

  assert.deepEqual(save.runs.map((r) => [r.wave, r.kills]), [[9, 80], [9, 20], [3, 10]]);
});

test('recordRun：历史战绩最多保留 10 条', () => {
  const save = loadRank();
  for (let i = 1; i <= 15; i++) recordRun(save, i, i * 10, '2026-11-30');

  assert.equal(save.runs.length, 10);
  assert.equal(save.runs[0].wave, 15);
  assert.equal(save.runs[9].wave, 6);
});

test('recordRun：数据写入 localStorage，可被 loadRank 读回', () => {
  const save = loadRank();
  recordRun(save, 11, 66, '2026-11-30');

  const reloaded = loadRank();
  assert.equal(reloaded.bestWave, 11);
  assert.equal(reloaded.bestKills, 66);
  assert.deepEqual(reloaded.runs, [{ wave: 11, kills: 66, date: '2026-11-30' }]);
});

test('loadRank：过滤非法记录并截断到 10 条', () => {
  const runs: Array<Record<string, unknown>> = [];
  for (let i = 1; i <= 12; i++) runs.push({ wave: i, kills: i, date: '2026-11-30' });
  runs.push({ wave: 'abc', kills: 1, date: '2026-11-30' });
  runs.push({ wave: 1, kills: null, date: '2026-11-30' });
  sys.localStorage.setItem(KEY, JSON.stringify({ bestWave: 12, bestKills: 12, runs }));

  const save = loadRank();
  assert.equal(save.runs.length, 10, '只保留前 10 条');
  assert.equal(save.runs[0].wave, 1, 'loadRank 不负责排序，保持存储顺序');
});

test('loadRank：损坏存档不抛错并回落到零值', () => {
  sys.localStorage.setItem(KEY, '{not json');
  const save = loadRank();
  assert.equal(save.bestWave, 0);
  assert.equal(save.bestKills, 0);
  assert.deepEqual(save.runs, []);
});

test('loadRank：负数纪录被归零', () => {
  sys.localStorage.setItem(KEY, JSON.stringify({ bestWave: -5, bestKills: -3, runs: [] }));
  const save = loadRank();
  assert.equal(save.bestWave, 0);
  assert.equal(save.bestKills, 0);
});
