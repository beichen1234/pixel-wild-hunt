/**
 * v3.2 复活币：分享战绩可获得，死亡时可直接原地复活（无需看广告）
 *  - 每日分享奖励上限 3 枚，跨日自动重置
 *  - 存档 key: dogcat_revive_v1
 */
import { sys } from 'cc';

export const SHARE_REVIVE_DAILY_MAX = 3;
const STORAGE_KEY = 'dogcat_revive_v1';

export interface ReviveSave {
  coins: number;
  /** 今日分享获得数量所属日期 */
  day: string;
  /** 今日已通过分享获得的数量 */
  gained: number;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function loadRevive(): ReviveSave {
  const out: ReviveSave = { coins: 0, day: todayStr(), gained: 0 };
  try {
    const raw = sys.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<ReviveSave>;
      out.coins = Math.max(0, Number(data.coins) || 0);
      out.day = typeof data.day === 'string' ? data.day : out.day;
      out.gained = Math.max(0, Number(data.gained) || 0);
    }
  } catch (e) {
    /* 忽略损坏存档 */
  }
  if (out.day !== todayStr()) {
    out.day = todayStr();
    out.gained = 0;
    saveRevive(out);
  }
  return out;
}

export function saveRevive(save: ReviveSave): void {
  try {
    sys.localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch (e) {
    /* 忽略 */
  }
}

/** 分享奖励：成功返回获得数量，今日已领满返回 0 */
export function grantShareRevive(save: ReviveSave): number {
  if (save.day !== todayStr()) {
    save.day = todayStr();
    save.gained = 0;
  }
  if (save.gained >= SHARE_REVIVE_DAILY_MAX) return 0;
  save.coins++;
  save.gained++;
  saveRevive(save);
  return 1;
}

/** 消耗 1 枚复活币 */
export function useReviveCoin(save: ReviveSave): boolean {
  if (save.coins <= 0) return false;
  save.coins--;
  saveRevive(save);
  return true;
}
