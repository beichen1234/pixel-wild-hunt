/**
 * v3.0 金币永久成长：攻击 / 生命 / 暴击 / 移速
 *  - 金币来自击杀与宝箱，升级后永久生效（跨局、跨会话）
 *  - 存档 key: dogcat_upgrade_v1
 */
import { sys } from 'cc';

export type UpgradeKey = 'atk' | 'hp' | 'crit' | 'speed';

export interface UpgradeDef {
  key: UpgradeKey;
  /** 显示名 */
  name: string;
  /** 单字图标（HUD 面板内绘制） */
  icon: string;
  color: string;
  /** 等级上限 */
  max: number;
  /** 首次升级花费 */
  baseCost: number;
  /** 每级花费增长率 */
  growth: number;
  /** 当前等级的效果描述 */
  desc: (level: number) => string;
  /** 每级效果（用于汇总） */
  per: number;
}

export const UPGRADE_DEFS: UpgradeDef[] = [
  {
    key: 'atk', name: '攻击', icon: '攻', color: '#FF8A65',
    max: 20, baseCost: 40, growth: 1.28, per: 0.05,
    desc: (lv) => `攻击力 +${Math.round(lv * 5)}%`,
  },
  {
    key: 'hp', name: '生命', icon: '血', color: '#EF5350',
    max: 20, baseCost: 30, growth: 1.26, per: 10,
    desc: (lv) => `生命上限 +${lv * 10}`,
  },
  {
    key: 'crit', name: '暴击', icon: '暴', color: '#FFD54F',
    max: 10, baseCost: 60, growth: 1.35, per: 0.03,
    desc: (lv) => `暴击率 +${Math.round(lv * 3)}%`,
  },
  {
    key: 'speed', name: '移速', icon: '速', color: '#4DD0E1',
    max: 10, baseCost: 50, growth: 1.35, per: 0.03,
    desc: (lv) => `移动速度 +${Math.round(lv * 3)}%`,
  },
];

export type UpgradeSave = Record<UpgradeKey, number>;

const STORAGE_KEY = 'dogcat_upgrade_v1';

/** 读取本地养成存档（非法值回落到 0） */
export function loadUpgrades(): UpgradeSave {
  const out: UpgradeSave = { atk: 0, hp: 0, crit: 0, speed: 0 };
  try {
    const raw = sys.localStorage.getItem(STORAGE_KEY);
    if (!raw) return out;
    const data = JSON.parse(raw) as Partial<UpgradeSave>;
    for (const def of UPGRADE_DEFS) {
      const v = Number(data[def.key]);
      if (isFinite(v) && v > 0) out[def.key] = Math.min(def.max, Math.floor(v));
    }
  } catch (e) {
    /* 存档损坏时按 0 处理 */
  }
  return out;
}

export function saveUpgrades(save: UpgradeSave): void {
  try {
    sys.localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch (e) {
    /* 存储失败忽略 */
  }
}

/** 当前等级升到下一级的花费 */
export function upgradeCost(def: UpgradeDef, level: number): number {
  return Math.round(def.baseCost * Math.pow(def.growth, Math.max(0, level)));
}

/** 攻击力倍率 */
export function atkMul(level: number): number {
  return 1 + level * 0.05;
}

/** 生命上限加成 */
export function hpBonus(level: number): number {
  return level * 10;
}

/** 暴击率加成（绝对值，0.03 = 3%） */
export function critBonus(level: number): number {
  return level * 0.03;
}

/** 移动速度倍率 */
export function speedMul(level: number): number {
  return 1 + level * 0.03;
}
