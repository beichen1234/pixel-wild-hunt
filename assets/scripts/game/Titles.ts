/**
 * v3.4 称号系统：8 级称号，按「累计击杀 + 历史最高波数」双条件自动解锁
 *  - 解锁后永久加成（攻击 / 生命上限），并在击杀时触发称号专属特效
 *  - 存档 key: dogcat_title_v2（存累计击杀；等级由击杀与最高波数推导）
 */
import { sys } from 'cc';

export interface TitleDef {
  /** 称号名 */
  name: string;
  color: string;
  /** 解锁所需累计击杀 */
  kills: number;
  /** 解锁所需历史最高波数 */
  wave: number;
  /** 一句话说明 */
  desc: string;
  /** 称号专属特效说明 */
  fx: string;
  /** 累计攻击加成（百分比，0.03 = +3%） */
  atk: number;
  /** 累计生命上限加成 */
  hp: number;
}

export const TITLE_DEFS: TitleDef[] = [
  {
    name: '新手冒险者', color: '#B0BEC5', kills: 0, wave: 0,
    desc: '刚踏上荒野的第一步', fx: '基础称号', atk: 0, hp: 0,
  },
  {
    name: '荒野旅人', color: '#A5D6A7', kills: 30, wave: 3,
    desc: '已经能在荒野里活下去', fx: '击杀溅起金色碎屑', atk: 0.03, hp: 0,
  },
  {
    name: '见习猎人', color: '#80DEEA', kills: 120, wave: 8,
    desc: '开始主动狩猎怪物', fx: '徽章流光 · 击杀青焰', atk: 0.06, hp: 15,
  },
  {
    name: '宝箱猎手', color: '#64B5F6', kills: 300, wave: 15,
    desc: '荒野里的寻宝专家', fx: '徽章双层描边 · 金币拖尾', atk: 0.10, hp: 30,
  },
  {
    name: '怪物克星', color: '#B39DDB', kills: 700, wave: 25,
    desc: '怪物闻风丧胆', fx: '击杀爆裂冲击环', atk: 0.14, hp: 50,
  },
  {
    name: '荒野游侠', color: '#FFD54F', kills: 1500, wave: 40,
    desc: '来去如风的传奇猎手', fx: '血条称号色描边', atk: 0.18, hp: 75,
  },
  {
    name: '传奇英雄', color: '#FF8A65', kills: 3000, wave: 60,
    desc: '名字被荒野传颂', fx: '徽章星角 · 击杀双重光环', atk: 0.23, hp: 105,
  },
  {
    name: '不朽传说', color: '#F46B95', kills: 6000, wave: 80,
    desc: '荒野的永恒传说', fx: '彩虹徽章 · 击杀金色风暴', atk: 0.28, hp: 140,
  },
];

export interface TitleStats {
  /** 累计击杀（跨局，本地存档） */
  totalKills: number;
}

const STORAGE_KEY = 'dogcat_title_v2';

export function clampTitle(level: number): number {
  if (!isFinite(level)) return 0;
  return Math.max(0, Math.min(TITLE_DEFS.length - 1, Math.floor(level)));
}

export function loadTitleStats(): TitleStats {
  const out: TitleStats = { totalKills: 0 };
  try {
    const raw = sys.localStorage.getItem(STORAGE_KEY);
    if (!raw) return out;
    const data = JSON.parse(raw) as Partial<TitleStats>;
    const v = Number(data.totalKills);
    if (isFinite(v) && v > 0) out.totalKills = Math.floor(v);
  } catch (e) {
    /* 存档损坏按 0 处理 */
  }
  return out;
}

export function saveTitleStats(stats: TitleStats): void {
  try {
    sys.localStorage.setItem(STORAGE_KEY, JSON.stringify({ totalKills: Math.floor(stats.totalKills) }));
  } catch (e) {
    /* 存储失败忽略 */
  }
}

/** 由累计击杀与历史最高波数推导当前称号等级（两个条件同时满足才解锁） */
export function titleLevelFrom(totalKills: number, bestWave: number): number {
  let lv = 0;
  for (let i = 0; i < TITLE_DEFS.length; i++) {
    const def = TITLE_DEFS[i];
    if (totalKills >= def.kills && bestWave >= def.wave) lv = i;
  }
  return lv;
}

/** 下一级称号；已满级返回 null */
export function nextTitleDef(level: number): TitleDef | null {
  const next = clampTitle(level) + 1;
  return next < TITLE_DEFS.length ? TITLE_DEFS[next] : null;
}

/** 攻击力倍率（称号加成） */
export function titleAtkMul(level: number): number {
  return 1 + TITLE_DEFS[clampTitle(level)].atk;
}

/** 生命上限加成（称号加成） */
export function titleHpBonus(level: number): number {
  return TITLE_DEFS[clampTitle(level)].hp;
}

/** 称号累计效果描述，如 "攻击 +10% · 生命 +30" */
export function titleEffectText(level: number): string {
  const def = TITLE_DEFS[clampTitle(level)];
  const parts: string[] = [];
  if (def.atk > 0) parts.push(`攻击 +${Math.round(def.atk * 100)}%`);
  if (def.hp > 0) parts.push(`生命 +${def.hp}`);
  return parts.length ? parts.join(' · ') : '暂无加成';
}
