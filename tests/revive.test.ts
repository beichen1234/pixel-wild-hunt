/**
 * v3.2 复活币单元测试
 * 运行：node --import ./tests/cc-loader.mjs --test tests/rank.test.ts tests/revive.test.ts
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { sys } from 'cc';
import {
  SHARE_REVIVE_DAILY_MAX, grantShareRevive, loadRevive, saveRevive, useReviveCoin,
} from '../assets/scripts/game/Revive.ts';

const KEY = 'dogcat_revive_v1';

function today(): string {
  const d = new Date();
  const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

beforeEach(() => {
  sys.localStorage.clear();
});

test('loadRevive：空存档初始化为 0', () => {
  const save = loadRevive();
  assert.equal(save.coins, 0);
  assert.equal(save.gained, 0);
  assert.equal(save.day, today());
});

test('grantShareRevive：每次分享 +1，每日上限 3 枚', () => {
  const save = loadRevive();

  assert.equal(grantShareRevive(save), 1);
  assert.equal(grantShareRevive(save), 1);
  assert.equal(grantShareRevive(save), 1);
  assert.equal(grantShareRevive(save), 0, '第 4 次应被每日上限拦截');

  assert.equal(save.coins, 3);
  assert.equal(save.gained, SHARE_REVIVE_DAILY_MAX);
});

test('grantShareRevive：跨日后分享额度重置', () => {
  const save = { coins: 5, day: '2000-01-01', gained: SHARE_REVIVE_DAILY_MAX };
  saveRevive(save);

  assert.equal(grantShareRevive(save), 1);
  assert.equal(save.coins, 6);
  assert.equal(save.gained, 1);
  assert.equal(save.day, today());
});

test('grantShareRevive：结果持久化到 localStorage', () => {
  const save = loadRevive();
  grantShareRevive(save);

  const raw = sys.localStorage.getItem(KEY);
  assert.ok(raw, '应写入存档');
  const parsed = JSON.parse(raw as string);
  assert.equal(parsed.coins, 1);
  assert.equal(parsed.gained, 1);
});

test('useReviveCoin：有币时扣减并返回 true', () => {
  const save = { coins: 2, day: today(), gained: 0 };
  assert.equal(useReviveCoin(save), true);
  assert.equal(save.coins, 1);
});

test('useReviveCoin：没有复活币时返回 false 且不出现负数', () => {
  const save = { coins: 0, day: today(), gained: 0 };
  assert.equal(useReviveCoin(save), false);
  assert.equal(save.coins, 0);
});

test('loadRevive：旧日期存档会把当日分享次数归零，但保留复活币', () => {
  sys.localStorage.setItem(KEY, JSON.stringify({ coins: 4, day: '2000-01-01', gained: 2 }));

  const save = loadRevive();
  assert.equal(save.coins, 4, '复活币余额保留');
  assert.equal(save.gained, 0, '当日分享次数重置');
  assert.equal(save.day, today());
});

test('loadRevive：非法数值归零，损坏 JSON 不抛错', () => {
  sys.localStorage.setItem(KEY, JSON.stringify({ coins: -3, day: today(), gained: 'x' }));
  const save = loadRevive();
  assert.equal(save.coins, 0);
  assert.equal(save.gained, 0);

  sys.localStorage.setItem(KEY, 'oops');
  const broken = loadRevive();
  assert.equal(broken.coins, 0);
  assert.equal(broken.gained, 0);
});
