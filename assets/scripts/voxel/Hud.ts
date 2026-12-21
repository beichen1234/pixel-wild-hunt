/**
 * 竖屏 HUD：加载页 / 主界面 / 游戏内 HUD（血条、波次、计时、攻击）/ 暂停 /
 * 死亡复活 / 超时失败 / 角色装备面板 / 物品栏 / 模拟广告。
 * 全部用 Painter( Graphics + Label ) 绘制，分辨率自适应（不依赖图片资源）。
 *
 * v2.3：只依赖 Painter；装备/皮肤/品质/方块配色常量就地定义，行为与 v2.3 一致。
 */
import { Layers, Node, Sprite, SpriteFrame, UITransform } from 'cc';
import { cstr, Painter, shadeHex } from '../render/Painter';
import { weaponKind, WING_PRESETS } from '../game/Items';
import { TITLE_DEFS, nextTitleDef, titleEffectText } from '../game/Titles';

export type HudState = 'loading' | 'menu' | 'playing' | 'paused' | 'dead' | 'fail';
export type HudOverlay = 'none' | 'character' | 'bag' | 'ad' | 'reward' | 'upgrade' | 'daily' | 'rank' | 'title' | 'wing';

export type SlotId = 'weapon' | 'helmet' | 'armor' | 'ring' | 'tool';

/** 装备定义（与 Items.EquipDef 结构兼容） */
export interface EquipDef {
  id: string;
  slot: SlotId;
  name: string;
  /** 1 普通 2 优良 3 精良 4 史诗 5 传说 */
  tier: number;
  color: string;
  dmg?: number;
  hp?: number;
  armor?: number;
  regen?: number;
  desc?: string;
}

/** 快捷栏物品：装备 + 强化附加攻击 */
export interface BackpackItem {
  def: EquipDef;
  bonus: number;
}

export interface ToastMsg {
  msg: string;
  color: string;
  alpha: number;
  /** 入场进度 0~1（新条 0.15s 淡入），缺省视为已完全入场 */
  fade?: number;
}

/** 宝箱奖励面板要展示的两件奖励 */
export interface ChestReward {
  weapon: EquipDef;
  equip: EquipDef;
}

export interface CharPanelData {
  equip: Record<SlotId, EquipDef | null>;
  collected: string[];
  attack: number;
  maxHp: number;
  armor: number;
  regen: number;
  /** 当前皮肤索引（SKIN_PRESETS） */
  skinIndex: number;
  /** 各皮肤是否已解锁（前两款免费，其余看广告） */
  skinUnlocked: boolean[];
  /** v3.4 当前称号等级（人物面板展示） */
  titleLevel?: number;
}

/** 物品栏面板数据：所有拾取过的装备 + 宝剑图鉴 */
export interface BagPanelData {
  items: EquipDef[];
  collected: string[];
  /** 当前手持宝剑 id（图鉴高亮） */
  weaponId: string | null;
  /** v4.0 当前已穿戴的装备 id（格子右上角打勾） */
  equippedIds?: string[];
}

export interface HudData {
  state: HudState;
  /** v3.3 失败原因：true = 斗兽场主人物阵亡 */
  failByDeath?: boolean;
  overlay: HudOverlay;
  w: number;
  h: number;
  progress: number;
  fps: number;
  chunks: number;
  /** 快捷栏 7 个武器格（index 0 对应 UI 第 2 格） */
  backpack: Array<BackpackItem | null>;
  /** 当前选中槽位 0~7（0 = 石块） */
  selected: number;
  slotFlash: number;
  reward: ChestReward | null;
  /** 寻宝开箱战利品飘条：两件物品，滑入/淡出但不拦截操作 */
  lootFeed?: EquipDef[] | null;
  /** 飘条透明度 0~1（末尾淡出） */
  lootAlpha?: number;
  legendReady: boolean;
  adPurpose: string;
  chestHint: number;
  time: number;
  blockName: string;
  blockNameAlpha: number;
  hintAlpha: number;
  hintText?: string;
  joyActive: boolean;
  joyX: number;
  joyY: number;
  coords: { x: number; y: number; z: number };
  // 战斗
  hp: number;
  maxHp: number;
  wave: number;
  mobsLeft: number;
  timeLeft: number;
  timeMax: number;
  /** 通关后的自由活动时间（>0 表示处于自由时间） */
  freeT: number;
  /** 双模式：寻宝 / 斗兽场 */
  mode: 'treasure' | 'arena';
  /** 斗兽场进场倒计时（>0 时显示） */
  arenaCd: number;
  /** 斗兽场宝箱二选一：-1 未选 / 0 武器 / 1 装备 */
  rewardPicked: number;
  /** 第二件已看广告领取 */
  rewardSecond: boolean;
  /** 寻宝模式：存活世界 BOSS 方向指引（angle 相对相机弧度，0=正前方） */
  bossArrows: Array<{ angle: number; dist: number; name: string; hpRatio: number }> | null;
  /** 寻宝模式：最近宝箱方位指引（angle 相对相机弧度，0=正前方；dist 为水平距离） */
  chestArrow?: { angle: number; dist: number } | null;
  /** v4.1 相机水平朝向（弧度，0 = 正北/-Z），顶部罗盘条使用 */
  yaw?: number;
  /** v4.1 命中反馈：t 为剩余时间占比 0~1，crit = 暴击（金色） */
  hitMark?: { crit: boolean; t: number } | null;
  /** v4.1 目标锁定：屏幕坐标 + 距离 + 名称 + 血量比 */
  targetLock?: { x: number; y: number; dist: number; name: string; hp: number; boss: boolean } | null;
  /** v4.1 低帧降载中（罗盘条右端显示「降载」小徽标） */
  lowFps?: boolean;
  /** v4.2 下一波预告：数量 + 标签（普通 / 小 BOSS / 大 BOSS），清完场时显示在波次条 */
  nextWave?: { count: number; tag: string; boss: boolean } | null;
  /** v4.2 三段连击进行到第几下（0 = 无连段），攻击键上方显示 ×N */
  meleeChain?: number;
  /** v4.2 正按住放置键：放置键外圈转蓝色并提示「连放」 */
  placeHolding?: boolean;
  /** v4.2 受击强度 0~1（按本次伤害占最大生命比例分级，决定红闪/白边强度） */
  hurtPower?: number;
  /** v4.2 武器强化粒子：槽位 1~7 / 剩余时间 / 强化等级 */
  enhanceFx?: { slot: number; t: number; bonus: number } | null;
  /** v4.2 连杀中断提示：断掉的连杀数 + 剩余时间 */
  comboBreak?: { n: number; t: number } | null;
  /** v4.2 本局金币收益（金币面板下方副标题） */
  runCoins?: number;
  /** 命中飘字（屏幕坐标）。big = 大数字（≥100），金色描边 */
  dmgTexts: Array<{ x: number; y: number; text: string; crit: boolean; big?: boolean; alpha: number; scale: number }>;
  /** 怪物头顶状态图标 */
  statusIcons: Array<{ x: number; y: number; kind: 'burn' | 'slow' | 'stun' }>;
  /** 左下消耗品栏 4 格 */
  consumables: Array<{ id: string; name: string; count: number; color: string } | null>;
  /** 护盾点数（先于 HP 扣减） */
  shield: number;
  /** 能量药水剩余时间（>0 时生效） */
  energyT: number;
  /** 已持雷，等待攻击键掷出 */
  bombArmed: boolean;
  /** 顶部安全区（HUD 虚拟单位，微信真机避开刘海/胶囊，浏览器为 0） */
  safeTop: number;
  /** 左侧安全区（横屏灵动岛/刘海遮挡宽度），左下 UI 整体右移避让 */
  safeLeft?: number;
  kills: number;
  /** 累计金币（左上角金币面板） */
  coins: number;
  /** v3.4 称号等级（TITLE_DEFS 下标） */
  titleLevel: number;
  /** v3.4 累计击杀 / 历史最高波数（称号解锁进度） */
  titleKills: number;
  titleBestWave: number;
  /** v3.4 斗兽场分身：已召唤数量 / 上限 / 下次召唤价格（金币） */
  cloneCount: number;
  cloneMax: number;
  cloneCost: number;
  /** 金币拾取飞向面板的特效（p: 0~1 飞行进度） */
  coinFlies: Array<{ x0: number; y0: number; p: number }>;
  banner: string;
  bannerSub: string;
  bannerAlpha: number;
  toasts: ToastMsg[];
  hurt: number;
  /** 连杀：连杀数 >0 时右上浮层显示 ×N（comboAlpha 为淡出） */
  combo: number;
  comboAlpha: number;
  /** 受击方向：来源相对视线夹角（正 = 右手边），null = 无指示 */
  hurtDir: number | null;
  hurtDirAlpha: number;
  /** 波次结算浮层（清场瞬间短暂显示本波击杀 / 耗时；prev = 上一波耗时，用于对比） */
  waveSettle: { wave: number; kills: number; used: number; prev?: number } | null;
  waveSettleAlpha: number;
  /** 本局存活时长（秒），开局 6 秒内给小按钮打中文标签 */
  runT: number;
  /** 结算统计（失败/死亡页展示） */
  runStats: { kills: number; wave: number; time: number; comboBest: number; comboEver: number } | null;
  /** 本波已击杀数（波次条底部绘制本波清怪进度） */
  waveKills?: number;
  /** 本次受击伤害值（受击方向弧旁提示） */
  hurtVal?: number;
  /** v4.0 致命伤害来源名称（失败/死亡页展示） */
  lastHurtBy?: string;
  /** v4.0 消耗品格冷却剩余秒数（4 格，0 = 可用） */
  consCd?: number[];
  /** v4.0 宝箱开启读条进度 0~1（>0 时在准星处画进度环） */
  chestProgress?: number;
  /** v4.0 失败页长按重开进度 0~1 */
  failHold?: number;
  /** v4.0 音效开关（与音乐分轨） */
  sfxOn?: boolean;
  /** 连杀浮层：剩余在线时间占比 0~1（comboT/2.5），用于浮层下方细条 */
  comboLeft?: number;
  /** 是否处于冲刺态（摇杆推满 / Shift），摇杆外圈转青色并显示「冲刺」 */
  sprinting?: boolean;
  /** 是否正按住攻击键（自动连击进行中），攻击按钮外圈显示脉冲环 */
  atkHolding?: boolean;
  swing: number;
  adT: number;
  /** 当前是否为真实 wx 广告（true 时不绘制模拟广告面板，底层只渲染冻结的游戏 HUD） */
  adReal: boolean;
  char: CharPanelData | null;
  /** 物品栏面板数据（overlay==='bag' 时才有） */
  bag: BagPanelData | null;
  viewMode: number; // 0 = 第一人称, 1 = 第三人称
  /** 音乐开关状态（HUD 按钮 / 暂停面板显示） */
  musicOn: boolean;
  /** 音乐音量 0~1（暂停面板滑条显示） */
  musicVol: number;
  /** 怪物头顶名牌（颜色按等级区分，由 GameRoot 传入；hp 为 0~1 血条，仅 BOSS/精英携带） */
  mobNames: Array<{ x: number; y: number; text: string; color: string; boss: boolean; near?: boolean; hp?: number }>;
  /** 斗兽场 BOSS 顶部大血条（无 BOSS 在场时为 null） */
  arenaBoss: { name: string; ratio: number; wave: number } | null;
  /** 主页地图选择面板是否展开 */
  mapPanel: boolean;
  /** 当前选中地图名（主页地图按钮文案用） */
  mapName: string;
  /** 地图切换过场（null = 无切换） */
  mapSwitching: { id: string; icon: string; name: string; progress: number } | null;
  /** 三张地图卡片数据 */
  maps: Array<{ id: string; name: string; icon: string; desc: string; unlocked: boolean; selected: boolean; lockText: string }>;
  /** 模拟广告总时长（大招广告 6s，其余 3s） */
  adTotal: number;
  /** v2.5 三个大招：充能 / 广告次数 / 冷却 */
  ults: Array<{ id: string; name: string; icon: string; color: string; charge: number; charges: number; cd: number }>;
  /** v2.8 机甲：充能 0~100 / 广告次数 / 剩余秒数 / 结束冷却 / 本次总时长（30 普通、15 寻宝体验） */
  mech: {
    charge: number; charges: number; active: number; cd: number; duration: number;
    /** v3.7 本次随机形态：mech 机甲 / plane 战机 / tank 坦克 */
    form: 'mech' | 'plane' | 'tank';
    formName: string;
  };
  /** v3.7 翅膀：充能 / 广告次数 / 剩余秒数 / 冷却 / 总时长 / 当前款式 / 解锁状态 / 金币 */
  wing: {
    charge: number; charges: number; active: number; cd: number; duration: number;
    index: number; unlocked: boolean[]; coins: number;
    /** 当前离地高度（米）/ 是否正在俯冲（能量条下方显示） */
    height?: number; dive?: boolean;
  };
  /** 性能监控：暂停面板开关状态 + 每帧统计（关闭时 perf 为 null） */
  perfOn: boolean;
  perf: { fps: number; frameMs: number; chunks: number; mobs: number; fx: number } | null;
  /** v3.0 金币成长：条目列表（overlay==='upgrade' 时绘制） */
  upgrades: Array<{
    key: string; name: string; icon: string; color: string; desc: string;
    level: number; max: number; cost: number; canBuy: boolean;
  }>;
  /** v3.1 每日福利：签到 + 任务（overlay==='daily' 时绘制） */
  daily: {
    checkedIn: boolean;
    day: number;
    checkReward: number;
    streak: number;
    tasks: Array<{
      key: string; name: string; desc: string;
      cur: number; need: number; reward: number; done: boolean; claimed: boolean;
    }>;
    /** 有任意可领取奖励（按钮红点） */
    claimable: boolean;
  };
  /** v3.2 战绩榜：最高纪录 + 历史前 5 局（overlay==='rank' 时绘制） */
  rank: {
    bestWave: number;
    bestKills: number;
    runs: Array<{ wave: number; kills: number; date: string }>;
  };
  /** v3.2 复活币数量 */
  reviveCoins: number;
  /** 大招释放的全屏演出（null = 无） */
  ultFx: { id: string; name: string; color: string; t: number; total: number } | null;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const WHITE = '#ffffff';
const GREEN = '#4CAF50';
const PINK = '#F46B95';
const RED = '#EF5350';
const ORANGE = '#FF8A3D';

// ---------------- v2.3 常量（原 Items / Blocks） ----------------
const TIER_NAMES = ['', '普通', '优良', '精良', '史诗', '传说'];
const TIER_COLORS = ['', '#FAFAFA', '#7BE38A', '#42A5F5', '#BA68C8', '#FFD54F'];

const SLOT_NAMES: Record<SlotId, string> = {
  weapon: '宝剑', helmet: '头盔', armor: '铠甲', ring: '戒指', tool: '工具',
};

/** v4.1 地图缩略图配色：卡片顶部与切换过场共用，保持三图辨识度 */
const MAP_THUMB: Record<string, { sky: string; ground: string; sub: string; accent: string }> = {
  grassland: { sky: '#9BD7F5', ground: '#5DB85D', sub: '#7A5230', accent: '#C8E6C9' },
  desert: { sky: '#F6D68A', ground: '#E0C070', sub: '#C9A45C', accent: '#FFE082' },
  snow: { sky: '#E6F2FA', ground: '#EAF4FA', sub: '#9FB6C4', accent: '#B3E5FC' },
};

/** 人物皮肤：改变第三人称人物模型的主色调 */
interface SkinPreset {
  id: string;
  name: string;
  /** 肤色（头部 / 手脚） */
  skin: string;
  /** 上衣颜色 */
  shirt: string;
  /** 裤子颜色 */
  pants: string;
  /** 鞋子颜色 */
  shoes: string;
  /** 面板展示用的强调色 */
  accent: string;
}

const SKIN_PRESETS: SkinPreset[] = [
  { id: 'sk_default', name: '冒险者', skin: '#C68642', shirt: '#1E88E5', pants: '#3949AB', shoes: '#5D4037', accent: '#42A5F5' },
  { id: 'sk_bronze', name: '青铜勇者', skin: '#C98B5B', shirt: '#8D6E63', pants: '#5D4037', shoes: '#3E2723', accent: '#D79A63' },
  { id: 'sk_gold', name: '黄金骑士', skin: '#F5D06A', shirt: '#D2A22F', pants: '#A97C12', shoes: '#6D4C10', accent: '#FFD54F' },
  { id: 'sk_platinum', name: '铂金银卫', skin: '#DEF1F5', shirt: '#6F9BAB', pants: '#4A7683', shoes: '#2F5560', accent: '#BFE9F2' },
  { id: 'sk_diamond', name: '钻石锋刃', skin: '#C3E9FF', shirt: '#5B8FC9', pants: '#3F6E9E', shoes: '#204A70', accent: '#9FDCFF' },
  { id: 'sk_legend', name: '传说之王', skin: '#CDBCFF', shirt: '#6F4FC0', pants: '#4B3400', shoes: '#2C1B52', accent: '#B388FF' },
];

/** 宝剑图鉴（武器池） */
const WEAPONS: EquipDef[] = [
  { id: 'w_wood', slot: 'weapon', name: '木剑', tier: 1, dmg: 18, color: '#A1887F', desc: '入门之剑，攻击稳定' },
  { id: 'w_stone', slot: 'weapon', name: '石剑', tier: 2, dmg: 26, color: '#9E9E9E', desc: '沉甸甸的石刃，挥砍有力' },
  { id: 'w_iron', slot: 'weapon', name: '铁剑', tier: 3, dmg: 34, color: '#CFD8DC', desc: '铁匠铺的骄傲，削铁如泥' },
  { id: 'w_crossbow', slot: 'weapon', name: '铁弩', tier: 3, dmg: 30, color: '#B0BEC5', desc: '远程弩箭，穿透 2 个敌人' },
  { id: 'w_gold', slot: 'weapon', name: '金剑', tier: 4, dmg: 40, color: '#FFD54F', desc: '华贵之刃，伤害可观' },
  { id: 'w_diamond', slot: 'weapon', name: '钻石剑', tier: 5, dmg: 45, color: '#4DD0E1', desc: '璀璨夺目，无坚不摧' },
  { id: 'w_firegun', slot: 'weapon', name: '火焰喷管', tier: 4, dmg: 22, color: '#FF7043', desc: '3 连珠扇形，命中灼烧' },
  { id: 'w_staff', slot: 'weapon', name: '奥术法杖', tier: 5, dmg: 55, color: '#BA68C8', desc: '追踪飞弹，命中连锁 2 目标' },
  { id: 'w_fire', slot: 'weapon', name: '火焰剑', tier: 5, dmg: 55, color: '#FF7043', desc: '传说之剑，命中灼烧2秒' },
  { id: 'w_spear', slot: 'weapon', name: '长矛', tier: 2, dmg: 24, color: '#BCAAA4', desc: '长柄利器，攻击距离远' },
  { id: 'w_bow', slot: 'weapon', name: '木弓', tier: 2, dmg: 18, color: '#A1887F', desc: '远程箭矢，射程 18m' },
  { id: 'w_dagger', slot: 'weapon', name: '匕首', tier: 1, dmg: 14, color: '#ECEFF1', desc: '轻便迅捷，攻速极快' },
  { id: 'w_axe', slot: 'weapon', name: '战斧', tier: 3, dmg: 38, color: '#795548', desc: '重斧劈砍，伤害爆表' },
  { id: 'w_hammer', slot: 'weapon', name: '巨锤', tier: 4, dmg: 48, color: '#607D8B', desc: '雷霆一击，溅射震慑群敌' },
  { id: 'w_scythe', slot: 'weapon', name: '镰刀', tier: 4, dmg: 42, color: '#9FA8DA', desc: '夺命弧光，收割生命' },
  { id: 'w_ice', slot: 'weapon', name: '冰霜剑', tier: 5, dmg: 44, color: '#81D4FA', desc: '寒冰附魔，命中减速 35%' },
  { id: 'w_thunder', slot: 'weapon', name: '雷电剑', tier: 5, dmg: 50, color: '#FFEB3B', desc: '雷霆之力，连锁电击 2 目标' },
  { id: 'w_star', slot: 'weapon', name: '星辰剑', tier: 5, dmg: 58, color: '#E1BEE7', desc: '陨星铸造，灼烧并连锁' },
];

/** 快捷栏方块（草 / 土 / 石 / 沙 / 木 / Coze 粉） */
const HOTBAR_BLOCKS = [1, 2, 3, 4, 5, 8];
const BLOCK_COLORS: Record<number, string> = {
  1: '#4CAF50', 2: '#8D6E63', 3: '#9E9E9E', 4: '#FDD835', 5: '#795548',
  6: '#2E7D32', 7: '#2196F3', 8: '#F46B95', 9: '#E53935', 10: '#FDD835',
  11: '#FAFAFA', 12: '#C62828', 13: '#6D4C41', 14: '#B3E5FC', 15: '#ECEFF1',
};

/** 金币数展示：过万缩写 */
function fmtCoins(n: number): string {
  if (n >= 100000) return `${Math.floor(n / 10000)}万`;
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return String(n);
}

function mainStat(item: EquipDef): string {
  switch (item.slot) {
    case 'weapon': return `攻${item.dmg}`;
    case 'helmet': return `命+${item.hp}`;
    case 'armor': return `减伤${Math.round((item.armor || 0) * 100)}%`;
    case 'ring': return `回血${item.regen}/s`;
    case 'tool': return `攻+${item.dmg}`;
    default: return '';
  }
}

export class Hud {
  private readonly p: Painter;
  /** 图标 Sprite 图层（承载 PNG 图标，与矢量 HUD 叠加） */
  private iconRoot!: Node;
  private iconFrames: Record<string, SpriteFrame> = {};
  private iconNodes: Node[] = [];
  private iconSprites: Sprite[] = [];
  private state: HudState = 'loading';
  private overlay: HudOverlay = 'none';

  // 横屏设计分辨率 720×400 (16:9)；FIXED_WIDTH 策略下自适应
  W = 720;
  H = 400;
  u = 1;

  /** 触控命中区（每帧布局时更新） */
  joyCenter = { x: 64, y: 330 };
  joyR = 56;
  btnJump = { x: 0, y: 0, r: 26, id: 'jump' };
  btnPlace = { x: 0, y: 0, r: 24, id: 'place' };
  btnBreak = { x: 0, y: 0, r: 24, id: 'break' };
  btnAttack = { x: 0, y: 0, r: 32, id: 'attack' };
  private slots: Array<Rect & { id: string }> = [];
  private pauseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'pause' };
  private charBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'char' };
  /** 背包按钮：打开物品栏面板 */
  private bagBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'bag' };
  private viewBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'view' };
  /** 主界面：机甲寻宝（寻宝模式） */
  private startMechBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'startMech' };
  /** 主界面：无限挑战（斗兽场模式） */
  private startEndlessBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'startEndless' };
  private resumeBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'resume' };
  private homeBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'home' };
  /** 暂停面板：性能监控开关 */
  private perfBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'perfToggle' };
  private deadReviveBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'adRevive' };
  private deadRestartBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'restart' };
  private failRetryBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'retryWave' };
  private failHomeBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'failHome' };
  private charCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeChar' };
  private adEquipBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'adEquip' };
  /** 物品栏图鉴右下角：看广告免费领装备 */
  private bagAdBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'adBag' };
  /** 物品栏「一键整理」按钮 */
  private bagSortBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'bagSort' };
  private weaponCells: Array<Rect & { id: string }> = [];
  /** 人物栏：皮肤格子 */
  private skinCells: Array<Rect & { id: string }> = [];
  /** 物品栏：装备格子 + 关闭按钮 */
  private bagCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeBag' };
  private invCells: Array<Rect & { id: string }> = [];
  /** 左下消耗品 4 格 */
  private consSlots: Array<Rect & { id: string }> = [];
  /** 右侧中部「宝剑」悬浮按钮 */
  legendBtn = { x: 0, y: 0, r: 26, id: 'legend' };
  /** v2.8 机甲按钮：位于「绝世武器」正下方，右下角挂广告小徽标 */
  private mechBtn = { x: 0, y: 0, r: 24, id: 'mech' };
  private mechAdBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'mechAd' };
  /** v3.7 翅膀按钮：与机甲并排，下方挂广告小徽标 */
  private wingBtn = { x: 0, y: 0, r: 19, id: 'wing' };
  private wingAdBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'wingAd' };
  /** 翅膀选择面板控件 */
  private wingCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeWing' };
  private wingCells: Array<Rect & { id: string }> = [];
  /** v3.0 金币成长按钮（机甲按钮下方）与面板控件 */
  private upgradeBtn = { x: 0, y: 0, r: 20, id: 'upgrade' };
  private upgCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeUpgrade' };
  private upgRows: Array<Rect & { id: string }> = [];
  private deadUpgradeBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'openUpgrade' };
  /** v3.1 每日福利按钮与面板控件 */
  private dailyBtn = { x: 0, y: 0, r: 20, id: 'daily' };
  private dailyCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeDaily' };
  private dailyCheckInBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'dailyCheckIn' };
  private dailyTaskRows: Array<Rect & { id: string }> = [];
  private dailyClaimable = false;
  /** v4.0 每日任务领取星粒子：上一帧状态 + 粒子池 */
  private dailyClaimPrev: boolean[] = [];
  private dailyCheckPrev = false;
  private dailyStars: Array<{ x: number; y: number; vx: number; vy: number; t: number; ttl: number; r: number }> = [];
  private lastDailyT = -1;
  /** v3.2 复活币 / 战绩榜控件 */
  private deadTokenBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'tokenRevive' };
  private deadRankBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'openRank' };
  private failRankBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'openRank' };
  /** v4.2 失败页「分享战绩」按钮 */
  private failShareBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'failShare' };
  private rankCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeRank' };
  private rankShareBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'rankShare' };
  /** v3.4 称号面板控件（暂停页进入） */
  private titleEntryBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'openTitle' };
  private titleCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'closeTitle' };
  /** draw 时同步的机甲状态（命中测试用） */
  private mechCharge = 0;
  private mechCharges = 0;
  private mechActive = 0;
  private mechCd = 0;
  /** draw 时同步的翅膀状态（命中测试用） */
  private wingCharge = 0;
  private wingCharges = 0;
  private wingActive = 0;
  private wingCd = 0;
  private wingIndex = 0;
  private wingUnlocked: boolean[] = WING_PRESETS.map((_, i) => i < 2);
  private wingCoins = 0;
  /** v2.5 左侧三个大招键 + 对应看广告按钮 */
  private ultBtns: Array<{ x: number; y: number; r: number; id: string }> = [];
  private ultAdBtns: Array<Rect & { id: string }> = [];
  private rewardBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'rewardClose' };
  /** 通关自由时间的「下一关」按钮 */
  private nextWaveBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'nextWave' };
  private freeT = 0;
  private safeTop = 0;
  private safeLeft = 0;
  private mode: 'treasure' | 'arena' = 'treasure';
  /** 是否持有消耗品：为空时左下托盘不绘制、也不参与命中 */
  private hasConsumables = false;
  /** 二选一状态（draw 时同步自 HudData） */
  private rewardPicked = -1;
  private rewardSecond = false;
  /** 寻宝模式的「⚔ 挑战」按钮 */
  private challengeBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'challenge' };
  /** 寻宝模式顶部整条模式条（扩大「挑战斗兽场」的可点区域） */
  private modeBarHit: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** 主页「🗺 地图」按钮与选择面板 */
  private mapBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'mapBtn' };
  private mapCards: Array<Rect & { id: string }> = [];
  private mapCloseBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'mapClose' };
  private mapPanelOpen = false;
  /** 自由时间的「离开斗兽场」按钮 */
  private leaveArenaBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'leaveArena' };
  /** v3.4 斗兽场：金币召唤分身按钮 */
  private summonBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'summonClone' };
  /** 二选一面板命中区 */
  private pickWBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'pickW' };
  private pickEBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'pickE' };
  private adSecondBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'adSecond' };
  /** 音乐开关按钮（右上角功能行） */
  private musicBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'music' };
  /** 分享按钮（音乐左侧），点击展开转发 / 朋友圈 / 海报三项 */
  private shareBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'share' };
  private shareItems: Array<Rect & { id: string }> = [];
  private shareOpen = false;

  // ---------------- 金币面板 / 拾取特效 ----------------
  private coinPanel: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** 上一帧金币数（用于检测增加并触发弹跳） */
  private coinShown = -1;
  /** v4.0 金币显示值：向 coinShown 滚动，避免数字瞬间跳变 */
  private coinRoll = -1;
  /** 金币面板弹跳强度 1→0 */
  private coinPunch = 0;
  /** 「剩 N」弹跳：怪物数量变化时轻微放大一次 */
  private lastMobsLeft = -1;
  /** v4.0 快捷栏切枪滑动高亮：上次选中槽位 + 滑动动画 */
  private hotbarSel = 0;
  private hotbarSlide: { from: number; to: number; t: number } | null = null;
  private lastHotbarT = -1;
  private mobsLeftPunch = 0;
  private coinSparks: Array<{ x: number; y: number; vx: number; vy: number; t: number; ttl: number }> = [];
  private coinPops: Array<{ text: string; t: number; ttl: number }> = [];
  private lastDrawT = -1;
  /** v4.1 金币收益速率：6s 采样窗口，显示「+N/分」 */
  private coinRateT = 0;
  private coinRateBase = -1;
  private coinRate = 0;
  private coinRateShow = 0;
  /** v4.1 血条掉血残影：受伤瞬间留住旧血量，再缓慢回落 */
  private hpGhost = 1;
  private lastHpRatio = -1;
  private lastHeartT = -1;
  /** v4.1 切枪武器名浮出：切枪后 0.9s 内显示武器名与品质色 */
  private hotbarNameT = 0;
  private hotbarName = '';
  private hotbarNameColor = '#FFFFFF';
  /** v4.2 UI 点击波纹：按下位置 + 剩余时间，扩散圆环给出即时点击反馈 */
  private taps: Array<{ x: number; y: number; t: number; ttl: number }> = [];
  private lastTapT = -1;
  /** v4.2 快捷栏强化粒子：绑定到格子的金色火花，随 enhanceFx 时间推进 */
  private enhanceSparks: Array<{ x: number; y: number; vx: number; vy: number; t: number; ttl: number }> = [];
  /** v4.2 上一次强化粒子剩余时间（用于检测新一次强化跳变） */
  private lastEnhanceT = 0;
  /** 暂停面板：音乐开关按钮 */
  private musTBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'musT' };
  /** v4.0 暂停面板：音效开关（与音乐分轨） */
  private sfxTBtn: Rect & { id: string } = { x: 0, y: 0, w: 0, h: 0, id: 'sfxT' };
  /** 暂停面板：音量滑条轨道（GameRoot 拖动时读取此矩形） */
  volBar: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private musicOn = true;
  private musicVol = 1;

  constructor(host: Node) {
    this.p = new Painter(host);
    // 图标图层：位于 Graphics(host 自身) 之上、文字 Label 之下
    this.iconRoot = new Node('HudIcons');
    this.iconRoot.layer = Layers.Enum.UI_2D;
    this.iconRoot.addComponent(UITransform).setAnchorPoint(0.5, 0.5);
    this.iconRoot.parent = host;
    this.iconRoot.setSiblingIndex(0);
  }

  /** 注入图标贴图（由外部异步加载后调用；缺图时对应图标自动跳过） */
  setIconFrames(frames: Record<string, SpriteFrame>): void {
    this.iconFrames = frames;
  }

  setSize(w: number, h: number): void {
    this.W = w;
    this.H = h;
    this.u = Math.max(0.6, Math.min(2, Math.min(w / 720, h / 400)));
    this.p.setSize(w, h);
    this.layout();
  }

  // 横屏布局（720×400）：左侧摇杆，右下同心弧按钮群，顶部信息横条
  private layout(): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const B = 24 * u; // 底部安全边距（避开 Home 指示条）
    const SL = this.safeLeft; // 左侧安全区：避让横屏灵动岛/刘海
    // 物品栏/消耗品与大招整体再右移 36u，避开左侧灵动岛遮挡（摇杆位置保持不变）
    const CL = 36 * u;

    // === 左下：摇杆 ===
    this.joyR = 56 * u;
    this.joyCenter = { x: 24 * u + this.joyR + SL, y: H - B - this.joyR };

    // === 右下按钮群：以攻击为圆心，其余三键沿半径 88u 的弧线靠拢 ===
    this.btnAttack = { x: W - 16 * u - 44 * u, y: H - B - 44 * u, r: 44 * u, id: 'attack' };
    const R = 88 * u;
    const d45 = R * 0.7071;
    this.btnJump = { x: this.btnAttack.x, y: this.btnAttack.y - R, r: 26 * u, id: 'jump' };
    this.btnPlace = { x: this.btnAttack.x - d45, y: this.btnAttack.y - d45, r: 26 * u, id: 'place' };
    this.btnBreak = { x: this.btnAttack.x - R, y: this.btnAttack.y, r: 26 * u, id: 'break' };

    // === 底部：快捷栏 8 格（与动作区保持 12u 间距） ===
    // v4.4 由 40u/4u 收到 36u/3u：8 格总宽少 39u，只有 1 把武器时底部空黑区明显变小
    const slotCount = 8;
    const gap = 3 * u;
    const s = 36 * u;
    const total = slotCount * s + (slotCount - 1) * gap;
    const breakLeft = this.btnBreak.x - this.btnBreak.r;
    const x0 = breakLeft - 12 * u - total;
    const y0 = H - B - s;
    this.slots = [];
    for (let i = 0; i < slotCount; i++) {
      this.slots.push({ x: x0 + i * (s + gap), y: y0, w: s, h: s, id: `slot${i}` });
    }

    // === 左下：消耗品 4 格（摇杆上方，间距 16u） ===
    const cs = 44 * u;
    const cgap = 8 * u;
    const consY = this.joyCenter.y - this.joyR - 16 * u - cs;
    this.consSlots = [];
    for (let i = 0; i < 4; i++) {
      this.consSlots.push({ x: 24 * u + i * (cs + cgap) + SL + CL, y: consY, w: cs, h: cs, id: `cons${i}` });
    }

    // === 通关自由时间：居中并排，抬到快捷栏上方 10u，避免压住 8 格快捷栏 ===
    // 加高到 34u：原先 30u 高、离快捷栏又近，手指容易点到下面的格子
    const freeY = H - B - s - 10 * u - 34 * u;
    this.nextWaveBtn = { x: W / 2 - 130 * u, y: freeY, w: 124 * u, h: 34 * u, id: 'nextWave' };
    this.leaveArenaBtn = { x: W / 2 + 6 * u, y: freeY, w: 124 * u, h: 34 * u, id: 'leaveArena' };

    // === 寻宝模式：画在顶部模式条右侧的「⚔ 挑战」小胶囊 ===
    // 与左侧模式条同顶边同高度（2u / 32u），两者基线一致，不再一高一低
    this.challengeBtn = { x: W / 2 + 14 * u, y: 2 * u + this.safeTop, w: 104 * u, h: 32 * u, id: 'challenge' };
    // 整条模式条都可点：玩家习惯点「寻宝模式」文字而不是右侧小胶囊
    this.modeBarHit = { x: W / 2 - 118 * u, y: 2 * u + this.safeTop, w: 236 * u, h: 34 * u };

    // === 左上：金币面板（血条 / 护盾条下方） ===
    this.coinPanel = { x: 12 * u, y: 12 * u + this.safeTop + 32 * u, w: 108 * u, h: 20 * u };
    // === 斗兽场：金币召唤分身按钮（金币面板下方） ===
    this.summonBtn = { x: 12 * u, y: 12 * u + this.safeTop + 58 * u, w: 116 * u, h: 30 * u, id: 'summonClone' };

    // === 顶部横条：右上功能键整体下移，避让微信胶囊区（96×36） ===
    const topY = 52 * u + this.safeTop;
    this.viewBtn = { x: W - 52 * u, y: topY, w: 36 * u, h: 36 * u, id: 'view' };
    this.pauseBtn = { x: W - 96 * u, y: topY, w: 36 * u, h: 36 * u, id: 'pause' };
    this.charBtn = { x: W - 140 * u, y: topY, w: 36 * u, h: 36 * u, id: 'char' };
    this.bagBtn = { x: W - 184 * u, y: topY, w: 36 * u, h: 36 * u, id: 'bag' };
    // 音乐开关按钮：背包左侧
    this.musicBtn = { x: W - 228 * u, y: topY, w: 36 * u, h: 36 * u, id: 'music' };
    // 分享按钮：音乐左侧，点击展开三项分享入口
    this.shareBtn = { x: W - 272 * u, y: topY, w: 36 * u, h: 36 * u, id: 'share' };
    this.shareItems = [];
    {
      const siW = 124 * u;
      const siH = 30 * u;
      const siX = this.shareBtn.x - (siW - this.shareBtn.w);
      const ids = ['shareFriend', 'shareTimeline', 'sharePoster'];
      for (let i = 0; i < 3; i++) {
        this.shareItems.push({
          x: siX,
          y: topY + 44 * u + i * (siH + 6 * u),
          w: siW,
          h: siH,
          id: ids[i],
        });
      }
    }

    // === 右上：绝世武器 / 机甲 / 成长 / 每日改 2×2 排布 ===
    // 原先 4 个按钮竖排会伸到屏幕中部，短屏（横屏约 360 高）压住右下「跳跃」「攻击」，这里收紧成两行
    const colR = 19 * u;
    const colGapX = 46 * u;
    const colGapY = 42 * u;
    const colX1 = W - 40 * u;
    const colX0 = colX1 - colGapX;
    const colX2 = colX1 - colGapX * 2;
    const minRowY = topY + 36 * u + 16 * u + colR;
    // 第二行底边必须高于「跳跃」按钮上缘，屏幕再矮也不压动作键
    const maxRowY = this.btnJump.y - this.btnJump.r - 10 * u - colGapY - colR;
    const rowY = Math.max(topY + 36 * u + colR + 4 * u, Math.min(minRowY, maxRowY));

    this.legendBtn = { x: colX2, y: rowY, r: colR, id: 'legend' };
    this.wingBtn = { x: colX0, y: rowY + 1 * u, r: colR, id: 'wing' };
    this.mechBtn = { x: colX1, y: rowY, r: colR, id: 'mech' };
    this.mechAdBtn = { x: this.mechBtn.x + 16 * u - 10 * u, y: rowY + 16 * u - 10 * u, w: 20 * u, h: 20 * u, id: 'mechAd' };
    this.wingAdBtn = { x: this.wingBtn.x + 12 * u - 9 * u, y: this.wingBtn.y + 12 * u - 9 * u, w: 18 * u, h: 18 * u, id: 'wingAd' };
    // 第二行两个圆钮与第一行同径：原来 17 / 18 / 19 三种尺寸并排，看起来像没对齐
    this.upgradeBtn = { x: colX0, y: rowY + colGapY, r: colR, id: 'upgrade' };
    this.dailyBtn = { x: colX1, y: rowY + colGapY, r: colR, id: 'daily' };

    // === 左下：三个大招键横排（摇杆右侧、快捷栏上方的空档），右下角挂广告小徽标 ===
    this.ultBtns = [];
    this.ultAdBtns = [];
    const ultY = this.consSlots[0].y + cs + 22 * u;
    for (let i = 0; i < 3; i++) {
      const cx = 168 * u + i * 44 * u + SL + CL;
      this.ultBtns.push({ x: cx, y: ultY, r: 18 * u, id: `ult${i}` });
      this.ultAdBtns.push({ x: cx + 13 * u - 10 * u, y: ultY + 13 * u - 10 * u, w: 20 * u, h: 20 * u, id: `ultAd${i}` });
    }
  }

  /** v4.1 地图缩略图：天空 / 地表 / 次表层三色 + 几块地形像素，三图一眼区分 */
  private drawMapThumb(x: number, y: number, w: number, h: number, id: string): void {
    const pal = MAP_THUMB[id] || MAP_THUMB.grassland;
    const p = this.p;
    const u = this.u;
    p.fillRR(x, y, w, h, 5 * u, pal.sky);
    p.rect(x + 0.5 * u, y + h * 0.58, w - 1 * u, h * 0.42, pal.ground);
    p.rect(x + 0.5 * u, y + h * 0.58, w - 1 * u, 1.6 * u, pal.accent);
    // 固定的几块地形像素（不随机，避免每帧闪动）
    const blocks: Array<[number, number, number, number]> = [
      [0.12, 0.66, 0.10, 0.16], [0.30, 0.74, 0.08, 0.12],
      [0.52, 0.64, 0.12, 0.20], [0.72, 0.76, 0.10, 0.10],
      [0.84, 0.60, 0.07, 0.24],
    ];
    for (const b of blocks) {
      p.rect(x + w * b[0], y + h * b[1], w * b[2], h * b[3], pal.sub);
    }
    p.rect(x + 0.5 * u, y + h - 3 * u, w - 1 * u, 2 * u, 'rgba(0,0,0,0.12)');
  }

  private inRect(r: Rect, x: number, y: number): boolean {
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  /** 带外扩边距的命中判定：小按钮的触控热区可以比视觉更大 */
  private inRectPad(r: Rect, x: number, y: number, pad: number): boolean {
    return x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;
  }

  /** v4.2 UI 点击波纹：GameRoot 命中任意 UI 后调用，把点击位置记下来 */
  tapRipple(x: number, y: number): void {
    this.taps.push({ x, y, t: 0, ttl: 0.34 });
    if (this.taps.length > 6) this.taps.shift();
  }

  /** v4.2 点击波纹绘制：从点击点扩散一圈，点哪里一眼可见 */
  private drawTapRipples(d: HudData): void {
    const dt = this.lastTapT < 0 ? 0.016 : Math.min(0.05, Math.max(0, d.time - this.lastTapT));
    this.lastTapT = d.time;
    const u = this.u;
    for (let i = this.taps.length - 1; i >= 0; i--) {
      const rp = this.taps[i];
      rp.t += dt;
      const k = rp.t / rp.ttl;
      if (k >= 1) { this.taps.splice(i, 1); continue; }
      this.p.setAlpha((1 - k) * 0.55);
      this.p.circleStroke(rp.x, rp.y, (6 + k * 20) * u, '#9BE7FF', 2 * u);
      this.p.circle(rp.x, rp.y, Math.max(1, (1 - k) * 3) * u, 'rgba(255,255,255,0.85)');
    }
    this.p.setAlpha(1);
  }

  /** 触控命中：返回动作 id */
  hitTest(x: number, y: number): string | null {
    const u = this.u;
    if (this.overlay === 'ad') return null;
    if (this.overlay === 'rank') {
      if (this.inRect(this.rankCloseBtn, x, y)) return 'closeRank';
      if (this.inRect(this.rankShareBtn, x, y)) return 'rankShare';
      return null;
    }
    if (this.overlay === 'upgrade') {
      if (this.inRect(this.upgCloseBtn, x, y)) return 'closeUpgrade';
      for (const r of this.upgRows) {
        if (this.inRect(r, x, y)) return r.id;
      }
      return null;
    }
    if (this.overlay === 'daily') {
      if (this.inRect(this.dailyCloseBtn, x, y)) return 'closeDaily';
      if (this.inRect(this.dailyCheckInBtn, x, y)) return 'dailyCheckIn';
      for (const r of this.dailyTaskRows) {
        if (this.inRect(r, x, y)) return r.id;
      }
      return null;
    }
    if (this.overlay === 'reward') {
      // 二选一：未选时只能点两张卡；选后另一件可看广告，或点「收下」关闭
      if (this.rewardPicked < 0) {
        if (this.inRect(this.pickWBtn, x, y)) return 'pickW';
        if (this.inRect(this.pickEBtn, x, y)) return 'pickE';
        return null;
      }
      if (!this.rewardSecond && this.inRect(this.adSecondBtn, x, y)) return 'adSecond';
      return this.inRect(this.rewardBtn, x, y) ? 'rewardClose' : null;
    }
    if (this.state === 'dead') {
      if (this.inRect(this.deadReviveBtn, x, y)) return 'adRevive';
      if (this.inRect(this.deadTokenBtn, x, y)) return 'tokenRevive';
      if (this.inRect(this.deadRestartBtn, x, y)) return 'restart';
      if (this.inRect(this.deadUpgradeBtn, x, y)) return 'openUpgrade';
      if (this.inRect(this.deadRankBtn, x, y)) return 'openRank';
      return null;
    }
    if (this.state === 'fail') {
      if (this.inRect(this.failRetryBtn, x, y)) return 'retryWave';
      if (this.inRect(this.failHomeBtn, x, y)) return 'failHome';
      if (this.inRect(this.failRankBtn, x, y)) return 'openRank';
      if (this.inRect(this.failShareBtn, x, y)) return 'failShare';
      return null;
    }
    if (this.overlay === 'wing') {
      if (this.inRect(this.wingCloseBtn, x, y)) return 'closeWing';
      for (const c of this.wingCells) {
        if (this.inRect(c, x, y)) return c.id;
      }
      return null;
    }
    if (this.overlay === 'character') {
      if (this.inRect(this.charCloseBtn, x, y)) return 'closeChar';
      if (this.inRect(this.adEquipBtn, x, y)) return 'adEquip';
      for (const c of this.weaponCells) {
        if (this.inRect(c, x, y)) return c.id;
      }
      for (const c of this.skinCells) {
        if (this.inRect(c, x, y)) return c.id;
      }
      return null;
    }
    if (this.overlay === 'bag') {
      if (this.inRect(this.bagCloseBtn, x, y)) return 'closeBag';
      if (this.inRect(this.bagAdBtn, x, y)) return 'adBag';
      if (this.inRect(this.bagSortBtn, x, y)) return 'bagSort';
      for (const c of this.invCells) {
        if (this.inRect(c, x, y)) return c.id;
      }
      for (const c of this.weaponCells) {
        if (this.inRect(c, x, y)) return c.id;
      }
      return null;
    }
    if (this.state === 'menu') {
      if (this.inRect(this.startMechBtn, x, y)) return 'startMech';
      if (this.inRect(this.startEndlessBtn, x, y)) return 'startEndless';
      return null;
    }
    if (this.overlay === 'title') {
      if (this.inRect(this.titleCloseBtn, x, y)) return 'closeTitle';
      return null;
    }
    if (this.state === 'paused') {
      // 性能开关 / 音量滑条按行放宽热区：26u 高的行在手机上仍偏小
      if (this.inRectPad(this.perfBtn, x, y, 4 * this.u)) return 'perfToggle';
      for (const r of [this.resumeBtn, this.homeBtn, this.musTBtn, this.sfxTBtn, this.titleEntryBtn]) {
        if (this.inRect(r, x, y)) return r.id;
      }
      // 音量滑条（上下放宽 10u 方便点按）
      if (x >= this.volBar.x && x <= this.volBar.x + this.volBar.w && y >= this.volBar.y - 10 * this.u && y <= this.volBar.y + this.volBar.h + 10 * this.u) return 'volBar';
      return null;
    }
    if (this.state !== 'playing') return null;

    // 分享面板展开时优先响应三项入口，点其他位置则收起
    if (this.shareOpen) {
      for (const it of this.shareItems) {
        if (this.inRect(it, x, y)) {
          this.shareOpen = false;
          return it.id;
        }
      }
      this.shareOpen = false;
      return null;
    }
    if (this.inRect(this.shareBtn, x, y)) {
      this.shareOpen = true;
      return 'share';
    }

    if (this.mode === 'treasure' && (this.inRect(this.challengeBtn, x, y) || this.inRect(this.modeBarHit, x, y))) return 'challenge';
    if (this.freeT > 0 && this.inRect(this.nextWaveBtn, x, y)) return 'nextWave';
    if (this.freeT > 0 && this.mode === 'arena' && this.inRect(this.leaveArenaBtn, x, y)) return 'leaveArena';
    if (this.mode === 'arena' && this.inRect(this.summonBtn, x, y)) return 'summonClone';
    // 右上角小方钮：命中区向外放 5u（视觉不变，手指更容易点到）
    if (this.inRectPad(this.pauseBtn, x, y, 5 * u)) return 'pause';
    if (this.inRectPad(this.charBtn, x, y, 5 * u)) return 'char';
    if (this.inRectPad(this.bagBtn, x, y, 5 * u)) return 'bag';
    if (this.inRectPad(this.viewBtn, x, y, 5 * u)) return 'view';
    if (this.inRectPad(this.musicBtn, x, y, 5 * u)) return 'music';

    // 2×2 按钮间距只有 42~46u，命中半径不能再加 8u 缓冲，否则相邻按钮的点击区互相重叠、会点错
    {
      const b = this.legendBtn;
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 2 * u) * (b.r + 2 * u)) return 'legend';
    }

    // 翅膀：右侧小徽标打开仓库；右下角广告徽标优先；其余为变身按钮
    {
      if (this.wingActive <= 0) {
        const px = this.wingBtn.x - this.wingBtn.r * 0.78;
        const py = this.wingBtn.y + this.wingBtn.r * 0.78;
        const pdx = x - px;
        const pdy = y - py;
        if (pdx * pdx + pdy * pdy <= (9 * u) * (9 * u)) return 'wingPanel';
      }
      const a = this.wingAdBtn;
      const showAd = this.wingActive <= 0 && this.wingCharge < 100 && this.wingCharges <= 0 && this.wingCd <= 0;
      if (showAd) {
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const adx = x - ax;
        const ady = y - ay;
        if (adx * adx + ady * ady <= (a.w * 0.42) * (a.w * 0.42)) return a.id;
      }
      const b = this.wingBtn;
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 2 * u) * (b.r + 2 * u)) return b.id;
    }

    // 机甲：右下角广告徽标优先（仅未充满且没有可用次数时显示）
    {
      const a = this.mechAdBtn;
      const showAd = this.mechActive <= 0 && this.mechCharge < 100 && this.mechCharges <= 0 && this.mechCd <= 0;
      if (showAd) {
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const adx = x - ax;
        const ady = y - ay;
        if (adx * adx + ady * ady <= (a.w * 0.42) * (a.w * 0.42)) return a.id;
      }
      const b = this.mechBtn;
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 2 * u) * (b.r + 2 * u)) return b.id;
    }

    // v3.0 金币成长按钮
    {
      const b = this.upgradeBtn;
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 2 * u) * (b.r + 2 * u)) return b.id;
    }
    // v3.1 每日福利按钮
    {
      const b = this.dailyBtn;
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 2 * u) * (b.r + 2 * u)) return b.id;
    }

    for (const b of [this.btnAttack, this.btnJump, this.btnPlace, this.btnBreak]) {
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 8 * u) * (b.r + 8 * u)) return b.id;
    }
    for (const r of this.slots) {
      if (x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 2 && y <= r.y + r.h + 2) return r.id;
    }
    if (this.hasConsumables) {
      for (const r of this.consSlots) {
        if (x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 2 && y <= r.y + r.h + 2) return r.id;
      }
    }
    // 大招：右下角广告徽标优先级更高（叠在技能圆键上）；其余圆形区域为技能键
    for (let i = 0; i < this.ultBtns.length; i++) {
      const b = this.ultBtns[i];
      const a = this.ultAdBtns[i];
      if (a) {
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const adx = x - ax;
        const ady = y - ay;
        // 徽标绘制半径就是 0.42w，命中半径与之对齐：圆键主体留给「放技能」，不再被广告抢走
        if (adx * adx + ady * ady <= (a.w * 0.42) * (a.w * 0.42)) return a.id;
      }
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= (b.r + 9 * u) * (b.r + 9 * u)) return b.id;
    }
    if (x < this.W * 0.5 && y > this.H * 0.5) return 'joy';
    return null;
  }

  draw(d: HudData): void {
    this.W = d.w;
    this.H = d.h;
    this.u = Math.max(0.6, Math.min(2, Math.min(d.w / 720, d.h / 400)));
    this.state = d.state;
    this.overlay = d.overlay;
    this.freeT = d.freeT;
    this.safeTop = d.safeTop || 0;
    this.safeLeft = d.safeLeft || 0;
    this.mode = d.mode;
    // 没有消耗品时托盘不绘制，命中区也要同步关掉，避免点空白还在吃操作
    this.hasConsumables = d.consumables.some((it) => !!it);
    this.mechCharge = d.mech ? d.mech.charge : 0;
    this.mechCharges = d.mech ? d.mech.charges : 0;
    this.mechActive = d.mech ? d.mech.active : 0;
    this.mechCd = d.mech ? d.mech.cd : 0;
    this.wingCharge = d.wing ? d.wing.charge : 0;
    this.wingCharges = d.wing ? d.wing.charges : 0;
    this.wingActive = d.wing ? d.wing.active : 0;
    this.wingCd = d.wing ? d.wing.cd : 0;
    this.wingIndex = d.wing ? d.wing.index : 0;
    this.wingUnlocked = d.wing ? d.wing.unlocked : WING_PRESETS.map((_, i) => i < 2);
    this.wingCoins = d.wing ? d.wing.coins : 0;
    this.musicOn = d.musicOn;
    this.musicVol = d.musicVol;
    this.rewardPicked = d.rewardPicked;
    this.rewardSecond = d.rewardSecond;
    this.mapPanelOpen = d.mapPanel;
    this.layout();
    this.p.setSize(d.w, d.h);

    this.p.begin();
    if (d.state === 'loading') {
      this.drawLoading(d);
    } else if (d.state === 'menu') {
      this.drawMenu(d);
    } else if (d.overlay === 'ad') {
      if (d.adReal) {
        // 真实 wx 广告由原生层全屏覆盖：底层只渲染冻结的游戏 HUD，不画模拟广告面板
        this.drawPlaying(d);
      } else {
        // 模拟广告独占全屏：避免底层面板的文字（Label 层在 Graphics 之上）透出来
        this.drawAd(d);
      }
    } else {
      // 弹窗/暂停等模态页面：不再绘制游戏内 HUD，避免文字浮在面板上
      const modal = d.state === 'paused' || d.state === 'dead' || d.state === 'fail'
        || d.overlay === 'character' || d.overlay === 'bag' || d.overlay === 'reward'
        || d.overlay === 'upgrade' || d.overlay === 'daily' || d.overlay === 'rank' || d.overlay === 'title'
        || d.overlay === 'wing';
      if (!modal) this.drawPlaying(d);
      // 子面板与暂停/死亡/失败页互斥绘制：原来并列 if，
      // 从死亡页打开「金币成长 / 战绩榜」时两层面板文字会叠在一起
      if (d.overlay === 'character') this.drawChar(d);
      else if (d.overlay === 'bag') this.drawBag(d);
      else if (d.overlay === 'reward') this.drawReward(d);
      else if (d.overlay === 'upgrade') this.drawUpgrade(d);
      else if (d.overlay === 'daily') this.drawDaily(d);
      else if (d.overlay === 'rank') this.drawRank(d);
      else if (d.overlay === 'title') this.drawTitle(d);
      else if (d.overlay === 'wing') this.drawWing(d);
      else if (d.state === 'paused') this.drawPause(d);
      else if (d.state === 'dead') this.drawDead(d);
      else if (d.state === 'fail') this.drawFail(d);
      // 弹窗里也要能看到提示条：背包「未解锁 / 已满」、死亡页「没有复活币」等反馈原本被面板挡住
      if (modal) this.drawToasts(d);
    }
    // v4.2 点击波纹：画在所有面板之上，任何界面的点击都能看到反馈
    this.drawTapRipples(d);
    this.p.end();
    this.syncIcons();
  }

  /** 把本帧记录的图标请求同步到 Sprite 池（复用节点，多余的隐藏） */
  private syncIcons(): void {
    const list = this.p.icons;
    const n = this.p.iconCount;
    let used = 0;
    for (let i = 0; i < n; i++) {
      const r = list[i];
      const sf = this.iconFrames[r.name];
      if (!sf) continue; // 缺图直接跳过，不影响其余 HUD
      let node = this.iconNodes[used];
      let sp = this.iconSprites[used];
      if (!node) {
        node = new Node('HudIcon' + used);
        node.layer = Layers.Enum.UI_2D;
        const ut = node.addComponent(UITransform);
        ut.setAnchorPoint(0.5, 0.5);
        sp = node.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.trim = false;
        node.parent = this.iconRoot;
        this.iconNodes[used] = node;
        this.iconSprites[used] = sp;
      }
      if (!node.active) node.active = true;
      if (sp!.spriteFrame !== sf) sp!.spriteFrame = sf;
      const ut = node.getComponent(UITransform)!;
      ut.setContentSize(Math.max(1, r.w), Math.max(1, r.h));
      node.setPosition(r.x, r.y, 0);
      sp!.color = cstr(r.color, r.alpha);
      used++;
    }
    for (let i = used; i < this.iconNodes.length; i++) {
      const node = this.iconNodes[i];
      if (node && node.active) node.active = false;
    }
  }

  // ---------------- 通用部件 ----------------
  private glass(x: number, y: number, w: number, h: number, r: number): void {
    this.p.fillRR(x, y, w, h, r, 'rgba(8, 14, 22, 0.62)');
    this.p.strokeRR(x, y, w, h, r, 'rgba(255, 255, 255, 0.14)', 1);
  }

  private heart(cx: number, cy: number, s: number, color: string, alpha = 1): void {
    if (this.iconFrames['heart']) {
      this.p.iconAt('heart', cx, cy, s * 1.3, color, alpha);
      return;
    }
    this.p.circle(cx - s * 0.3, cy - s * 0.1, s * 0.34, color, alpha);
    this.p.circle(cx + s * 0.3, cy - s * 0.1, s * 0.34, color, alpha);
    this.p.poly([
      [cx - s * 0.6, cy + s * 0.04], [cx + s * 0.6, cy + s * 0.04], [cx, cy + s * 0.72],
    ], color);
  }

  private swordIcon(cx: number, cy: number, s: number, color: string, alpha = 1): void {
    this.p.save();
    this.p.translate(cx, cy);
    this.p.rotate(-Math.PI / 4);
    this.p.setAlpha(alpha);
    this.drawSwordShape(0, 0, s, color);
    this.p.restore();
  }

  /**
   * 彩色宝剑：品质色剑身（左亮右暗）+ 金色护手/柄首 + 红宝石 + 缠绳剑柄 + 深色描边。
   * 纯矢量绘制，小尺寸下依然有质感，不依赖白色单色图标。
   */
  private drawSwordShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    const hi = shadeHex(color, 1.12);
    const sh = shadeHex(color, 0.60);
    const bladeTop = cy - s * 0.52;
    const bladeBot = cy + s * 0.02;
    const bw = s * 0.095;
    // 深色描边底，保证在浅色格子里也清晰
    p.quadFill([
      [cx - bw - s * 0.028, bladeBot + s * 0.02],
      [cx + bw + s * 0.028, bladeBot + s * 0.02],
      [cx, bladeTop - s * 0.035],
    ], 'rgba(0, 0, 0, 0.45)');
    // 剑身：左半高光 / 右半阴影，形成金属立体感
    p.quadFill([[cx - bw, bladeBot], [cx, bladeBot], [cx, bladeTop]], hi);
    p.quadFill([[cx, bladeBot], [cx + bw, bladeBot], [cx, bladeTop]], sh);
    // 剑脊中线高光
    p.rect(cx - s * 0.010, bladeTop + s * 0.05, s * 0.020, (bladeBot - bladeTop) - s * 0.06, shadeHex(color, 1.45));
    // 金色护手 + 高光 + 暗金描边（收窄，避免变成横杠）
    const gw = s * 0.20;
    const gh = s * 0.075;
    const gy = cy + s * 0.02;
    p.fillRR(cx - gw, gy, gw * 2, gh, gh * 0.45, '#FFC107');
    p.fillRR(cx - gw, gy, gw * 2, gh * 0.42, gh * 0.4, '#FFE082');
    p.strokeRR(cx - gw, gy, gw * 2, gh, gh * 0.45, '#E65100', Math.max(1, s * 0.02));
    // 护手两端红宝石
    p.circle(cx - gw + s * 0.032, gy + gh * 0.5, s * 0.05, '#E53935');
    p.circle(cx + gw - s * 0.032, gy + gh * 0.5, s * 0.05, '#E53935');
    p.circle(cx - gw + s * 0.016, gy + gh * 0.34, s * 0.018, 'rgba(255, 255, 255, 0.85)');
    // 剑柄（深棕）+ 缠绳纹
    const hx = cx - s * 0.042;
    const hy = gy + gh;
    p.rect(hx, hy, s * 0.084, s * 0.22, '#6D4C41');
    p.rect(hx, hy + s * 0.045, s * 0.084, s * 0.02, '#3E2723');
    p.rect(hx, hy + s * 0.105, s * 0.084, s * 0.02, '#3E2723');
    p.rect(hx, hy + s * 0.165, s * 0.084, s * 0.02, '#3E2723');
    // 柄首金球
    p.circle(cx, hy + s * 0.265, s * 0.058, '#FFC107');
    p.circle(cx - s * 0.016, hy + s * 0.247, s * 0.021, '#FFE082');
  }

  private slotIcon(slot: SlotId, cx: number, cy: number, s: number, color: string): void {
    if (slot === 'weapon') {
      this.swordIcon(cx, cy, s, color);
    } else if (slot === 'helmet') {
      if (this.iconFrames['helmet']) { this.p.iconAt('helmet', cx, cy, s * 1.1, color); return; }
      this.p.circle(cx, cy + s * 0.08, s * 0.4, color);
      this.p.rect(cx - s * 0.5, cy + s * 0.08, s, s * 0.16, shadeHex(color, 0.75));
    } else if (slot === 'armor') {
      if (this.iconFrames['armor']) { this.p.iconAt('armor', cx, cy, s * 1.1, color); return; }
      this.p.poly([
        [cx, cy - s * 0.5], [cx + s * 0.42, cy - s * 0.26], [cx + s * 0.32, cy + s * 0.24],
        [cx, cy + s * 0.52], [cx - s * 0.32, cy + s * 0.24], [cx - s * 0.42, cy - s * 0.26],
      ], color);
    } else if (slot === 'ring') {
      if (this.iconFrames['ring']) { this.p.iconAt('ring', cx, cy, s * 1.1, color); return; }
      this.p.circleStroke(cx, cy, s * 0.32, color, s * 0.14);
      this.p.circle(cx, cy - s * 0.32, s * 0.12, '#FFFFFF');
    } else {
      if (this.iconFrames['tool']) { this.p.iconAt('tool', cx, cy, s * 1.1, color); return; }
      this.p.save();
      this.p.translate(cx, cy);
      this.p.rotate(-Math.PI / 5);
      this.p.rect(-s * 0.05, -s * 0.42, s * 0.1, s * 0.86, '#8D6E63');
      this.p.poly([[-s * 0.3, -s * 0.44], [s * 0.16, -s * 0.42], [s * 0.1, -s * 0.12], [-s * 0.22, -s * 0.1]], color);
      this.p.restore();
    }
  }

  private miniCube(cx: number, cy: number, s: number, hex: string): void {
    const top = shadeHex(hex, 1.22);
    const left = shadeHex(hex, 0.8);
    const right = shadeHex(hex, 0.58);
    const hw = s * 0.5;
    const topH = s * 0.3;
    const bodyH = s * 0.62;
    this.p.quadFill([[cx, cy - topH], [cx + hw, cy], [cx, cy + topH], [cx - hw, cy]], top);
    this.p.quadFill([[cx - hw, cy], [cx, cy + topH], [cx, cy + topH + bodyH], [cx - hw, cy + bodyH]], left);
    this.p.quadFill([[cx, cy + topH], [cx + hw, cy], [cx + hw, cy + bodyH], [cx, cy + topH + bodyH]], right);
    this.p.polyStroke(
      [[cx, cy - topH], [cx + hw, cy], [cx, cy + topH], [cx - hw, cy], [cx, cy - topH]],
      'rgba(0, 0, 0, 0.30)', 1,
    );
  }

  private roundButton(cx: number, cy: number, r: number, color: string, label: string): void {
    const u = this.u;
    this.p.setAlpha(0.92);
    this.p.circle(cx, cy, r, 'rgba(8, 14, 22, 0.55)');
    this.p.setAlpha(1);
    this.p.circleStroke(cx, cy, r, 'rgba(255, 255, 255, 0.28)', 2 * u);
    this.p.circleStroke(cx, cy, r - 3.5 * u, color, 1.5 * u, 0.9);
    const fs = Math.round(r * (label.length > 1 ? 0.58 : 0.82));
    this.p.text(label, cx, cy, {
      size: fs, color: WHITE, align: 'center', stroke: 'rgba(0,0,0,0.45)', strokeWidth: 3,
    });
  }

  private panelButton(r: Rect, label: string, color: string, size = 15): void {
    const u = this.u;
    this.p.fillRR(r.x, r.y + 3 * u, r.w, r.h, 12 * u, 'rgba(0, 0, 0, 0.35)');
    this.p.fillRR(r.x, r.y, r.w, r.h, 12 * u, color);
    this.p.fillRR(r.x, r.y, r.w, r.h * 0.5, 12 * u, 'rgba(255, 255, 255, 0.14)');
    this.p.text(label, r.x + r.w / 2, r.y + r.h / 2, {
      size: size * u, color: WHITE, align: 'center', stroke: 'rgba(0,0,0,0.25)', strokeWidth: 3,
    });
  }

  /** 统一科技风面板外壳：斜切八边形 + 双层描边 + 四角角标 + 标题分隔线 */
  private techShell(px: number, py: number, pw: number, ph: number, accent: string, headerH = 46 * this.u): void {
    const u = this.u;
    const p = this.p;
    const cut = Math.min(18 * u, Math.min(pw, ph) * 0.14);
    const mx = px + pw / 2;
    const my = py + ph / 2;
    const shell: number[][] = [
      [px + cut, py], [px + pw - cut, py], [px + pw, py + cut],
      [px + pw, py + ph - cut], [px + pw - cut, py + ph],
      [px + cut, py + ph], [px, py + ph - cut], [px, py + cut],
    ];
    const inset = shell.map(([sx, sy]: number[]) => [mx + (sx - mx) * 0.976, my + (sy - my) * 0.962]);
    p.glow(mx, py + 22 * u, pw * 0.32, accent, 0.1);
    p.poly(shell, 'rgba(8, 15, 24, 0.96)');
    p.polyStroke(inset, 'rgba(255,255,255,0.05)', 2 * u, true);
    p.setAlpha(0.85);
    p.polyStroke(shell, accent, 1.4 * u, true);
    p.setAlpha(1);
    // 四角 L 形角标（外壳外侧）
    const len = 13 * u;
    const bracket = (bx: number, by: number, dx: number, dy: number): void => {
      p.rect(dx > 0 ? bx : bx - len, by, len, 1.6 * u, accent);
      p.rect(bx, dy > 0 ? by : by - len, 1.6 * u, len, accent);
    };
    p.setAlpha(0.55);
    bracket(px - 5 * u, py - 5 * u, 1, 1);
    bracket(px + pw + 5 * u, py - 5 * u, -1, 1);
    bracket(px - 5 * u, py + ph + 5 * u, 1, -1);
    bracket(px + pw + 5 * u, py + ph + 5 * u, -1, -1);
    // 标题分隔线
    p.setAlpha(0.28);
    p.rect(px + cut + 8 * u, py + headerH, pw - 2 * cut - 16 * u, 1 * u, accent);
    p.setAlpha(1);
    // 顶部内层微光
    p.rect(px + cut + 6 * u, py + 1 * u, pw - 2 * cut - 12 * u, 2 * u, 'rgba(255,255,255,0.05)');
  }

  // ---------------- 加载页 ----------------
  private drawLoading(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    this.p.rect(0, 0, W, H, '#0b1220');
    this.p.vGrad(0, H * 0.15, W, H * 0.7, ['rgba(20, 60, 48, 0)', 'rgba(30, 96, 74, 0.45)', 'rgba(20, 60, 48, 0)'], 14);

    this.p.glow(W / 2, H * 0.34, 86 * u, PINK, 0.28);
    this.p.text('像素荒野寻宝', W / 2, H * 0.32, {
      size: 27 * u, color: WHITE, align: 'center', stroke: 'rgba(0, 0, 0, 0.35)', strokeWidth: 5,
    });
    this.p.text('P I X E L   W I L D E R N E S S', W / 2, H * 0.32 + 26 * u, {
      size: 8.5 * u, color: PINK, align: 'center',
    });

    const bw = 236 * u;
    const bh = 9 * u;
    const bx = W / 2 - bw / 2;
    const by = H * 0.55;
    this.p.text('正在生成体素地形', W / 2, by - 20 * u, { size: 12 * u, color: 'rgba(255,255,255,0.78)', align: 'center' });
    this.p.fillRR(bx, by, bw, bh, bh / 2, 'rgba(255, 255, 255, 0.14)');
    const pw = Math.max(bh, bw * Math.min(1, Math.max(0, d.progress)));
    this.p.fillRR(bx, by, pw, bh, bh / 2, GREEN);
    this.p.fillRR(bx, by, Math.max(0, pw - 6 * u), bh, bh / 2, '#7BE38A');
    this.p.text(`${Math.round(Math.min(1, Math.max(0, d.progress)) * 100)}%`, W / 2, by + 22 * u, {
      size: 12 * u, color: 'rgba(255,255,255,0.7)', align: 'center',
    });

    this.p.text('波次打怪 · 装备掉落 · 自由建造', W / 2, H - 14 * u, {
      size: 10 * u, color: 'rgba(255,255,255,0.45)', align: 'center',
    });
  }

  // ---------------- 主界面 ----------------
  private drawMenu(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    this.p.vGrad(0, 0, W, H, ['rgba(6, 12, 20, 0.93)', 'rgba(8, 22, 19, 0.74)', 'rgba(4, 10, 16, 0.95)'], 16);
    this.p.glow(W / 2, H * 0.28, 110 * u, PINK, 0.24);
    this.p.glow(W / 2, H * 0.28, 66 * u, '#7EE3C4', 0.16);

    // v4.0 背景飘落方块：主页不再是一张静止图，缓慢下落的像素颗粒让画面"活着"又不抢标题
    {
      const n = 16;
      for (let i = 0; i < n; i++) {
        const seed = i * 37.7;
        const spd = (16 + (i % 5) * 9) * u;              // 下落速度（u/s）
        const x = ((i * 0.618 + 0.11) % 1) * W;
        const y = H + 10 * u - ((d.time * spd + seed * 11) % (H + 40 * u));
        const sz = (3 + (i % 3) * 2) * u;
        const col = i % 3 === 0 ? '#F46B95' : i % 3 === 1 ? '#7EE3C4' : '#FFD54F';
        this.p.setAlpha(0.12 + (i % 4) * 0.05);
        this.p.rect(x, y, sz, sz, col);
        this.p.rect(x + sz * 0.18, y - sz * 0.34, sz * 0.6, sz * 0.6, col);
        this.p.setAlpha(1);
      }
    }

    this.p.setAlpha(0.95);
    this.miniCube(W * 0.17, H * 0.73, 30 * u, '#4CAF50');
    this.miniCube(W * 0.83, H * 0.7, 27 * u, '#F46B95');
    this.miniCube(W * 0.5, H * 0.86, 22 * u, '#FDD835');
    this.p.setAlpha(1);

    this.p.text('像素荒野寻宝', W / 2, H * 0.29, {
      size: 33 * u, color: WHITE, align: 'center', stroke: 'rgba(0, 0, 0, 0.40)', strokeWidth: 6,
    });
    this.p.text('波 次 打 怪 · 装 备 掉 落', W / 2, H * 0.29 + 30 * u, {
      size: 10 * u, color: PINK, align: 'center',
    });

    // 三个玩法标签
    const tags = ['限时波次', '怪物掉落', '装备图鉴'];
    const tw = 74 * u;
    const th = 22 * u;
    const tgap = 7 * u;
    const tx0 = W / 2 - (tags.length * tw + (tags.length - 1) * tgap) / 2;
    const ty = H * 0.415;
    for (let i = 0; i < tags.length; i++) {
      const x = tx0 + i * (tw + tgap);
      this.p.fillRR(x, ty, tw, th, th / 2, 'rgba(255, 255, 255, 0.10)');
      this.p.strokeRR(x, ty, tw, th, th / 2, 'rgba(255, 255, 255, 0.16)', 1);
      this.p.text(tags[i], x + tw / 2, ty + th / 2, {
        size: 10 * u, color: 'rgba(255,255,255,0.86)', align: 'center',
      });
    }

    // 开始按钮
    // 两个入口：机甲寻宝（寻宝模式）/ 无限挑战（斗兽场）
    const bw = 168 * u;
    const bh = 48 * u;
    const gap = 16 * u;
    const bx0 = W / 2 - (bw * 2 + gap) / 2;
    const by = H * 0.53;

    const mx = bx0;
    this.startMechBtn = { x: mx, y: by, w: bw, h: bh, id: 'startMech' };
    this.p.fillRR(mx, by + 3 * u, bw, bh, 14 * u, 'rgba(0, 0, 0, 0.35)');
    this.p.fillRR(mx, by, bw, bh, 14 * u, GREEN);
    this.p.fillRR(mx, by, bw, bh * 0.5, 14 * u, '#5BBD62');
    this.p.strokeRR(mx, by, bw, bh, 14 * u, 'rgba(255, 255, 255, 0.35)', 1.5);
    // 左侧图标：两个入口只看文字容易扫过，加个方块 / 宝剑让「探索」和「战斗」一眼分开
    this.p.setAlpha(0.92);
    this.miniCube(mx + 30 * u, by + bh / 2, 24 * u, '#E8F5E9');
    this.p.setAlpha(1);
    this.p.text('机甲寻宝', mx + bw / 2 + 12 * u, by + bh / 2, {
      size: 17 * u, color: WHITE, align: 'center', stroke: 'rgba(0, 0, 0, 0.28)', strokeWidth: 4,
    });
    this.p.text('自由探索 · 宝箱 BOSS', mx + bw / 2, by - 12 * u, {
      size: 9 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
    });

    const ex = bx0 + bw + gap;
    this.startEndlessBtn = { x: ex, y: by, w: bw, h: bh, id: 'startEndless' };
    this.p.fillRR(ex, by + 3 * u, bw, bh, 14 * u, 'rgba(0, 0, 0, 0.35)');
    this.p.fillRR(ex, by, bw, bh, 14 * u, '#FF8A3D');
    this.p.fillRR(ex, by, bw, bh * 0.5, 14 * u, '#E86A1F');
    this.p.strokeRR(ex, by, bw, bh, 14 * u, 'rgba(255, 255, 255, 0.35)', 1.5);
    this.swordIcon(ex + 30 * u, by + bh / 2, 30 * u, '#FFF3E0', 1);
    this.p.text('无限挑战', ex + bw / 2 + 12 * u, by + bh / 2, {
      size: 17 * u, color: WHITE, align: 'center', stroke: 'rgba(0, 0, 0, 0.28)', strokeWidth: 4,
    });
    this.p.text('百波生存 · 越战越强', ex + bw / 2, by - 12 * u, {
      size: 9 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
    });

    // 区块载入行常显；FPS 只在性能监控开启时显示，避免菜单一上来就像调试界面
    const menuLine = d.perfOn
      ? `已载入 ${d.chunks} 个区块   ·   FPS ${d.fps}`
      : `已载入 ${d.chunks} 个区块 · 击杀怪物必掉落装备`;
    this.p.text(menuLine, W / 2, H * 0.74, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.40)', align: 'center',
    });
    // 键位提示按平台切换：触屏设备上看不到「WASD / 左键」这类文案
    const touchOnly = typeof (globalThis as any).wx !== 'undefined';
    this.p.text(touchOnly
      ? '左侧摇杆移动 · 右侧按键攻击 · 长按「放置」连放'
      : 'WASD 移动 · F 攻击 · 空格跳跃 · 左键放置 · 右键破坏', W / 2, H - 14 * u, {
      size: 9 * u, color: 'rgba(255,255,255,0.38)', align: 'center',
    });
  }

  /** 主页地图选择面板 */
  private drawMapPanel(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    this.p.rect(0, 0, W, H, 'rgba(0, 0, 0, 0.72)');

    const pw = 560 * u;
    const ph = 210 * u;
    const px = W / 2 - pw / 2;
    const py = H / 2 - ph / 2;
    this.p.fillRR(px, py, pw, ph, 14 * u, 'rgba(14, 20, 28, 0.97)');
    this.p.strokeRR(px, py, pw, ph, 14 * u, 'rgba(255, 255, 255, 0.2)', 1.5);

    this.p.text('选择寻宝地图', W / 2, py + 24 * u, {
      size: 16 * u, color: WHITE, align: 'center', stroke: 'rgba(0,0,0,0.3)', strokeWidth: 4,
    });
    this.p.text('在对应地图累计开启 10 个宝箱可解锁下一张', W / 2, py + 42 * u, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
    });

    // 关闭按钮
    const cs = 26 * u;
    this.mapCloseBtn = { x: px + pw - cs - 8 * u, y: py + 8 * u, w: cs, h: cs, id: 'mapClose' };
    this.p.fillRR(this.mapCloseBtn.x, this.mapCloseBtn.y, cs, cs, cs / 2, 'rgba(255,255,255,0.12)');
    this.p.text('✕', this.mapCloseBtn.x + cs / 2, this.mapCloseBtn.y + cs / 2, {
      size: 13 * u, color: 'rgba(255,255,255,0.85)', align: 'center',
    });

    // 三张卡片横排
    const cw = 160 * u;
    const ch = 128 * u;
    const gap = 18 * u;
    const total = cw * 3 + gap * 2;
    const cx0 = W / 2 - total / 2;
    const cy0 = py + 62 * u;
    this.mapCards = [];
    for (let i = 0; i < d.maps.length; i++) {
      const m = d.maps[i];
      const x = cx0 + i * (cw + gap);
      this.mapCards.push({ x, y: cy0, w: cw, h: ch, id: `mapCard${i}` });

      const bg = !m.unlocked ? 'rgba(40, 44, 52, 0.85)'
        : m.selected ? 'rgba(46, 90, 40, 0.9)'
        : 'rgba(20, 30, 40, 0.85)';
      this.p.fillRR(x, cy0, cw, ch, 12 * u, bg);
      this.p.strokeRR(x, cy0, cw, ch, 12 * u,
        m.selected ? '#7BE38A' : m.unlocked ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.10)',
        m.selected ? 2 * u : 1);

      // v4.1 卡片顶部地形缩略图：不用进图就能看出草原 / 荒漠 / 冰原
      this.drawMapThumb(x + 4 * u, cy0 + 4 * u, cw - 8 * u, 36 * u, m.id);
      this.p.text(m.icon, x + cw - 18 * u, cy0 + 18 * u, { size: 15 * u, color: WHITE, align: 'center' });
      this.p.text(m.name, x + cw / 2, cy0 + 54 * u, {
        size: 14 * u, color: m.unlocked ? WHITE : 'rgba(255,255,255,0.45)', align: 'center',
      });
      this.p.text(m.desc, x + cw / 2, cy0 + 72 * u, {
        size: 9 * u, color: m.unlocked ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.35)', align: 'center', maxWidth: cw - 12 * u,
      });

      // 底部状态
      if (!m.unlocked) {
        this.p.text('🔒 看广告解锁', x + cw / 2, cy0 + ch - 22 * u, {
          size: 10.5 * u, color: '#FFD54F', align: 'center',
        });
        this.p.text(m.lockText, x + cw / 2, cy0 + ch - 10 * u, {
          size: 8.5 * u, color: 'rgba(255,255,255,0.45)', align: 'center',
        });
      } else if (m.selected) {
        this.p.text('✓ 当前地图', x + cw / 2, cy0 + ch - 14 * u, {
          size: 10 * u, color: '#7BE38A', align: 'center',
        });
      } else {
        this.p.text('点击前往', x + cw / 2, cy0 + ch - 14 * u, {
          size: 10 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
        });
      }
    }
  }

  // ---------------- 游戏内 HUD ----------------
  private drawPlaying(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    // 顶部半透明渐变（压住顶部 HUD 区域）
    this.p.vGrad(0, 0, W, 50 * u, ['rgba(0, 0, 0, 0.42)', 'rgba(0, 0, 0, 0)'], 8);
    // 底部半透明渐变（压住按钮 / 快捷栏区域）
    this.p.vGrad(0, H - 100 * u, W, 100 * u, ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.38)'], 8);

    // 准星：外圈 + 中心点 + 四向刻度 + 呼吸光
    const cx = W / 2;
    const cy = H / 2;
    const len = 8 * u;
    const gap = 5 * u;
    const breathe = 0.75 + Math.sin(d.time * 2.4) * 0.25;
    // v4.2 准星随锁定变色：锁 BOSS 金色 / 普通怪橙色 / 无锁定白色，瞄没瞄上一眼就知道
    const lock = d.targetLock;
    const crossCol = lock ? (lock.boss ? '#FFD54F' : '#FF8A65') : '#FFFFFF';
    this.p.glow(cx, cy, 11 * u, lock ? crossCol : '#9BE7FF', 0.16 * breathe + (lock ? 0.08 : 0));
    // v4.2 准星垫一层深色描边：天空 / 雪地这类亮背景上纯白准星会糊掉，加暗边后始终清晰
    this.p.setAlpha(0.55);
    const co = 1.8 * u;
    this.p.circleStroke(cx, cy, gap + 1.5 * u, 'rgba(0,0,0,0.9)', 3.2 * u);
    this.p.rect(cx - gap - len, cy - co, len, co * 2, 'rgba(0,0,0,0.9)');
    this.p.rect(cx + gap, cy - co, len, co * 2, 'rgba(0,0,0,0.9)');
    this.p.rect(cx - co, cy - gap - len, co * 2, len, 'rgba(0,0,0,0.9)');
    this.p.rect(cx - co, cy + gap, co * 2, len, 'rgba(0,0,0,0.9)');
    this.p.setAlpha(0.92);
    this.p.circleStroke(cx, cy, gap + 1.5 * u, lock ? crossCol : 'rgba(255,255,255,0.75)', 1 * u);
    this.p.circle(cx, cy, 1.4 * u, crossCol);
    this.p.rect(cx - gap - len, cy - 1 * u, len, 2 * u, crossCol);
    this.p.rect(cx + gap, cy - 1 * u, len, 2 * u, crossCol);
    this.p.rect(cx - 1 * u, cy - gap - len, 2 * u, len, crossCol);
    this.p.rect(cx - 1 * u, cy + gap, 2 * u, len, crossCol);
    this.p.setAlpha(1);

    // 攻击挥砍弧光
    if (d.swing > 0.01) {
      this.p.ellStroke(cx, cy, 24 * u, 24 * u, 0, '#FFFFFF', 3 * u, d.swing * 0.8, -2.4, -0.4, false);
    }
    // v4.1 命中反馈 + 目标锁定（都贴着准星，不改动原有准星造型）
    this.drawHitMark(d);
    this.drawTargetLock(d);

    this.drawHearts(d);
    this.drawWaveBar(d);
    this.drawCompass(d);
    this.drawHotbar(d);
    this.drawConsumables(d);
    this.drawUltButtons(d);
    this.drawJoystick(d);
    this.drawButtons(d);
    this.drawButtonLabels(d);
    this.drawPauseButton();
    this.drawCharButton();
    this.drawBagButton();
    this.drawViewButton(d);
    this.drawMusicButton(d);
    this.drawShareButton(d);
    this.drawLegendButton(d);
    this.drawMechButton(d);
    this.drawWingButton(d);
    this.drawUpgradeButton(d);
    this.drawDailyButton(d);
    this.drawChestHint(d);
    this.drawChestArrow(d);
    this.drawBossArrows(d);
    this.drawDmgTexts(d);
    this.drawStatusIcons(d);
    this.drawMobNames(d);
    this.drawArenaBossBar(d);
    this.drawCoinPanel(d);
    this.drawSummonBtn(d);
    this.drawCoinFlies(d);
    this.drawMechBar(d);
    this.drawWingBar(d);
    this.drawLootFeed(d);
    this.drawToasts(d);
    this.drawNextWaveBtn(d); // 自由时间按钮绘制在提示条之上，保证可点区域不被遮挡

    // 选中方块名（淡出）
    if (d.blockNameAlpha > 0.01 && d.blockName) {
      this.p.setAlpha(d.blockNameAlpha);
      const ty = H - 78 * u;
      this.p.text(d.blockName, W / 2, ty, {
        size: 12 * u, color: '#ffffff', align: 'center', stroke: 'rgba(0,0,0,0.55)', strokeWidth: 4,
      });
      this.p.setAlpha(1);
    }

    // 波次横幅（通关/来袭）：金色渐变 + 光晕
    if (d.bannerAlpha > 0.01 && d.banner) {
      const gold = '#FFD54F';
      const by = H * 0.30;
      this.p.setAlpha(Math.min(1, d.bannerAlpha));
      this.p.glow(W / 2, by, 92 * u, gold, 0.22);
      this.p.glow(W / 2, by, 48 * u, '#FFFFFF', 0.10);
      this.p.text(d.banner, W / 2, by, {
        size: 19 * u, color: gold, align: 'center', stroke: 'rgba(80,44,0,0.72)', strokeWidth: 6,
      });
      if (d.bannerSub) {
        this.p.text(d.bannerSub, W / 2, by + 19 * u, {
          size: 9 * u, color: 'rgba(255,255,255,0.86)', align: 'center', regular: true,
        });
      }
      this.p.setAlpha(1);
    }

    // 新手提示（横屏屏高只有 400u，压矮到 24u 并上移到 banner 下方）
    // 大标题（展翼/波次来袭/BOSS 登场）显示期间让位，避免两段文字压在一起
    if (d.hintAlpha > 0.01 && d.bannerAlpha <= 0.01 && !(d.lootFeed && d.lootFeed.length)) {
      this.p.setAlpha(d.hintAlpha);
      // 顶部模式条只占 34u，提示条放到右上按钮行（52~88u）与新手标签（94u 一带）之下
      const hy = 100 * u + this.safeTop;
      // 底板宽度按文案长度自适应：长句（新手引导）不再被 236u 固定宽度挤压换行重叠
      const hintStr = d.hintText || '「攻」击杀怪物 · 清空怪物进入下一波';
      const barW = Math.min(W - 24 * u, Math.max(180 * u, hintStr.length * 9.8 * u + 22 * u));
      const barX = W / 2 - barW / 2;
      this.p.fillRR(barX, hy, barW, 24 * u, 12 * u, 'rgba(8, 14, 22, 0.62)');
      this.p.strokeRR(barX, hy, barW, 24 * u, 12 * u, 'rgba(255, 255, 255, 0.16)', 1);
      this.p.text(hintStr, W / 2, hy + 12 * u, {
        size: 9.5 * u, color: 'rgba(255,255,255,0.88)', align: 'center',
      });
      this.p.setAlpha(1);
    }

    // 受击红闪（v4.2 分级）：伤害越重红得越深；重击再压一层白色边缘闪，痛感有层次
    if (d.hurt > 0.01) {
      const power = Math.max(0.25, Math.min(1, d.hurtPower === undefined ? 0.6 : d.hurtPower));
      const a = Math.min(0.62, d.hurt * (0.16 + power * 0.34));
      this.p.rect(0, 0, W, H, `rgba(229, 57, 53, ${a.toFixed(3)})`);
      if (power > 0.55) {
        const wa = (power - 0.55) / 0.45 * d.hurt * 0.5;
        const wcol = `rgba(255,255,255,${wa.toFixed(3)})`;
        const zero = 'rgba(255,255,255,0)';
        const band = 26 * u;
        this.p.vGrad(0, 0, W, band, [wcol, zero], 5);
        this.p.vGrad(0, H - band, W, band, [zero, wcol], 5);
        this.p.hGrad(0, 0, band, H, [wcol, zero], 5);
        this.p.hGrad(W - band, 0, band, H, [zero, wcol], 5);
      }
    }

    // 低血呼吸红晕 / 受击方向弧 / 连杀浮层 / 波次结算（战斗反馈层）
    this.drawCombatFeedback(d);

    // 大招全屏演出（盖在受击红闪之上）
    if (d.ultFx) this.drawUltFx(d.ultFx);

    // 换图过场遮罩（盖住区块重建成型的瞬间）
    if (d.mapSwitching) this.drawMapSwitching(d.mapSwitching);

    // 性能监控面板（最上层，避免被其他 HUD 覆盖）
    this.drawPerfPanel(d);
  }

  /** 性能监控面板：FPS / 帧耗时 / 区块 / 怪物 / 粒子（暂停面板开关，状态持久化） */
  private drawPerfPanel(d: HudData): void {
    const pf = d.perf;
    if (!pf || d.state !== 'playing' || d.overlay !== 'none') return;
    const u = this.u;
    const p = this.p;
    const w = 126 * u;
    const h = 58 * u;
    const x = 10 * u;
    const y = 150 * u + this.safeTop;
    p.fillRR(x, y, w, h, 7 * u, 'rgba(4, 10, 16, 0.66)');
    p.strokeRR(x, y, w, h, 7 * u, 'rgba(77,208,225,0.30)', 1);
    const col = pf.fps >= 45 ? '#7BE38A' : pf.fps >= 30 ? '#FFD54F' : '#FF7043';
    p.text(`FPS ${pf.fps}`, x + 8 * u, y + 10 * u, {
      size: 10 * u, color: col, align: 'left', stroke: 'rgba(0,0,0,0.5)', strokeWidth: 2,
    });
    p.text(`${pf.frameMs.toFixed(1)}ms`, x + w - 8 * u, y + 10 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.6)', align: 'right', regular: true,
    });
    p.rect(x + 8 * u, y + 18 * u, w - 16 * u, 0.8 * u, 'rgba(255,255,255,0.10)');
    p.text(`区块 ${pf.chunks}`, x + 8 * u, y + 27 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.62)', align: 'left', regular: true,
    });
    p.text(`怪 ${pf.mobs}`, x + w - 8 * u, y + 27 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.62)', align: 'right', regular: true,
    });
    p.text(`粒子 ${pf.fx}`, x + 8 * u, y + 40 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.62)', align: 'left', regular: true,
    });
    p.text(pf.fps < 30 ? '掉帧' : '流畅', x + w - 8 * u, y + 40 * u, {
      size: 8 * u, color: col, align: 'right', regular: true,
    });
  }

  /** v2.5 左下大招三连：充能环 + 图标 + 右下角广告小徽标（键旁不写字） */
  private drawUltButtons(d: HudData): void {
    const u = this.u;
    for (let i = 0; i < this.ultBtns.length; i++) {
      const b = this.ultBtns[i];
      const s = d.ults[i];
      if (!s) continue;
      const ready = s.charge >= 100 || s.charges > 0;
      const pulse = 0.5 + 0.5 * Math.sin(d.time * 4.2 + i * 1.7);
      // 底光
      if (ready) {
        this.p.glow(b.x, b.y, b.r * 1.9, s.color, 0.14 + 0.14 * pulse);
      }
      this.p.circle(b.x, b.y, b.r, 'rgba(8, 14, 22, 0.72)');
      this.p.circleStroke(b.x, b.y, b.r, ready ? s.color : 'rgba(255,255,255,0.18)', 1.2 * u);
      // 充能环
      this.p.circleStroke(b.x, b.y, b.r - 2.6 * u, 'rgba(255,255,255,0.10)', 3 * u);
      const ratio = Math.min(1, s.charge / 100);
      if (ratio > 0.005) {
        this.p.ellStroke(
          b.x, b.y, b.r - 2.6 * u, b.r - 2.6 * u, 0, s.color, 3 * u,
          ready ? 0.95 : 0.85, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio, false,
        );
      }
      // 圆内：华丽矢量图标 + 冷却 / 充能百分比（图标上移 1u，给底部数字让出独立一行）
      this.drawUltIcon(s.id, b.x, b.y - 4.5 * u, b.r * 0.58, s.color, ready, d.time);
      // v4.2 就绪流光：可释放时外圈一道缓慢旋转的弧，三个大招谁亮了一眼就分得清
      if (ready && s.cd <= 0) {
        const a0 = d.time * 1.6 + i * 2.1;
        this.p.ellStroke(b.x, b.y, b.r + 3 * u, b.r + 3 * u, 0, s.color, 2 * u, 0.9, a0, a0 + 1.1, false);
        this.p.ellStroke(b.x, b.y, b.r + 3 * u, b.r + 3 * u, 0, '#FFFFFF', 1 * u, 0.35, a0 + 1.3, a0 + 1.8, false);
      }
      if (s.cd > 0) {
        this.p.text(`${s.cd.toFixed(1)}`, b.x, b.y + 12 * u, {
          size: 7.5 * u, color: '#FFFFFF', align: 'center', stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
        });
      } else if (!ready) {
        this.p.text(`${Math.floor(s.charge)}%`, b.x, b.y + 12.5 * u, {
          size: 7.5 * u, color: 'rgba(255,255,255,0.85)', align: 'center',
          stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
        });
      }
      // 已有广告次数：左上角小徽标
      if (s.charges > 0) {
        this.p.circle(b.x - b.r * 0.82, b.y - b.r * 0.82, 7 * u, s.color);
        this.p.text(`${s.charges}`, b.x - b.r * 0.82, b.y - b.r * 0.82 + 0.5 * u, {
          size: 8 * u, color: '#22160A', align: 'center',
        });
      }
      // 右下角广告小徽标：只有播放三角，不写字
      const a = this.ultAdBtns[i];
      if (a) {
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const hot = 0.5 + 0.5 * Math.sin(d.time * 3 + i);
        const rr = a.w * 0.42;
        this.p.circle(ax, ay + 1.5 * u, rr, 'rgba(0,0,0,0.35)');
        this.p.circle(ax, ay, rr, `rgba(255, 193, 7, ${(0.24 + 0.12 * hot).toFixed(3)})`);
        this.p.circleStroke(ax, ay, rr, 'rgba(255, 213, 79, 0.85)', 1);
        this.p.text('▶', ax + 0.5 * u, ay + 0.7 * u, {
          size: 7 * u, color: '#FFF3C4', align: 'center',
        });
      }
    }
  }

  /** 大招矢量图标：陨石火球 / 雷霆闪电 / 冰晶雪花（替代字符图标） */
  private drawUltIcon(id: string, x: number, y: number, r: number, color: string, bright: boolean, t: number): void {
    const p = this.p;
    const lw = (k: number) => Math.max(1, r * k);
    // 背光 + 旋转外弧
    p.glow(x, y, r * 1.25, color, bright ? 0.34 : 0.18);
    const rot = t * 0.8;
    p.ellStroke(x, y, r * 1.32, r * 1.32, 0, color, lw(0.08), bright ? 0.6 : 0.3, rot, rot + 1.9, false);
    p.ellStroke(x, y, r * 1.32, r * 1.32, 0, '#FFFFFF', lw(0.05), bright ? 0.5 : 0.2, rot + Math.PI, rot + Math.PI + 1.2, false);

    if (id === 'meteor') {
      if (this.iconFrames['fire']) {
        p.iconAt('fire', x, y, r * 1.6, '#FF6D3A');
        return;
      }
      // 火焰尾迹（朝左下，随时间抖动）
      const fl = 0.85 + 0.15 * Math.sin(t * 9);
      p.poly([
        [x - 0.1 * r, y + 0.05 * r],
        [x - 1.35 * r * fl, y + 0.9 * r],
        [x - 0.55 * r, y + 0.3 * r],
        [x - 1.2 * r * fl, y + 0.08 * r],
        [x - 0.5 * r, y - 0.3 * r],
      ], '#FF6D3A');
      p.poly([
        [x - 0.1 * r, y],
        [x - 0.95 * r * fl, y + 0.62 * r],
        [x - 0.4 * r, y + 0.16 * r],
        [x - 0.85 * r * fl, y - 0.06 * r],
      ], '#FFB03A');
      // 熔岩球体（四层由深到亮）
      const bx = x + 0.12 * r;
      const by = y - 0.12 * r;
      p.circle(bx, by, r * 0.84, '#A6290A');
      p.circle(bx, by, r * 0.7, '#F4511E');
      p.circle(bx - 0.06 * r, by - 0.06 * r, r * 0.5, '#FFA726');
      p.circle(bx - 0.1 * r, by - 0.12 * r, r * 0.28, '#FFF59D');
      p.circle(bx - 0.12 * r, by - 0.16 * r, r * 0.13, '#FFFFFF');
      // 环绕火星
      for (let i = 0; i < 4; i++) {
        const a2 = t * 2.2 + i * Math.PI * 0.5;
        const rd = r * (1.0 + 0.14 * Math.sin(t * 5 + i));
        p.circle(x + Math.cos(a2) * rd, y + Math.sin(a2) * rd * 0.8, lw(0.12), i % 2 ? '#FFE082' : '#FF7043');
      }
    } else if (id === 'thunder') {
      if (this.iconFrames['lightning']) {
        p.iconAt('lightning', x, y, r * 1.6, '#FFD54F');
        return;
      }
      // 三层闪电（外橙光 → 黄色 → 白色芯）+ 两侧电弧
      const flick = 0.72 + 0.28 * Math.abs(Math.sin(t * 12));
      const shape = [
        [0.1, -0.95], [-0.44, 0.0], [-0.04, 0.0], [-0.3, 0.95], [0.5, -0.14], [0.07, -0.14],
      ];
      const scale = (k: number) => shape.map(([px, py]) => [x + px * r * k, y + py * r * k]);
      p.poly(scale(1.14), `rgba(255, 143, 0, ${(0.6 * flick).toFixed(3)})`);
      p.poly(scale(1.0), '#FFB300');
      p.poly(scale(0.8), bright ? '#FFEB3B' : '#FFD54F');
      p.poly(scale(0.46), '#FFFFFF');
      p.polyStroke([
        [x - r * 1.15, y - r * 0.62], [x - r * 0.85, y - r * 0.28], [x - r * 1.05, y + r * 0.05],
      ], color, lw(0.09), false);
      p.polyStroke([
        [x + r * 1.15, y - r * 0.15], [x + r * 0.9, y + r * 0.18], [x + r * 1.08, y + r * 0.5],
      ], color, lw(0.09), false);
    } else {
      if (this.iconFrames['ice']) {
        p.iconAt('ice', x, y, r * 1.6, '#4FC3F7');
        return;
      }
      // 冰晶雪花：六臂 + 枝杈 + 尖端亮点 + 中心六边形晶体
      const spin = t * 0.45;
      for (let i = 0; i < 6; i++) {
        const a2 = spin + (i * Math.PI) / 3;
        const ex = x + Math.cos(a2) * r;
        const ey = y + Math.sin(a2) * r;
        p.polyStroke([[x, y], [ex, ey]], '#4FC3F7', lw(0.16), false);
        p.polyStroke([[x, y], [ex, ey]], '#E1F5FE', lw(0.07), false);
        for (const f of [0.52, 0.78]) {
          const bx2 = x + Math.cos(a2) * r * f;
          const by2 = y + Math.sin(a2) * r * f;
          for (const sgn of [-1, 1]) {
            const ba = a2 + sgn * 0.58;
            p.polyStroke([
              [bx2, by2],
              [bx2 + Math.cos(ba) * r * 0.24, by2 + Math.sin(ba) * r * 0.24],
            ], '#B3E5FC', lw(0.09), false);
          }
        }
        p.circle(ex, ey, lw(0.1), '#FFFFFF');
      }
      const hex: number[][] = [];
      const hex2: number[][] = [];
      for (let i = 0; i < 6; i++) {
        const a2 = spin + (i * Math.PI) / 3;
        hex.push([x + Math.cos(a2) * r * 0.32, y + Math.sin(a2) * r * 0.32]);
        hex2.push([x + Math.cos(a2) * r * 0.2, y + Math.sin(a2) * r * 0.2]);
      }
      p.poly(hex, '#29B6F6');
      p.poly(hex2, '#E1F5FE');
      p.circle(x, y, lw(0.09), '#FFFFFF');
    }
  }

  /** 大招释放演出：白闪 + 暗角 + 双层光芒 + 符文环 + 速度线 + 技能专属元素 + 技能名 */
  private drawUltFx(fx: { id: string; name: string; color: string; t: number; total: number }): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const cx = W / 2;
    const cy = H / 2;
    const total = Math.max(0.001, fx.total);
    const t = Math.max(0, fx.t);
    const p = 1 - t / total;         // 演出进度 0 → 1
    const a = t / total;             // 总体透明 1 → 0
    const col = fx.color;
    const keep = Math.min(1, a * 1.5);
    const rot = p * Math.PI * 1.2;
    const flash = Math.max(0, 1 - p / 0.13);
    // 确定性的伪随机（避免每帧跳动）
    const rnd = (i: number, s: number) => {
      const v = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453;
      return v - Math.floor(v);
    };

    // ---- 1. 全屏染色 + 上下暗角 ----
    this.p.setAlpha(0.26 * keep);
    this.p.rect(0, 0, W, H, col);
    this.p.setAlpha(0.4 * keep);
    this.p.vGrad(0, 0, W, H * 0.32, ['rgba(0,0,0,0.9)', 'rgba(0,0,0,0)'], 7);
    this.p.vGrad(0, H * 0.68, W, H * 0.32, ['rgba(0,0,0,0)', 'rgba(0,0,0,0.9)'], 7);

    // ---- 2. 双层旋转光芒 ----
    const rayLen = (0.45 + p * 1.25) * W;
    for (let layer = 0; layer < 2; layer++) {
      const n = layer === 0 ? 18 : 9;
      const spin = rot * (layer === 0 ? 1 : -0.62);
      const spread = layer === 0 ? 0.034 : 0.068;
      const l = rayLen * (layer === 0 ? 1 : 0.7);
      this.p.setAlpha((layer === 0 ? 0.18 : 0.26) * keep);
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2 + spin;
        this.p.poly([
          [cx, cy],
          [cx + Math.cos(ang - spread) * l, cy + Math.sin(ang - spread) * l * 0.6],
          [cx + Math.cos(ang) * l * 1.07, cy + Math.sin(ang) * l * 0.64],
          [cx + Math.cos(ang + spread) * l, cy + Math.sin(ang + spread) * l * 0.6],
        ], layer === 0 ? col : '#FFFFFF');
      }
    }

    // ---- 3. 双层旋转符文环（虚线弧段）----
    const runeRing = (radius: number, count: number, spin: number, color: string, alpha: number) => {
      this.p.setAlpha(alpha);
      const arc = (Math.PI * 2) / count * 0.6;
      for (let i = 0; i < count; i++) {
        const a0 = (i / count) * Math.PI * 2 + spin;
        this.p.ellStroke(cx, cy, radius, radius * 0.6, 0, color, Math.max(1, 2 * u * a), 1, a0, a0 + arc, false);
      }
    };
    runeRing((0.2 + p * 0.34) * W, 24, rot * 0.8, col, 0.55 * keep);
    runeRing((0.13 + p * 0.24) * W, 16, -rot * 1.1, '#FFFFFF', 0.32 * keep);

    // ---- 4. 四向星爆（冲击中心）----
    const burst = Math.max(0, 1 - p / 0.4);
    if (burst > 0.01) {
      const sr = (26 + 96 * p) * u;
      const sw = sr * 0.16;
      this.p.setAlpha(burst * 0.85);
      this.p.poly([
        [cx, cy - sr], [cx + sw, cy - sw], [cx + sr, cy], [cx + sw, cy + sw],
        [cx, cy + sr], [cx - sw, cy + sw], [cx - sr, cy], [cx - sw, cy - sw],
      ], '#FFFFFF');
      this.p.poly([
        [cx, cy - sr * 0.62], [cx + sw * 0.6, cy], [cx, cy + sr * 0.62], [cx - sw * 0.6, cy],
      ], col);
    }

    // ---- 5. 飞散速度线 ----
    this.p.setAlpha(0.5 * keep);
    for (let i = 0; i < 22; i++) {
      const ang = rnd(i, 1) * Math.PI * 2;
      const r0 = (0.1 + p * 0.85 * (0.6 + rnd(i, 2) * 0.6)) * W;
      const len = (14 + 34 * rnd(i, 3)) * u;
      this.p.polyStroke([
        [cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0 * 0.6],
        [cx + Math.cos(ang) * (r0 + len), cy + Math.sin(ang) * (r0 + len) * 0.6],
      ], '#FFFFFF', Math.max(1, 1.6 * u * a), false);
    }

    // ---- 6. 技能专属元素 ----
    if (fx.id === 'meteor') {
      // 四道拖尾火球俯冲 + 中心熔岩闪光
      for (let i = 0; i < 4; i++) {
        const k = Math.max(0, Math.min(1, (p - i * 0.05) / 0.5));
        if (k <= 0 || k >= 1) continue;
        const sx = W * (0.16 + rnd(i, 4) * 0.68);
        const tx = cx + (rnd(i, 5) - 0.5) * W * 0.52;
        const ty = cy + (rnd(i, 6) - 0.4) * H * 0.22;
        const x = sx + (tx - sx) * k;
        const y = -30 * u + (ty + 30 * u) * k * k;
        const tail = 52 * u;
        this.p.setAlpha(0.55 * keep);
        this.p.poly([
          [x, y], [x - tail * 0.34, y - tail], [x + tail * 0.16, y - tail * 0.86],
        ], '#FFB300');
        this.p.setAlpha(0.7 * keep);
        this.p.glow(x, y, 16 * u, '#FF7043', 0.5);
        this.p.circle(x, y, 5.5 * u, '#FFE082');
        this.p.circle(x, y, 3 * u, '#FFFFFF');
      }
      this.p.setAlpha(Math.max(0, Math.min(1, (0.55 - p) * 2)) * 0.7);
      if (p < 0.55) this.p.glow(cx, cy, 60 * u, '#FF7043', 0.55);
    } else if (fx.id === 'thunder') {
      // 三道折线闪电（彩色粗描 + 白色细芯，带闪烁）+ 横向扫光
      for (let i = 0; i < 3; i++) {
        const topX = cx + (rnd(i, 7) - 0.5) * W * 0.62;
        const pts: number[][] = [[topX, -6 * u]];
        const segs = 6;
        for (let s = 1; s <= segs; s++) {
          const yy = H * 0.6 * (s / segs);
          const xx = topX + (cx - topX) * (s / segs) + (rnd(i * 10 + s, 8) - 0.5) * 40 * u;
          pts.push([xx, yy]);
        }
        const flick = 0.45 + 0.55 * Math.abs(Math.sin(p * 34 + i * 2.1));
        this.p.setAlpha(Math.min(0.9, flick * keep));
        this.p.polyStroke(pts, col, Math.max(1, 6 * u * a), false);
        this.p.setAlpha(Math.min(1, flick * keep));
        this.p.polyStroke(pts, '#FFFFFF', Math.max(1, 2 * u * a), false);
      }
      // 横向扫光带
      const sy = H * (0.1 + p * 0.9);
      this.p.setAlpha(0.32 * keep);
      this.p.vGrad(0, sy - 7 * u, W, 14 * u, ['rgba(255,255,255,0)', '#FFFFFF', 'rgba(255,255,255,0)'], 6);
    } else if (fx.id === 'frost') {
      // 六芒雪花 + 枝杈 + 外圈冰晶
      const snowR = (0.16 + p * 0.42) * W;
      this.p.setAlpha(0.8 * keep);
      for (let i = 0; i < 6; i++) {
        const ang = rot * 0.55 + (i / 6) * Math.PI * 2;
        const ex = cx + Math.cos(ang) * snowR;
        const ey = cy + Math.sin(ang) * snowR * 0.62;
        this.p.polyStroke([[cx, cy], [ex, ey]], '#E1F5FE', Math.max(1, 2.8 * u * a), false);
        for (const f of [0.5, 0.76]) {
          const bx = cx + Math.cos(ang) * snowR * f;
          const by = cy + Math.sin(ang) * snowR * 0.62 * f;
          for (const sgn of [-1, 1]) {
            const ba = ang + sgn * 0.62;
            this.p.polyStroke([
              [bx, by],
              [bx + Math.cos(ba) * snowR * 0.17, by + Math.sin(ba) * snowR * 0.17 * 0.62],
            ], '#B3E5FC', Math.max(1, 1.8 * u * a), false);
          }
        }
      }
      this.p.setAlpha(0.55 * keep);
      for (let i = 0; i < 14; i++) {
        const ang = rnd(i, 9) * Math.PI * 2;
        const r0 = (0.24 + p * 0.4) * W;
        const x = cx + Math.cos(ang) * r0;
        const y = cy + Math.sin(ang) * r0 * 0.62;
        this.p.star(x, y, (3 + 4 * rnd(i, 10)) * u, '#FFFFFF', rnd(i, 11) * 3);
      }
    }

    // ---- 7. 扩散冲击环 ----
    if (p < 0.88) {
      const rr = (0.1 + p * 0.92) * W * 0.62;
      this.p.setAlpha((1 - p / 0.88) * 0.9);
      this.p.circleStroke(cx, cy, rr, col, Math.max(1, 7 * u * a));
      this.p.circleStroke(cx, cy, rr * 0.86, '#FFFFFF', Math.max(1, 3 * u * a), 0.7);
    }

    // ---- 8. 起手白闪 ----
    if (flash > 0.01) {
      this.p.setAlpha(flash * 0.8);
      this.p.rect(0, 0, W, H, '#FFFFFF');
    }

    // ---- 9. 技能名（多层描边 + 英文副标题）----
    const en = fx.id === 'meteor' ? 'METEOR RAIN' : fx.id === 'thunder' ? 'THUNDER STORM' : 'FROST NOVA';
    const pop = Math.min(1, p / 0.22);
    const size = (24 + 9 * (1 - pop)) * u;
    const ny = cy + 56 * u - 10 * u * pop;
    this.p.setAlpha(Math.min(1, a * 2.4));
    this.p.text(fx.name, cx, ny + 2.5 * u, {
      size, color: 'rgba(0,0,0,0.55)', align: 'center', stroke: 'rgba(0,0,0,0.55)', strokeWidth: 10,
    });
    this.p.text(fx.name, cx, ny, {
      size, color: '#FFFFFF', align: 'center', stroke: col, strokeWidth: 8,
    });
    // 分隔线
    const lw2 = 74 * u * pop;
    this.p.setAlpha(Math.min(1, a * 2) * 0.85);
    this.p.rect(cx - lw2, ny + 17 * u, lw2 * 2, Math.max(1, 1.4 * u), col);
    this.p.text(en, cx, ny + 26 * u, {
      size: 8.5 * u, color: col, align: 'center', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 3,
    });
    this.p.setAlpha(1);
  }

  /** 换图过场：全屏压暗 + 地图名 + 进度条 */
  private drawMapSwitching(s: { icon: string; name: string; progress: number }): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    this.p.rect(0, 0, W, H, 'rgba(8, 12, 18, 0.72)');
    const cy = H / 2;
    this.p.text(`${s.icon} 正在前往「${s.name}」`, W / 2, cy + 14 * u, {
      size: 18 * u, color: '#E8F5E9', align: 'center', stroke: 'rgba(0,0,0,0.5)', strokeWidth: 4,
    });
    // v4.1 切换过场缩略图：进度条上方先看到目标地图的地貌配色
    this.drawMapThumb(W / 2 - 26 * u, cy + 26 * u, 52 * u, 32 * u, s.id);
    const bw = 220 * u;
    const bh = 8 * u;
    const bx = (W - bw) / 2;
    const by = cy - 18 * u;
    this.p.fillRR(bx, by, bw, bh, 4 * u, 'rgba(255,255,255,0.16)');
    const pw = Math.max(2 * u, bw * Math.min(1, s.progress));
    this.p.fillRR(bx, by, pw, bh, 4 * u, '#7BE38A');
    this.p.text('正在生成地形…', W / 2, by - 16 * u, {
      size: 11 * u, color: 'rgba(255,255,255,0.65)', align: 'center',
    });
  }

  /** 游戏内地图入口按钮（血条下方） */
  private drawMapButton(d: HudData): void {
    const u = this.u;
    const b = this.mapBtn;
    this.p.fillRR(b.x, b.y + 2 * u, b.w, b.h, 8 * u, 'rgba(0, 0, 0, 0.3)');
    this.p.fillRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(27, 60, 32, 0.85)');
    this.p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(123, 227, 138, 0.5)', 1);
    this.p.text(`${d.mapName}`, b.x + b.w / 2 + 8 * u, b.y + b.h / 2, {
      size: 11 * u, color: '#C8E6C9', align: 'center', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 3,
    });
    if (this.iconFrames['map']) {
      this.p.iconAt('map', b.x + 14 * u, b.y + b.h / 2, b.h * 0.6, '#7BE38A');
    }
  }

  // 横屏：血条加宽（屏宽富裕）、高度拉平，顶部横条紧凑
  private drawHearts(d: HudData): void {
    const u = this.u;
    const x0 = 12 * u;
    const y0 = 12 * u + this.safeTop;
    const bw = 200 * u;
    const bh = 14 * u;
    this.p.fillRR(x0 - 6 * u, y0 - 6 * u, bw + 26 * u, bh + 12 * u, 6 * u, 'rgba(8, 14, 22, 0.42)');
    // v4.2 低血心跳：血量 <30% 时心形跟着节拍缩放并泛红光，不用盯数字也知道快死了
    const hbRatio = d.maxHp > 0 ? Math.max(0, Math.min(1, d.hp / d.maxHp)) : 1;
    const beat = hbRatio > 0 && hbRatio < 0.3 ? Math.pow(Math.max(0, Math.sin(d.time * 6.4)), 6) : 0;
    if (beat > 0.01) {
      this.p.glow(x0 + 3 * u, y0 + bh / 2 - 1 * u, 12 * u + beat * 6 * u, '#FF1744', 0.1 + beat * 0.3);
    }
    this.heart(x0 + 3 * u, y0 + bh / 2 - 1 * u, 8 * u * (1 + beat * 0.36), beat > 0.01 ? '#FF5252' : RED);
    const bx = x0 + 13 * u;
    this.p.fillRR(bx, y0, bw, bh, bh / 2, '#4a1a1a');
    const ratio = Math.max(0, Math.min(1, d.hp / Math.max(1, d.maxHp)));
    // v4.1 掉血残影：受伤瞬间把旧血量留成浅色残条，0.35s 内回落，扣了多少一眼看清
    const dtH = this.lastHeartT < 0 ? 0.016 : Math.min(0.05, Math.max(0, d.time - this.lastHeartT));
    this.lastHeartT = d.time;
    if (this.lastHpRatio < 0) { this.lastHpRatio = ratio; this.hpGhost = ratio; }
    if (ratio < this.lastHpRatio - 0.001) this.hpGhost = this.lastHpRatio;
    this.lastHpRatio = ratio;
    if (this.hpGhost > ratio) this.hpGhost = Math.max(ratio, this.hpGhost - dtH * 0.55);
    if (this.hpGhost > ratio + 0.002) {
      this.p.fillRR(bx, y0, Math.max(bh, bw * this.hpGhost), bh, bh / 2, 'rgba(255, 205, 210, 0.55)');
    }
    if (ratio > 0) {
      this.p.fillRR(bx, y0, Math.max(bh, bw * ratio), bh, bh / 2, ratio > 0.3 ? RED : '#FF9100');
    }
    // 危急（<20%）：血条外圈急促红色闪烁，比边缘红雾更明确地告诉玩家「要死了」
    if (ratio > 0 && ratio < 0.2) {
      const pulse = 0.5 + 0.5 * Math.sin(d.time * 12);
      this.p.strokeRR(bx - 2 * u, y0 - 2 * u, bw + 4 * u, bh + 4 * u, (bh + 4 * u) / 2,
        '#FF1744', 2 * u, 0.4 + pulse * 0.6);
    }
    // 生命值位数变多时缩小字号，避免文字超出血条
    const hpLabel = `${Math.ceil(d.hp)}/${d.maxHp}`;
    this.p.text(hpLabel, bx + bw / 2, y0 + bh / 2, {
      size: (hpLabel.length >= 8 ? 7.5 : 9) * u, color: '#FFFFFF', align: 'center', stroke: 'rgba(0,0,0,0.55)', strokeWidth: 2,
    });
    // Lv5+：血条外圈称号色呼吸描边
    if (d.titleLevel >= 5) {
      const tcol = TITLE_DEFS[Math.min(TITLE_DEFS.length - 1, d.titleLevel)].color;
      const pulse = 0.5 + 0.5 * Math.sin(d.time * 2.6);
      this.p.strokeRR(bx - 1.5 * u, y0 - 1.5 * u, bw + 3 * u, bh + 3 * u, (bh + 3 * u) / 2,
        tcol, 1.3 * u, 0.35 + 0.4 * pulse);
    }
    // 护盾条（血条正下方）
    if (d.shield > 0) {
      const sy = y0 + bh + 4 * u;
      this.p.fillRR(bx, sy, bw, 5 * u, 2.5 * u, 'rgba(15, 40, 60, 0.6)');
      this.p.fillRR(bx, sy, Math.max(4 * u, bw * Math.min(1, d.shield / 30)), 5 * u, 2.5 * u, '#4FC3F7');
      this.p.text(`护盾 ${Math.ceil(d.shield)}`, bx + bw + 4 * u, sy + 2.5 * u, {
        size: 7.5 * u, color: '#4FC3F7', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    } else if (beat > 0.01) {
      // v4.2 心电波形：低血且无护盾时在血条下缘走一条细线，节拍与心形同步
      const ey = y0 + bh + 3.5 * u;
      const amp = 3.4 * u * (0.4 + beat * 0.6);
      const pts: number[][] = [];
      for (let i = 0; i <= 24; i++) {
        const t0 = i / 24;
        const g = Math.exp(-Math.pow((t0 - 0.5) * 9, 2));
        pts.push([bx + bw * t0, ey - g * amp]);
      }
      this.p.setAlpha(0.45 + beat * 0.5);
      this.p.polyStroke(pts, '#FF5252', 1.2 * u, false);
      this.p.setAlpha(1);
    }

    // v3.4 称号徽章：金币面板右侧，随称号等级换色并叠加专属特效
    {
      const tLv = Math.max(0, Math.min(TITLE_DEFS.length - 1, d.titleLevel));
      const tdef = TITLE_DEFS[tLv];
      const label = `Lv.${tLv} ${tdef.name}`;
      const bW = 26 * u + label.length * 8.6 * u;
      const bX = 128 * u;
      const bY = y0 + 32 * u;
      const bH = 20 * u;
      // Lv1+：徽章外发光（呼吸）
      if (tLv >= 1) {
        const pulse = 0.5 + 0.5 * Math.sin(d.time * 3.4);
        this.p.glow(bX + bW / 2, bY + bH / 2, bW * 0.52, tdef.color, 0.06 + 0.05 * pulse);
      }
      this.p.fillRR(bX, bY, bW, bH, bH / 2, 'rgba(10, 16, 26, 0.62)');
      this.p.strokeRR(bX, bY, bW, bH, bH / 2, tdef.color, 1, 0.55);
      // Lv3+：内层第二道描边
      if (tLv >= 3) {
        this.p.strokeRR(bX + 2 * u, bY + 2 * u, bW - 4 * u, bH - 4 * u, (bH - 4 * u) / 2,
          'rgba(255,255,255,0.16)', 1);
      }
      const dx0 = bX + 11 * u;
      const dy0 = bY + bH / 2;
      this.p.poly([
        [dx0, dy0 - 6 * u], [dx0 + 4.6 * u, dy0], [dx0, dy0 + 6 * u], [dx0 - 4.6 * u, dy0],
      ], tdef.color);
      // Lv2+：徽章流光扫过
      if (tLv >= 2) {
        const sweep = (d.time * 0.5) % 1.4;
        if (sweep < 1) {
          const sx = bX + 6 * u + sweep * (bW - 12 * u);
          this.p.setAlpha(0.22);
          this.p.rect(sx, bY + 3 * u, 8 * u, bH - 6 * u, '#FFFFFF');
          this.p.setAlpha(1);
        }
      }
      this.p.text(label, bX + 20 * u, dy0, { size: 9 * u, color: tdef.color, align: 'left' });
      // Lv6+：右上角星角
      if (tLv >= 6) {
        const sx2 = bX + bW - 7 * u;
        const sy2 = bY - 3 * u;
        this.p.poly([
          [sx2, sy2 - 4 * u], [sx2 + 1.4 * u, sy2 - 1.4 * u], [sx2 + 4 * u, sy2],
          [sx2 + 1.4 * u, sy2 + 1.4 * u], [sx2, sy2 + 4 * u], [sx2 - 1.4 * u, sy2 + 1.4 * u],
          [sx2 - 4 * u, sy2], [sx2 - 1.4 * u, sy2 - 1.4 * u],
        ], tdef.color);
      }
      // Lv7：徽章两侧三色小方块（彩虹标记）
      if (tLv >= 7) {
        const cols = ['#F46B95', '#FFD54F', '#4DD0E1'];
        for (let i = 0; i < 3; i++) {
          this.p.rect(bX - 10 * u, bY + 4 * u + i * 5 * u, 4 * u, 4 * u, cols[i]);
        }
      }
    }
  }

  /** 左下消耗品栏：4 格 + 数量 + 快捷键提示 */
  private drawConsumables(d: HudData): void {
    const u = this.u;
    const n = this.consSlots.length;
    if (n === 0) return;
    // 没有消耗品时不画空托盘：4 个空格会白占左下一大片视野，也容易和大招键混在一起
    if (!d.consumables.some((it) => !!it)) return;
    const keyHints = ['Q', 'T', 'Z', 'X'];
    const first = this.consSlots[0];
    const last = this.consSlots[n - 1];
    const pad = 3 * u;
    // v4.0 低血（<35%）且身上有治疗药水：药水格红色呼吸，紧张时不用低头找格子
    const lowHp = d.maxHp > 0 && d.hp / d.maxHp < 0.35;
    this.p.fillRR(first.x - pad, first.y - pad, last.x + last.w - first.x + pad * 2, first.h + pad * 2, 5 * u, 'rgba(8, 14, 22, 0.52)');
    for (let i = 0; i < n; i++) {
      const r = this.consSlots[i];
      const item = d.consumables[i];
      this.p.fillRR(r.x, r.y, r.w, r.h, 4 * u, item ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.04)');
      this.p.strokeRR(r.x, r.y, r.w, r.h, 4 * u, item ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.18)', 1);
      if (item) {
        this.consumableIcon(item.id, r.x + r.w * 0.52, r.y + r.h * 0.56, r.w * 0.5, item.color);
        if (item.count > 1) {
          this.p.text(`x${item.count}`, r.x + r.w - 2 * u, r.y + r.h - 2 * u, {
            size: 7.5 * u, color: '#FFFFFF', align: 'right', stroke: 'rgba(0,0,0,0.75)', strokeWidth: 2,
          });
        }
        if (item.id === 'p_heal' && lowHp) {
          const pl = 0.5 + 0.5 * Math.sin(d.time * 9);
          this.p.glow(r.x + r.w / 2, r.y + r.h / 2, r.w * 0.7, '#FF5252', 0.1 + pl * 0.14);
          this.p.strokeRR(r.x - 1.5 * u, r.y - 1.5 * u, r.w + 3 * u, r.h + 3 * u, 5.5 * u,
            '#FF5252', 2.2 * u, 0.45 + pl * 0.55);
          this.p.text('!', r.x + r.w - 2 * u, r.y + 8 * u, {
            size: 9 * u, color: '#FF8A80', align: 'right', stroke: 'rgba(0,0,0,0.75)', strokeWidth: 2,
          });
        }
        // v4.0 使用冷却：扇形遮罩 + 剩余秒数，紧张连点时不会白丢一瓶
        const cd = d.consCd ? d.consCd[i] || 0 : 0;
        if (cd > 0) {
          const cxx = r.x + r.w / 2;
          const cyy = r.y + r.h / 2;
          const rr2 = Math.max(r.w, r.h) * 0.52;
          const prog = Math.min(1, cd / 1.2);
          const seg = 12;
          const pts: number[][] = [[cxx, cyy]];
          for (let k = 0; k <= seg; k++) {
            const a = -Math.PI / 2 + (k / seg) * Math.PI * 2 * prog;
            pts.push([cxx + Math.cos(a) * rr2, cyy + Math.sin(a) * rr2]);
          }
          this.p.poly(pts, 'rgba(4, 8, 14, 0.62)');
          this.p.text(cd.toFixed(1), cxx, cyy, {
            size: 7.5 * u, color: '#ECEFF1', align: 'center', stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
          });
        }
      }
      this.p.text(keyHints[i] || '', r.x + 3 * u, r.y + 2 * u, {
        size: 7 * u, color: 'rgba(255,255,255,0.48)',
      });
    }
    // 左下角状态：能量 / 持雷
    let tip = '';
    let tipColor = '#FFFFFF';
    if (d.bombArmed) {
      tip = '炸弹已就绪 · 攻击键掷出';
      tipColor = '#FF8A65';
    } else if (d.energyT > 0) {
      tip = `能量涌动 ${Math.ceil(d.energyT)}s`;
      tipColor = '#FFD54F';
    }
    if (tip) {
      this.p.text(tip, first.x, first.y - 9 * u, {
        size: 8 * u, color: tipColor, stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    }
  }

  private consumableIcon(id: string, cx: number, cy: number, r: number, color: string): void {
    if (id === 'p_heal') {
      if (this.iconFrames['potion']) {
        this.p.iconAt('potion', cx, cy, r * 1.6, color);
        return;
      }
      this.p.fillRR(cx - r * 0.5, cy - r * 0.62, r, r * 1.34, r * 0.28, color);
      this.p.rect(cx - r * 0.11, cy - r * 0.3, r * 0.22, r * 0.72, '#FFFFFF');
      this.p.rect(cx - r * 0.33, cy - r * 0.06, r * 0.66, r * 0.24, '#FFFFFF');
    } else if (id === 'p_energy') {
      this.p.poly([
        [cx + r * 0.06, cy - r * 0.82], [cx - r * 0.46, cy + r * 0.06],
        [cx - r * 0.06, cy + r * 0.06], [cx - r * 0.12, cy + r * 0.82],
        [cx + r * 0.5, cy - r * 0.12], [cx + r * 0.1, cy - r * 0.12],
      ], color);
    } else if (id === 'p_bomb') {
      this.p.circle(cx, cy + r * 0.16, r * 0.56, color);
      this.p.rect(cx - r * 0.06, cy - r * 0.68, r * 0.12, r * 0.36, '#8D6E63');
      this.p.circle(cx + r * 0.16, cy - r * 0.7, r * 0.1, '#FFB300');
    } else {
      this.p.poly([
        [cx, cy - r * 0.82], [cx + r * 0.46, cy], [cx, cy + r * 0.82], [cx - r * 0.46, cy],
      ], color);
      this.p.poly([
        [cx, cy - r * 0.46], [cx + r * 0.22, cy], [cx, cy + r * 0.46], [cx - r * 0.22, cy],
      ], 'rgba(255,255,255,0.78)');
    }
  }

  // 横屏：波次面板加宽（屏宽富裕），但仍避开右侧按钮
  // 寻宝模式显示模式标签 + 挑战入口；斗兽场显示波次/倒计时/进场读秒
  private drawWaveBar(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const cx = W / 2;
    const st = this.safeTop;

    if (d.mode === 'treasure') {
      // 寻宝模式：一条模式条 + 右侧「⚔ 挑战」胶囊，省掉原来上下三行叠着的拥挤感
      // 面板宽 236u：左缘 cx-118=242，避开左上血条（右缘约 218u）
      this.p.fillRR(cx - 118 * u, 2 * u + st, 236 * u, 32 * u, 8 * u, 'rgba(8, 14, 22, 0.5)');
      this.p.text('寻宝模式', cx - 106 * u, 12 * u + st, {
        size: 12.5 * u, color: '#7BE38A', align: 'left', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 3,
      });
      this.p.text('寻找宝箱 · 挑战世界BOSS', cx - 106 * u, 25 * u + st, {
        size: 8.5 * u, color: 'rgba(255,255,255,0.72)', align: 'left',
      });
      const b = this.challengeBtn;
      this.p.fillRR(b.x, b.y + 2 * u, b.w, b.h, 13 * u, 'rgba(0, 0, 0, 0.35)');
      this.glass(b.x, b.y, b.w, b.h, 13 * u);
      this.p.strokeRR(b.x, b.y, b.w, b.h, 13 * u, 'rgba(244, 107, 149, 0.85)', 1.5);
      this.p.text('⚔ 挑战斗兽场', b.x + b.w / 2, b.y + b.h / 2, {
        size: 11.5 * u, color: '#F8BBD0', align: 'center', stroke: 'rgba(0,0,0,0.3)', strokeWidth: 3,
      });
      return;
    }

    if (d.arenaCd > 0) {
      // 斗兽场进场 3s 读秒
      this.p.fillRR(cx - 100 * u, 2 * u + st, 200 * u, 34 * u, 8 * u, 'rgba(8, 14, 22, 0.5)');
      this.p.text('斗兽场 · 战斗即将开始', cx, 20 * u + st, {
        size: 12 * u, color: '#FFD54F', align: 'center', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 3,
      });
      const n = Math.ceil(d.arenaCd);
      this.p.glow(cx, H * 0.38, 60 * u, '#FFD54F', 0.3);
      this.p.text(`${n}`, cx, H * 0.38, {
        size: 52 * u, color: '#FFD54F', align: 'center', stroke: 'rgba(80,44,0,0.8)', strokeWidth: 8,
      });
      return;
    }

    // 面板宽 212u，右缘 cx+106；右侧 viewBtn 左缘 W-124，720/2+106=466, 720-124=596 → 安全
    // BOSS 波：整条换金色底 + 金边，和普通波一眼区分
    const bossWave = !!d.arenaBoss;
    const pw = 212 * u;
    const pxx = cx - pw / 2;
    const pcol = bossWave ? 'rgba(38, 26, 6, 0.66)' : 'rgba(8, 14, 22, 0.5)';
    this.p.fillRR(pxx, 2 * u + st, pw, 40 * u, 8 * u, pcol);
    if (bossWave) {
      this.p.strokeRR(pxx, 2 * u + st, pw, 40 * u, 8 * u, 'rgba(255, 213, 79, 0.6)', 1);
    }
    this.p.text(`第 ${d.wave} 波`, cx - 84 * u, 12 * u + st, {
      size: 14 * u, color: bossWave ? '#FFE082' : '#FFD54F', align: 'center',
      stroke: 'rgba(0,0,0,0.4)', strokeWidth: 3,
    });
    // 剩余怪物数：数量减少时轻微弹一下，击杀即时反馈（不依赖飘字也能感知）
    if (d.mobsLeft !== this.lastMobsLeft) {
      if (d.mobsLeft < this.lastMobsLeft) this.mobsLeftPunch = 1;
      this.lastMobsLeft = d.mobsLeft;
    }
    this.mobsLeftPunch = Math.max(0, this.mobsLeftPunch - 0.06);
    const mlPunch = 1 + this.mobsLeftPunch * 0.22;
    const nw = d.nextWave;
    if (nw && d.mobsLeft <= 0 && d.arenaCd <= 0) {
      // v4.2 下一波预告：清完场后直接报下一波数量与类型，等待间隙也知道要面对什么
      this.p.text(`下一波 ${nw.count} 只`, cx + 22 * u, 12 * u + st, {
        size: 9 * u, color: nw.boss ? '#FFE082' : '#9BE7C4', align: 'center',
        stroke: 'rgba(0,0,0,0.4)', strokeWidth: 2,
      });
      if (nw.boss) {
        this.p.fillRR(cx + 58 * u, 6 * u + st, 40 * u, 13 * u, 6.5 * u, 'rgba(255, 213, 79, 0.22)');
        this.p.text('大BOSS', cx + 78 * u, 12.5 * u + st, {
          size: 7 * u, color: '#FFD54F', align: 'center',
        });
      }
    } else {
      this.p.text(`剩 ${d.mobsLeft}`, cx - 32 * u, 12 * u + st, {
        size: 11 * u * mlPunch, color: 'rgba(255,255,255,0.85)', align: 'center',
      });
    }
    // BOSS 标签：只有大 BOSS 在场时才出现，避免玩家误以为每波都是 BOSS 波
    if (bossWave) {
      this.p.fillRR(cx + 20 * u, 6 * u + st, 40 * u, 13 * u, 6.5 * u, 'rgba(255, 213, 79, 0.22)');
      this.p.text('BOSS', cx + 40 * u, 12.5 * u + st, {
        size: 7.5 * u, color: '#FFD54F', align: 'center',
      });
    }
    // 倒计时条：剩余 <10s 转红并呼吸，最后 10 秒的压迫感靠颜色而不是数字
    // 条宽收到 132u：右端不再顶着「时间 / 进度」两行数字
    const bw = 132 * u;
    const bh = 6 * u;
    const bx = cx - 74 * u;
    const by = 22 * u + st;
    const t = d.timeMax > 0 ? Math.max(0, Math.min(1, d.timeLeft / d.timeMax)) : 0;
    this.p.fillRR(bx, by, bw, bh, bh / 2, 'rgba(255,255,255,0.15)');
    let color = t > 0.4 ? '#7BE38A' : t > 0.15 ? '#FFD54F' : RED;
    const urgent = d.timeLeft > 0 && d.timeLeft <= 10;
    const lastThree = d.timeLeft > 0 && d.timeLeft <= 3;
    if (urgent) {
      const pulse = 0.55 + 0.45 * Math.sin(d.time * 8.6);
      color = '#FF5252';
      this.p.setAlpha(0.55 + pulse * 0.45);
    }
    // 最后 3s：整条沿 X 抖动，配合红色呼吸形成「最后读秒」的紧张感
    if (lastThree) {
      const shake = Math.sin(d.time * 36) * 1.2 * u;
      this.p.fillRR(bx + shake, by, Math.max(bh, bw * t), bh, bh / 2, color);
    } else {
      this.p.fillRR(bx, by, Math.max(bh, bw * t), bh, bh / 2, color);
    }
    this.p.setAlpha(1);
    const sec = Math.max(0, Math.ceil(d.timeLeft));
    // 数字在最后 3s 放大 1.25 倍
    this.p.text(`${Math.floor(sec / 60)}:${('0' + (sec % 60)).slice(-2)}`, cx + 96 * u, by + bh / 2, {
      size: (lastThree ? 13 : 10) * u, color, align: 'right', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
    });

    // 本波清怪进度：已击杀 / 本波总数，底部细线让玩家知道这波还剩多少活要干
    const wk = Math.max(0, d.waveKills || 0);
    const total = wk + Math.max(0, d.mobsLeft);
    const kr = total > 0 ? Math.min(1, wk / total) : 0;
    const ky = 34 * u + st;
    this.p.fillRR(bx, ky, bw, 3 * u, 1.5 * u, 'rgba(255,255,255,0.10)');
    if (kr > 0.005) {
      this.p.fillRR(bx, ky, Math.max(3 * u, bw * kr), 3 * u, 1.5 * u,
        bossWave ? '#FFB74D' : 'rgba(126, 227, 196, 0.85)');
    }
    this.p.text(`进度 ${wk}/${total}`, cx + 96 * u, ky + 1.5 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.6)', align: 'right',
    });
    // 5 段刻度：不读数字也能一眼估出「这波清到几成了」
    for (let i = 1; i < 5; i++) {
      const tx2 = bx + bw * (i / 5);
      this.p.rect(tx2, ky - 0.5 * u, 1, 4 * u, 'rgba(0, 0, 0, 0.55)');
    }
  }

  /** v4.1 顶部罗盘：方位刻度 + 宝箱方位点 + 低帧降载徽标 */
  private drawCompass(d: HudData): void {
    if (d.state !== 'playing' || d.overlay !== 'none') return;
    const u = this.u;
    const W = this.W;
    const p = this.p;
    const w = 172 * u;
    const h = 14 * u;
    const x = W / 2 - w / 2;
    // 下移 2u：与波次面板留出呼吸，罗盘上沿不再像贴在面板底边上
    const y = 47 * u + this.safeTop;

    p.fillRR(x, y, w, h, h / 2, 'rgba(8, 14, 22, 0.46)');
    p.strokeRR(x, y, w, h, h / 2, 'rgba(255, 255, 255, 0.14)', 1);

    const heading = (((-(d.yaw || 0) * 180 / Math.PI) % 360) + 360) % 360;
    const cx = W / 2;
    const ppd = (w - 40 * u) / 110; // 可视范围 ±55°
    // 刻度：每 15° 一根，90° 主刻度带「北东南西」
    for (let b = 0; b < 360; b += 15) {
      let rel = b - heading;
      while (rel > 180) rel -= 360;
      while (rel < -180) rel += 360;
      if (Math.abs(rel) > 54) continue;
      const tx = cx + rel * ppd;
      if (tx < x + 3 * u || tx > x + w - 3 * u) continue;
      const major = b % 90 === 0;
      const mid = b % 45 === 0;
      const th = (major ? 2.4 : mid ? 2.1 : 1.7) * u;
      p.rect(tx - 0.6 * u, y + h - 1.2 * u - th, major ? 1.4 * u : 1 * u, th,
        major ? '#FFD54F' : mid ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.22)');
      if (major) {
        const label = b === 0 ? '北' : b === 90 ? '东' : b === 180 ? '南' : '西';
        p.text(label, tx, y + 4.2 * u, {
          size: 8 * u, color: b === 0 ? '#FFD54F' : 'rgba(255,255,255,0.88)', align: 'center',
        });
      }
    }
    // 中心朝向指针（压在条子上方，不遮挡方位字）
    p.poly([[cx, y + 0.5 * u], [cx - 3 * u, y - 3.5 * u], [cx + 3 * u, y - 3.5 * u]], '#7FE3FF');

    // v4.2 罗盘 BOSS 标记：世界 BOSS 方位换算到条下沿，红色小三角 + 呼吸，找 BOSS 不用转身扫视
    if (d.bossArrows && d.bossArrows.length) {
      for (const a of d.bossArrows) {
        const rel = Math.max(-55, Math.min(55, a.angle * 180 / Math.PI));
        const tx = cx + rel * ppd;
        if (tx < x + 3 * u || tx > x + w - 3 * u) continue;
        p.setAlpha(0.55 + 0.45 * Math.sin(d.time * 5 + a.angle));
        p.poly([[tx, y + h + 1 * u], [tx - 3 * u, y + h + 5 * u], [tx + 3 * u, y + h + 5 * u]], '#FF5252');
        p.setAlpha(1);
      }
    }

    // 低帧降载徽标：占罗盘右端 30u，不额外占屏
    if (d.lowFps) {
      const bw = 30 * u;
      p.fillRR(x + w - bw - 2 * u, y + 2 * u, bw, h - 4 * u, (h - 4 * u) / 2, 'rgba(255, 171, 64, 0.20)');
      p.text('降载', x + w - bw / 2 - 2 * u, y + h / 2, {
        size: 6.5 * u, color: '#FFB74D', align: 'center',
      });
    }
  }

  /** v4.1 命中反馈：准星外扩斜十字，暴击金色并加一圈扩散环 */
  private drawHitMark(d: HudData): void {
    const hm = d.hitMark;
    if (!hm || hm.t <= 0.01) return;
    const u = this.u;
    const cx = this.W / 2;
    const cy = this.H / 2;
    const k = Math.max(0, Math.min(1, hm.t));
    const gap = (10 + (1 - k) * 8) * u;
    const len = 6 * u;
    const col = hm.crit ? '#FFD54F' : '#FFFFFF';
    this.p.setAlpha(Math.min(1, k * 2.4));
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        this.p.polyStroke([
          [cx + sx * gap, cy + sy * gap],
          [cx + sx * (gap + len), cy + sy * (gap + len)],
        ], col, (hm.crit ? 2.4 : 2) * u, false);
      }
    }
    if (hm.crit) {
      this.p.circleStroke(cx, cy, gap + 4 * u + (1 - k) * 10 * u, 'rgba(255,213,79,0.55)', 1.4 * u);
    }
    this.p.setAlpha(1);
  }

  /** v4.1 目标锁定：准星最贴近的敌人四角括号 + 血条 + 距离 */
  private drawTargetLock(d: HudData): void {
    const t = d.targetLock;
    if (!t || d.overlay !== 'none' || d.state !== 'playing') return;
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;
    // 远处目标框小一点，近处更大，避免半屏都是括号
    const k = Math.max(0.55, Math.min(1.15, 1.2 - t.dist / 32));
    const s = (t.boss ? 27 : 17) * u * k;
    const x = Math.max(s + 2 * u, Math.min(W - s - 2 * u, t.x));
    const y = Math.max(s + 34 * u, Math.min(H - s - 78 * u, t.y));
    const col = t.boss ? '#FFD54F' : '#FF8A65';
    const arm = s * 0.42;
    // v4.2 锁定辅助虚线：准星到目标框之间拉一条极淡的虚线，视线与目标连成一条线
    {
      const cx0 = W / 2;
      const cy0 = H / 2;
      const dx = x - cx0;
      const dy = y - cy0;
      const dd = Math.sqrt(dx * dx + dy * dy);
      if (dd > 26 * u) {
        const segs = Math.max(3, Math.floor(dd / (11 * u)));
        p.setAlpha(0.12);
        for (let i = 1; i < segs; i += 2) {
          const t0 = i / segs;
          const t1 = Math.min(1, (i + 0.8) / segs);
          p.polyStroke([[cx0 + dx * t0, cy0 + dy * t0], [cx0 + dx * t1, cy0 + dy * t1]], col, 1.2 * u, false);
        }
        p.setAlpha(1);
      }
    }
    p.setAlpha(0.9);
    // 四角括号：先描一层深色底再压亮色，草地/雪地上都不会糊掉
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const pts = [
          [x + sx * s, y + sy * (s - arm)],
          [x + sx * s, y + sy * s],
          [x + sx * (s - arm), y + sy * s],
        ];
        p.polyStroke(pts, 'rgba(0,0,0,0.55)', 3.4 * u, false);
        p.polyStroke(pts, col, 1.8 * u, false);
      }
    }
    // 血条：锁定框下缘，长度随目标宽度
    const bw = s * 2;
    const by = y + s + 3 * u;
    p.fillRR(x - bw / 2, by, bw, 3 * u, 1.5 * u, 'rgba(0, 0, 0, 0.55)');
    if (t.hp > 0.005) {
      p.fillRR(x - bw / 2, by, Math.max(1.5 * u, bw * t.hp), 3 * u, 1.5 * u,
        t.boss ? '#FFD54F' : t.hp > 0.3 ? '#FF8A65' : '#FF5252');
    }
    // 距离放到框上方：下方是血条和人物模型，贴上去容易被挡住
    p.text(`${Math.round(t.dist)}m`, x, y - s - 7 * u, {
      size: 7.5 * u, color: col, align: 'center', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
    });
    // v4.2 目标名称：放在距离上方一行，锁的是谁不用再看头顶名牌
    if (t.name) {
      const nm = t.name.length > 8 ? t.name.slice(0, 8) + '…' : t.name;
      p.text(nm, x, y - s - 16 * u, {
        size: 7 * u, color: col, align: 'center', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    }
    p.setAlpha(1);
  }

  private drawHotbar(d: HudData): void {
    const u = this.u;
    const first = this.slots[0];
    const last = this.slots[this.slots.length - 1];
    // v4.0 切枪滑动：选中格变化时，金色外框从旧格子滑到新格子（0.18s），方向一目了然
    const hdt = this.lastHotbarT < 0 ? 0.016 : Math.min(0.05, Math.max(0, d.time - this.lastHotbarT));
    this.lastHotbarT = d.time;
    if (this.hotbarSel !== d.selected) {
      this.hotbarSlide = { from: this.hotbarSel, to: d.selected, t: 0 };
      this.hotbarSel = d.selected;
      // v4.1 切枪武器名浮出：切到哪把直接报名字 + 品质色，不用低头认图标
      const it = d.selected === 0 ? null : d.backpack[d.selected - 1];
      this.hotbarName = d.selected === 0 ? '石块' : it ? it.def.name : '空槽 · 捡到武器会自动填入';
      this.hotbarNameColor = d.selected === 0 ? '#B0BEC5' : it ? (TIER_COLORS[it.def.tier] || '#FFFFFF') : 'rgba(255,255,255,0.45)';
      this.hotbarNameT = 0.9;
    }
    this.hotbarNameT = Math.max(0, this.hotbarNameT - hdt);
    // v4.2 强化粒子：enhanceFx.t 向上跳变说明又吃到同名武器，在对应格子上炸一圈金星
    const ef = d.enhanceFx;
    if (ef && ef.t > this.lastEnhanceT + 0.05 && ef.slot >= 1 && ef.slot < this.slots.length) {
      const cell = this.slots[ef.slot];
      this.burstEnhance(cell.x + cell.w / 2, cell.y + cell.h / 2);
    }
    this.lastEnhanceT = ef ? ef.t : 0;
    if (this.hotbarSlide) {
      this.hotbarSlide.t += hdt / 0.18;
      if (this.hotbarSlide.t >= 1) this.hotbarSlide = null;
    }
    const px = first.x - 6 * u;
    const py = first.y - 6 * u;
    const pw = last.x + last.w - first.x + 12 * u;
    const ph = first.h + 12 * u;
    // 玻璃底 + 顶部高光
    this.p.fillRR(px, py, pw, ph, 9 * u, 'rgba(8, 14, 22, 0.62)');
    this.p.fillRR(px, py, pw, ph * 0.45, 9 * u, 'rgba(255, 255, 255, 0.06)');
    this.p.strokeRR(px, py, pw, ph, 9 * u, 'rgba(255, 255, 255, 0.18)', 1);

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      const selected = i === d.selected;
      const item = i === 0 ? null : d.backpack[i - 1] || null;
      this.p.fillRR(s.x, s.y, s.w, s.h, 5 * u,
        selected ? 'rgba(38, 32, 10, 0.82)' : 'rgba(0, 0, 0, 0.32)');
      if (selected) {
        // 选中格：金色呼吸光环 + 金色描边，扫一眼就知道当前拿的是什么
        const pulse = 0.5 + 0.5 * Math.sin(d.time * 4.2);
        this.p.setAlpha(0.32 + pulse * 0.28);
        this.p.fillRR(s.x - 2 * u, s.y - 2 * u, s.w + 4 * u, s.h + 4 * u, 7 * u, 'rgba(255, 213, 79, 0.38)');
        this.p.setAlpha(1);
      }
      this.p.strokeRR(s.x, s.y, s.w, s.h, 5 * u,
        selected ? '#FFD54F' : 'rgba(255, 255, 255, 0.18)', selected ? 2 * u : 1);

      if (i === 0) {
        // 第 1 格：石块
        const color = BLOCK_COLORS[HOTBAR_BLOCKS[2]] || '#888888';
        this.miniCube(s.x + s.w / 2, s.y + s.h * 0.52, s.w * 0.62, color);
      } else if (item) {
        // 武器格：品质色描边 + 图标 + 强化角标
        const tc = TIER_COLORS[item.def.tier] || '#FFFFFF';
        this.p.strokeRR(s.x + 1 * u, s.y + 1 * u, s.w - 2 * u, s.h - 2 * u, 4 * u, tc, 1.4 * u, 0.85);
        this.drawWeaponIcon(s.x + s.w / 2, s.y + s.h * 0.52, s.w * 0.86, item.def.color, item.def.id);
        if (item.bonus > 0) {
          this.p.text(`+${item.bonus}`, s.x + s.w - 2.5 * u, s.y + s.h - 9 * u, {
            size: 7.5 * u, color: '#FFD54F', align: 'right',
          });
          // v4.2 强化进度条：格底细条按 +N/10 填充，强化到第几层不用读数字
          const br = Math.min(1, item.bonus / 10);
          this.p.fillRR(s.x + 3 * u, s.y + s.h - 3.8 * u, s.w - 6 * u, 2 * u, 1 * u, 'rgba(0,0,0,0.5)');
          this.p.fillRR(s.x + 3 * u, s.y + s.h - 3.8 * u, Math.max(2 * u, (s.w - 6 * u) * br), 2 * u, 1 * u, '#FFD54F');
        }
      } else {
        // 空格：极淡底 + 一条内描边，让「这里有格子」比纯黑块更清楚
        this.p.fillRR(s.x + 1 * u, s.y + 1 * u, s.w - 2 * u, s.h - 2 * u, 4 * u, 'rgba(255,255,255,0.03)');
        this.p.strokeRR(s.x + 2 * u, s.y + 2 * u, s.w - 4 * u, s.h - 4 * u, 3.5 * u, 'rgba(255,255,255,0.07)', 1);
      }

      // 选中白闪（切枪反馈）
      if (selected && d.slotFlash > 0.01) {
        this.p.fillRR(s.x, s.y, s.w, s.h, 5 * u, `rgba(255,255,255,${(d.slotFlash * 0.55).toFixed(3)})`);
      }
      this.p.text(`${i + 1}`, s.x + 3 * u, s.y + 7 * u, { size: 7 * u, color: 'rgba(255,255,255,0.65)' });
    }
    // 滑动高亮框：从旧格移动到新格并淡出，切枪路径可读
    const hs = this.hotbarSlide;
    if (hs) {
      const n = this.slots.length;
      const a = this.slots[Math.max(0, Math.min(n - 1, hs.from))];
      const b = this.slots[Math.max(0, Math.min(n - 1, hs.to))];
      const k = Math.max(0, Math.min(1, hs.t));
      const e = k * k * (3 - 2 * k);
      const sx = a.x + (b.x - a.x) * e;
      const sy = a.y + (b.y - a.y) * e;
      this.p.setAlpha((1 - k) * 0.95);
      this.p.fillRR(sx - 2 * u, sy - 2 * u, b.w + 4 * u, b.h + 4 * u, 7 * u, 'rgba(255, 213, 79, 0.42)');
      this.p.strokeRR(sx - 2 * u, sy - 2 * u, b.w + 4 * u, b.h + 4 * u, 7 * u, '#FFD54F', 2 * u);
      // 拖尾：后方补一层淡金，切换瞬间有「刷过去」的方向感
      const e2 = Math.max(0, e - 0.28);
      const sx2 = a.x + (b.x - a.x) * e2;
      const sy2 = a.y + (b.y - a.y) * e2;
      this.p.setAlpha((1 - k) * 0.45);
      this.p.fillRR(sx2 - 2 * u, sy2 - 2 * u, b.w + 4 * u, b.h + 4 * u, 7 * u, 'rgba(255, 213, 79, 0.30)');
      this.p.setAlpha(1);
    }
    // v4.1 切枪武器名：快捷栏上方浮出 0.9s，最后 0.3s 淡出
    if (this.hotbarNameT > 0.01 && d.freeT <= 0) {
      const a = Math.min(1, this.hotbarNameT / 0.3);
      this.p.setAlpha(a);
      this.p.text(this.hotbarName, (first.x + last.x + last.w) / 2, py - 8 * u, {
        size: 10 * u, color: this.hotbarNameColor, align: 'center',
        stroke: 'rgba(0,0,0,0.62)', strokeWidth: 3,
      });
      this.p.setAlpha(1);
    }
    // v4.2 强化火花：向上抛射后受重力回落，金色小点强调「这把剑又变强了」
    for (let i = this.enhanceSparks.length - 1; i >= 0; i--) {
      const sp = this.enhanceSparks[i];
      sp.t -= hdt;
      if (sp.t <= 0) { this.enhanceSparks.splice(i, 1); continue; }
      sp.x += sp.vx * hdt;
      sp.y += sp.vy * hdt;
      sp.vy += 190 * u * hdt;
      const a = Math.max(0, sp.t / sp.ttl);
      this.p.setAlpha(a);
      this.p.circle(sp.x, sp.y, 1.1 * u + a * 1.6 * u, a > 0.5 ? '#FFF59D' : '#FFD54F');
      this.p.setAlpha(1);
    }
  }

  /** v4.2 强化火花爆发：在武器格中心撒 10 颗金色粒子 */
  private burstEnhance(cx: number, cy: number): void {
    const u = this.u;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.random() * 0.5;
      const sp = (26 + Math.random() * 40) * u;
      const ttl = 0.42 + Math.random() * 0.26;
      this.enhanceSparks.push({
        x: cx, y: cy,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 58 * u,
        t: ttl, ttl,
      });
    }
  }

  /** 快捷栏武器图标：按武器类型绘制对应造型 */
  private drawWeaponIcon(cx: number, cy: number, size: number, color: string, id: string): void {
    const s = size;
    switch (weaponKind(id)) {
      case 'heavy':
        if (id === 'w_hammer') this.drawHammerShape(cx, cy, s, color);
        else if (id === 'w_scythe') this.drawScytheShape(cx, cy, s, color);
        else this.drawAxeShape(cx, cy, s, color);
        break;
      case 'bow': this.drawBowShape(cx, cy, s, color); break;
      case 'staff': this.drawStaffShape(cx, cy, s, color); break;
      case 'spear': this.drawSpearShape(cx, cy, s, color); break;
      case 'crossbow': this.drawCrossbowShape(cx, cy, s, color); break;
      case 'gun': this.drawGunShape(cx, cy, s, color); break;
      case 'dagger': this.drawSwordShape(cx, cy + s * 0.05, s * 0.80, color); break;
      default: this.drawSwordShape(cx, cy, s, color);
    }
  }

  /** 战斧/重武器：木质长柄 + 双刃斧头 + 金箍 */
  private drawAxeShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    const hi = shadeHex(color, 1.30);
    const mid = shadeHex(color, 0.86);
    const sh = shadeHex(color, 0.62);
    // 木质长柄 + 左侧高光
    p.rect(cx - s * 0.045, cy - s * 0.30, s * 0.09, s * 0.80, '#6D4C41');
    p.rect(cx - s * 0.045, cy - s * 0.30, s * 0.032, s * 0.80, '#8D6E63');
    // 斧头：左刃
    p.quadFill([
      [cx - s * 0.055, cy - s * 0.40], [cx - s * 0.34, cy - s * 0.44],
      [cx - s * 0.37, cy - s * 0.08], [cx - s * 0.055, cy - s * 0.04],
    ], mid);
    // 斧头：右刃
    p.quadFill([
      [cx + s * 0.055, cy - s * 0.40], [cx + s * 0.34, cy - s * 0.44],
      [cx + s * 0.37, cy - s * 0.08], [cx + s * 0.055, cy - s * 0.04],
    ], sh);
    // 刃口高光
    p.quadFill([
      [cx - s * 0.34, cy - s * 0.44], [cx - s * 0.37, cy - s * 0.08],
      [cx - s * 0.28, cy - s * 0.10], [cx - s * 0.26, cy - s * 0.42],
    ], hi);
    p.quadFill([
      [cx + s * 0.34, cy - s * 0.44], [cx + s * 0.37, cy - s * 0.08],
      [cx + s * 0.30, cy - s * 0.10], [cx + s * 0.28, cy - s * 0.42],
    ], shadeHex(color, 0.48));
    // 刃口亮线（与木柄拉开对比）
    p.polyStroke([[cx - s * 0.345, cy - s * 0.45], [cx - s * 0.375, cy - s * 0.07]],
      'rgba(255, 255, 255, 0.75)', Math.max(1, s * 0.022));
    p.polyStroke([[cx + s * 0.345, cy - s * 0.45], [cx + s * 0.375, cy - s * 0.07]],
      'rgba(255, 255, 255, 0.55)', Math.max(1, s * 0.022));
    // 金箍
    p.rect(cx - s * 0.075, cy - s * 0.08, s * 0.15, s * 0.075, '#FFC107');
    p.rect(cx - s * 0.075, cy - s * 0.04, s * 0.15, s * 0.03, '#FFE082');
  }

  /** 巨锤：木质长柄 + 方形金属锤头 + 金箍 */
  private drawHammerShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    const hi = shadeHex(color, 1.30);
    const mid = shadeHex(color, 0.86);
    const sh = shadeHex(color, 0.55);
    // 木质长柄（比斧柄略粗）
    p.rect(cx - s * 0.050, cy - s * 0.28, s * 0.10, s * 0.80, '#6D4C41');
    p.rect(cx - s * 0.050, cy - s * 0.28, s * 0.035, s * 0.80, '#8D6E63');
    // 金箍（锤头下方）
    p.rect(cx - s * 0.085, cy - s * 0.30, s * 0.17, s * 0.055, '#FFC107');
    p.rect(cx - s * 0.085, cy - s * 0.275, s * 0.17, s * 0.02, '#FFE082');
    // 锤头主体（方形）
    const hx = cx - s * 0.26, hy = cy - s * 0.55;
    const hw = s * 0.52, hh = s * 0.28;
    p.rect(hx, hy, hw, hh, mid);
    // 锤头右面阴影
    p.rect(hx + hw * 0.72, hy, hw * 0.28, hh, sh);
    // 锤头上面高光
    p.rect(hx, hy, hw, hh * 0.18, hi);
    // 锤头棱角描边
    p.polyStroke([
      [hx, hy], [hx + hw, hy], [hx + hw, hy + hh], [hx, hy + hh], [hx, hy],
    ], shadeHex(color, 0.40), Math.max(1.2, s * 0.022));
    // 正面铆钉 4 颗
    const rv = Math.max(1.2, s * 0.028);
    p.circle(hx + hw * 0.22, hy + hh * 0.38, rv, '#FFC107');
    p.circle(hx + hw * 0.50, hy + hh * 0.38, rv, '#FFC107');
    p.circle(hx + hw * 0.22, hy + hh * 0.72, rv, '#FFC107');
    p.circle(hx + hw * 0.50, hy + hh * 0.72, rv, '#FFC107');
  }

  /** 镰刀：木质短柄 + 弧形弯刃 + 金箍 */
  private drawScytheShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    const hi = shadeHex(color, 1.30);
    const mid = shadeHex(color, 0.86);
    const sh = shadeHex(color, 0.55);
    // 木质短柄（垂直向下）
    p.rect(cx - s * 0.040, cy - s * 0.02, s * 0.08, s * 0.62, '#6D4C41');
    p.rect(cx - s * 0.040, cy - s * 0.02, s * 0.028, s * 0.62, '#8D6E63');
    // 金箍（柄顶端）
    p.rect(cx - s * 0.065, cy - s * 0.04, s * 0.13, s * 0.06, '#FFC107');
    // 弯刃主体（从柄顶端向左弯出的月牙形）
    p.quadFill([
      [cx - s * 0.05, cy - s * 0.04],        // 柄顶端 左
      [cx - s * 0.03, cy - s * 0.04],        // 柄顶端 右
      [cx - s * 0.42, cy - s * 0.34],        // 刀刃尖部 右
      [cx - s * 0.38, cy - s * 0.42],        // 刀刃尖部 左
    ], mid);
    // 弯刃上半高光（提亮外弧）
    p.quadFill([
      [cx - s * 0.05, cy - s * 0.04],
      [cx - s * 0.03, cy - s * 0.04],
      [cx - s * 0.34, cy - s * 0.30],
      [cx - s * 0.22, cy - s * 0.18],
    ], hi);
    // 弯刃下半阴影
    p.quadFill([
      [cx - s * 0.38, cy - s * 0.42],
      [cx - s * 0.42, cy - s * 0.34],
      [cx - s * 0.30, cy - s * 0.20],
      [cx - s * 0.20, cy - s * 0.14],
    ], sh);
    // 弯刃亮线（刀刃边缘）
    p.polyStroke([
      [cx - s * 0.38, cy - s * 0.42],
      [cx - s * 0.22, cy - s * 0.36],
      [cx - s * 0.12, cy - s * 0.24],
      [cx - s * 0.06, cy - s * 0.12],
    ], 'rgba(255, 255, 255, 0.70)', Math.max(1, s * 0.022));
    // 弯刃外轮廓描边
    p.polyStroke([
      [cx - s * 0.05, cy - s * 0.04],
      [cx - s * 0.14, cy - s * 0.06],
      [cx - s * 0.24, cy - s * 0.12],
      [cx - s * 0.34, cy - s * 0.22],
      [cx - s * 0.40, cy - s * 0.34],
    ], shadeHex(color, 0.40), Math.max(1, s * 0.02));
  }

  /** 弓：品质色弓臂 + 弓弦 + 握把 */
  private drawBowShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    const limb: number[][] = [
      [cx - s * 0.06, cy - s * 0.46], [cx + s * 0.09, cy - s * 0.34],
      [cx + s * 0.18, cy - s * 0.16], [cx + s * 0.20, cy],
      [cx + s * 0.18, cy + s * 0.16], [cx + s * 0.09, cy + s * 0.34],
      [cx - s * 0.06, cy + s * 0.46],
    ];
    // 弓弦
    p.polyStroke([[cx - s * 0.06, cy - s * 0.46], [cx - s * 0.06, cy + s * 0.46]],
      'rgba(255, 255, 255, 0.75)', Math.max(1, s * 0.018));
    // 弓臂（底色 + 高光）
    p.polyStroke(limb, shadeHex(color, 0.62), Math.max(1.5, s * 0.085));
    p.polyStroke(limb, color, Math.max(1, s * 0.055));
    p.polyStroke(limb, shadeHex(color, 1.35), Math.max(1, s * 0.022));
    // 握把
    p.rect(cx + s * 0.14, cy - s * 0.10, s * 0.10, s * 0.20, '#5D4037');
  }

  /** 法杖：木杖 + 顶部宝石 + 金托 + 光晕 */
  private drawStaffShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    // 光晕
    p.circle(cx, cy - s * 0.42, s * 0.20, 'rgba(255, 255, 255, 0.12)');
    // 木杖
    p.rect(cx - s * 0.038, cy - s * 0.30, s * 0.076, s * 0.78, '#6D4C41');
    p.rect(cx - s * 0.038, cy - s * 0.30, s * 0.026, s * 0.78, '#8D6E63');
    // 金托
    p.quadFill([
      [cx - s * 0.085, cy - s * 0.27], [cx + s * 0.085, cy - s * 0.27],
      [cx + s * 0.055, cy - s * 0.36], [cx - s * 0.055, cy - s * 0.36],
    ], '#FFC107');
    // 宝石
    p.circle(cx, cy - s * 0.45, s * 0.115, color);
    p.circle(cx - s * 0.035, cy - s * 0.485, s * 0.045, shadeHex(color, 1.55));
    p.circleStroke(cx, cy - s * 0.45, s * 0.115, shadeHex(color, 0.55), Math.max(1, s * 0.02));
    // 杖尾金箍
    p.rect(cx - s * 0.05, cy + s * 0.42, s * 0.10, s * 0.055, '#FFC107');
  }

  /** 长矛：木杆 + 品质色矛尖 + 金箍 */
  private drawSpearShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    // 木杆
    p.rect(cx - s * 0.032, cy - s * 0.28, s * 0.064, s * 0.80, '#6D4C41');
    p.rect(cx - s * 0.032, cy - s * 0.28, s * 0.022, s * 0.80, '#8D6E63');
    // 矛尖
    p.quadFill([[cx - s * 0.075, cy - s * 0.28], [cx + s * 0.075, cy - s * 0.28], [cx, cy - s * 0.56]], color);
    p.quadFill([[cx - s * 0.075, cy - s * 0.28], [cx, cy - s * 0.28], [cx, cy - s * 0.56]], shadeHex(color, 1.32));
    // 金箍
    p.rect(cx - s * 0.058, cy - s * 0.26, s * 0.116, s * 0.05, '#FFC107');
  }

  /** 弩：横向弓臂 + 弓弦 + 竖柄 + 箭 */
  private drawCrossbowShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    // 弓臂
    p.polyStroke([
      [cx - s * 0.36, cy - s * 0.22], [cx - s * 0.18, cy - s * 0.10],
      [cx + s * 0.18, cy - s * 0.10], [cx + s * 0.36, cy - s * 0.22],
    ], shadeHex(color, 0.70), Math.max(1.5, s * 0.09));
    p.polyStroke([
      [cx - s * 0.36, cy - s * 0.22], [cx - s * 0.18, cy - s * 0.10],
      [cx + s * 0.18, cy - s * 0.10], [cx + s * 0.36, cy - s * 0.22],
    ], color, Math.max(1, s * 0.055));
    // 弓弦
    p.polyStroke([[cx - s * 0.36, cy - s * 0.22], [cx + s * 0.36, cy - s * 0.22]],
      'rgba(255, 255, 255, 0.7)', Math.max(1, s * 0.018));
    // 竖柄
    p.rect(cx - s * 0.04, cy - s * 0.14, s * 0.08, s * 0.62, '#6D4C41');
    // 箭杆 + 箭头
    p.rect(cx - s * 0.015, cy - s * 0.44, s * 0.03, s * 0.36, '#8D6E63');
    p.quadFill([[cx - s * 0.045, cy - s * 0.42], [cx + s * 0.045, cy - s * 0.42], [cx, cy - s * 0.54]], color);
  }

  /** 火焰喷管：金属管身 + 喷嘴 + 火焰 + 握把 */
  private drawGunShape(cx: number, cy: number, s: number, color: string): void {
    const p = this.p;
    // 火焰（在喷嘴上方）
    p.quadFill([[cx - s * 0.075, cy - s * 0.26], [cx + s * 0.075, cy - s * 0.26], [cx, cy - s * 0.54]], '#FF7043');
    p.quadFill([[cx - s * 0.038, cy - s * 0.26], [cx + s * 0.038, cy - s * 0.26], [cx, cy - s * 0.45]], '#FFD54F');
    // 管身
    p.rect(cx - s * 0.10, cy - s * 0.14, s * 0.20, s * 0.62, '#455A64');
    p.rect(cx - s * 0.10, cy - s * 0.14, s * 0.06, s * 0.62, '#607D8B');
    // 喷嘴
    p.quadFill([
      [cx - s * 0.13, cy - s * 0.14], [cx + s * 0.13, cy - s * 0.14],
      [cx + s * 0.085, cy - s * 0.28], [cx - s * 0.085, cy - s * 0.28],
    ], '#37474F');
    // 品质色条纹
    p.rect(cx - s * 0.10, cy + s * 0.10, s * 0.20, s * 0.06, color);
    // 握把
    p.rect(cx - s * 0.05, cy + s * 0.30, s * 0.10, s * 0.18, '#5D4037');
  }

  private drawJoystick(d: HudData): void {
    const u = this.u;
    const c = this.joyCenter;
    const r = this.joyR;
    this.p.setAlpha(d.joyActive ? 0.92 : 0.62);
    this.p.circle(c.x, c.y, r, 'rgba(8, 14, 22, 0.42)');
    this.p.circleStroke(c.x, c.y, r, 'rgba(255, 255, 255, 0.30)', 2 * u);
    this.p.circleStroke(c.x, c.y, r - 5 * u, 'rgba(255, 255, 255, 0.10)', 1);
    this.p.setAlpha(1);

    const tx = c.x + d.joyX * r * 0.55;
    const ty = c.y + d.joyY * r * 0.55;
    this.p.circle(tx, ty, r * 0.34, 'rgba(255, 255, 255, 0.26)');
    this.p.circleStroke(tx, ty, r * 0.34, 'rgba(255, 255, 255, 0.55)', 1.5 * u);

    // v4.1 死区可视化：中心 18% 半径用一圈小点标出，轻推无效时玩家知道「没到启动线」
    {
      const dz = r * 0.18;
      const dots = 10;
      this.p.setAlpha(d.joyActive ? 0.62 : 0.34);
      for (let i = 0; i < dots; i++) {
        const a = (i / dots) * Math.PI * 2;
        this.p.circle(c.x + Math.cos(a) * dz, c.y + Math.sin(a) * dz, 1.1 * u, 'rgba(255,255,255,0.75)');
      }
      this.p.setAlpha(1);
    }

    // 冲刺态：摇杆外圈转青色 + 顶部「冲刺」小字，让玩家明确知道推满已触发加速
    if (d.sprinting) {
      const pulse = 0.55 + 0.45 * Math.sin(d.time * 7.5);
      this.p.setAlpha(0.5 + pulse * 0.5);
      this.p.circleStroke(c.x, c.y, r + 3 * u, '#4DD0E1', 2 * u);
      // 「冲刺」放到摇杆右侧空白处：正上方是消耗品栏，压上去会互相遮挡
      this.p.text('冲刺', c.x + r + 16 * u, c.y, {
        size: 9.5 * u, color: '#4DD0E1', align: 'left',
        stroke: 'rgba(0,0,0,0.6)', strokeWidth: 3,
      });
      this.p.setAlpha(1);
    }
  }

  private drawButtons(d: HudData): void {
    const u0 = this.u;
    this.roundButton(this.btnAttack.x, this.btnAttack.y, this.btnAttack.r, RED, '攻击');
    // 按住攻击键（自动连击）时外圈扩散脉冲：玩家能确认「按住已生效」，不用反复点
    if (d.atkHolding) {
      const pulse = 0.5 + 0.5 * Math.sin(d.time * 9);
      const r0 = this.btnAttack.r;
      this.p.setAlpha(0.45 + pulse * 0.5);
      this.p.circleStroke(this.btnAttack.x, this.btnAttack.y, r0 + 6 * u0 + pulse * 4 * u0, '#FFEBEE', 3 * u0);
      this.p.setAlpha(0.22 + pulse * 0.25);
      this.p.circleStroke(this.btnAttack.x, this.btnAttack.y, r0 + 12 * u0 + pulse * 6 * u0, '#FF8A80', 2 * u0);
      this.p.setAlpha(1);
    }
    // v4.2 三段连击计数：第二/三段时攻击键上方显示 ×2 / ×3，连段节奏看得见
    const chain = d.meleeChain || 0;
    if (chain >= 2) {
      const bx = this.btnAttack.x;
      const by = this.btnAttack.y - this.btnAttack.r - 8 * u0;
      this.p.glow(bx, by, 15 * u0, '#FFB74D', 0.18);
      this.p.text(`×${chain}`, bx, by, {
        size: 11 * u0, color: '#FFCC80', align: 'center',
        stroke: 'rgba(60,20,0,0.75)', strokeWidth: 3,
      });
    }
    this.roundButton(this.btnJump.x, this.btnJump.y, this.btnJump.r, GREEN, '跳跃');
    this.roundButton(this.btnPlace.x, this.btnPlace.y, this.btnPlace.r, '#42A5F5', '放置');
    // v4.2 连放提示：按住放置键时蓝色外圈脉冲 + 「连放」小字，砌长墙不用一格格点
    if (d.placeHolding) {
      const pulse = 0.5 + 0.5 * Math.sin(d.time * 8);
      this.p.setAlpha(0.4 + pulse * 0.5);
      this.p.circleStroke(this.btnPlace.x, this.btnPlace.y,
        this.btnPlace.r + 4 * u0 + pulse * 3 * u0, '#82B1FF', 2.4 * u0);
      this.p.setAlpha(1);
      this.p.text('连放', this.btnPlace.x, this.btnPlace.y + this.btnPlace.r + 6 * u0, {
        size: 7.5 * u0, color: '#90CAF9', align: 'center',
        stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    }
    // 斗兽场内只能放不能拆，「破坏」灰化
    this.roundButton(this.btnBreak.x, this.btnBreak.y, this.btnBreak.r,
      this.mode === 'arena' ? '#616161' : ORANGE, '破坏');
  }

  /** 开局 6 秒内给右上角图标按钮打中文标签：新手不必猜图标，过了新手期自动淡出 */
  private drawButtonLabels(d: HudData): void {
    if (d.runT <= 0 || d.runT > 6) return;
    const u = this.u;
    const alpha = Math.min(1, Math.max(0, (6 - d.runT) / 1.2));
    const list: Array<[Rect, string]> = [
      [this.shareBtn, '分享'],
      [this.musicBtn, '音乐'],
      [this.bagBtn, '背包'],
      [this.charBtn, '角色'],
      [this.pauseBtn, '暂停'],
    ];
    this.p.setAlpha(alpha * 0.92);
    for (const it of list) {
      const r = it[0];
      // 标签挂在图标下方（原来在图标上方 45u，正好压在顶部罗盘 45~59u 那条上）
      this.p.text(it[1], r.x + r.w / 2, r.y + r.h + 6 * u, {
        size: 8 * u, color: 'rgba(255,255,255,0.92)', align: 'center',
        stroke: 'rgba(0,0,0,0.55)', strokeWidth: 3,
      });
    }
    this.p.setAlpha(1);
  }

  /**
   * 战斗反馈层：① 低血边缘红晕呼吸 ② 受击方向红弧 ③ 连杀浮层 ④ 波次结算浮层。
   * 四者都只画在最上层，不拦截任何操作。
   */
  private drawCombatFeedback(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;

    // ① 低血（<30%）：四条边红晕随呼吸脉动，血越少越明显
    // 强度压到原来的一半：原先整屏发红，HUD 和怪物都被染掉，反而看不清自己在哪
    const hpRatio = d.maxHp > 0 ? Math.max(0, d.hp / d.maxHp) : 1;
    if (d.state === 'playing' && hpRatio > 0 && hpRatio < 0.3) {
      const pulse = 0.5 + 0.5 * Math.sin(d.time * 5.4);
      const a = (0.10 + pulse * 0.12) * (1 - hpRatio / 0.3);
      const col = `rgba(229,57,53,${a.toFixed(3)})`;
      const zero = 'rgba(229,57,53,0)';
      const band = 40 * u;
      p.vGrad(0, 0, W, band, [col, zero], 6);
      p.vGrad(0, H - band, W, band, [zero, col], 6);
      p.hGrad(0, 0, band, H, [col, zero], 6);
      p.hGrad(W - band, 0, band, H, [zero, col], 6);
      // 四角再补一点红雾，只留上下两角，减少每帧绘制次数（低血时最需要帧率）
      const cg = Math.min(0.3, a * 0.8);
      p.glow(0, 0, 90 * u, '#E53935', cg);
      p.glow(W, H, 90 * u, '#E53935', cg);
    }

    // ② 受击方向：屏幕边缘红弧 + 三角楔，指向伤害来源（正 = 右手边，前方 = 屏幕上方）
    if (d.hurtDir !== null && d.hurtDirAlpha > 0.01) {
      p.setAlpha(d.hurtDirAlpha);
      const ang = d.hurtDir;
      // 指示器收进安全区：原来按 0.42W/0.40H 贴边，正上/正下方会压到波次条与快捷栏，
      // 现在半径收到 0.36W/0.33H 并把 Y 夹在 [104u, H-140u]，始终落在战斗视野内
      const cx0 = W / 2 + Math.sin(ang) * W * 0.36;
      const cy0 = H / 2 - Math.cos(ang) * H * 0.33;
      const cx = cx0;
      const cy = Math.max(128 * u + this.safeTop, Math.min(H - 140 * u, cy0));
      p.circleStroke(cx, cy, 13 * u, 'rgba(255,82,82,0.95)', 3.2 * u);
      p.circle(cx, cy, 5 * u, 'rgba(255,138,128,0.9)');
      // 指向屏幕中心的小三角：一眼看出威胁来自哪个方向
      const tx = Math.sin(ang);
      const ty = -Math.cos(ang);
      const px = -ty;
      const py = tx;
      const tip = 8 * u;
      const half = 6 * u;
      p.quadFill([
        [cx - tx * tip, cy - ty * tip],
        [cx - tx * tip + px * half, cy - ty * tip + py * half],
        [cx - tx * tip - px * half, cy - ty * tip - py * half],
      ], 'rgba(255,110,110,0.95)');
      // 弧旁伤害数字：往画面内侧偏，贴边时不会压到波次条 / 快捷栏
      const hv = d.hurtVal || 0;
      if (hv > 0) {
        p.text(`-${hv}`, cx - tx * 24 * u, cy - ty * 24 * u, {
          size: 13 * u, color: '#FF8A80', align: 'center',
          stroke: 'rgba(60, 0, 0, 0.8)', strokeWidth: 4,
        });
      }
      p.setAlpha(1);
    }

    // ③ 连杀浮层：5 连起显示在顶部波次条下方居中，连杀越高颜色越烫
    if (d.combo >= 5 && d.comboAlpha > 0.01) {
      const hot = d.combo >= 15;
      const legend = d.combo >= 50; // 50+ 进入「神话」配色（紫红）
      const x = W / 2;
      // 波次条底边在 42u+st；再往下让 22u 给呼吸空间，且避开 BOSS 大血条（52u 行下方 92u）
      // 提示条（100~124u）显示时再让一档，避免「连杀 ×N」正好压在新手引导上
      const y = (d.hintAlpha > 0.01 ? 142 : 104) * u + this.safeTop;
      const accent = legend ? '#E040FB' : hot ? '#FF7043' : '#FFD54F';
      p.setAlpha(d.comboAlpha);
      p.glow(x, y, 26 * u, accent, 0.22);
      // 50+ 连杀额外加一圈外环
      if (legend) p.circleStroke(x, y, 32 * u, '#E040FB', 1.5 * u);
      p.text(`连杀 ×${d.combo}`, x, y, {
        size: (20 + Math.min(10, d.combo - 5)) * u,
        color: accent, align: 'center',
        stroke: 'rgba(60,20,0,0.72)', strokeWidth: 5,
      });
      // 连杀倒计时细条：直观显示「还有多久断连」，比单纯淡出更有紧迫感
      const left = Math.max(0, Math.min(1, d.comboLeft === undefined ? 1 : d.comboLeft));
      const barW = 64 * u;
      const barY = y + 17 * u;
      p.fillRR(x - barW / 2, barY, barW, 2.5 * u, 1.25 * u, 'rgba(0,0,0,0.45)');
      p.fillRR(x - barW / 2, barY, Math.max(2.5 * u, barW * left), 2.5 * u, 1.25 * u, accent);
      p.setAlpha(1);
    }

    // v4.2 连杀中断：断了给一行灰字并向上飘走，比数字直接消失更清楚「刚断了多少」
    if (d.comboBreak && d.comboBreak.t > 0.01 && d.combo < 5) {
      const cb = d.comboBreak;
      const k = Math.min(1, cb.t / 1.1);
      p.setAlpha(k * 0.8);
      p.text(`连杀 ×${cb.n} 中断`, W / 2,
        (d.hintAlpha > 0.01 ? 142 : 104) * u + this.safeTop + (1 - k) * 8 * u, {
        size: 11 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
        stroke: 'rgba(0,0,0,0.5)', strokeWidth: 3,
      });
      p.setAlpha(1);
    }

    // ④ 波次结算浮层：清场瞬间报本波击杀与耗时（放低到横幅下方，避免压住通关横幅的副标题）
    if (d.waveSettle && d.waveSettleAlpha > 0.01) {
      const s = d.waveSettle;
      const w = 186 * u;
      const h = 66 * u;
      const x = W / 2 - w / 2;
      // 放在通关横幅副标题（H*0.34+22u）与宝箱提示条之间，三段文字互不遮挡
      const y = H * 0.43;
      p.setAlpha(d.waveSettleAlpha);
      p.fillRR(x, y, w, h, 12 * u, 'rgba(10, 26, 18, 0.84)');
      p.strokeRR(x, y, w, h, 12 * u, 'rgba(123, 227, 138, 0.55)', 1.2 * u);
      p.text(`第 ${s.wave} 波 · 清场`, W / 2, y + 14 * u, {
        size: 11.5 * u, color: '#7BE38A', align: 'center',
      });
      p.text(`击杀 ${s.kills} · 用时 ${s.used}s · 奖励 +10 生命`, W / 2, y + 32 * u, {
        size: 9.5 * u, color: 'rgba(255,255,255,0.88)', align: 'center',
      });
      // v4.0 与上一波用时对比：快慢一行字给出，连续清场时有明确的"越打越顺"反馈
      if (s.prev && s.prev > 0) {
        const diff = Math.round((s.prev - s.used) * 10) / 10;
        const faster = diff > 0;
        const txt = Math.abs(diff) < 0.5 ? '与上波持平'
          : faster ? `比上波快 ${Math.abs(diff)}s` : `比上波慢 ${Math.abs(diff)}s`;
        p.text(txt, W / 2, y + 45 * u, {
          size: 8.5 * u, color: faster ? '#9BE7B0' : 'rgba(255, 171, 145, 0.9)', align: 'center',
        });
      }
      // v4.2 清场效率：平均每秒击杀，比单纯看「用时」更直接反映这一波打得顺不顺
      if (s.used > 0.1) {
        p.text(`效率 ${(s.kills / s.used).toFixed(1)} 只/秒`, W / 2, y + 57 * u, {
          size: 8 * u, color: 'rgba(255,255,255,0.6)', align: 'center',
        });
      }
      p.setAlpha(1);
    }
    // ⑤ v4.1 冲刺速度线：屏幕左右边缘向内的短斜线，速度感来自边缘而不是画面中心
    if (d.sprinting && d.overlay === 'none') {
      const t = d.time;
      p.setAlpha(0.16);
      for (let i = 0; i < 7; i++) {
        const yy = (118 + i * 24) * u + Math.sin(t * 4 + i * 1.7) * 5 * u;
        const off = ((t * 150 + i * 47) % 46) * u;
        const len = (22 + (i % 3) * 10) * u;
        p.rect(4 * u + off * 0.35, yy, len, 1.6 * u, '#B2EBF2');
        p.rect(W - 4 * u - off * 0.35 - len, yy + 9 * u, len, 1.6 * u, '#B2EBF2');
      }
      p.setAlpha(1);
    }
  }

  private drawPauseButton(): void {
    const u = this.u;
    const b = this.pauseBtn;
    this.p.fillRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(8, 14, 22, 0.58)');
    this.p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(255, 255, 255, 0.18)', 1);
    this.p.rect(b.x + b.w * 0.33, b.y + b.h * 0.28, 3 * u, b.h * 0.44, WHITE);
    this.p.rect(b.x + b.w * 0.56, b.y + b.h * 0.28, 3 * u, b.h * 0.44, WHITE);
  }

  private drawCharButton(): void {
    const u = this.u;
    const b = this.charBtn;
    this.p.fillRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(8, 14, 22, 0.58)');
    this.p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(255, 255, 255, 0.18)', 1);
    const cx = b.x + b.w / 2;
    this.p.circle(cx, b.y + b.h * 0.34, b.w * 0.16, WHITE);
    this.p.fillRR(cx - b.w * 0.22, b.y + b.h * 0.52, b.w * 0.44, b.h * 0.3, 4 * u, WHITE);
  }

  /** 背包按钮：袋子图标（袋身 + 提手） */
  private drawBagButton(): void {
    const u = this.u;
    const b = this.bagBtn;
    this.p.fillRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(8, 14, 22, 0.58)');
    this.p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, 'rgba(255, 255, 255, 0.18)', 1);
    const cx = b.x + b.w / 2;
    // 袋身
    this.p.fillRR(cx - b.w * 0.26, b.y + b.h * 0.42, b.w * 0.52, b.h * 0.42, 4 * u, '#FFB74D');
    // 袋口
    this.p.fillRR(cx - b.w * 0.22, b.y + b.h * 0.34, b.w * 0.44, b.h * 0.12, 2 * u, '#FFA726');
    // 提手（弧线）
    this.p.ellStroke(cx, b.y + b.h * 0.34, b.w * 0.18, b.h * 0.16, 0, WHITE, 2 * u);
  }

  /** 视角切换按钮（眼睛图标）：第一人称/第三人称 */
  private drawViewButton(d: HudData): void {
    const u = this.u;
    const b = this.viewBtn;
    const third = d.viewMode === 1;
    this.p.fillRR(b.x, b.y, b.w, b.h, 8 * u, third ? 'rgba(126, 227, 196, 0.28)' : 'rgba(8, 14, 22, 0.34)');
    this.p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, third ? 'rgba(126, 227, 196, 0.9)' : 'rgba(255, 255, 255, 0.12)', 1);
    // 眼睛形状
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    if (this.iconFrames['eye']) {
      this.p.iconAt('eye', cx, cy, b.w * 0.6, third ? '#7EE3C4' : '#FFFFFF');
    } else {
      const ew = b.w * 0.42;
      const eh = b.h * 0.26;
      this.p.ellStroke(cx, cy, ew, eh, 0, WHITE, 1.8 * u);
      this.p.circle(cx, cy, b.w * 0.13, WHITE);
      this.p.circle(cx, cy, b.w * 0.06, '#0b1220');
    }
  }

  private drawMusicButton(d: HudData): void {
    const u = this.u;
    const b = this.musicBtn;
    const on = this.musicOn;
    this.p.fillRR(b.x, b.y, b.w, b.h, 8 * u, on ? 'rgba(143, 221, 106, 0.20)' : 'rgba(8, 14, 22, 0.34)');
    this.p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, on ? 'rgba(143, 221, 106, 0.85)' : 'rgba(255, 255, 255, 0.12)', 1);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    if (this.iconFrames['music']) {
      this.p.iconAt('music', cx, cy, b.w * 0.62, on ? '#8FDD6A' : '#6A7488');
    } else {
      this.p.text('♪', cx, cy + 1 * u, { size: 17 * u, color: on ? '#8FDD6A' : '#6A7488', align: 'center' });
    }
    if (!on) {
      // 关闭状态：红色斜线覆盖
      const dx = b.w * 0.3;
      this.p.polyStroke([[cx - dx, cy + dx], [cx + dx, cy - dx]], '#EF5350', 2.2 * u, false);
    } else {
      // v4.1 播放律动：按钮底部三根小竖条随节拍跳动，确认"音乐在响"
      const bw2 = b.w * 0.52;
      const bx2 = cx - bw2 / 2;
      for (let i = 0; i < 3; i++) {
        const hgt = (3 + 3.2 * (0.5 + 0.5 * Math.sin(d.time * 7 + i * 1.9))) * u;
        this.p.rect(bx2 + i * (bw2 / 3) + 1 * u, b.y + b.h - 4 * u - hgt, bw2 / 5, hgt,
          'rgba(143, 221, 106, 0.75)');
      }
    }
  }

  /** 右上角分享按钮：点击展开「转发好友 / 朋友圈 / 海报」三项 */
  private drawShareButton(d: HudData): void {
    if (d.state !== 'playing') {
      this.shareOpen = false;
      return;
    }
    if (d.overlay !== 'none') this.shareOpen = false;

    const u = this.u;
    const b = this.shareBtn;
    const p = this.p;
    const active = this.shareOpen;
    const accent = active ? '#7FE3FF' : '#9FB3C8';

    p.fillRR(b.x, b.y, b.w, b.h, 8 * u, active ? 'rgba(60, 170, 220, 0.24)' : 'rgba(8, 14, 22, 0.34)');
    p.strokeRR(b.x, b.y, b.w, b.h, 8 * u, active ? '#7FE3FF' : 'rgba(255, 255, 255, 0.12)', 1);

    // 经典「分享」图标：三个节点 + 两条连线
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const r1 = 2.6 * u;
    const rx = cx + 5.4 * u;
    const lx = cx - 5.4 * u;
    const ty = cy - 4.6 * u;
    const by = cy + 4.6 * u;
    p.polyStroke([[lx + r1, cy], [rx - r1, ty + r1 * 0.6]], accent, 1.4 * u, false);
    p.polyStroke([[lx + r1, cy], [rx - r1, by - r1 * 0.6]], accent, 1.4 * u, false);
    p.circle(lx, cy, r1, accent);
    p.circle(rx, ty, r1, accent);
    p.circle(rx, by, r1, accent);

    if (!this.shareOpen) return;

    // 展开面板
    const first = this.shareItems[0];
    const last = this.shareItems[2];
    const pad = 6 * u;
    const px = first.x - pad;
    const py = first.y - pad;
    const pw = first.w + pad * 2;
    const ph = last.y + last.h - first.y + pad * 2;
    p.fillRR(px, py, pw, ph, 10 * u, 'rgba(8, 12, 22, 0.94)');
    p.strokeRR(px, py, pw, ph, 10 * u, 'rgba(127, 227, 255, 0.42)', 1.2 * u);

    // v4.1 分享海报预览：展开分享面板时，左侧先给出海报小样（本局波次/击杀/称号）
    {
      const wp = 86 * u;
      const hp = 102 * u;
      const wx = px - 8 * u - wp;
      const wy = py + 30 * u;
      if (wx > 6 * u) {
        p.fillRR(wx, wy, wp, hp, 8 * u, 'rgba(10, 18, 30, 0.92)');
        p.strokeRR(wx, wy, wp, hp, 8 * u, 'rgba(127, 227, 255, 0.35)', 1);
        p.fillRR(wx + 3 * u, wy + 3 * u, wp - 6 * u, 46 * u, 6 * u, 'rgba(74, 138, 196, 0.42)');
        p.rect(wx + 3 * u, wy + 37 * u, wp - 6 * u, 12 * u, 'rgba(76, 132, 76, 0.62)');
        // 人物剪影：头 + 身体 + 剑，和游戏里的体素小人同构
        const mx = wx + wp * 0.5;
        p.rect(mx - 4 * u, wy + 18 * u, 8 * u, 8 * u, '#E8C39E');
        p.rect(mx - 5 * u, wy + 26 * u, 10 * u, 14 * u, '#1E88E5');
        p.rect(mx + 6 * u, wy + 16 * u, 2.4 * u, 18 * u, '#FFD54F');
        const tdef = TITLE_DEFS[Math.max(0, Math.min(TITLE_DEFS.length - 1, d.titleLevel))];
        p.text('寻宝战绩', wx + wp / 2, wy + 56 * u, { size: 8 * u, color: 'rgba(255,255,255,0.6)', align: 'center' });
        p.text(`第 ${d.wave} 波`, wx + wp / 2, wy + 70 * u, {
          size: 15 * u, color: '#FFD54F', align: 'center', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 2,
        });
        p.text(`${d.kills} 击杀`, wx + wp / 2, wy + 84 * u, { size: 8.5 * u, color: '#B9F6CA', align: 'center' });
        p.text(`Lv.${d.titleLevel} ${tdef.name}`, wx + wp / 2, wy + 95 * u, {
          size: 7 * u, color: tdef.color, align: 'center',
        });
      }
    }

    const labels = ['转发给好友', '分享朋友圈', '生成分享海报'];
    const icons = ['↗', '◎', '▣'];
    for (let i = 0; i < this.shareItems.length; i++) {
      const it = this.shareItems[i];
      p.fillRR(it.x + 3 * u, it.y + 2 * u, it.w - 6 * u, it.h - 4 * u, 7 * u, 'rgba(24, 38, 58, 0.9)');
      p.strokeRR(it.x + 3 * u, it.y + 2 * u, it.w - 6 * u, it.h - 4 * u, 7 * u, 'rgba(127, 227, 255, 0.22)', 1 * u);
      p.text(icons[i], it.x + 16 * u, it.y + it.h / 2, { size: 14 * u, color: '#7FE3FF', align: 'center' });
      p.text(labels[i], it.x + 30 * u, it.y + it.h / 2, { size: 12.5 * u, color: '#DCE9F5', align: 'left' });
    }
  }

  /** 左上角金币面板：金币图标 + 数量，拾取时弹跳并迸发金色粒子 */
  private drawCoinPanel(d: HudData): void {
    const u = this.u;
    const r = this.coinPanel;
    const p = this.p;
    const dt = this.lastDrawT < 0 ? 0.016 : Math.min(0.05, Math.max(0, d.time - this.lastDrawT));
    this.lastDrawT = d.time;

    if (this.coinShown < 0) { this.coinShown = d.coins; this.coinRoll = d.coins; }
    else if (d.coins > this.coinShown) {
      this.coinPunch = 1;
      this.spawnCoinBurst(d.coins - this.coinShown);
      this.coinShown = d.coins;
    } else if (d.coins !== this.coinShown) { this.coinShown = d.coins; this.coinRoll = d.coins; }
    // v4.0 数字滚动：本次金币增加时从旧值快速追上，配合粒子让"赚到钱"更有实感
    if (this.coinRoll < this.coinShown) {
      const step = Math.max(1, (this.coinShown - this.coinRoll) * Math.min(1, dt * 9));
      this.coinRoll = Math.min(this.coinShown, this.coinRoll + step);
    }
    // v4.1 收益速率：6s 采样窗口换算成「+N/分」，长期玩家能判断这局赚得快不快
    if (this.coinRateBase < 0) { this.coinRateBase = d.coins; this.coinRateT = 0; }
    this.coinRateT += dt;
    if (this.coinRateT >= 6) {
      this.coinRate = Math.max(0, Math.min(9999, (d.coins - this.coinRateBase) / this.coinRateT * 60));
      this.coinRateBase = d.coins;
      this.coinRateT = 0;
    }
    this.coinRateShow += (this.coinRate - this.coinRateShow) * Math.min(1, dt * 3);
    if (d.runT > 8 && this.coinRateShow >= 1) {
      p.text(`+${Math.round(this.coinRateShow)}/分`, r.x + 2 * u, r.y - 4 * u, {
        size: 6.5 * u, color: 'rgba(255, 224, 130, 0.78)', align: 'left',
        stroke: 'rgba(0,0,0,0.55)', strokeWidth: 2,
      });
    }

    this.coinPunch = Math.max(0, this.coinPunch - dt * 3.4);
    const k = this.coinPunch;
    const sc = 1 + 0.26 * k;
    const cy = r.y + r.h / 2;

    if (k > 0.01) p.glow(r.x + 14 * u, cy, 26 * u * (0.8 + k * 0.6), '#FFD54F', 0.22 * k);
    p.fillRR(r.x, r.y, r.w, r.h, r.h / 2, 'rgba(10, 16, 26, 0.66)');
    p.strokeRR(r.x, r.y, r.w, r.h, r.h / 2, k > 0.01 ? 'rgba(255, 213, 79, 0.95)' : 'rgba(255, 213, 79, 0.5)', 1.1 * u);
    p.rect(r.x + r.w * 0.5, r.y + 3 * u, 1 * u, r.h - 6 * u, 'rgba(255, 213, 79, 0.16)');

    this.drawCoinIcon(r.x + 13 * u, cy, 7.4 * u * sc);
    p.text(fmtCoins(Math.round(this.coinRoll < 0 ? d.coins : this.coinRoll)), r.x + 25 * u, cy, {
      size: 12.5 * u * sc, color: '#FFE082', align: 'left',
      stroke: '#3E2A00', strokeWidth: 3 * u,
    });

    // v4.2 本局收益：面板右半区补「本局 +N」，永久金币和这一局赚的分开看
    const rc = Math.max(0, Math.floor(d.runCoins || 0));
    if (rc > 0) {
      p.text(`本局 +${fmtCoins(rc)}`, r.x + r.w - 5 * u, cy, {
        size: 6.5 * u, color: 'rgba(255, 224, 130, 0.72)', align: 'right',
        stroke: 'rgba(0,0,0,0.5)', strokeWidth: 2,
      });
    }

    // 金色粒子
    for (let i = this.coinSparks.length - 1; i >= 0; i--) {
      const s = this.coinSparks[i];
      s.t -= dt;
      if (s.t <= 0) { this.coinSparks.splice(i, 1); continue; }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 120 * u * dt;
      const a = Math.max(0, s.t / s.ttl);
      p.circle(s.x, s.y, 2.2 * u * a + 0.4 * u, a > 0.5 ? '#FFF59D' : '#FFD54F', a);
    }
    // +N 飘字
    // 「+N」飘字已移除：面板右半区已有「本局 +N」，原飘字还会压到称号徽章上
    this.coinPops.length = 0;
  }

  /** 金币图标：优先使用 freegameui PNG 图标；未就绪时回退矢量绘制 */
  private drawCoinIcon(cx: number, cy: number, rr: number): void {
    if (this.iconFrames['coin']) {
      this.p.iconAt('coin', cx, cy, rr * 2.2, '#FFCE3A');
      return;
    }
    const p = this.p;
    const u = this.u;
    p.circle(cx, cy, rr, '#FFC107');
    p.circleStroke(cx, cy, rr, '#FFE082', 1.3 * u);
    p.circle(cx, cy, rr * 0.62, '#FFD54F');
    p.rect(cx - rr * 0.26, cy - rr * 0.26, rr * 0.52, rr * 0.52, '#6B4700');
    p.circleStroke(cx, cy, rr * 0.78, 'rgba(255, 255, 255, 0.35)', 1 * u);
  }

  /** 拾取金币时：面板迸发金色粒子 + 「+N」飘字 */
  private spawnCoinBurst(gain: number): void {
    const u = this.u;
    const r = this.coinPanel;
    const cx = r.x + 13 * u;
    const cy = r.y + r.h / 2;
    const n = Math.min(16, 8 + gain);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (40 + Math.random() * 90) * u;
      const ttl = 0.45 + Math.random() * 0.25;
      this.coinSparks.push({
        x: cx, y: cy,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40 * u,
        t: ttl, ttl,
      });
    }
  }

  /** 拾取的金币从屏幕位置沿抛物线飞向金币面板 */
  private drawCoinFlies(d: HudData): void {
    const u = this.u;
    const r = this.coinPanel;
    const p = this.p;
    const tx = r.x + 13 * u;
    const ty = r.y + r.h / 2;
    for (const f of d.coinFlies) {
      const prog = Math.min(1, Math.max(0, f.p));
      if (prog >= 0.995) continue;
      // 拖尾
      for (let k = 3; k >= 1; k--) {
        const pk = Math.max(0, prog - k * 0.055);
        const e = pk * pk * (3 - 2 * pk);
        const x = f.x0 + (tx - f.x0) * e;
        const y = f.y0 + (ty - f.y0) * e - Math.sin(Math.PI * pk) * 78 * u;
        p.circle(x, y, (4.6 - k) * u, '#FFD54F', 0.26 - k * 0.05);
      }
      const e = prog * prog * (3 - 2 * prog);
      const x = f.x0 + (tx - f.x0) * e;
      const y = f.y0 + (ty - f.y0) * e - Math.sin(Math.PI * prog) * 78 * u;
      const rr = (5 - prog * 1.8) * u;
      const a = 1 - prog * 0.35;
      p.glow(x, y, rr * 3, '#FFD54F', 0.2 * a);
      p.circle(x, y, rr, '#FFD54F', a);
      p.circle(x, y, rr * 0.62, '#FFF59D', a);
      p.rect(x - rr * 0.22, y - rr * 0.22, rr * 0.44, rr * 0.44, 'rgba(122, 75, 0, 0.9)');
    }
  }

  /** 右侧中部「绝世武器」：与大招同风格的紫金水晶剑、旋转符文与环绕星光 */
  private drawLegendButton(d: HudData): void {
    const u = this.u;
    const b = this.legendBtn;
    const ready = d.legendReady;
    if (d.state !== 'playing' || d.overlay !== 'none') return;
    const p = this.p;
    const pulse = 0.5 + 0.5 * Math.sin(d.time * (Math.PI * 2 / 1.6));
    const purple = ready ? '#B388FF' : '#697080';
    const gold = ready ? '#FFD54F' : '#77736A';

    p.glow(b.x, b.y, b.r * 2.15, '#7C4DFF', ready ? 0.20 + pulse * 0.15 : 0.08);
    p.glow(b.x, b.y, b.r * 1.75, '#FFD54F', ready ? 0.14 + pulse * 0.12 : 0.04);
    p.fillRR(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2, b.r, 'rgba(8, 10, 25, 0.82)');
    p.circle(b.x, b.y, b.r * 0.88, 'rgba(91, 45, 145, 0.24)');
    p.circleStroke(b.x, b.y, b.r, gold, 1.7 * u);
    p.circleStroke(b.x, b.y, b.r - 3 * u, 'rgba(209, 179, 255, 0.34)', 0.8 * u);

    // 双层旋转外弧与四枚星芒，让静态轮廓也有技能图标般的动态华丽感
    const rot = d.time * 0.85;
    p.ellStroke(b.x, b.y, b.r + 3.5 * u, b.r + 3.5 * u, 0, purple, 1.5 * u, ready ? 0.9 : 0.35, rot, rot + 1.65, false);
    p.ellStroke(b.x, b.y, b.r + 3.5 * u, b.r + 3.5 * u, 0, gold, 1.1 * u, ready ? 0.8 : 0.3, rot + Math.PI, rot + Math.PI + 1.35, false);
    for (let i = 0; i < 4; i++) {
      const a = -d.time * 1.15 + i * Math.PI * 0.5;
      const sx = b.x + Math.cos(a) * b.r * 1.12;
      const sy = b.y + Math.sin(a) * b.r * 1.12;
      const sr = (1.2 + (i % 2) * 0.45) * u;
      p.poly([[sx, sy - sr * 1.8], [sx + sr * 0.55, sy - sr * 0.45], [sx + sr * 1.8, sy],
        [sx + sr * 0.55, sy + sr * 0.45], [sx, sy + sr * 1.8], [sx - sr * 0.55, sy + sr * 0.45],
        [sx - sr * 1.8, sy], [sx - sr * 0.55, sy - sr * 0.45]], i % 2 ? gold : '#E9D5FF');
    }

    p.save();
    p.translate(b.x, b.y);
    p.rotate(-Math.PI / 4);
    const s = b.r * 0.92;
    p.glow(0, -s * 0.18, s * 0.95, purple, ready ? 0.32 : 0.12);
    // 水晶剑刃：深紫描边、紫罗兰刃面、淡紫内芯、白色高光
    p.poly([[-s * 0.18, s * 0.20], [-s * 0.18, -s * 0.60], [0, -s * 1.02],
      [s * 0.18, -s * 0.60], [s * 0.18, s * 0.20]], '#5E35B1');
    p.poly([[-s * 0.12, s * 0.14], [-s * 0.12, -s * 0.57], [0, -s * 0.88],
      [s * 0.12, -s * 0.57], [s * 0.12, s * 0.14]], purple);
    p.poly([[0, -s * 0.82], [0, s * 0.12], [s * 0.085, -s * 0.52]], '#D1C4E9');
    p.poly([[-s * 0.07, -s * 0.50], [0, -s * 0.76], [0, -s * 0.08], [-s * 0.07, s * 0.02]], '#F3E5F5');
    p.polyStroke([[0, -s * 0.72], [0, s * 0.10]], '#FFFFFF', Math.max(1, s * 0.035), false);
    // 金色展开护手 + 中央紫宝石
    p.poly([[-s * 0.48, s * 0.12], [-s * 0.20, s * 0.04], [0, s * 0.12],
      [s * 0.20, s * 0.04], [s * 0.48, s * 0.12], [s * 0.40, s * 0.28],
      [s * 0.14, s * 0.22], [0, s * 0.30], [-s * 0.14, s * 0.22], [-s * 0.40, s * 0.28]], '#C88A12');
    p.poly([[-s * 0.40, s * 0.12], [-s * 0.16, s * 0.10], [0, s * 0.17],
      [s * 0.16, s * 0.10], [s * 0.40, s * 0.12], [s * 0.34, s * 0.20],
      [s * 0.13, s * 0.16], [0, s * 0.24], [-s * 0.13, s * 0.16], [-s * 0.34, s * 0.20]], gold);
    p.poly([[0, s * 0.06], [s * 0.12, s * 0.16], [0, s * 0.28], [-s * 0.12, s * 0.16]], '#7E57C2');
    p.circle(0, s * 0.16, s * 0.045, '#FFFFFF');
    // 缠绕剑柄与星形剑首
    p.fillRR(-s * 0.075, s * 0.27, s * 0.15, s * 0.43, s * 0.04, '#34224F');
    for (let i = 0; i < 3; i++) p.rect(-s * 0.08, s * (0.34 + i * 0.11), s * 0.16, s * 0.035, gold);
    p.circle(0, s * 0.73, s * 0.13, '#C88A12');
    p.poly([[0, s * 0.58], [s * 0.07, s * 0.69], [s * 0.16, s * 0.73], [s * 0.07, s * 0.78],
      [0, s * 0.90], [-s * 0.07, s * 0.78], [-s * 0.16, s * 0.73], [-s * 0.07, s * 0.69]], gold);
    p.circle(0, s * 0.73, s * 0.055, '#F3E5F5');
    p.restore();

    if (ready) {
      p.circle(b.x + b.r * 0.72, b.y + b.r * 0.72, 3.4 * u, '#F44336');
      p.circleStroke(b.x + b.r * 0.72, b.y + b.r * 0.72, 3.4 * u, 'rgba(255,255,255,0.85)', 1);
    }
  }

  /** v2.9 机甲按钮：六边形能量框 + 旋转微光 + 双层进度环 + 广告小徽标 */
  private drawMechButton(d: HudData): void {
    if (d.state !== 'playing' || d.overlay !== 'none') return;
    const m = d.mech;
    if (!m) return;
    const p = this.p;
    const u = this.u;
    const b = this.mechBtn;
    const active = m.active > 0;
    const ready = !active && m.cd <= 0 && (m.charge >= 100 || m.charges > 0);
    const color = active ? '#FFC107' : '#4DD0E1';
    const accent = active ? '#FF8A65' : '#18FFFF';
    const pulse = 0.5 + 0.5 * Math.sin(d.time * 4.0);

    // 外发光 + 深色底座
    if (ready || active) p.glow(b.x, b.y, b.r * 2.0, color, 0.14 + 0.16 * pulse);
    p.circle(b.x, b.y + 1.5 * u, b.r + 1.5 * u, 'rgba(0,0,0,0.42)');
    p.circle(b.x, b.y, b.r, 'rgba(6, 16, 26, 0.88)');

    // 旋转六边形能量框
    const hexOuter: number[][] = [];
    const hexInner: number[][] = [];
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 3 + d.time * 0.22;
      hexOuter.push([b.x + Math.cos(a) * (b.r - 0.8 * u), b.y + Math.sin(a) * (b.r - 0.8 * u)]);
      hexInner.push([b.x + Math.cos(a) * (b.r - 2.4 * u), b.y + Math.sin(a) * (b.r - 2.4 * u)]);
    }
    p.poly(hexInner, 'rgba(255,255,255,0.035)');
    p.polyStroke(hexOuter, ready || active ? color : 'rgba(255,255,255,0.22)', 1.4 * u, true);
    p.polyStroke(hexInner, 'rgba(255,255,255,0.09)', 2.4 * u, true);

    // 进度环（充能 / 剩余时间）
    const ratio = active ? Math.max(0, Math.min(1, m.active / (m.duration > 0 ? m.duration : 30))) : Math.min(1, m.charge / 100);
    if (ratio > 0.005) {
      const rr = b.r - 3.4 * u;
      p.ellStroke(b.x, b.y, rr, rr, 0, color, 3.2 * u,
        ready || active ? 0.95 : 0.85, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio, false);
      // 环头亮点 + 内圈淡光
      const end = -Math.PI / 2 + Math.PI * 2 * ratio;
      p.circle(b.x + Math.cos(end) * rr, b.y + Math.sin(end) * rr, 1.8 * u, accent);
      p.ellStroke(b.x, b.y, rr, rr, 0, accent, 1 * u, 0.16, -Math.PI / 2, end, false);
    }

    if (m.form === 'plane') this.drawPlaneIcon(b.x, b.y - 2 * u, b.r * 0.62, color, ready || active, accent);
    else if (m.form === 'tank') this.drawTankIcon(b.x, b.y - 2 * u, b.r * 0.62, color, ready || active, accent);
    else this.drawMechIcon(b.x, b.y - 2 * u, b.r * 0.6, color, ready || active, d.time, accent);

    if (active) {
      p.text(`${Math.ceil(m.active)}s`, b.x, b.y + 11.5 * u, {
        size: 7 * u, color: '#FFF3C4', align: 'center', stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
      });
    } else if (m.cd > 0) {
      // v4.4 数字挪到圆钮上方：右下角是广告 ▶ 徽标，两个符号原来叠在一起
      p.text(`${m.cd.toFixed(1)}`, b.x, b.y - 10.5 * u, {
        size: 7.5 * u, color: '#FFFFFF', align: 'center', stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
      });
    } else if (m.charge < 100 && m.charges <= 0) {
      p.text(`${Math.floor(m.charge)}%`, b.x, b.y - 10.5 * u, {
        size: 6.5 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
        stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    }

    // 已有广告次数：左上角徽标
    if (m.charges > 0 && !active) {
      const cx = b.x - b.r * 0.82;
      const cy = b.y - b.r * 0.82;
      p.circle(cx, cy, 7.6 * u, 'rgba(0,0,0,0.35)');
      p.circle(cx, cy, 6.8 * u, color);
      p.circleStroke(cx, cy, 6.8 * u, 'rgba(255,255,255,0.7)', 1);
      p.text(`${m.charges}`, cx, cy + 0.5 * u, {
        size: 8 * u, color: '#04222A', align: 'center',
      });
    }

    // 右下角广告小徽标：仅未充满、无次数、非冷却时出现
    if (!active && m.cd <= 0 && m.charge < 100 && m.charges <= 0) {
      const a = this.mechAdBtn;
      const ax = a.x + a.w / 2;
      const ay = a.y + a.h / 2;
      const hot = 0.5 + 0.5 * Math.sin(d.time * 3 + 1);
      // 徽标收小到 0.42：原来和圆钮半径几乎一样，一大片黄色盖住技能键
      const rr = a.w * 0.42;
      p.circle(ax, ay + 1.5 * u, rr, 'rgba(0,0,0,0.35)');
      p.circle(ax, ay, rr, `rgba(255, 193, 7, ${(0.24 + 0.12 * hot).toFixed(3)})`);
      p.circleStroke(ax, ay, rr, 'rgba(255, 213, 79, 0.85)', 1);
      p.text('▶', ax + 0.5 * u, ay + 0.7 * u, {
        size: 7 * u, color: '#FFF3C4', align: 'center',
      });
    }
  }

  /** 机甲头盔 + 天线 + 双肩炮矢量图标（带面罩流光） */
  private drawMechIcon(x: number, y: number, r: number, color: string, bright: boolean, t: number, accent = '#18FFFF'): void {
    const p = this.p;
    const s = r;
    p.glow(x, y, s * 1.5, bright ? accent : color, bright ? 0.34 : 0.15);

    // 双肩炮
    p.rect(x - s * 1.14, y - s * 0.02, s * 0.20, s * 0.50, bright ? '#26C6DA' : '#37474F');
    p.rect(x + s * 0.94, y - s * 0.02, s * 0.20, s * 0.50, bright ? '#26C6DA' : '#37474F');
    p.rect(x - s * 1.14, y + s * 0.36, s * 0.20, s * 0.12, bright ? accent : '#546E7A');
    p.rect(x + s * 0.94, y + s * 0.36, s * 0.20, s * 0.12, bright ? accent : '#546E7A');

    // 天线
    p.rect(x - 0.05 * s, y - s * 1.30, s * 0.10, s * 0.40, bright ? color : '#546E7A');
    p.circle(x, y - s * 1.30, s * 0.10, bright ? '#FFD54F' : '#78909C');

    // 头盔主体（八边形）
    const helmet: number[][] = [
      [x - s * 0.78, y - s * 0.26], [x - s * 0.58, y - s * 0.76], [x, y - s * 0.94],
      [x + s * 0.58, y - s * 0.76], [x + s * 0.78, y - s * 0.26],
      [x + s * 0.52, y + s * 0.40], [x, y + s * 0.60], [x - s * 0.52, y + s * 0.40],
    ];
    p.poly(helmet, 'rgba(14, 26, 38, 0.96)');
    p.polyStroke(helmet, color, Math.max(1, s * 0.09), true);
    // 顶部高光
    p.poly([
      [x - s * 0.42, y - s * 0.68], [x, y - s * 0.86],
      [x + s * 0.42, y - s * 0.68], [x, y - s * 0.54],
    ], 'rgba(255,255,255,0.14)');

    // 面罩
    const visor: number[][] = [
      [x - s * 0.48, y - s * 0.24], [x + s * 0.48, y - s * 0.24],
      [x + s * 0.34, y + s * 0.14], [x - s * 0.34, y + s * 0.14],
    ];
    p.poly(visor, bright ? '#0E2A33' : '#2A3B47');
    p.polyStroke(visor, bright ? accent : '#546E7A', Math.max(1, s * 0.05), true);

    // 双目横光（呼吸闪烁）
    const glowA = 0.55 + 0.45 * Math.sin(t * 5);
    p.rect(x - s * 0.38, y - s * 0.13, s * 0.76, s * 0.11,
      bright ? `rgba(255,255,255,${glowA.toFixed(2)})` : 'rgba(120,144,156,0.85)');
    if (bright) p.rect(x - s * 0.38, y - s * 0.13, s * 0.76, s * 0.04, accent);

    // 下颚散热格
    p.rect(x - s * 0.20, y + s * 0.22, s * 0.40, s * 0.05, bright ? 'rgba(24,255,255,0.55)' : 'rgba(120,144,156,0.5)');
  }

  /** 机甲进行中的顶部能量条：斜切六边形舱体 + 扫描流光；最后 5 秒转橙红脉冲 */
  private drawMechBar(d: HudData): void {
    const m = d.mech;
    if (!m || m.active <= 0 || d.state !== 'playing') return;
    const p = this.p;
    const u = this.u;
    // v4.4 收窄到 118u：原来 168u 横在准星正上方，被误读成「进度条/指引条」还挡视野
    const w = 118 * u;
    const h = 13 * u;
    const x = (d.w - w) / 2;
    const y = 74 * u + this.safeTop;
    const cx = d.w / 2;
    const cy = y + h / 2;
    const dur = m.duration > 0 ? m.duration : 30;
    const ratio = Math.max(0, Math.min(1, m.active / dur));
    const trial = dur <= 15;
    const low = m.active <= 5;
    const blink = low ? 0.55 + 0.45 * Math.sin(d.time * 12) : 1;
    const main = low ? '#FF7043' : '#4DD0E1';
    const accent = low ? '#FFAB91' : '#18FFFF';

    // 斜切六边形舱体：左右各切一刀，比圆角胶囊更硬朗
    const cut = h * 0.62;
    const shell: number[][] = [
      [x + cut, y], [x + w - cut, y], [x + w, cy],
      [x + w - cut, y + h], [x + cut, y + h], [x, cy],
    ];
    p.glow(cx, cy, w * 0.52, main, low ? 0.16 * blink : 0.11);
    p.poly(shell, 'rgba(4, 12, 20, 0.9)');
    // 内层细线，做出双层描边的科技感
    const inset: number[][] = shell.map(([sx, sy]) => [
      cx + (sx - cx) * 0.9, cy + (sy - cy) * 0.72,
    ]);
    p.polyStroke(inset, 'rgba(255,255,255,0.07)', 2 * u, true);
    p.polyStroke(shell, low ? 'rgba(255,112,67,0.95)' : 'rgba(77,208,225,0.9)', 1.2 * u, true);

    // 能量填充 + 顶部高光 + 扫描光带 + 刻度
    const ix = x + 3.2 * u;
    const iy = y + 3 * u;
    const iw = w - 6.4 * u;
    const ih = h - 6 * u;
    if (ratio > 0.01) {
      const fw = iw * ratio;
      p.fillRR(ix, iy, fw, ih, ih / 2,
        low ? `rgba(255,112,67,${(0.82 * blink).toFixed(2)})` : 'rgba(77,208,225,0.8)');
      if (fw > 10 * u) {
        p.fillRR(ix + 2 * u, iy + 1.2 * u, fw - 4 * u, 1.6 * u, 0.8 * u, 'rgba(255,255,255,0.35)');
      }
      const sweep = ((d.time * 0.7) % 1) * Math.max(0.001, fw - 6 * u);
      p.fillRR(ix + sweep, iy, Math.min(6 * u, fw), ih, ih / 2,
        low ? 'rgba(255,255,255,0.18)' : 'rgba(224,247,250,0.22)');
      for (let i = 1; i < 4; i++) {
        const tx = ix + (iw * i) / 4;
        if (tx < ix + fw - 1) p.rect(tx, iy + 2 * u, 0.6 * u, ih - 4 * u, 'rgba(4,12,20,0.35)');
      }
    }

    // 左侧机甲徽记（按形态区分）
    if (m.form === 'plane') this.drawPlaneIcon(x + 12 * u, cy, 3.3 * u, accent, true, accent);
    else if (m.form === 'tank') this.drawTankIcon(x + 12 * u, cy, 3.3 * u, accent, true, accent);
    else this.drawMechIcon(x + 12 * u, cy, 3.1 * u, accent, true, d.time, accent);

    // 左侧标签：体验 / 形态名
    const formLabel = `${trial ? '体验·' : ''}${m.formName || '机甲'}`;
    p.text(formLabel, x + 24 * u, cy + 0.2 * u, {
      size: 5.6 * u, color: trial ? '#80DEEA' : 'rgba(224,247,250,0.65)', align: 'left',
    });
    // 右侧倒计时（大号数字 + 小号单位）
    p.text(m.active.toFixed(1), x + w - cut - 6 * u, cy + 0.3 * u, {
      size: 8.6 * u, color: low ? '#FFE0B2' : '#E0F7FA', align: 'right',
      stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
    });
    p.text('s', x + w - cut - 3.6 * u, cy + 1.4 * u, {
      size: 4.6 * u, color: low ? '#FFAB91' : '#80DEEA', align: 'left',
    });

    // 两侧延伸短线：像驾驶舱 HUD 的收束框（收窄后同步缩短，别把视觉宽度又拉回去）
    const barLine = low ? 'rgba(255,138,101,0.5)' : 'rgba(77,208,225,0.42)';
    p.rect(x - 16 * u, cy - 0.6 * u, 10 * u, 1.2 * u, barLine);
    p.rect(x + w + 6 * u, cy - 0.6 * u, 10 * u, 1.2 * u, barLine);

    // 最后 5 秒：整体红色呼吸光晕
    if (low) p.circle(cx, cy, h * 0.62, `rgba(255,112,67,${(0.10 * blink).toFixed(2)})`);
  }

  /** 战机形态图标：俯视三角翼战机 */
  private drawPlaneIcon(x: number, y: number, r: number, color: string, bright: boolean, accent = '#18FFFF'): void {
    const p = this.p;
    const s = r;
    if (bright) p.glow(x, y, s * 1.5, accent, 0.3);
    const body: number[][] = [
      [x, y - s * 0.95], [x + s * 0.30, y - s * 0.30], [x + s * 1.04, y + s * 0.18],
      [x + s * 0.96, y + s * 0.42], [x + s * 0.22, y + s * 0.24], [x + s * 0.16, y + s * 0.62],
      [x + s * 0.44, y + s * 0.88], [x, y + s * 0.98], [x - s * 0.44, y + s * 0.88],
      [x - s * 0.16, y + s * 0.62], [x - s * 0.22, y + s * 0.24], [x - s * 0.96, y + s * 0.42],
      [x - s * 1.04, y + s * 0.18], [x - s * 0.30, y - s * 0.30],
    ];
    p.poly(body, bright ? 'rgba(14, 32, 46, 0.96)' : 'rgba(22, 32, 40, 0.9)');
    p.polyStroke(body, bright ? accent : 'rgba(120,144,156,0.8)', Math.max(1, s * 0.07), true);
    // 机头 + 座舱 + 尾焰
    p.poly([[x, y - s * 0.88], [x + s * 0.13, y - s * 0.32], [x - s * 0.13, y - s * 0.32]],
      bright ? accent : 'rgba(144,164,174,0.8)');
    p.fillRR(x - s * 0.1, y - s * 0.46, s * 0.2, s * 0.34, s * 0.08, bright ? '#FFD54F' : '#78909C');
    if (bright) {
      p.rect(x - s * 0.28, y + s * 0.82, s * 0.12, s * 0.26, accent);
      p.rect(x + s * 0.16, y + s * 0.82, s * 0.12, s * 0.26, accent);
    }
  }

  /** 坦克形态图标：履带 + 车体 + 炮塔 + 炮管 */
  private drawTankIcon(x: number, y: number, r: number, color: string, bright: boolean, accent = '#18FFFF'): void {
    const p = this.p;
    const s = r;
    if (bright) p.glow(x, y, s * 1.6, accent, 0.28);
    p.fillRR(x - s * 1.04, y + s * 0.16, s * 2.08, s * 0.48, s * 0.22, bright ? '#263238' : '#37474F');
    p.strokeRR(x - s * 1.04, y + s * 0.16, s * 2.08, s * 0.48, s * 0.22,
      bright ? accent : 'rgba(120,144,156,0.55)', 1);
    for (let i = 0; i < 4; i++) {
      p.circle(x - s * 0.72 + i * s * 0.48, y + s * 0.40, s * 0.1, bright ? '#607D8B' : '#546E7A');
    }
    const hull: number[][] = [
      [x - s * 0.88, y + s * 0.14], [x + s * 0.88, y + s * 0.14],
      [x + s * 0.7, y - s * 0.26], [x - s * 0.7, y - s * 0.26],
    ];
    p.poly(hull, bright ? '#455A64' : '#546E7A');
    p.polyStroke(hull, bright ? accent : 'rgba(120,144,156,0.6)', 1, true);
    p.fillRR(x - s * 0.44, y - s * 0.6, s * 0.88, s * 0.36, s * 0.09, bright ? '#78909C' : '#607D8B');
    p.rect(x + s * 0.28, y - s * 0.47, s * 0.86, s * 0.12, bright ? accent : '#B0BEC5');
    p.rect(x + s * 1.0, y - s * 0.51, s * 0.13, s * 0.2, bright ? '#FFF3C4' : '#90A4AE');
    p.rect(x - s * 0.34, y - s * 0.98, s * 0.06, s * 0.4, color);
    p.circle(x - s * 0.31, y - s * 0.99, s * 0.07, bright ? '#FFD54F' : '#78909C');
  }

  /** v3.7 翅膀按钮：紫粉能量框 + 进度环 + 广告徽标 */
  private drawWingButton(d: HudData): void {
    if (d.state !== 'playing' || d.overlay !== 'none') return;
    const w = d.wing;
    if (!w) return;
    const p = this.p;
    const u = this.u;
    const b = this.wingBtn;
    const active = w.active > 0;
    const ready = !active && w.cd <= 0 && (w.charge >= 100 || w.charges > 0);
    const color = active ? '#FFC107' : '#B388FF';
    const accent = active ? '#FFE082' : '#E1BEE7';
    const pulse = 0.5 + 0.5 * Math.sin(d.time * 3.6 + 1.2);
    const def = WING_PRESETS[Math.max(0, Math.min(WING_PRESETS.length - 1, w.index))];

    if (ready || active) p.glow(b.x, b.y, b.r * 1.9, color, 0.13 + 0.15 * pulse);
    p.circle(b.x, b.y + 1.2 * u, b.r + 1.2 * u, 'rgba(0,0,0,0.4)');
    p.circle(b.x, b.y, b.r, 'rgba(10, 8, 24, 0.88)');
    // 旋转六边形能量框
    const hex: number[][] = [];
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 3 - d.time * 0.18;
      hex.push([b.x + Math.cos(a) * (b.r - 0.8 * u), b.y + Math.sin(a) * (b.r - 0.8 * u)]);
    }
    p.polyStroke(hex, ready || active ? color : 'rgba(255,255,255,0.22)', 1.2 * u, true);
    // 进度环
    const ratio = active
      ? Math.max(0, Math.min(1, w.active / (w.duration > 0 ? w.duration : 30)))
      : Math.min(1, w.charge / 100);
    if (ratio > 0.005) {
      const rr = b.r - 3.2 * u;
      p.ellStroke(b.x, b.y, rr, rr, 0, color, 2.8 * u, 0.95,
        -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio, false);
      const end = -Math.PI / 2 + Math.PI * 2 * ratio;
      p.circle(b.x + Math.cos(end) * rr, b.y + Math.sin(end) * rr, 1.6 * u, accent);
    }
    this.drawWingIcon(b.x, b.y - 1 * u, b.r * 0.58, active ? def.accent : def.main, ready || active, accent);

    if (active) {
      p.text(`${Math.ceil(w.active)}s`, b.x, b.y + 11 * u, {
        size: 6.6 * u, color: '#FFF8E1', align: 'center', stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
      });
    } else if (w.cd > 0) {
      p.text(`${w.cd.toFixed(1)}`, b.x, b.y - 10 * u, {
        size: 7 * u, color: '#FFFFFF', align: 'center', stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
      });
    } else if (w.charge < 100 && w.charges <= 0) {
      // 同样挪到上方，给右下角广告徽标让位
      p.text(`${Math.floor(w.charge)}%`, b.x, b.y - 10 * u, {
        size: 6.2 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
        stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    }
    // 已有广告次数徽标
    if (w.charges > 0 && !active) {
      const cx = b.x - b.r * 0.84;
      const cy = b.y - b.r * 0.84;
      p.circle(cx, cy, 6.8 * u, 'rgba(0,0,0,0.35)');
      p.circle(cx, cy, 6 * u, color);
      p.circleStroke(cx, cy, 6 * u, 'rgba(255,255,255,0.7)', 1);
      p.text(`${w.charges}`, cx, cy + 0.4 * u, { size: 7.2 * u, color: '#2A0A3A', align: 'center' });
    }
    // 左下角「选翅膀」小徽标：随时打开翅膀仓库
    if (!active) {
      const px = b.x - b.r * 0.78;
      const py = b.y + b.r * 0.78;
      p.circle(px, py, 6.2 * u, 'rgba(0,0,0,0.35)');
      p.circle(px, py, 5.4 * u, 'rgba(179,136,255,0.9)');
      p.text('选', px, py + 0.4 * u, { size: 6 * u, color: '#1A0A2A', align: 'center' });
    }
    // 右下角广告小徽标
    if (!active && w.cd <= 0 && w.charge < 100 && w.charges <= 0) {
      const a = this.wingAdBtn;
      const ax = a.x + a.w / 2;
      const ay = a.y + a.h / 2;
      const hot = 0.5 + 0.5 * Math.sin(d.time * 3 + 0.6);
      const rr = a.w * 0.42;
      p.circle(ax, ay + 1.2 * u, rr, 'rgba(0,0,0,0.35)');
      p.circle(ax, ay, rr, `rgba(255, 193, 7, ${(0.24 + 0.12 * hot).toFixed(3)})`);
      p.circleStroke(ax, ay, rr, 'rgba(255, 213, 79, 0.85)', 1);
      p.text('▶', ax + 0.5 * u, ay + 0.7 * u, { size: 6.6 * u, color: '#FFF3C4', align: 'center' });
    }
  }

  /** 翅膀图标：左右对称的三层羽翼 */
  private drawWingIcon(x: number, y: number, r: number, color: string, bright: boolean, accent = '#E1BEE7'): void {
    const p = this.p;
    const s = r;
    if (bright) p.glow(x, y, s * 1.6, accent, 0.28);
    for (const dir of [-1, 1]) {
      const pts: number[][] = [
        [x + dir * s * 0.12, y - s * 0.32],
        [x + dir * s * 0.62, y - s * 0.80],
        [x + dir * s * 1.20, y - s * 0.56],
        [x + dir * s * 0.98, y - s * 0.16],
        [x + dir * s * 1.10, y + s * 0.18],
        [x + dir * s * 0.74, y + s * 0.30],
        [x + dir * s * 0.84, y + s * 0.58],
        [x + dir * s * 0.44, y + s * 0.44],
        [x + dir * s * 0.30, y + s * 0.80],
        [x + dir * s * 0.12, y + s * 0.34],
      ];
      p.poly(pts, bright ? color : 'rgba(120,144,156,0.5)');
      p.polyStroke(pts, bright ? accent : 'rgba(120,144,156,0.7)', Math.max(1, s * 0.06), true);
    }
    p.circle(x, y, s * 0.1, bright ? '#FFFFFF' : 'rgba(200,200,200,0.7)');
  }

  /** 翅膀进行中的顶部能量条（与机甲条同槽位，互斥显示） */
  private drawWingBar(d: HudData): void {
    const w = d.wing;
    if (!w || w.active <= 0 || d.state !== 'playing') return;
    const p = this.p;
    const u = this.u;
    const bw = 168 * u;
    const bh = 15 * u;
    const x = (d.w - bw) / 2;
    const y = 74 * u + this.safeTop;
    const cx = d.w / 2;
    const cy = y + bh / 2;
    const dur = w.duration > 0 ? w.duration : 30;
    const ratio = Math.max(0, Math.min(1, w.active / dur));
    const low = w.active <= 5;
    const blink = low ? 0.55 + 0.45 * Math.sin(d.time * 12) : 1;
    const main = low ? '#FF7043' : '#B388FF';
    const accent = low ? '#FFAB91' : '#E1BEE7';
    const def = WING_PRESETS[Math.max(0, Math.min(WING_PRESETS.length - 1, w.index))];

    p.glow(cx, cy, bw * 0.52, main, low ? 0.16 * blink : 0.11);
    p.fillRR(x, y, bw, bh, bh / 2, 'rgba(8, 6, 20, 0.9)');
    p.strokeRR(x, y, bw, bh, bh / 2, low ? 'rgba(255,112,67,0.95)' : 'rgba(179,136,255,0.9)', 1.2 * u);
    const ix = x + 3.2 * u;
    const iy = y + 3 * u;
    const iw = bw - 6.4 * u;
    const ih = bh - 6 * u;
    if (ratio > 0.01) {
      const fw = iw * ratio;
      p.fillRR(ix, iy, fw, ih, ih / 2,
        low ? `rgba(255,112,67,${(0.82 * blink).toFixed(2)})` : 'rgba(179,136,255,0.78)');
      if (fw > 10 * u) p.fillRR(ix + 2 * u, iy + 1.2 * u, fw - 4 * u, 1.6 * u, 0.8 * u, 'rgba(255,255,255,0.35)');
      const sweep = ((d.time * 0.7) % 1) * Math.max(0.001, fw - 6 * u);
      p.fillRR(ix + sweep, iy, Math.min(6 * u, fw), ih, ih / 2, 'rgba(255,255,255,0.16)');
    }
    this.drawWingIcon(x + 12 * u, cy, 3.2 * u, def.main, true, accent);
    p.text(`翅膀·${def.name}`, x + 24 * u, cy + 0.2 * u, {
      size: 5.4 * u, color: 'rgba(243,229,245,0.78)', align: 'left',
    });
    p.text(w.active.toFixed(1), x + bw - 11 * u, cy + 0.3 * u, {
      size: 8.6 * u, color: low ? '#FFE0B2' : '#F3E5F5', align: 'right',
      stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
    });
    p.text('s', x + bw - 8.6 * u, cy + 1.4 * u, { size: 4.6 * u, color: low ? '#FFAB91' : '#E1BEE7', align: 'left' });
    const barLine = low ? 'rgba(255,138,101,0.5)' : 'rgba(179,136,255,0.42)';
    p.rect(x - 26 * u, cy - 0.6 * u, 18 * u, 1.2 * u, barLine);
    p.rect(x + bw + 8 * u, cy - 0.6 * u, 18 * u, 1.2 * u, barLine);
    // 高度 / 俯冲状态：贴在能量条上沿，不占视野中央（v3.9 飞行信息）
    if (w.dive) {
      p.text('▼ 俯冲中', x + bw, y - 7 * u, {
        size: 7.5 * u, color: '#FF8A65', align: 'right',
        stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
      });
    } else {
      p.text(`↑ ${(w.height || 0).toFixed(1)}m`, x + bw, y - 7 * u, {
        size: 7 * u, color: 'rgba(243,229,245,0.66)', align: 'right',
        stroke: 'rgba(0,0,0,0.5)', strokeWidth: 2,
      });
    }
  }

  /** v3.7 翅膀仓库面板：6 款翅膀，2 款免费，其余广告或金币解锁 */
  private drawWing(d: HudData): void {
    const w = d.wing;
    if (!w) return;
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;
    this.wingCells = [];

    p.rect(0, 0, W, H, 'rgba(6, 3, 16, 0.76)');
    const pw = Math.min(W * 0.95, 430 * u);
    const cellW = (pw - 28 * u - 12 * u) / 3;
    const cellH = 92 * u;
    const ph = Math.min(H * 0.94, 52 * u + cellH * 2 + 10 * u + 26 * u);
    const px = W / 2 - pw / 2;
    const py = Math.max(this.safeTop + 4 * u, (H - ph) / 2);
    this.techShell(px, py, pw, ph, '#B388FF', 46 * u);

    p.text('翅膀仓库', W / 2, py + 20 * u, { size: 18 * u, color: '#E1BEE7', align: 'center' });
    this.drawWingIcon(px + 26 * u, py + 21 * u, 13 * u, '#B388FF', true, '#FFFFFF');
    const unlockedNum = WING_PRESETS.reduce((n, _, i) => n + ((w.unlocked[i] !== false) ? 1 : 0), 0);
    p.text(`${unlockedNum}/${WING_PRESETS.length} 已解锁 · 金币 ${Math.floor(w.coins)}`, W / 2, py + 36 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.5)', align: 'center',
    });

    // 关闭按钮
    this.wingCloseBtn = { x: px + pw - 40 * u, y: py + 10 * u, w: 28 * u, h: 28 * u, id: 'closeWing' };
    p.fillRR(this.wingCloseBtn.x, this.wingCloseBtn.y, this.wingCloseBtn.w, this.wingCloseBtn.h, 8 * u,
      'rgba(255,255,255,0.10)');
    p.text('✕', this.wingCloseBtn.x + 14 * u, this.wingCloseBtn.y + 14 * u, {
      size: 13 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
    });

    const t0 = py + 50 * u;
    const gap = 6 * u;
    for (let i = 0; i < WING_PRESETS.length; i++) {
      const def = WING_PRESETS[i];
      const col = i % 3;
      const row = Math.floor(i / 3);
      const cx = px + 14 * u + col * (cellW + gap);
      const cy = t0 + row * (cellH + 4 * u);
      const sel = i === w.index;
      const unlocked = w.unlocked[i] !== false;

      p.fillRR(cx, cy, cellW, cellH, 9 * u,
        sel ? 'rgba(179,136,255,0.18)' : unlocked ? 'rgba(255,255,255,0.055)' : 'rgba(255,255,255,0.03)');
      p.strokeRR(cx, cy, cellW, cellH, 9 * u,
        sel ? 'rgba(225,190,231,0.9)' : unlocked ? 'rgba(179,136,255,0.42)' : 'rgba(255,255,255,0.10)',
        sel ? 1.5 * u : 1);

      // 翅膀预览
      p.glow(cx + cellW / 2, cy + 24 * u, 34 * u, def.glow, unlocked ? 0.22 : 0.08);
      this.drawWingIcon(cx + cellW / 2, cy + 24 * u, 17 * u,
        unlocked ? def.main : 'rgba(150,150,160,0.7)', unlocked, unlocked ? def.accent : 'rgba(150,150,160,0.8)');
      p.text(def.name, cx + cellW / 2, cy + 47 * u, {
        size: 10 * u, color: unlocked ? '#F3E5F5' : 'rgba(255,255,255,0.55)', align: 'center',
      });
      p.text(def.desc, cx + cellW / 2, cy + 58 * u, {
        size: 6.2 * u, color: 'rgba(255,255,255,0.38)', align: 'center',
      });

      if (!unlocked) {
        // 两种解锁方式：看广告 / 金币
        const bW = (cellW - 16 * u) / 2 - 2 * u;
        const bH = 19 * u;
        const bx = cx + 8 * u;
        const by = cy + cellH - 25 * u;
        const adRect = { x: bx, y: by, w: bW, h: bH, id: `wingAd${i}` };
        const coinRect = { x: bx + bW + 4 * u, y: by, w: bW, h: bH, id: `wingCoin${i}` };
        // 广告按钮
        p.fillRR(adRect.x, adRect.y, adRect.w, adRect.h, bH / 2, 'rgba(255, 193, 7, 0.88)');
        p.text('广告', adRect.x + adRect.w / 2, adRect.y + bH / 2, {
          size: 7.6 * u, color: '#3A2A00', align: 'center',
        });
        // 金币按钮
        const canCoin = w.coins >= def.cost;
        p.fillRR(coinRect.x, coinRect.y, coinRect.w, coinRect.h, bH / 2,
          canCoin ? 'rgba(179,136,255,0.9)' : 'rgba(255,255,255,0.10)');
        p.text(`${def.cost}`, coinRect.x + coinRect.w / 2, coinRect.y + bH / 2, {
          size: 7.8 * u, color: canCoin ? '#1A0A2A' : 'rgba(255,255,255,0.62)', align: 'center',
        });
        this.wingCells.push(adRect, coinRect);
      } else {
        p.text(sel ? '已装备' : '点击装备', cx + cellW / 2, cy + cellH - 15 * u, {
          size: 7.2 * u, color: sel ? '#FFE082' : 'rgba(179,136,255,0.85)', align: 'center',
        });
      }
      this.wingCells.push({ x: cx, y: cy, w: cellW, h: cellH - 27 * u, id: `wingPick${i}` });
    }

    p.text('变身期间：按住跳跃飞行 · 按住攻击俯冲冲击波 · 落地有 30% 减伤', W / 2, py + ph - 13 * u, {
      size: 7.5 * u, color: 'rgba(255,255,255,0.38)', align: 'center',
    });
  }

  /** v3.0 金币成长入口按钮：机甲按钮正下方 */
  private drawUpgradeButton(d: HudData): void {
    if (d.state !== 'playing' || d.overlay !== 'none') return;
    const u = this.u;
    const p = this.p;
    const b = this.upgradeBtn;
    const hot = 0.5 + 0.5 * Math.sin(d.time * 3.2);
    p.glow(b.x, b.y, b.r * 1.9, '#FFD54F', 0.10 + 0.05 * hot);
    p.circle(b.x, b.y + 1.2 * u, b.r + 1.2 * u, 'rgba(0,0,0,0.4)');
    p.circle(b.x, b.y, b.r, 'rgba(26, 20, 6, 0.9)');
    p.circleStroke(b.x, b.y, b.r, 'rgba(255, 213, 79, 0.85)', 1.3 * u);
    p.circleStroke(b.x, b.y, b.r - 2.2 * u, 'rgba(255, 255, 255, 0.08)', 2 * u);
    this.drawCoinIcon(b.x, b.y - 2.5 * u, b.r * 0.52);
    p.text('成长', b.x, b.y + b.r * 0.66, {
      size: 6.5 * u, color: '#FFE9A8', align: 'center', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2,
    });
  }

  /** v3.0 金币成长面板：攻击 / 生命 / 暴击 / 移速 四条永久升级 */
  private drawUpgrade(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;

    p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.74)');
    const pw = Math.min(W * 0.9, 330 * u);
    const rowH = 56 * u;
    const headH = 104 * u;
    const footH = 30 * u;
    const rows = d.upgrades.length;
    const ph = headH + rows * rowH + footH;
    const px = W / 2 - pw / 2;
    const py = Math.max(this.safeTop + 8 * u, (H - ph) / 2);

    this.techShell(px, py, pw, ph, '#FFD54F', 52 * u);

    p.text('金币成长', W / 2, py + 24 * u, { size: 19 * u, color: '#FFE082', align: 'center' });
    p.text('永久生效 · 每一局都更强', W / 2, py + 42 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.45)', align: 'center',
    });

    // 金币余额
    const cy = py + 66 * u;
    p.fillRR(px + 18 * u, cy - 12 * u, 86 * u, 24 * u, 12 * u, 'rgba(255, 213, 79, 0.10)');
    p.strokeRR(px + 18 * u, cy - 12 * u, 86 * u, 24 * u, 12 * u, 'rgba(255, 213, 79, 0.35)', 1);
    this.drawCoinIcon(px + 32 * u, cy, 7.4 * u);
    p.text(fmtCoins(d.coins), px + 44 * u, cy, {
      size: 13 * u, color: '#FFE082', align: 'left', stroke: '#3E2A00', strokeWidth: 3 * u,
    });

    // 关闭按钮
    this.upgCloseBtn = { x: px + pw - 40 * u, y: py + 10 * u, w: 28 * u, h: 28 * u, id: 'closeUpgrade' };
    p.fillRR(this.upgCloseBtn.x, this.upgCloseBtn.y, this.upgCloseBtn.w, this.upgCloseBtn.h, 8 * u,
      'rgba(255,255,255,0.10)');
    p.text('✕', this.upgCloseBtn.x + 14 * u, this.upgCloseBtn.y + 14 * u, {
      size: 13 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
    });

    this.upgRows = [];
    d.upgrades.forEach((it, i) => {
      const rh = rowH - 8 * u;
      const y = py + headH - 10 * u + i * rowH;
      const rx = px + 14 * u;
      const rw = pw - 28 * u;
      p.fillRR(rx, y, rw, rh, 12 * u, i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.025)');
      p.strokeRR(rx, y, rw, rh, 12 * u, 'rgba(255,255,255,0.07)', 1);

      // 图标圆
      const icx = rx + 23 * u;
      const icy = y + rh / 2;
      p.circle(icx, icy, 14 * u, 'rgba(0,0,0,0.4)');
      p.circleStroke(icx, icy, 14 * u, it.color, 1.2 * u);
      p.text(it.icon, icx, icy - 0.5 * u, { size: 13 * u, color: it.color, align: 'center' });

      // 名称 / 等级 / 效果
      p.text(`${it.name}  Lv.${it.level}/${it.max}`, rx + 44 * u, y + 13 * u, {
        size: 11 * u, color: '#FFFFFF', align: 'left',
      });
      p.text(it.desc, rx + 44 * u, y + 29 * u, {
        size: 8.5 * u, color: it.level > 0 ? it.color : 'rgba(255,255,255,0.5)', align: 'left',
      });

      // 升级按钮
      const maxed = it.level >= it.max;
      const bw = 64 * u;
      const bh = 30 * u;
      const bx = rx + rw - bw - 9 * u;
      const by = y + rh / 2 - bh / 2;
      this.upgRows.push({ x: bx, y: by, w: bw, h: bh, id: `upg${i}` });
      const enabled = !maxed && it.canBuy;
      p.fillRR(bx, by, bw, bh, bh / 2,
        maxed ? 'rgba(255,255,255,0.07)' : enabled ? 'rgba(255, 193, 7, 0.92)' : 'rgba(255,255,255,0.10)');
      p.strokeRR(bx, by, bw, bh, bh / 2,
        maxed ? 'rgba(255,255,255,0.14)' : enabled ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.15)', 1);
      const label = maxed ? '已满级' : `${it.cost}`;
      p.text(label, bx + bw / 2, by + bh / 2, {
        size: maxed ? 8.5 * u : 10.5 * u,
        color: maxed ? 'rgba(255,255,255,0.5)' : enabled ? '#3A2A00' : 'rgba(255,255,255,0.45)',
        align: 'center',
      });
    });

    p.text('金币来自击杀与宝箱 · 失败也会累积', W / 2, py + ph - 14 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.38)', align: 'center',
    });
  }

  /** v3.1 每日福利入口：成长按钮正下方，有奖励时右上角红点 */
  private drawDailyButton(d: HudData): void {
    if (d.state !== 'playing' || d.overlay !== 'none') return;
    const u = this.u;
    const p = this.p;
    const b = this.dailyBtn;
    this.dailyClaimable = !!(d.daily && d.daily.claimable);
    const hot = 0.5 + 0.5 * Math.sin(d.time * 3.2);
    p.glow(b.x, b.y, b.r * 1.9, '#7BE38A', 0.10 + 0.06 * hot);
    p.circle(b.x, b.y + 1.2 * u, b.r + 1.2 * u, 'rgba(0,0,0,0.4)');
    p.circle(b.x, b.y, b.r, 'rgba(10, 26, 18, 0.9)');
    p.circleStroke(b.x, b.y, b.r, 'rgba(123, 227, 138, 0.85)', 1.3 * u);
    p.circleStroke(b.x, b.y, b.r - 2.2 * u, 'rgba(255,255,255,0.08)', 2 * u);

    // 日历图标
    const s = b.r * 0.56;
    const cx = b.x;
    const cy = b.y - 1.5 * u;
    if (this.iconFrames['calendar']) {
      this.p.iconAt('calendar', cx, cy, s * 2.2, '#7BE38A');
    } else {
      p.fillRR(cx - s * 0.9, cy - s * 0.8, s * 1.8, s * 1.6, s * 0.28, 'rgba(16, 44, 30, 0.95)');
      p.strokeRR(cx - s * 0.9, cy - s * 0.8, s * 1.8, s * 1.6, s * 0.28, '#7BE38A', Math.max(1, s * 0.14));
      p.rect(cx - s * 0.9, cy - s * 0.62, s * 1.8, s * 0.3, '#7BE38A');
      p.rect(cx - s * 0.5, cy - s * 1.0, s * 0.16, s * 0.4, '#7BE38A');
      p.rect(cx + s * 0.34, cy - s * 1.0, s * 0.16, s * 0.4, '#7BE38A');
      p.polyStroke([
        [cx - s * 0.42, cy + s * 0.18], [cx - s * 0.08, cy + s * 0.5], [cx + s * 0.5, cy - s * 0.16],
      ], '#B9F6CA', Math.max(1, s * 0.2));
    }

    if (this.dailyClaimable) {
      p.glow(b.x + b.r * 0.7, b.y - b.r * 0.7, 10 * u, '#FF5252', 0.4 * (0.6 + 0.4 * hot));
      p.circle(b.x + b.r * 0.7, b.y - b.r * 0.7, 4.6 * u, '#FF5252');
      p.circleStroke(b.x + b.r * 0.7, b.y - b.r * 0.7, 4.6 * u, 'rgba(255,255,255,0.85)', 1);
    }
  }

  /** v3.1 每日福利面板：7 天签到 + 三条每日任务 */
  private drawDaily(d: HudData): void {
    const dd = d.daily;
    if (!dd) return;
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;

    // v4.0 领取瞬间星粒子：检测「未领取 → 已领取」的跳变，在对应按钮上炸一圈金星
    const ddt = this.lastDailyT < 0 ? 0.016 : Math.min(0.05, Math.max(0, d.time - this.lastDailyT));
    this.lastDailyT = d.time;
    for (let i = 0; i < dd.tasks.length; i++) {
      const prev = this.dailyClaimPrev[i];
      if (dd.tasks[i].claimed && prev === false) {
        const row = this.dailyTaskRows[i];
        this.burstDailyStars(row ? row.x + row.w / 2 : W / 2, row ? row.y + row.h / 2 : H / 2);
      }
      this.dailyClaimPrev[i] = dd.tasks[i].claimed;
    }
    if (dd.checkedIn && !this.dailyCheckPrev) {
      this.burstDailyStars(W / 2, this.dailyCheckInBtn.y + this.dailyCheckInBtn.h / 2);
    }
    this.dailyCheckPrev = dd.checkedIn;

    p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.74)');
    const pw = Math.min(W * 0.92, 340 * u);
    const headH = 152 * u;
    const taskH = 52 * u;
    const footH = 24 * u;
    const ph = headH + dd.tasks.length * taskH + footH;
    const px = W / 2 - pw / 2;
    const py = Math.max(this.safeTop + 6 * u, (H - ph) / 2);

    this.techShell(px, py, pw, ph, '#7BE38A', 46 * u);

    p.text('每日福利', W / 2, py + 22 * u, { size: 19 * u, color: '#B9F6CA', align: 'center' });
    if (this.iconFrames['quest']) {
      p.iconAt('quest', px + 24 * u, py + 22 * u, 26 * u, '#7BE38A');
    }
    p.text(`连续签到 ${dd.streak} 天 · 每日 0 点重置`, W / 2, py + 39 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.45)', align: 'center',
    });

    // 关闭按钮
    this.dailyCloseBtn = { x: px + pw - 40 * u, y: py + 10 * u, w: 28 * u, h: 28 * u, id: 'closeDaily' };
    p.fillRR(this.dailyCloseBtn.x, this.dailyCloseBtn.y, this.dailyCloseBtn.w, this.dailyCloseBtn.h, 8 * u,
      'rgba(255,255,255,0.10)');
    p.text('✕', this.dailyCloseBtn.x + 14 * u, this.dailyCloseBtn.y + 14 * u, {
      size: 13 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
    });

    // 7 天签到格子
    const cellsY = py + 52 * u;
    const gap = 3 * u;
    const innerW = pw - 24 * u;
    const cellW = (innerW - gap * 6) / 7;
    const cellH = 40 * u;
    const rewards = [20, 30, 40, 50, 60, 80, 120];
    for (let i = 0; i < 7; i++) {
      const cx = px + 12 * u + i * (cellW + gap);
      const dayNo = i + 1;
      const isToday = dayNo === dd.day;
      const earned = dayNo < dd.day || (isToday && dd.checkedIn);
      const bg = isToday
        ? (dd.checkedIn ? 'rgba(123,227,138,0.22)' : 'rgba(255, 213, 79, 0.22)')
        : earned ? 'rgba(123,227,138,0.10)' : 'rgba(255,255,255,0.04)';
      const edge = isToday ? (dd.checkedIn ? '#7BE38A' : '#FFD54F') : earned ? 'rgba(123,227,138,0.5)' : 'rgba(255,255,255,0.12)';
      p.fillRR(cx, cellsY, cellW, cellH, 8 * u, bg);
      p.strokeRR(cx, cellsY, cellW, cellH, 8 * u, edge, isToday ? 1.3 * u : 1);
      p.text(`第${dayNo}天`, cx + cellW / 2, cellsY + 8 * u, {
        size: 6.5 * u, color: isToday ? '#FFFDE7' : 'rgba(255,255,255,0.55)', align: 'center',
      });
      p.text(`${rewards[i]}`, cx + cellW / 2, cellsY + 22 * u, {
        size: 9.5 * u, color: isToday ? '#FFE082' : earned ? '#B9F6CA' : 'rgba(255,255,255,0.5)', align: 'center',
      });
      // v4.1 连续签到火焰：已签到的格子右上角挂一枚小火苗，连续天数一眼可见
      if (earned) {
        this.miniFlame(cx + cellW - 8 * u, cellsY + 9 * u, 5.2 * u,
          isToday ? '#FFB74D' : 'rgba(255, 183, 77, 0.62)');
      } else {
        p.circle(cx + cellW / 2 + 9 * u, cellsY + 18 * u, 2 * u, 'rgba(255,213,79,0.7)');
      }
      // v4.1 今日格流光：未签到时一道柔光扫过，提示「今天点这里」
      if (isToday && !dd.checkedIn) {
        const sweep = (d.time * 0.55) % 1.15;
        if (sweep < 1) {
          p.setAlpha(0.14);
          p.rect(cx + 2 * u + sweep * (cellW - 10 * u), cellsY + 2 * u, 6 * u, cellH - 4 * u, '#FFFFFF');
          p.setAlpha(1);
        }
      }
    }

    // 签到按钮
    const bw = pw - 32 * u;
    const bx = px + 16 * u;
    const by = cellsY + cellH + 6 * u;
    this.dailyCheckInBtn = { x: bx, y: by, w: bw, h: 30 * u, id: 'dailyCheckIn' };
    p.fillRR(bx, by, bw, 30 * u, 15 * u, dd.checkedIn ? 'rgba(255,255,255,0.08)' : 'rgba(255, 193, 7, 0.92)');
    p.strokeRR(bx, by, bw, 30 * u, 15 * u, dd.checkedIn ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.55)', 1);
    p.text(dd.checkedIn ? '今日已签到 · 明天再来' : `签到领取 ${dd.checkReward} 金币`, bx + bw / 2, by + 15 * u, {
      size: 11.5 * u, color: dd.checkedIn ? 'rgba(255,255,255,0.5)' : '#3A2A00', align: 'center',
    });

    // 每日任务
    this.dailyTaskRows = [];
    const t0 = py + headH - 6 * u;
    dd.tasks.forEach((it, i) => {
      const rh = taskH - 7 * u;
      const y = t0 + i * taskH;
      const rx = px + 12 * u;
      const rw = pw - 24 * u;
      p.fillRR(rx, y, rw, rh, 11 * u, i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.025)');
      p.strokeRR(rx, y, rw, rh, 11 * u, 'rgba(255,255,255,0.07)', 1);

      // 任务类型图标
      const iconKey = it.key === 'kill' ? 'skull' : it.key === 'chest' ? 'chest' : it.key === 'mech' ? 'robot' : '';
      const ix = rx + 15 * u;
      const iy = y + rh / 2;
      if (iconKey && this.iconFrames[iconKey]) {
        p.iconAt(iconKey, ix, iy, 19 * u, it.done ? '#9CFFB0' : 'rgba(255,255,255,0.72)');
      } else {
        p.circle(ix, iy, 2.4 * u, 'rgba(255,255,255,0.30)');
      }

      p.text(it.name, rx + 30 * u, y + 11 * u, { size: 10.5 * u, color: '#FFFFFF', align: 'left' });
      p.text(`${Math.min(it.cur, it.need)}/${it.need}`, rx + 30 * u, y + 26 * u, {
        size: 8.5 * u, color: it.done ? '#B9F6CA' : 'rgba(255,255,255,0.5)', align: 'left',
      });
      p.text(it.desc, rx + 84 * u, y + 26 * u, { size: 8.5 * u, color: 'rgba(255,255,255,0.42)', align: 'left' });

      // 进度条
      const pbarX = rx + 30 * u;
      const pbarY = y + 37 * u;
      const pbarW = rw - 42 * u - 74 * u;
      const ratio = Math.max(0, Math.min(1, it.cur / it.need));
      p.fillRR(pbarX, pbarY, pbarW, 4 * u, 2 * u, 'rgba(255,255,255,0.10)');
      if (ratio > 0.01) p.fillRR(pbarX, pbarY, pbarW * ratio, 4 * u, 2 * u, it.claimed ? 'rgba(123,227,138,0.45)' : '#7BE38A');

      const btw = 66 * u;
      const bth = 26 * u;
      const btx = rx + rw - btw - 8 * u;
      const bty = y + rh / 2 - bth / 2;
      this.dailyTaskRows.push({ x: btx, y: bty, w: btw, h: bth, id: `dailyTask${i}` });
      const label = it.claimed ? '已领取' : it.done ? `领取 ${it.reward}` : `${it.reward} 金币`;
      p.fillRR(btx, bty, btw, bth, bth / 2,
        it.claimed ? 'rgba(255,255,255,0.07)' : it.done ? 'rgba(255, 193, 7, 0.92)' : 'rgba(255,255,255,0.09)');
      p.strokeRR(btx, bty, btw, bth, bth / 2,
        it.claimed ? 'rgba(255,255,255,0.13)' : it.done ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.14)', 1);
      p.text(label, btx + btw / 2, bty + bth / 2, {
        size: it.done && !it.claimed ? 9.5 * u : 8.5 * u,
        color: it.claimed ? 'rgba(255,255,255,0.45)' : it.done ? '#3A2A00' : 'rgba(255,255,255,0.5)',
        align: 'center',
      });
    });

    p.text('每日任务 0 点刷新 · 金币可用于「金币成长」', W / 2, py + ph - 12 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.38)', align: 'center',
    });

    // 星粒子逐帧推进 + 绘制（放在最上层，领取反馈不被行底板盖住）
    for (let i = this.dailyStars.length - 1; i >= 0; i--) {
      const s = this.dailyStars[i];
      s.t -= ddt;
      if (s.t <= 0) { this.dailyStars.splice(i, 1); continue; }
      s.x += s.vx * ddt;
      s.y += s.vy * ddt;
      s.vy += 150 * u * ddt;
      const a = Math.max(0, s.t / s.ttl);
      p.setAlpha(a);
      p.star(s.x, s.y, s.r * (0.5 + a * 0.7), a > 0.5 ? '#FFF59D' : '#FFC107', a * 3);
      p.setAlpha(1);
    }
  }

  /** v4.1 每日签到小火焰：7 格右上角的连续天数标记 */
  private miniFlame(x: number, y: number, s: number, color: string): void {
    this.p.poly([
      [x, y - s],
      [x + s * 0.8, y + s * 0.15],
      [x + s * 0.42, y + s * 0.62],
      [x, y + s * 0.3],
      [x - s * 0.42, y + s * 0.62],
      [x - s * 0.8, y + s * 0.15],
    ], color);
    // 内焰：小一号的亮黄芯，5px 尺寸下也能看出是火苗而不是圆点
    this.p.poly([
      [x, y - s * 0.2],
      [x + s * 0.32, y + s * 0.28],
      [x, y + s * 0.52],
      [x - s * 0.32, y + s * 0.28],
    ], '#FFE082');
  }

  /** v4.0 每日领取星粒子：12 颗金星向四周抛射并淡出 */
  private burstDailyStars(cx: number, cy: number): void {
    const u = this.u;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
      const sp = (46 + Math.random() * 70) * u;
      const ttl = 0.55 + Math.random() * 0.3;
      this.dailyStars.push({
        x: cx, y: cy,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30 * u,
        t: ttl, ttl, r: (2.2 + Math.random() * 1.6) * u,
      });
    }
  }

  /** v3.2 战绩榜：最高纪录 + 历史前 4 局 + 分享领复活币 */
  private drawRank(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;
    const r = d.rank;

    p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.74)');
    const pw = Math.min(W * 0.9, 330 * u);
    const ph = 292 * u;
    const px = W / 2 - pw / 2;
    const py = Math.max(this.safeTop + 6 * u, (H - ph) / 2);

    this.techShell(px, py, pw, ph, '#4DD0E1', 46 * u);

    p.text('战绩榜', W / 2, py + 22 * u, { size: 19 * u, color: '#80DEEA', align: 'center' });
    p.text(`本机记录 ${r.runs.length}/10 · 复活币 ×${d.reviveCoins}`, W / 2, py + 39 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.45)', align: 'center',
    });

    // 关闭按钮
    this.rankCloseBtn = { x: px + pw - 40 * u, y: py + 10 * u, w: 28 * u, h: 28 * u, id: 'closeRank' };
    p.fillRR(this.rankCloseBtn.x, this.rankCloseBtn.y, this.rankCloseBtn.w, this.rankCloseBtn.h, 8 * u,
      'rgba(255,255,255,0.10)');
    p.text('✕', this.rankCloseBtn.x + 14 * u, this.rankCloseBtn.y + 14 * u, {
      size: 13 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
    });

    // 最佳纪录卡片
    const cardX = px + 14 * u;
    const cardW = pw - 28 * u;
    const cardY = py + 52 * u;
    p.fillRR(cardX, cardY, cardW, 58 * u, 12 * u, 'rgba(77, 208, 225, 0.08)');
    p.strokeRR(cardX, cardY, cardW, 58 * u, 12 * u, 'rgba(77, 208, 225, 0.28)', 1);
    const cw = cardW / 2;
    if (this.iconFrames['trophy']) {
      p.iconAt('trophy', cardX + cw / 2 - 25 * u, cardY + 14 * u, 12 * u, '#FFD54F');
    }
    p.text('最高波数', cardX + cw / 2, cardY + 14 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.5)', align: 'center',
    });
    p.text(String(r.bestWave), cardX + cw / 2, cardY + 38 * u, {
      size: 22 * u, color: '#FFD54F', align: 'center', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 2,
    });
    if (this.iconFrames['skull']) {
      p.iconAt('skull', cardX + cw + cw / 2 - 33 * u, cardY + 14 * u, 12 * u, '#B9F6CA');
    }
    p.text('单局最高击杀', cardX + cw + cw / 2, cardY + 14 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.5)', align: 'center',
    });
    p.text(String(r.bestKills), cardX + cw + cw / 2, cardY + 38 * u, {
      size: 22 * u, color: '#B9F6CA', align: 'center', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 2,
    });

    // 历史战绩（前 4 局）
    if (this.iconFrames['trophy']) {
      p.iconAt('trophy', px + 20 * u, py + 126 * u, 12 * u, 'rgba(255,255,255,0.45)');
    }
    p.text('历史战绩', px + 30 * u, py + 126 * u, { size: 9 * u, color: 'rgba(255,255,255,0.55)', align: 'left' });
    const list = r.runs.slice(0, 4);
    if (list.length === 0) {
      p.text('还没有战绩，先去打一局吧', W / 2, py + 160 * u, {
        size: 10 * u, color: 'rgba(255,255,255,0.4)', align: 'center',
      });
    }
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const y = py + 136 * u + i * 28 * u;
      const rx = px + 14 * u;
      const rw = pw - 28 * u;
      p.fillRR(rx, y, rw, 24 * u, 8 * u, i === 0 ? 'rgba(255, 213, 79, 0.12)' : 'rgba(255,255,255,0.04)');
      if (i === 0) p.strokeRR(rx, y, rw, 24 * u, 8 * u, 'rgba(255, 213, 79, 0.4)', 1);
      // v4.1 前三名奖牌：金 / 银 / 铜色圆牌，比纯数字更快读出「这是我的最好成绩」
      if (i < 3) {
        const mc = ['#FFD54F', '#CFD8DC', '#D79A63'][i];
        p.circle(rx + 12 * u, y + 12 * u, 7 * u, i === 0 ? 'rgba(255,213,79,0.26)' : 'rgba(255,255,255,0.10)');
        p.circleStroke(rx + 12 * u, y + 12 * u, 7 * u, mc, 1.2 * u);
        p.text(`${i + 1}`, rx + 12 * u, y + 12 * u, {
          size: 9 * u, color: mc, align: 'center',
        });
      } else {
        p.text(`${i + 1}`, rx + 12 * u, y + 12 * u, {
          size: 10 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
        });
      }
      p.text(`第 ${it.wave} 波`, rx + 40 * u, y + 12 * u, { size: 10.5 * u, color: '#FFFFFF', align: 'left' });
      p.text(`击杀 ${it.kills}`, rx + 120 * u, y + 12 * u, { size: 9.5 * u, color: 'rgba(255,255,255,0.65)', align: 'left' });
      p.text(it.date ? it.date.slice(5) : '', rx + rw - 8 * u, y + 12 * u, {
        size: 8.5 * u, color: 'rgba(255,255,255,0.4)', align: 'right',
      });
    }

    // 分享领复活币
    const sb = { x: px + 16 * u, y: py + ph - 46 * u, w: pw - 32 * u, h: 32 * u, id: 'rankShare' };
    this.rankShareBtn = sb;
    p.fillRR(sb.x, sb.y, sb.w, sb.h, 16 * u, 'rgba(255, 193, 7, 0.92)');
    p.strokeRR(sb.x, sb.y, sb.w, sb.h, 16 * u, 'rgba(255, 255, 255, 0.55)', 1);
    if (this.iconFrames['gift']) {
      p.iconAt('gift', sb.x + 20 * u, sb.y + 16 * u, 20 * u, '#3A2A00');
    }
    p.text('分享战绩 · 领 1 枚复活币', W / 2, sb.y + 16 * u, {
      size: 11.5 * u, color: '#3A2A00', align: 'center',
    });
  }

  /** 通关自由时间：快捷栏上方的「下一关」按钮 + 倒计时 */
  private drawNextWaveBtn(d: HudData): void {
    if (d.freeT <= 0 || d.state !== 'playing' || d.overlay !== 'none') return;
    const u = this.u;
    const b = this.nextWaveBtn;
    const t = Math.max(0, Math.ceil(d.freeT));
    const mm = Math.floor(t / 60);
    const ss = ('0' + (t % 60)).slice(-2);
    this.p.fillRR(b.x, b.y + 2 * u, b.w, b.h, 14 * u, 'rgba(0, 0, 0, 0.35)');
    this.glass(b.x, b.y, b.w, b.h, 14 * u);
    this.p.strokeRR(b.x, b.y, b.w, b.h, 14 * u, 'rgba(255, 213, 79, 0.8)', 1.5);
    this.p.text(`${d.mode === 'arena' ? '下一波' : '下一关'} ▶ · ${mm}:${ss}`, b.x + b.w / 2, b.y + b.h / 2, {
      size: 13 * u, color: '#FFD54F', align: 'center', stroke: 'rgba(0,0,0,0.3)', strokeWidth: 3,
    });
    // 斗兽场自由时间可离开返回寻宝模式
    if (d.mode === 'arena') {
      const lb = this.leaveArenaBtn;
      this.p.fillRR(lb.x, lb.y + 2 * u, lb.w, lb.h, 14 * u, 'rgba(0, 0, 0, 0.35)');
      this.glass(lb.x, lb.y, lb.w, lb.h, 14 * u);
      this.p.strokeRR(lb.x, lb.y, lb.w, lb.h, 14 * u, 'rgba(126, 227, 196, 0.8)', 1.5);
      this.p.text('离开斗兽场', lb.x + lb.w / 2, lb.y + lb.h / 2, {
        size: 13 * u, color: '#7EE3C4', align: 'center', stroke: 'rgba(0,0,0,0.3)', strokeWidth: 3,
      });
    }
  }

  /** v3.4 斗兽场：金币召唤分身按钮（左上金币面板下方） */
  private drawSummonBtn(d: HudData): void {
    if (d.mode !== 'arena' || d.overlay !== 'none' || d.state !== 'playing') return;
    const u = this.u;
    const b = this.summonBtn;
    const full = d.cloneCount >= d.cloneMax;
    const poor = d.coins < d.cloneCost;
    const disabled = full || poor;
    const accent = full ? '#90A4AE' : poor ? '#EF9A9A' : '#FFD54F';
    this.p.fillRR(b.x, b.y + 2 * u, b.w, b.h, 14 * u, 'rgba(0, 0, 0, 0.35)');
    this.glass(b.x, b.y, b.w, b.h, 14 * u);
    this.p.strokeRR(b.x, b.y, b.w, b.h, 14 * u,
      disabled ? 'rgba(144, 164, 174, 0.5)' : 'rgba(255, 213, 79, 0.8)', 1.5);
    // 左侧两个小圆点：示意分身
    this.p.setAlpha(disabled ? 0.5 : 0.95);
    this.p.circle(b.x + 13 * u, b.y + b.h / 2 + 5 * u, 3.2 * u, accent);
    this.p.circle(b.x + 13 * u, b.y + b.h / 2 - 6 * u, 2.4 * u, accent);
    this.p.setAlpha(1);
    const tx = b.x + 24 * u;
    this.p.text(full ? '分身已满' : `召唤分身 ${d.cloneCount}/${d.cloneMax}`,
      tx, b.y + b.h / 2 + 5.5 * u, {
        size: 10.5 * u, color: disabled ? '#B0BEC5' : '#FFF3C4', align: 'left',
        stroke: 'rgba(0,0,0,0.3)', strokeWidth: 3,
      });
    this.p.text(full ? '不再消耗金币' : `-${d.cloneCost} 金币`,
      tx, b.y + b.h / 2 - 6 * u, {
        size: 9 * u, color: accent, align: 'left',
      });
  }

  /** 准星对准宝箱时的提示：金边胶囊 + 迷你宝箱 + 呼吸光 */
  private drawChestHint(d: HudData): void {
    if (d.chestHint <= 0.01) return;
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;
    const t = d.time;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);

    const w = 170 * u;
    const h = 26 * u;
    const x = W / 2 - w / 2;
    // 下移到 H*0.62：上面留给波次结算浮层（H*0.43 附近），两条信息不再叠在一起
    const y = H * 0.62;

    p.setAlpha(Math.min(1, d.chestHint) * 0.96);
    p.glow(W / 2, y + h / 2, w * 0.42, '#FFC107', 0.10 + 0.06 * pulse);
    // 外圈更大的圆角底板，提示条在任何地形（草地/雪地/岩浆）上都能立住
    p.fillRR(x - 5 * u, y - 4 * u, w + 10 * u, h + 8 * u, (h + 8 * u) / 2, 'rgba(0, 0, 0, 0.28)');
    p.fillRR(x, y + 1.5 * u, w, h, h / 2, 'rgba(0, 0, 0, 0.35)');
    p.fillRR(x, y, w, h, h / 2, 'rgba(10, 14, 22, 0.86)');
    p.fillRR(x + 1.5 * u, y + 1.2 * u, w - 3 * u, h * 0.45, h * 0.24, 'rgba(255, 213, 79, 0.10)');
    p.strokeRR(x, y, w, h, h / 2,
      `rgba(255, 213, 79, ${(0.5 + 0.32 * pulse).toFixed(2)})`, 1.2 * u);
    this.drawMiniChest(x + 20 * u, y + h / 2, 8.5 * u);
    // v4.0 开箱读条：贴近宝箱后提示条变成进度，底部细线同步填充，开箱过程有明确的"在读条"感
    const cp = Math.max(0, Math.min(1, d.chestProgress || 0));
    p.text(cp > 0 ? `宝箱开启中 ${Math.round(cp * 100)}%` : '宝箱 · 靠近自动开启', x + w / 2 + 10 * u, y + h / 2 + 0.3 * u, {
      size: 10 * u, color: cp > 0 ? '#FFD54F' : '#FFE082', align: 'center',
      stroke: 'rgba(60, 36, 0, 0.7)', strokeWidth: 3,
    });
    if (cp > 0) {
      const bw2 = w - 26 * u;
      const bx2 = x + 14 * u;
      const by2 = y + h - 3.2 * u;
      p.fillRR(bx2, by2, bw2, 2.4 * u, 1.2 * u, 'rgba(255, 255, 255, 0.16)');
      p.fillRR(bx2, by2, Math.max(2 * u, bw2 * cp), 2.4 * u, 1.2 * u, '#FFD54F');
    }
    p.setAlpha(1);
  }

  /** 寻宝模式：最近宝箱方位指引（准星内圈橙色箭头 + 距离），避免玩家在野外乱逛 */
  private drawChestArrow(d: HudData): void {
    const ca = d.chestArrow;
    if (!ca || d.overlay !== 'none' || d.state !== 'playing') return;
    const u = this.u;
    const cx = this.W / 2;
    const cy = this.H / 2;
    const R = 42 * u;
    const sx = cx + Math.sin(ca.angle) * R;
    const sy = cy - Math.cos(ca.angle) * R;
    const pulse = 0.72 + 0.28 * Math.sin(d.time * 3.2);
    // 光晕让箭头在草地/雪地背景上也能一眼看到
    this.p.glow(sx, sy, 14 * u, '#FFB74D', 0.18 * pulse);
    this.p.save();
    this.p.translate(sx, sy);
    this.p.rotate(ca.angle);
    this.p.setAlpha(0.95);
    this.p.poly([[0, -8.4 * u], [5.6 * u, 4.8 * u], [-5.6 * u, 4.8 * u]], '#FFB74D');
    this.p.polyStroke([[0, -8.4 * u], [5.6 * u, 4.8 * u], [-5.6 * u, 4.8 * u], [0, -8.4 * u]],
      'rgba(90, 45, 0, 0.72)', 1.2 * u);
    this.p.setAlpha(1);
    this.p.restore();
    // v4.1 宝箱光柱：箭头向上飘起三道光条，远看也能注意到宝箱方向
    for (let i = 0; i < 3; i++) {
      const rise = (d.time * 0.9 + i * 0.33) % 1;
      this.p.setAlpha((1 - rise) * 0.4);
      this.p.rect(sx - 1.6 * u, sy - 15 * u - rise * 20 * u, 3.2 * u, 9 * u, '#FFD54F');
    }
    this.p.setAlpha(1);
    const label = `${Math.round(ca.dist)}m`;
    const lw = 44 * u;
    const ly = sy + (Math.cos(ca.angle) > 0 ? -17 * u : 17 * u);
    const lx = Math.max(lw / 2 + 4 * u, Math.min(this.W - lw / 2 - 4 * u, sx));
    this.p.setAlpha(0.55 + 0.45 * pulse);
    this.p.fillRR(lx - lw / 2, ly - 6.5 * u, lw, 13 * u, 6 * u, 'rgba(8, 14, 22, 0.62)');
    this.p.strokeRR(lx - lw / 2, ly - 6.5 * u, lw, 13 * u, 6 * u, 'rgba(255, 183, 77, 0.5)', 1);
    this.drawMiniChest(lx - 12 * u, ly, 6 * u);
    this.p.text(label, lx + 6 * u, ly, { size: 8 * u, color: '#FFCC80', align: 'center' });
    this.p.setAlpha(1);
  }

  /** 寻宝模式：世界 BOSS 方向指引（环绕准星的金色箭头 + 名称/距离/血条） */
  private drawBossArrows(d: HudData): void {
    if (!d.bossArrows || d.overlay !== 'none' || d.state !== 'playing') return;
    const u = this.u;
    const W = this.W;
    const cx = W / 2;
    const cy = this.H / 2;
    const R = 66 * u;
    // 多只 BOSS 方位接近时标签会叠成重影：按距离取最近的几个，且标签互相重叠时只保留箭头
    const list = d.bossArrows.slice().sort((a, b) => a.dist - b.dist).slice(0, 4);
    const drawn: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const a of list) {
      const sx = cx + Math.sin(a.angle) * R;
      const sy = cy - Math.cos(a.angle) * R;
      // 三角箭头指向 BOSS 方位
      this.p.save();
      this.p.translate(sx, sy);
      this.p.rotate(a.angle);
      this.p.setAlpha(0.92);
      this.p.poly([[0, -7.5 * u], [4.8 * u, 4.2 * u], [-4.8 * u, 4.2 * u]], '#FFD54F');
      this.p.polyStroke([[0, -7.5 * u], [4.8 * u, 4.2 * u], [-4.8 * u, 4.2 * u], [0, -7.5 * u]], 'rgba(80,44,0,0.7)', 1);
      this.p.setAlpha(1);
      this.p.restore();
      // 标签放箭头外侧，避免压准星
      const above = Math.cos(a.angle) > 0;
      const ly = sy + (above ? -18 * u : 18 * u);
      const name = a.name.length > 6 ? a.name.slice(0, 6) + '…' : a.name;
      const label = `${name} ${Math.round(a.dist)}m`;
      const lw = Math.min(W - 16 * u, Math.max(54 * u, label.length * 7.2 * u + 10 * u));
      // 贴边时把标签拉回屏幕内，避免文字被裁切
      const lx = Math.max(lw / 2 + 4 * u, Math.min(W - lw / 2 - 4 * u, sx));
      const rect = { x: lx - lw / 2, y: ly - 13 * u, w: lw, h: 28 * u };
      if (drawn.some((r) => this.rectsOverlap(r, rect))) continue;
      drawn.push(rect);
      this.p.fillRR(lx - lw / 2, ly - 6.5 * u, lw, 13 * u, 6 * u, 'rgba(8, 14, 22, 0.62)');
      this.p.strokeRR(lx - lw / 2, ly - 6.5 * u, lw, 13 * u, 6 * u, 'rgba(255, 213, 79, 0.45)', 1);
      this.p.text(label, lx, ly, { size: 8 * u, color: '#FFD54F', align: 'center' });
      // 迷你血条
      const bw = 38 * u;
      const by = ly + (above ? 9 * u : -11.5 * u);
      this.p.fillRR(sx - bw / 2, by, bw, 3 * u, 1.5 * u, 'rgba(255,255,255,0.20)');
      this.p.fillRR(sx - bw / 2, by, Math.max(3 * u, bw * Math.max(0, Math.min(1, a.hpRatio))), 3 * u, 1.5 * u, '#FFD54F');
    }
  }

  /** HUD 标签矩形是否重叠（入参为左上角坐标，留 2u 间隙） */
  private rectsOverlap(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ): boolean {
    const gap = 2 * this.u;
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2;
    const bcy = b.y + b.h / 2;
    return Math.abs(acx - bcx) < (a.w + b.w) / 2 + gap
      && Math.abs(acy - bcy) < (a.h + b.h) / 2 + gap;
  }

  /** 豪华宝箱徽章：放射光芒 + 掀盖宝箱 + 飘浮金币（t 为秒级时间，用于呼吸/闪动） */
  private drawChestEmblem(cx: number, cy: number, s: number, t: number): void {
    const p = this.p;
    const pulse = 0.72 + 0.28 * Math.sin(t * 2.4);
    // 背光
    p.glow(cx, cy - s * 0.1, s * 1.55, '#FFC107', 0.20 * pulse);
    // 缓慢旋转的放射光芒
    p.save();
    p.translate(cx, cy - s * 0.18);
    p.rotate(t * 0.16);
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2;
      const len = s * (1.25 + 0.1 * Math.sin(t * 3 + i));
      p.poly([
        [0, 0],
        [Math.cos(a0 - 0.16) * len, Math.sin(a0 - 0.16) * len],
        [Math.cos(a0 + 0.16) * len, Math.sin(a0 + 0.16) * len],
      ], 'rgba(255, 213, 79, 0.15)');
    }
    p.restore();
    // 从箱口冲出的金色光柱
    p.poly([
      [cx - s * 0.6, cy - s * 0.1],
      [cx + s * 0.6, cy - s * 0.1],
      [cx + s * 0.3, cy - s * 1.1],
      [cx - s * 0.3, cy - s * 1.1],
    ], `rgba(255, 224, 130, ${(0.16 + 0.1 * pulse).toFixed(3)})`);
    // 掀开的箱盖（向后仰）
    p.save();
    p.translate(cx, cy - s * 0.1);
    p.rotate(-0.34);
    p.quadFill([
      [-s * 0.66, 0], [s * 0.66, 0], [s * 0.56, -s * 0.36], [-s * 0.56, -s * 0.36],
    ], '#A1887F');
    p.quadFill([
      [-s * 0.62, -s * 0.1], [s * 0.62, -s * 0.1], [s * 0.58, -s * 0.2], [-s * 0.58, -s * 0.2],
    ], '#FFC107');
    p.quadFill([
      [-s * 0.56, -s * 0.28], [s * 0.56, -s * 0.28], [s * 0.54, -s * 0.36], [-s * 0.54, -s * 0.36],
    ], '#FFD54F');
    p.restore();
    // 箱体
    p.fillRR(cx - s * 0.7, cy - s * 0.1, s * 1.4, s * 0.72, s * 0.1, '#8D6E63');
    for (let i = 0; i < 2; i++) {
      p.rect(cx - s * 0.6, cy + s * 0.12 + i * s * 0.22, s * 1.2, s * 0.04, 'rgba(62, 39, 35, 0.4)');
    }
    // 箱口高光面
    p.fillRR(cx - s * 0.7, cy - s * 0.1, s * 1.4, s * 0.13, s * 0.05, '#B08B7A');
    // 金属包边 + 底金条
    p.fillRR(cx - s * 0.7, cy - s * 0.1, s * 0.1, s * 0.72, s * 0.03, '#FFC107');
    p.fillRR(cx + s * 0.6, cy - s * 0.1, s * 0.1, s * 0.72, s * 0.03, '#FFC107');
    p.fillRR(cx - s * 0.7, cy + s * 0.54, s * 1.4, s * 0.08, s * 0.03, '#FFB300');
    // 金色锁扣 + 钥匙孔
    p.fillRR(cx - s * 0.14, cy + s * 0.02, s * 0.28, s * 0.26, s * 0.05, '#FFD54F');
    p.circle(cx, cy + s * 0.13, s * 0.055, 'rgba(62, 39, 35, 0.8)');
    p.rect(cx - s * 0.02, cy + s * 0.13, s * 0.04, s * 0.1, 'rgba(62, 39, 35, 0.8)');
    // 木面高光
    p.circle(cx - s * 0.42, cy + s * 0.07, s * 0.045, 'rgba(255, 255, 255, 0.35)');
    // 飘浮金币
    for (let i = 0; i < 3; i++) {
      const a = t * 1.6 + i * 2.1;
      const gx = cx + Math.sin(a) * s * 0.9;
      const gy = cy - s * 0.62 - (0.5 + 0.5 * Math.sin(t * 2 + i)) * s * 0.5;
      p.circle(gx, gy, s * 0.075, 'rgba(255, 213, 79, 0.85)');
      p.circle(gx - s * 0.02, gy - s * 0.02, s * 0.03, 'rgba(255, 249, 196, 0.9)');
    }
  }

  /** 品质星级（1~5 颗小金星，居中排布） */
  private drawTierStars(cx: number, cy: number, tier: number, r: number, color: string): void {
    const n = Math.max(1, Math.min(5, tier));
    const gap = r * 2.5;
    for (let i = 0; i < n; i++) {
      this.p.star(cx + (i - (n - 1) / 2) * gap, cy, r, color, 0);
    }
  }

  /** 迷你宝箱图标（准星提示胶囊用） */
  private drawMiniChest(cx: number, cy: number, s: number): void {
    const p = this.p;
    p.fillRR(cx - s, cy - s * 0.52, s * 2, s * 1.08, s * 0.16, '#A1887F');
    p.rect(cx - s * 0.92, cy - s * 0.1, s * 1.84, s * 0.13, 'rgba(62, 39, 35, 0.45)');
    p.rect(cx - s * 0.92, cy + s * 0.3, s * 1.84, s * 0.1, 'rgba(62, 39, 35, 0.35)');
    p.fillRR(cx - s, cy - s * 0.64, s * 2, s * 0.34, s * 0.12, '#BCAAA4');
    p.rect(cx - s * 0.95, cy - s * 0.62, s * 1.9, s * 0.07, '#FFD54F');
    p.rect(cx - s * 0.92, cy - s * 0.52, s * 0.16, s * 1.08, '#FFC107');
    p.rect(cx + s * 0.76, cy - s * 0.52, s * 0.16, s * 1.08, '#FFC107');
    p.fillRR(cx - s * 0.18, cy - s * 0.16, s * 0.36, s * 0.42, s * 0.07, '#FFD54F');
    p.circle(cx, cy + s * 0.03, s * 0.07, 'rgba(62, 39, 35, 0.8)');
  }

  /** 宝箱奖励面板：斗兽场二选一（免费一件，另一件看广告领取） */
  private drawReward(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const r = d.reward;
    if (!r) return;

    const p = this.p;
    const t = d.time;
    const picked = d.rewardPicked;
    const second = d.rewardSecond;
    const tc = TIER_COLORS[Math.max(r.weapon.tier, r.equip.tier)] || '#FFD54F';
    const cx = W / 2;

    // ---- 全屏遮罩：深色 + 金色氛围光 + 星尘 ----
    p.rect(0, 0, W, H, 'rgba(3, 6, 12, 0.82)');
    p.glow(cx, H * 0.42, Math.max(W, H) * 0.42, '#FFC107', 0.05);
    for (let i = 0; i < 14; i++) {
      const sx = W * (0.1 + 0.8 * (((i * 37) % 100) / 100));
      const sy = H * (0.08 + 0.84 * (((i * 61) % 100) / 100));
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.1 + i * 1.7));
      p.circle(sx, sy, (0.7 + (i % 3) * 0.45) * u, '#FFE082', 0.12 * tw);
    }

    // ---- 面板主体：金边木箱质感 ----
    const pw = Math.min(W * 0.92, 384 * u);
    const ph = Math.min(H * 0.94, 320 * u);
    const px = cx - pw / 2;
    const py = (H - ph) / 2;

    p.fillRR(px + 2 * u, py + 5 * u, pw, ph, 20 * u, 'rgba(0, 0, 0, 0.45)');
    p.glow(cx, py + ph * 0.5, pw * 0.62, tc, 0.10);
    p.fillRR(px, py, pw, ph, 20 * u, '#0E1622');
    p.fillRR(px + 2 * u, py + 2 * u, pw - 4 * u, ph * 0.34, 18 * u, 'rgba(120, 84, 20, 0.16)');
    // 木纹横线
    for (let i = 1; i < 7; i++) {
      p.rect(px + 14 * u, py + i * (ph / 7), pw - 28 * u, 1 * u, 'rgba(255, 213, 79, 0.045)');
    }
    // 双层描边
    p.strokeRR(px, py, pw, ph, 20 * u, 'rgba(255, 213, 79, 0.92)', 1.8 * u);
    p.strokeRR(px + 4.5 * u, py + 4.5 * u, pw - 9 * u, ph - 9 * u, 16 * u, 'rgba(255, 213, 79, 0.24)', 1 * u);
    // 四角金珠
    const corners: number[][] = [[px, py], [px + pw, py], [px, py + ph], [px + pw, py + ph]];
    for (const cpos of corners) {
      p.circle(cpos[0], cpos[1], 3.4 * u, '#FFD54F');
      p.circle(cpos[0], cpos[1], 1.5 * u, '#FFF8E1');
    }
    // 顶部中央菱形饰带
    p.rect(cx - 64 * u, py + 12 * u, 52 * u, 1.2 * u, 'rgba(255, 213, 79, 0.5)');
    p.rect(cx + 12 * u, py + 12 * u, 52 * u, 1.2 * u, 'rgba(255, 213, 79, 0.5)');
    p.save();
    p.translate(cx, py + 12.6 * u);
    p.rotate(Math.PI / 4);
    p.rect(-3 * u, -3 * u, 6 * u, 6 * u, '#FFD54F');
    p.restore();

    // ---- 宝箱徽章 + 标题 ----
    this.drawChestEmblem(cx, py + 50 * u, 25 * u, t);
    const title = picked < 0 ? '宝箱二选一' : (second ? '宝箱奖励' : '获得奖励');
    p.text(title, cx, py + 90 * u, {
      size: 22 * u, color: '#FFE082', align: 'center',
      stroke: 'rgba(70, 40, 0, 0.85)', strokeWidth: 4,
    });
    p.text(
      picked < 0 ? '免费挑选一件 · 另一件可看广告领取'
        : (second ? '两件奖励全部到手' : '另一件仍可看广告领取'),
      cx, py + 107 * u,
      { size: 8.8 * u, color: 'rgba(255, 243, 196, 0.62)', align: 'center', regular: true },
    );
    p.rect(px + 28 * u, py + 118 * u, pw - 56 * u, 1 * u, 'rgba(255, 213, 79, 0.28)');

    // ---- 奖励卡片 ----
    const cw = Math.min((pw - 44 * u) / 2, 152 * u);
    const ch = 132 * u;
    const gap = 12 * u;
    const cy = py + 126 * u;
    const cx0 = cx - (cw * 2 + gap) / 2;
    const cards: Array<[EquipDef, string]> = [[r.weapon, '武器'], [r.equip, '装备']];
    for (let i = 0; i < 2; i++) {
      const it = cards[i][0];
      const cc = TIER_COLORS[it.tier] || '#FFFFFF';
      const cardX = cx0 + i * (cw + gap);
      const isPicked = picked === i;
      const isOther = picked >= 0 && picked !== i;
      const taken = isOther && second;
      const dim = isOther && !taken;
      const glowA = dim ? 0.05 : 0.14 + 0.05 * Math.sin(t * 2 + i);

      p.fillRR(cardX + 1 * u, cy + 3 * u, cw, ch, 16 * u, 'rgba(0, 0, 0, 0.35)');
      p.fillRR(cardX, cy, cw, ch, 16 * u, 'rgba(14, 22, 33, 0.96)');
      p.fillRR(cardX, cy, cw, ch * 0.55, 16 * u, cc + (dim ? '0A' : '16'));
      p.glow(cardX + cw / 2, cy + 42 * u, cw * 0.42, cc, glowA);
      // 顶部品质高光条 + 内侧细边
      p.fillRR(cardX + 10 * u, cy + 5 * u, cw - 20 * u, 2.6 * u, 1.3 * u, cc);
      p.strokeRR(cardX + 2 * u, cy + 2 * u, cw - 4 * u, ch - 4 * u, 14 * u, 'rgba(255, 255, 255, 0.07)', 1 * u);
      const edge = isPicked ? '#7BE38A' : (taken ? '#FFD54F' : cc);
      p.strokeRR(cardX, cy, cw, ch, 16 * u, edge,
        (isPicked || taken) ? 2 * u : 1.4 * u, dim ? 0.4 : 0.92);
      // 卡面扫光
      const sweep = ((t * 0.28 + i * 0.5) % 1) * (cw - 24 * u) + 12 * u;
      p.fillRR(cardX + sweep, cy + 8 * u, 5 * u, ch - 16 * u, 2.5 * u, 'rgba(255, 255, 255, 0.045)');
      // 品质星级
      this.drawTierStars(cardX + cw - 13 * u, cy + 15 * u, it.tier, 2.6 * u,
        dim ? 'rgba(255, 255, 255, 0.28)' : '#FFE082');
      // 图标底盘
      const iconY = cy + 46 * u;
      p.circle(cardX + cw / 2, iconY, 20 * u, 'rgba(0, 0, 0, 0.32)');
      p.circleStroke(cardX + cw / 2, iconY, 20 * u, cc, 1.3 * u, dim ? 0.45 : 0.85);
      p.circleStroke(cardX + cw / 2, iconY, 16.5 * u, 'rgba(255, 255, 255, 0.10)', 1 * u);
      this.slotIcon(it.slot, cardX + cw / 2, iconY, 24 * u, it.color);
      // 文本
      p.text(it.name, cardX + cw / 2, cy + 72 * u, {
        size: 11.5 * u, color: cc, align: 'center', stroke: 'rgba(0,0,0,0.55)', strokeWidth: 3,
      });
      p.text(`${TIER_NAMES[it.tier]} · ${cards[i][1]}`, cardX + cw / 2, cy + 84 * u, {
        size: 7.6 * u, color: 'rgba(255,255,255,0.55)', align: 'center', regular: true,
      });
      p.text(mainStat(it), cardX + cw / 2, cy + 96 * u, {
        size: 9.2 * u, color: '#9BE7B0', align: 'center',
      });

      // 卡片底部状态按钮
      const btnY = cy + ch - 26 * u;
      const btnH = 20 * u;
      const btnW = cw - 22 * u;
      const btnX = cardX + 11 * u;
      if (picked < 0) {
        const hot = 0.5 + 0.5 * Math.sin(t * 3 + i);
        p.fillRR(btnX, btnY + 1.6 * u, btnW, btnH, 10 * u, 'rgba(0, 0, 0, 0.3)');
        p.fillRR(btnX, btnY, btnW, btnH, 10 * u, shadeHex('#FFB300', 0.9 + 0.12 * hot));
        p.fillRR(btnX + 1.5 * u, btnY + 1.5 * u, btnW - 3 * u, btnH * 0.5, 8 * u, 'rgba(255, 255, 255, 0.24)');
        p.strokeRR(btnX, btnY, btnW, btnH, 10 * u, 'rgba(255, 243, 196, 0.85)', 1 * u);
        p.text('点击拿走', cardX + cw / 2, btnY + btnH / 2, {
          size: 9.2 * u, color: '#3E2A00', align: 'center',
        });
        if (i === 0) this.pickWBtn = { x: cardX, y: cy, w: cw, h: ch, id: 'pickW' };
        else this.pickEBtn = { x: cardX, y: cy, w: cw, h: ch, id: 'pickE' };
      } else if (isPicked) {
        p.fillRR(btnX, btnY, btnW, btnH, 10 * u, 'rgba(123, 227, 138, 0.18)');
        p.strokeRR(btnX, btnY, btnW, btnH, 10 * u, 'rgba(123, 227, 138, 0.75)', 1 * u);
        p.text('✔ 已选择', cardX + cw / 2, btnY + btnH / 2, {
          size: 9.2 * u, color: '#A5F0B3', align: 'center',
        });
      } else if (taken) {
        p.fillRR(btnX, btnY, btnW, btnH, 10 * u, 'rgba(255, 213, 79, 0.18)');
        p.strokeRR(btnX, btnY, btnW, btnH, 10 * u, 'rgba(255, 213, 79, 0.7)', 1 * u);
        p.text('✔ 已领取', cardX + cw / 2, btnY + btnH / 2, {
          size: 9.2 * u, color: '#FFE082', align: 'center',
        });
      } else {
        // 未选中的另一件：看广告领取
        this.adSecondBtn = { x: cardX, y: cy, w: cw, h: ch, id: 'adSecond' };
        const hot = 0.5 + 0.5 * Math.sin(t * 3 + 1.2);
        p.fillRR(btnX, btnY, btnW, btnH, 10 * u, `rgba(244, 107, 149, ${(0.2 + 0.1 * hot).toFixed(3)})`);
        p.fillRR(btnX + 1.5 * u, btnY + 1.5 * u, btnW - 3 * u, btnH * 0.48, 8 * u, 'rgba(255, 255, 255, 0.12)');
        p.strokeRR(btnX, btnY, btnW, btnH, 10 * u, PINK, 1 * u);
        p.text('▶ 看广告领取', cardX + cw / 2, btnY + btnH / 2, {
          size: 8.8 * u, color: '#F8BBD0', align: 'center',
        });
      }
    }

    // ---- 底部：收下按钮 / 提示 ----
    if (picked >= 0) {
      const bw = Math.min(pw - 120 * u, 210 * u);
      const bh = 36 * u;
      const bx = cx - bw / 2;
      const by = py + ph - 48 * u;
      this.rewardBtn = { x: bx, y: by, w: bw, h: bh, id: 'rewardClose' };
      p.fillRR(bx, by + 3 * u, bw, bh, 14 * u, 'rgba(0, 0, 0, 0.4)');
      p.fillRR(bx, by, bw, bh, 14 * u, '#C98A00');
      p.fillRR(bx + 1.5 * u, by + 1.5 * u, bw - 3 * u, bh * 0.52, 12 * u, '#FFD54F');
      p.fillRR(bx + 1.5 * u, by + bh * 0.52, bw - 3 * u, bh * 0.46, 12 * u, 'rgba(255, 179, 0, 0.9)');
      p.fillRR(bx + 8 * u, by + 3 * u, bw - 16 * u, 2 * u, 1 * u, 'rgba(255, 255, 255, 0.5)');
      p.strokeRR(bx, by, bw, bh, 14 * u, 'rgba(255, 243, 196, 0.95)', 1.2 * u);
      p.text('收下宝箱奖励', cx, by + bh / 2, {
        size: 14.5 * u, color: '#3E2A00', align: 'center',
        stroke: 'rgba(255, 243, 196, 0.35)', strokeWidth: 2,
      });
    } else {
      // 未选择时不可关闭
      this.rewardBtn = { x: -9999, y: -9999, w: 1, h: 1, id: 'rewardClose' };
      const hot = 0.55 + 0.45 * Math.sin(t * 2.6);
      p.text('选择一件后关闭面板', cx, py + ph - 24 * u, {
        size: 9 * u, color: `rgba(255, 243, 196, ${(0.35 + 0.25 * hot).toFixed(3)})`,
        align: 'center', regular: true,
      });
    }

    // 复位当前不应命中的区域
    if (picked >= 0) {
      this.pickWBtn = { x: -9999, y: -9999, w: 1, h: 1, id: 'pickW' };
      this.pickEBtn = { x: -9999, y: -9999, w: 1, h: 1, id: 'pickE' };
    }
    if (picked < 0 || second) {
      this.adSecondBtn = { x: -9999, y: -9999, w: 1, h: 1, id: 'adSecond' };
    }
  }

  /** 伤害飘字：普通白色，暴击金色大字 + 「暴击!」 */
  private drawDmgTexts(d: HudData): void {
    const u = this.u;
    for (const t of d.dmgTexts) {
      // 大数字（≥100）额外放大一档；暴击再放大
      const base = t.big ? 19 : t.crit ? 17 : 12;
      const size = base * u * t.scale;
      this.p.setAlpha(t.alpha);
      const color = t.big ? '#FFE082' : t.crit ? '#FFD54F' : '#FFFFFF';
      if (t.crit || t.big) this.p.glow(t.x, t.y, size * 0.9, color, 0.18 * t.alpha);
      this.p.text(t.text, t.x, t.y, {
        size, color, align: 'center',
        stroke: 'rgba(0, 0, 0, 0.78)', strokeWidth: (t.big ? 5.5 : t.crit ? 4.6 : 3) * u,
      });
      // 暴击标识：放在数字右侧小角标，不再往上顶到名牌（1.35m 处）位置
      if (t.crit) {
        this.p.text('✦', t.x + size * 0.85, t.y - size * 0.5, {
          size: 9 * u, color: '#FFE082', align: 'center',
          stroke: 'rgba(0, 0, 0, 0.7)', strokeWidth: 2.5 * u,
        });
      }
      this.p.setAlpha(1);
    }
  }

  /** 怪物头顶名牌：颜色按等级区分，BOSS 金色带底衬 */
  /** 寻宝宝箱战利品飘条：两件物品从上方滑入，停留后淡出，不打断探索 */
  private drawLootFeed(d: HudData): void {
    const list = d.lootFeed;
    if (!list || !list.length) return;
    const u = this.u;
    const W = this.W;
    const p = this.p;
    const a = Math.max(0, Math.min(1, d.lootAlpha ?? 1));
    const cw = 118 * u;
    const ch = 32 * u;
    const gap = 8 * u;
    const total = list.length * cw + (list.length - 1) * gap;
    const x0 = W / 2 - total / 2;
    // 挂在顶部模式条下方、与新手提示同一行（战利品优先，此时不画提示条）
    const y = 92 * u + this.safeTop - (1 - a) * 8 * u;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const cc = TIER_COLORS[it.tier] || '#FFFFFF';
      const x = x0 + i * (cw + gap);
      p.setAlpha(a);
      p.fillRR(x + 1 * u, y + 2.5 * u, cw, ch, 10 * u, 'rgba(0, 0, 0, 0.35)');
      p.fillRR(x, y, cw, ch, 10 * u, 'rgba(10, 16, 26, 0.9)');
      p.fillRR(x, y, cw, 12 * u, 10 * u, cc + '24');
      p.strokeRR(x, y, cw, ch, 10 * u, cc, 1.3 * u, 0.95);
      const icx = x + 18 * u;
      const icy = y + ch / 2 + 2 * u;
      p.circle(icx, icy, 11.5 * u, 'rgba(0, 0, 0, 0.34)');
      p.circleStroke(icx, icy, 11.5 * u, cc, 1.1 * u, 0.9);
      this.slotIcon(it.slot, icx, icy, 16 * u, it.color);
      p.text(it.name, x + 34 * u, y + 18 * u, {
        size: 10 * u, color: cc, align: 'left', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 3,
      });
      p.text(`${TIER_NAMES[it.tier]} · ${it.slot === 'weapon' ? '武器' : '装备'}`, x + 34 * u, y + 27.5 * u, {
        size: 7 * u, color: 'rgba(255,255,255,0.58)', align: 'left', regular: true,
      });
      p.setAlpha(1);
    }
  }

  private drawMobNames(d: HudData): void {
    const u = this.u;
    // 简单 2D 避让：后画的名字若和已画的重叠就跳过，避免多名怪挤在一起叠字
    const used: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    for (const n of d.mobNames) {
      const w = n.text.length * 11 * u;
      const x0 = n.x - w / 2 - 6 * u;
      const y0 = n.y - 9 * u;
      const x1 = x0 + w + 12 * u;
      const y1 = y0 + 18 * u;
      let hit = false;
      for (const r of used) {
        if (x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0) { hit = true; break; }
      }
      if (hit && !n.boss) continue;
      used.push({ x0, y0, x1, y1 });
      // 底衬胶囊：BOSS/精英用高对比底（金/紫），普通最近两只只给很淡的一层
      // —— 几十只怪同屏时，淡底不会把画面糊成一片黑块，但紧贴文字仍看得清
      const strong = n.boss || (n.color !== '#FFFFFF' && !n.near);
      this.p.fillRR(x0, y0, w + 12 * u, 18 * u, 9 * u,
        n.boss ? 'rgba(80, 50, 0, 0.62)'
          : strong ? 'rgba(12, 16, 28, 0.62)'
            : 'rgba(12, 16, 28, 0.46)');
      // 阴影 + 正文（模拟描边）
      this.p.text(n.text, n.x + 1 * u, n.y + 1 * u, { size: 11 * u, color: 'rgba(0,0,0,0.8)', align: 'center' });
      this.p.text(n.text, n.x, n.y, { size: 11 * u, color: n.color, align: 'center' });
      // v4.0 精英/BOSS 头顶微型血条：不用抬头看顶部大血条也能判断还能打多久
      if (n.hp !== undefined) {
        const hw = Math.min(110 * u, Math.max(60 * u, n.text.length * 10 * u));
        const hx = n.x - hw / 2;
        const hy = y0 + 19 * u;
        const hr = Math.max(0, Math.min(1, n.hp));
        this.p.fillRR(hx, hy, hw, 4.4 * u, 2.2 * u, 'rgba(0,0,0,0.66)');
        if (hr > 0.01) {
          const hc = hr > 0.5 ? '#FF7043' : hr > 0.25 ? '#FFB300' : '#FF1744';
          this.p.fillRR(hx, hy, Math.max(2 * u, hw * hr), 4.4 * u, 2.2 * u, hc);
        }
        // BOSS 右侧补百分比：大血条在屏幕顶部，近身时这行数字更好读
        if (n.boss) {
          this.p.text(`${Math.round(hr * 100)}%`, hx + hw + 4 * u, hy + 2.2 * u, {
            size: 8 * u, color: '#FFCC80', align: 'left',
            stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
          });
        }
      }
    }
  }

  /** 斗兽场 BOSS 顶部大血条：名字 + 波次 + 渐变血条 */
  private drawArenaBossBar(d: HudData): void {
    if (!d.arenaBoss || d.state !== 'playing') return;
    const u = this.u;
    const W = this.W;
    const b = d.arenaBoss;
    const bw = 300 * u;
    const bh = 14 * u;
    const bx = W / 2 - bw / 2;
    const by = (52 + 40) * u + d.safeTop; // 位于右上角功能按钮行下方
    // 标题：👑 名字 · 第N波
    const title = `👑 ${b.name} · 第${b.wave}波`;
    this.p.text(title, W / 2 + 1 * u, by - 6 * u + 1 * u, { size: 13 * u, color: 'rgba(0,0,0,0.8)', align: 'center' });
    this.p.text(title, W / 2, by - 6 * u, { size: 13 * u, color: '#FFD54F', align: 'center' });
    // 底 + 金框
    this.p.fillRR(bx - 2 * u, by + 4 * u, bw + 4 * u, bh + 4 * u, 8 * u, 'rgba(10, 6, 4, 0.72)');
    this.p.strokeRR(bx - 2 * u, by + 4 * u, bw + 4 * u, bh + 4 * u, 8 * u, '#FFD54F', 1.5 * u);
    // 血条：暗红底 + 金红填充 + 顶部高光
    this.p.fillRR(bx, by + 6 * u, bw, bh, 6 * u, '#3A0E0E');
    const fw = bw * Math.max(0, Math.min(1, b.ratio));
    const enraged = b.ratio > 0 && b.ratio < 0.25;
    if (fw > 1) {
      const fillCol = enraged ? '#FF1744' : '#C62828';
      this.p.fillRR(bx, by + 6 * u, fw, bh, 6 * u, fillCol);
      this.p.fillRR(bx, by + 6 * u, fw, bh * 0.4, 6 * u, 'rgba(255, 213, 79, 0.45)');
    }
    // 残血狂暴：外框红色急促闪烁 + 左右两枚箭头，提示「马上就能打死」
    if (enraged) {      const pulse = 0.5 + 0.5 * Math.sin(d.time * 14);
      this.p.strokeRR(bx - 3 * u, by + 3 * u, bw + 6 * u, bh + 6 * u, 9 * u, '#FF1744', 2 * u, 0.4 + pulse * 0.6);
    }
    // v4.2 BOSS 阶段标签：75/50/25% 三段切换，不用读百分比也能判断现在打到哪个阶段
    {
      const phase = b.ratio > 0.75 ? '第一阶段' : b.ratio > 0.5 ? '第二阶段' : b.ratio > 0.25 ? '狂暴' : '濒死';
      const phaseCol = b.ratio > 0.5 ? '#FFCC80' : b.ratio > 0.25 ? '#FF8A65' : '#FF5252';
      this.p.text(phase, bx - 10 * u, by + 6 * u + bh / 2, {
        size: 8.5 * u, color: phaseCol, align: 'right',
        stroke: 'rgba(0,0,0,0.7)', strokeWidth: 2,
      });
    }
    // v4.1 血条分段刻度：25/50/75% 三道竖线，配合百分比一眼读出「还差几成」
    for (let i = 1; i < 4; i++) {
      const tx = bx + bw * (i / 4);
      this.p.rect(tx, by + 6 * u, 1.2 * u, bh, 'rgba(10, 6, 4, 0.55)');
    }
    // 百分比
    this.p.text(Math.round(b.ratio * 100) + '%', bx + bw + 8 * u, by + 6 * u + bh / 2, {
      size: 10 * u, color: '#FFD54F',
    });
  }

  /** 状态图标：火苗 / 雪花 / 闪电（怪物头顶） */
  private drawStatusIcons(d: HudData): void {
    const u = this.u;
    for (const s of d.statusIcons) {
      this.p.circle(s.x, s.y, 9 * u, 'rgba(0, 0, 0, 0.45)');
      if (s.kind === 'burn') {
        this.p.poly([
          [s.x, s.y - 7 * u], [s.x + 5 * u, s.y + 2 * u], [s.x + 2.5 * u, s.y + 6 * u],
          [s.x, s.y + 2.5 * u], [s.x - 2.5 * u, s.y + 6 * u], [s.x - 5 * u, s.y + 2 * u],
        ], '#FF7043');
        this.p.circle(s.x, s.y + 3 * u, 2 * u, '#FFD54F');
      } else if (s.kind === 'slow') {
        this.p.save();
        this.p.translate(s.x, s.y);
        for (let i = 0; i < 3; i++) {
          this.p.save();
          this.p.rotate(i * Math.PI / 3);
          this.p.rect(-6 * u, -1 * u, 12 * u, 2 * u, '#81D4FA');
          this.p.restore();
        }
        this.p.restore();
      } else {
        this.p.poly([
          [s.x - 3 * u, s.y - 8 * u], [s.x + 4 * u, s.y - 1 * u], [s.x + 0.5 * u, s.y - 1 * u],
          [s.x + 3 * u, s.y + 8 * u], [s.x - 4 * u, s.y + 1 * u], [s.x - 0.5 * u, s.y + 1 * u],
        ], '#FFEB3B');
      }
    }
  }

  private drawToasts(d: HudData): void {
    const u = this.u;
    // 弹窗（背包/暂停/死亡/失败等）里消息改为顶部居中：面板左边缘会切掉靠左对齐的胶囊
    const modal = d.state === 'paused' || d.state === 'dead' || d.state === 'fail'
      || d.overlay === 'character' || d.overlay === 'bag' || d.overlay === 'reward'
      || d.overlay === 'upgrade' || d.overlay === 'daily' || d.overlay === 'rank'
      || d.overlay === 'title' || d.overlay === 'wing';
    // 消息改到左侧空白列向下堆叠：原来居中压在快捷栏/选中方块名上，战斗中很挡视线
    const left = 12 * u + this.safeLeft;
    // 性能面板（左 150~208u）打开时整体让到面板下方，两条信息互不覆盖
    // 斗兽场里左上还有「召唤分身」条（70~100u），消息整体再下移一档，避免第一行压在按钮上
    const arenaSummon = !modal && d.mode === 'arena' && d.state === 'playing' && d.overlay === 'none';
    // 斗兽场开场横幅（H*0.30，约 110~130u）显示时消息再让一档，长文案不会横穿横幅
    const arenaBase = arenaSummon ? (d.bannerAlpha > 0.01 ? 138 : 110) : 96;
    let y = (modal ? 96 : d.perfOn ? 214 : arenaBase) * u + this.safeTop + 11 * u;
    // 队列上限已固定 4 条（pushToast 同步），直接画全部；4 行 26u 共 104u，不会顶到消耗品栏
    for (const t of d.toasts) {
      const fade = Math.max(0, Math.min(1, t.fade === undefined ? 1 : t.fade));
      if (t.alpha <= 0.01 || fade <= 0.01) continue;
      const a = Math.min(1, t.alpha) * fade;
      this.p.setAlpha(a);
      const msg = t.msg.length > 26 ? t.msg.slice(0, 25) + '…' : t.msg;
      const w = Math.max(96 * u, Math.min(250 * u, msg.length * 9.4 * u + 26 * u));
      // 新条从左向右滑入 8u，入场更“活”，也不容易被误认为常驻文字
      const slide = (1 - fade) * -8 * this.u;
      const bx = modal ? this.W / 2 - w / 2 : left + slide;
      this.p.fillRR(bx, y - 10.5 * u, w, 21 * u, 10.5 * u, 'rgba(8, 14, 22, 0.74)');
      // 左侧 2u 色条：类型（收益/警告/系统）不看字也能分出来
      this.p.fillRR(bx + 2 * u, y - 7 * u, 2 * u, 14 * u, 1 * u, t.color);
      this.p.text(msg, bx + 11 * u, y, { size: 9.5 * u, color: t.color, align: 'left' });
      y += 28 * u;
    }
    this.p.setAlpha(1);
  }

  // ---------------- 称号面板 ----------------
  /** v3.4 称号：当前称号 / 下一级解锁进度（击杀 + 波数）/ 阶梯 / 专属特效 */
  private drawTitle(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const p = this.p;
    const lv = Math.max(0, Math.min(TITLE_DEFS.length - 1, d.titleLevel));
    const cur = TITLE_DEFS[lv];
    const next = nextTitleDef(lv);
    const kills = Math.max(0, d.titleKills);
    const bestWave = Math.max(0, d.titleBestWave);
    const kRatio = next ? Math.min(1, kills / Math.max(1, next.kills)) : 1;
    const wRatio = next ? Math.min(1, bestWave / Math.max(1, next.wave)) : 1;

    p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.74)');
    const pw = Math.min(W * 0.9, 330 * u);
    const ph = 300 * u;
    const px = W / 2 - pw / 2;
    const py = Math.max(this.safeTop + 6 * u, (H - ph) / 2);
    this.techShell(px, py, pw, ph, cur.color, 46 * u);

    p.text('称号', W / 2, py + 24 * u, {
      size: 19 * u, color: '#FFE082', align: 'center', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 3,
    });
    if (this.iconFrames['trophy']) {
      p.iconAt('trophy', px + 26 * u, py + 24 * u, 24 * u, '#FFD54F');
    }
    p.text(`击杀与波数自动解锁 · 已解锁 ${lv + 1}/${TITLE_DEFS.length}`, W / 2, py + 40 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.45)', align: 'center',
    });

    // 关闭按钮
    this.titleCloseBtn = { x: px + pw - 40 * u, y: py + 10 * u, w: 28 * u, h: 28 * u, id: 'closeTitle' };
    {
      const cbx = this.titleCloseBtn.x + this.titleCloseBtn.w / 2;
      const cby = this.titleCloseBtn.y + this.titleCloseBtn.h / 2;
      p.circle(cbx, cby, 14 * u, 'rgba(255,255,255,0.07)');
      p.circleStroke(cbx, cby, 14 * u, 'rgba(255,213,79,0.5)', 1.2 * u);
      p.text('✕', cbx, cby, { size: 13 * u, color: 'rgba(255,255,255,0.8)', align: 'center' });
    }

    const bevel = (bx: number, by: number, bw: number, bh: number, k: number): number[][] => [
      [bx + k, by], [bx + bw - k, by], [bx + bw, by + k],
      [bx + bw, by + bh - k], [bx + bw - k, by + bh],
      [bx + k, by + bh], [bx, by + bh - k], [bx, by + k],
    ];
    const cardX = px + 14 * u;
    const cardW = pw - 28 * u;

    // ---- 当前称号 ----
    const c1Y = py + 56 * u;
    const c1H = 70 * u;
    p.glow(cardX + cardW / 2, c1Y + c1H / 2, cardW * 0.5, cur.color, 0.12);
    p.poly(bevel(cardX, c1Y, cardW, c1H, 10 * u), 'rgba(255, 213, 79, 0.07)');
    p.polyStroke(bevel(cardX, c1Y, cardW, c1H, 10 * u), cur.color, 1.4 * u, true);
    // 左侧等级徽章
    const bcx = cardX + 32 * u;
    const bcy = c1Y + c1H / 2;
    p.circle(bcx, bcy, 20 * u, 'rgba(0,0,0,0.42)');
    p.circleStroke(bcx, bcy, 20 * u, cur.color, 1.6 * u);
    p.text(`Lv.${lv}`, bcx, bcy, {
      size: 12 * u, color: cur.color, align: 'center', stroke: 'rgba(0,0,0,0.45)', strokeWidth: 2,
    });
    p.text(cur.name, cardX + 62 * u, c1Y + 22 * u, {
      size: 16 * u, color: cur.color, align: 'left', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 3,
    });
    p.text(cur.desc, cardX + 62 * u, c1Y + 41 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.45)', align: 'left', regular: true,
    });
    p.text(titleEffectText(lv), cardX + 62 * u, c1Y + 57 * u, {
      size: 9 * u, color: '#9BE7B0', align: 'left',
    });

    // ---- 下一级：解锁条件与进度 ----
    const c2Y = py + 134 * u;
    const c2H = 78 * u;
    p.poly(bevel(cardX, c2Y, cardW, c2H, 9 * u), 'rgba(255,255,255,0.04)');
    p.polyStroke(bevel(cardX, c2Y, cardW, c2H, 9 * u), 'rgba(255,255,255,0.12)', 1, true);
    const bar = (by2: number, label: string, val: string, ratio: number, color: string): void => {
      p.text(label, cardX + 13 * u, by2, {
        size: 8 * u, color: 'rgba(255,255,255,0.5)', align: 'left', regular: true,
      });
      p.text(val, cardX + cardW - 13 * u, by2, {
        size: 8.5 * u, color: ratio >= 1 ? '#9BE7B0' : color, align: 'right', regular: true,
      });
      const bx2 = cardX + 13 * u;
      const bw2 = cardW - 26 * u;
      p.fillRR(bx2, by2 + 8 * u, bw2, 4 * u, 2 * u, 'rgba(255,255,255,0.08)');
      if (ratio > 0.01) {
        p.fillRR(bx2, by2 + 8 * u, Math.max(4 * u, bw2 * ratio), 4 * u, 2 * u, ratio >= 1 ? '#7BE38A' : color);
      }
    };
    if (next) {
      p.text('下一级', cardX + 13 * u, c2Y + 15 * u, {
        size: 8 * u, color: 'rgba(255,255,255,0.42)', align: 'left', regular: true,
      });
      p.text(`Lv.${lv + 1} ${next.name}`, cardX + 46 * u, c2Y + 15 * u, {
        size: 13 * u, color: next.color, align: 'left',
      });
      bar(c2Y + 30 * u, '累计击杀', `${Math.min(kills, next.kills)}/${next.kills}`, kRatio, next.color);
      bar(c2Y + 50 * u, '历史最高波数', `${Math.min(bestWave, next.wave)}/${next.wave}`, wRatio, next.color);
      const ready = kRatio >= 1 && wRatio >= 1;
      p.text(ready ? '条件已达成 · 下次击杀自动解锁' : `专属特效：${next.fx}`, cardX + 13 * u, c2Y + 70 * u, {
        size: 8 * u, color: ready ? '#7BE38A' : 'rgba(255,255,255,0.4)', align: 'left', regular: true,
      });
    } else {
      p.text('已达最高称号', cardX + 13 * u, c2Y + 22 * u, {
        size: 11 * u, color: '#FFD54F', align: 'left',
      });
      p.text('专属特效：彩虹徽章 · 击杀金色风暴', cardX + 13 * u, c2Y + 44 * u, {
        size: 8 * u, color: 'rgba(255,255,255,0.45)', align: 'left', regular: true,
      });
      p.text('后续版本将扩展更多称号', cardX + 13 * u, c2Y + 60 * u, {
        size: 8 * u, color: 'rgba(255,255,255,0.3)', align: 'left', regular: true,
      });
    }

    // ---- 当前称号专属特效 ----
    p.poly(bevel(cardX, py + 220 * u, cardW, 34 * u, 8 * u), 'rgba(77, 208, 225, 0.05)');
    p.polyStroke(bevel(cardX, py + 220 * u, cardW, 34 * u, 8 * u), 'rgba(77,208,225,0.16)', 1, true);
    p.text('专属特效', cardX + 13 * u, py + 237 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.5)', align: 'left', regular: true,
    });
    p.text(cur.fx, cardX + cardW - 13 * u, py + 237 * u, {
      size: 9 * u, color: cur.color, align: 'right',
    });

    // ---- 阶梯进度：8 个称号节点 ----
    const dotY = py + 266 * u;
    const n = TITLE_DEFS.length;
    const step = cardW / n;
    for (let i = 0; i < n; i++) {
      const dcx = cardX + step * (i + 0.5);
      const unlocked = i <= lv;
      const col = unlocked ? TITLE_DEFS[i].color : 'rgba(255,255,255,0.14)';
      if (i > 0) {
        const prevX = cardX + step * (i - 0.5);
        p.rect(prevX, dotY - 0.7 * u, dcx - prevX, 1.4 * u,
          i <= lv ? 'rgba(255,213,79,0.55)' : 'rgba(255,255,255,0.10)');
      }
      if (i === lv) p.glow(dcx, dotY, 12 * u, col, 0.32);
      p.circle(dcx, dotY, i === lv ? 5.4 * u : 4 * u, unlocked ? col : 'rgba(255,255,255,0.16)');
      if (i === lv) p.circleStroke(dcx, dotY, 7.4 * u, '#FFFFFF', 1.2 * u);
    }

    p.text('达成条件的瞬间自动解锁 · 称号特效随等级强化', W / 2, py + ph - 14 * u, {
      size: 8 * u, color: 'rgba(255,255,255,0.35)', align: 'center',
    });
  }

  // ---------------- 暂停页 ----------------
  private drawPause(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    this.p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.58)');
    const pw = 244 * u;
    // 面板加高 72u：底部插入本局统计卡 + v4.2 操作说明两行
    const ph = 384 * u;
    const px = W / 2 - pw / 2;
    const py = (H - ph) / 2;

    this.techShell(px, py, pw, ph, PINK, 64 * u);

    this.p.text('已暂停', W / 2, py + 32 * u, { size: 22 * u, color: WHITE, align: 'center' });
    if (this.iconFrames['pause']) {
      this.p.iconAt('pause', px + 24 * u, py + 32 * u, 28 * u, WHITE);
    }
    this.p.text(d.wave > 0 ? `第 ${d.wave} 波 · 击杀 ${d.kills}` : `准备中 · 击杀 ${d.kills}`, W / 2, py + 54 * u, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.55)', align: 'center',
    });

    const rw = pw - 44 * u;
    const rh = 42 * u;
    const rx = W / 2 - rw / 2;
    const ry = py + 78 * u;
    this.resumeBtn = { x: rx, y: ry, w: rw, h: rh, id: 'resume' };
    this.panelButton(this.resumeBtn, '继续游戏', GREEN);

    const hy = ry + rh + 12 * u;
    this.homeBtn = { x: rx, y: hy, w: rw, h: 36 * u, id: 'home' };
    this.p.fillRR(rx, hy, rw, 36 * u, 10 * u, 'rgba(255, 255, 255, 0.10)');
    this.p.strokeRR(rx, hy, rw, 36 * u, 10 * u, 'rgba(255, 255, 255, 0.18)', 1);
    this.p.text('返回主界面', W / 2, hy + 18 * u, { size: 13 * u, color: 'rgba(255,255,255,0.88)', align: 'center' });

    // === 音乐行：开关按钮 + 音效开关（分轨）+ 音量滑条 ===
    const my = hy + 36 * u + 14 * u;
    const mh = 30 * u;
    const on = this.musicOn;
    const sw = rw * 0.255;
    const gapM = rw * 0.02;
    this.musTBtn = { x: rx, y: my, w: sw, h: mh, id: 'musT' };
    this.p.fillRR(rx, my, sw, mh, 10 * u, on ? 'rgba(76, 175, 80, 0.30)' : 'rgba(255, 255, 255, 0.10)');
    this.p.strokeRR(rx, my, sw, mh, 10 * u, on ? GREEN : 'rgba(255, 255, 255, 0.18)', 1);
    this.p.text(on ? '音乐开' : '音乐关', rx + sw / 2, my + mh / 2, {
      size: 10 * u, color: on ? '#A5E8A0' : 'rgba(255,255,255,0.6)', align: 'center',
    });

    // v4.0 音效开关：与音乐分轨，想留 BGM 但嫌打击音吵时只关这一项
    const sfxOn = d.sfxOn !== false;
    const sfxX = rx + sw + gapM;
    this.sfxTBtn = { x: sfxX, y: my, w: sw, h: mh, id: 'sfxT' };
    this.p.fillRR(sfxX, my, sw, mh, 10 * u, sfxOn ? 'rgba(77, 208, 225, 0.22)' : 'rgba(255, 255, 255, 0.10)');
    this.p.strokeRR(sfxX, my, sw, mh, 10 * u, sfxOn ? '#4DD0E1' : 'rgba(255, 255, 255, 0.18)', 1);
    this.p.text(sfxOn ? '音效开' : '音效关', sfxX + sw / 2, my + mh / 2, {
      size: 10 * u, color: sfxOn ? '#B2EBF2' : 'rgba(255,255,255,0.6)', align: 'center',
    });

    const vx = sfxX + sw + gapM;
    const vw = rw - (vx - rx);
    this.volBar = { x: vx, y: my, w: vw, h: mh };
    this.p.text('音量', vx + 1 * u, my + 3 * u, { size: 9 * u, color: 'rgba(255,255,255,0.5)' });
    this.p.text(Math.round(this.musicVol * 100) + '%', vx + vw - 1 * u, my + 3 * u, { size: 9 * u, color: '#A5E8A0', align: 'right' });
    const ty = my + mh * 0.7;
    this.p.fillRR(vx, ty - 2 * u, vw, 4 * u, 2 * u, 'rgba(255,255,255,0.12)');
    // v4.1 音量刻度：0 / 50 / 100 三个小刻度，拖动时更容易停在常用档位
    for (let i = 0; i < 3; i++) {
      const tx = vx + vw * (i / 2);
      this.p.rect(tx - 0.5 * u, ty + 4 * u, 1 * u, 3 * u, 'rgba(255,255,255,0.28)');
    }
    const fw = vw * this.musicVol;
    if (fw > 0.5) this.p.fillRR(vx, ty - 2 * u, fw, 4 * u, 2 * u, GREEN);
    this.p.circle(vx + fw, ty, 6 * u, WHITE);
    this.p.circleStroke(vx + fw, ty, 6 * u, GREEN, 1.5 * u);

    // === 性能监控开关（真机调优化用） ===
    const pfY = my + mh + 10 * u;
    this.perfBtn = { x: rx, y: pfY, w: rw, h: 26 * u, id: 'perfToggle' };
    this.p.fillRR(rx, pfY, rw, 26 * u, 9 * u, 'rgba(255,255,255,0.06)');
    this.p.strokeRR(rx, pfY, rw, 26 * u, 9 * u,
      d.perfOn ? 'rgba(77,208,225,0.55)' : 'rgba(255,255,255,0.14)', 1);
    this.p.text('性能监控', rx + 12 * u, pfY + 13 * u, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.6)', align: 'left', regular: true,
    });
    this.p.text(d.perfOn ? '开' : '关', rx + rw - 12 * u, pfY + 13 * u, {
      size: 10 * u, color: d.perfOn ? '#4DD0E1' : 'rgba(255,255,255,0.35)', align: 'right',
    });

    // === v3.4 称号入口：显示当前称号，点开可花金币升级 ===
    const tdef = TITLE_DEFS[Math.max(0, Math.min(TITLE_DEFS.length - 1, d.titleLevel))];
    const ttY = pfY + 26 * u + 8 * u;
    this.titleEntryBtn = { x: rx, y: ttY, w: rw, h: 28 * u, id: 'openTitle' };
    this.p.fillRR(rx, ttY, rw, 28 * u, 9 * u, 'rgba(255, 213, 79, 0.08)');
    this.p.strokeRR(rx, ttY, rw, 28 * u, 9 * u, 'rgba(255, 213, 79, 0.32)', 1);
    this.p.text('称号', rx + 12 * u, ttY + 14 * u, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.6)', align: 'left', regular: true,
    });
    this.p.text(`Lv.${d.titleLevel} ${tdef.name}`, rx + rw - 12 * u, ttY + 14 * u, {
      size: 10 * u, color: tdef.color, align: 'right',
    });

    // === 本局统计卡：暂停时快速回看这一局打得怎么样（不用等到结算页） ===
    {
      const csY = ttY + 28 * u + 8 * u;
      const csH = 56 * u;
      const rs = d.runStats;
      const k = rs ? rs.kills : d.kills;
      const wv = rs ? rs.wave : d.wave;
      const cb = rs ? rs.comboBest : 0;
      const tm = rs ? rs.time : d.runT;
      const mm = Math.floor(tm / 60);
      const ss = ('0' + Math.floor(tm % 60)).slice(-2);
      this.p.fillRR(rx, csY, rw, csH, 9 * u, 'rgba(255, 255, 255, 0.05)');
      this.p.strokeRR(rx, csY, rw, csH, 9 * u, 'rgba(255, 255, 255, 0.12)', 1);
      const cw = rw / 2;
      const row = (cx2: number, cy2: number, label: string, val: string, col: string): void => {
        this.p.text(label, cx2, cy2, {
          size: 8 * u, color: 'rgba(255,255,255,0.45)', align: 'left', regular: true,
        });
        this.p.text(val, cx2 + cw - 22 * u, cy2, {
          size: 10.5 * u, color: col, align: 'right',
        });
      };
      row(rx + 12 * u, csY + 13 * u, '击杀', `${k}`, '#FFD54F');
      row(rx + cw + 4 * u, csY + 13 * u, '波次进度', `第 ${wv} 波`, 'rgba(255,255,255,0.88)');
      row(rx + 12 * u, csY + 29 * u, '最高连杀', `${cb}`, cb >= 10 ? '#FFB74D' : 'rgba(255,255,255,0.8)');
      row(rx + cw + 4 * u, csY + 29 * u, '时长', `${mm}:${ss}`, 'rgba(255,255,255,0.8)');
      // 第三行：金币 + 历史最高连杀，暂停时顺便看到「这一局攒了多少」
      row(rx + 12 * u, csY + 45 * u, '金币', `${Math.floor(d.coins)}`, '#FFD54F');
      row(rx + cw + 4 * u, csY + 45 * u, '历史最高连杀', `${Math.max(d.runStats ? d.runStats.comboEver : 0, cb)}`,
        'rgba(255,255,255,0.8)');
    }

    // v4.2 操作说明：暂停页底部列两行主要按键，不用退出游戏去回忆操作
    // 与统计卡之间加一条淡分隔线，并把两行文字整体上移，末行不再贴着面板底边
    this.p.rect(rx, py + ph - 34 * u, rw, 1 * u, 'rgba(255,255,255,0.10)');
    this.p.text('摇杆移动 · 攻 连击 · 跳 跳跃 · 放置 长按连放', W / 2, py + ph - 24 * u, {
      size: 7 * u, color: 'rgba(255,255,255,0.42)', align: 'center',
    });
    this.p.text('拆 破坏 · Q/T/Z/X 药水 · Esc 继续', W / 2, py + ph - 13 * u, {
      size: 7 * u, color: 'rgba(255,255,255,0.34)', align: 'center',
    });
  }

  // ---------------- 死亡页 ----------------
  private drawDead(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    this.p.rect(0, 0, W, H, 'rgba(40, 4, 8, 0.62)');
    const pw = 258 * u;
    const ph = 298 * u;
    const px = W / 2 - pw / 2;
    const py = (H - ph) / 2;

    this.p.fillRR(px, py, pw, ph, 18 * u, 'rgba(16, 10, 14, 0.92)');
    this.p.strokeRR(px, py, pw, ph, 18 * u, 'rgba(255, 120, 120, 0.25)', 1);
    this.p.glow(W / 2, py + 30 * u, 60 * u, RED, 0.22);

    this.p.text('你倒下了', W / 2, py + 36 * u, { size: 24 * u, color: RED, align: 'center' });
    this.p.text(`坚持到第 ${d.wave} 波 · 击杀 ${d.kills} 只怪物 · 最佳第 ${d.rank.bestWave} 波`, W / 2, py + 60 * u, {
      size: 10.5 * u, color: 'rgba(255,255,255,0.6)', align: 'center',
    });
    if (d.lastHurtBy) {
      this.p.text(`最后一击来自 ${d.lastHurtBy}`, W / 2, py + 73 * u, {
        size: 9 * u, color: 'rgba(255, 138, 128, 0.85)', align: 'center',
      });
    }

    const rw = pw - 44 * u;
    const rx = W / 2 - rw / 2;
    const ry = py + 84 * u;
    // 左：看广告复活；右：复活币复活
    const tokenW = 92 * u;
    const adW = rw - tokenW - 8 * u;
    this.deadReviveBtn = { x: rx, y: ry, w: adW, h: 46 * u, id: 'adRevive' };
    this.panelButton(this.deadReviveBtn, '看广告 · 复活', PINK, 14);

    this.deadTokenBtn = { x: rx + adW + 8 * u, y: ry, w: tokenW, h: 46 * u, id: 'tokenRevive' };
    const haveToken = d.reviveCoins > 0;
    this.p.fillRR(this.deadTokenBtn.x, ry, tokenW, 46 * u, 10 * u,
      haveToken ? 'rgba(255, 193, 7, 0.20)' : 'rgba(255,255,255,0.07)');
    this.p.strokeRR(this.deadTokenBtn.x, ry, tokenW, 46 * u, 10 * u,
      haveToken ? 'rgba(255, 213, 79, 0.75)' : 'rgba(255,255,255,0.15)', 1.2 * u);
    if (this.iconFrames['gift']) {
      this.p.iconAt('gift', this.deadTokenBtn.x + 16 * u, ry + 23 * u, 22 * u, haveToken ? '#FFD54F' : 'rgba(255,255,255,0.35)');
    }
    this.p.text(haveToken ? `复活币 ×${d.reviveCoins}` : '无复活币', this.deadTokenBtn.x + tokenW / 2, ry + 17 * u, {
      size: 11 * u, color: haveToken ? '#FFD54F' : 'rgba(255,255,255,0.45)', align: 'center',
    });
    this.p.text(haveToken ? '原地复活' : '分享获取', this.deadTokenBtn.x + tokenW / 2, ry + 32 * u, {
      size: 7.5 * u, color: haveToken ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.35)', align: 'center',
    });

    const hy = ry + 58 * u;
    this.deadRestartBtn = { x: rx, y: hy, w: rw, h: 38 * u, id: 'restart' };
    this.p.fillRR(rx, hy, rw, 38 * u, 10 * u, 'rgba(255, 255, 255, 0.10)');
    this.p.strokeRR(rx, hy, rw, 38 * u, 10 * u, 'rgba(255, 255, 255, 0.18)', 1);
    this.p.text('重新挑战 · 第 1 波', W / 2, hy + 19 * u, {
      size: 13 * u, color: 'rgba(255,255,255,0.88)', align: 'center',
    });

    // v3.0 金币成长 / v3.2 战绩榜：并排两个入口
    const gy = hy + 48 * u;
    const halfW = (rw - 8 * u) / 2;
    this.deadUpgradeBtn = { x: rx, y: gy, w: halfW, h: 34 * u, id: 'openUpgrade' };
    this.p.fillRR(rx, gy, halfW, 34 * u, 10 * u, 'rgba(255, 193, 7, 0.16)');
    this.p.strokeRR(rx, gy, halfW, 34 * u, 10 * u, 'rgba(255, 213, 79, 0.55)', 1);
    this.p.text('金币成长', rx + halfW / 2, gy + 17 * u, {
      size: 11.5 * u, color: '#FFD54F', align: 'center',
    });

    const rkx = rx + halfW + 8 * u;
    this.deadRankBtn = { x: rkx, y: gy, w: halfW, h: 34 * u, id: 'openRank' };
    this.p.fillRR(rkx, gy, halfW, 34 * u, 10 * u, 'rgba(77, 208, 225, 0.14)');
    this.p.strokeRR(rkx, gy, halfW, 34 * u, 10 * u, 'rgba(77, 208, 225, 0.55)', 1);
    this.p.text('战绩榜', rkx + halfW / 2, gy + 17 * u, {
      size: 11.5 * u, color: '#80DEEA', align: 'center',
    });

    this.p.text(`历史最佳 第 ${d.rank.bestWave} 波 / ${d.rank.bestKills} 杀 · 复活保留装备`, W / 2, py + ph - 16 * u, {
      size: 8.5 * u, color: 'rgba(255,255,255,0.42)', align: 'center',
    });
  }

  // ---------------- 超时失败页 ----------------
  private drawFail(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    this.p.rect(0, 0, W, H, 'rgba(30, 18, 4, 0.62)');
    const pw = 258 * u;
    // 面板加高 14u：三行统计放大字号后需要更多呼吸空间，底部提示也不再贴边
    const ph = 288 * u;
    const px = W / 2 - pw / 2;
    const py = (H - ph) / 2;

    this.p.fillRR(px, py, pw, ph, 18 * u, 'rgba(18, 14, 10, 0.92)');
    this.p.strokeRR(px, py, pw, ph, 18 * u, 'rgba(255, 200, 100, 0.25)', 1);
    this.p.glow(W / 2, py + 30 * u, 60 * u, ORANGE, 0.2);

    this.p.text(d.failByDeath ? '挑战失败！' : '时间到！', W / 2, py + 36 * u, {
      size: 24 * u, color: d.failByDeath ? '#FF5252' : ORANGE, align: 'center',
    });
    // 还没走到第 1 波就失败时，不显示「第 0 波」这种空数据
    const waveTxt = d.wave > 0 ? `第 ${d.wave} 波` : '尚未进入波次';
    this.p.text(d.failByDeath
      ? `${waveTxt} · 主人物阵亡${d.lastHurtBy ? ` · 败于 ${d.lastHurtBy}` : ''}`
      : `${waveTxt} · 还剩 ${d.mobsLeft} 只怪物`, W / 2, py + 60 * u, {
      size: 10.5 * u, color: 'rgba(255,255,255,0.6)', align: 'center',
    });

    // 本局统计：击杀 / 存活时长 / 到达波次 + 连杀对比，失败也知道差在哪
    const rs = d.runStats;
    if (rs) {
      this.p.text(`击杀 ${rs.kills} · 存活 ${Math.round(rs.time)}s · 到达第 ${rs.wave} 波`, W / 2, py + 78 * u, {
        size: 10.5 * u, color: 'rgba(255,255,255,0.9)', align: 'center',
      });
      this.p.text(`本局最高连杀 ${rs.comboBest} · 历史最高 ${Math.max(rs.comboEver, rs.comboBest)}`, W / 2, py + 94 * u, {
        size: 10 * u, color: rs.comboBest >= 10 ? '#FFB74D' : 'rgba(255,255,255,0.62)', align: 'center',
      });
      // 本局收益：金币直接关系到下一局能不能换武器 / 翅膀，失败页也顺手给出
      const perWave = rs.wave > 0 ? `${(rs.kills / rs.wave).toFixed(1)} 只` : '—';
      this.p.text(`本局金币 +${Math.floor(d.coins)} · 每波击杀 ${perWave}`,
        W / 2, py + 110 * u, {
          size: 9.5 * u, color: 'rgba(255, 214, 120, 0.8)', align: 'center',
        });
    }

    const rw = pw - 44 * u;
    const rx = W / 2 - rw / 2;
    const ry = py + (rs ? 126 : 84) * u;
    this.failRetryBtn = { x: rx, y: ry, w: rw, h: 44 * u, id: 'retryWave' };
    this.panelButton(this.failRetryBtn, '重新挑战 · 第 1 波', GREEN);

    const hy = ry + 56 * u;
    this.failHomeBtn = { x: rx, y: hy, w: rw, h: 36 * u, id: 'failHome' };
    this.p.fillRR(rx, hy, rw, 36 * u, 10 * u, 'rgba(255, 255, 255, 0.10)');
    this.p.strokeRR(rx, hy, rw, 36 * u, 10 * u, 'rgba(255, 255, 255, 0.18)', 1);
    this.p.text('回主界面', W / 2, hy + 18 * u, { size: 13 * u, color: 'rgba(255,255,255,0.88)', align: 'center' });

    const ky = hy + 44 * u;
    // v4.2 分享战绩：战绩榜左侧留出「分享战绩」入口，失败页也能一键生成海报
    const shareW = 92 * u;
    const rankW = rw - shareW - 8 * u;
    this.failRankBtn = { x: rx, y: ky, w: rankW, h: 34 * u, id: 'openRank' };
    this.p.fillRR(rx, ky, rankW, 34 * u, 10 * u, 'rgba(77, 208, 225, 0.14)');
    this.p.strokeRR(rx, ky, rankW, 34 * u, 10 * u, 'rgba(77, 208, 225, 0.55)', 1);
    this.p.text('查看战绩榜', rx + rankW / 2, ky + 17 * u, { size: 12 * u, color: '#80DEEA', align: 'center' });
    this.failShareBtn = { x: rx + rankW + 8 * u, y: ky, w: shareW, h: 34 * u, id: 'failShare' };
    this.p.fillRR(this.failShareBtn.x, ky, shareW, 34 * u, 10 * u, 'rgba(255, 213, 79, 0.14)');
    this.p.strokeRR(this.failShareBtn.x, ky, shareW, 34 * u, 10 * u, 'rgba(255, 213, 79, 0.55)', 1);
    this.p.text('分享战绩', this.failShareBtn.x + shareW / 2, ky + 17 * u, {
      size: 12 * u, color: '#FFD54F', align: 'center',
    });

    // v4.0 长按快捷重开：默认给提示，按住后变成进度，0.8s 自动重开
    const fh = Math.max(0, Math.min(1, d.failHold || 0));
    this.p.text(fh > 0 ? `长按重开 ${Math.round(fh * 100)}%` : '长按屏幕 0.8s 快捷重开', W / 2, py + ph - 12 * u, {
      size: 9 * u, color: fh > 0 ? '#FFD54F' : 'rgba(255,255,255,0.38)', align: 'center',
    });
    if (fh > 0) {
      const bw2 = 132 * u;
      const bx2 = W / 2 - bw2 / 2;
      this.p.fillRR(bx2, py + ph - 6 * u, bw2, 2.6 * u, 1.3 * u, 'rgba(255,255,255,0.14)');
      this.p.fillRR(bx2, py + ph - 6 * u, Math.max(2 * u, bw2 * fh), 2.6 * u, 1.3 * u, '#FFD54F');
    }
  }

  // ---------------- 人物栏（传奇式：人物居中，装备槽绕四周） ----------------
  private drawChar(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const c = d.char;
    if (!c) return;
    // 人物面板不绘制武器格：清空上一次背包面板留下的命中区域，避免点空白处误触
    this.weaponCells = [];
    const sk = SKIN_PRESETS[Math.min(c.skinIndex, SKIN_PRESETS.length - 1)];

    this.p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.66)');

    const pw = W * 0.88;
    const ph = H * 0.84;
    const px = W / 2 - pw / 2;
    const py = (H - ph) / 2;

    // ---- 机甲同款斜切舱体外壳 ----
    const cut = 18 * u;
    const shell: number[][] = [
      [px + cut, py], [px + pw - cut, py], [px + pw, py + cut],
      [px + pw, py + ph - cut], [px + pw - cut, py + ph],
      [px + cut, py + ph], [px, py + ph - cut], [px, py + cut],
    ];
    this.p.glow(W / 2, H / 2, pw * 0.56, '#4DD0E1', 0.1);
    this.p.poly(shell, 'rgba(7, 14, 23, 0.96)');
    const inset: number[][] = shell.map(([sx2, sy2]) => [
      W / 2 + (sx2 - W / 2) * 0.976, H / 2 + (sy2 - H / 2) * 0.962,
    ]);
    this.p.polyStroke(inset, 'rgba(255,255,255,0.06)', 2 * u, true);
    this.p.polyStroke(shell, 'rgba(77,208,225,0.8)', 1.4 * u, true);
    // 四角 L 形角标（舱体外侧）
    const kc = 'rgba(77,208,225,0.55)';
    const bracket = (bx: number, by: number, dx2: number, dy2: number): void => {
      const len = 13 * u;
      this.p.rect(dx2 > 0 ? bx : bx - len, by, len, 1.6 * u, kc);
      this.p.rect(bx, dy2 > 0 ? by : by - len, 1.6 * u, len, kc);
    };
    bracket(px - 5 * u, py - 5 * u, 1, 1);
    bracket(px + pw + 5 * u, py - 5 * u, -1, 1);
    bracket(px - 5 * u, py + ph + 5 * u, 1, -1);
    bracket(px + pw + 5 * u, py + ph + 5 * u, -1, -1);
    // 顶部内层微光
    this.p.rect(px + cut + 6 * u, py + 1 * u, pw - 2 * cut - 12 * u, 2 * u, 'rgba(77,208,225,0.16)');

    // 顶部标题栏：舱体顶部的分隔线与扫描光
    this.p.rect(px + cut + 8 * u, py + 46 * u, pw - 2 * cut - 16 * u, 1 * u, 'rgba(77,208,225,0.35)');
    this.p.rect(px + cut + 8 * u, py + 47.6 * u, pw - 2 * cut - 16 * u, 0.6 * u, 'rgba(77,208,225,0.12)');
    this.p.text('人物', W / 2, py + 20 * u, {
      size: 17 * u, color: WHITE, align: 'center', stroke: 'rgba(0,0,0,0.35)', strokeWidth: 3,
    });
    if (this.iconFrames['armor']) {
      this.p.iconAt('armor', px + 26 * u, py + 22 * u, 24 * u, '#FFFFFF');
    }
    const tLv = Math.max(0, Math.min(TITLE_DEFS.length - 1, c.titleLevel || 0));
    this.p.text(`称号「${TITLE_DEFS[tLv].name}」· 皮肤「${sk.name}」`, W / 2, py + 38 * u, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.5)', align: 'center',
    });

    // 关闭按钮：圆形，和舱体的青色描边呼应
    this.charCloseBtn = { x: px + pw - 40 * u, y: py + 12 * u, w: 28 * u, h: 28 * u, id: 'closeChar' };
    {
      const cbx = this.charCloseBtn.x + this.charCloseBtn.w / 2;
      const cby = this.charCloseBtn.y + this.charCloseBtn.h / 2;
      this.p.circle(cbx, cby, 14 * u, 'rgba(255,255,255,0.07)');
      this.p.circleStroke(cbx, cby, 14 * u, 'rgba(77,208,225,0.55)', 1.2 * u);
      this.p.text('✕', cbx, cby, {
        size: 14 * u, color: 'rgba(255,255,255,0.85)', align: 'center',
      });
    }

    // ---- 左侧：人物居中 + 上下左右装备槽 ----
    const regionX = px + 16 * u;
    const regionW = pw * 0.58;
    const regionY = py + 52 * u;
    const regionH = ph - 68 * u;
    const ecx = regionX + regionW / 2;
    const ecy = regionY + regionH / 2;

    // ---- 左侧展示舱：斜切舱 + 地面网格 + 上下扫描线 ----
    const rcut = 12 * u;
    const regShell: number[][] = [
      [regionX + rcut, regionY], [regionX + regionW - rcut, regionY],
      [regionX + regionW, regionY + rcut], [regionX + regionW, regionY + regionH - rcut],
      [regionX + regionW - rcut, regionY + regionH], [regionX + rcut, regionY + regionH],
      [regionX, regionY + regionH - rcut], [regionX, regionY + rcut],
    ];
    this.p.poly(regShell, 'rgba(77,208,225,0.04)');
    this.p.polyStroke(regShell, 'rgba(77,208,225,0.22)', 1 * u, true);
    this.p.glow(ecx, ecy, 84 * u, sk.accent, 0.26);
    // 舱底横向网格（越靠下越稀，做出景深）
    for (let gi = 0; gi < 4; gi++) {
      const gy2 = regionY + regionH - (12 + gi * 13) * u;
      this.p.rect(regionX + 16 * u, gy2, regionW - 32 * u, 0.8 * u, 'rgba(77,208,225,0.10)');
    }
    // 循环扫描线
    const scanY = regionY + 14 * u + ((d.time * 0.35) % 1) * (regionH - 28 * u);
    this.p.rect(regionX + 6 * u, scanY, regionW - 12 * u, 1 * u, 'rgba(77,208,225,0.15)');

    // 体素人物：投影 + 头 / 身体 / 双臂 / 双腿 / 鞋（补充手部、腰带与阴影层次）
    const head = 36 * u;
    const headY = ecy - 72 * u;
    const bW = 44 * u;
    const bH = 50 * u;
    const bodyY = headY + head + 6 * u;
    const legY = bodyY + bH + 4 * u;
    // 地面投影：让人物"站"在区域里，不再悬空
    this.p.fillRR(ecx - 34 * u, legY + 40 * u, 68 * u, 10 * u, 5 * u, 'rgba(0,0,0,0.30)');
    // 双腿 + 鞋
    this.p.fillRR(ecx - bW / 2 + 2 * u, legY, 19 * u, 34 * u, 3 * u, sk.pants);
    this.p.fillRR(ecx + bW / 2 - 21 * u, legY, 19 * u, 34 * u, 3 * u, sk.pants);
    this.p.fillRR(ecx - bW / 2 + 1 * u, legY + 34 * u, 21 * u, 8 * u, 2 * u, sk.shoes);
    this.p.fillRR(ecx + bW / 2 - 22 * u, legY + 34 * u, 21 * u, 8 * u, 2 * u, sk.shoes);
    // 双臂 + 手掌
    this.p.fillRR(ecx - bW / 2 - 11 * u, bodyY + 3 * u, 11 * u, 42 * u, 3 * u, sk.shirt);
    this.p.fillRR(ecx + bW / 2, bodyY + 3 * u, 11 * u, 42 * u, 3 * u, sk.shirt);
    this.p.fillRR(ecx - bW / 2 - 10 * u, bodyY + 42 * u, 9 * u, 8 * u, 2 * u, sk.skin);
    this.p.fillRR(ecx + bW / 2 + 1 * u, bodyY + 42 * u, 9 * u, 8 * u, 2 * u, sk.skin);
    // 身体 + 右侧阴影 + 腰带
    this.p.fillRR(ecx - bW / 2, bodyY, bW, bH, 4 * u, sk.shirt);
    this.p.fillRR(ecx + bW / 2 - 8 * u, bodyY + 4 * u, 6 * u, bH - 8 * u, 3 * u, 'rgba(0,0,0,0.16)');
    this.p.rect(ecx - bW / 2, bodyY + bH - 12 * u, bW, 5 * u, 'rgba(0,0,0,0.26)');
    // 脖子 + 头 + 发顶高光 + 眼睛
    this.p.fillRR(ecx - 6 * u, bodyY - 5 * u, 12 * u, 7 * u, 2 * u, sk.skin);
    this.p.fillRR(ecx - head / 2, headY, head, head, 4 * u, sk.skin);
    this.p.fillRR(ecx - head / 2 + 3 * u, headY + 3 * u, head - 6 * u, 7 * u, 3 * u, 'rgba(0,0,0,0.14)');
    this.p.fillRR(ecx - 10 * u, headY + 14 * u, 6 * u, 6 * u, 1 * u, '#2B1B12');
    this.p.fillRR(ecx + 4 * u, headY + 14 * u, 6 * u, 6 * u, 1 * u, '#2B1B12');
    // 皮肤主色淡光，避免深色皮肤和背景糊在一起
    this.p.glow(ecx, ecy - 16 * u, 66 * u, sk.accent, 0.1);

    // 装备槽（上：头盔 / 下：铠甲 / 左：武器 / 右：戒指 / 右上：工具）
    const S = 54 * u;
    const hlY = ecy - 132 * u;
    const arY = ecy + 84 * u;
    const sideY = ecy - S / 2;
    this.drawEquipSlot(ecx - S / 2, hlY, S, 'helmet', c.equip.helmet);
    this.drawEquipSlot(ecx - S / 2, arY, S, 'armor', c.equip.armor);
    this.drawEquipSlot(ecx - 138 * u, sideY, S, 'weapon', c.equip.weapon);
    this.drawEquipSlot(ecx + 84 * u, sideY, S, 'ring', c.equip.ring);
    this.drawEquipSlot(ecx + 84 * u, hlY, S, 'tool', c.equip.tool);

    // ---- 右列：皮肤卡片（广告解锁 · 状态条） ----
    const gridX = regionX + regionW + 16 * u;
    const gridW = px + pw - 16 * u - gridX;
    const unlockedNum = SKIN_PRESETS.reduce((n, _, i) => n + ((c.skinUnlocked ? c.skinUnlocked[i] !== false : i < 2) ? 1 : 0), 0);
    this.p.text('皮肤 · 看广告解锁', gridX + 2 * u, py + 58 * u, {
      size: 11 * u, color: '#FFD54F', align: 'left',
    });
    this.p.text(`${unlockedNum}/${SKIN_PRESETS.length}`, gridX + gridW - 2 * u, py + 58 * u, {
      size: 7.5 * u, color: 'rgba(255,255,255,0.35)', align: 'right', regular: true,
    });
    const cols = 3;
    const gap = 8 * u;
    const cw = (gridW - (cols - 1) * gap) / cols;
    const ch = 72 * u;
    const gridY = py + 70 * u;
    // 斜切角卡片轮廓（机甲面板同款）
    const bevel = (bx: number, by: number, bw: number, bh: number, k: number): number[][] => [
      [bx + k, by], [bx + bw - k, by], [bx + bw, by + k],
      [bx + bw, by + bh - k], [bx + bw - k, by + bh],
      [bx + k, by + bh], [bx, by + bh - k], [bx, by + k],
    ];
    this.skinCells = [];
    for (let i = 0; i < SKIN_PRESETS.length; i++) {
      const s = SKIN_PRESETS[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = gridX + col * (cw + gap);
      const cy = gridY + row * (ch + gap);
      const mx = cx + cw / 2;
      const using = i === c.skinIndex;
      const unlocked = c.skinUnlocked ? c.skinUnlocked[i] !== false : i < 2;
      this.skinCells.push({ x: cx, y: cy, w: cw, h: ch, id: `skin${i}` });

      // 卡片底 + 描边：使用中金色发光，未解锁降饱和
      this.p.poly(bevel(cx, cy, cw, ch, 8 * u),
        using ? 'rgba(255, 213, 79, 0.16)' : unlocked ? 'rgba(255,255,255,0.055)' : 'rgba(255,255,255,0.03)');
      this.p.polyStroke(bevel(cx, cy, cw, ch, 8 * u),
        using ? '#FFD54F' : unlocked ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.07)', using ? 2 : 1, true);
      if (using) this.p.glow(mx, cy + ch * 0.45, cw * 0.6, '#FFD54F', 0.22);
      // 顶部强调条（皮肤主色）
      this.p.fillRR(cx + 6 * u, cy + 5 * u, cw - 12 * u, 3 * u, 1.5 * u, s.accent, unlocked ? 0.9 : 0.4);

      // 皮肤预览：头 / 身 / 双腿（紧凑排布，给名称和状态条留出空间）
      const dim = unlocked ? 1 : 0.5;
      const pv = cy + 8 * u;
      this.p.fillRR(mx - 6 * u, pv, 12 * u, 12 * u, 2.5 * u, s.skin, dim);
      this.p.fillRR(mx - 8 * u, pv + 14 * u, 16 * u, 13 * u, 3 * u, s.shirt, dim);
      this.p.fillRR(mx - 7 * u, pv + 28 * u, 6 * u, 6 * u, 1.5 * u, s.pants, dim);
      this.p.fillRR(mx + 1 * u, pv + 28 * u, 6 * u, 6 * u, 1.5 * u, s.pants, dim);
      this.p.fillRR(mx - 7 * u, pv + 34 * u, 6 * u, 2.5 * u, 1 * u, s.shoes, dim);
      this.p.fillRR(mx + 1 * u, pv + 34 * u, 6 * u, 2.5 * u, 1 * u, s.shoes, dim);

      // 名称
      this.p.text(s.name, mx, cy + 49 * u, {
        size: 8.5 * u, color: using ? '#FFD54F' : unlocked ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.4)',
        align: 'center',
      });

      // 状态条
      const sy = cy + 60 * u;
      if (using) {
        this.p.fillRR(mx - 26 * u, sy - 7 * u, 52 * u, 14 * u, 7 * u, 'rgba(255,213,79,0.18)');
        this.p.strokeRR(mx - 26 * u, sy - 7 * u, 52 * u, 14 * u, 7 * u, 'rgba(255,213,79,0.45)', 1);
        this.p.text('使用中', mx, sy, {
          size: 6.8 * u, color: '#FFD54F', align: 'center', regular: true,
        });
      } else if (unlocked) {
        this.p.text('点击使用', mx, sy, {
          size: 6.8 * u, color: 'rgba(255,255,255,0.6)', align: 'center', regular: true,
        });
      } else {
        this.p.fillRR(mx - 31 * u, sy - 7 * u, 62 * u, 14 * u, 7 * u, 'rgba(244,107,149,0.16)');
        this.p.strokeRR(mx - 31 * u, sy - 7 * u, 62 * u, 14 * u, 7 * u, 'rgba(244,107,149,0.45)', 1);
        // 锁：锁体 + 半圆锁扣（用 Graphics 绘制，不依赖 emoji 字体）
        const lx = mx - 23 * u;
        this.p.fillRR(lx - 3 * u, sy - 2 * u, 6 * u, 5 * u, 1.2 * u, '#F46B95', 0.9);
        this.p.ellStroke(lx, sy - 2 * u, 2.4 * u, 2.8 * u, 0, '#F46B95', 1.1 * u, 0.9, Math.PI, Math.PI * 2);
        this.p.text('看广告解锁', mx + 4 * u, sy, {
          size: 6.4 * u, color: '#F46B95', align: 'center', regular: true,
        });
      }
    }

    // 看广告领装备：皮肤区下方
    const adY = gridY + 2 * (ch + gap) + 12 * u;
    this.adEquipBtn = { x: gridX, y: adY, w: gridW, h: 36 * u, id: 'adEquip' };
    this.panelButton(this.adEquipBtn, '看广告 · 免费领装备', GREEN);

    // 属性卡：2×2 数据卡（矮屏空间不足时退回一行摘要）
    const statTop = adY + 36 * u + 10 * u;
    const statBottom = py + ph - 14 * u;
    const cardH = 44 * u;
    const cardW = (gridW - gap) / 2;
    const stats = [
      { label: '攻击', value: `${c.attack}`, color: '#FF8A65' },
      { label: '生命上限', value: `${c.maxHp}`, color: '#EF5350' },
      { label: '减伤', value: `${Math.round(c.armor * 100)}%`, color: '#64B5F6' },
      { label: '回血', value: `${c.regen.toFixed(2)}/s`, color: '#81C784' },
    ];
    if (statBottom - statTop >= cardH * 2 + gap) {
      for (let i = 0; i < stats.length; i++) {
        const st = stats[i];
        const col = i % 2;
        const row = Math.floor(i / 2);
        const sx = gridX + col * (cardW + gap);
        const sy = statTop + row * (cardH + gap);
        this.p.poly(bevel(sx, sy, cardW, cardH, 6 * u), 'rgba(77,208,225,0.045)');
        this.p.polyStroke(bevel(sx, sy, cardW, cardH, 6 * u), 'rgba(77,208,225,0.16)', 1, true);
        this.p.fillRR(sx + 6 * u, sy + 9 * u, 3 * u, cardH - 18 * u, 1.5 * u, st.color);
        this.p.text(st.label, sx + 14 * u, sy + 13 * u, {
          size: 7 * u, color: 'rgba(255,255,255,0.45)', align: 'left', regular: true,
        });
        this.p.text(st.value, sx + 14 * u, sy + 29 * u, {
          size: 12 * u, color: st.color, align: 'left', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 2,
        });
      }
      this.p.text('宝箱与怪物掉落会提供更好的装备', W / 2, py + ph - 9 * u, {
        size: 7.5 * u, color: 'rgba(255,255,255,0.26)', align: 'center', regular: true,
      });
    } else {
      this.p.text(
        `攻击 ${c.attack} · 生命 ${c.maxHp} · 减伤 ${Math.round(c.armor * 100)}% · 回血 ${c.regen.toFixed(2)}/s`,
        gridX + gridW / 2, py + ph - 20 * u,
        { size: 8 * u, color: '#9BE7B0', align: 'center', regular: true },
      );
    }
  }

  /** 单个装备槽：槽名 + 稀有度光 + 图标 + 物品名；空槽用四角短线表示可放置 */
  private drawEquipSlot(x: number, y: number, s: number, slot: SlotId, item: EquipDef | null): void {
    const u = this.u;
    const p = this.p;
    p.text(SLOT_NAMES[slot], x + s / 2, y - 7 * u, {
      size: 7.5 * u, color: item ? 'rgba(255,255,255,0.62)' : 'rgba(255,255,255,0.38)',
      align: 'center', regular: true,
    });
    if (item) p.glow(x + s / 2, y + s / 2, s * 0.62, TIER_COLORS[item.tier], 0.16);
    // 斜切角槽位，和舱体保持同一套轮廓语言
    const k2 = 7 * u;
    const slotShape: number[][] = [
      [x + k2, y], [x + s - k2, y], [x + s, y + k2],
      [x + s, y + s - k2], [x + s - k2, y + s],
      [x + k2, y + s], [x, y + s - k2], [x, y + k2],
    ];
    p.poly(slotShape, item ? 'rgba(255,255,255,0.06)' : 'rgba(77,208,225,0.03)');
    p.polyStroke(slotShape, item ? TIER_COLORS[item.tier] : 'rgba(77,208,225,0.25)', item ? 1.5 : 1, true);
    this.slotIcon(slot, x + s / 2, y + s * 0.42, 14 * u, item ? item.color : 'rgba(255,255,255,0.3)');
    if (item) {
      const nm = item.name.length > 5 ? item.name.slice(0, 5) : item.name;
      p.text(nm, x + s / 2, y + s - 8 * u, {
        size: 7 * u, color: TIER_COLORS[item.tier], align: 'center',
      });
    } else {
      p.text('未装备', x + s / 2, y + s - 8 * u, {
        size: 7.5 * u, color: 'rgba(255,255,255,0.5)', align: 'center', regular: true,
      });
    }
  }

  // ---------------- 物品栏（装备格子 + 宝剑图鉴） ----------------
  private drawBag(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;
    const b = d.bag;
    if (!b) return;

    this.p.rect(0, 0, W, H, 'rgba(4, 8, 14, 0.66)');

    const pw = W * 0.88;
    const ph = H * 0.84;
    const px = W / 2 - pw / 2;
    const py = (H - ph) / 2;

    this.techShell(px, py, pw, ph, '#4DD0E1', 46 * u);

    this.p.text('物品栏', W / 2, py + 22 * u, { size: 17 * u, color: WHITE, align: 'center' });
    if (this.iconFrames['bag']) {
      this.p.iconAt('bag', px + 24 * u, py + 22 * u, 24 * u, '#FFFFFF');
    }
    // v4.1 部位统计：标题行直接给出 剑/头/甲/戒/工 件数，找装备不用逐个格子数
    const slotCnt: Record<SlotId, number> = { weapon: 0, helmet: 0, armor: 0, ring: 0, tool: 0 };
    for (const it of b.items) slotCnt[it.slot] = (slotCnt[it.slot] || 0) + 1;
    this.p.text(`装备 ${b.items.length} 件 · 剑${slotCnt.weapon} 头${slotCnt.helmet} 甲${slotCnt.armor} 戒${slotCnt.ring} 工${slotCnt.tool} · 图鉴 ${b.collected.length}/${WEAPONS.length}`,
      W / 2, py + 38 * u, { size: 9.5 * u, color: 'rgba(255,255,255,0.55)', align: 'center' });

    // 关闭按钮：只留 ✕ 与描边，不再叠一个白色圆形图标（两个符号压在一起会看成钟表）
    this.bagCloseBtn = { x: px + pw - 40 * u, y: py + 12 * u, w: 28 * u, h: 28 * u, id: 'closeBag' };
    this.p.fillRR(this.bagCloseBtn.x, this.bagCloseBtn.y, this.bagCloseBtn.w, this.bagCloseBtn.h, 8 * u,
      'rgba(255,255,255,0.10)');
    this.p.strokeRR(this.bagCloseBtn.x, this.bagCloseBtn.y, this.bagCloseBtn.w, this.bagCloseBtn.h, 8 * u,
      'rgba(255,255,255,0.18)', 1);
    this.p.text('✕', this.bagCloseBtn.x + 14 * u, this.bagCloseBtn.y + 14 * u, {
      size: 14 * u, color: 'rgba(255,255,255,0.8)', align: 'center',
    });

    const gridX = px + 14 * u;
    const gridW = pw - 28 * u;

    // 自适应高度：标题下到面板底部之间，按 装备 2 行 + 图鉴 N 行 分配
    // 图鉴 6 列，底部预留「看广告领装备」按钮
    const wpnRows = Math.ceil(WEAPONS.length / 6);
    const btnH = 30 * u;
    const avail = (py + ph - 12 * u - btnH - 10 * u) - (py + 52 * u);
    const unit = (avail - 34 * u) / (2 + wpnRows * 0.9);
    const ch = Math.max(28 * u, Math.floor(unit * 0.9));
    // 图鉴格同步加高：三行文字（名称 / 状态 / 攻击力）需要 13u 以上的行高才不互相挤压
    const wch = Math.max(28 * u, Math.floor(unit * 0.85));
    const gap = 5 * u;

    // ---- 上半区：装备格子 10 列 × 2 行 = 20 格 ----
    this.p.text('装备（点击立即穿戴）', gridX, py + 58 * u, {
      size: 10 * u, color: 'rgba(255,255,255,0.7)', regular: true,
    });
    // 一键整理：品质降序 → 同品质按部位排序，20 格满了以后不用自己一个个找
    this.bagSortBtn = { x: gridX + gridW - 72 * u, y: py + 47 * u, w: 72 * u, h: 17 * u, id: 'bagSort' };
    {
      const b = this.bagSortBtn;
      this.p.fillRR(b.x, b.y, b.w, b.h, 8.5 * u, 'rgba(123, 227, 138, 0.14)');
      this.p.strokeRR(b.x, b.y, b.w, b.h, 8.5 * u, 'rgba(123, 227, 138, 0.45)', 1);
      this.p.text('↕ 一键整理', b.x + b.w / 2, b.y + b.h / 2, {
        size: 8.5 * u, color: '#9BE7B0', align: 'center',
      });
    }
    const cols = 10;
    const cw = (gridW - (cols - 1) * gap) / cols;
    const equipY = py + 66 * u;
    this.invCells = [];
    for (let i = 0; i < 20; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = gridX + col * (cw + gap);
      const cy = equipY + row * (ch + gap);
      const item: EquipDef | undefined = b.items[i];
      if (item) {
        this.invCells.push({ x: cx, y: cy, w: cw, h: ch, id: `inv${i}` });
        const worn = !!b.equippedIds && b.equippedIds.indexOf(item.id) >= 0;
        this.p.fillRR(cx, cy, cw, ch, 7 * u, 'rgba(255,255,255,0.06)');
        this.p.strokeRR(cx, cy, cw, ch, 7 * u, TIER_COLORS[item.tier] || 'rgba(255,255,255,0.12)', 1);
        if (item.slot === 'weapon') {
          this.swordIcon(cx + cw / 2, cy + ch * 0.32, cw * 0.4, item.color, 1);
        } else {
          this.slotIcon(item.slot, cx + cw / 2, cy + ch * 0.32, cw * 0.34, item.color);
        }
        this.p.text(item.name, cx + cw / 2, cy + ch * 0.66, {
          size: 7.5 * u, color: TIER_COLORS[item.tier], align: 'center',
        });
        this.p.text(`${SLOT_NAMES[item.slot]}·${TIER_NAMES[item.tier]}`, cx + cw / 2, cy + ch * 0.86, {
          size: 6 * u, color: 'rgba(255,255,255,0.45)', align: 'center', regular: true,
        });
        if (worn) {
          this.p.strokeRR(cx, cy, cw, ch, 7 * u, 'rgba(123, 227, 138, 0.9)', 1.6 * u);
          this.p.fillRR(cx + cw - 12 * u, cy + 2 * u, 10 * u, 10 * u, 3 * u, 'rgba(76, 175, 80, 0.95)');
          this.p.text('✓', cx + cw - 7 * u, cy + 7 * u, {
            size: 8 * u, color: '#FFFFFF', align: 'center',
          });
        }
      } else {
        this.p.fillRR(cx, cy, cw, ch, 7 * u, 'rgba(255,255,255,0.02)');
        this.p.strokeRR(cx, cy, cw, ch, 7 * u, 'rgba(255,255,255,0.06)', 1);
      }
    }

    // 空态引导：20 格全空时给一句话，别让玩家盯着一片黑格子猜怎么获得装备
    if (b.items.length === 0) {
      this.p.text('还没有装备 · 击杀怪物掉落，或看广告直接领取', gridX + gridW / 2,
        equipY + ch + gap / 2, {
          size: 10 * u, color: 'rgba(255,255,255,0.24)', align: 'center',
        });
    }

    // ---- 下半区：宝剑图鉴 6 列 × N 行 ----
    const wpnLabelY = equipY + 2 * (ch + gap) + 4 * u;
    this.p.text(`宝剑图鉴 ${b.collected.length}/${WEAPONS.length}（点击已获得的宝剑可切换）`, gridX, wpnLabelY + 8 * u, {
      size: 10 * u, color: '#FFD54F', regular: true,
    });
    const wcols = 6;
    const wcw = (gridW - (wcols - 1) * gap) / wcols;
    const wpnY = wpnLabelY + 14 * u;
    // v4.2 装备对比：图鉴格右上角标 ↑/↓，比当前手持宝剑强还是弱一眼可见
    // 当前手持取快捷栏选中武器（未选武器时取快捷栏里攻击最高的一把），含强化加成
    let curWpnDmg = 0;
    let curWpnId = '';
    if (d.backpack) {
      const sel = d.selected > 0 ? d.backpack[d.selected - 1] : null;
      if (sel) { curWpnDmg = sel.def.dmg + sel.bonus; curWpnId = sel.def.id; }
      else {
        for (const it of d.backpack) {
          if (it && it.def.dmg + it.bonus > curWpnDmg) { curWpnDmg = it.def.dmg + it.bonus; curWpnId = it.def.id; }
        }
      }
    }
    this.weaponCells = [];
    for (let i = 0; i < WEAPONS.length; i++) {
      const wp = WEAPONS[i];
      const col = i % wcols;
      const row = Math.floor(i / wcols);
      const cx = gridX + col * (wcw + gap);
      const cy = wpnY + row * (wch + gap);
      const owned = b.collected.indexOf(wp.id) >= 0;
      const equipped = owned && b.weaponId === wp.id;
      this.weaponCells.push({ x: cx, y: cy, w: wcw, h: wch, id: `wpn${i}` });
      this.p.fillRR(cx, cy, wcw, wch, 7 * u, equipped ? 'rgba(255, 213, 79, 0.16)' : 'rgba(255,255,255,0.05)');
      this.p.strokeRR(cx, cy, wcw, wch, 7 * u, equipped ? '#FFD54F' : 'rgba(255,255,255,0.10)', equipped ? 1.5 : 1);
      this.swordIcon(cx + wcw / 2, cy + wch * 0.26, wcw * 0.34, owned ? wp.color : '#4a4a4a', owned ? 1 : 0.45);
      // 名字 / 状态 / 攻击力三层纵向分开：原来「？？？」和「未解锁」压在同一位置，看不清
      if (owned) {
        this.p.text(wp.name, cx + wcw / 2, cy + wch * 0.58, {
          size: 7.5 * u, color: TIER_COLORS[wp.tier], align: 'center',
        });
        this.p.text(`攻${wp.dmg}`, cx + wcw / 2, cy + wch * 0.82, {
          size: 6.5 * u, color: 'rgba(255,255,255,0.5)', align: 'center', regular: true,
        });
      } else {
        this.p.text('未解锁', cx + wcw / 2, cy + wch * 0.60, {
          size: 7.5 * u, color: 'rgba(255,255,255,0.34)', align: 'center',
        });
        this.p.text(`攻${wp.dmg}`, cx + wcw / 2, cy + wch * 0.84, {
          size: 6.5 * u, color: 'rgba(255,255,255,0.2)', align: 'center', regular: true,
        });
      }
      if (owned && wp.id !== curWpnId && curWpnDmg > 0) {
        const up = wp.dmg > curWpnDmg;
        // 深底 + 描边的小圆徽标，↑ 绿色表示更强、↓ 橙色表示更弱，深色卡片上也看清
        const ax = cx + wcw - 7 * u;
        const ay = cy + 8 * u;
        this.p.circle(ax, ay, 5.6 * u, 'rgba(6, 10, 16, 0.88)');
        this.p.circleStroke(ax, ay, 5.6 * u, up ? 'rgba(143,221,106,0.8)' : 'rgba(255,171,145,0.7)', 1 * u);
        this.p.text(up ? '↑' : '↓', ax, ay, {
          size: 9 * u, color: up ? '#8FDD6A' : '#FFAB91', align: 'center',
        });
      }
    }

    // 右下角：看广告免费领装备（必得 T3/T4）
    const abw = 200 * u;
    this.bagAdBtn = {
      x: px + pw - 14 * u - abw, y: py + ph - 12 * u - btnH, w: abw, h: btnH, id: 'adBag',
    };
    this.p.fillRR(this.bagAdBtn.x, this.bagAdBtn.y, abw, btnH, btnH / 2, 'rgba(123, 227, 138, 0.16)');
    this.p.strokeRR(this.bagAdBtn.x, this.bagAdBtn.y, abw, btnH, btnH / 2, 'rgba(123, 227, 138, 0.5)', 1.2);
    this.p.text('看广告 · 免费领装备', this.bagAdBtn.x + abw / 2, this.bagAdBtn.y + btnH / 2, {
      size: 9.5 * u, color: '#9BE7B0', align: 'center', regular: true,
    });
  }

  // ---------------- 模拟广告 ----------------
  private drawAd(d: HudData): void {
    const u = this.u;
    const W = this.W;
    const H = this.H;

    this.p.rect(0, 0, W, H, 'rgba(2, 4, 8, 0.82)');
    const pw = 264 * u;
    const ph = 296 * u;
    const px = W / 2 - pw / 2;
    const py = (H - ph) / 2;

    this.p.fillRR(px, py, pw, ph, 16 * u, 'rgba(14, 20, 32, 0.98)');
    this.p.strokeRR(px, py, pw, ph, 16 * u, 'rgba(255, 255, 255, 0.18)', 1);

    this.p.text('激励视频广告', W / 2, py + 26 * u, { size: 15 * u, color: WHITE, align: 'center' });

    // 模拟广告画面
    const ax = px + 18 * u;
    const ay = py + 44 * u;
    const aw = pw - 36 * u;
    const ah = 150 * u;
    const legend = d.adPurpose === 'legend';
    const skinAd = d.adPurpose === 'skin';
    const bagAd = d.adPurpose === 'bag';
    const ultAd = d.adPurpose === 'ult';
    this.p.vGrad(ax, ay, aw, ah, legend
      ? ['#2a1b52', '#5b3fa8', '#c65d7b']
      : skinAd
        ? ['#1f2f4d', '#3f5b86', '#b07ca8']
        : ultAd
          ? ['#2b1410', '#6d2a12', '#e8542a']
          : ['#3a2b5c', '#7b3f8c', '#c65d7b'], 12);
    this.p.glow(W / 2, ay + ah / 2, legend ? 76 * u : 60 * u, ultAd ? '#FF7043' : '#FFD54F', legend ? 0.4 : 0.3);
    if (ultAd) {
      // 大招广告：三色能量环 + 技能图标
      const my = ay + ah / 2 - 4 * u;
      this.p.glow(W / 2, my, 64 * u, '#FFD54F', 0.35);
      this.p.circleStroke(W / 2, my, 46 * u, 'rgba(255, 213, 79, 0.55)', 3 * u);
      this.p.circleStroke(W / 2, my, 58 * u, 'rgba(255, 112, 67, 0.4)', 2 * u);
      const ids = ['meteor', 'thunder', 'frost'];
      const cols = ['#FF7043', '#FFEB3B', '#81D4FA'];
      for (let i = 0; i < 3; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        const ix = W / 2 + Math.cos(ang) * 34 * u;
        const iy = my + Math.sin(ang) * 34 * u;
        this.p.circle(ix, iy, 15 * u, 'rgba(10, 10, 16, 0.72)');
        this.p.circleStroke(ix, iy, 15 * u, cols[i], 1.5 * u);
        this.drawUltIcon(ids[i], ix, iy, 9 * u, cols[i], true, d.time + i * 0.7);
      }
      this.p.text('ULT', W / 2, my + 1 * u, {
        size: 13 * u, color: '#FFFFFF', align: 'center', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 4,
      });
    } else if (skinAd) {
      // 皮肤广告：体素人物剪影
      const mx2 = W / 2;
      this.p.fillRR(mx2 - 13 * u, ay + ah / 2 - 26 * u, 26 * u, 26 * u, 5 * u, '#FFE0B2');
      this.p.fillRR(mx2 - 19 * u, ay + ah / 2 + 2 * u, 38 * u, 34 * u, 6 * u, '#F46B95');
      this.p.fillRR(mx2 - 17 * u, ay + ah / 2 + 37 * u, 15 * u, 14 * u, 3 * u, '#3949AB');
      this.p.fillRR(mx2 + 2 * u, ay + ah / 2 + 37 * u, 15 * u, 14 * u, 3 * u, '#3949AB');
    } else {
      this.swordIcon(W / 2, ay + ah / 2 - 6 * u, legend ? 52 * u : 44 * u, legend ? '#B388FF' : '#FFD54F');
    }
    this.p.text(ultAd ? '究极大招 · 看广告解锁' : legend ? '绝世武器 · 看广告免费领' : skinAd ? '限定皮肤 · 看广告解锁' : '神兵利器 · 限时领取',
      W / 2, ay + ah - 24 * u, {
        size: 14 * u, color: WHITE, align: 'center', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 4,
      });
    this.p.text(ultAd ? '看完立即获得 3 次大招释放' : legend ? '必得传说级宝剑' : skinAd ? '看完立即解锁并切换' : bagAd ? '必得 T3 / T4 装备' : '看完即可领取装备',
      W / 2, ay + ah - 8 * u, {
        size: 8.5 * u, color: 'rgba(255,255,255,0.78)', align: 'center', regular: true,
      });

    // 进度条
    const bw = aw;
    const by = ay + ah + 18 * u;
    const total = d.adTotal > 0 ? d.adTotal : 3;
    const t = Math.max(0, Math.min(1, 1 - d.adT / total));
    this.p.fillRR(ax, by, bw, 8 * u, 4 * u, 'rgba(255,255,255,0.15)');
    this.p.fillRR(ax, by, Math.max(8 * u, bw * t), 8 * u, 4 * u, '#FFD54F');
    const sec = Math.max(0, Math.ceil(d.adT));
    this.p.text(`广告剩余 ${sec} 秒 · 看完即可获得奖励`, W / 2, by + 26 * u, {
      size: 9.5 * u, color: 'rgba(255,255,255,0.6)', align: 'center',
    });
  }
}
