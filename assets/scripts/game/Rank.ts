/**
 * v3.2 战绩榜：记录本机最高波数 / 最高击杀 / 历史单局前十
 *  - 死亡或超时失败时写入一条战绩
 *  - 微信环境下同步最高波数到开放数据云存储（好友榜数据源）
 *  - 存档 key: dogcat_rank_v1
 */
import { sys } from 'cc';

const STORAGE_KEY = 'dogcat_rank_v1';
const MAX_RUNS = 10;

export interface RunRecord {
  wave: number;
  kills: number;
  /** YYYY-MM-DD */
  date: string;
}

export interface RankSave {
  bestWave: number;
  bestKills: number;
  runs: RunRecord[];
}

export function loadRank(): RankSave {
  const out: RankSave = { bestWave: 0, bestKills: 0, runs: [] };
  try {
    const raw = sys.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<RankSave>;
      out.bestWave = Math.max(0, Number(data.bestWave) || 0);
      out.bestKills = Math.max(0, Number(data.bestKills) || 0);
      if (Array.isArray(data.runs)) {
        out.runs = data.runs
          .filter((r) => r && isFinite(Number(r.wave)) && isFinite(Number(r.kills)))
          .map((r) => ({
            wave: Math.max(0, Number(r.wave) || 0),
            kills: Math.max(0, Number(r.kills) || 0),
            date: typeof r.date === 'string' ? r.date : '',
          }))
          .slice(0, MAX_RUNS);
      }
    }
  } catch (e) {
    /* 忽略损坏存档 */
  }
  return out;
}

export function saveRank(save: RankSave): void {
  try {
    sys.localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
  } catch (e) {
    /* 忽略 */
  }
}

/** 写入一局战绩，返回是否刷新了最高波数 */
export function recordRun(save: RankSave, wave: number, kills: number, date: string): boolean {
  const w = Math.max(0, Math.floor(wave));
  const k = Math.max(0, Math.floor(kills));
  const isNewBest = w > save.bestWave;
  if (isNewBest) save.bestWave = w;
  if (k > save.bestKills) save.bestKills = k;
  save.runs.push({ wave: w, kills: k, date });
  save.runs.sort((a, b) => (b.wave - a.wave) || (b.kills - a.kills));
  if (save.runs.length > MAX_RUNS) save.runs.length = MAX_RUNS;
  saveRank(save);
  return isNewBest;
}
