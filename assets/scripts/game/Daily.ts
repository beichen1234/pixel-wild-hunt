/**
 * v3.1 每日福利：每日任务 + 7 天签到
 *  - 任务进度按自然日重置（本地时区），奖励金币直接进入金币存档
 *  - 签到连续天数会保留，断签自动回到第 1 天
 *  - 存档 key: dogcat_daily_v1
 */
import { sys } from 'cc';

export type DailyTaskKey = 'kill' | 'chest' | 'mech';

export interface DailyTaskDef {
  key: DailyTaskKey;
  name: string;
  desc: string;
  need: number;
  reward: number;
}

/** 三条每日任务：击杀 / 开箱 / 机甲 */
export const DAILY_TASKS: DailyTaskDef[] = [
  { key: 'kill', name: '大杀四方', desc: '击杀 50 只怪物', need: 50, reward: 30 },
  { key: 'chest', name: '开箱达人', desc: '开启 3 个宝箱', need: 3, reward: 30 },
  { key: 'mech', name: '机甲出击', desc: '变身机甲 1 次', need: 1, reward: 20 },
];

/** 7 天签到奖励（第 1~7 天） */
export const CHECKIN_REWARDS = [20, 30, 40, 50, 60, 80, 120];

export interface DailySave {
  /** 任务进度所属日期（YYYY-MM-DD） */
  date: string;
  kills: number;
  chests: number;
  mechUses: number;
  claimedKill: boolean;
  claimedChest: boolean;
  claimedMech: boolean;
  /** 最后一次签到的日期 */
  lastCheckIn: string;
  /** 连续签到天数（未封顶，展示时按 7 天循环） */
  streak: number;
}

const STORAGE_KEY = 'dogcat_daily_v1';

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 本地时区的今天：YYYY-MM-DD */
export function todayStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function blankSave(): DailySave {
  return {
    date: todayStr(),
    kills: 0, chests: 0, mechUses: 0,
    claimedKill: false, claimedChest: false, claimedMech: false,
    lastCheckIn: '', streak: 0,
  };
}

/** 跨日时清空任务进度（签到状态保留） */
export function rolloverDaily(save: DailySave): boolean {
  const today = todayStr();
  if (save.date === today) return false;
  save.date = today;
  save.kills = 0;
  save.chests = 0;
  save.mechUses = 0;
  save.claimedKill = false;
  save.claimedChest = false;
  save.claimedMech = false;
  return true;
}

export function loadDaily(): DailySave {
  const out = blankSave();
  try {
    const raw = sys.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<DailySave>;
      out.date = typeof data.date === 'string' ? data.date : out.date;
      out.kills = Number(data.kills) || 0;
      out.chests = Number(data.chests) || 0;
      out.mechUses = Number(data.mechUses) || 0;
      out.claimedKill = !!data.claimedKill;
      out.claimedChest = !!data.claimedChest;
      out.claimedMech = !!data.claimedMech;
      out.lastCheckIn = typeof data.lastCheckIn === 'string' ? data.lastCheckIn : '';
      out.streak = Number(data.streak) || 0;
    }
  } catch (e) {
    /* 存档损坏按空处理 */
  }
  if (rolloverDaily(out)) saveDaily(out);
  return out;
}

export function saveDaily(save: DailySave): void {
  try {
    sys.localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch (e) {
    /* 忽略 */
  }
}

/** 今日是否已签到 */
export function checkedInToday(save: DailySave): boolean {
  return save.lastCheckIn === todayStr();
}

/** 当前展示的签到天数（1~7） */
export function checkInDay(save: DailySave): number {
  if (save.streak <= 0) return 1;
  return ((save.streak - 1) % 7) + 1;
}

/** 今天签到将获得的奖励（未签到时使用） */
export function todayCheckInReward(save: DailySave): number {
  const day = checkedInToday(save) ? checkInDay(save) : ((save.streak % 7) + 1);
  return CHECKIN_REWARDS[Math.min(6, Math.max(0, day - 1))];
}

/** 执行签到，返回获得的金币（已签到返回 0） */
export function doCheckIn(save: DailySave): number {
  if (checkedInToday(save)) return 0;
  const yesterday = todayStr(-1);
  save.streak = save.lastCheckIn === yesterday ? save.streak + 1 : 1;
  save.lastCheckIn = todayStr();
  saveDaily(save);
  return CHECKIN_REWARDS[checkInDay(save) - 1];
}

export function taskProgress(save: DailySave, key: DailyTaskKey): number {
  if (key === 'kill') return save.kills;
  if (key === 'chest') return save.chests;
  return save.mechUses;
}

export function isTaskClaimed(save: DailySave, key: DailyTaskKey): boolean {
  if (key === 'kill') return save.claimedKill;
  if (key === 'chest') return save.claimedChest;
  return save.claimedMech;
}

function markClaimed(save: DailySave, key: DailyTaskKey): void {
  if (key === 'kill') save.claimedKill = true;
  else if (key === 'chest') save.claimedChest = true;
  else save.claimedMech = true;
}

/** 领取任务奖励，返回金币（未完成/已领取返回 0） */
export function claimTask(save: DailySave, key: DailyTaskKey): number {
  const def = DAILY_TASKS.find((t) => t.key === key);
  if (!def) return 0;
  if (isTaskClaimed(save, key)) return 0;
  if (taskProgress(save, key) < def.need) return 0;
  markClaimed(save, key);
  saveDaily(save);
  return def.reward;
}
