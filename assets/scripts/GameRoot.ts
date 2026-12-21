/**
 * 像素荒野寻宝 · Cocos Creator 3.8 入口
 *
 * 由「4jsvoxel.js (Three.js) + jsnoise.js」的原版源码移植而来：
 *  - Simplex/FBM 噪声生成地形（与原版参数一致）
 *  - 区块合并网格 + 面剔除 + 双预算流式加载
 *  - 波次打怪玩法：限时关卡、怪物 AI、装备掉落、看广告复活/领装备
 *  - 竖屏 HUD：血条 / 摇杆 / 攻击 / 跳跃 / 放置 / 破坏 / 装备面板
 */
import {
  _decorator, AudioClip, AudioSource, Camera, Color, Component, EventKeyboard, EventMouse, EventTouch,
  FogInfo, ImageAsset, Input, Layers, Material, Mesh, MeshRenderer, Node, Prefab, ResolutionPolicy,
  Texture2D, SpriteFrame, UITransform, Vec3, instantiate,
  assetManager, director, input, primitives, profiler, resources, screen, sys, utils, view,
} from 'cc';
import { createSolidTexture } from './voxel/Atlas';
import { BlockNames, BlockType, HOTBAR_BLOCKS } from './voxel/Blocks';
import { Hud, type CharPanelData, type ChestReward, type HudOverlay, type ToastMsg } from './voxel/Hud';
import { Player } from './voxel/Player';
import {
  ARENA_CX, ARENA_CZ, ARENA_GROUND_Y, ARENA_INNER_R, getTreasureChestSpots, isInArena,
  SEA_LEVEL, World, type RayHit,
} from './voxel/World';
import {
  CONSUMABLES, ChestField, DropField, SKIN_PRESETS, TIER_COLORS, WEAPONS, HELMETS, ARMORS, RINGS, TOOLS,
  WING_PRESETS,
  rollConsumableDrop, rollDrop,
  handBoxes, fistBoxes, pickLegendary, rollBossLoot, rollChestLoot, flushNodeGraveyard, weaponKind,
  type BackpackItem, type ConsumableId, type ConsumableItem, type EquipDef, type SlotId,
} from './game/Items';
import { FACE_TEXTURES, Mob, MobField, mobName, MOB_TIER_COLORS, AFFIX_NAMES, type AffixKind, type MobKind } from './game/Mobs';
import {
  MAP_LIST, MAPS, addChestCount, adUnlockMap, isMapUnlocked, loadMapSave, saveMapSave, unlockProgress,
  type MapDef, type MapSave,
} from './game/Maps';
import { ProjectileSystem } from './game/Projectile';
import { buildBoxesMesh, getVoxGhostMaterial, getVoxMaterial, type BoxDef } from './game/VoxMesh';
import { AD_MOCK_SECONDS, AD_MOCK_SECONDS_ULT, AdService, disposeAds, interstitialIntervalMs, preloadAds, setNativeAdVisible, showInterstitialLater, type AdResult, type AdScene } from './core/Ad';
import { initShare, saveSharePoster, shareToFriend } from './core/Share';
import { initGameClub, setGameClubVisible } from './core/GameClub';
import {
  UPGRADE_DEFS, atkMul, critBonus, hpBonus, loadUpgrades, saveUpgrades, speedMul, upgradeCost,
  type UpgradeSave,
} from './game/Upgrades';
import {
  TITLE_DEFS, loadTitleStats, saveTitleStats, titleAtkMul, titleEffectText, titleHpBonus, titleLevelFrom,
  type TitleStats,
} from './game/Titles';
import {
  DAILY_TASKS, checkInDay, checkedInToday, claimTask, doCheckIn, isTaskClaimed, loadDaily,
  rolloverDaily, saveDaily, taskProgress, todayCheckInReward, todayStr,
  type DailySave,
} from './game/Daily';
import {
  grantShareRevive, loadRevive, useReviveCoin, type ReviveSave,
} from './game/Revive';
import { loadRank, recordRun, type RankSave } from './game/Rank';

const { ccclass } = _decorator;

// v2.0 横屏：720 × 400 (16:9)，FIXED_WIDTH 策略
const DESIGN_W = 720;
const DESIGN_H = 400;
const SKY = new Color(150, 205, 246, 255);

const KEY = {
  W: 87, A: 65, S: 83, D: 68, SPACE: 32, SHIFT: 16, ESC: 27, R: 82, ENTER: 13,
  F: 70, E: 69, J: 74,
  // v2.0 消耗品 1~4 格（1~8 已被武器栏占用）
  Q: 81, T: 84, Z: 90, X: 88,
};

type GameState = 'loading' | 'menu' | 'playing' | 'paused' | 'dead' | 'fail';

/** v2.9 平衡：玩家基础血量上调，容错更高 */
const BASE_HP = 190;
/** v2.9 平衡：同屏小怪上限提高，方便玩家大杀四方 */
const MAX_ALIVE_MOBS = 34;
/** v2.9 平衡：怪物最终伤害全局系数（越低越轻松） */
const MOB_DMG_MUL = 0.5;
/** v2.9 平衡：玩家攻击力全局系数（越高越爽） */
const PLAYER_ATK_MUL = 1.7;

/** v2.5 大招：三个技能各自充能，击杀可加速 */
type UltId = 'meteor' | 'thunder' | 'frost';

interface UltSkill {
  id: UltId;
  name: string;
  icon: string;
  color: string;
  /** 充能进度 0~100 */
  charge: number;
  /** 看广告解锁的额外释放次数 */
  charges: number;
  /** 释放后短冷却（秒） */
  cd: number;
}

/** 寻宝模式：12 只世界 BOSS（固定方位，本局击杀后不再刷新） */
const WORLD_BOSSES: Array<{ kind: MobKind; x: number; z: number; scale: number }> = [
  { kind: 'boss_zombie', x: 60.5, z: 10.5, scale: 3 },     // 出生点东 60m
  { kind: 'boss_golem', x: -84.5, z: -74.5, scale: 4 },    // 西北约 120m
  { kind: 'boss_spider', x: 0.5, z: 210.5, scale: 3.5 },   // 南 200m
  { kind: 'boss_dragon_flame', x: 0.5, z: 0.5, scale: 4.8 },   // 出生广场中央：烈焰巨龙（被动，不主动攻击）
  { kind: 'boss_titan_lava', x: 32.5, z: 0.5, scale: 3.2 },   // 广场东侧 32m：熔岩泰坦（被动）
  // v2.4「谁最强」三大泰坦：苦力怕 / 铁甲 / 白骨（模型本身 4.5~5m，无需放大）
  { kind: 'titan_creeper', x: -60.5, z: 44.5, scale: 1 },
  { kind: 'titan_iron', x: 60.5, z: 44.5, scale: 1 },
  { kind: 'titan_bone', x: 0.5, z: -86.5, scale: 1 },
  // v2.6 四方神兽：朱雀 / 玄武 / 白虎 / 霸王龙（模型 3~4.7m，缩放后渲染高约 4.5~5m）
  // v2.7 四方神兽迁入出生广场周边（烈焰巨龙 / 熔岩泰坦旁），各自 11m 领地互不重叠
  { kind: 'boss_zhuque', x: -24.5, z: 18.5, scale: 1.2 },    // 广场西北：朱雀
  { kind: 'boss_xuanwu', x: 22.5, z: -24.5, scale: 1.45 },    // 广场东南：玄武
  { kind: 'boss_baihu', x: -22.5, z: -22.5, scale: 1.25 },    // 广场西南：白虎
  { kind: 'boss_rex', x: 16.5, z: 28.5, scale: 1.1 },         // 广场东北：霸王龙
];

/** 第一人称手持模型基准变换（相机局部坐标）：右前方、略微下压、刃口朝右上 */
const VM_POS = { x: 0.09, y: -0.20, z: -0.50 };
const VM_ROT = { x: -12, y: 6, z: -22 };
const VM_SCALE = 0.5;

/** 第三人称右手挂点（手臂局部坐标）：偏向手臂外侧，否则刃身会被手臂方块包住 */
const HAND_POS = { x: 0.13, y: -0.83, z: -0.04 };
/** 第三人称持械时刃身向外倾角（度） */
const HAND_TILT = -14;

/** KayKit Adventurers（CC0）武器模型：按外形替换方块手持模型；firstScale 为第一人称缩放 */
const WEAPON_MODELS: Partial<Record<string, { model: string; scale: number; firstScale?: number; rotX: number }>> = {
  sword: { model: 'sword_1handed', scale: 0.54, rotX: 0 },
  dagger: { model: 'dagger', scale: 0.30, rotX: 0 },
  heavy: { model: 'axe_2handed', scale: 0.50, firstScale: 0.40, rotX: 0 },
  staff: { model: 'staff', scale: 0.50, firstScale: 0.30, rotX: 0 },
};

interface FxParticle {
  node: Node;
  vel: Vec3;
  ttl: number;
  ttl0: number;
}

/** 飞行中的炸弹（fuse < 0 表示尚未落地） */
interface BombEnt {
  node: Node;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  fuse: number;
}

/** v2.3 斗兽场刷怪队列项：可携带 BOSS 标记 / 词缀 / 血量倍率 */
interface SpawnEnt {
  kind: MobKind;
  /** small = 每 5 波的小 BOSS，big = 每 10 波的大 BOSS */
  boss?: 'small' | 'big';
  affix?: AffixKind;
  hpMul?: number;
}

@ccclass('GameRoot')
export class GameRoot extends Component {
  private world!: World;
  private player!: Player;
  private hud!: Hud;
  private hudNode!: Node;

  private camNode!: Node;
  private cam!: Camera;
  private highlight!: Node;
  private mobs!: MobField;
  private drops!: DropField;

  private state: GameState = 'loading';
  private overlay: HudOverlay = 'none';
  private progress = 0.04;
  private loadTime = 0;
  private orbit = 0.0;

  private readonly keys = new Set<number>();
  private jumpHeld = false;
  private sprintHeld = false;
  private joyX = 0;
  private joyY = 0;

  private joyTouchId = -1;
  private jumpTouchId = -1;
  /** v4.0 长按放置：按住「放置」键连续砌方块，长墙不用一格一格点 */
  private placeHeld = false;
  private placeTouchId = -1;
  private lookTouchId = -1;
  private volDragId = -1;
  private lookPrevX = 0;
  private lookPrevY = 0;

  private mouseDrag = false;
  private mouseStartX = 0;
  private mouseStartY = 0;
  private mouseMoved = false;

  /** 快捷栏 7 个武器格（不含常驻石块格） */
  private backpack: Array<BackpackItem | null> = [null, null, null, null, null, null, null];
  /** 当前选中槽：0 = 石块，1~7 = 武器格 */
  private selected = 0;
  private slotFlash = 0;
  private blockName = '';
  private blockNameTimer = 0;
  private hintTimer = 6;
  private viewMode = 0;
  private playerNode: Node | null = null; // 第三人称人物模型
  private armR: Node | null = null;       // 右臂（肩关节旋转轴）
  private armL: Node | null = null;       // 左臂（肩关节旋转轴）
  private handNode: Node | null = null;   // 右手挂点（持械 / 拳头）
  private handMr: MeshRenderer | null = null;
  private legL: Node | null = null;       // 左腿（髋关节旋转轴）
  private legR: Node | null = null;       // 右腿（髋关节旋转轴）
  private legPhase = 0;                   // 走路步态相位
  private walkAmp = 0;                    // 走路幅度（0 静止 → 1 全速），供第一人称手部摆动使用
  private legLastX = 0;                   // 上一帧位置（用于估算水平速度）
  private legLastZ = 0;
  private legInit = false;
  private viewModel: Node | null = null;  // 第一人称手持模型
  private viewModelMr: MeshRenderer | null = null;
  private switchFxT = 0;                  // 换装模型弹出
  private handItemId = '';
  /** KayKit 武器预制体缓存 / 加载中标记 / 已生成的第一、第三人称模型节点 */
  private weaponPrefabs = new Map<string, Prefab>();
  private weaponLoading = new Set<string>();
  private weaponModelNodes = new Map<string, { third: Node; first: Node }>();

  private target: RayHit | null = null;
  private actionCd = 0;
  private attackCd = 0;
  private swingT = 0;

  // ---------------- 战斗 / 装备 ----------------
  private hp = BASE_HP;
  private invT = 0;          // 复活无敌
  private hurtT = 0;         // 受击红闪
  private shakeT = 0;
  private regenAcc = 0;
  private kills = 0;

  // ---------------- v2.5 大招 ----------------
  /** 三个大招（陨石 / 雷霆 / 冰封）：各自充能，满槽或广告次数可释放 */
  private ults: UltSkill[] = [
    { id: 'meteor', name: '陨石天降', icon: '☄', color: '#FF7043', charge: 0, charges: 0, cd: 0 },
    { id: 'thunder', name: '雷霆万钧', icon: '⚡', color: '#FFEB3B', charge: 0, charges: 0, cd: 0 },
    { id: 'frost', name: '冰封千里', icon: '❄', color: '#81D4FA', charge: 0, charges: 0, cd: 0 },
  ];
  /** 大招充能：每秒多少 %；每次击杀额外加速（寻宝模式） */
  private static readonly ULT_TIME_RATE = 1.6;
  private static readonly ULT_KILL_BONUS = 6;
  /** 斗兽场 / 无限模式：怪多、击杀频繁，充能放慢，避免出现"无限技能" */
  private static readonly ULT_TIME_RATE_ARENA = 0.75;
  private static readonly ULT_KILL_BONUS_ARENA = 2;
  /** 同屏粒子节点上限：超出后不再生成新的特效方块，防止高负载时越打越卡 */
  private static readonly FX_MAX = 150;
  private static readonly ULT_AD_USES = 3;
  /** 大招全屏演出（HUD 用） */
  private ultShow: { id: string; name: string; color: string; t: number; total: number } | null = null;
  /** 大招延迟触发队列（陨石下落等） */
  private ultTimers: Array<{ t: number; fn: () => void }> = [];
  /** 大招 3D 特效节点 */
  private ultFxList: Array<{ node: Node; t: number; ttl: number; tick: (n: Node, p: number) => void }> = [];

  // ---------------- v2.8 机甲模式 ----------------
  /** 充能速度（%/s），约 72 秒自然充满 */
  private static readonly MECH_RATE = 1.4;
  /** 持续时间（秒） */
  private static readonly MECH_DURATION = 30;
  /** 寻宝模式开局免费体验时长（秒） */
  private static readonly MECH_TRIAL = 15;
  /** 充能 0~100 */
  private mechCharge = 0;
  /** 广告获得的变身次数（可叠加） */
  private mechCharges = 0;
  /** 机甲剩余时间（>0 表示变身中） */
  private mechActive = 0;
  /** 本次形态的总时长：普通 30s / 寻宝体验 15s（HUD 进度条按它换算） */
  private mechDuration = 30;
  /** >0 时倒计时后自动变身（寻宝开局免费体验）；-1 表示未安排 */
  private mechTrialDelay = -1;
  /** 空降进行中：锁定水平输入，缓慢落到地面 */
  private mechDrop = false;
  /** 空降目标落点高度 */
  private mechDropLandY = 0;
  /** 变身结束后的短冷却 */
  private mechCd = 0;
  /** 机甲 3D 模型（挂在 world.root，逐帧跟随玩家） */
  private mechNode: Node | null = null;
  /** 飞行尾焰计时 */
  private jetAcc = 0;
  /** 导弹冷却 */
  private missileCd = 0;
  /** 飞行中的导弹 */
  private missiles: Array<{
    node: Node; x: number; y: number; z: number;
    vx: number; vy: number; vz: number; ttl: number;
    dmg: number; radius: number;
  }> = [];
  /** 激光光束节点（复用） */
  private laserNode: Node | null = null;
  /** 激光伤害节拍 */
  private laserTick = 0;
  /** 是否正在发射激光 */
  private laserOn = false;
  /** 攻击键按住时长（秒），超过 0.45s 转激光 */
  private attackHoldT = 0;
  /** 按住攻击的触摸 ID */
  private attackTouchId = -1;
  /** 变身前的视角（-1 表示未记录），结束后恢复 */
  private mechPrevView = -1;
  /** 导弹尾迹粒子计时 */
  private missileTrailT = 0;
  /** 激光音效节流 */
  private laserSfxT = 0;
  /** 激光炮口粒子节流 */
  private laserMuzzleT = 0;
  /** 上一帧是否在飞行（用于起飞音效） */
  private jetWasFlying = false;
  /** 充能满提示音是否已播放 */
  private mechReadyPinged = false;

  // ---------------- v3.7 机甲三形态 ----------------
  /** 三种形态参数：机甲均衡 / 战机高速 / 坦克重火力 */
  private static readonly MECH_FORMS: Array<{
    id: 'mech' | 'plane' | 'tank';
    name: string;
    /** 上升 / 下降速度 */
    up: number; down: number;
    /** 水平移速 */
    speed: number;
    /** 导弹冷却 / 伤害 / 爆炸半径 / 是否有激光 */
    missileCd: number; dmg: number; radius: number; laser: boolean;
    /** 模型缩放 */
    scale: number;
    color: string;
  }> = [
    { id: 'mech', name: '机甲', up: 6.5, down: -2.4, speed: 7.5, missileCd: 0.55, dmg: 130, radius: 3.4, laser: true, scale: 1.575, color: '#4DD0E1' },
    { id: 'plane', name: '战机', up: 8.5, down: -1.2, speed: 10.5, missileCd: 0.32, dmg: 95, radius: 2.8, laser: true, scale: 0.95, color: '#4FC3F7' },
    { id: 'tank', name: '坦克', up: 2.6, down: -6.5, speed: 5.2, missileCd: 1.0, dmg: 230, radius: 4.4, laser: false, scale: 1.05, color: '#8BC34A' },
  ];
  /** 本次形态下标（进入时随机） */
  private mechFormIdx = 0;
  /** 战机侧倾角（弧度，平滑过渡） */
  private mechBank = 0;

  // ---------------- v3.7 翅膀变身 ----------------
  /** 翅膀充能速度（%/s），约 80 秒自然充满 */
  private static readonly WING_RATE = 1.25;
  /** 翅膀持续时间（秒） */
  private static readonly WING_DURATION = 30;
  /** 翅膀水平移速 */
  private static readonly WING_FLY_SPEED = 9.2;
  private wingCharge = 0;
  private wingCharges = 0;
  private wingActive = 0;
  private wingDuration = 30;
  private wingCd = 0;
  /** 当前翅膀款式（WING_PRESETS 下标） */
  private wingIndex = 0;
  /** 翅膀解锁状态：前 2 款免费，其余广告或金币解锁 */
  private wingUnlocked: boolean[] = WING_PRESETS.map((_, i) => i < 2);
  private static readonly WING_STORAGE_KEY = 'dogcat_wing_v1';
  /** 翅膀 3D 模型（挂在 world.root，逐帧跟随玩家） */
  private wingNode: Node | null = null;
  private wingL: Node | null = null;
  private wingR: Node | null = null;
  /** 变身前的视角 */
  private wingPrevView = -1;
  private wingReadyPinged = false;
  /** 扇翅计时 */
  private wingFlapT = 0;
  /** 翼尖粒子节流 */
  private wingTrailT = 0;
  /** 飞行风声音效节流（机甲 / 翅膀共用） */
  private flyWindT = 0;
  /** 俯冲中：翅膀形态下按住攻击快速下压，触地释放冲击波 */
  private wingDive = false;
  /** 剩余时间 3s 只提示一次「即将降落」 */
  private wingLowWarned = false;
  /** 当前离地高度（米），翅膀能量条旁显示 */
  private wingHeight = 0;
  /** 翅膀展开度：0 = 收拢背在身后（穿戴态），1 = 完全展开（变身态） */
  private wingFold = 0;
  /** 已构建的翅膀款式下标（换款时用来判断是否要重建网格） */
  private wingStyleBuilt = -1;

  private equip: Record<SlotId, EquipDef | null> = {
    weapon: null, helmet: null, armor: null, ring: null, tool: null,
  };
  private collectedWeapons: string[] = [];
  /** 物品栏：所有拾取过的装备（按 id 去重，最多 32 件） */
  private inventory: EquipDef[] = [];
  /** 当前人物皮肤索引（SKIN_PRESETS） */
  private skinIndex = 0;
  /** v2.2 皮肤解锁状态：前 2 款免费，其余看广告解锁 */
  private skinUnlocked: boolean[] = SKIN_PRESETS.map((_, i) => i < 2);
  private static readonly SKIN_STORAGE_KEY = 'dogcat_skins_v1';

  // ---------------- v2.0 消耗品 ----------------
  /** 左下角 4 格消耗品栏 */
  private consumables: Array<ConsumableItem | null> = [null, null, null, null];
  /** 护盾点数（先于 HP 扣减） */
  private shield = 0;
  private shieldT = 0;
  /** 能量药水剩余时间（攻速 ×1.8） */
  private energyT = 0;
  /** 已持雷，等待下次攻击键掷出 */
  private bombArmed = false;
  private bombs: BombEnt[] = [];
  private bombMesh: Mesh | null = null;
  /** 最近一次炸弹爆炸的位置 / 命中数 / 击杀数（调试用） */
  private lastBoom: { x: number; y: number; z: number; hit: number; kill: number } | null = null;

  // ---------------- v2.0 毒雾（毒物怪死亡释放） ----------------
  /** 毒雾实体：位置 + 半径 + 剩余时间 + dps */
  private poisonClouds: Array<{ x: number; y: number; z: number; r: number; t: number; dps: number }> = [];
  /** 玩家中毒剩余时间 + 每秒伤害 */
  private poisonT = 0;
  private poisonDps = 0;
  private poisonAcc = 0;

  // ---------------- 波次 ----------------
  private wave = 0;
  private timeLeft = 0;
  private timeMax = 1;
  private betweenT = 0;      // 波次间隔（横幅倒计时）
  private freeT = 0;         // 通关后的自由活动时间（180s，可手动提前进下一波）
  private spawnQueue: SpawnEnt[] = [];
  private spawnT = 0;
  private waveActive = false;
  /** 第 10 波 BOSS 战不限时 */
  private waveNoTimer = false;
  private banner = '';
  private bannerSub = '';
  private bannerT = 0;

  private toasts: ToastMsg[] = [];

  // ---------------- 金币 ----------------
  /** 累计金币（本地存档） */
  private coins = 0;
  /** v3.0 金币永久成长等级（本地存档） */
  private upg: UpgradeSave = loadUpgrades();
  /** v3.4 称号统计（累计击杀，本地存档）与解锁提示状态 */
  private titleStats: TitleStats = loadTitleStats();
  private titleDirty = false;
  private titleShownLv = -1;
  /** v3.1 每日任务与签到（本地存档） */
  private daily: DailySave = loadDaily();
  private dailyDirty = false;
  /** v3.2 复活币与战绩榜（本地存档） */
  private revive: ReviveSave = loadRevive();
  private rank: RankSave = loadRank();
  private runRecorded = false;
  private static readonly COIN_STORAGE_KEY = 'dogcat_coins_v1';
  /** 历史最高连杀（跨局持久化，失败页对比展示） */
  private static readonly COMBO_BEST_KEY = 'dogcat_combo_best_v1';
  /** 拾取金币时的 HUD 飞行特效（世界坐标已换算到 HUD 坐标） */
  private coinFlies: Array<{ x0: number; y0: number; t: number; ttl: number; value: number }> = [];
  /** 金币存档脏标记，定时落盘避免频繁写 */
  private coinDirty = false;
  private coinSaveT = 0;

  // 宝箱 / 奖励面板
  private chests!: ChestField;
  private reward: ChestReward | null = null;
  private rewardT = 0;
  /** 寻宝开箱的非阻塞战利品飘条（两件物品 + 剩余展示时间） */
  private lootShow: EquipDef[] = [];
  private lootT = 0;
  private chestHint = 0;
  /** v4.0 宝箱开箱读条进度 0~1 */
  private chestProgress = 0;

  // ---------------- v2.1 双模式：寻宝 / 斗兽场 ----------------
  private mode: 'treasure' | 'arena' = 'treasure';
  /** 进入斗兽场前的寻宝位置（离开回原位） */
  private retX = 0;
  private retY = 0;
  private retZ = 0;
  /** 进场 3s 倒计时（>0 时战斗未开始） */
  private arenaCd = 0;
  /** 斗兽场飞行边界提示节流（秒） */
  private arenaBoundT = 0;
  /** v3.3 斗兽场第三人称：进入前的视角，离开时恢复 */
  private arenaPrevView = 0;
  /** v3.4 斗兽场分身：金币手动召唤；v3.5 自由活动——自主追击附近怪物并攻击，无目标时回主角身边分散站位 */
  private clones: Array<{ node: Node; ox: number; oz: number; cd: number; atkT: number; wt: number; wox: number; woz: number; arm: Node | null; armL: Node | null; legL: Node | null; legR: Node | null; ph: number }> = [];
  /** 分身挥砍音效节流（秒），避免多分身同时攻击时爆音 */
  private cloneSfxT = 0;
  /** v3.3 失败原因：true = 主人物阵亡（斗兽场），false = 超时 */
  private failByDeath = false;
  /** 寻宝宝箱点位（走近才懒生成实体） */
  private treasureSpots: Array<{ x: number; z: number; ring: number; spawned: boolean }> = [];
  /** 世界 BOSS 是否已生成过（本局一次） */
  private bossSpawned = WORLD_BOSSES.map(() => false);
  /** 斗兽场宝箱二选一：-1 未选 / 0 武器 / 1 装备 */
  private rewardPicked = -1;
  /** 第二件已通过广告领取 */
  private rewardSecond = false;
  /** v2.3 换图后短时间加大区块生成/建模预算，避免一次性同步重建造成卡顿 */
  private mapLoadT = 0;
  /** v2.3 换图过场：剩余时间 / 目标地图 / 生成进度（0~1） */
  private mapSwitchT = 0;
  private mapSwitchDef: MapDef | null = null;
  private mapSwitchProg = 0;

  // 广告
  private adT = 0;
  private adPurpose: AdScene = 'equip';
  private mockAdResolve: ((r: AdResult) => void) | null = null;

  private timeAcc = 0;
  private fov = 85;
  /** 顶部安全区（HUD 虚拟单位）：微信真机避开刘海/胶囊，浏览器为 0 */
  private safeTopU = 0;
  private safeLeftU = 0;

  // ---------------- 音频 ----------------
  private musicSrc!: AudioSource;  // BGM（播放列表自动切歌）
  private ambSrc!: AudioSource;    // 环境音（循环）
  private sfxSrc!: AudioSource;    // 短音效（oneShot 混音）
  private readonly clips: Record<string, AudioClip> = {};
  private musicOn = true;          // 音乐开关（持久化）
  private musicVol = 1;            // 音乐音量 0~1（持久化）
  /** v4.0 音效开关（与音乐分轨，持久化） */
  private sfxOn = true;
  private bgmIdx = 0;              // 当前列表曲目序号
  private bgmCtx = '';             // 当前音频场景 key（state+mode）
  private static readonly AUDIO_STORAGE_KEY = 'dogcat_audio_v1';
  /** 微信分包名（assets/subpkg_audio，存放音效与 BGM，降低主包体积） */
  private static readonly BGM_BUNDLE = 'subpkg_audio';
  private static readonly BGM_NAMES = ['bgm_menu', 'bgm_game', 'bgm_explore', 'bgm_battle'];
  /** 高频短音效留在主包：开局立即可用，不依赖分包下载完成 */
  private static readonly HOT_SFX = ['sfx_hit', 'sfx_hurt', 'sfx_pickup', 'sfx_swing'];
  /** 其余音效（含环境音）放在分包 */
  private static readonly BUNDLE_SFX = [
    'ambient', 'sfx_start', 'sfx_switch', 'sfx_chest', 'sfx_win',
    'sfx_golem', 'sfx_bee', 'sfx_snow', 'sfx_roar',
    'sfx_mech_on', 'sfx_mech_off', 'sfx_missile', 'sfx_boom', 'sfx_laser',
    // v3.7 机甲三形态 / 翅膀模式专属音效
    'sfx_plane_start', 'sfx_tank_start', 'sfx_plane_fire', 'sfx_tank_fire',
    'sfx_wing_on', 'sfx_wing_off', 'sfx_wing_unlock', 'sfx_wind',
    // v3.8 六款翅膀各自的变身音（同素材不同音高）
    'sfx_wing_on_0', 'sfx_wing_on_1', 'sfx_wing_on_2',
    'sfx_wing_on_3', 'sfx_wing_on_4', 'sfx_wing_on_5',
  ];
  /** 游戏圈按钮当前显隐（null = 尚未同步过） */
  private clubVisible: boolean | null = null;

  /** 广告流程：上一帧状态 / 累计游玩秒数 */
  private adPrevState: GameState = 'loading';
  private playTime = 0;

  // 环境点缀
  private clouds: Array<{ node: Node; speed: number }> = [];
  private fx: FxParticle[] = [];
  private fxMeshes: Mesh[] = [];
  /** 粒子节点池：复用过期节点，避免高频 new/destroy 带来 GC 卡顿 */
  private fxPool: Node[] = [];
  private static readonly FX_POOL_MAX = 80;
  /** v2.0 远程弹道系统 */
  private projectiles!: ProjectileSystem;
  /** v2.0 命中飘字（世界坐标 + 剩余寿命） */
  private readonly dmgTexts: Array<{ x: number; y: number; z: number; t: number; n: number; crit: boolean }> = [];
  /** 伤害合并：同一只怪 0.15s 内的连续命中合并成一个数字，长按连击时不再飘字刷屏 */
  private dmgMergeRef: { x: number; y: number; z: number; t: number; n: number; crit: boolean } | null = null;
  private dmgMergeMob: object | null = null;
  private dmgMergeT = 0;
  /** 按品质色缓存的粒子网格（换装 / 开箱） */
  private readonly fxColorMeshes: Record<string, Mesh> = {};
  private animalT = 5;
  /** v2.2 野外主动动物刷新计时 */
  private wildT = 20;

  // ---------------- v2.3 地图系统 ----------------
  /** 地图解锁进度与选中态（dogcat_map_v1） */
  private mapSave: MapSave = {
    selected: 'grassland',
    chests: { grassland: 0, desert: 0, snow: 0 },
    adUnlocked: { grassland: true, desert: false, snow: false },
  };
  /** 主页地图选择面板开关 */
  private mapPanelOpen = false;
  /** 玩家灼烧 DOT（灼烧词缀怪命中附加） */
  private burnT = 0;
  private burnDps = 0;
  private burnAcc = 0;
  /** 斗兽场最高波次存档（10 波一档 checkpoint） */
  private static readonly ARENA_STORAGE_KEY = 'dogcat_arena_v1';

  private fps = 60;
  /** 粒子预算系数：低帧降载时降到 0.45，恢复后回到 1 */
  private fxBudget = 1;
  /** 低帧率自动降载标记：低端机减少尾焰粒子，缓解卡顿 */
  private lowFps = false;
  private lowFpsT = 0;
  private highFpsT = 0;
  private lowFxToggle = false;
  private fpsAccum = 0;
  private fpsFrames = 0;
  /** 平滑后的单帧耗时（ms），性能面板显示用 */
  private frameMs = 16.7;
  /** 上一帧时间步长（供 HUD 阶段做插值动画使用） */
  private lastDt = 0.016;
  /** 性能监控面板开关（暂停面板切换，存档记忆） */
  private showPerf = false;
  /** HUD 重绘节流：Graphics + Label 全量重绘较耗时，限制到 30fps 降低 CPU 压力 */
  private hudAccum = 0;
  private static readonly HUD_INTERVAL = 1 / 30;
  /** 低帧率下 HUD 进一步降到约 24fps */
  private static readonly HUD_INTERVAL_LOW = 1 / 24;
  /** 渲染分辨率上限（设备像素倍率）：普通 1.6x，低帧率降到 1.2x */
  private static readonly RENDER_CAP = 1.6;
  private static readonly RENDER_CAP_LOW = 1.2;
  /** 设备真实像素倍率（首次应用上限前记录，用于计算/还原） */
  private nativeDpr = 0;
  /** 当前已生效的渲染像素倍率（0 表示尚未应用） */
  private renderCap = 0;

  private lastW = 0;
  private lastH = 0;
  /** v3.6 新手出生点：草原南侧空旷处，pickSpawnPoint() 会按地形兜底调整 */
  private spawnX = 0.5;
  private spawnZ = 72.5;
  /** 新手保护期（秒）：期间不激活世界 BOSS、不刷野怪 */
  private safeT = 0;
  /** 新手引导：0 移动 1 采集 2 战斗 3 完成提示 */
  private tutStep = 0;
  private tutMoveT = 0;
  private tutBreaks = 0;
  private tutFinishT = 0;
  private tutDone = false;
  private tutLastX = 0;
  private tutLastZ = 0;
  /** 命中顿帧剩余时间（秒）：命中瞬间把世界推进压慢，打完自动回弹 */
  private hitStopT = 0;
  /** v4.1 准星命中反馈：剩余时间与是否暴击（HUD 画斜十字） */
  private hitMarkT = 0;
  private hitMarkCrit = false;
  /** 连杀：当前连杀数 / 连杀保持倒计时 / 本局最高连杀 / 历史最高 */
  private comboN = 0;
  private comboT = 0;
  private comboBest = 0;
  private comboBestEver = 0;
  /** 受击来源方向（相对相机正前方弧度）与边缘指示剩余时间 */
  private hurtDirA = 0;
  private hurtDirT = 0;
  /** 最近一次受击的伤害值（边缘弧旁显示）与显示剩余时间 */
  private hurtVal = 0;
  private hurtValT = 0;
  /** v4.0 致命伤害来源名称（失败/死亡页展示），空串表示未知 */
  private lastHurtBy = '';
  /** v4.0 三段连击：连续近战命中次数与断连计时 */
  private meleeChain = 0;
  private meleeChainT = 0;
  /** v4.2 受击强度 0~1（本次伤害占最大生命比例，HUD 红闪/白边分级用） */
  private hurtPower = 0.5;
  /** v4.2 武器强化粒子：槽位 1~7 / 剩余时间 / 强化等级 */
  private enhanceFxSlot = 0;
  private enhanceFxT = 0;
  private enhanceFxBonus = 0;
  /** v4.2 连杀中断提示：断掉的连杀数 / 剩余时间 */
  private comboBreakN = 0;
  private comboBreakT = 0;
  /** v4.2 本局开始时的金币数（金币面板「本局 +N」用） */
  private coinsRunStart = 0;
  /** v4.0 消耗品格冷却（秒，4 格并行），防止紧张时连点浪费药水 */
  private consCds: number[] = [0, 0, 0, 0];
  /** 摇杆推满持续时间：超过 0.8s 自动进入冲刺 */
  private joyFullT = 0;
  private joySprint = false;
  /** 视角切换插值（0 = 第一人称，1 = 第三人称），0.18s 过渡 */
  private viewBlend = 0;
  /** 上一帧是否在地面（落地尘土用） */
  private prevOnGround = true;
  /** 本局存活时长（秒）/ 本波击杀数 / 本波结算浮层 */
  private runT = 0;
  private waveKills = 0;
  /** v4.4 本波怪物总数：清场判定改用「本波击杀数达到总数」，不再依赖场上存活数 */
  private waveTotal = 0;
  private waveSettleT = 0;
  private waveSettle = { wave: 0, kills: 0, used: 0, prev: 0 };
  /** v4.0 上一波清场耗时（秒），用于结算浮层对比 */
  private lastWaveUsed = 0;
  /** v4.0 失败页长按重开：按住时长与按住状态 */
  private failHoldT = 0;
  private failHolding = false;
  /** v4.0 BOSS 出场镜头推近剩余时间（2.2s 内相机拉近 + 视野收窄） */
  private bossCamT = 0;
  /** 大 BOSS 波预警只提示一次 */
  private bossWarned = false;
  /** 出生点 Y 按当地地面动态计算（广场内为石台 24，广场外为自然地形） */
  private get spawnY(): number {
    const gy = this.world ? this.world.findGroundY(this.spawnX, this.spawnZ) : -1;
    return (gy > 0 ? gy : ARENA_GROUND_Y) + 1.02;
  }

  /** 新手出生点：优先草原南侧空旷处（远离广场 BOSS 群），地形不可用则依次回退 */
  private pickSpawnPoint(): void {
    if (!this.world) return;
    const spots = [
      { x: 0.5, z: 72.5 },
      { x: -24.5, z: 70.5 },
      { x: 26.5, z: 70.5 },
      { x: 0.5, z: 96.5 },
      { x: 0.5, z: 56.5 },
      { x: 0.5, z: 27.5 },
    ];
    for (const s of spots) {
      const gy = this.world.findGroundY(s.x, s.z);
      if (gy > SEA_LEVEL + 1) {
        this.spawnX = s.x;
        this.spawnZ = s.z;
        return;
      }
    }
  }

  /** 新手引导：读档（完成过就不再出现） */
  private loadTutorial(): void {
    try { this.tutDone = sys.localStorage.getItem('dogcat_tutorial_v1') === '1'; } catch { this.tutDone = false; }
  }

  /** 新手引导：开始一局（未完成则从第 ① 步重来） */
  private resetTutorial(): void {
    if (this.tutDone) return;
    this.tutStep = 0;
    this.tutMoveT = 0;
    this.tutBreaks = 0;
    this.tutFinishT = 0;
    this.tutLastX = this.player.pos.x;
    this.tutLastZ = this.player.pos.z;
  }

  /** 新手引导：击杀推进 */
  private tutOnKill(): void {
    if (this.tutDone || this.tutStep !== 2) return;
    this.tutStep = 3;
    this.tutFinishT = 6;
  }

  /** 新手引导：每帧推进（移动计时 / 完成倒计时） */
  private updateTutorial(d: number): void {
    if (this.tutDone) return;
    if (this.tutStep === 0) {
      const dx = this.player.pos.x - this.tutLastX;
      const dz = this.player.pos.z - this.tutLastZ;
      if (dx * dx + dz * dz > 0.0004) this.tutMoveT += d;
      this.tutLastX = this.player.pos.x;
      this.tutLastZ = this.player.pos.z;
      if (this.tutMoveT >= 6) this.tutStep = 1;
    } else if (this.tutStep === 3) {
      this.tutFinishT -= d;
      if (this.tutFinishT <= 0) {
        this.tutDone = true;
        try { sys.localStorage.setItem('dogcat_tutorial_v1', '1'); } catch { /* 忽略 */ }
        this.pushToast('新手引导完成 · 去探索吧！', '#7BE38A');
      }
    }
  }

  /** 新手引导文案（HUD 顶部提示条） */
  private tutorialText(): string {
    if (this.tutDone) return '寻找宝箱 · 击败怪物守住战利品';
    switch (this.tutStep) {
      case 0: return `新手引导 ① 用左侧摇杆移动 ${Math.min(6, Math.floor(this.tutMoveT))}/6 秒`;
      case 1: return `新手引导 ② 点「破坏」采集方块 ${this.tutBreaks}/3`;
      case 2: return '新手引导 ③ 靠近怪物后点「攻」击败 1 只';
      default: return '新手引导完成 · 按右侧「机甲」按钮变身试试';
    }
  }

  private readonly tmpDir = new Vec3();
  private readonly tmpLook = new Vec3();
  private readonly tmpUiWorld = new Vec3();
  private readonly tmpUiPos = new Vec3();

  /**
   * 渲染分辨率上限：引擎默认按 min(设备DPR, 2) 渲染，高 DPR 手机填充压力大。
   * 做法是临时把有效的设备像素比压到上限（普通 1.6x，低帧率 1.2x），再让引擎按新的
   * 物理像素重建画布/交换链；设计分辨率与可见区域不变，所以 HUD 布局和点击坐标不受影响。
   * 仅在浏览器端生效（微信小游戏等平台的画布尺寸由平台托管，跳过）。
   */
  private applyRenderResolution(low: boolean): void {
    try {
      const pf = sys.platform;
      if (pf !== sys.Platform.MOBILE_BROWSER && pf !== sys.Platform.DESKTOP_BROWSER) return;
      if (typeof window === 'undefined' || !window) return;
      // 记录设备真实 DPR（必须在第一次覆盖之前取，之后 window.devicePixelRatio 已被拦截）
      if (!this.nativeDpr) this.nativeDpr = window.devicePixelRatio || 1;
      const cap = Math.min(this.nativeDpr, low ? GameRoot.RENDER_CAP_LOW : GameRoot.RENDER_CAP);
      // 已经处于该倍率时直接返回，避免重复重建画布造成卡顿
      if (Math.abs(cap - this.renderCap) < 0.01) return;

      Object.defineProperty(window, 'devicePixelRatio', { get: () => cap, configurable: true });

      // 引擎按 devicePixelRatio 实时计算物理尺寸，这里让它立即重算画布与视口
      const v = view as unknown as { _updateAdaptResult?: (w: number, h: number, s?: number) => void };
      if (!v._updateAdaptResult) return;
      this.renderCap = cap;
      const ws = screen.windowSize;
      v._updateAdaptResult(ws.width, ws.height, 1);
    } catch (e) { /* 平台不支持动态分辨率时保持默认 */ }
  }

  onLoad(): void {
    view.setDesignResolutionSize(DESIGN_W, DESIGN_H, ResolutionPolicy.FIXED_WIDTH);
    this.applyRenderResolution(false);
  }

  start(): void {
    profiler.hideStats(); // 关闭 FPS 性能调试面板
    this.mapSave = loadMapSave();
    // v2.3.1 回退单一地图：忽略存档选中项，固定使用草原
    this.mapSave.selected = 'grassland';
    this.setupCameras();
    this.setupEnvironment();
    this.setupWorld();
    this.setupHud();
    this.bindInput();
    this.buildPlayerModel();
    this.buildViewModel();
    this.updateHandModel();
    this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    this.loadSkinUnlocks();
    this.loadWingUnlocks();
    this.loadCoins();
    this.applyMapEnv();
    this.blockName = BlockNames[HOTBAR_BLOCKS[2]]; // STONE
    (globalThis as any).__game = this;
    this.detectSafeArea();
    this.setupAudio();
    initGameClub();
    // 微信分享：开启右上角菜单的转发与朋友圈，并注册动态分享卡片
    initShare(() => ({
      title: `像素荒野寻宝｜已推进到第 ${Math.max(1, this.wave)} 波，击杀 ${this.kills}，来挑战巨龙与泰坦`,
      query: 'from=share',
    }));
    // 预热激励 / 插屏 / 原生模板广告，降低首次点击与菜单展示的等待
    preloadAds();

    // 异步加载怪物脸部贴图（resources/mobface/*.png），完成后给场上生物补贴
    // 注意：loadDir 返回的 ImageAsset.name 为空，故按名称逐个加载
    const FACE_NAMES: MobKind[] = ['zombie', 'skeleton', 'boss', 'creeper', 'spider', 'slime'];
    let faceLoaded = 0;
    for (const name of FACE_NAMES) {
      resources.load(`mobface/${name}`, ImageAsset, (err, img) => {
        faceLoaded++;
        if (!err && img) {
          const tex = new Texture2D();
          tex.image = img;
          tex.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
          FACE_TEXTURES.set(name, tex);
        }
        if (faceLoaded >= FACE_NAMES.length) {
          for (const m of this.mobs.mobs) m.attachFace();
        }
      });
    }
  }

  onDestroy(): void {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
    input.off(Input.EventType.TOUCH_START, this.onTouchStart, this);
    input.off(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
    input.off(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    input.off(Input.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
    input.off(Input.EventType.MOUSE_DOWN, this.onMouseDown, this);
    input.off(Input.EventType.MOUSE_MOVE, this.onMouseMove, this);
    input.off(Input.EventType.MOUSE_UP, this.onMouseUp, this);
    input.off(Input.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
    // 释放广告实例与待展示定时器，避免泄漏
    disposeAds();
  }

  // ---------------- 音频 ----------------
  private setupAudio(): void {
    this.musicSrc = this.node.addComponent(AudioSource);
    this.ambSrc = this.node.addComponent(AudioSource);
    this.sfxSrc = this.node.addComponent(AudioSource);
    this.musicSrc.loop = false;
    this.ambSrc.loop = true;
    this.ambSrc.volume = 0.3;
    this.loadAudioSettings();
    try { this.showPerf = sys.localStorage.getItem('dogcat_perf_v1') === '1'; } catch { /* 忽略 */ }
    this.applyMusicVolume();
    // 一首播完自动切列表下一首（单曲列表即单曲循环效果）
    this.musicSrc.node.on(AudioSource.EventType.ENDED, () => {
      this.bgmIdx++;
      this.playBgmCurrent();
    });
    // 高频短音效留在主包：保证开局与分包下载期间也有打击手感
    for (const n of GameRoot.HOT_SFX) {
      resources.load(`audio/${n}`, AudioClip, (err, clip) => {
        if (err || !clip) return;
        this.clips[n] = clip;
      });
    }
    // 其余音效 + BGM 统一在分包 subpkg_audio（控制主包 ≤4MB）
    this.loadAudioBundle(0);
  }

  /** 加载音频分包：失败告警并重试一次，避免静默无声 */
  private loadAudioBundle(attempt: number): void {
    assetManager.loadBundle(GameRoot.BGM_BUNDLE, (err, bundle) => {
      if (err || !bundle) {
        console.warn('[audio] 分包加载失败', GameRoot.BGM_BUNDLE, err);
        if (attempt < 1 && this.node && this.node.isValid) {
          setTimeout(() => {
            if (this.node && this.node.isValid) this.loadAudioBundle(attempt + 1);
          }, 1500);
        } else {
          console.warn('[audio] 分包重试失败，本局缺少分包音效');
        }
        return;
      }
      const names = [...GameRoot.BUNDLE_SFX, ...GameRoot.BGM_NAMES];
      // 先整目录预下载（一次批处理），再逐个 load（命中缓存，几乎无耗时）
      bundle.preloadDir('audio', AudioClip, (perr) => {
        if (perr) console.warn('[audio] preloadDir 失败，改为逐个加载', perr);
        for (const n of names) {
          bundle.load(`audio/${n}`, AudioClip, (e, clip) => {
            if (e || !clip) return;
            this.clips[n] = clip;
            // 资源晚到时补播当前 BGM
            if (!this.musicSrc.playing && this.musicOn) this.playBgmCurrent();
          });
        }
      });
    });
  }

  /** 当前场景应有的 BGM 播放列表 */
  private desiredPlaylist(): string[] {
    if (this.state === 'playing') {
      return this.mode === 'arena' ? ['bgm_battle', 'bgm_game'] : ['bgm_game', 'bgm_explore'];
    }
    return ['bgm_menu'];
  }

  /** 播放列表中当前曲目（musicOn 关闭时保持静音） */
  private playBgmCurrent(): void {
    if (!this.musicOn) {
      if (this.musicSrc.playing) this.musicSrc.stop();
      return;
    }
    const list = this.desiredPlaylist();
    const c = this.clips[list[this.bgmIdx % list.length]];
    if (!c) return;
    if (this.musicSrc.clip !== c) this.musicSrc.clip = c;
    this.musicSrc.volume = 0.35 * this.musicVol;
    this.musicSrc.play();
  }

  /** 音乐开关（HUD 按钮 / 暂停面板共用），环境音同步开关；短音效由独立的「音效」开关控制 */
  toggleMusic(): void {
    this.musicOn = !this.musicOn;
    if (!this.musicOn) {
      if (this.musicSrc.playing) this.musicSrc.stop();
      if (this.ambSrc.playing) this.ambSrc.stop();
    } else {
      this.playBgmCurrent();
      if (this.state === 'playing') this.playAmbient();
    }
    this.saveAudioSettings();
  }

  /** v4.0 音效开关（与音乐分轨）：只掐短音效，BGM / 环境音仍按音乐开关走 */
  toggleSfx(): void {
    this.sfxOn = !this.sfxOn;
    if (!this.sfxOn) {
      this.sfxSrc.stop();
      this.sfxSrc.volume = 0;
    } else {
      this.sfxSrc.volume = 1;
    }
    this.saveAudioSettings();
  }
  getSfxOn(): boolean { return this.sfxOn; }

  /** 音乐音量 0~1（暂停面板滑条调用） */
  setMusicVol(v: number): void {
    this.musicVol = Math.max(0, Math.min(1, v));
    this.applyMusicVolume();
    this.saveAudioSettings();
  }
  getMusicOn(): boolean { return this.musicOn; }
  getMusicVol(): number { return this.musicVol; }
  private applyMusicVolume(): void {
    this.musicSrc.volume = 0.35 * this.musicVol;
  }
  private loadAudioSettings(): void {
    try {
      const raw = sys.localStorage.getItem(GameRoot.AUDIO_STORAGE_KEY);
      if (raw) {
        const j = JSON.parse(raw);
        if (typeof j.on === 'boolean') this.musicOn = j.on;
        if (typeof j.vol === 'number') this.musicVol = Math.max(0, Math.min(1, j.vol));
        if (typeof j.sfx === 'boolean') this.sfxOn = j.sfx;
      }
    } catch { /* 存档损坏时忽略，用默认值 */ }
  }
  private saveAudioSettings(): void {
    try {
      sys.localStorage.setItem(GameRoot.AUDIO_STORAGE_KEY, JSON.stringify({ on: this.musicOn, vol: this.musicVol, sfx: this.sfxOn }));
    } catch { /* 存储失败不影响游戏 */ }
  }

  private playAmbient(): void {
    // 环境音跟随音乐开关：关闭音乐时不再播放
    if (!this.musicOn) return;
    const c = this.clips['ambient'];
    if (!c) return;
    if (this.ambSrc.clip !== c) this.ambSrc.clip = c;
    if (!this.ambSrc.playing) this.ambSrc.play();
  }

  private playSfx(name: string, vol = 1): void {
    // 音效与音乐分轨：只受「音效」开关控制；音乐开关仍管 BGM 与环境音
    if (!this.sfxOn) return;
    const c = this.clips[name];
    if (c) this.sfxSrc.playOneShot(c, vol);
  }

  /** v2.5 新怪物专属音效（攻击 / 死亡共用，音量区分） */
  private mobSfxName(kind: string): string | null {
    if (kind === 'iron_golem') return 'sfx_golem';
    if (kind === 'bee') return 'sfx_bee';
    if (kind === 'snow_golem') return 'sfx_snow';
    // v2.6 恐龙系统一使用低沉吼叫
    if (kind === 'triceratops' || kind === 'raptor' || kind === 'ptera') return 'sfx_roar';
    return null;
  }

  /** 广告流程：结算 / 返回主页时延迟弹插屏；主页展示原生模板广告 */
  private updateAdFlow(d: number): void {
    if (this.state === 'playing') this.playTime += d;

    const prev = this.adPrevState;
    if (this.state !== prev) {
      this.adPrevState = this.state;
      // 对局结算（死亡 / 超时失败）与返回主页时延迟弹插屏；
      // 若玩家先点了激励视频复活，Ad 模块的 busy 互斥会自动跳过插屏
      const settled = this.state === 'dead' || this.state === 'fail';
      const home = this.state === 'menu' && prev !== 'menu' && prev !== 'loading';
      if (settled || home) {
        showInterstitialLater(this.playTime, 1800,
          () => this.state === 'dead' || this.state === 'fail' || this.state === 'menu');
      }
    }

    // 原生模板广告仅在主页菜单展示，进入战斗立即隐藏
    setNativeAdVisible(this.state === 'menu');
  }

  /** 场景/模式切换时自动切换 BGM 列表与环境音 */
  private updateAudioState(): void {
    let ctx = this.bgmCtx;
    if (this.state === 'playing') ctx = 'play:' + this.mode;
    else if (this.state === 'menu' || this.state === 'loading') ctx = 'menu';
    if (ctx !== this.bgmCtx) {
      this.bgmCtx = ctx;
      this.bgmIdx = 0;
      this.playBgmCurrent();
    }
    if (this.state === 'playing') {
      this.playAmbient();
    } else if (this.state === 'menu' || this.state === 'loading') {
      if (this.ambSrc.playing) this.ambSrc.stop();
    }
  }

  /** 顶部安全区：引擎安全区 + 微信胶囊按钮取较大值，微信平台再额外下移留白；浏览器为 0 */
  private detectSafeArea(): void {
    let top = 0;
    let left = 0;
    // 引擎安全区（设计分辨率坐标系，与 HUD 虚拟坐标一致，浏览器返回全屏即 0）
    try {
      const r = view.getSafeAreaRect();
      const dh = view.getDesignResolutionSize().height;
      if (r) {
        top = Math.max(top, dh - (r.y + r.height));
        left = Math.max(left, r.x);
      }
    } catch { /* ignore */ }
    // 微信胶囊按钮悬浮在游戏之上（不属于安全区），需要额外读取避让
    try {
      const wxObj = (globalThis as any).wx;
      if (wxObj) {
        const vis = view.getVisibleSize();
        const landscape = vis.width > vis.height;
        // 横屏 iOS：引擎安全区常返回 0，但灵动岛/刘海就压在左边缘，保守留白避让
        if (landscape && left <= 0) {
          try {
            const i0 = wxObj.getWindowInfo
              ? wxObj.getWindowInfo()
              : (wxObj.getSystemInfoSync ? wxObj.getSystemInfoSync() : null);
            if (i0 && /iOS|iPhone|iPad/i.test(String(i0.system || ''))) left = 50;
          } catch { /* ignore */ }
        }
        if (wxObj.getMenuButtonBoundingClientRect && !landscape) {
          const menu = wxObj.getMenuButtonBoundingClientRect();
          const info = wxObj.getWindowInfo
            ? wxObj.getWindowInfo()
            : (wxObj.getSystemInfoSync ? wxObj.getSystemInfoSync() : null);
          if (menu && menu.bottom && info && info.screenWidth) {
            top = Math.max(top, (menu.bottom + 4) * (DESIGN_W / info.screenWidth));
          }
        }
        // 竖屏：至少避开状态栏（72u 保底），并额外下移留白
        // 横屏：胶囊在右上角，HUD 顶部行本身留了 52u，不能再叠加竖屏状态栏高度，
        //       否则血条/波次面板/功能键会被整体压到画面中部（并压住宝剑按钮）
        if (!landscape) top = Math.max(top, 72) + 16;
      }
    } catch { /* ignore */ }
    this.safeTopU = Math.round(top);
    this.safeLeftU = Math.round(left);
    console.log('[HUD] safeTopU =', this.safeTopU, 'safeLeftU =', this.safeLeftU);
  }

  // ---------------- 场景搭建 ----------------
  private setupCameras(): void {
    const uiCam = this.node.getChildByName('Camera')?.getComponent(Camera);
    if (uiCam) {
      uiCam.priority = 100;
      uiCam.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
      uiCam.visibility = Layers.Enum.UI_2D;
    }

    const sceneRoot = director.getScene()!;
    this.camNode = new Node('VoxelCamera');
    this.camNode.parent = sceneRoot;
    this.cam = this.camNode.addComponent(Camera);
    this.cam.projection = Camera.ProjectionType.PERSPECTIVE;
    this.cam.fov = 85;
    this.cam.near = 0.05;
    this.cam.far = 220;
    this.cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    this.cam.clearColor = SKY;
    this.cam.visibility = Layers.Enum.DEFAULT;
    this.cam.priority = 0;
  }

  private setupEnvironment(): void {
    const scene = director.getScene()!;
    const fog = scene.globals.fog;
    fog.enabled = true;
    fog.type = FogInfo.FogType.LINEAR;
    fog.fogColor = new Color(SKY.r, SKY.g, SKY.b, 255);
    fog.fogStart = 28;
    fog.fogEnd = 74;
    fog.accurate = true;

    this.applyCameraLook(new Vec3(0, 25, 0), new Vec3(0.6, 24.4, 13.5));
  }

  /** 第三人称玩家模型（方块人）：皮肤配色 + 右臂独立挥砍 + 持械挂点 */
  private buildPlayerModel(): void {
    const sceneRoot = director.getScene()!;
    const node = new Node('PlayerModel');
    node.parent = sceneRoot;

    const preset = SKIN_PRESETS[Math.min(this.skinIndex, SKIN_PRESETS.length - 1)];
    const skinIdx = Math.min(this.skinIndex, SKIN_PRESETS.length - 1);
    const skin = preset.skin;
    const shirt = preset.shirt;
    const pants = preset.pants;
    const shoes = preset.shoes;
    const accent = preset.accent;

    const boxes: BoxDef[] = [
      { x: -0.28, y: 0.75, z: -0.15, w: 0.56, h: 0.72, d: 0.3, color: shirt },
      { x: -0.25, y: 1.47, z: -0.25, w: 0.5, h: 0.5, d: 0.5, color: skin },
      { x: -0.26, y: 1.9, z: -0.26, w: 0.52, h: 0.1, d: 0.52, color: '#3E2723' },
    ];
    // 脸部贴片：正反两面各一层 0.008 厚的薄片
    const face: Array<{ x: number; y: number; w: number; h: number; color: string }> = [
      { x: -0.155, y: 1.66, w: 0.095, h: 0.1, color: '#2B1B12' },
      { x: 0.06, y: 1.66, w: 0.095, h: 0.1, color: '#2B1B12' },
      { x: -0.14, y: 1.72, w: 0.035, h: 0.035, color: '#FFFFFF' },
      { x: 0.075, y: 1.72, w: 0.035, h: 0.035, color: '#FFFFFF' },
      { x: -0.175, y: 1.782, w: 0.115, h: 0.028, color: '#5D4037' },
      { x: 0.06, y: 1.782, w: 0.115, h: 0.028, color: '#5D4037' },
      { x: -0.07, y: 1.535, w: 0.14, h: 0.036, color: '#7B3F32' },
      { x: -0.118, y: 1.566, w: 0.05, h: 0.03, color: '#7B3F32' },
      { x: 0.068, y: 1.566, w: 0.05, h: 0.03, color: '#7B3F32' },
    ];
    for (const z of [-0.258, 0.25]) {
      for (const f of face) boxes.push({ ...f, z, d: 0.008 });
    }

    // v2.7 人物装备层：肩甲 / 腰带扣 / 胸口纹章 / 护膝 / 靴口（全部使用皮肤强调色）
    boxes.push(
      { x: -0.5, y: 1.34, z: -0.17, w: 0.2, h: 0.15, d: 0.34, color: accent },
      { x: 0.3, y: 1.34, z: -0.17, w: 0.2, h: 0.15, d: 0.34, color: accent },
      { x: -0.29, y: 0.7, z: -0.16, w: 0.58, h: 0.08, d: 0.33, color: '#4E342E' },
      { x: -0.08, y: 0.69, z: -0.18, w: 0.16, h: 0.1, d: 0.34, color: accent },
      { x: -0.1, y: 1.02, z: -0.155, w: 0.2, h: 0.2, d: 0.32, color: accent },
      { x: -0.01, y: 1.02, z: -0.16, w: 0.02, h: 0.12, d: 0.33, color: '#FFFFFF' },
      { x: -0.27, y: 0.3, z: -0.145, w: 0.22, h: 0.08, d: 0.3, color: accent },
      { x: 0.05, y: 0.3, z: -0.145, w: 0.22, h: 0.08, d: 0.3, color: accent },
      { x: -0.27, y: 0.1, z: -0.15, w: 0.26, h: 0.06, d: 0.3, color: accent },
      { x: 0.01, y: 0.1, z: -0.15, w: 0.26, h: 0.06, d: 0.3, color: accent },
    );
    // 各皮肤专属轮廓：黄金骑士冠饰 / 铂金头环 / 钻石晶刺 / 传说披风王冠
    if (skinIdx === 2) {
      boxes.push(
        { x: -0.04, y: 1.96, z: -0.24, w: 0.08, h: 0.16, d: 0.48, color: '#FFD54F' },
        { x: -0.26, y: 2.02, z: -0.06, w: 0.52, h: 0.06, d: 0.12, color: '#FFE082' },
      );
    } else if (skinIdx === 3) {
      boxes.push(
        { x: -0.27, y: 1.92, z: -0.27, w: 0.54, h: 0.05, d: 0.54, color: '#BFE9F2' },
        { x: -0.03, y: 1.9, z: -0.3, w: 0.06, h: 0.22, d: 0.06, color: '#E1F5FE' },
      );
    } else if (skinIdx === 4) {
      boxes.push(
        { x: -0.56, y: 1.4, z: -0.12, w: 0.1, h: 0.26, d: 0.1, color: '#9FDCFF' },
        { x: 0.46, y: 1.4, z: -0.12, w: 0.1, h: 0.26, d: 0.1, color: '#9FDCFF' },
        { x: -0.06, y: 1.8, z: -0.26, w: 0.12, h: 0.1, d: 0.06, color: '#E1F5FE' },
      );
    } else if (skinIdx === 5) {
      boxes.push(
        { x: -0.31, y: 0.42, z: 0.16, w: 0.62, h: 1.06, d: 0.06, color: '#4527A0' },
        { x: -0.31, y: 1.42, z: 0.16, w: 0.62, h: 0.1, d: 0.08, color: '#B388FF' },
        { x: -0.26, y: 1.97, z: -0.26, w: 0.52, h: 0.12, d: 0.52, color: '#FFD54F' },
        { x: -0.22, y: 2.06, z: -0.22, w: 0.1, h: 0.1, d: 0.1, color: '#FFF59D' },
        { x: -0.05, y: 2.06, z: -0.22, w: 0.1, h: 0.1, d: 0.1, color: '#FFF59D' },
        { x: 0.12, y: 2.06, z: -0.22, w: 0.1, h: 0.1, d: 0.1, color: '#FFF59D' },
      );
    }

    const mr = node.addComponent(MeshRenderer);
    mr.mesh = buildBoxesMesh(boxes);
    mr.setSharedMaterial(getVoxMaterial(), 0);

    // 右臂（肩关节）：持械 / 挥砍
    const arm = new Node('ArmR');
    arm.parent = node;
    arm.setPosition(0.36, 1.44, 0);
    const armMr = arm.addComponent(MeshRenderer);
    armMr.mesh = buildBoxesMesh([
      { x: -0.08, y: -0.66, z: -0.12, w: 0.16, h: 0.66, d: 0.24, color: shirt },
      { x: -0.08, y: -0.82, z: -0.12, w: 0.16, h: 0.16, d: 0.24, color: skin },
    ]);
    armMr.setSharedMaterial(getVoxMaterial(), 0);

    const hand = new Node('HandWeapon');
    hand.parent = arm;
    hand.setPosition(HAND_POS.x, HAND_POS.y, HAND_POS.z);
    hand.setRotationFromEuler(0, 0, 0);
    const hmr = hand.addComponent(MeshRenderer);
    hmr.mesh = buildBoxesMesh(fistBoxes());
    hmr.setSharedMaterial(getVoxMaterial(), 0);
    hand.setScale(0.85, 0.85, 0.85);

    // 左臂（肩关节）：原来左臂是身体静态网格的一部分，无法摆动；拆成独立关节与右臂对称
    const armLNode = new Node('ArmL');
    armLNode.parent = node;
    armLNode.setPosition(-0.36, 1.44, 0);
    const armLMr = armLNode.addComponent(MeshRenderer);
    armLMr.mesh = buildBoxesMesh([
      { x: -0.08, y: -0.66, z: -0.12, w: 0.16, h: 0.66, d: 0.24, color: shirt },
      { x: -0.08, y: -0.82, z: -0.12, w: 0.16, h: 0.16, d: 0.24, color: skin },
    ]);
    armLMr.setSharedMaterial(getVoxMaterial(), 0);

    // 双腿（髋关节）：独立节点，走路时前后分开摆动
    const buildLeg = (name: string, hipX: number): Node => {
      const leg = new Node(name);
      leg.parent = node;
      leg.setPosition(hipX, 0.75, 0);
      const legMr = leg.addComponent(MeshRenderer);
      legMr.mesh = buildBoxesMesh([
        { x: -0.12, y: -0.75, z: -0.13, w: 0.24, h: 0.75, d: 0.26, color: pants },
        { x: -0.12, y: -0.75, z: -0.14, w: 0.24, h: 0.12, d: 0.28, color: shoes },
      ]);
      legMr.setSharedMaterial(getVoxMaterial(), 0);
      return leg;
    };
    const legL = buildLeg('LegL', -0.14);
    const legR = buildLeg('LegR', 0.14);

    node.setPosition(this.spawnX, this.spawnY, this.spawnZ);
    node.active = false;
    this.playerNode = node;
    this.armR = arm;
    this.armL = armLNode;
    this.legL = legL;
    this.legR = legR;
    this.legInit = false;
    this.handNode = hand;
    this.handMr = hmr;
    this.handItemId = '';
  }
/** 第一人称手持模型（挂在相机下方，Minecraft 风格举在右前方，需高于底部快捷栏） */
  private buildViewModel(): void {
    const view = new Node('ViewModel');
    view.parent = this.camNode;
    view.setPosition(VM_POS.x, VM_POS.y, VM_POS.z);
    view.setRotationFromEuler(VM_ROT.x, VM_ROT.y, VM_ROT.z);
    const mr = view.addComponent(MeshRenderer);
    mr.mesh = buildBoxesMesh(fistBoxes());
    mr.setSharedMaterial(getVoxMaterial(), 0);
    view.setScale(VM_SCALE, VM_SCALE, VM_SCALE);
    this.viewModel = view;
    this.viewModelMr = mr;
  }

  /** 当前手持武器（背包选中槽）；空手返回 null */
  private get handItem(): BackpackItem | null {
    return this.selected > 0 ? this.backpack[this.selected - 1] : null;
  }

  /** 同步第一/第三人称手持模型（网格 + 第三人称持械朝向 + 缩放基准） */
  private updateHandModel(): void {
    const item = this.handItem;
    const id = item ? item.def.id : '';
    if (id !== this.handItemId) {
      this.handItemId = id;
      const mesh = buildBoxesMesh(item ? handBoxes(item.def) : fistBoxes());
      if (this.handMr) this.handMr.mesh = mesh;
      if (this.viewModelMr) this.viewModelMr.mesh = mesh;
      // 第三人称：挂点在手臂外侧，持械时刃身再向外倾 14°
      if (this.handNode) {
        const s = item ? 1.3 : 0.85;
        this.handNode.setPosition(item ? HAND_POS.x : 0.09, HAND_POS.y, HAND_POS.z);
        this.handNode.setRotationFromEuler(0, 0, item ? HAND_TILT : 0);
        this.handNode.setScale(s, s, s);
      }
      this.switchFxT = 0.15;
      this.applyWeaponModel();
    }
  }

  /** 异步载入 KayKit 武器预制体（从分包 subpkg_models 加载）；失败时保留方块模型 */
  private loadWeaponPrefab(model: string): void {
    if (this.weaponPrefabs.has(model) || this.weaponLoading.has(model)) return;
    this.weaponLoading.add(model);
    assetManager.loadBundle('subpkg_models', (err, bundle) => {
      if (err || !bundle) {
        this.weaponLoading.delete(model);
        console.warn('[weapon] 分包 subpkg_models 加载失败', err);
        return;
      }
      bundle.load(`kaykit/${model}/${model}`, Prefab, (lerr, prefab) => {
        this.weaponLoading.delete(model);
        if (lerr || !prefab) {
          console.warn('[weapon] 模型加载失败', model, lerr);
          return;
        }
        this.weaponPrefabs.set(model, prefab);
        this.applyWeaponModel();
      });
    });
  }

  /** 切换手持武器的 3D 模型：有模型则替换方块模型，否则回退 */
  private applyWeaponModel(): void {
    const item = this.handItem;
    const vis = item ? WEAPON_MODELS[weaponKind(item.def.id)] : undefined;
    const prefab = vis ? this.weaponPrefabs.get(vis.model) : undefined;
    let shown = false;
    if (vis && prefab && this.handNode && this.viewModel) {
      let pair = this.weaponModelNodes.get(vis.model);
      if (!pair) {
        pair = {
          third: this.spawnWeaponModel(prefab, this.handNode, vis, vis.scale),
          first: this.spawnWeaponModel(prefab, this.viewModel, vis, vis.firstScale ?? vis.scale),
        };
        this.weaponModelNodes.set(vis.model, pair);
      }
      for (const [key, p] of this.weaponModelNodes) {
        p.third.active = key === vis.model;
        p.first.active = key === vis.model;
      }
      shown = true;
    } else {
      for (const p of this.weaponModelNodes.values()) {
        p.third.active = false;
        p.first.active = false;
      }
      if (vis) this.loadWeaponPrefab(vis.model);
    }
    if (this.handMr) this.handMr.enabled = !shown;
    if (this.viewModelMr) this.viewModelMr.enabled = !shown;
  }

  /** 在第一/第三人称挂点生成武器模型 */
  private spawnWeaponModel(prefab: Prefab, parent: Node, vis: { rotX: number }, scale: number): Node {
    const node = instantiate(prefab);
    node.name = 'WeaponModel';
    node.parent = parent;
    node.setPosition(0, 0, 0);
    node.setRotationFromEuler(vis.rotX, 0, 0);
    node.setScale(scale, scale, scale);
    this.makeUnlit(node);
    return node;
  }

  /** glTF 默认 PBR 材质，本作场景无灯光，转为无光照材质保证可见 */
  private makeUnlit(root: Node): void {
    const renderers = root.getComponentsInChildren(MeshRenderer);
    for (const mr of renderers) {
      for (let i = 0; i < mr.materials.length; i++) {
        const src = mr.getMaterial(i);
        const tex = src ? (src.getProperty('albedoMap') as Texture2D | null) : null;
        const mat = new Material();
        mat.initialize({ effectName: 'builtin-unlit' });
        mat.setProperty('mainColor', Color.WHITE);
        if (tex) mat.setProperty('mainTexture', tex);
        mr.setMaterial(mat, i);
      }
    }
  }

  /** 换装特效：品质粒子 + 槽位白闪 */
  private switchWeaponFx(color: string): void {
    this.slotFlash = 0.2;
    this.playSfx('sfx_switch', 0.8);
    const p = this.handWorldPos();
    for (let i = 0; i < 12; i++) {
      this.spawnFxColor(p.x, p.y, p.z, color);
    }
  }

  /** 手部世界坐标（用于粒子起点） */
  private handWorldPos(): Vec3 {
    if (this.viewMode === 1 && this.playerNode) {
      return new Vec3(this.playerNode.position.x + 0.3, this.playerNode.position.y + 1.1, this.playerNode.position.z);
    }
    const dir = this.player.forward(this.tmpDir);
    return new Vec3(
      this.player.eyeX + dir.x * 0.8,
      this.player.eyeY - 0.25 + dir.y * 0.8,
      this.player.eyeZ + dir.z * 0.8,
    );
  }

  private setupWorld(): void {
    const sceneRoot = director.getScene()!;
    const worldNode = new Node('VoxelWorld');
    worldNode.parent = sceneRoot;
    worldNode.layer = Layers.Enum.DEFAULT;

    const distance = sys.isMobile ? 3 : 4;
    this.world = new World(worldNode, distance);
    this.world.mapDef = MAPS[this.mapSave.selected];
    this.player = new Player();
    this.player.speedMul = speedMul(this.upg.speed);

    const mobNode = new Node('Mobs');
    mobNode.parent = worldNode;
    this.mobs = new MobField(mobNode, this.world);
    this.projectiles = new ProjectileSystem(worldNode, this.world);

    const dropNode = new Node('Drops');
    dropNode.parent = worldNode;
    this.drops = new DropField(dropNode);

    const chestNode = new Node('Chests');
    chestNode.parent = worldNode;
    this.chests = new ChestField(chestNode);

    // 选中方块的高亮框
    this.highlight = new Node('Highlight');
    this.highlight.parent = worldNode;
    const mr = this.highlight.addComponent(MeshRenderer);
    mr.mesh = utils.createMesh(primitives.box({ width: 1, height: 1, length: 1 }));
    const mat = new Material();
    mat.initialize({ effectName: 'builtin-unlit', technique: 1 });
    mat.setProperty('mainTexture', createSolidTexture());
    mat.setProperty('mainColor', new Color(255, 255, 255, 105));
    mr.setSharedMaterial(mat, 0);
    this.highlight.setScale(1.02, 1.02, 1.02);
    this.highlight.active = false;

    this.setupSky(worldNode);
  }

  /** 太阳 + 漂浮云（画面优化） */
  private setupSky(parent: Node): void {
    const sun = new Node('Sun');
    sun.parent = parent;
    const sunMr = sun.addComponent(MeshRenderer);
    sunMr.mesh = buildBoxesMesh([{ x: -3, y: -3, z: -0.4, w: 6, h: 6, d: 0.8, color: '#FFE082' }]);
    sunMr.setSharedMaterial(getVoxMaterial(), 0);
    sun.setPosition(36, 58, -62);

    const cloudMat = getVoxGhostMaterial(190);
    for (let i = 0; i < 9; i++) {
      const w = 4 + Math.random() * 6;
      const d = 3 + Math.random() * 3;
      const node = new Node('Cloud');
      node.parent = parent;
      const cmr = node.addComponent(MeshRenderer);
      cmr.mesh = buildBoxesMesh([
        { x: -w / 2, y: 0, z: -d / 2, w, h: 0.9, d, color: '#FFFFFF' },
        { x: -w / 4, y: 0.9, z: -d / 4, w: w / 2, h: 0.6, d: d / 2, color: '#F5F8FF' },
      ]);
      cmr.setSharedMaterial(cloudMat, 0);
      node.setPosition((Math.random() - 0.5) * 140, 44 + Math.random() * 8, (Math.random() - 0.5) * 140);
      this.clouds.push({ node, speed: 0.5 + Math.random() * 0.5 });
    }

    // 粒子特效的三种共享小方块
    this.fxMeshes = ['#FFFFFF', '#FF8A3D', '#9E9E9E'].map((c) =>
      buildBoxesMesh([{ x: -0.09, y: -0.09, z: -0.09, w: 0.18, h: 0.18, d: 0.18, color: c }]));
  }

  private setupHud(): void {
    this.hudNode = new Node('HUD');
    this.hudNode.layer = Layers.Enum.UI_2D;
    this.hudNode.parent = this.node;
    this.hudNode.addComponent(UITransform).setAnchorPoint(0.5, 0.5);
    this.hudNode.setPosition(0, 0, 0);
    this.hud = new Hud(this.hudNode);
    this.loadHudIcons();
    this.relayout();
  }

  /** 异步载入 HUD 图标（freegameui CC0 PNG），完成后注入 Hud；不阻塞主流程 */
  private loadHudIcons(): void {
    if (!this.hud) return;
    const names = [
      'coin', 'sword', 'trophy', 'quest', 'calendar', 'chest', 'robot', 'skull', 'gift', 'heart',
      'helmet', 'armor', 'ring', 'tool', 'fire', 'ice', 'lightning', 'music', 'bag', 'pause',
      'map', 'close', 'potion', 'key', 'bell', 'scroll', 'eye',
    ];
    const frames: Record<string, SpriteFrame> = {};
    let left = names.length;
    for (const n of names) {
      resources.load(`ui/icons/${n}`, ImageAsset, (err, img) => {
        if (!err && img) {
          frames[n] = SpriteFrame.createWithImage(img);
        } else {
          console.warn('[icon] HUD 图标加载失败', n, err);
        }
        if (--left === 0 && this.hud) this.hud.setIconFrames(frames);
      });
    }
  }

  private relayout(): void {
    const vis = view.getVisibleSize();
    this.lastW = vis.width;
    this.lastH = vis.height;
    const ut = this.hudNode.getComponent(UITransform)!;
    ut.setContentSize(vis.width, vis.height);
    this.hudNode.setPosition(0, 0, 0);
    this.hud.setSize(vis.width, vis.height);
  }

  // ---------------- 输入 ----------------
  private bindInput(): void {
    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
    input.on(Input.EventType.TOUCH_START, this.onTouchStart, this);
    input.on(Input.EventType.TOUCH_MOVE, this.onTouchMove, this);
    input.on(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    input.on(Input.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
    input.on(Input.EventType.MOUSE_DOWN, this.onMouseDown, this);
    input.on(Input.EventType.MOUSE_MOVE, this.onMouseMove, this);
    input.on(Input.EventType.MOUSE_UP, this.onMouseUp, this);
    input.on(Input.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
  }

  private toVirtual(x: number, y: number): { x: number; y: number } {
    const ut = this.hudNode.getComponent(UITransform)!;
    const out = new Vec3();
    ut.convertToNodeSpaceAR(new Vec3(x, y, 0), out);
    const vis = view.getVisibleSize();
    return { x: out.x + vis.width / 2, y: vis.height / 2 - out.y };
  }

  private onKeyDown(e: EventKeyboard): void {
    const k = Number(e.keyCode);
    if (this.keys.has(k)) return;
    this.keys.add(k);

    if (this.overlay === 'ad') return;

    if (k === KEY.ESC) {
      if (this.overlay === 'character' || this.overlay === 'wing') this.overlay = 'none';
      else if (this.state === 'playing') this.state = 'paused';
      else if (this.state === 'paused') this.state = 'playing';
      return;
    }
    if (this.state === 'menu' && (k === KEY.SPACE || k === KEY.ENTER)) {
      this.beginPlay();
      return;
    }
    if (this.state !== 'playing' || this.overlay !== 'none') return;

    if (k === KEY.SPACE) this.jumpHeld = true;
    if (k === KEY.SHIFT) this.sprintHeld = true;
    if (k === KEY.R) this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    if (k === KEY.F || k === KEY.J) this.tryAttack();
    if (k === KEY.E) this.overlay = 'character';
    if (k >= 49 && k <= 56) this.selectSlot(k - 49);
    if (k === KEY.Q) this.useConsumable(0);
    if (k === KEY.T) this.useConsumable(1);
    if (k === KEY.Z) this.useConsumable(2);
    if (k === KEY.X) this.useConsumable(3);
  }

  private onKeyUp(e: EventKeyboard): void {
    const k = Number(e.keyCode);
    this.keys.delete(k);
    if (k === KEY.SPACE) this.jumpHeld = false;
    if (k === KEY.SHIFT) this.sprintHeld = false;
  }

  private onTouchStart(e: EventTouch): void {
    const p = e.getUILocation();
    const v = this.toVirtual(p.x, p.y);
    const id = e.getID() ?? -1;

    if (this.overlay === 'ad') return;
    // 换图过场期间屏蔽操作，避免误触
    if (this.mapSwitchT > 0) return;
    if (this.state !== 'playing' || this.overlay !== 'none') {
      // v4.0 失败页：按住任意位置累计 0.8s 快捷重开（抬手清零），给"再来一局"一个更快的入口
      if (this.state === 'fail' && this.overlay === 'none') {
        this.failHolding = true;
        this.failHoldT = 0;
      }
      this.uiPress(v.x, v.y, id);
      return;
    }

    const hit = this.hud.hitTest(v.x, v.y);
    if (hit === 'jump') {
      // 跳跃用独立的触摸 ID，不再抢占摇杆的 joyTouchId，避免前进+跳跃互相打断
      this.jumpHeld = true;
      this.jumpTouchId = id;
      return;
    }
    if (hit === 'attack') {
      // 记录按住状态：机甲形态下按住 0.45s 转激光
      this.attackTouchId = id;
      this.attackHoldT = 0;
      this.tryAttack();
      return;
    }
    if (hit === 'place') {
      // v4.0 按住连续放置：记录触摸 ID，松手停止
      this.placeHeld = true;
      this.placeTouchId = id;
      this.placeBlock();
      return;
    }
    if (hit === 'break') {
      this.breakBlock();
      return;
    }
    if (hit === 'pause') {
      this.state = 'paused';
      this.jumpHeld = false;
      return;
    }
    if (hit === 'char') {
      this.overlay = 'character';
      this.jumpHeld = false;
      return;
    }
    if (hit === 'bag') {
      this.overlay = 'bag';
      this.jumpHeld = false;
      return;
    }
    if (hit === 'view') {
      this.toggleViewMode();
      return;
    }
    if (hit === 'music') {
      // 右上角音乐开关按钮
      this.toggleMusic();
      return;
    }
    if (hit === 'shareFriend') {
      this.doShareFriend();
      return;
    }
    if (hit === 'shareTimeline') {
      this.showShareTimelineHint();
      return;
    }
    if (hit === 'sharePoster') {
      this.doSaveSharePoster();
      return;
    }
    if (hit === 'legend') {
      this.onLegendClick();
      return;
    }
    if (hit === 'mapBtn') {
      this.mapPanelOpen = true;
      this.jumpHeld = false;
      return;
    }
    if (hit === 'mapClose') {
      this.mapPanelOpen = false;
      return;
    }
    if (hit && hit.startsWith('mapCard')) {
      this.selectMapCard(Number(hit.slice(7)));
      return;
    }
    if (hit === 'challenge') {
      // 寻宝模式：点顶部「挑战斗兽场」进入斗兽场
      console.log('[TOUCH] challenge hit state=' + this.state + ' mode=' + this.mode);
      if (this.state === 'playing' && this.mode === 'treasure') {
        try { this.enterArena(); }
        catch (err) { console.error('[ARENA] enterArena error:', err); }
      }
      return;
    }
    if (hit === 'leaveArena') {
      // 自由时间离开斗兽场
      if (this.state === 'playing' && this.mode === 'arena' && this.freeT > 0) this.leaveArena();
      return;
    }
    if (hit === 'summonClone') {
      // 斗兽场：花金币召唤分身
      this.summonClone();
      return;
    }
    if (hit && hit.startsWith('cons')) {
      // 左侧 Q/T/Z/X 消耗品栏：触摸直接使用
      this.useConsumable(parseInt(hit.slice(4), 10));
      return;
    }
    if (hit === 'nextWave') {
      // 自由时间内手动进入下一波
      if (this.freeT > 0) this.nextWave();
      return;
    }
    if (hit && hit.startsWith('slot')) {
      this.selectSlot(parseInt(hit.slice(4), 10));
      return;
    }
    if (hit && hit.startsWith('ultAd')) {
      // 技能已就绪时，点在徽标上也算放技能（徽标只是叠在圆键边上的小角标）
      const idx = parseInt(hit.slice(5), 10);
      const st = this.ults[idx];
      if (st && (st.charge >= 100 || st.charges > 0)) { this.castUlt(idx); return; }
      // 技能键右下角广告徽标：看完解锁该技能 3 次
      this.openAd('ult', () => this.grantUltCharges(idx));
      return;
    }
    if (hit && hit.startsWith('ult')) {
      // 左下大招圆钮：释放技能
      this.castUlt(parseInt(hit.slice(3), 10));
      return;
    }
    if (hit === 'wingPanel') {
      this.openWingPanel();
      return;
    }
    if (hit === 'wingAd') {
      this.onWingAdClick();
      return;
    }
    if (hit === 'wing') {
      this.onWingClick();
      return;
    }
    if (hit === 'mechAd') {
      this.onMechAdClick();
      return;
    }
    if (hit === 'mech') {
      this.onMechClick();
      return;
    }
    if (hit === 'upgrade') {
      this.overlay = 'upgrade';
      this.jumpHeld = false;
      return;
    }
    if (hit === 'daily') {
      this.overlay = 'daily';
      this.jumpHeld = false;
      return;
    }
    if (hit === 'joy') {
      this.joyTouchId = id;
      this.updateJoystick(v.x, v.y);
      return;
    }

    this.lookTouchId = id;
    this.lookPrevX = v.x;
    this.lookPrevY = v.y;
  }

  private onTouchMove(e: EventTouch): void {
    const p = e.getUILocation();
    const v = this.toVirtual(p.x, p.y);
    const id = e.getID();

    if (id === this.volDragId && this.volDragId !== -1) {
      // 暂停面板音量滑条拖动
      this.applyVolFromX(v.x);
      return;
    }
    if (id === this.joyTouchId) {
      this.updateJoystick(v.x, v.y);
      return;
    }
    if (id === this.lookTouchId && this.state === 'playing' && this.overlay === 'none') {
      const dx = v.x - this.lookPrevX;
      const dy = v.y - this.lookPrevY;
      this.lookPrevX = v.x;
      this.lookPrevY = v.y;
      this.applyLook(dx, dy, 0.0052);
    }
  }

  private onTouchEnd(e: EventTouch): void {
    const id = e.getID();
    this.failHolding = false;
    this.failHoldT = 0;
    if (id === this.volDragId) this.volDragId = -1;
    if (id === this.jumpTouchId) {
      this.jumpTouchId = -1;
      this.jumpHeld = false;
    }
    if (id === this.placeTouchId) {
      this.placeTouchId = -1;
      this.placeHeld = false;
    }
    if (id === this.joyTouchId) {
      this.joyTouchId = -1;
      this.joyX = 0;
      this.joyY = 0;
    }
    if (id === this.attackTouchId) {
      this.attackTouchId = -1;
      this.attackHoldT = 0;
      this.laserOn = false;
    }
    if (id === this.lookTouchId) this.lookTouchId = -1;
  }

  private onMouseDown(e: EventMouse): void {
    const p = e.getUILocation();
    const v = this.toVirtual(p.x, p.y);

    if (this.overlay === 'ad') return;
    if (this.mapSwitchT > 0) return;
    if (this.state !== 'playing' || this.overlay !== 'none') {
      if (this.state === 'fail' && this.overlay === 'none') {
        this.failHolding = true;
        this.failHoldT = 0;
      }
      this.uiPress(v.x, v.y);
      return;
    }

    const hit = this.hud.hitTest(v.x, v.y);
    if (hit) {
      if (hit === 'place') { this.placeHeld = true; this.placeBlock(); }
      else if (hit === 'break') this.breakBlock();
      else if (hit === 'attack') this.tryAttack();
      else if (hit === 'pause') this.state = 'paused';
      else if (hit === 'char') this.overlay = 'character';
      else if (hit === 'bag') this.overlay = 'bag';
      else if (hit === 'jump') this.jumpHeld = true;
      else if (hit === 'view') this.toggleViewMode();
      else if (hit === 'music') this.toggleMusic();
      else if (hit === 'shareFriend') this.doShareFriend();
      else if (hit === 'shareTimeline') this.showShareTimelineHint();
      else if (hit === 'sharePoster') this.doSaveSharePoster();
      else if (hit === 'legend') this.onLegendClick();
      else if (hit === 'mechAd') this.onMechAdClick();
      else if (hit === 'mech') this.onMechClick();
      else if (hit === 'wingPanel') this.openWingPanel();
      else if (hit === 'wingAd') this.onWingAdClick();
      else if (hit === 'wing') this.onWingClick();
      else if (hit === 'mapBtn') this.mapPanelOpen = true;
      else if (hit === 'mapClose') this.mapPanelOpen = false;
      else if (hit.startsWith('mapCard')) this.selectMapCard(Number(hit.slice(7)));
      else if (hit === 'challenge') { if (this.state === 'playing' && this.mode === 'treasure') this.enterArena(); }
      else if (hit === 'leaveArena') { if (this.state === 'playing' && this.mode === 'arena' && this.freeT > 0) this.leaveArena(); }
      else if (hit === 'summonClone') this.summonClone();
      else if (hit === 'nextWave') { if (this.freeT > 0) this.nextWave(); }
      else if (hit.startsWith('cons')) this.useConsumable(parseInt(hit.slice(4), 10));
      else if (hit.startsWith('slot')) this.selectSlot(parseInt(hit.slice(4), 10));
      else if (hit.startsWith('ultAd')) this.openAd('ult', () => this.grantUltCharges(parseInt(hit.slice(5), 10)));
      else if (hit.startsWith('ult')) this.castUlt(parseInt(hit.slice(3), 10));
      return;
    }

    const button = e.getButton();
    if (button === 2) {
      this.breakBlock();
      return;
    }
    if (button === 0) {
      this.mouseDrag = true;
      this.mouseMoved = false;
      this.mouseStartX = v.x;
      this.mouseStartY = v.y;
      this.lookPrevX = v.x;
      this.lookPrevY = v.y;
    }
  }

  private onMouseMove(e: EventMouse): void {
    if (!this.mouseDrag || this.state !== 'playing' || this.overlay !== 'none') return;
    const p = e.getUILocation();
    const v = this.toVirtual(p.x, p.y);
    const dx = v.x - this.lookPrevX;
    const dy = v.y - this.lookPrevY;
    this.lookPrevX = v.x;
    this.lookPrevY = v.y;

    if (Math.abs(v.x - this.mouseStartX) + Math.abs(v.y - this.mouseStartY) > 6) this.mouseMoved = true;
    this.applyLook(dx, dy, 0.0042);
  }

  private onMouseUp(e: EventMouse): void {
    // v4.0 松开鼠标立即停止连续放置
    this.placeHeld = false;
    this.failHolding = false;
    this.failHoldT = 0;
    if (this.state === 'playing' && this.overlay === 'none' &&
        this.mouseDrag && !this.mouseMoved && e.getButton() === 0) {
      // 左键点按：优先攻击面前生物，否则放置方块
      if (!this.tryAttack()) this.placeBlock();
    }
    this.mouseDrag = false;
  }

  private onMouseWheel(e: EventMouse): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    const dir = e.getScrollY() > 0 ? 1 : -1;
    // 只在「石块 + 已有武器」的槽位之间循环
    const list: number[] = [0];
    for (let i = 0; i < this.backpack.length; i++) if (this.backpack[i]) list.push(i + 1);
    let idx = list.indexOf(this.selected);
    if (idx < 0) idx = 0;
    idx = (idx + dir + list.length) % list.length;
    this.selectSlot(list[idx]);
  }

  private applyLook(dx: number, dy: number, sens: number): void {
    this.player.yaw -= dx * sens;
    this.player.pitch += dy * sens * 0.9;
    const lim = 1.45;
    if (this.player.pitch > lim) this.player.pitch = lim;
    if (this.player.pitch < -lim) this.player.pitch = -lim;
  }

  private updateJoystick(x: number, y: number): void {
    const c = this.hud.joyCenter;
    const r = this.hud.joyR * 1.05;
    const dx = (x - c.x) / r;
    const dy = (y - c.y) / r;
    const len = Math.sqrt(dx * dx + dy * dy);
    // 死区 0.18：手指轻微抖动不会让角色乱走；死区外走 smoothstep 加速曲线
    // —— 轻推是慢速精确走位，推满才是全速冲刺，横屏小摇杆更好控
    const DEAD = 0.18;
    if (len <= DEAD) {
      this.joyX = 0;
      this.joyY = 0;
      return;
    }
    const k = Math.min(1, (len - DEAD) / (1 - DEAD));
    const mag = k * k * (3 - 2 * k);
    this.joyX = (dx / len) * mag;
    this.joyY = (dy / len) * mag;
  }

  /** 暂停面板音量滑条：由虚拟 x 坐标反推音量 */
  private applyVolFromX(x: number): void {
    const b = this.hud.volBar;
    if (b.w <= 0) return;
    this.setMusicVol((x - b.x) / b.w);
  }

  private uiPress(x: number, y: number, touchId = -1): void {
    const hit = this.hud.hitTest(x, y);
    if (!hit) return;
    // v4.2 点击波纹：命中任意 UI 都在点击处扩散一圈，点没点上有即时反馈
    this.hud.tapRipple(x, y);
    if (hit === 'startMech') this.beginPlay();
    else if (hit === 'startEndless') {
      // 无限挑战：直接开局并进入斗兽场（百波生存）
      this.beginPlay();
      this.enterArena();
    }
    else if (hit === 'mapBtn') {
      this.mapPanelOpen = true;
      return;
    } else if (hit === 'mapClose') {
      this.mapPanelOpen = false;
      return;
    } else if (hit.startsWith('mapCard')) {
      this.selectMapCard(Number(hit.slice(7)));
      return;
    }
    else if (hit === 'nextWave') {
      // 自由时间内手动进入下一波
      if (this.state === 'playing' && this.freeT > 0) this.nextWave();
      return;
    }
    else if (hit === 'resume') this.state = 'playing';
    else if (hit === 'perfToggle') {
      // 暂停面板：开关性能监控（真机调优化用），状态记忆
      this.showPerf = !this.showPerf;
      try { sys.localStorage.setItem('dogcat_perf_v1', this.showPerf ? '1' : '0'); } catch { /* 忽略 */ }
    }
    else if (hit === 'musT') {
      // 暂停面板：音乐开关
      this.toggleMusic();
    } else if (hit === 'sfxT') {
      // v4.0 暂停面板：音效开关（与音乐分轨）
      this.toggleSfx();
    } else if (hit === 'volBar') {
      // 暂停面板：音量滑条按下并进入拖动
      this.volDragId = touchId;
      this.applyVolFromX(x);
    }
    else if (hit === 'home' || hit === 'failHome') {
      this.state = 'menu';
      this.overlay = 'none';
      this.mobs.clear();
      this.drops.clear();
      this.clearClones();
      this.viewMode = this.arenaPrevView;
      if (this.playerNode) this.playerNode.active = false;
      if (this.viewModel) this.viewModel.active = true;
      this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    } else if (hit === 'restart') {
      this.state = 'menu';
      this.overlay = 'none';
      this.mobs.clear();
      this.drops.clear();
      this.clearClones();
      this.viewMode = this.arenaPrevView;
      if (this.playerNode) this.playerNode.active = false;
      if (this.viewModel) this.viewModel.active = true;
      this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    } else if (hit === 'adRevive') {
      this.openAd('revive', () => this.reviveByAd());
    } else if (hit === 'retryWave') {
      this.retryWave();
    } else if (hit === 'closeChar') {
      this.overlay = 'none';
    } else if (hit === 'closeWing') {
      this.overlay = 'none';
      this.playSfx('sfx_switch', 0.4);
    } else if (/^wingPick\d+$/.test(hit)) {
      this.selectWing(parseInt(hit.slice(8), 10));
    } else if (/^wingAd\d+$/.test(hit)) {
      this.unlockWingByAd(parseInt(hit.slice(6), 10));
    } else if (/^wingCoin\d+$/.test(hit)) {
      this.unlockWingByCoin(parseInt(hit.slice(8), 10));
    } else if (hit === 'wingAd') {
      this.onWingAdClick();
    } else if (hit === 'wing') {
      this.onWingClick();
    } else if (hit === 'wingPanel') {
      this.openWingPanel();
    } else if (hit === 'closeBag') {
      this.overlay = 'none';
    } else if (hit === 'openUpgrade') {
      this.overlay = 'upgrade';
      this.jumpHeld = false;
    } else if (hit === 'openRank') {
      this.overlay = 'rank';
      this.jumpHeld = false;
    } else if (hit === 'closeRank') {
      this.overlay = 'none';
    } else if (hit === 'rankShare') {
      this.doShareFriend();
    } else if (hit === 'failShare') {
      // v4.2 失败页一键生成战绩海报
      this.doSaveSharePoster();
    } else if (hit === 'tokenRevive') {
      this.reviveByToken();
    } else if (hit === 'closeUpgrade') {
      this.overlay = 'none';
    } else if (hit === 'openTitle') {
      this.overlay = 'title';
    } else if (hit === 'closeTitle') {
      this.overlay = 'none';
    } else if (hit === 'closeDaily') {
      this.overlay = 'none';
    } else if (hit === 'dailyCheckIn') {
      this.doDailyCheckIn();
    } else if (/^dailyTask\d+$/.test(hit)) {
      this.claimDailyTask(parseInt(hit.slice(9), 10));
    } else if (/^upg\d+$/.test(hit)) {
      this.buyUpgrade(parseInt(hit.slice(3), 10));
    } else if (hit.startsWith('skin')) {
      this.applySkin(parseInt(hit.slice(4), 10));
    } else if (hit.startsWith('inv')) {
      this.equipFromInventory(parseInt(hit.slice(3), 10));
    } else if (hit === 'bagSort') {
      this.sortInventory();
    } else if (hit === 'adEquip') {
      this.openAd('equip', () => this.grantAdEquip());
    } else if (hit === 'adBag') {
      this.openAd('bag', () => this.grantBagAdEquip());
    } else if (hit === 'rewardClose') {
      this.closeReward();
    } else if (hit === 'pickW') {
      this.pickReward(0);
    } else if (hit === 'pickE') {
      this.pickReward(1);
    } else if (hit === 'adSecond') {
      this.claimSecondReward();
    } else if (hit === 'challenge') {
      // v2.1 寻宝模式：HUD 挑战按钮进斗兽场
      if (this.state === 'playing' && this.mode === 'treasure') this.enterArena();
    } else if (hit === 'leaveArena') {
      // v2.1 自由时间离开斗兽场
      if (this.state === 'playing' && this.mode === 'arena' && this.freeT > 0) this.leaveArena();
    } else if (hit === 'summonClone') {
      this.summonClone();
    } else if (hit.startsWith('cons')) {
      this.useConsumable(parseInt(hit.slice(4), 10));
    } else if (hit === 'legend') {
      this.onLegendClick();
    } else if (hit === 'mechAd') {
      this.onMechAdClick();
    } else if (hit === 'mech') {
      this.onMechClick();
    } else if (hit.startsWith('ultAd')) {
      // 大招广告：技能就绪时优先释放，只有未就绪才拉广告
      const idx = parseInt(hit.slice(5), 10);
      const st = this.ults[idx];
      if (st && (st.charge >= 100 || st.charges > 0)) { this.castUlt(idx); return; }
      if (this.state === 'playing' && this.overlay === 'none') {
        this.openAd('ult', () => this.grantUltCharges(idx));
      }
    } else if (hit.startsWith('ult')) {
      this.castUlt(parseInt(hit.slice(3), 10));
    } else if (hit.startsWith('wpn')) {
      this.equipWeapon(parseInt(hit.slice(3), 10));
    }
  }

  // ---------------- 装备与属性 ----------------
  /** 当前称号等级：累计击杀 + 历史最高波数双条件推导 */
  private get titleLv(): number {
    return titleLevelFrom(this.titleStats.totalKills, Math.max(this.rank.bestWave, this.wave));
  }

  private get maxHp(): number {
    return BASE_HP + (this.equip.helmet?.hp || 0) + hpBonus(this.upg.hp) + titleHpBonus(this.titleLv);
  }

  private get attackValue(): number {
    const it = this.handItem;
    const base = it ? (it.def.dmg || 2) + it.bonus : 2; // 空手 = 拳头 2
    return Math.round((base + (this.equip.tool?.dmg || 0)) * PLAYER_ATK_MUL * atkMul(this.upg.atk) * titleAtkMul(this.titleLv));
  }

  private get armorValue(): number {
    return this.equip.armor?.armor || 0;
  }

  private get regenValue(): number {
    return this.equip.ring?.regen || 0;
  }

  private get attackCdMul(): number {
    const base = this.equip.tool?.cdMul || 1;
    return base * (this.energyT > 0 ? 1 / 1.8 : 1);
  }

  private applyEquip(item: EquipDef): void {
    // 先记录到物品栏（所有拾取过的装备都进格子）
    this.recordInventory(item);
    // 武器走快捷栏（拾取入格），其他部位自动比价替换
    if (item.slot === 'weapon') {
      this.pickupWeapon(item);
      return;
    }
    const cur = this.equip[item.slot];
    const better = !cur || item.tier > cur.tier ||
      (item.tier === cur.tier && (item.dmg || 0) >= (cur.dmg || 0));
    if (better) {
      const prevMax = this.maxHp;
      const prev = cur;
      // v4.0 替换前后属性对比：涨了绿色 +，跌了红色 -，一眼看出换装到底值不值
      const sgn = (v: number): string => (v > 0 ? `+${v}` : `${v}`);
      const parts: string[] = [];
      const dmgD = (item.dmg || 0) - (prev ? prev.dmg || 0 : 0);
      const hpD = (item.hp || 0) - (prev ? prev.hp || 0 : 0);
      const arD = (item.armor || 0) - (prev ? prev.armor || 0 : 0);
      if (dmgD !== 0) parts.push(`攻${sgn(dmgD)}`);
      if (hpD !== 0) parts.push(`命${sgn(hpD)}`);
      if (arD !== 0) parts.push(`甲${sgn(arD)}`);
      this.equip[item.slot] = item;
      if (this.maxHp > prevMax) this.hp += this.maxHp - prevMax;
      else if (this.hp > this.maxHp) this.hp = this.maxHp;
      this.pushToast(
        `装备 ${item.name}${parts.length ? ` · ${parts.join(' ')}` : `（${mainStatText(item)}）`}`,
        TIER_COLORS[item.tier],
      );
    } else {
      this.hp = Math.min(this.maxHp, this.hp + 5);
      this.pushToast(`${item.name} 已分解，+5 生命`, 'rgba(255,255,255,0.85)');
    }
  }

  /** 切换人物皮肤：未解锁先看广告，解锁后重建第三人称模型 */
  private applySkin(index: number): void {
    if (index < 0 || index >= SKIN_PRESETS.length) return;
    if (!this.skinUnlocked[index]) {
      this.openAd('skin', () => this.unlockSkin(index));
      return;
    }
    if (index === this.skinIndex) return;
    this.skinIndex = index;
    const old = this.playerNode;
    const pos = old ? old.position.clone() : null;
    this.buildPlayerModel();
    if (this.playerNode) {
      if (pos) this.playerNode.setPosition(pos.x, pos.y, pos.z);
      this.playerNode.active = this.viewMode === 1;
    }
    if (old) old.destroy();
    this.updateHandModel();
    this.pushToast(`已切换皮肤：${SKIN_PRESETS[index].name}`, SKIN_PRESETS[index].accent);
  }

  /** 广告看完后解锁皮肤并立即使用，状态持久化到本地存储 */
  private unlockSkin(index: number): void {
    this.skinUnlocked[index] = true;
    this.saveSkinUnlocks();
    this.applySkin(index);
    this.overlay = 'character';
    this.pushToast(`皮肤已解锁：${SKIN_PRESETS[index].name}`, SKIN_PRESETS[index].accent);
  }

  private loadSkinUnlocks(): void {
    try {
      const raw = sys.localStorage.getItem(GameRoot.SKIN_STORAGE_KEY);
      if (!raw) return;
      const arr = JSON.parse(raw) as boolean[];
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < this.skinUnlocked.length; i++) {
        this.skinUnlocked[i] = i < 2 ? true : !!arr[i];
      }
    } catch (e) { /* 忽略本地存储异常 */ }
  }

  private saveSkinUnlocks(): void {
    try {
      sys.localStorage.setItem(GameRoot.SKIN_STORAGE_KEY, JSON.stringify(this.skinUnlocked));
    } catch (e) { /* 忽略本地存储异常 */ }
  }

  /** v3.7 翅膀存档：当前款式 + 解锁位（前 2 款始终免费） */
  private loadWingUnlocks(): void {
    try {
      const raw = sys.localStorage.getItem(GameRoot.WING_STORAGE_KEY);
      if (!raw) return;
      const save = JSON.parse(raw) as { index?: number; unlocked?: boolean[] };
      const arr = save ? save.unlocked : null;
      for (let i = 0; i < this.wingUnlocked.length; i++) {
        this.wingUnlocked[i] = i < 2 ? true : !!(arr && arr[i]);
      }
      const idx = Math.floor(Number(save && save.index) || 0);
      if (idx >= 0 && idx < WING_PRESETS.length && this.wingUnlocked[idx]) this.wingIndex = idx;
    } catch (e) { /* 忽略本地存储异常 */ }
  }

  private saveWingUnlocks(): void {
    try {
      sys.localStorage.setItem(GameRoot.WING_STORAGE_KEY, JSON.stringify({
        index: this.wingIndex,
        unlocked: this.wingUnlocked,
      }));
    } catch (e) { /* 忽略本地存储异常 */ }
  }

  /** 从物品栏格子穿戴装备（武器进快捷栏，其余部位直接装备） */
  private equipFromInventory(index: number): void {
    const item = this.inventory[index];
    if (!item) return;
    if (item.slot === 'weapon') {
      let slot = this.backpack.findIndex((b) => b && b.def.id === item.id);
      if (slot < 0) slot = this.backpack.findIndex((b) => !b);
      if (slot < 0) {
        this.pushToast('快捷栏已满，先切换或丢弃', '#FFD54F');
        return;
      }
      if (!this.backpack[slot]) this.backpack[slot] = { def: item, bonus: 0 };
      this.selectSlot(slot + 1);
      this.overlay = 'none';
    } else {
      this.equip[item.slot] = item;
      this.hp = Math.min(this.maxHp, this.hp);
      this.pushToast(`已穿戴 ${item.name}`, TIER_COLORS[item.tier]);
      this.overlay = 'none';
    }
  }

  /** 记录到物品栏（按 id 去重，最多 20 件，对应面板 20 格） */
  private recordInventory(item: EquipDef): void {
    if (this.inventory.findIndex((e) => e.id === item.id) >= 0) return;
    if (this.inventory.length >= 20) this.inventory.pop();
    this.inventory.unshift(item);
  }

  /** 物品栏一键整理：品质降序 → 同品质按部位固定顺序 → 同部位按主属性降序，找装备不用再扫格子 */
  private sortInventory(): void {
    const slotOrder: Record<string, number> = { weapon: 0, helmet: 1, armor: 2, ring: 3, tool: 4 };
    this.inventory.sort((a, b) => {
      if (b.tier !== a.tier) return b.tier - a.tier;
      const so = (slotOrder[a.slot] ?? 9) - (slotOrder[b.slot] ?? 9);
      if (so !== 0) return so;
      return (b.dmg || 0) - (a.dmg || 0);
    });
    this.playSfx('sfx_switch', 0.5);
    this.pushToast('物品栏已按品质整理', '#9BE7B0');
  }

  /** 已拥有的武器 id 列表（背包 + 身上） */
  private ownedWeaponIds(): string[] {
    const ids = this.collectedWeapons.slice();
    for (const b of this.backpack) if (b && ids.indexOf(b.def.id) < 0) ids.push(b.def.id);
    return ids;
  }

  /**
   * 拾取武器：同名 → 强化（+2/层，上限 +10）；否则放入第一个空武器格。
   * 返回成功时的槽位（1~7），失败返回 0。
   */
  private pickupWeapon(item: EquipDef): number {
    this.playSfx('sfx_pickup', 0.9);
    const owned = this.backpack.findIndex((b) => b && b.def.id === item.id);
    if (owned >= 0) {
      const b = this.backpack[owned]!;
      if (b.bonus >= 10) {
        this.pushToast(`${item.name} 强化已满（+10）`, '#FFD54F');
        return 0;
      }
      b.bonus = Math.min(10, b.bonus + 2);
      this.pushToast(`${item.name} 强化 +${b.bonus}`, TIER_COLORS[item.tier]);
      // v4.2 强化粒子：对应快捷栏格子上炸一圈金星，强化成功有爽点
      this.enhanceFxSlot = owned + 1;
      this.enhanceFxT = 0.9;
      this.enhanceFxBonus = b.bonus;
      if (this.selected === owned + 1) {
        this.blockName = this.slotName(owned + 1);
        this.blockNameTimer = 1.6;
        this.updateHandModel();
      }
      if (this.collectedWeapons.indexOf(item.id) < 0) this.collectedWeapons.push(item.id);
      return owned + 1;
    }
    const empty = this.backpack.indexOf(null);
    if (empty < 0) {
      // 快捷栏满：仍存入背包图鉴，可在「包」面板查看
      if (this.collectedWeapons.indexOf(item.id) < 0) this.collectedWeapons.push(item.id);
      this.pushToast(`${item.name} 已存入背包`, TIER_COLORS[item.tier]);
      return 0;
    }
    this.backpack[empty] = { def: item, bonus: 0 };
    if (this.collectedWeapons.indexOf(item.id) < 0) this.collectedWeapons.push(item.id);
    this.pushToast(`拾取 ${item.name}`, TIER_COLORS[item.tier]);
    // 首次拾取自动装备，游戏更顺
    this.selectSlot(empty + 1);
    return empty + 1;
  }

  private slotName(i: number): string {
    if (i <= 0) return BlockNames[HOTBAR_BLOCKS[2]];
    const b = this.backpack[i - 1];
    return b ? `${b.def.name}${b.bonus > 0 ? ` +${b.bonus}` : ''}` : '空格';
  }

  /** 点击快捷栏槽位：立即换手（0 = 石块，1~7 = 武器格） */
  private selectSlot(i: number): void {
    if (!isFinite(i) || i < 0 || i >= 8) return;
    if (i === 0) {
      this.selected = 0;
      this.equip.weapon = null;
      this.blockName = BlockNames[HOTBAR_BLOCKS[2]]; // STONE
      this.blockNameTimer = 1.8;
      this.updateHandModel();
      return;
    }
    const b = this.backpack[i - 1];
    if (!b) {
      this.pushToast('这个格子是空的', 'rgba(255,255,255,0.6)');
      return;
    }
    const changed = this.selected !== i || this.handItemId !== b.def.id;
    this.selected = i;
    this.equip.weapon = b.def;
    this.blockName = this.slotName(i);
    this.blockNameTimer = 1.8;
    this.updateHandModel();
    if (changed) {
      this.switchWeaponFx(b.def.color);
      this.pushToast(`已换装 ${b.def.name} · 攻${(b.def.dmg || 2) + b.bonus}`, TIER_COLORS[b.def.tier]);
    }
  }

  /** 物品栏点图鉴：切到快捷栏对应的宝剑，没有则放进空格 */
  private equipWeapon(index: number): void {
    const wp = WEAPONS[index];
    if (!wp) return;
    if (this.collectedWeapons.indexOf(wp.id) < 0) {
      this.pushToast(`「${wp.name}」还没解锁 · 击杀怪物或开箱有机会掉落`, 'rgba(255,255,255,0.8)');
      return;
    }
    let slot = this.backpack.findIndex((b) => b && b.def.id === wp.id);
    if (slot < 0) slot = this.backpack.findIndex((b) => !b);
    if (slot < 0) {
      this.pushToast('快捷栏已满，先切换或丢弃', '#FFD54F');
      return;
    }
    if (!this.backpack[slot]) this.backpack[slot] = { def: wp, bonus: 0 };
    this.selectSlot(slot + 1);
    this.overlay = 'none';
  }

  private pushToast(msg: string, color = '#FFFFFF'): void {
    // v4.3 队列上限降到 3 条：左侧 4 行连成一片，临时消息和常驻提示挤在一起看不清
    this.toasts.push({ msg, color, alpha: 1, fade: 0 });
    if (this.toasts.length > 3) this.toasts.shift();
  }

  // ---------------- 波次 ----------------
  /** v2.3 地图卡片选择：已解锁直接切换；未解锁看广告解锁 */
  private selectMapCard(i: number): void {
    const def = MAP_LIST[i];
    if (!def) return;
    if (!isMapUnlocked(def.id, this.mapSave)) {
      const p = unlockProgress(def.id, this.mapSave);
      this.openAd('map', () => {
        adUnlockMap(this.mapSave, def.id);
        saveMapSave(this.mapSave);
        this.pushToast(`🔓 已解锁「${def.icon} ${def.name}」`, '#7BE38A');
        if (this.state === 'playing' && this.mode === 'treasure') {
          // 看完广告直接进入新地图，免去二次点击
          this.mapSave.selected = def.id;
          saveMapSave(this.mapSave);
          this.mapPanelOpen = false;
          this.switchMapInGame(def);
        }
      }, () => {
        const prev = def.prevMap ? MAPS[def.prevMap].name : '';
        this.pushToast(`广告未看完 · 也可在${prev}累计开箱 ${p.cur}/${p.need} 解锁`, '#FFB74D');
      });
      return;
    }
    if (this.mapSave.selected === def.id) {
      this.mapPanelOpen = false;
      return;
    }
    this.mapSave.selected = def.id;
    saveMapSave(this.mapSave);
    this.mapPanelOpen = false;
    if (this.state === 'playing' && this.mode === 'treasure') {
      this.switchMapInGame(def);
    } else {
      this.pushToast(`${def.icon} 已选择「${def.name}」`, '#7BE38A');
    }
  }

  /** v2.3 游戏内换图：重建世界区块并传送回出生点（寻宝模式限定） */
  private switchMapInGame(def: MapDef): void {
    if (this.world.setMap(def)) {
      this.mobs.clear();
      this.chests.clear();
      this.drops.clear();
      // 不再同步预生成：先回到出生点并进入过场遮罩，区块在遮罩期间分帧生成
      this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
      this.bossSpawned = WORLD_BOSSES.map(() => false);
      // 宝箱点位按新图密度重建
      this.treasureSpots = getTreasureChestSpots().map((s) => ({ ...s, spawned: false }));
      const extra = Math.round(11 * (def.chestDensity - 1));
      for (let i = 0; i < extra; i++) {
        const a = Math.random() * Math.PI * 2;
        const ring = i % 2;
        const r = (ring === 0 ? 30 : 80) + (Math.random() - 0.5) * 12;
        this.treasureSpots.push({ x: Math.cos(a) * r, z: 10 + Math.sin(a) * r, ring, spawned: false });
      }
      this.banner = `${def.icon} ${def.name}`;
      this.bannerSub = def.desc;
      this.bannerT = 2.2;
      this.pushToast(`${def.icon} 已传送至「${def.name}」`, '#7BE38A');
      // 进入过场：遮罩期间冻结玩法，分帧生成/建模，结束后恢复
      this.mapSwitchDef = def;
      this.mapSwitchT = 1.8;
      this.mapSwitchProg = 0;
      this.mapLoadT = 2.0;
      this.animalT = 6;
      this.wildT = 8;
      console.log('[map] switched to', def.id);
    }
    this.applyMapEnv();
  }

  /** v2.3 按当前选中地图应用雾色与相机底色 */
  private applyMapEnv(): void {
    const scene = director.getScene();
    const sky = MAPS[this.mapSave.selected].sky;
    const fog = scene?.globals.fog;
    if (fog) {
      fog.enabled = true;
      fog.fogColor.set(sky.fog[0], sky.fog[1], sky.fog[2], 255);
      fog.fogStart = sky.fogStart;
      fog.fogEnd = sky.fogEnd;
    }
    if (this.cam) this.cam.clearColor.set(sky.fog[0], sky.fog[1], sky.fog[2], 255);
  }

  private beginPlay(): void {
    // 新一局从干净状态开始：上一局（含结算/复活流程）残留的提示条全部清掉
    this.toasts.length = 0;
    // v2.3 应用所选地图：切换时清空旧区块，同步重建出生点周围
    const mapDef = MAPS[this.mapSave.selected];
    if (this.world.setMap(mapDef)) {
      this.world.preloadAt(this.spawnX, this.spawnZ, 1);
      this.mapLoadT = 0.9;
      this.pushToast(`${mapDef.icon} ${mapDef.name} · ${mapDef.desc}`, '#7BE38A');
    }
    this.applyMapEnv();
    this.mapPanelOpen = false;
    this.state = 'playing';
    this.overlay = 'none';
    this.failByDeath = false;
    this.clearClones();
    this.playSfx('sfx_start');
    this.hintTimer = 6;
    // 称号：开局对齐当前已解锁等级，避免把历史解锁重新弹一遍
    this.titleShownLv = this.titleLv;
    this.blockNameTimer = 2;
    this.target = null;
    this.highlight.active = false;

    // 重置一局：快捷栏 7 个武器格全空，手持石块
    this.equip = { weapon: null, helmet: null, armor: null, ring: null, tool: null };
    this.collectedWeapons = [];
    this.inventory = [];
    this.backpack = [null, null, null, null, null, null, null];
    this.selected = 0;
    // 消耗品与临时状态清空
    this.consumables = [null, null, null, null];
    this.shield = 0;
    this.shieldT = 0;
    this.energyT = 0;
    this.bombArmed = false;
    for (const b of this.bombs) b.node.destroy();
    this.bombs.length = 0;
    this.handItemId = '';
    this.reward = null;
    this.rewardT = 0;
    this.chestHint = 0;
    this.updateHandModel();
    this.hp = this.maxHp;
    this.kills = 0;
    this.runRecorded = false;
    this.invT = 0;
    // 新一局：本局计时 / 连杀 / 顿帧 / 波次统计全部归零（历史最高连杀读档保留）
    this.runT = 0;
    this.comboN = 0;
    this.comboT = 0;
    this.comboBest = 0;
    this.hitStopT = 0;
    this.hurtDirT = 0;
    this.hurtValT = 0;
    this.waveKills = 0;
    this.waveSettleT = 0;
    this.lastWaveUsed = 0;
    this.lastHurtBy = '';
    this.consCds = [0, 0, 0, 0];
    this.meleeChain = 0;
    this.meleeChainT = 0;
    // v4.2 重置：受击强度 / 强化粒子 / 连杀中断 / 本局金币起点
    this.hurtPower = 0.5;
    this.enhanceFxT = 0;
    this.comboBreakT = 0;
    this.coinsRunStart = this.coins;
    this.bossCamT = 0;
    this.failHoldT = 0;
    this.failHolding = false;
    try { this.comboBestEver = Number(sys.localStorage.getItem(GameRoot.COMBO_BEST_KEY)) || 0; } catch { /* 忽略 */ }
    // 大招：新一局重新充能（广告解锁的次数保留）
    for (const s of this.ults) {
      s.charge = 0;
      s.cd = 0;
    }
    this.ultShow = null;
    this.ultTimers.length = 0;
    for (const f of this.ultFxList) if (f.node.isValid) f.node.destroy();
    this.ultFxList.length = 0;
    // 机甲：新一局清空充能与形态（广告次数保留）
    this.mechCharge = 0;
    this.mechActive = 0;
    this.mechCd = 0;
    this.mechTrialDelay = -1;
    this.mechDrop = false;
    this.mechDuration = GameRoot.MECH_DURATION;
    this.laserOn = false;
    this.attackHoldT = 0;
    this.attackTouchId = -1;
    this.missileCd = 0;
    this.mechPrevView = -1;
    if (this.mechNode) { this.mechNode.destroy(); this.mechNode = null; }
    for (const mi of this.missiles) if (mi.node.isValid) mi.node.destroy();
    this.missiles.length = 0;
    if (this.laserNode) { this.laserNode.destroy(); this.laserNode = null; }
    this.resetWingState();
    // v3.2：进入玩法时只显示当前视角的模型。第一人称下若人物模型可见，
    // 相机会卡在方块人头部里，整屏都是被放大的脸（黑眼睛/棕眉/嘴）
    // 寻宝模式默认第三人称（与斗兽场一致），右上「视角」按钮仍可切回第一人称
    this.viewMode = 1;
    if (this.playerNode) this.playerNode.active = this.viewMode === 1;
    if (this.viewModel) this.viewModel.active = this.viewMode === 0;
    this.mobs.clear();
    this.projectiles.clear();
    this.drops.clear();
    this.chests.clear();
    this.poisonClouds.length = 0;
    this.poisonT = 0;
    this.poisonDps = 0;
    this.poisonAcc = 0;
    this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    // v3.1：进场朝南面向草原，身后的巨型世界 BOSS 不再糊满屏幕
    this.player.yaw = Math.PI;
    this.player.pitch = 0.02;
    // v3.6 新手出生点（草原空旷处，远离广场 BOSS 群）+ 新手保护 25 秒 + 新手引导
    this.pickSpawnPoint();
    this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    this.safeT = 25;
    this.loadTutorial();
    this.resetTutorial();

    // 竞技场里的和平动物
    for (let i = 0; i < 10; i++) this.spawnAnimal();

    // v2.1：默认寻宝模式——不立刻开波，宝箱点位待懒生成
    this.wave = 0;
    this.mode = 'treasure';
    this.arenaCd = 0;
    this.waveActive = false;
    this.freeT = 0;
    this.betweenT = 0;
    // 寻宝模式开局赠送 15 秒机甲体验：落地站定后从天而降
    this.mechTrialDelay = 0.9;
    this.spawnQueue.length = 0;
    this.treasureSpots = getTreasureChestSpots().map((s) => ({ ...s, spawned: false }));
    // v2.3 宝箱密度：密度 >1 的地图追加内/中圈点位
    const extra = Math.round(11 * (mapDef.chestDensity - 1));
    for (let i = 0; i < extra; i++) {
      const a = Math.random() * Math.PI * 2;
      const ring = i % 2;
      const r = (ring === 0 ? 30 : 80) + (Math.random() - 0.5) * 12;
      this.treasureSpots.push({ x: Math.cos(a) * r, z: 10 + Math.sin(a) * r, ring, spawned: false });
    }
    this.bossSpawned = WORLD_BOSSES.map(() => false);
    this.updateCameraFollow();
  }

  /** v2.3 斗兽场 100 波怪物池：按波次分段解锁 */
  private static readonly POOL_A: MobKind[] = ['zombie', 'skeleton', 'spider', 'slime', 'creeper'];
  private static readonly POOL_B: MobKind[] = ['bat', 'gas', 'boar', 'fox', 'vulture', 'cavebat', 'wolf', 'witch', 'bee', 'snow_golem', 'raptor', 'ptera'];
  private static readonly POOL_C: MobKind[] = ['troll', 'samurai', 'scorpion', 'icewolf', 'polarbear', 'sandworm', 'shadow', 'enderman', 'iron_golem', 'triceratops'];
  /** 斗兽场 BOSS 种类（数值按自身基础属性，不吃普通成长公式） */
  private static readonly ARENA_BOSSES = new Set<MobKind>(['tiger', 'rex', 'dragon', 'boss_troll']);
  /**
   * 小 BOSS 体型倍率：按各物种模型高度归一化，缩放后约 3m 高，
   * 明显比普通怪大一圈，但远小于 10 波大 BOSS。
   */
  private static readonly SMALL_BOSS_SCALE: Record<string, number> = {
    boss_troll: 1.2,
    tiger: 2.0,
    rex: 1.35,
  };
  /**
   * 大 BOSS 体型倍率：缩放后约 5~7m 高，全场压迫感，
   * 并触发顶部金色大血条（buildArenaBoss 以 scale>=2.4 判定）。
   */
  private static readonly BIG_BOSS_SCALE: Record<string, number> = {
    boss_troll: 2.5,
    tiger: 3.0,
    rex: 2.6,
    dragon: 2.9,
  };

  /** 波次限时：60s 起步随波数缓增，封顶 100s */
  private static waveTime(n: number): number {
    return Math.min(60 + n * 0.5, 100);
  }

  /**
   * 无限模式波表：
   *  - 普通波：3→9 只，池子随波数扩大
   *  - 每 5 波：小 BOSS（1 只放大 BOSS + 10 只小怪）
   *  - 每 10 波：大 BOSS（1~3 只巨型 BOSS + 8 只小怪，不限时）
   *  - 50 波后：普通怪随机获得 1 个词缀
   */
  private composeWave(n: number): SpawnEnt[] {
    const out: SpawnEnt[] = [];
    const pick = (pool: MobKind[], c: number): void => {
      for (let i = 0; i < c; i++) out.push({ kind: pool[(Math.random() * pool.length) | 0] });
    };
    if (n === 100) {
      out.push(
        { kind: 'tiger', hpMul: 1.5, boss: 'big' },
        { kind: 'rex', hpMul: 1.5, boss: 'big' },
        { kind: 'dragon', hpMul: 1.5, boss: 'big' },
      );
      pick(GameRoot.POOL_A, 10);
    } else if (n % 10 === 0) {
      // 大 BOSS：暴龙 → 巨魔王 → 巨龙，随后词缀 / 多 BOSS 强化
      const stage = Math.round(n / 10);
      switch (stage) {
        case 1: out.push({ kind: 'rex', boss: 'big' }); break;
        case 2: out.push({ kind: 'boss_troll', boss: 'big' }); break;
        case 3: out.push({ kind: 'dragon', boss: 'big' }); break;
        case 4: out.push({ kind: 'tiger', boss: 'big', affix: 'burn' }); break;
        case 5: out.push({ kind: 'rex', boss: 'big', affix: 'haste' }); break;
        case 6: out.push({ kind: 'dragon', boss: 'big', affix: 'thorns' }); break;
        case 7: out.push({ kind: 'tiger', boss: 'big' }, { kind: 'rex', boss: 'big' }); break;
        case 8: out.push({ kind: 'dragon', boss: 'big', hpMul: 1.6 }); break;
        case 9:
          out.push(
            { kind: 'tiger', boss: 'big', hpMul: 0.7 },
            { kind: 'rex', boss: 'big', hpMul: 0.7 },
            { kind: 'dragon', boss: 'big', hpMul: 0.7 },
          );
          break;
        default: out.push({ kind: 'rex', boss: 'big' });
      }
      // 大 BOSS 只带少量护卫，避免小怪淹没 BOSS
      pick(GameRoot.POOL_A, 8);
    } else if (n % 5 === 0) {
      // 小 BOSS：随波次升级 巨魔王 → 虎王 → 暴龙
      const kind: MobKind = n < 20 ? 'boss_troll' : n < 50 ? 'tiger' : 'rex';
      if (n >= 50) out.push({ kind, boss: 'small', affix: 'thorns' });
      else out.push({ kind, boss: 'small' });
      pick(GameRoot.POOL_A, 10);
    } else {
      // v3.4 场地扩大后怪物同步加量：随波次增长，最多单波 60 只
      const count = Math.min(18 + Math.floor(n * 2.2), 60);
      const pool = n <= 10 ? GameRoot.POOL_A
        : n <= 40 ? [...GameRoot.POOL_A, ...GameRoot.POOL_B]
          : [...GameRoot.POOL_A, ...GameRoot.POOL_B, ...GameRoot.POOL_C];
      pick(pool, count);
    }
    // 50 波后「噩梦段」：非 BOSS 怪随机 1 个词缀
    if (n > 50) {
      const AFFIXES: AffixKind[] = ['burn', 'haste', 'thorns', 'vamp'];
      for (const e of out) {
        if (!e.boss && !GameRoot.ARENA_BOSSES.has(e.kind)) e.affix = AFFIXES[(Math.random() * AFFIXES.length) | 0];
      }
    }
    return out;
  }

  private nextWave(): void {
    if (this.wave >= 100) return;
    this.wave++;
    const n = this.wave;
    this.waveActive = false;
    this.freeT = 0;
    // 波间隔 2.6s → 1.6s：百波节奏更紧，玩家不用每波干等
    this.betweenT = 1.6;
    // 波次横幅直接报出本波敌人数量，玩家一眼知道要打多少只
    // （spawnQueue 要先算好，横幅才能引用到本波的真实数量）
    this.spawnQueue = this.composeWave(n);
    this.waveTotal = this.spawnQueue.length;
    this.banner = `第 ${n} / 100 波 · 敌人 ${this.spawnQueue.length} 只`;
    this.bannerSub = '';
    this.bannerT = 2.4;
    this.waveKills = 0;
    this.waveSettleT = 0;
    this.bossWarned = false;
    this.waveNoTimer = n % 10 === 0;
    // v4.0 BOSS 出场镜头推近：镜头短暂拉近 + 视野收窄，大 BOSS 登场更有压迫感
    if (n % 10 === 0) this.bossCamT = 2.2;
    this.timeMax = this.waveNoTimer ? 9999 : GameRoot.waveTime(n);
    this.timeLeft = this.timeMax;
    this.spawnT = 0;
    if (n === 100) this.bannerSub = '终局 · 三王同场！';
    else if (n % 10 === 0) this.bannerSub = '大 BOSS 波 · 不限时';
    else if (n % 5 === 0) this.bannerSub = '小 BOSS 波 · 强敌来袭';
  }

  /**
   * v4.2 下一波预告：按波表规则推算下一波数量与类型标签。
   * composeWave 的随机只影响怪物种类、不影响数量，这里取长度不会干扰当前波。
   */
  private previewNextWave(): { count: number; tag: string; boss: boolean } | null {
    const n = this.wave + 1;
    if (n > 100) return null;
    const list = this.composeWave(n);
    const big = list.some((e) => e.boss === 'big');
    const small = list.some((e) => e.boss === 'small');
    return { count: list.length, tag: big ? '大 BOSS 波' : small ? '小 BOSS 波' : '普通波', boss: big };
  }

  /** 重新挑战 = 从头开始：第 1 波、物品与临时状态全部清空（只有看广告复活才是继续游戏） */
  private retryWave(): void {
    this.mobs.clear();
    this.projectiles.clear();
    this.drops.clear();
    this.chests.clear();
    this.poisonClouds.length = 0;
    this.poisonT = 0;
    this.poisonDps = 0;
    this.spawnQueue.length = 0;
    this.dmgTexts.length = 0;
    this.runRecorded = false;
    this.failByDeath = false;
    this.state = 'playing';
    this.overlay = 'none';
    this.mode = 'arena';
    // 重新挑战：保持斗兽场第三人称
    this.viewMode = 1;
    if (this.playerNode) this.playerNode.active = true;
    if (this.viewModel) this.viewModel.active = false;
    this.clearClones();

    // 物品清零：装备 / 背包 / 图鉴 / 消耗品（金币、金币成长、称号等永久养成保留）
    this.equip = { weapon: null, helmet: null, armor: null, ring: null, tool: null };
    this.collectedWeapons = [];
    this.inventory = [];
    this.backpack = [null, null, null, null, null, null, null];
    this.selected = 0;
    this.consumables = [null, null, null, null];
    this.handItemId = '';
    this.updateHandModel();

    // 临时状态与技能重置
    this.shield = 0;
    this.shieldT = 0;
    this.energyT = 0;
    this.bombArmed = false;
    this.invT = 0;
    for (const b of this.bombs) if (b.node.isValid) b.node.destroy();
    this.bombs.length = 0;
    this.hp = this.maxHp;
    this.kills = 0;
    this.runT = 0;
    this.comboN = 0;
    this.comboT = 0;
    this.comboBest = 0;
    this.hitStopT = 0;
    this.hurtDirT = 0;
    this.hurtValT = 0;
    this.waveKills = 0;
    this.waveSettleT = 0;
    this.lastWaveUsed = 0;
    this.lastHurtBy = '';
    this.consCds = [0, 0, 0, 0];
    this.meleeChain = 0;
    this.meleeChainT = 0;
    // v4.2 重置：受击强度 / 强化粒子 / 连杀中断 / 本局金币起点
    this.hurtPower = 0.5;
    this.enhanceFxT = 0;
    this.comboBreakT = 0;
    this.coinsRunStart = this.coins;
    this.bossCamT = 0;
    this.failHoldT = 0;
    this.failHolding = false;
    for (const s of this.ults) {
      s.charge = 0;
      s.cd = 0;
    }
    this.ultShow = null;
    this.ultTimers.length = 0;
    for (const f of this.ultFxList) if (f.node.isValid) f.node.destroy();
    this.ultFxList.length = 0;
    this.mechCharge = 0;
    this.mechActive = 0;
    this.mechCd = 0;
    this.mechDrop = false;
    this.laserOn = false;
    this.attackHoldT = 0;
    this.attackTouchId = -1;
    if (this.mechNode) { this.mechNode.destroy(); this.mechNode = null; }
    for (const mi of this.missiles) if (mi.node.isValid) mi.node.destroy();
    this.missiles.length = 0;
    if (this.laserNode) { this.laserNode.destroy(); this.laserNode = null; }
    this.resetWingState();

    // 从头开始：第 1 波
    this.wave = 0;
    this.arenaCd = 0;
    this.waveActive = false;
    this.freeT = 0;
    this.betweenT = 0;
    this.player.spawn(ARENA_CX + 0.5, ARENA_GROUND_Y + 1.02, ARENA_CZ + 0.5);
    this.nextWave();
    // 重开一局：清掉上一局残留的提示条，只留下这一条「重新挑战」
    this.toasts.length = 0;
    this.pushToast('重新挑战 · 第 1 波开始（物品已清空）', '#FFD54F');
  }

  private spawnAnimal(): void {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 5 + Math.random() * 12;
      const x = this.spawnX + Math.sin(a) * r;
      const z = this.spawnZ + Math.cos(a) * r;
      const gy = this.world.findGroundY(x, z);
      if (gy > SEA_LEVEL + 1) {
        this.mobs.spawn(this.mobs.randomAnimalKind(this.world.mapDef.animalPool), x, z);
        return;
      }
    }
  }

  private spawnWildAnimal(): void {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      // v3.6 新手保护：野怪至少 30m 外出现，避免开局被贴脸
      const r = 30 + Math.random() * 16;
      const x = this.player.pos.x + Math.sin(a) * r;
      const z = this.player.pos.z + Math.cos(a) * r;
      if (isInArena(x, z)) continue;
      const gy = this.world.findGroundY(x, z);
      if (gy > SEA_LEVEL + 1) {
        this.mobs.spawn(this.mobs.randomWildKind(this.world.mapDef.wildPool), x, z);
        return;
      }
    }
  }

  private spawnMobFromQueue(): boolean {
    const ent = this.spawnQueue.shift();
    if (!ent) return false;
    const n = Math.max(1, this.wave);
    // v2.3 百波成长：血量 ×(1+0.08n)，攻击 ×(1+0.05n)；BOSS 走独立成长曲线
    let hpMul = 1 + 0.08 * n;
    let dmgMul = 1 + 0.05 * n;
    let speedMul = Math.min(1 + n * 0.015, 1.5);
    let scaleMul = 1;
    if (ent.boss === 'small') {
      // 小 BOSS：约 3m 高，血量随波数温和增长
      hpMul = 1 + 0.03 * n;
      dmgMul = 1 + 0.02 * n;
      speedMul = 1;
      scaleMul = GameRoot.SMALL_BOSS_SCALE[ent.kind] || 1.4;
    } else if (ent.boss === 'big') {
      // 大 BOSS：约 5~7m 高，更肉更痛，血量随波数明显增长
      hpMul = 1.5 + 0.04 * n;
      dmgMul = 1 + 0.03 * n;
      speedMul = 1;
      scaleMul = GameRoot.BIG_BOSS_SCALE[ent.kind] || 2.6;
    }
    if (ent.hpMul) hpMul *= ent.hpMul;
    if (ent.affix === 'haste') speedMul *= 1.4;
    // v3.3 斗兽场：数量翻倍的同时血量下调，保证一刀一片的爽快感
    if (this.mode === 'arena' && !ent.boss) hpMul *= 0.6;
    const mul = { hp: hpMul, dmg: dmgMul, speed: speedMul, scale: scaleMul };

    // v3.4 大场地：怪物沿内圈随机方向入场，四面向中心压上
    // 内圈半径 26m，全刷在 21~24m 会让开波后空等 5s+；这里 40% 刷在中近圈 12~15m 立刻接战
    const ringR = Math.random() < 0.4
      ? 12 + Math.random() * 3
      : ARENA_INNER_R - 2 - Math.random() * 3;
    const ang = Math.random() * Math.PI * 2;
    const gx = ARENA_CX + 0.5 + Math.sin(ang) * ringR;
    const gz = ARENA_CZ + 0.5 + Math.cos(ang) * ringR;
    const mob = this.mobs.spawn(ent.kind, gx, gz, mul);
    if (!mob) {
      // 门口区块尚未就绪（spawn 返回 null）：放回队首，稍后重试，避免整波怪丢失
      this.spawnQueue.unshift(ent);
      this.spawnT = 0.6;
      return false;
    }
    mob.affix = ent.affix ?? null;
    // v3.5 大场地：斗兽场怪索敌半径放大到 45m，从场边刷出后立刻压向玩家
    if (this.mode === 'arena') mob.aggro = 45;
    // BOSS 登场提示：小 BOSS 短横幅，大 BOSS 金色横幅 + 音效
    if (ent.boss) {
      if (ent.boss === 'big') {
        this.banner = `👑 大 BOSS · ${mob.def.name}`;
        this.bannerSub = '击破它 · 奖励翻倍';
        this.bannerT = 2.6;
        this.playSfx('sfx_win');
      } else {
        this.banner = `⚔ 小 BOSS · ${mob.def.name}`;
        this.bannerSub = '强敌来袭';
        this.bannerT = 1.8;
      }
    }
    return true;
  }

  /** v2.1 进入斗兽场：记录寻宝位置，传送到场中央，倒计时后开波 */
  private enterArena(): void {
    console.log('[ARENA] enterArena start world=' + !!this.world + ' player=' + !!this.player);
    if (this.mode === 'arena') return;
    this.mode = 'arena';
    // v4.4 进场先清场：寻宝世界的怪物不带走。
    // 之前不清：它们会留在 2800m 外，却被波次统计与清场判定算进去（「剩 N」永远清不完、到点必判负），
    // 而且每帧还在跑 AI 白耗性能。
    this.mobs.clear();
    this.spawnQueue.length = 0;
    this.waveKills = 0;
    this.waveTotal = 0;
    this.waveActive = false;
    this.betweenT = 0;
    this.freeT = 0;
    this.timeLeft = 0;
    this.safeT = 0; // 斗兽场不受新手保护影响
    this.retX = this.player.pos.x;
    this.retY = this.player.pos.y;
    this.retZ = this.player.pos.z;
    console.log('[ARENA] preloadAt start');
    // 关键修复：先同步预生成传送点周围区块（r=3 → 7×7=49 区块，覆盖斗兽场+看台+外围缓冲）
    this.world.preloadAt(ARENA_CX, ARENA_CZ, 3);
    console.log('[ARENA] preloadAt done, buildMeshesNow start');
    // 立即同步构建中心 3×3 区块的网格，保证落点周围地面可见
    this.world.buildMeshesNow(ARENA_CX, ARENA_CZ, 1);
    console.log('[ARENA] buildMeshesNow done, spawn player');
    this.player.spawn(ARENA_CX + 0.5, ARENA_GROUND_Y + 1.02, ARENA_CZ + 0.5);
    // v3.3 斗兽场固定第三人称：能看到主角与环绕分身
    this.arenaPrevView = this.viewMode;
    this.viewMode = 1;
    if (this.playerNode) this.playerNode.active = true;
    if (this.viewModel) this.viewModel.active = false;
    this.clearClones();
    this.arenaCd = 3;
    // 斗兽场不发放寻宝模式的免费机甲体验
    this.mechTrialDelay = -1;
    this.banner = '⚔ 斗兽场';
    this.bannerSub = '战斗 3 秒后开始';
    this.bannerT = 4;
    // v2.3 checkpoint：从历史最高波次的最近 10 波档续打
    const cp = Math.floor(this.loadArenaBest() / 10) * 10;
    if (cp >= 10 && cp > this.wave) {
      this.wave = cp;
      this.bannerSub = `战斗 3 秒后开始 · 从第 ${cp + 1} 波续打`;
      this.pushToast(`⛳ checkpoint：第 ${cp + 1} 波开始`, '#FFD54F');
    }
    // 进场金色光环：围绕落点撒一圈向上飘的金色粒子
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      this.spawnFxColor(
        ARENA_CX + 0.5 + Math.sin(a) * 3.2,
        ARENA_GROUND_Y + 0.2,
        ARENA_CZ + 0.5 + Math.cos(a) * 3.2,
        i % 2 ? '#FFD54F' : '#FFF59D',
      );
    }
    this.playSfx('sfx_start');
    this.pushToast('斗兽场规则：金币召唤分身助战 · 只能放置 · 不能破坏', '#FFD54F');
  }

  /** v2.1 离开斗兽场：清场并回到进入前的位置，波次进度保留 */
  private leaveArena(): void {
    if (this.mode !== 'arena') return;
    this.mode = 'treasure';
    this.clearClones();
    // v3.3 恢复进入斗兽场前的视角
    this.viewMode = this.arenaPrevView;
    if (this.playerNode) this.playerNode.active = this.viewMode === 1;
    if (this.viewModel) this.viewModel.active = this.viewMode === 0;
    this.mobs.clear();
    this.spawnQueue.length = 0;
    this.waveActive = false;
    this.betweenT = 0;
    this.freeT = 0;
    this.timeLeft = 0;
    this.arenaCd = 0;
    this.reward = null;
    if (this.overlay === 'reward') this.overlay = 'none';
    // 返回寻宝世界同样需要预生成落点，避免回到原地时踩空
    this.world.preloadAt(this.retX, this.retZ, 2);
    this.world.buildMeshesNow(this.retX, this.retZ, 1);
    this.player.spawn(this.retX, this.retY, this.retZ);
    this.pushToast('已返回寻宝模式 · 波次进度保留', '#7BE38A');
  }

  // ---------------- v3.4 斗兽场分身（分散站位 · 金币召唤） ----------------
  /** 分身数量上限 / 召唤基础价 / 每多一个加价 */
  private static readonly CLONE_MAX = 6;
  private static readonly CLONE_COST_BASE = 30;
  private static readonly CLONE_COST_STEP = 20;
  /** 分身相对主角的固定站位（分散四周，跟前移动但不转圈） */
  private static readonly CLONE_SLOTS = [
    { x: 0, z: -5.2 },   // 正前方（首个召唤就能看见）
    { x: 5.2, z: 0 },
    { x: -5.2, z: 0 },
    { x: 0, z: 5.2 },    // 身后
    { x: 3.9, z: -3.9 },
    { x: -3.9, z: 3.9 },
  ];

  /** 下一次召唤所需金币（越召越贵） */
  private cloneCost(): number {
    return GameRoot.CLONE_COST_BASE + GameRoot.CLONE_COST_STEP * this.clones.length;
  }

  /** 手动召唤一个分身：消耗金币，站位分散在主角周围 */
  private summonClone(): void {
    if (this.state !== 'playing' || this.mode !== 'arena') return;
    if (this.clones.length >= GameRoot.CLONE_MAX) {
      this.pushToast('分身已满 · 最多 6 个', '#FFB74D');
      return;
    }
    const cost = this.cloneCost();
    if (this.coins < cost) {
      this.pushToast(`金币不足 · 召唤需 ${cost} 金币`, '#FFB74D');
      return;
    }
    const src = this.playerNode;
    if (!src) return;
    const slot = GameRoot.CLONE_SLOTS[this.clones.length];
    this.coins -= cost;
    try { sys.localStorage.setItem(GameRoot.COIN_STORAGE_KEY, String(Math.floor(this.coins))); } catch (e) { /* 忽略 */ }
    const node = instantiate(src);
    node.name = `Clone_${this.clones.length}`;
    node.parent = director.getScene()!;
    node.active = true;
    node.setScale(0.92, 0.92, 0.92);
    node.setPosition(this.player.pos.x + slot.x, this.player.pos.y, this.player.pos.z + slot.z);
    this.clones.push({
      node, ox: slot.x, oz: slot.z, cd: 0.15, atkT: 0,
      wt: 1 + Math.random() * 1.5, wox: slot.x, woz: slot.z,
      arm: node.getChildByName('ArmR'),
      armL: node.getChildByName('ArmL'),
      legL: node.getChildByName('LegL'), legR: node.getChildByName('LegR'),
      ph: Math.random() * Math.PI * 2,
    });
    // 召唤演出：金色光环上浮 + 音效
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.spawnFxColor(
        node.position.x + Math.sin(a) * 0.9,
        this.player.pos.y + 0.2,
        node.position.z + Math.cos(a) * 0.9,
        i % 2 ? '#FFD54F' : '#9FDCFF',
      );
    }
    this.playSfx('sfx_start', 0.6);
    this.pushToast(`分身加入 · -${cost} 金币`, '#9FDCFF');
  }

  private clearClones(): void {
    for (const c of this.clones) if (c.node.isValid) c.node.destroy();
    this.clones.length = 0;
  }

  /** 分身每帧：自由追击附近怪物并自主攻击；无目标时回到主角身边分散站位 */
  private updateClones(d: number): void {
    if (this.clones.length === 0) return;
    this.cloneSfxT = Math.max(0, this.cloneSfxT - d);
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    for (let i = 0; i < this.clones.length; i++) {
      const c = this.clones[i];
      if (!c.node.isValid) continue;
      let cx = c.node.position.x;
      let cz = c.node.position.z;
      // 出刀瞬间放大回弹，模拟发力
      if (c.atkT > 0) {
        c.atkT = Math.max(0, c.atkT - d);
        const s = 0.92 + Math.sin((1 - c.atkT / 0.18) * Math.PI) * 0.1;
        c.node.setScale(s, s, s);
      }
      c.cd -= d;

      // 空闲时围着主角随机漫步：与主角距离在 2.2~7.5m 间自动变化，不再固定在同一个圈上
      c.wt -= d;
      if (c.wt <= 0) {
        c.wt = 2 + Math.random() * 2.5;
        const wa = Math.random() * Math.PI * 2;
        const wr = 2.2 + Math.random() * 5.3;
        c.wox = Math.sin(wa) * wr;
        c.woz = Math.cos(wa) * wr;
      }
      // 自主索敌：24m 内自由活动追击；离主角太远（>26m）先回来，避免走丢
      const homeX = px + c.wox;
      const homeZ = pz + c.woz;
      const pxd = cx - px;
      const pzd = cz - pz;
      const tooFar = pxd * pxd + pzd * pzd > 26 * 26;
      const mob = tooFar ? null : this.nearestHostile(cx, cz, 24);
      let tx = homeX;
      let tz = homeZ;
      let speed = 5.4;
      if (mob) {
        const mdx = mob.x - cx;
        const mdz = mob.z - cz;
        const md = Math.sqrt(mdx * mdx + mdz * mdz) || 1;
        // 贴身站位：停在目标 1.3m 处，贴身时出刀
        tx = mob.x - (mdx / md) * 1.3;
        tz = mob.z - (mdz / md) * 1.3;
        speed = 6.4;
        c.node.setRotationFromEuler(0, Math.atan2(mdx, mdz) * 180 / Math.PI, 0);
        if (md <= 1.8 && c.cd <= 0) {
          c.cd = 0.42;
          c.atkT = 0.18;
          const crit = Math.random() < 0.2;
          const dmg = Math.round(this.attackValue * (crit ? 1.2 : 0.7));
          const died = mob.takeDamage(dmg, (mdx / md) * 2.5, (mdz / md) * 2.5, 0);
          this.spawnCloneSlash(mob, mdx / md, mdz / md, crit, i);
          this.pushDmgText(mob, dmg, crit);
          if (died) this.onMobKilled(mob);
          // 挥砍音效：多分身同时出手时节流，暴击额外叠加命中声
          if (this.cloneSfxT <= 0) {
            this.playSfx('sfx_swing', crit ? 0.45 : 0.32);
            if (crit) this.playSfx('sfx_hit', 0.24);
            this.cloneSfxT = crit ? 0.12 : 0.18;
          }
        }
      }
      // 朝目标点移动（追击或归位）
      const dx = tx - cx;
      const dz = tz - cz;
      const dist = Math.sqrt(dx * dx + dz * dz);
      let yaw = Math.atan2(c.ox, c.oz);
      let moving = false;
      if (dist > 0.05) {
        const step = Math.min(dist, speed * d);
        cx += (dx / dist) * step;
        cz += (dz / dist) * step;
        moving = true;
        yaw = Math.atan2(dx, dz);
      }
      if (mob) yaw = Math.atan2(mob.x - cx, mob.z - cz);
      // 动态感：走路上下颠簸 + 身体左右摇摆 + 前倾 + 手臂前后摆动
      c.ph += moving ? d * 9.5 : d * 2.2;
      const walk = moving ? Math.abs(Math.sin(c.ph)) : 0;
      const bobY = moving ? walk * 0.07 : Math.sin(this.timeAcc * 2.2 + i * 1.7) * 0.03;
      const sway = moving ? Math.sin(c.ph) * 5 : 0;
      const lean = moving ? 5 : 0;
      c.node.setRotationFromEuler(lean, yaw * 180 / Math.PI, sway);
      if (c.arm && c.arm.isValid) {
        // 攻击前挥 70°、走路前后摆 26°（此前把弧度值直接当角度传，手臂几乎不动）
        const armX = c.atkT > 0
          ? 70 * Math.sin((1 - c.atkT / 0.18) * Math.PI)
          : moving ? Math.sin(c.ph) * 26 : 3;
        c.arm.setRotationFromEuler(armX, 0, 0);
        // 左臂与右臂反相，走路时一前一后
        if (c.armL && c.armL.isValid) {
          c.armL.setRotationFromEuler(c.atkT > 0 ? -18 : moving ? -Math.sin(c.ph) * 26 : -2, 0, 0);
        }
      }
      // 双腿同理：走动时前后分开摆动，站立回正
      if (c.legL && c.legL.isValid) {
        const legX = moving ? Math.sin(c.ph) * 0.5 * 180 / Math.PI : 0;
        c.legL.setRotationFromEuler(legX, 0, 0);
        if (c.legR && c.legR.isValid) c.legR.setRotationFromEuler(-legX, 0, 0);
      }
      const gy = this.world.findGroundY(cx, cz);
      const baseY = gy > 0 ? gy : this.player.pos.y - 1;
      c.node.setPosition(cx, baseY + 0.06 + bobY, cz);
      // 跑动踩起的细小尘土，强化位移感
      if (moving && Math.random() < d * 5 && this.fx.length < 260) {
        this.spawnFxTrail(
          cx + (Math.random() - 0.5) * 0.3, baseY + 0.1, cz + (Math.random() - 0.5) * 0.3,
          '#CFD8DC', (Math.random() - 0.5) * 0.6, 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 0.6,
          0.28, 0.08,
        );
      }
    }
  }

  /** 分身斩击特效：大号弧形刀光 + 命中白闪 + 碎屑 + 冲击环，保证一眼可见 */
  private spawnCloneSlash(mob: Mob, fx: number, fz: number, crit: boolean, idx: number): void {
    const hx = mob.x;
    const hy = mob.y + mob.def.height * mob.scale * 0.52;
    const hz = mob.z;
    const main = crit ? '#FFEB3B' : idx % 2 ? '#4FC3F7' : '#80DEEA';
    const col = crit ? '#FFF59D' : '#B3E5FC';
    // 垂直攻击方向的切线，用于撑开弧形刀光
    const nx = -fz;
    const nz = fx;
    const steps = crit ? 7 : 5;
    for (let k = 0; k < steps; k++) {
      const t = steps === 1 ? 0 : (k / (steps - 1) - 0.5) * 2; // -1 ~ 1
      const px = hx + nx * t * 1.4;
      const pz = hz + nz * t * 1.4;
      const py = hy + 0.45 - t * t * 0.5;
      this.spawnFxTrail(px, py, pz, col, nx * 4.8, 1.0, nz * 4.8, crit ? 0.36 : 0.3, crit ? 0.28 : 0.22);
    }
    // 命中核心白闪
    for (let k = 0; k < 3; k++) this.spawnFxColor(hx, hy, hz, '#FFFFFF');
    // 大块碎屑（比普通粒子明显得多）
    this.spawnUltDebris(hx, hy, hz, [main, col, '#FFFFFF'], crit ? 7 : 4, 0.8);
    // 脚下冲击环
    this.spawnUltRing(hx, mob.y + 0.06, hz, crit ? 1.6 : 1.15, main, 0.32);
    // 命中火花四溅（放大粒子）
    const sparks = crit ? 9 : 6;
    for (let k = 0; k < sparks; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.6 + Math.random() * 3.4;
      this.spawnFxTrail(
        hx, hy, hz, k % 3 === 0 ? '#FFFFFF' : main,
        Math.cos(a) * sp, 2.0 + Math.random() * 2.6, Math.sin(a) * sp,
        0.26 + Math.random() * 0.14, 0.17,
      );
    }
  }

  /** 距 (x,z) 最近的存活敌对怪（分身索敌用） */
  private nearestHostile(x: number, z: number, range: number): Mob | null {
    let best: Mob | null = null;
    let bestD = range * range;
    for (const m of this.mobs.mobs) {
      if (!m.alive || !m.def.hostile) continue;
      const dx = m.x - x;
      const dz = m.z - z;
      const dd = dx * dx + dz * dz;
      if (dd < bestD) { bestD = dd; best = m; }
    }
    return best;
  }

  /** v2.3 斗兽场最高波次存档读写 */
  private loadArenaBest(): number {
    try {
      const raw = sys.localStorage.getItem(GameRoot.ARENA_STORAGE_KEY);
      if (!raw) return 0;
      const n = (JSON.parse(raw) as { best?: number }).best;
      return typeof n === 'number' && n > 0 ? Math.min(99, Math.floor(n)) : 0;
    } catch {
      return 0;
    }
  }

  private saveArenaBest(): void {
    try {
      const best = Math.max(this.wave, this.loadArenaBest());
      sys.localStorage.setItem(GameRoot.ARENA_STORAGE_KEY, JSON.stringify({ best }));
    } catch { /* 存储失败不影响游戏 */ }
  }

  private waveCleared(): void {
    this.playSfx('sfx_win');
    this.waveActive = false;
    // v4.4 兜底：按击杀数判定通关时可能还有卡住的残留怪，直接清掉，
    // 否则它们会在 5 秒整备期继续偷袭玩家
    if (this.mobs.countHostile() > 0) this.mobs.clear();
    const used = Math.max(1, Math.round(this.timeMax - this.timeLeft));
    this.banner = `第 ${this.wave} 波 · 通关！`;
    this.bannerSub = `用时 ${used}s · 击杀 ${this.kills} · 剩余 ${Math.ceil(this.hp)} 生命`;
    this.bannerT = 2.2;
    // 波次结算浮层：1.6 秒内显示本波击杀 / 耗时 / 连杀，给玩家明确的阶段反馈
    this.waveSettle = { wave: this.wave, kills: this.waveKills, used, prev: this.lastWaveUsed };
    this.waveSettleT = 1.6;
    this.lastWaveUsed = used;
    this.hp = Math.min(this.maxHp, this.hp + 10);
    this.pushToast('波次奖励：+10 生命', '#7BE38A');
    this.saveArenaBest();
    // v2.3 终局：100 波通关，三传说宝箱
    if (this.wave >= 100) {
      this.banner = '🏆 百战不殆！';
      this.bannerSub = '斗兽场 100 波全部通关 · 传说宝箱 ×3';
      this.bannerT = 5;
      const dir = this.player.forward(this.tmpDir);
      const px = -dir.z, pz = dir.x;
      this.spawnChestAt(this.player.pos.x + dir.x * 2.5, this.player.pos.z + dir.z * 2.5);
      this.spawnChestAt(this.player.pos.x + px * 2.5, this.player.pos.z + pz * 2.5);
      this.spawnChestAt(this.player.pos.x - px * 2.5, this.player.pos.z - pz * 2.5);
      this.freeT = 30;
      this.pushToast('🏆 达成成就「百战不殆」', '#FFD54F');
      return;
    }
    this.spawnChest();
    // v2.3 每 10 波 BOSS 战：双宝箱奖励
    if (this.wave % 10 === 0) {
      const dir = this.player.forward(this.tmpDir);
      const px = -dir.z, pz = dir.x; // 右手法线
      this.spawnChestAt(this.player.pos.x + px * 2.5, this.player.pos.z + pz * 2.5);
    }
    // v3.3 斗兽场：清场后仅 5 秒整备，节奏更快更爽；寻宝模式保留 3 分钟自由活动
    this.freeT = this.mode === 'arena' ? 5 : 180;
    if (this.mode === 'arena') this.pushToast('清场完毕 · 5 秒后下一波', '#FFD54F');
  }

  /** 在玩家正前方 2.5m 生成通关宝箱（最多同时 5 个，超出则最早的自动开启） */
  private spawnChest(): void {
    const dir = this.player.forward(this.tmpDir);
    this.spawnChestAt(this.player.pos.x + dir.x * 2.5, this.player.pos.z + dir.z * 2.5);
  }

  /** 在指定坐标生成通关宝箱 */
  private spawnChestAt(cx: number, cz: number): void {
    let gy = this.world.findGroundY(cx, cz);
    if (gy < 0 || gy <= SEA_LEVEL + 1) gy = this.player.pos.y;
    while (this.chests.count >= 5) {
      const old = this.chests.takeOldest();
      if (!old) break;
      this.grantChestLoot(old.wave, false);
    }
    this.chests.spawn(cx, gy, cz, this.wave);
  }

  /** 开箱：箱盖弹起 + 8 个金色粒子，并给出 1 武器 + 1 装备 */
  private onChestOpened(ent: { wave: number; x: number; y: number; z: number }): void {
    this.playSfx('sfx_chest');
    for (let i = 0; i < 8; i++) this.spawnFxColor(ent.x, ent.y + 0.7, ent.z, '#FFD54F');
    this.grantChestLoot(ent.wave, true);
    // v2.3 寻宝开箱计数：驱动地图解锁
    if (this.mode === 'treasure') {
      const unlocked = addChestCount(this.mapSave, this.mapSave.selected);
      saveMapSave(this.mapSave);
      if (unlocked) {
        const m = MAPS[unlocked];
        this.pushToast(`🗺 新地图解锁：${m.icon} ${m.name}！`, '#7BE38A');
        this.playSfx('sfx_win', 0.8);
      }
    }
  }

  private grantChestLoot(wave: number, showPanel: boolean): void {
    // v3.1 每日任务：开箱计数
    this.daily.chests++;
    this.dailyDirty = true;
    const loot = rollChestLoot(wave, this.ownedWeaponIds());
    if (!loot) return;
    // v2.0 宝箱保底 1 瓶治疗；第 3 波起可出炸弹，第 4 波起能量，第 6 波起护盾
    this.addConsumable('p_heal', 1);
    if (wave >= 6 && Math.random() < 0.25) this.addConsumable('p_shield', 1);
    else if (wave >= 3 && Math.random() < 0.25) this.addConsumable('p_bomb', 1);
    else if (wave >= 4 && Math.random() < 0.2) this.addConsumable('p_energy', 1);
    if (this.mode === 'treasure') {
      // 寻宝模式：两件全拿，无二选一；用非阻塞飘条展示战利品，不打断探索
      this.pickupWeapon(loot.weapon);
      this.applyEquip(loot.equip);
      this.lootShow = [loot.weapon, loot.equip];
      this.lootT = 2.6;
      return;
    }
    if (!showPanel) {
      // 斗兽场旧宝箱被挤爆自动开启：默认发第一件
      this.pickupWeapon(loot.weapon);
      this.pushToast(`宝箱自动开启 · ${loot.weapon.name}`, '#FFD54F');
      return;
    }
    // 斗兽场：二选一面板（免费选 1 件，另一件看广告）
    this.reward = { weapon: loot.weapon, equip: loot.equip };
    this.rewardPicked = -1;
    this.rewardSecond = false;
    this.rewardT = 30;
    this.overlay = 'reward';
  }

  /** 二选一：免费拿走一件（0=武器 1=装备） */
  private pickReward(idx: number): void {
    if (!this.reward || this.rewardPicked >= 0) return;
    this.rewardPicked = idx;
    const item = idx === 0 ? this.reward.weapon : this.reward.equip;
    if (idx === 0) this.pickupWeapon(item); else this.applyEquip(item);
    this.pushToast(`已选择 ${item.name}`, TIER_COLORS[item.tier]);
    this.playSfx('sfx_pickup', 0.9);
  }

  /** 二选一：看广告拿走另一件 */
  private claimSecondReward(): void {
    if (!this.reward || this.rewardPicked < 0 || this.rewardSecond) return;
    const other = this.rewardPicked === 0 ? this.reward.equip : this.reward.weapon;
    this.openAd('chest', () => {
      this.rewardSecond = true;
      if (this.rewardPicked === 0) this.applyEquip(other); else this.pickupWeapon(other);
      this.pushToast(`额外获得 ${other.name}`, TIER_COLORS[other.tier]);
      this.closeReward();
    });
  }

  private closeReward(): void {
    this.reward = null;
    this.rewardT = 0;
    if (this.overlay === 'reward') this.overlay = 'none';
  }

  // ---------------- 战斗 ----------------
  /** 调试/自动化测试入口：按 id 直接发放并装备一把武器 */
  debugEquip(id: string): boolean {
    const w = WEAPONS.find((x) => x.id === id);
    if (!w) return false;
    this.recordInventory(w);
    return this.pickupWeapon(w) > 0;
  }

  /** 调试/自动化测试入口：查看广告配置与频率（含自适应间隔） */
  debugAdState(): any {
    return {
      state: this.state,
      playTime: Math.round(this.playTime),
      intervalNowMs: interstitialIntervalMs(this.playTime),
      intervalAt0Min: interstitialIntervalMs(0),
      intervalAt10Min: interstitialIntervalMs(600),
      hasWx: typeof (globalThis as any).wx !== 'undefined',
    };
  }

  /** 调试/自动化测试入口：发放一件样例非武器装备（头盔/铠甲/戒指/工具） */
  debugGrantEquip(slot: SlotId): boolean {
    const base: Record<string, EquipDef> = {
      helmet: { id: 'dbg_helmet', slot: 'helmet', name: '测试头盔', tier: 3, color: '#42A5F5', hp: 20, desc: '+20 生命上限' },
      armor: { id: 'dbg_armor', slot: 'armor', name: '测试铠甲', tier: 3, color: '#42A5F5', armor: 0.2, desc: '-20% 受伤' },
      ring: { id: 'dbg_ring', slot: 'ring', name: '测试戒指', tier: 3, color: '#42A5F5', regen: 0.5, desc: '+0.5/s 回血' },
      tool: { id: 'dbg_tool', slot: 'tool', name: '测试工具', tier: 3, color: '#42A5F5', cdMul: 0.9, desc: '攻速 +10%' },
      weapon: { id: 'dbg_weapon', slot: 'weapon', name: '测试宝剑', tier: 3, color: '#42A5F5', dmg: 20, desc: '攻击 +20' },
    };
    const item = base[slot];
    if (!item) return false;
    this.applyEquip(item);
    return true;
  }

  /** v3.0 金币成长：花金币永久升级一项属性 */
  private buyUpgrade(i: number): void {
    const def = UPGRADE_DEFS[i];
    if (!def) return;
    const level = this.upg[def.key];
    if (level >= def.max) {
      this.pushToast(`${def.name}已满级`, 'rgba(255,255,255,0.6)');
      return;
    }
    const cost = upgradeCost(def, level);
    if (this.coins < cost) {
      this.pushToast(`金币不足 · 还差 ${cost - this.coins}`, '#FFB74D');
      return;
    }
    const prevMax = this.maxHp;
    this.coins -= cost;
    this.upg[def.key] = level + 1;
    saveUpgrades(this.upg);
    try { sys.localStorage.setItem(GameRoot.COIN_STORAGE_KEY, String(Math.floor(this.coins))); } catch (e) { /* 忽略 */ }
    this.coinDirty = false;
    // 生命上限提升：活着时同步补血量，死亡状态不复活
    if (this.maxHp > prevMax && this.state === 'playing') this.hp += this.maxHp - prevMax;
    this.player.speedMul = speedMul(this.upg.speed);
    this.playSfx('sfx_pickup', 0.9);
    this.pushToast(`${def.name}提升至 Lv.${level + 1} · ${def.desc(level + 1)}`, def.color);
  }

  /** v3.4 称号：累计击杀 + 检查解锁（击杀 / 波数双条件） */
  private addTitleKills(n: number): void {
    this.titleStats.totalKills += n;
    this.titleDirty = true;
    this.checkTitleUnlock();
  }

  /** 称号解锁：达到击杀与波数门槛后自动升级，并播放解锁横幅 + 爆发粒子 */
  private checkTitleUnlock(): void {
    const lv = this.titleLv;
    if (lv <= this.titleShownLv) return;
    this.titleShownLv = lv;
    const def = TITLE_DEFS[lv];
    this.banner = `🎖 称号解锁 · ${def.name}`;
    this.bannerSub = `${def.fx} · ${titleEffectText(lv)}`;
    this.bannerT = 3;
    this.playSfx('sfx_win', 0.8);
    this.pushToast(`解锁称号「${def.name}」· ${def.fx}`, def.color);
    const p = this.player.pos;
    const gy = this.world.findGroundY(p.x, p.z);
    this.spawnUltRing(p.x, (gy > 0 ? gy : p.y) + 0.3, p.z, 4.5, def.color, 0.6);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      this.spawnFxTrail(
        p.x + Math.cos(a) * 1.2, (gy > 0 ? gy : p.y) + 0.6, p.z + Math.sin(a) * 1.2,
        i % 2 ? def.color : '#FFFFFF',
        Math.cos(a) * 3.2, 2.4, Math.sin(a) * 3.2, 0.55,
      );
    }
    this.shakeT = Math.max(this.shakeT, 0.3);
    saveTitleStats(this.titleStats);
    this.titleDirty = false;
  }

  /** 称号专属击杀特效：等级越高层次越多（金色碎屑 / 青焰 / 冲击环 / 双重光环 / 金色风暴） */
  private titleKillFx(x: number, y: number, z: number): void {
    const lv = this.titleLv;
    if (lv <= 0) return;
    const def = TITLE_DEFS[lv];
    // Lv1+：金色碎屑
    for (let i = 0; i < 4; i++) {
      this.spawnFxTrail(
        x + (Math.random() - 0.5) * 0.7, y + Math.random() * 0.6, z + (Math.random() - 0.5) * 0.7,
        '#FFD54F', (Math.random() - 0.5) * 2, 1.6, (Math.random() - 0.5) * 2, 0.4,
      );
    }
    // Lv2+：青焰
    if (lv >= 2) {
      for (let i = 0; i < 3; i++) {
        this.spawnFxTrail(
          x + (Math.random() - 0.5) * 0.5, y + 0.3, z + (Math.random() - 0.5) * 0.5,
          i % 2 ? '#80DEEA' : def.color, 0, 2.6, 0, 0.42,
        );
      }
    }
    // Lv4+：冲击环
    if (lv >= 4) this.spawnUltRing(x, y, z, 2.0, def.color, 0.4);
    // Lv6+：双重光环
    if (lv >= 6) this.spawnUltRing(x, y + 0.25, z, 3.1, '#FFFFFF', 0.5);
    // Lv7：金色风暴
    if (lv >= 7) {
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        this.spawnFxTrail(
          x + Math.cos(a) * 0.4, y + 0.4, z + Math.sin(a) * 0.4,
          i % 2 ? '#FFF59D' : def.color,
          Math.cos(a) * 4.2, 2.2, Math.sin(a) * 4.2, 0.5,
        );
      }
    }
  }

  /** v3.1 签到：领取当日金币并更新连续天数 */
  private doDailyCheckIn(): void {
    if (rolloverDaily(this.daily)) saveDaily(this.daily);
    const reward = doCheckIn(this.daily);
    if (reward <= 0) {
      this.pushToast('今天已经签到过了', 'rgba(255,255,255,0.65)');
      return;
    }
    this.coins += reward;
    this.coinDirty = true;
    try { sys.localStorage.setItem(GameRoot.COIN_STORAGE_KEY, String(Math.floor(this.coins))); } catch (e) { /* 忽略 */ }
    this.playSfx('sfx_pickup', 0.9);
    this.pushToast(`签到成功 +${reward} 金币 · 连续 ${this.daily.streak} 天`, '#FFD54F');
  }

  /** v3.1 领取每日任务奖励 */
  private claimDailyTask(i: number): void {
    const def = DAILY_TASKS[i];
    if (!def) return;
    const reward = claimTask(this.daily, def.key);
    if (reward <= 0) {
      if (isTaskClaimed(this.daily, def.key)) this.pushToast('该任务奖励已领取', 'rgba(255,255,255,0.6)');
      else this.pushToast('任务还未完成', '#FFB74D');
      return;
    }
    this.coins += reward;
    this.coinDirty = true;
    try { sys.localStorage.setItem(GameRoot.COIN_STORAGE_KEY, String(Math.floor(this.coins))); } catch (e) { /* 忽略 */ }
    this.playSfx('sfx_pickup', 0.9);
    this.pushToast(`任务完成 +${reward} 金币`, '#7BE38A');
  }

  /** 攻击面前最近的生物；返回是否命中 */
  private tryAttack(): boolean {
    if (this.attackCd > 0 || this.state !== 'playing' || this.overlay !== 'none') return false;

    // v2.8 机甲形态：攻击键改为发射导弹
    if (this.mechActive > 0) {
      if (this.missileCd > 0) return false;
      this.fireMechMissile();
      return true;
    }

    // v3.9 翅膀形态：攻击键改为「俯冲」——脱离悬停快速下压，触地炸出环形冲击波
    if (this.wingActive > 0) {
      if (this.wingDive) return false;
      this.wingDive = true;
      this.attackCd = 0.5;
      this.swingT = 0.22;
      this.playSfx('sfx_swing', 0.75);
      this.pushToast('俯冲斩！落地释放冲击波', this.wingDef.accent);
      return true;
    }

    // 持雷状态：本次攻击改为掷炸弹
    if (this.bombArmed) {
      this.bombArmed = false;
      this.attackCd = 0.6;
      this.swingT = 0.2;
      this.throwBomb(this.player.forward(this.tmpDir));
      return true;
    }

    const wd = this.equip.weapon;
    // 有弹道速度的武器（弓/弩/喷管/法杖）走远程发射，其余近战挥砍
    const ranged = !!wd && !!wd.projSpeed;
    this.attackCd = (ranged ? (wd!.fireCd || 0.6) : 0.42) * this.attackCdMul;
    // 能量药水同时缩短挥砍/开火动画，避免攻速加快后手感脱节
    this.swingT = (ranged ? 0.12 : 0.22) * (this.energyT > 0 ? 1 / 1.8 : 1);
    // 能量药水生效中：出手带金色粒子
    if (this.energyT > 0) {
      for (let i = 0; i < 3; i++) this.spawnFxColor(this.player.eyeX, this.player.eyeY - 0.3, this.player.eyeZ, '#FFD54F');
    }
    this.playSfx('sfx_swing', ranged ? 0.55 : 0.7);

    // 近战辅助瞄准：正面 ±30° 内 4.3m 有敌人时自动对准最近目标，触屏挥砍不再擦身而过
    if (!ranged) this.assistMeleeAim();
    const dir = this.player.forward(this.tmpDir);
    if (ranged) {
      this.fireProjectile(wd!, dir);
      return true;
    }

    let best: Mob | null = null;
    let bestScore = -1;
    for (const mob of this.mobs.mobs) {
      if (!mob.alive) continue;
      const dx = mob.x - this.player.eyeX;
      const dz = mob.z - this.player.eyeZ;
      if (mob.def.worldBoss) {
        // 巨型 BOSS：体型过高，按水平距离 + 朝向判定（3D 距离会永远打不到）
        const distXZ = Math.sqrt(dx * dx + dz * dz);
        const reach = 3.2 + mob.def.hw * mob.scale;
        if (distXZ > reach) continue;
        const dotXZ = (dx * dir.x + dz * dir.z) / (distXZ || 1);
        if (dotXZ < 0.15 && distXZ > 2.4) continue;
        const score = dotXZ * 2 - distXZ * 0.2;
        if (score > bestScore) {
          bestScore = score;
          best = mob;
        }
        continue;
      }
      const dy = (mob.y + mob.def.height * mob.scale * 0.5) - this.player.eyeY;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > 3.9) continue;
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / (dist || 1);
      // 宽容判定：近距离必中，中距离放宽到约 80° 扇形
      if (dot < 0.15 && dist > 2.4) continue;
      const score = dot * 2 - dist * 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = mob;
      }
    }
    if (!best) return false;

    // 亡灵武士格挡：正面近战有概率弹反（背后攻击必中）
    if (best.def.parryChance) {
      const mYaw = best.yawDeg * Math.PI / 180;
      const mfx = Math.sin(mYaw), mfz = Math.cos(mYaw);
      const pdx = this.player.pos.x - best.x;
      const pdz = this.player.pos.z - best.z;
      const pl = Math.sqrt(pdx * pdx + pdz * pdz) || 1;
      const frontDot = (pdx * mfx + pdz * mfz) / pl;
      if (frontDot > 0.5 && Math.random() < best.def.parryChance) {
        this.playSfx('sfx_hit', 0.5);
        this.spawnFxColor(best.x, best.y + best.def.height * best.scale * 0.6, best.z, '#FFD54F');
        this.pushToast('格挡！', '#FFD54F');
        return true;
      }
    }

    // v4.0 三段连击：连续近战命中计数，第 3 段额外 +35% 伤害并溅金色火花
    if (this.meleeChainT <= 0) this.meleeChain = 0;
    this.meleeChain = (this.meleeChain % 3) + 1;
    this.meleeChainT = 1.4;
    const third = this.meleeChain === 3;
    // v4.0 空中挥砍：给一个下坠速度，攻击后更快落地，避免"在空中飘着打"
    if (!this.player.onGround) this.player.vel.y = Math.min(this.player.vel.y, -7.5);
    const crit = Math.random() < Math.min(0.6, 0.15 + critBonus(this.upg.crit));
    const dmg = Math.round(this.attackValue * (crit ? 1.8 : 1) * (third ? 1.35 : 1));
    const burn = wd?.burn || 0;
    const kx = dir.x * 4.5;
    const kz = dir.z * 4.5;
    const died = best.takeDamage(dmg, kx, kz, burn);
    // 命中顿帧：普通 45ms、暴击 75ms，挥砍更有分量
    this.hitStopT = Math.max(this.hitStopT, crit ? 0.075 : 0.045);
    this.playSfx('sfx_hit', 0.9);
    this.spawnFx(best.x, best.y + best.def.height * best.scale * 0.6, best.z, 0, 4);
    if (third) {
      for (let i = 0; i < 6; i++) {
        this.spawnFxColor(best.x, best.y + best.def.height * best.scale * 0.6, best.z, '#FFD54F');
      }
      this.playSfx('sfx_win', 0.3);
    }
    this.pushDmgText(best, dmg, crit);
    // v2.0 元素结算：冰冻 / 眩晕（BOSS 免疫）/ 溅射 / 连锁
    if (wd?.slow) best.applySlow(wd.slow, 2);
    if (wd?.stun && !best.def.worldBoss && best.def.kind !== 'boss') best.applyStun(wd.stun);
    if (wd?.splash) this.applySplash(best, Math.max(1, Math.round(dmg * 0.5)), wd.splash);
    if (wd?.chain) this.applyChain(best, dmg, wd.chain);
    // v2.3 暗影：受击 30% 概率瞬移到玩家侧后
    if (!died && best.def.blink && Math.random() < best.def.blink) {
      const bx = this.player.pos.x - dir.x * 1.6 + (Math.random() - 0.5);
      const bz = this.player.pos.z - dir.z * 1.6 + (Math.random() - 0.5);
      const by = this.world.findGroundY(bx, bz);
      if (by > 0) {
        this.spawnFxColor(best.x, best.y + 1, best.z, '#BA68C8');
        best.node.setPosition(bx, by, bz);
        best.vel.set(0, 0, 0);
        this.spawnFxColor(bx, by + 1, bz, '#BA68C8');
      }
    }
    if (died) this.onMobKilled(best);
    return true;
  }

  /** 近战辅助瞄准：正面 ±30° 内最近敌人自动对准（触屏挥砍容错） */
  private assistMeleeAim(): void {
    let bestD = 4.3 * 4.3;
    let bx = 0;
    let bz = 0;
    let found = false;
    for (const m of this.mobs.mobs) {
      if (!m.alive || !m.def.hostile) continue;
      const dx = m.x - this.player.pos.x;
      const dz = m.z - this.player.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > bestD) continue;
      // 身高差过大（俯冲怪 / 巨型 BOSS）不参与微调，交给原来的扇形判定
      if (Math.abs(m.y - this.player.pos.y) > 2.2) continue;
      bestD = d2;
      bx = dx;
      bz = dz;
      found = true;
    }
    if (!found) return;
    const want = Math.atan2(-bx, -bz);
    let diff = want - this.player.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) > 0.55) {
      // v4.4 贴身 2.6m 内不限角度：怪绕到背后贴着站，站着不动也能挥到，
      // 否则「怪贴脸却打不中」会让整波卡死到超时
      if (bestD > 2.6 * 2.6) return;
    }
    this.player.yaw = want;
  }

  /** 连杀计数：击杀刷新窗口，连杀数决定 HUD 浮层强度 */
  private addCombo(): void {
    this.comboN++;
    this.comboT = 2.5;
    if (this.comboN > this.comboBest) this.comboBest = this.comboN;
    if (this.comboN > this.comboBestEver) this.comboBestEver = this.comboN;
    // 连杀里程碑：5/10/20/30/50 连各给一次提示 + 音效，10 连起每次击杀额外 +1 金币
    // （正反馈阶梯让玩家愿意「不断线」，而不是打一只退一步）
    const marks: Record<number, string> = {
      5: '5 连杀！节奏起来了',
      10: '10 连杀 · 金币加成开启',
      20: '20 连杀 · 势不可挡',
      30: '30 连杀 · 屠戮盛宴',
      50: '50 连杀 · 斗兽场神话',
    };
    const mark = marks[this.comboN];
    if (mark) {
      this.pushToast(mark, this.comboN >= 20 ? '#FF7043' : '#FFD54F');
      this.playSfx('sfx_win', this.comboN >= 50 ? 0.9 : 0.5);
    }
    // 50 连杀额外弹大横幅（金色）：稀有成就，值得一次专属反馈
    if (this.comboN === 50) {
      this.banner = '🔥 斗兽场神话';
      this.bannerSub = '50 连杀达成 · 你就是传说';
      this.bannerT = 3.0;
    }
    if (this.comboN >= 10) {
      this.coins += 1;
      this.coinDirty = true;
    }
  }

  /** 远程武器发射：从眼睛位置沿视线生成弹道（喷管多弹丸扇形，法杖带弱锁定） */
  private fireProjectile(wd: EquipDef, dir: Vec3): void {
    const shots = Math.max(1, wd.shots || 1);
    const half = (wd.spread || 0) * Math.PI / 180;
    const color =
      wd.id === 'w_crossbow' ? '#B0BEC5'
        : wd.id === 'w_firegun' ? '#FF7043'
          : wd.id === 'w_staff' ? '#BA68C8'
            : '#C8A165';
    const ox = this.player.eyeX + dir.x * 0.55;
    const oy = this.player.eyeY + dir.y * 0.55 - 0.05;
    const oz = this.player.eyeZ + dir.z * 0.55;

    for (let i = 0; i < shots; i++) {
      // 绕 Y 轴均匀展开：3 连珠 → -spread / 0 / +spread
      const a = shots === 1 ? 0 : -half + (2 * half) * (i / (shots - 1));
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const d = new Vec3(dir.x * ca + dir.z * sa, dir.y, -dir.x * sa + dir.z * ca);
      d.normalize();
      this.projectiles.spawn({
        x: ox, y: oy, z: oz,
        dir: d,
        speed: wd.projSpeed || 15,
        dmg: this.attackValue,
        pierce: wd.pierce || 0,
        range: wd.projRange || 18,
        color,
        homing: wd.homing || 0,
        burn: wd.burn || 0,
        chain: wd.chain || 0,
      });
    }
  }

  /** 弹道命中怪物：暴击判定 + 伤害 + 飘字 + 灼烧/连锁 */
  private onProjectileHit(mob: Mob, baseDmg: number, burn = 0, chain = 0): void {
    const crit = Math.random() < Math.min(0.6, 0.15 + critBonus(this.upg.crit));
    const dmg = Math.round(baseDmg * (crit ? 1.8 : 1));
    this.spawnFxColor(mob.x, mob.y + mob.def.height * mob.scale * 0.5, mob.z, '#ECEFF1');
    this.playSfx('sfx_hit', 0.8);
    const died = mob.takeDamage(dmg, 0, 0, burn);
    this.hitStopT = Math.max(this.hitStopT, 0.03);
    this.pushDmgText(mob, dmg, crit);
    if (chain) this.applyChain(mob, dmg, chain);
    if (died) this.onMobKilled(mob);
  }

  /** 命中飘字：怪物头顶白色数字，暴击金色大字 */
  private pushDmgText(mob: Mob, n: number, crit: boolean): void {
    // v4.1 准星命中反馈：任意一次有效命中都让准星闪一下十字，暴击转金色
    this.hitMarkT = 0.22;
    this.hitMarkCrit = crit;
    // 伤害合并：同一只怪 0.15s 内的连续命中（长按自动连击）直接累加到已有飘字上，
    // 数字不会刷成一串 1、1、1，而是滚成 1 → 3 → 7，读数更快也更爽
    const ref = this.dmgMergeRef;
    if (ref && this.dmgMergeMob === mob && this.dmgMergeT > 0 && this.dmgTexts.indexOf(ref) >= 0) {
      ref.n += n;
      ref.t = 0.6;
      ref.crit = ref.crit || crit;
      this.dmgMergeT = 0.15;
      return;
    }
    // 数量上限保护：百波斗兽场同屏几十只同时挨打时，飘字最多 40 条，超出丢弃最旧的一条
    if (this.dmgTexts.length >= 40) this.dmgTexts.shift();
    // 起点压在胸口高度（0.05m）：头顶 1.35m 处是名牌，两者之间留出明显空隙，不再叠字
    const item = {
      x: mob.x, y: mob.y + mob.def.height * mob.scale + 0.05, z: mob.z, t: 0.6, n, crit,
    };
    this.dmgTexts.push(item);
    this.dmgMergeRef = item;
    this.dmgMergeMob = mob;
    this.dmgMergeT = 0.15;
  }

  /** 爆炸词缀：命中点半径内其余敌人受到 50% 溅射伤害 */
  private applySplash(center: Mob, n: number, radius: number): void {
    for (const m of this.mobs.mobs) {
      if (m === center || !m.alive) continue;
      const dx = m.x - center.x;
      const dz = m.z - center.z;
      if (dx * dx + dz * dz > radius * radius) continue;
      if (Math.abs(m.y - center.y) > 2.5) continue;
      const died = m.takeDamage(n, 0, 0, 0);
      this.pushDmgText(m, n, false);
      if (died) this.onMobKilled(m);
    }
    this.spawnFxColor(center.x, center.y + 0.9, center.z, '#FFB74D');
  }

  /** 连锁词缀：电弧跳向最近敌人，每跳伤害衰减 30% */
  private applyChain(from: Mob, baseDmg: number, jumps: number): void {
    const visited = new Set<Mob>([from]);
    let cur = from;
    let dmg = baseDmg;
    for (let j = 0; j < jumps; j++) {
      dmg = Math.max(1, Math.round(dmg * 0.7));
      let next: Mob | null = null;
      let bestD = 4.5 * 4.5;
      for (const m of this.mobs.mobs) {
        if (!m.alive || visited.has(m)) continue;
        const dx = m.x - cur.x;
        const dz = m.z - cur.z;
        const dd = dx * dx + dz * dz;
        if (dd < bestD) { bestD = dd; next = m; }
      }
      if (!next) break;
      visited.add(next);
      this.spawnFxColor(next.x, next.y + next.def.height * next.scale * 0.6, next.z, '#FFEB3B');
      const died = next.takeDamage(dmg, 0, 0, 0);
      this.pushDmgText(next, dmg, false);
      if (died) this.onMobKilled(next);
      cur = next;
    }
  }

  private onMobKilled(mob: Mob): void {
    if ((mob as any)._dropDone) return;
    (mob as any)._dropDone = true;
    // 掉落物统一落在地面：飞行怪 / 俯冲怪在空中死亡时，金币和装备不会留在半空
    const gy = this.world.findGroundY(mob.x, mob.z);
    const dropY = gy > 0 ? gy : mob.y;
    // 击杀加速大招充能（斗兽场怪多，奖励减到 1/3）
    const bonus = this.mode === 'treasure' ? GameRoot.ULT_KILL_BONUS : GameRoot.ULT_KILL_BONUS_ARENA;
    for (const s of this.ults) s.charge = Math.min(100, s.charge + bonus);
    // v2.5 新怪物倒地音效（低音量，和攻击音区分）
    const dieSfx = this.mobSfxName(mob.def.kind);
    if (dieSfx) this.playSfx(dieSfx, 0.5);
    // BOSS 阵亡专属顿帧 0.22s：打死大 BOSS 应有更明显的「时间停一拍」仪式感
    const isBossKill = mob.def.worldBoss || mob.def.bossBar || mob.scale >= 2;
    if (isBossKill) this.hitStopT = Math.max(this.hitStopT, 0.22);
    // v2.0 死亡爆开：12 个体色方块向外飞散（约 0.4s）
    const bx = mob.x, by = mob.y + mob.def.height * mob.scale * 0.5, bz = mob.z;
    for (let i = 0; i < 12; i++) this.spawnFxColor(bx, by, bz, mob.bodyColor);
    if (mob.def.worldBoss && this.mode === 'treasure') {
      // 世界 BOSS（仅寻宝模式）：大宝箱 3 件奖励直接入包，本局不再刷新
      this.kills++;
      this.daily.kills++;
      this.dailyDirty = true;
      this.addTitleKills(1);
      this.tutOnKill();
      this.titleKillFx(bx, by, bz);
      this.addCombo();
      this.waveKills++;
      this.banner = `👑 讨伐成功 · ${mobName(mob.def.kind)}`;
      this.bannerSub = 'BOSS 大宝箱已开启 · 传说奖励入包';
      this.bannerT = 3.2;
      this.playSfx('sfx_win');
      const loot = rollBossLoot(this.ownedWeaponIds(), this.wave);
      for (const it of loot) {
        if (it.slot === 'weapon') this.pickupWeapon(it); else this.applyEquip(it);
      }
      if (loot.length) {
        this.pushToast(`大宝箱：${loot.map((i) => i.name).join('、')}`, '#FFD54F');
      }
      // 世界 BOSS 金币雨：16 枚大额金币四散弹出
      for (let i = 0; i < 16; i++) {
        this.drops.spawnCoin(mob.x + (Math.random() - 0.5) * 2.6, dropY + 0.5, mob.z + (Math.random() - 0.5) * 2.6, 5);
      }
      return;
    }
    if (mob.def.hostile) {
      this.kills++;
      this.daily.kills++;
      this.dailyDirty = true;
      this.addTitleKills(1);
      this.tutOnKill();
      this.titleKillFx(bx, by, bz);
      this.addCombo();
      this.waveKills++;
      // 毒物怪死亡释放毒雾
      if (mob.def.poisonCloud) {
        const pc = mob.def.poisonCloud;
        this.poisonClouds.push({
          x: mob.x, y: mob.y + 0.4, z: mob.z,
          r: pc.radius, t: pc.duration, dps: pc.dps,
        });
      }
      const item = rollDrop(this.wave);
      if (item) {
        this.drops.spawnEquip(mob.x, dropY + 0.3, mob.z, item);
        this.pushToast(`${mobName(mob.def.kind)} 掉落了 ${item.name}`, TIER_COLORS[item.tier]);
      }
      // v2.0 消耗品掉落（BOSS 额外能量药水；小 BOSS 体型较小但同样算 BOSS）
      const isBossLike = mob.def.worldBoss || mob.def.bossBar || mob.scale >= 2;
      const cons = rollConsumableDrop(this.wave, isBossLike);
      if (cons) this.drops.spawnConsumable(mob.x, dropY + 0.3, mob.z, cons);
      // 金币掉落：普通 2~4 枚，精英/BOSS 更多且面值更高
      const big = isBossLike;
      const coinCount = big ? 8 : mob.scale >= 1.2 ? 5 : 2 + ((Math.random() * 3) | 0);
      const coinValue = big ? 4 : mob.scale >= 1.2 ? 2 : 1;
      for (let i = 0; i < coinCount; i++) {
        this.drops.spawnCoin(
          mob.x + (Math.random() - 0.5) * 1.3,
          dropY + 0.45,
          mob.z + (Math.random() - 0.5) * 1.3,
          coinValue,
        );
      }
    } else {
      // 小动物掉补血包
      this.drops.spawnHeal(mob.x, dropY + 0.3, mob.z, 10);
    }
  }

  private hurtPlayer(n: number, kx = 0, kz = 0, src = ''): void {
    if (this.invT > 0 || this.state !== 'playing') return;
    // v3.3 斗兽场：怪物更多，但单次伤害再降 55%，主打割草爽感
    // v3.4 怪物数量更多，斗兽场单次承伤再降，避免被围殴瞬间秒杀
    const modeMul = this.mode === 'arena' ? 0.3 : 1;
    let dmg = Math.max(1, Math.round(n * MOB_DMG_MUL * modeMul * (1 - this.armorValue)));
    // 翅膀形态：空中机动换来的减伤，落地瞬间也更有安全感
    if (this.wingActive > 0) dmg = Math.max(1, Math.round(dmg * 0.7));
    // 护盾先于 HP 扣减
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, dmg);
      this.shield -= absorbed;
      dmg -= absorbed;
      if (this.shield <= 0) this.shieldT = 0;
    }
    if (dmg <= 0) {
      this.playSfx('sfx_hurt', 0.5);
      this.hurtT = 0.4;
      this.hurtPower = 0.2;
      for (let i = 0; i < 4; i++) this.spawnFxColor(this.player.pos.x, this.player.pos.y + 1, this.player.pos.z, '#4FC3F7');
      return;
    }
    this.hp -= dmg;
    this.hurtVal = dmg;
    this.hurtValT = 1.1;
    if (src) this.lastHurtBy = src;
    this.playSfx('sfx_hurt', 0.8);
    this.hurtT = 1;
    // v4.2 受击强度：按本次伤害占最大生命的比例分级（0.3 擦伤 ~ 1 重击），HUD 红闪/白边按此分档
    this.hurtPower = Math.max(0.3, Math.min(1, (dmg / Math.max(1, this.maxHp)) * 2.4));
    // v4.0 抖动按伤害分级：擦伤轻晃，重击明显（0.16s ~ 0.5s）
    this.shakeT = Math.max(this.shakeT, 0.16 + Math.min(0.34, (dmg / Math.max(1, this.maxHp)) * 2.2));
    // 受击方向指示：击退方向反推伤害来源，换算成相对视线的夹角（正数 = 来源在右手边）
    if (kx !== 0 || kz !== 0) {
      const f = this.player.forward(this.tmpDir);
      const fl = Math.sqrt(f.x * f.x + f.z * f.z) || 1;
      const fx = f.x / fl;
      const fz = f.z / fl;
      const sl = Math.sqrt(kx * kx + kz * kz) || 1;
      const sx = -kx / sl;
      const sz = -kz / sl;
      this.hurtDirA = Math.atan2(fx * sz - fz * sx, fx * sx + fz * sz);
      this.hurtDirT = 1.1;
    }
    this.player.vel.x += kx;
    this.player.vel.z += kz;
    this.player.vel.y += 2.5;
    if (this.hp <= 0) {
      this.playerDown();
    }
  }

  /** v3.3 主人物倒下：斗兽场直接挑战失败，寻宝模式走原复活流程 */
  private playerDown(): void {
    this.hp = 0;
    this.jumpHeld = false;
    this.joyX = 0;
    this.joyY = 0;
    // 死亡慢动作：触发 hitStopT 0.4s，世界推进到 20%，让「倒下」这一瞬间更有重量
    this.hitStopT = Math.max(this.hitStopT, 0.4);
    if (this.mode === 'arena') {
      this.failByDeath = true;
      this.state = 'fail';
    } else {
      this.state = 'dead';
    }
  }

  /** 毒雾更新：倒计时 / 玩家碰撞中毒 / 中毒 DOT */
  private updatePoison(d: number): void {
    // 毒雾倒计时 + 视觉粒子
    for (let i = this.poisonClouds.length - 1; i >= 0; i--) {
      const c = this.poisonClouds[i];
      c.t -= d;
      if (Math.random() < d * 6) {
        this.spawnFxColor(
          c.x + (Math.random() - 0.5) * c.r * 1.5,
          c.y + Math.random() * 1.2,
          c.z + (Math.random() - 0.5) * c.r * 1.5,
          '#81C784',
        );
      }
      if (c.t <= 0) {
        this.poisonClouds.splice(i, 1);
        continue;
      }
      // 玩家踏入毒雾 → 中毒（3s，每秒 dps）
      const pdx = this.player.pos.x - c.x;
      const pdz = this.player.pos.z - c.z;
      if (pdx * pdx + pdz * pdz < c.r * c.r) {
        this.poisonT = Math.max(this.poisonT, 3);
        this.poisonDps = Math.max(this.poisonDps, c.dps);
      }
    }
    // 中毒 DOT
    if (this.poisonT > 0) {
      this.poisonT -= d;
      this.poisonAcc += d * this.poisonDps;
      while (this.poisonAcc >= 1) {
        this.poisonAcc -= 1;
        this.hp -= 1;
        if (this.hp <= 0) {
          this.lastHurtBy = '毒雾';
          this.playerDown();
          break;
        }
      }
      if (this.poisonT <= 0) {
        this.poisonT = 0;
        this.poisonDps = 0;
        this.poisonAcc = 0;
      }
    }
    // v2.3 玩家灼烧 DOT（灼烧词缀怪命中附加，橙色受击闪）
    if (this.burnT > 0) {
      this.burnT -= d;
      this.burnAcc += d * this.burnDps;
      while (this.burnAcc >= 1) {
        this.burnAcc -= 1;
        this.hp -= 1;
        this.hurtT = Math.max(this.hurtT, 0.12);
        if (this.hp <= 0) {
          this.lastHurtBy = '灼烧';
          this.playerDown();
          break;
        }
      }
      if (this.burnT <= 0) {
        this.burnT = 0;
        this.burnDps = 0;
        this.burnAcc = 0;
      }
    }
  }

  // ---------------- v2.0 消耗品栏 ----------------
  /** 获得消耗品（同 id 自动堆叠，受 stackMax 限制）；返回是否成功 */
  private addConsumable(id: ConsumableId, n = 1): boolean {
    const def = CONSUMABLES[id];
    const stack = this.consumables.find((c) => c && c.id === id);
    if (stack) {
      const room = def.stackMax - stack.count;
      if (room <= 0) return false;
      stack.count += Math.min(room, n);
      return true;
    }
    const empty = this.consumables.indexOf(null);
    if (empty < 0) return false;
    this.consumables[empty] = { id, count: Math.min(def.stackMax, n) };
    return true;
  }

  /** 调试/自动化测试入口：直接发放消耗品 */
  debugGiveConsumable(id: ConsumableId, n = 1): boolean {
    return this.addConsumable(id, n);
  }

  /** 调试：按 id 使用消耗品（自动化测试用） */
  debugUseConsumable(id: ConsumableId): boolean {
    const i = this.consumables.findIndex((c) => c && c.id === id);
    if (i < 0) return false;
    this.useConsumable(i);
    return true;
  }

  /** 调试：炸弹快照（不含 node 引用） */
  debugBombState(): Array<{ x: number; y: number; z: number; fuse: number }> {
    return this.bombs.map((b) => ({ x: b.x, y: b.y, z: b.z, fuse: b.fuse }));
  }

  /** 调试：最后一次炸弹爆炸的位置与命中数 */
  debugLastBoom(): { x: number; y: number; z: number; hit: number } | null {
    return this.lastBoom;
  }

  /** 调试：一键炸弹自检（开始游戏 → 落点周围生成僵尸 → 持雷 → 掷出） */
  debugBombTest(): string {
    this.beginPlay();
    const targets: Mob[] = [];
    for (const z of [0.0, 1.5, 3.0]) {
      const m = this.mobs.spawn('zombie', 0.5, z);
      if (m) targets.push(m);
    }
    this.addConsumable('p_bomb', 1);
    this.debugUseConsumable('p_bomb');
    this.attackCd = 0;
    const fired = this.tryAttack();
    return JSON.stringify({
      fired,
      bombs: this.debugBombState(),
      mobs: targets.map((m) => ({ z: m.z, hp: m.hp, alive: m.alive })),
    });
  }

  /** 调试：炸弹自检结果（爆炸位置 + 命中/击杀数） */
  debugBombResult(): string {
    return JSON.stringify({ boom: this.lastBoom, bombs: this.debugBombState() });
  }

  // ---------------- 阶段五调试：新怪 / 波次 / 毒雾 ----------------
  /** 生成一只指定怪物并返回基础属性快照 */
  debugSpawnMob(kind: MobKind, x = 0, z = 3): string {
    const m = this.mobs.spawn(kind, x, z);
    if (!m) return JSON.stringify({ ok: false });
    return JSON.stringify({
      ok: true, kind, name: m.def.name, hp: m.hp, maxHp: m.maxHp, dmg: m.dmg,
      aoe: m.def.aoe || 0, windup: m.def.windup || 0, flying: !!m.def.flying,
      parry: m.def.parryChance || 0, poison: !!m.def.poisonCloud,
      y: Math.round(m.y * 100) / 100,
    });
  }

  /** 跳到第 n 波（仅斗兽场生效） */
  debugJumpToWave(n: number): string {
    if (this.mode !== 'arena') this.enterArena();
    this.arenaCd = 0;
    this.mobs.clear();
    this.spawnQueue.length = 0;
    this.wave = n - 1;
    this.nextWave();
    this.betweenT = 0;
    this.waveActive = true;
    return JSON.stringify({ wave: this.wave, queue: this.spawnQueue, noTimer: this.waveNoTimer });
  }

  /** 毒雾与玩家中毒状态快照 */
  debugPoisonState(): string {
    return JSON.stringify({
      clouds: this.poisonClouds.map((c) => ({ r: c.r, t: Math.round(c.t * 10) / 10, dps: c.dps })),
      poisonT: Math.round(this.poisonT * 10) / 10,
      poisonDps: this.poisonDps,
      hp: Math.round(this.hp),
    });
  }

  /** 一键验证：生成 4 种新怪并返回属性对比 */
  debugStage5Mobs(): string {
    this.beginPlay();
    const kinds: MobKind[] = ['troll', 'gas', 'bat', 'samurai'];
    const out: any[] = [];
    let z = 3;
    for (const k of kinds) {
      const m = this.mobs.spawn(k, 0, z);
      z += 2.5;
      if (m) out.push({ kind: k, name: m.def.name, hp: m.maxHp, dmg: m.dmg, y: Math.round(m.y * 100) / 100 });
    }
    return JSON.stringify(out);
  }

  /** 一键验证毒气云：生成毒物怪 → 杀死 → 玩家移到毒雾中 → 返回毒雾与中毒状态 */
  debugGasCloudTest(): string {
    this.beginPlay();
    this.mobs.clear();
    this.poisonClouds.length = 0;
    const m = this.mobs.spawn('gas', 0, 3);
    if (!m) return JSON.stringify({ ok: false, reason: 'spawn failed' });
    const cx = m.x, cz = m.z;
    // 杀死毒物怪触发 onMobKilled → 释放毒雾
    m.takeDamage(999, 0, 0);
    // 手动触发死亡掉落（游戏循环会自动调，但立即验证需要手动调一次）
    this.onMobKilled(m);
    // 把玩家移到毒雾中心
    this.player.spawn(cx, this.player.pos.y, cz);
    return JSON.stringify({
      cloudAt: { x: Math.round(cx * 100) / 100, z: Math.round(cz * 100) / 100 },
      clouds: this.poisonClouds.map((c) => ({ r: c.r, t: Math.round(c.t * 10) / 10, dps: c.dps })),
    });
  }

  /** 使用第 i 格消耗品（治疗/能量/护盾立即生效，炸弹进入持雷） */
  private useConsumable(i: number): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    const c = this.consumables[i];
    if (!c) return;
    // v4.0 使用冷却：1.2s 内同格不可再用，避免紧张连点白丢药水
    if (this.consCds[i] > 0) {
      this.pushToast(`冷却中 ${this.consCds[i].toFixed(1)}s`, 'rgba(255,255,255,0.6)');
      return;
    }
    switch (c.id) {
      case 'p_heal':
        if (this.hp >= this.maxHp) {
          this.pushToast('生命已满', 'rgba(255,255,255,0.7)');
          return;
        }
        this.hp = Math.min(this.maxHp, this.hp + 40);
        for (let k = 0; k < 5; k++) {
          this.spawnFxColor(this.player.pos.x, this.player.pos.y + 1 + k * 0.12, this.player.pos.z, '#7BE38A');
        }
        this.pushToast('治疗 +40 HP', '#7BE38A');
        break;
      case 'p_energy':
        this.energyT = 10;
        this.pushToast('能量涌动 · 攻速 ×1.8（10s）', '#FFD54F');
        break;
      case 'p_bomb':
        this.bombArmed = true;
        this.pushToast('炸弹已就绪 · 攻击键掷出', '#FF8A65');
        break;
      case 'p_shield':
        this.shield = 30;
        this.shieldT = 20;
        this.pushToast('护盾 +30（20s）', '#4FC3F7');
        break;
    }
    this.playSfx('sfx_pickup', 0.8);
    this.consCds[i] = 1.2;
    c.count--;
    if (c.count <= 0) this.consumables[i] = null;
  }

  /** 掷炸弹：抛物线飞行约 5m，落地后引信 1.2s 爆炸（半径 3m / 60 伤害） */
  private throwBomb(dir: Vec3): void {
    if (!this.bombMesh) {
      this.bombMesh = buildBoxesMesh([
        { x: -0.16, y: -0.16, z: -0.16, w: 0.32, h: 0.32, d: 0.32, color: '#263238' },
        { x: -0.05, y: 0.16, z: -0.05, w: 0.1, h: 0.1, d: 0.1, color: '#5D4037' },
        { x: -0.03, y: 0.26, z: -0.03, w: 0.06, h: 0.06, d: 0.06, color: '#FFB300' },
      ]);
    }
    const node = new Node('bomb');
    node.parent = this.world.root;
    const x = this.player.eyeX + dir.x * 0.4;
    const y = this.player.eyeY - 0.1;
    const z = this.player.eyeZ + dir.z * 0.4;
    node.setPosition(x, y, z);
    const mr = node.addComponent(MeshRenderer);
    mr.mesh = this.bombMesh;
    mr.setSharedMaterial(getVoxMaterial(), 0);
    this.bombs.push({ node, x, y, z, vx: dir.x * 6.5, vy: 3.2, vz: dir.z * 6.5, fuse: -1 });
    this.playSfx('sfx_swing', 0.8);
  }

  private updateBombs(dt: number): void {
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      if (b.fuse < 0) {
        b.vy -= 12 * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        if (this.world.isSolidAt(b.x, b.y, b.z) || b.y < SEA_LEVEL) {
          // 落地：回退一小步，贴地并点燃引信
          b.x -= b.vx * dt;
          b.z -= b.vz * dt;
          const gy = this.world.findGroundY(b.x, b.z);
          if (gy >= 0) b.y = gy + 0.2;
          b.vx = 0;
          b.vz = 0;
          b.fuse = 1.2;
        }
        b.node.setPosition(b.x, b.y, b.z);
        b.node.setRotationFromEuler(0, 0, 0);
        continue;
      }
      b.fuse -= dt;
      const s = 1 + Math.sin((1.2 - b.fuse) * 20) * 0.12;
      b.node.setScale(s, s, s);
      if (b.fuse <= 0) {
        this.bombExplode(b.x, b.y, b.z);
        b.node.destroy();
        this.bombs.splice(i, 1);
      }
    }
  }

  /** 炸弹爆炸：只对怪物造成 60 点范围伤害（半径 3m） */
  private bombExplode(x: number, y: number, z: number): void {
    this.playSfx('sfx_hit', 1);
    this.shakeT = Math.max(this.shakeT, 0.3);
    for (let i = 0; i < 10; i++) this.spawnFxColor(x, y + 0.3, z, '#FF7043');
    for (let i = 0; i < 6; i++) this.spawnFxColor(x, y + 0.5, z, '#FFD54F');
    let hit = 0;
    let kill = 0;
    for (const m of this.mobs.mobs) {
      if (!m.alive) continue;
      const dx = m.x - x;
      const dz = m.z - z;
      if (dx * dx + dz * dz > 3 * 3) continue;
      if (Math.abs(m.y + m.def.height * m.scale * 0.5 - y) > 3) continue;
      hit++;
      const died = m.takeDamage(60, dx * 2, dz * 2, 0);
      this.pushDmgText(m, 60, false);
      if (died) {
        kill++;
        this.onMobKilled(m);
      }
    }
    this.lastBoom = { x, y, z, hit, kill };
  }

  /** 苦力怕爆炸：破坏方块 + 范围伤害 */
  private explode(x: number, y: number, z: number, baseDmg: number): void {
    const R = 2.6;
    const x0 = Math.floor(x - R);
    const x1 = Math.floor(x + R);
    const y0 = Math.max(1, Math.floor(y - R));
    const y1 = Math.floor(y + R);
    const z0 = Math.floor(z - R);
    const z1 = Math.floor(z + R);
    let removed = 0;
    for (let by = y0; by <= y1 && removed < 220; by++) {
      for (let bz = z0; bz <= z1; bz++) {
        for (let bx = x0; bx <= x1; bx++) {
          const ddx = bx + 0.5 - x;
          const ddy = by + 0.5 - y;
          const ddz = bz + 0.5 - z;
          if (ddx * ddx + ddy * ddy + ddz * ddz > R * R) continue;
          const b = this.world.getBlock(bx, by, bz);
          if (b === BlockType.AIR || b === BlockType.WATER) continue;
          this.world.setBlock(bx, by, bz, BlockType.AIR);
          removed++;
        }
      }
    }

    // 波及玩家
    const dx = this.player.pos.x - x;
    const dy = (this.player.pos.y + 0.9) - y;
    const dz = this.player.pos.z - z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 4.2) {
      const dmgMul = this.wave <= 1 ? 0.5 : this.wave === 2 ? 0.75 : 1 + Math.max(0, this.wave - 3) * 0.12;
      this.hurtPlayer(baseDmg * dmgMul * (1 - d / 4.5), (dx / (d || 1)) * 7, (dz / (d || 1)) * 7);
    }
    // 波及其它怪物
    for (const mob of this.mobs.mobs) {
      if (!mob.alive || mob.def.explode) continue;
      const mdx = mob.x - x;
      const mdz = mob.z - z;
      const md = Math.sqrt(mdx * mdx + mdz * mdz);
      if (md < 3.5) {
        const died = mob.takeDamage(Math.round(baseDmg * 0.5), mdx * 2, mdz * 2);
        if (died) this.onMobKilled(mob);
      }
    }
    this.spawnFx(x, y + 0.5, z, 1, 10);
    this.spawnFx(x, y + 0.5, z, 2, 6);
    this.shakeT = Math.max(this.shakeT, 0.35);
  }

  // ---------------- 广告 ----------------
  /**
   * 拉取一次激励视频：真实环境走 wx 激励视频，否则走 3 秒模拟面板。
   * 模拟面板由 update() 倒计时，到期 resolve（方便上线前验收）。
   */
  private showAd(scene: AdScene): Promise<AdResult> {
    if (AdService.isReal(scene)) {
      // 真实广告：wx 原生层全屏覆盖，同步冻结游戏逻辑，防止广告期间怪物继续攻击玩家
      this.overlay = 'ad';
      this.jumpHeld = false;
      this.adPurpose = scene;
      this.adT = 0;
      return AdService.showRewarded(scene);
    }
    this.adPurpose = scene;
    this.adT = scene === 'ult' ? AD_MOCK_SECONDS_ULT : AD_MOCK_SECONDS;
    this.overlay = 'ad';
    this.jumpHeld = false;
    return new Promise<AdResult>((resolve) => {
      this.mockAdResolve = resolve;
    });
  }

  /** 模拟广告倒计时结束：视为「看完」并 resolve */
  private finishMockAd(): void {
    this.adT = 0;
    if (this.overlay === 'ad') this.overlay = 'none';
    const r = this.mockAdResolve;
    this.mockAdResolve = null;
    if (r) r({ status: 'rewarded', scene: this.adPurpose, mock: true });
  }

  /** 统一广告入口：看完发奖；中途关闭 / 不可用给提示 */
  private openAd(scene: AdScene, onGrant: () => void, onFail?: () => void): void {
    this.showAd(scene).then((res) => {
      if (res.status === 'rewarded') {
        onGrant();
      } else if (res.status === 'unavailable') {
        // 广告拉取失败：绝世武器按文档「免费发放」，其余仅提示
        if (scene === 'legend') {
          onGrant();
          this.pushToast('广告暂不可用，已免费发放', '#FF8A3D');
        } else {
          if (onFail) onFail();
          this.pushToast('广告暂不可用，请稍后再试', '#FF8A3D');
        }
      } else {
        if (onFail) onFail();
        this.pushToast('广告未看完，未获得奖励', '#FF8A3D');
      }
      if (this.overlay === 'ad') this.overlay = 'none';
    });
  }

  /** 右侧宝剑按钮：看广告获得绝世武器，不限领取次数 */
  private onLegendClick(): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    this.openAd('legend', () => this.grantLegendary());
  }

  /** 分享面板：主动转发给好友 */
  private doShareFriend(): void {
    const ok = shareToFriend({
      title: `像素荒野寻宝｜已推进到第 ${Math.max(1, this.wave)} 波，击杀 ${this.kills}，来挑战巨龙与泰坦`,
    });
    if (!ok) this.pushToast('当前环境不支持转发，请在微信中运行', '#FFB74D');
    else this.onShareReward();
  }

  /** 分享面板：朋友圈需通过右上角菜单触发，这里给出引导 */
  private showShareTimelineHint(): void {
    this.pushToast('点击右上角「···」→ 分享到朋友圈', '#7FE3FF');
  }

  /** 分享面板：生成战绩海报并保存到相册 */
  private doSaveSharePoster(): void {
    this.pushToast('正在生成分享海报…', '#7FE3FF');
    saveSharePoster({
      title: '像素荒野寻宝',
      subtitle: '方块世界 · 挑战巨龙与泰坦',
      lines: [
        { label: '当前波次', value: String(Math.max(1, this.wave)) },
        { label: '累计击杀', value: String(this.kills) },
        { label: '背包武器', value: `${this.backpack.filter(Boolean).length} 把` },
      ],
      footer: '微信搜索「像素荒野寻宝」立即开玩',
    }).then((result) => {
      if (result === 'saved') {
        this.pushToast('分享海报已保存到相册', '#8FDD6A');
        this.onShareReward();
      }
      else if (result === 'denied') this.pushToast('需要相册权限才能保存海报', '#FFB74D');
      else if (result === 'unsupported') this.pushToast('当前环境不支持生成海报', '#FFB74D');
      else if (result === 'cancelled') this.pushToast('已取消保存', '#9FB3C8');
      else this.pushToast('海报生成失败，请稍后重试', '#EF5350');
    }).catch(() => this.pushToast('海报生成失败，请稍后重试', '#EF5350'));
  }

  /** 发放传说武器：优先未拥有的 tier5；全都有则给随机一把 +5（上限 +10） */
  private grantLegendary(): void {
    const legend = pickLegendary(this.ownedWeaponIds(), this.wave);
    if (legend) {
      const slot = this.pickupWeapon(legend);
      if (slot > 0) this.selectSlot(slot);
      this.switchWeaponFx(legend.color);
      this.pushToast(`绝世武器 · ${legend.name}（攻${legend.dmg}）`, '#FFD54F');
      return;
    }
    const pool = WEAPONS.filter((w) => w.tier === 5);
    const fallback = pool[(Math.random() * pool.length) | 0];
    const idx = this.backpack.findIndex((b) => b && b.def.id === fallback.id);
    if (idx >= 0) {
      const b = this.backpack[idx]!;
      b.bonus = Math.min(10, b.bonus + 5);
      this.selectSlot(idx + 1);
      this.switchWeaponFx(fallback.color);
      this.pushToast(`${fallback.name} 强化 +${b.bonus}`, '#FFD54F');
    } else {
      this.pushToast('传说武器都已收入囊中', 'rgba(255,255,255,0.75)');
    }
  }

  /** 看广告发放大招次数 */
  private grantUltCharges(index: number): void {
    const s = this.ults[index];
    if (!s) return;
    s.charges = Math.min(9, s.charges + GameRoot.ULT_AD_USES);
    this.overlay = 'none';
    this.pushToast(`「${s.name}」解锁 ${GameRoot.ULT_AD_USES} 次`, s.color);
  }

  /** 看广告复活 */
  private reviveByAd(): void {
    this.hp = this.maxHp;
    this.invT = 3;
    this.state = 'playing';
    this.overlay = 'none';
    this.jumpHeld = false;
    this.pushToast('复活成功！3 秒无敌', '#7BE38A');
  }

  /** v3.2 消耗 1 枚复活币原地复活 */
  private reviveByToken(): void {
    if (this.state !== 'dead') return;
    if (!useReviveCoin(this.revive)) {
      this.pushToast('没有复活币 · 分享战绩可获得', '#FFB74D');
      return;
    }
    this.hp = this.maxHp;
    this.invT = 3;
    this.state = 'playing';
    this.overlay = 'none';
    this.jumpHeld = false;
    this.pushToast(`复活成功！剩余 ${this.revive.coins} 枚复活币`, '#FFD54F');
  }

  /** v3.2 分享奖励：每日最多 3 枚复活币 */
  private onShareReward(): void {
    const n = grantShareRevive(this.revive);
    if (n > 0) this.pushToast(`分享奖励 +${n} 复活币（共 ${this.revive.coins}）`, '#7BE38A');
    else this.pushToast('今日分享奖励已领满（3/3）', 'rgba(255,255,255,0.65)');
  }

  /** v3.2 最高战绩同步到微信云存储（好友榜数据源） */
  private syncRankCloud(): void {
    const w: any = (globalThis as any).wx;
    if (!w || typeof w.setUserCloudStorage !== 'function') return;
    try {
      w.setUserCloudStorage({
        KVDataList: [
          { key: 'bestWave', value: String(this.rank.bestWave) },
          { key: 'bestKills', value: String(this.rank.bestKills) },
        ],
      });
    } catch (e) {
      /* 忽略 */
    }
  }

  /** 看广告领随机装备（角色面板广告位） */
  private grantAdEquip(): void {
    const item = rollDrop(this.wave + 2, true);
    if (item) this.applyEquip(item);
    this.overlay = 'character';
  }

  /** v2.2 物品栏图鉴右下角：看广告免费领装备（必得 T3/T4） */
  private grantBagAdEquip(): void {
    const pool: EquipDef[] = [];
    for (const list of [WEAPONS, HELMETS, ARMORS, RINGS, TOOLS]) {
      for (const it of list) if (it.tier >= 3 && it.tier <= 4) pool.push(it);
    }
    const item = pool[(Math.random() * pool.length) | 0];
    if (item) this.applyEquip(item);
    this.overlay = 'bag';
  }

  // ---------------- 方块交互 ----------------
  private placeBlock(): void {
    if (!this.target) return;
    if (this.actionCd > 0) return;
    if (this.selected !== 0) return; // 仅第1格（石块）可放置
    const b = HOTBAR_BLOCKS[2]; // STONE
    const px = this.target.x + this.target.nx;
    const py = this.target.y + this.target.ny;
    const pz = this.target.z + this.target.nz;
    if (py < 0 || py >= 48) return;
    const cur = this.world.getBlock(px, py, pz);
    if (cur !== BlockType.AIR && cur !== BlockType.WATER) return;
    if (this.world.overlapsPlayer(px, py, pz, this.player.pos.x, this.player.pos.y, this.player.pos.z,
      this.player.hw, this.player.height)) return;

    this.world.setBlock(px, py, pz, b);
    this.actionCd = 0.14 * this.attackCdMul;
  }

  private breakBlock(): void {
    if (!this.target) return;
    if (this.actionCd > 0) return;
    if (this.target.y <= 0) return;
    // v2.1 斗兽场规则：只能放置，不能破坏
    if (this.mode === 'arena' && isInArena(this.target.x, this.target.z)) {
      this.pushToast('斗兽场不可破坏', '#FF8A3D');
      this.actionCd = 0.3;
      return;
    }
    this.world.setBlock(this.target.x, this.target.y, this.target.z, BlockType.AIR);
    // v3.6 新手引导②：采集 3 个方块
    if (!this.tutDone && this.tutStep === 1) {
      this.tutBreaks++;
      if (this.tutBreaks >= 3) this.tutStep = 2;
    }
    this.actionCd = 0.14 * this.attackCdMul;
  }

  /** 切换第一/第三人称视角 */
  private toggleViewMode(): void {
    // 斗兽场固定第三人称（需要看到主角与环绕分身）
    if (this.mode === 'arena') {
      this.pushToast('斗兽场固定第三人称视角', 'rgba(255,255,255,0.85)');
      return;
    }
    this.viewMode = this.viewMode === 0 ? 1 : 0;
    if (this.playerNode) this.playerNode.active = this.viewMode === 1;
    if (this.viewModel) this.viewModel.active = this.viewMode === 0;
    this.pushToast(this.viewMode === 1 ? '第三人称视角' : '第一人称视角', 'rgba(255,255,255,0.85)');
  }

  // ---------------- 特效 ----------------
  /** 从池中取粒子节点；无可用节点时新建（MeshRenderer 常驻复用） */
  private takeFxNode(name = 'fx'): Node {
    const n = this.fxPool.pop();
    if (n && n.isValid) {
      n.active = true;
      n.setScale(1, 1, 1);
      return n;
    }
    const node = new Node(name);
    node.parent = this.world.root;
    node.addComponent(MeshRenderer);
    return node;
  }

  /** 粒子过期后回收节点，池满才真正销毁 */
  private recycleFxNode(node: Node): void {
    if (!node || !node.isValid) return;
    if (this.fxPool.length >= GameRoot.FX_POOL_MAX) {
      node.destroy();
      return;
    }
    node.active = false;
    this.fxPool.push(node);
  }

  private spawnFx(x: number, y: number, z: number, meshIdx: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const node = this.takeFxNode();
      node.setPosition(x, y, z);
      const mr = node.getComponent(MeshRenderer)!;
      mr.mesh = this.fxMeshes[meshIdx % this.fxMeshes.length];
      mr.setSharedMaterial(getVoxMaterial(), 0);
      const a = Math.random() * Math.PI * 2;
      const v = 1.5 + Math.random() * 2.5;
      const ttl = 0.3 + Math.random() * 0.25;
      this.fx.push({
        node,
        vel: new Vec3(Math.sin(a) * v, 2 + Math.random() * 3, Math.cos(a) * v),
        ttl,
        ttl0: ttl,
      });
    }
  }

  /** 按品质色生成单个粒子（换装 / 开箱用），网格按颜色缓存复用 */
  private spawnFxColor(x: number, y: number, z: number, color: string): void {
    // 粒子已经很多时按 50% 概率丢弃：视觉密度几乎无感，但低帧设备的粒子开销直接砍半
    // （低帧降载时阈值也跟着 fxBudget 一起收紧）
    if (this.fx.length > 120 * this.fxBudget && Math.random() < 0.5) return;
    let mesh = this.fxColorMeshes[color];
    if (!mesh) {
      mesh = buildBoxesMesh([{ x: -0.06, y: -0.06, z: -0.06, w: 0.12, h: 0.12, d: 0.12, color }]);
      this.fxColorMeshes[color] = mesh;
    }
    const node = this.takeFxNode();
    node.setPosition(x, y, z);
    const mr = node.getComponent(MeshRenderer)!;
    mr.mesh = mesh;
    mr.setSharedMaterial(getVoxMaterial(), 0);
    const a = Math.random() * Math.PI * 2;
    const v = 1.2 + Math.random() * 2;
    const ttl = 0.36 + Math.random() * 0.08; // 约 0.4s，与文档一致
    this.fx.push({
      node,
      vel: new Vec3(Math.sin(a) * v, 1.6 + Math.random() * 2.4, Math.cos(a) * v),
      ttl,
      ttl0: ttl,
    });
  }

  /** 带初速度与寿命的粒子（尾焰 / 尾迹 / 碎屑），网格按颜色缓存复用；size 可放大粒子 */
  private spawnFxTrail(
    x: number, y: number, z: number, color: string,
    vx: number, vy: number, vz: number, ttl = 0.45, size = 0.1,
  ): void {
    // 粒子总数封顶：高负载战斗时优先保证帧率
    // 粒子总数封顶：低帧降载时按 fxBudget 收紧（默认 150 → 低帧 67）
    if (this.fx.length >= GameRoot.FX_MAX * this.fxBudget) return;
    const key = size === 0.1 ? color : `${color}|${size.toFixed(2)}`;
    let mesh = this.fxColorMeshes[key];
    if (!mesh) {
      mesh = buildBoxesMesh([{ x: -size / 2, y: -size / 2, z: -size / 2, w: size, h: size, d: size, color }]);
      this.fxColorMeshes[key] = mesh;
    }
    const node = this.takeFxNode('fxTrail');
    node.setPosition(x, y, z);
    const mr = node.getComponent(MeshRenderer)!;
    mr.mesh = mesh;
    mr.setSharedMaterial(getVoxMaterial(), 0);
    this.fx.push({ node, vel: new Vec3(vx, vy, vz), ttl, ttl0: ttl });
  }

  private updateDmgTexts(dt: number): void {
    if (this.dmgMergeT > 0) this.dmgMergeT -= dt;
    for (let i = this.dmgTexts.length - 1; i >= 0; i--) {
      const t = this.dmgTexts[i];
      t.t -= dt;
      if (t.t <= 0) this.dmgTexts.splice(i, 1);
    }
  }

  /** 金币飞行特效计时 + 存档节流落盘 */
  private updateCoinFx(dt: number): void {
    for (let i = this.coinFlies.length - 1; i >= 0; i--) {
      const f = this.coinFlies[i];
      f.t -= dt;
      if (f.t <= 0) this.coinFlies.splice(i, 1);
    }
    // v3.1 跨日自动重置任务进度
    if (rolloverDaily(this.daily)) {
      this.dailyDirty = false;
      saveDaily(this.daily);
    }
    if (this.coinDirty || this.dailyDirty || this.titleDirty) {
      this.coinSaveT += dt;
      if (this.coinSaveT >= 2) {
        this.coinSaveT = 0;
        if (this.coinDirty) {
          this.coinDirty = false;
          try { sys.localStorage.setItem(GameRoot.COIN_STORAGE_KEY, String(this.coins)); } catch (e) { /* 忽略 */ }
        }
        if (this.dailyDirty) {
          this.dailyDirty = false;
          saveDaily(this.daily);
        }
        if (this.titleDirty) {
          this.titleDirty = false;
          saveTitleStats(this.titleStats);
        }
      }
    }
  }

  /** 读取本地金币存档 */
  private loadCoins(): void {
    try {
      const raw = sys.localStorage.getItem(GameRoot.COIN_STORAGE_KEY);
      const v = raw ? parseInt(raw, 10) : 0;
      if (isFinite(v) && v > 0) this.coins = v;
    } catch (e) { /* 忽略 */ }
  }

  private updateFx(dt: number): void {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.ttl -= dt;
      if (f.ttl <= 0) {
        this.recycleFxNode(f.node);
        this.fx.splice(i, 1);
        continue;
      }
      f.vel.y -= 12 * dt;
      const p = f.node.position;
      f.node.setPosition(p.x + f.vel.x * dt, p.y + f.vel.y * dt, p.z + f.vel.z * dt);
      const s = Math.max(0.05, f.ttl / f.ttl0);
      f.node.setScale(s, s, s);
    }
  }

  // ---------------- v2.5 大招 ----------------
  /** 每帧推进：充能 / 冷却 / 全屏演出 / 3D 特效 / 延迟触发 */
  private tickUlts(d: number): void {
    // 斗兽场 / 无限模式充能速度减半，避免技能连发
    const rate = this.mode === 'treasure' ? GameRoot.ULT_TIME_RATE : GameRoot.ULT_TIME_RATE_ARENA;
    for (const s of this.ults) {
      if (s.cd > 0) s.cd = Math.max(0, s.cd - d);
      if (s.charge < 100) s.charge = Math.min(100, s.charge + rate * d);
    }
    if (this.ultShow) {
      this.ultShow.t -= d;
      if (this.ultShow.t <= 0) this.ultShow = null;
    }
    // 延迟触发（陨石落地、连环落雷）
    if (this.ultTimers.length) {
      const due: Array<() => void> = [];
      for (let i = this.ultTimers.length - 1; i >= 0; i--) {
        const it = this.ultTimers[i];
        it.t -= d;
        if (it.t <= 0) {
          due.push(it.fn);
          this.ultTimers.splice(i, 1);
        }
      }
      for (const fn of due) fn();
    }
    // 3D 大招特效
    for (let i = this.ultFxList.length - 1; i >= 0; i--) {
      const f = this.ultFxList[i];
      f.t += d;
      const p = Math.min(1, f.t / f.ttl);
      if (f.node.isValid) f.tick(f.node, p);
      if (f.t >= f.ttl) {
        if (f.node.isValid) f.node.destroy();
        this.ultFxList.splice(i, 1);
      }
    }
  }

  private later(sec: number, fn: () => void): void {
    this.ultTimers.push({ t: sec, fn });
  }

  private addUltFx(node: Node, ttl: number, tick: (n: Node, p: number) => void): void {
    this.ultFxList.push({ node, t: 0, ttl, tick });
  }

  // ---------------- v2.8 机甲模式 ----------------

  /** 机甲：充能 / 倒计时 / 导弹与激光推进 */
  private tickMech(d: number): void {
    // 寻宝开局免费体验：短暂延迟后自动变身（斗兽场会把它置 -1 取消）
    if (this.mechTrialDelay > 0) {
      this.mechTrialDelay -= d;
      if (this.mechTrialDelay <= 0) {
        this.mechTrialDelay = -1;
        // 翅膀形态进行中：放弃本次免费体验，避免两种变身叠加
        if (this.wingActive <= 0) this.enterMechTrial();
      }
    }
    if (this.mechCd > 0) this.mechCd = Math.max(0, this.mechCd - d);
    if (this.mechActive > 0) {
      // 空降过程中冻结倒计时：15 秒从落地那一刻开始算
      if (!this.mechDrop) this.mechActive -= d;
      if (this.mechActive <= 0) {
        this.mechActive = 0;
        this.exitMech();
      }
    } else {
      const before = this.mechCharge;
      this.mechCharge = Math.min(100, this.mechCharge + GameRoot.MECH_RATE * d);
      // 充能刚满：提示音
      if (before < 100 && this.mechCharge >= 100 && !this.mechReadyPinged) {
        this.mechReadyPinged = true;
        this.playSfx('sfx_pickup', 0.55);
      }
    }

    if (this.missileCd > 0) this.missileCd = Math.max(0, this.missileCd - d);
    this.updateMechMissiles(d);
    if (this.mechActive <= 0) return;

    // 按住攻击超过 0.45s → 激光持续射击（坦克形态无激光，只打重炮）
    if (this.attackTouchId >= 0) this.attackHoldT += d;
    this.laserOn = this.mechForm.laser && this.attackHoldT > 0.45;
    this.updateMechLaser(d);
    this.updateMechJet(d);
    this.syncMechNode();
  }

  /** 点击机甲按钮：充满或有余量时变身 */
  private onMechClick(): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    if (this.wingActive > 0) {
      this.pushToast('翅膀形态进行中，先等它结束', '#B388FF');
      return;
    }
    if (this.mechActive > 0) {
      this.pushToast('机甲形态进行中', '#4DD0E1');
      return;
    }
    if (this.mechCd > 0) return;
    if (this.mechCharge < 100 && this.mechCharges <= 0) {
      this.pushToast(`机甲能量不足 ${Math.floor(this.mechCharge)}%`, '#FFB74D');
      return;
    }
    if (this.mechCharge >= 100) this.mechCharge = 0;
    else this.mechCharges--;
    this.mechReadyPinged = false;
    this.enterMech();
  }

  /** 点击右下角广告徽标：看完获得 1 次变身次数 */
  private onMechAdClick(): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    this.openAd('mech', () => {
      this.mechCharges++;
      this.pushToast('获得机甲变身 ×1', '#4DD0E1');
    });
  }

  private enterMech(duration = GameRoot.MECH_DURATION): void {
    // 防御：若翅膀形态还在，先收起翅膀，保证同一时间只有一种变身
    if (this.wingActive > 0) this.exitWing();
    // v3.7 三种形态随机：机甲 / 战机 / 坦克
    this.mechFormIdx = Math.floor(Math.random() * GameRoot.MECH_FORMS.length);
    this.mechBank = 0;
    const form = this.mechForm;
    this.mechDuration = duration;
    this.mechActive = duration;
    // v3.1 每日任务：机甲变身计数
    this.daily.mechUses++;
    this.dailyDirty = true;
    this.mechCd = 0;
    this.attackHoldT = 0;
    this.laserOn = false;
    this.missileCd = 0;
    this.invT = Math.max(this.invT, 1);
    this.buildMechNode();
    // 变身后默认切到第三人称，便于观察机甲外形与飞行姿态
    this.mechPrevView = this.viewMode;
    this.viewMode = 1;
    if (this.playerNode) this.playerNode.active = false;
    if (this.viewModel) this.viewModel.active = false;
    this.playSfx(form.id === 'plane' ? 'sfx_plane_start' : form.id === 'tank' ? 'sfx_tank_start' : 'sfx_mech_on');
    this.jetWasFlying = false;
    const p = this.player.pos;
    // 变身：环形能量火花 + 地面扬尘
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.spawnFxTrail(
        p.x + Math.cos(a) * 1.1, p.y + 0.9, p.z + Math.sin(a) * 1.1,
        i % 3 === 0 ? '#E0F7FA' : '#4DD0E1',
        Math.cos(a) * 3.2, 1.8, Math.sin(a) * 3.2, 0.5,
      );
    }
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 1.2 + Math.random() * 1.6;
      this.spawnFxTrail(
        p.x + Math.cos(a) * r, p.y - 0.6, p.z + Math.sin(a) * r,
        '#B0BEC5', Math.cos(a) * 1.6, 0.5, Math.sin(a) * 1.6, 0.55,
      );
    }
    this.spawnUltRing(p.x, p.y - 0.9, p.z, 4.2, '#4DD0E1', 0.6);
    this.spawnUltBeam(p.x, p.y - 0.9, p.z, 8, '#80DEEA', 0.5);
    this.shakeT = Math.max(this.shakeT, 0.45);
    this.banner = `${form.name}降临`;
    this.bannerSub = form.id === 'plane'
      ? `高速飞行 · 双联导弹 ${Math.round(duration)}s`
      : form.id === 'tank'
        ? `重装压制 · 重炮轰击 ${Math.round(duration)}s`
        : `导弹 · 激光 · 飞行 ${Math.round(duration)}s`;
    this.bannerT = 2.2;
    this.pushToast(form.id === 'tank' ? '坦克形态：重炮慢速，但伤害更高' : '按住跳跃飞行，长按攻击发射激光', form.color);
  }

  /** 寻宝模式免费体验：15 秒机甲，从高空缓慢降落到地面（不消耗充能与广告次数） */
  private enterMechTrial(): void {
    if (this.state !== 'playing' || this.mechActive > 0 || this.wingActive > 0) return;
    // 开局正好开着面板时稍后再试，避免免费体验被弹窗吞掉
    if (this.overlay !== 'none') {
      this.mechTrialDelay = 0.5;
      return;
    }
    this.enterMech(GameRoot.MECH_TRIAL);
    const p = this.player.pos;
    const g = this.world.findGroundY(p.x, p.z);
    const landY = (g > 0 ? g : p.y) + 1.0;
    this.mechDropLandY = landY;
    this.mechDrop = true;
    p.y = landY + 18;
    this.player.vel.set(0, 0, 0);
    this.player.onGround = false;
    this.invT = Math.max(this.invT, 8);
    this.banner = '机甲空降';
    this.bannerSub = '免费体验 15 秒 · 从天而降';
    this.bannerT = 2.6;
    this.pushToast('机甲降落中 · 落地后可发射导弹与激光', '#4DD0E1');
  }

  /** 空降落地：冲击环 + 扬尘 + 震动 */
  private onMechLand(): void {
    const p = this.player.pos;
    this.spawnUltRing(p.x, p.y - 0.9, p.z, 6.5, '#4DD0E1', 0.6);
    this.spawnUltBeam(p.x, p.y - 0.9, p.z, 6, '#80DEEA', 0.45);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.spawnFxTrail(
        p.x + Math.cos(a) * 1.3, p.y - 0.3, p.z + Math.sin(a) * 1.3,
        i % 2 ? '#B0BEC5' : '#E0F7FA',
        Math.cos(a) * 4.5, 1.1, Math.sin(a) * 4.5, 0.5,
      );
    }
    this.shakeT = Math.max(this.shakeT, 0.55);
    this.playSfx('sfx_boom', 0.75);
  }

  private exitMech(): void {
    this.mechActive = 0;
    this.mechCd = 1;
    this.mechDrop = false;
    this.laserOn = false;
    this.attackHoldT = 0;
    this.attackTouchId = -1;
    this.jetWasFlying = false;
    this.playSfx('sfx_mech_off', 0.9);
    if (this.mechForm.id !== 'mech') this.playSfx('sfx_wind', 0.32);
    // 解除：灰色蒸汽四散
    {
      const ep = this.player.pos;
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.8 + Math.random() * 1.4;
        this.spawnFxTrail(
          ep.x + Math.cos(a) * r, ep.y + 0.6 + Math.random() * 1.2, ep.z + Math.sin(a) * r,
          '#90A4AE', Math.cos(a) * 1.4, 0.8, Math.sin(a) * 1.4, 0.45,
        );
      }
    }
    if (this.mechNode) { this.mechNode.destroy(); this.mechNode = null; }
    for (const m of this.missiles) if (m.node.isValid) m.node.destroy();
    this.missiles.length = 0;
    if (this.laserNode && this.laserNode.isValid) this.laserNode.active = false;
    // 恢复变身前的视角
    if (this.mechPrevView >= 0) {
      this.viewMode = this.mechPrevView;
      this.mechPrevView = -1;
    }
    if (this.playerNode) {
      this.playerNode.active = this.viewMode === 1;
      this.playerNode.setPosition(this.player.pos.x, this.player.pos.y, this.player.pos.z);
      this.playerNode.setRotationFromEuler(0, -this.player.yaw * 180 / Math.PI, 0);
    }
    if (this.viewModel) this.viewModel.active = this.viewMode === 0;
    this.pushToast('机甲形态结束', '#90A4AE');
  }

  /** 组装机甲体素模型（面朝 +z，原点在脚底）；v3.7 按随机形态生成机甲 / 战机 / 坦克 */
  private buildMechNode(): void {
    if (this.mechNode) { this.mechNode.destroy(); this.mechNode = null; }
    const node = new Node('mech');
    node.parent = this.world.root;
    const mr = node.addComponent(MeshRenderer);
    const form = this.mechForm;
    if (form.id === 'plane') {
      mr.mesh = this.ultMesh('planeBodyV1', () => this.planeBoxes());
    } else if (form.id === 'tank') {
      mr.mesh = this.ultMesh('tankBodyV1', () => this.tankBoxes());
    } else {
      mr.mesh = this.ultMesh('mechBodyV2', () => [
      // === 双脚：前伸脚掌 + 脚趾 + 后跟 + 脚踝（低重心，站姿更稳） ===
      { x: -0.39, y: 0, z: -0.30, w: 0.30, h: 0.10, d: 0.52, color: '#263238' },
      { x: 0.09, y: 0, z: -0.30, w: 0.30, h: 0.10, d: 0.52, color: '#263238' },
      { x: -0.37, y: 0, z: 0.20, w: 0.26, h: 0.09, d: 0.16, color: '#37474F' },
      { x: 0.11, y: 0, z: 0.20, w: 0.26, h: 0.09, d: 0.16, color: '#37474F' },
      { x: -0.35, y: 0, z: -0.36, w: 0.22, h: 0.13, d: 0.08, color: '#455A64' },
      { x: 0.13, y: 0, z: -0.36, w: 0.22, h: 0.13, d: 0.08, color: '#455A64' },
      { x: -0.34, y: 0.10, z: -0.26, w: 0.20, h: 0.10, d: 0.24, color: '#546E7A' },
      { x: 0.14, y: 0.10, z: -0.26, w: 0.20, h: 0.10, d: 0.24, color: '#546E7A' },
      // === 小腿：胫甲 + 前护板 + 外侧姿态推进器 ===
      { x: -0.34, y: 0.18, z: -0.26, w: 0.24, h: 0.40, d: 0.28, color: '#37474F' },
      { x: 0.10, y: 0.18, z: -0.26, w: 0.24, h: 0.40, d: 0.28, color: '#37474F' },
      { x: -0.32, y: 0.22, z: 0.00, w: 0.22, h: 0.32, d: 0.05, color: '#546E7A' },
      { x: 0.10, y: 0.22, z: 0.00, w: 0.22, h: 0.32, d: 0.05, color: '#546E7A' },
      { x: -0.38, y: 0.28, z: -0.24, w: 0.08, h: 0.24, d: 0.14, color: '#263238' },
      { x: 0.30, y: 0.28, z: -0.24, w: 0.08, h: 0.24, d: 0.14, color: '#263238' },
      // === 膝甲：发光环形护膝 ===
      { x: -0.36, y: 0.58, z: -0.28, w: 0.28, h: 0.14, d: 0.32, color: '#4DD0E1' },
      { x: 0.08, y: 0.58, z: -0.28, w: 0.28, h: 0.14, d: 0.32, color: '#4DD0E1' },
      { x: -0.32, y: 0.61, z: 0.02, w: 0.20, h: 0.08, d: 0.03, color: '#80DEEA' },
      { x: 0.12, y: 0.61, z: 0.02, w: 0.20, h: 0.08, d: 0.03, color: '#80DEEA' },
      // === 大腿 + 外侧护板 ===
      { x: -0.33, y: 0.72, z: -0.24, w: 0.22, h: 0.30, d: 0.26, color: '#455A64' },
      { x: 0.11, y: 0.72, z: -0.24, w: 0.22, h: 0.30, d: 0.26, color: '#455A64' },
      { x: -0.38, y: 0.74, z: -0.22, w: 0.07, h: 0.26, d: 0.22, color: '#546E7A' },
      { x: 0.31, y: 0.74, z: -0.22, w: 0.07, h: 0.26, d: 0.22, color: '#546E7A' },
      // === 髋部 + 腰发光缝 + 前后/侧裙甲 ===
      { x: -0.28, y: 1.00, z: -0.20, w: 0.56, h: 0.18, d: 0.40, color: '#263238' },
      { x: -0.17, y: 1.15, z: 0.18, w: 0.34, h: 0.03, d: 0.03, color: '#4DD0E1' },
      { x: -0.22, y: 0.84, z: 0.16, w: 0.44, h: 0.26, d: 0.06, color: '#37474F' },
      { x: -0.24, y: 0.86, z: -0.34, w: 0.48, h: 0.22, d: 0.06, color: '#263238' },
      { x: -0.40, y: 0.86, z: -0.20, w: 0.10, h: 0.26, d: 0.30, color: '#37474F' },
      { x: 0.30, y: 0.86, z: -0.20, w: 0.10, h: 0.26, d: 0.30, color: '#37474F' },
      // === 躯干：收腰腹段 + 宽胸甲 + 上盖 + 背部装甲 ===
      { x: -0.24, y: 1.16, z: -0.17, w: 0.48, h: 0.22, d: 0.34, color: '#455A64' },
      { x: -0.10, y: 1.20, z: 0.16, w: 0.20, h: 0.03, d: 0.02, color: '#4DD0E1' },
      { x: -0.36, y: 1.38, z: -0.23, w: 0.72, h: 0.28, d: 0.46, color: '#546E7A' },
      { x: -0.31, y: 1.62, z: -0.20, w: 0.62, h: 0.10, d: 0.40, color: '#78909C' },
      { x: -0.30, y: 1.40, z: 0.21, w: 0.26, h: 0.20, d: 0.04, color: '#90A4AE' },
      { x: 0.04, y: 1.40, z: 0.21, w: 0.26, h: 0.20, d: 0.04, color: '#90A4AE' },
      { x: -0.34, y: 1.20, z: -0.36, w: 0.68, h: 0.42, d: 0.14, color: '#263238' },
      // === 胸口能量核心：外框 + 发光核 + 高亮芯 ===
      { x: -0.13, y: 1.44, z: 0.23, w: 0.26, h: 0.18, d: 0.04, color: '#1C262B' },
      { x: -0.09, y: 1.48, z: 0.25, w: 0.18, h: 0.12, d: 0.03, color: '#4DD0E1' },
      { x: -0.04, y: 1.51, z: 0.27, w: 0.08, h: 0.06, d: 0.02, color: '#80DEEA' },
      // === 肩甲：外扩大肩 + 顶盖 + 发光条 ===
      { x: -0.72, y: 1.44, z: -0.22, w: 0.36, h: 0.34, d: 0.44, color: '#263238' },
      { x: 0.36, y: 1.44, z: -0.22, w: 0.36, h: 0.34, d: 0.44, color: '#263238' },
      { x: -0.76, y: 1.78, z: -0.24, w: 0.40, h: 0.08, d: 0.46, color: '#37474F' },
      { x: 0.36, y: 1.78, z: -0.24, w: 0.40, h: 0.08, d: 0.46, color: '#37474F' },
      { x: -0.70, y: 1.80, z: 0.16, w: 0.28, h: 0.04, d: 0.03, color: '#4DD0E1' },
      { x: 0.42, y: 1.80, z: 0.16, w: 0.28, h: 0.04, d: 0.03, color: '#4DD0E1' },
      // === 驾驶舱：颈 + 头主体 + 面罩 + 双眼 + 头顶盖 + 天线 + 侧耳 ===
      { x: -0.09, y: 1.68, z: -0.09, w: 0.18, h: 0.06, d: 0.18, color: '#263238' },
      { x: -0.17, y: 1.74, z: -0.16, w: 0.34, h: 0.24, d: 0.32, color: '#546E7A' },
      { x: -0.15, y: 1.78, z: 0.14, w: 0.30, h: 0.14, d: 0.04, color: '#1C262B' },
      { x: -0.11, y: 1.83, z: 0.16, w: 0.10, h: 0.05, d: 0.03, color: '#80DEEA' },
      { x: 0.01, y: 1.83, z: 0.16, w: 0.10, h: 0.05, d: 0.03, color: '#80DEEA' },
      { x: -0.13, y: 1.98, z: -0.12, w: 0.26, h: 0.06, d: 0.26, color: '#78909C' },
      { x: -0.19, y: 1.80, z: -0.10, w: 0.03, h: 0.12, d: 0.20, color: '#37474F' },
      { x: 0.16, y: 1.80, z: -0.10, w: 0.03, h: 0.12, d: 0.20, color: '#37474F' },
      { x: -0.13, y: 1.80, z: -0.20, w: 0.26, h: 0.14, d: 0.03, color: '#455A64' },
      { x: -0.02, y: 2.04, z: -0.02, w: 0.04, h: 0.16, d: 0.04, color: '#90A4AE' },
      { x: -0.04, y: 2.20, z: -0.04, w: 0.08, h: 0.05, d: 0.08, color: '#4DD0E1' },
      // === 右臂：上臂 / 肘节 / 前臂 / 前臂护板 / 拳套 ===
      { x: 0.47, y: 1.30, z: -0.20, w: 0.18, h: 0.24, d: 0.22, color: '#546E7A' },
      { x: 0.46, y: 1.22, z: -0.22, w: 0.20, h: 0.10, d: 0.26, color: '#263238' },
      { x: 0.47, y: 0.96, z: -0.20, w: 0.18, h: 0.28, d: 0.22, color: '#455A64' },
      { x: 0.46, y: 0.98, z: 0.01, w: 0.20, h: 0.24, d: 0.05, color: '#546E7A' },
      { x: 0.44, y: 0.84, z: -0.22, w: 0.24, h: 0.14, d: 0.26, color: '#37474F' },
      // === 左肩加农炮：炮座 / 炮体 / 上盖 / 炮管 / 炮口环 / 发光口 + 散热条 ===
      { x: -0.68, y: 1.46, z: -0.18, w: 0.24, h: 0.26, d: 0.30, color: '#263238' },
      { x: -0.69, y: 1.50, z: -0.06, w: 0.26, h: 0.20, d: 0.60, color: '#455A64' },
      { x: -0.67, y: 1.70, z: -0.02, w: 0.22, h: 0.04, d: 0.50, color: '#37474F' },
      { x: -0.66, y: 1.705, z: 0.02, w: 0.16, h: 0.02, d: 0.34, color: '#4DD0E1' },
      { x: -0.63, y: 1.55, z: 0.54, w: 0.14, h: 0.12, d: 0.38, color: '#263238' },
      { x: -0.66, y: 1.53, z: 0.88, w: 0.20, h: 0.16, d: 0.05, color: '#546E7A' },
      { x: -0.63, y: 1.57, z: 0.92, w: 0.14, h: 0.08, d: 0.02, color: '#4DD0E1' },
      // === 背包推进器：双喷口 + 尾焰光 + 侧鳍 ===
      { x: -0.24, y: 1.22, z: -0.34, w: 0.20, h: 0.40, d: 0.18, color: '#263238' },
      { x: 0.04, y: 1.22, z: -0.34, w: 0.20, h: 0.40, d: 0.18, color: '#263238' },
      { x: -0.22, y: 1.12, z: -0.32, w: 0.14, h: 0.12, d: 0.14, color: '#37474F' },
      { x: 0.08, y: 1.12, z: -0.32, w: 0.14, h: 0.12, d: 0.14, color: '#37474F' },
      { x: -0.20, y: 1.08, z: -0.30, w: 0.10, h: 0.05, d: 0.10, color: '#4DD0E1' },
      { x: 0.10, y: 1.08, z: -0.30, w: 0.10, h: 0.05, d: 0.10, color: '#4DD0E1' },
      { x: -0.30, y: 1.34, z: -0.32, w: 0.06, h: 0.26, d: 0.20, color: '#37474F' },
      { x: 0.24, y: 1.34, z: -0.32, w: 0.06, h: 0.26, d: 0.20, color: '#37474F' },
      ]);
    }
    mr.setSharedMaterial(getVoxMaterial(), 0);
    this.mechNode = node;
    this.syncMechNode();
  }

  /** 当前形态参数 */
  private get mechForm(): (typeof GameRoot.MECH_FORMS)[number] {
    return GameRoot.MECH_FORMS[Math.max(0, Math.min(GameRoot.MECH_FORMS.length - 1, this.mechFormIdx))];
  }

  /** 战机体素模型：三角翼 + 双垂尾 + 双引擎（面朝 +z） */
  private planeBoxes(): BoxDef[] {
    const b: BoxDef[] = [];
    const put = (side: number, x: number, y: number, z: number, w: number, h: number, d: number, color: string): void => {
      b.push({ x: side > 0 ? x : -(x + w), y, z, w, h, d, color });
    };
    // 机身 + 机头 + 座舱
    b.push({ x: -0.34, y: 0.42, z: -1.35, w: 0.68, h: 0.5, d: 2.7, color: '#37474F' });
    b.push({ x: -0.3, y: 0.5, z: 1.3, w: 0.6, h: 0.4, d: 0.72, color: '#455A64' });
    b.push({ x: -0.16, y: 0.58, z: 1.9, w: 0.32, h: 0.26, d: 0.62, color: '#546E7A' });
    b.push({ x: -0.09, y: 0.62, z: 2.36, w: 0.18, h: 0.16, d: 0.28, color: '#B0BEC5' });
    b.push({ x: -0.04, y: 0.64, z: 2.62, w: 0.08, h: 0.08, d: 0.18, color: '#4FC3F7' });
    b.push({ x: -0.2, y: 0.94, z: 0.4, w: 0.4, h: 0.2, d: 0.85, color: '#1C262B' });
    b.push({ x: -0.15, y: 1.08, z: 0.48, w: 0.3, h: 0.06, d: 0.55, color: '#4FC3F7' });
    b.push({ x: -0.28, y: 0.22, z: -1.0, w: 0.56, h: 0.2, d: 2.0, color: '#263238' });
    // 主翼三段后掠 + 翼尖立鳍 + 发光条
    for (const side of [-1, 1]) {
      put(side, 0.32, 0.52, -0.05, 0.6, 0.12, 1.5, '#455A64');
      put(side, 0.9, 0.54, -0.12, 0.6, 0.1, 1.15, '#546E7A');
      put(side, 1.45, 0.56, -0.2, 0.55, 0.08, 0.8, '#607D8B');
      put(side, 1.95, 0.56, -0.18, 0.08, 0.35, 0.55, '#4FC3F7');
      put(side, 0.4, 0.66, 0.05, 0.5, 0.03, 1.3, '#4FC3F7');
      // 引擎 + 尾喷口
      put(side, 0.55, 0.3, -0.9, 0.28, 0.26, 0.9, '#263238');
      put(side, 0.59, 0.33, -1.42, 0.2, 0.18, 0.14, '#4FC3F7');
      put(side, 0.63, 0.37, -1.55, 0.12, 0.1, 0.12, '#80DEEA');
      // 尾翼
      put(side, 0.3, 0.5, -1.5, 0.55, 0.08, 0.55, '#546E7A');
      put(side, 0.8, 0.52, -1.55, 0.4, 0.06, 0.35, '#607D8B');
      // 翼下导弹吊舱
      put(side, 0.95, 0.32, -0.3, 0.18, 0.16, 0.7, '#90A4AE');
      put(side, 0.98, 0.35, 0.36, 0.12, 0.1, 0.1, '#FF7043');
    }
    // 垂直尾翼
    b.push({ x: -0.06, y: 0.9, z: -1.55, w: 0.12, h: 0.7, d: 0.55, color: '#455A64' });
    b.push({ x: -0.04, y: 1.58, z: -1.5, w: 0.08, h: 0.1, d: 0.24, color: '#4FC3F7' });
    // 起落滑橇
    b.push({ x: -0.3, y: 0.06, z: -0.8, w: 0.12, h: 0.16, d: 1.6, color: '#37474F' });
    b.push({ x: 0.18, y: 0.06, z: -0.8, w: 0.12, h: 0.16, d: 1.6, color: '#37474F' });
    return b;
  }

  /** 坦克体素模型：履带 + 车体 + 炮塔 + 长炮管（面朝 +z） */
  private tankBoxes(): BoxDef[] {
    const b: BoxDef[] = [];
    const put = (side: number, x: number, y: number, z: number, w: number, h: number, d: number, color: string): void => {
      b.push({ x: side > 0 ? x : -(x + w), y, z, w, h, d, color });
    };
    for (const side of [-1, 1]) {
      // 履带 + 负重轮 + 上部挡泥板
      put(side, 0.55, 0.04, -1.55, 0.46, 0.5, 3.1, '#263238');
      put(side, 0.58, 0.1, -1.5, 0.4, 0.38, 3.0, '#37474F');
      for (let i = 0; i < 5; i++) {
        put(side, 0.62, 0.14, -1.25 + i * 0.58, 0.32, 0.3, 0.32, '#546E7A');
      }
      put(side, 0.52, 0.54, -1.55, 0.52, 0.1, 3.1, '#455A64');
      // 侧裙板 + 前灯
      put(side, 0.68, 0.6, -1.2, 0.12, 0.3, 2.2, '#455A64');
      put(side, 0.28, 0.72, 1.44, 0.16, 0.12, 0.06, '#FFEB3B');
    }
    // 车体 + 首上装甲 + 尾部
    b.push({ x: -0.6, y: 0.55, z: -1.25, w: 1.2, h: 0.46, d: 2.5, color: '#546E7A' });
    b.push({ x: -0.5, y: 0.62, z: 1.15, w: 1.0, h: 0.3, d: 0.36, color: '#607D8B' });
    b.push({ x: -0.52, y: 0.6, z: -1.42, w: 1.04, h: 0.3, d: 0.22, color: '#455A64' });
    b.push({ x: -0.4, y: 0.9, z: -1.3, w: 0.2, h: 0.18, d: 0.26, color: '#263238' });
    b.push({ x: 0.2, y: 0.9, z: -1.3, w: 0.2, h: 0.18, d: 0.26, color: '#263238' });
    // 炮塔 + 舱盖 + 观瞄镜
    b.push({ x: -0.46, y: 1.0, z: -0.6, w: 0.92, h: 0.3, d: 1.2, color: '#455A64' });
    b.push({ x: -0.4, y: 1.14, z: -0.52, w: 0.8, h: 0.32, d: 0.95, color: '#546E7A' });
    b.push({ x: -0.18, y: 1.46, z: -0.22, w: 0.36, h: 0.08, d: 0.36, color: '#37474F' });
    b.push({ x: 0.12, y: 1.46, z: 0.1, w: 0.18, h: 0.1, d: 0.18, color: '#8BC34A' });
    // 炮盾 + 炮管 + 炮口
    b.push({ x: -0.22, y: 1.12, z: 0.28, w: 0.44, h: 0.32, d: 0.28, color: '#37474F' });
    b.push({ x: -0.09, y: 1.2, z: 0.5, w: 0.18, h: 0.18, d: 1.6, color: '#263238' });
    b.push({ x: -0.12, y: 1.16, z: 2.08, w: 0.24, h: 0.26, d: 0.2, color: '#455A64' });
    b.push({ x: -0.06, y: 1.23, z: 2.27, w: 0.12, h: 0.12, d: 0.06, color: '#8BC34A' });
    // 天线 + 尾部排气
    b.push({ x: 0.26, y: 1.46, z: -0.48, w: 0.04, h: 0.62, d: 0.04, color: '#90A4AE' });
    b.push({ x: 0.24, y: 2.06, z: -0.5, w: 0.08, h: 0.06, d: 0.08, color: '#FFD54F' });
    b.push({ x: -0.34, y: 0.98, z: -1.4, w: 0.16, h: 0.16, d: 0.16, color: '#263238' });
    return b;
  }

  /** 机甲模型跟随玩家（位置 + 朝向；战机带侧倾） */
  private syncMechNode(): void {
    const n = this.mechNode;
    if (!n || !n.isValid) return;
    const p = this.player.pos;
    const form = this.mechForm;
    const lift = form.id === 'plane' ? 0.9 : 0;
    n.setPosition(p.x, p.y - 0.9 + lift, p.z);
    const bank = form.id === 'plane' ? this.mechBank * 180 / Math.PI : 0;
    // 模型正面为 +z，玩家前进方向为 -z：加 180° 校正，避免机甲/战机/坦克倒着走
    n.setRotationFromEuler(0, 180 + this.player.yaw * 180 / Math.PI, bank);
    n.setScale(form.scale, form.scale, form.scale);
  }

  /** 机甲飞行：绕过常规重力，按住跳跃上升、松开缓降 */
  private updateMechFlight(d: number, mx: number, mz: number): void {
    const p = this.player.pos;
    if (this.mechDrop) {
      // 空降：锁定水平输入，先快后慢降落，落地后交还操作权
      const g = this.world.findGroundY(p.x, p.z);
      if (g > 0) this.mechDropLandY = g + 1.0;
      const dy = p.y - this.mechDropLandY;
      const spd = dy > 8 ? 7.5 : dy > 2 ? 3.4 : 1.6;
      p.y = Math.max(this.mechDropLandY, p.y - spd * d);
      this.player.vel.set(0, 0, 0);
      this.player.onGround = false;
      if (p.y <= this.mechDropLandY + 0.01) {
        this.mechDrop = false;
        this.onMechLand();
      }
      return;
    }
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const form = this.mechForm;
    const sp = form.speed;
    p.x += (rx * mx + fx * mz) * sp * d;
    p.z += (rz * mx + fz * mz) * sp * d;
    this.clampArenaFlight(d);
    // 战机侧倾：左右移动时机身压向转弯方向
    const bankTarget = form.id === 'plane' ? -mx * 0.38 : 0;
    this.mechBank += (bankTarget - this.mechBank) * Math.min(1, d * 6);
    const up = this.jumpHeld || this.keys.has(KEY.SPACE);
    p.y += (up ? form.up : form.down) * d;
    const gy = this.world.findGroundY(p.x, p.z);
    if (gy > 0) {
      if (p.y < gy + 1.0) p.y = gy + 1.0;
      const ceiling = form.id === 'plane' ? 80 : form.id === 'tank' ? 10 : 60;
      if (p.y > gy + ceiling) p.y = gy + ceiling;
    }
    this.player.vel.set(0, 0, 0);
    this.player.onGround = false;
  }

  /** 斗兽场/无限模式：飞行形态限制在场内，避免机甲、翅膀越过围墙飞出场地 */
  private clampArenaFlight(d: number): void {
    if (this.mode !== 'arena') return;
    if (this.arenaBoundT > 0) this.arenaBoundT = Math.max(0, this.arenaBoundT - d);
    const p = this.player.pos;
    const dx = p.x - ARENA_CX;
    const dz = p.z - ARENA_CZ;
    const dist = Math.sqrt(dx * dx + dz * dz);
    const limit = ARENA_INNER_R - 1.2;
    if (dist <= limit) return;
    const k = limit / Math.max(dist, 0.0001);
    p.x = ARENA_CX + dx * k;
    p.z = ARENA_CZ + dz * k;
    if (this.arenaBoundT <= 0) {
      this.arenaBoundT = 5;
      this.pushToast('斗兽场结界 · 无法离开场地', '#FFD54F');
    }
  }

  /** 推进器尾焰：飞行时持续喷出青色方块粒子 */
  private updateMechJet(d: number): void {
    this.jetAcc += d;
    const flying = this.jumpHeld || this.keys.has(KEY.SPACE);
    // 起飞瞬间：气浪音效
    if (flying && !this.jetWasFlying) this.playSfx('sfx_swing', 0.5);
    this.jetWasFlying = flying;
    // 持续飞行：按形态播放引擎 / 风声音效（节流，避免叠音）
    this.flyWindT += d;
    if (flying && this.flyWindT >= (this.mechForm.id === 'plane' ? 0.42 : 0.62)) {
      this.flyWindT = 0;
      this.playSfx('sfx_wind', this.mechForm.id === 'plane' ? 0.22 : 0.15);
    }
    if (this.jetAcc < (flying ? 0.05 : 0.11)) return;
    this.jetAcc = 0;
    // 低帧率时隔帧发射尾焰，显著减少粒子节点与绘制调用
    if (this.lowFps) {
      this.lowFxToggle = !this.lowFxToggle;
      if (this.lowFxToggle) return;
    }
    const p = this.player.pos;
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    for (const side of [-1, 1]) {
      const x = p.x - fx * 0.55 + rx * side * 0.22;
      const z = p.z - fz * 0.55 + rz * side * 0.22;
      // 青色尾焰（向下喷）
      this.spawnFxTrail(
        x, p.y + 0.55, z, side > 0 ? '#80DEEA' : '#4DD0E1',
        (Math.random() - 0.5) * 0.8, flying ? -3.2 : -2.0, (Math.random() - 0.5) * 0.8,
        flying ? 0.36 : 0.28,
      );
      // 飞行时加一缕灰烟
      if (flying) {
        this.spawnFxTrail(
          x, p.y + 0.4, z, '#B0BEC5',
          (Math.random() - 0.5) * 1.0, -1.4, (Math.random() - 0.5) * 1.0, 0.42,
        );
      }
    }
  }

  /** 发射追踪导弹（按形态：机甲单发 / 战机双联 / 坦克重炮） */
  private fireMechMissile(): void {
    if (this.mechActive <= 0) return;
    const form = this.mechForm;
    this.missileCd = form.missileCd;
    const yaw = this.player.yaw;
    const pitch = this.player.pitch;
    const cp = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = -Math.cos(yaw) * cp;
    const p = this.player.pos;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const spd = form.id === 'plane' ? 34 : form.id === 'tank' ? 20 : 26;
    const offsets = form.id === 'plane' ? [-0.55, 0.55] : [0.25];
    for (const off of offsets) {
      const x = p.x + dx * 1.2 + rx * off;
      const y = p.y + (form.id === 'tank' ? 1.15 : 1.35);
      const z = p.z + dz * 1.2 + rz * off;
      const node = form.id === 'plane'
        ? this.newUltNode('planeMissile', () => [
          { x: -0.07, y: -0.07, z: -0.34, w: 0.14, h: 0.14, d: 0.68, color: '#E1F5FE' },
          { x: -0.1, y: -0.1, z: -0.42, w: 0.2, h: 0.2, d: 0.14, color: '#4FC3F7' },
        ])
        : form.id === 'tank'
          ? this.newUltNode('tankShell', () => [
            { x: -0.14, y: -0.14, z: -0.6, w: 0.28, h: 0.28, d: 1.2, color: '#37474F' },
            { x: -0.18, y: -0.18, z: -0.72, w: 0.36, h: 0.36, d: 0.2, color: '#8BC34A' },
          ])
          : this.newUltNode('mechMissile', () => [
            { x: -0.09, y: -0.09, z: -0.42, w: 0.18, h: 0.18, d: 0.84, color: '#ECEFF1' },
            { x: -0.12, y: -0.12, z: -0.5, w: 0.24, h: 0.24, d: 0.16, color: '#FF7043' },
          ]);
      node.setPosition(x, y, z);
      this.missiles.push({
        node, x, y, z,
        vx: dx * spd, vy: dy * spd, vz: dz * spd,
        ttl: 2.6, dmg: form.dmg, radius: form.radius,
      });
      // 发射闪光
      for (let i = 0; i < 3; i++) {
        this.spawnFxTrail(x, y, z, i === 0 ? '#FFFFFF' : form.color,
          dx * 2 + (Math.random() - 0.5) * 2, (Math.random() - 0.2) * 2, dz * 2 + (Math.random() - 0.5) * 2, 0.25);
      }
    }
    const fireSfx = form.id === 'tank' ? 'sfx_tank_fire' : form.id === 'plane' ? 'sfx_plane_fire' : 'sfx_missile';
    this.playSfx(fireSfx, form.id === 'tank' ? 0.9 : form.id === 'plane' ? 0.55 : 0.8);
    this.missileTrailT = 0;
  }

  private updateMechMissiles(d: number): void {
    // 尾迹节流：约 25 颗/秒
    this.missileTrailT += d;
    const emitTrail = this.missileTrailT >= 0.04;
    if (emitTrail) this.missileTrailT = 0;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const mi = this.missiles[i];
      mi.ttl -= d;
      const t = this.nearestMechTarget(mi.x, mi.y, mi.z, 34, 16);
      if (t) {
        const tx = t.x - mi.x;
        const ty = t.y + 0.8 - mi.y;
        const tz = t.z - mi.z;
        const len = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        const k = Math.min(1, d * 3.4);
        mi.vx += (tx / len * 26 - mi.vx) * k;
        mi.vy += (ty / len * 26 - mi.vy) * k;
        mi.vz += (tz / len * 26 - mi.vz) * k;
      }
      mi.x += mi.vx * d;
      mi.y += mi.vy * d;
      mi.z += mi.vz * d;
      mi.node.setPosition(mi.x, mi.y, mi.z);
      if (emitTrail) {
        this.spawnFxTrail(
          mi.x, mi.y, mi.z,
          Math.random() < 0.45 ? '#FFB74D' : '#CFD8DC',
          -mi.vx * 0.03, 0.2 - mi.vy * 0.02, -mi.vz * 0.03, 0.3,
        );
      }
      const near = t
        && Math.abs(t.x - mi.x) < 1.2
        && Math.abs(t.z - mi.z) < 1.2
        && Math.abs(t.y + 0.8 - mi.y) < 1.8;
      const gy = this.world.findGroundY(mi.x, mi.z);
      const ground = gy > 0 && mi.y <= gy + 0.2;
      if (near || ground || mi.ttl <= 0) {
        this.explodeMechMissile(mi.x, mi.y, mi.z, mi.dmg, mi.radius);
        if (mi.node.isValid) mi.node.destroy();
        this.missiles.splice(i, 1);
      }
    }
  }

  private explodeMechMissile(x: number, y: number, z: number, dmgBase = 130, radius = 3.4): void {
    const dmg = Math.round(dmgBase + this.wave * 6);
    this.ultDamage(x, z, radius, dmg, 0.35, 0);
    this.playSfx('sfx_boom', 0.95);
    this.spawnUltRing(x, y - 0.15, z, radius + 0.2, '#FF7043', 0.42);
    this.spawnUltRing(x, y, z, radius * 0.65, '#FFF3E0', 0.3);
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.6 + Math.random() * 1.4;
      this.spawnFxColor(x + Math.cos(a) * r, y + Math.random() * 0.9, z + Math.sin(a) * r, i % 2 ? '#FFB74D' : '#FFF59D');
    }
    // 高速飞溅的碎屑
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 4 + Math.random() * 6;
      this.spawnFxTrail(
        x, y, z, i % 3 === 0 ? '#FF7043' : '#90A4AE',
        Math.cos(a) * v, 3 + Math.random() * 5, Math.sin(a) * v, 0.5,
      );
    }
    this.shakeT = Math.max(this.shakeT, 0.24);
  }

  /** 激光：自动锁定 22m 内最近敌人，持续灼烧 */
  private updateMechLaser(d: number): void {
    if (!this.laserOn) {
      if (this.laserNode && this.laserNode.isValid) this.laserNode.active = false;
      this.laserTick = 0;
      this.laserSfxT = 0;
      this.laserMuzzleT = 0;
      return;
    }
    const p = this.player.pos;
    const sy = p.y + 1.25;
    const t = this.nearestMechTarget(p.x, sy, p.z, 22, 9);
    if (!this.laserNode) {
      this.laserNode = this.newUltNode('mechLaser', () => [
        { x: -0.12, y: -0.02, z: -0.5, w: 0.24, h: 0.04, d: 1, color: '#4DD0E1' },
        { x: -0.04, y: 0.03, z: -0.5, w: 0.08, h: 0.02, d: 1, color: '#E0F7FA' },
      ]);
    }
    const n = this.laserNode;
    if (!t) { n.active = false; return; }
    n.active = true;
    const ty = t.y + 0.8;
    n.setPosition(p.x, sy, p.z);
    n.lookAt(new Vec3(t.x, ty, t.z), Vec3.UP);
    const dist = Math.sqrt((t.x - p.x) ** 2 + (ty - sy) ** 2 + (t.z - p.z) ** 2);
    n.setScale(1, 1, Math.max(0.5, dist));
    // 激光音效（约 0.18s 一次）+ 炮口辉光
    this.laserSfxT += d;
    if (this.laserSfxT >= 0.18) {
      this.laserSfxT = 0;
      this.playSfx('sfx_laser', 0.3);
    }
    this.laserMuzzleT += d;
    if (this.laserMuzzleT >= 0.06) {
      this.laserMuzzleT = 0;
      this.spawnFxTrail(p.x, sy, p.z, '#80DEEA', 0, 0.5, 0, 0.2);
    }
    this.laserTick += d;
    if (this.laserTick >= 0.1) {
      this.laserTick = 0;
      const base = this.mechForm.id === 'plane' ? 18 : 24;
      const dmg = Math.round(base + this.wave * 0.8);
      const died = t.takeDamage(dmg, 0, 0, 0);
      this.pushDmgText(t, dmg, false);
      if (died) this.onMobKilled(t);
      // 命中火花
      this.spawnFxColor(t.x, ty, t.z, '#B2EBF2');
      const sa = Math.random() * Math.PI * 2;
      this.spawnFxTrail(t.x, ty, t.z, '#E0F7FA', Math.cos(sa) * 2.4, 1.6, Math.sin(sa) * 2.4, 0.3);
    }
  }

  /** 最近的敌对生物（水平距离 + 高度差限制） */
  private nearestMechTarget(x: number, y: number, z: number, range: number, maxDy = 12): Mob | null {
    let best: Mob | null = null;
    let bestD = range * range;
    for (const m of this.mobs.mobs) {
      if (!m.alive || !m.def.hostile) continue;
      if (Math.abs(m.y + 0.8 - y) > maxDy) continue;
      const dx = m.x - x;
      const dz = m.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) { bestD = d2; best = m; }
    }
    return best;
  }

  // ---------------- v3.7 翅膀变身 ----------------

  /** 当前翅膀外观 */
  private get wingDef(): (typeof WING_PRESETS)[number] {
    return WING_PRESETS[Math.max(0, Math.min(WING_PRESETS.length - 1, this.wingIndex))];
  }

  /** 翅膀：充能 / 倒计时 / 跟随与扇翅 */
  private tickWing(d: number): void {
    if (this.wingCd > 0) this.wingCd = Math.max(0, this.wingCd - d);
    if (this.wingActive > 0) {
      this.wingActive -= d;
      if (this.wingActive <= 0) {
        this.wingActive = 0;
        this.exitWing();
        return;
      }
      this.updateWingTrail(d);
      // 剩余 3s 只提醒一次，避免最后一秒突然断掉飞行让人措手不及
      if (this.wingActive <= 3 && !this.wingLowWarned) {
        this.wingLowWarned = true;
        this.pushToast('翅膀能量仅剩 3 秒 · 准备落地', '#FFAB91');
      }
    } else {
      const before = this.wingCharge;
      this.wingCharge = Math.min(100, this.wingCharge + GameRoot.WING_RATE * d);
      if (before < 100 && this.wingCharge >= 100 && !this.wingReadyPinged) {
        this.wingReadyPinged = true;
        this.playSfx('sfx_pickup', 0.5);
        this.pushToast('翅膀能量已满 · 点击展翼飞行', '#B388FF');
      }
    }
  }

  /** 点击翅膀按钮：充满则变身；否则打开翅膀仓库 */
  private onWingClick(): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    if (this.mechActive > 0) {
      this.pushToast('机甲形态进行中，先等它结束', '#4DD0E1');
      return;
    }
    if (this.wingActive > 0) {
      this.pushToast('翅膀形态进行中', '#B388FF');
      return;
    }
    if (this.wingCd > 0) return;
    if (this.wingCharge < 100 && this.wingCharges <= 0) {
      // 未充满：打开仓库，挑选 / 解锁翅膀
      this.openWingPanel();
      return;
    }
    if (this.wingCharge >= 100) this.wingCharge = 0;
    else this.wingCharges--;
    this.wingReadyPinged = false;
    this.enterWing();
  }

  /** 打开翅膀仓库（随时可换款式 / 解锁） */
  private openWingPanel(): void {
    if (this.state !== 'playing' || this.overlay !== 'none' || this.wingActive > 0) return;
    this.overlay = 'wing';
    this.jumpHeld = false;
    this.playSfx('sfx_switch', 0.55);
  }

  /** 点击翅膀按钮右下角广告徽标：看完获得 1 次变身次数 */
  private onWingAdClick(): void {
    if (this.state !== 'playing' || this.overlay !== 'none') return;
    this.openAd('wing', () => {
      this.wingCharges++;
      this.pushToast('获得翅膀变身 ×1', '#B388FF');
    });
  }

  /**
   * 六款翅膀的变身音：同一素材按半音递进重采样，索引越大音高越高。
   * 缺音频（如分包未下载完）时回退到通用变身音，保证不会静音。
   */
  private wingOnSfxName(): string {
    const i = Math.max(0, Math.min(WING_PRESETS.length - 1, this.wingIndex));
    const name = `sfx_wing_on_${i}`;
    return this.clips[name] ? name : 'sfx_wing_on';
  }

  private enterWing(duration = GameRoot.WING_DURATION): void {
    // 防御：若机甲形态还在，先解体，保证同一时间只有一种变身
    if (this.mechActive > 0) this.exitMech();
    const def = this.wingDef;
    this.wingDuration = duration;
    this.wingActive = duration;
    this.wingCd = 0;
    this.wingFlapT = 0;
    this.wingTrailT = 0;
    this.wingDive = false;
    this.wingLowWarned = false;
    // 从收拢态开始展开：穿戴 → 展翼有一段 0.25s 的自然过渡，而不是瞬间弹开
    this.wingFold = 0;
    this.invT = Math.max(this.invT, 1);
    this.buildWingNode();
    this.wingPrevView = this.viewMode;
    this.viewMode = 1;
    if (this.viewModel) this.viewModel.active = false;
    if (this.playerNode) this.playerNode.active = true;
    this.playSfx(this.wingOnSfxName(), 0.9);
    const p = this.player.pos;
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      this.spawnFxTrail(
        p.x + Math.cos(a) * 1.1, p.y + 1.0, p.z + Math.sin(a) * 1.1,
        i % 2 ? def.accent : def.glow,
        Math.cos(a) * 2.6, 1.6, Math.sin(a) * 2.6, 0.5,
      );
    }
    this.spawnUltRing(p.x, p.y - 0.9, p.z, 4.0, def.glow, 0.6);
    this.spawnUltBeam(p.x, p.y - 0.9, p.z, 8, def.accent, 0.5);
    this.shakeT = Math.max(this.shakeT, 0.35);
    this.banner = '展翼';
    this.bannerSub = `${def.name} · 按住跳跃飞行 ${Math.round(duration)}s`;
    this.bannerT = 2.2;
    this.pushToast('按住跳跃升高 · 按住攻击俯冲冲击波', def.accent);
  }

  private exitWing(): void {
    this.wingActive = 0;
    this.wingCd = 1;
    this.wingFlapT = 0;
    this.wingDive = false;
    this.playSfx('sfx_wing_off', 0.85);
    const ep = this.player.pos;
    const def = this.wingDef;
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 1.4;
      this.spawnFxTrail(
        ep.x + Math.cos(a) * r, ep.y + 1.0 + Math.random() * 1.2, ep.z + Math.sin(a) * r,
        i % 2 ? def.accent : '#E1BEE7',
        Math.cos(a) * 1.6, 0.9, Math.sin(a) * 1.6, 0.45,
      );
    }
    // 不再直接销毁：翅膀保留在背上做「收拢」动画，下一帧由 tickWingPose 平滑折回去
    if (this.wingPrevView >= 0) {
      this.viewMode = this.wingPrevView;
      this.wingPrevView = -1;
    }
    if (this.playerNode) {
      this.playerNode.active = this.viewMode === 1;
      this.playerNode.setPosition(this.player.pos.x, this.player.pos.y, this.player.pos.z);
      this.playerNode.setRotationFromEuler(0, -this.player.yaw * 180 / Math.PI, 0);
    }
    if (this.viewModel) this.viewModel.active = this.viewMode === 0;
    this.pushToast('翅膀形态结束', '#90A4AE');
  }

  /** 清空翅膀状态（新一局 / 重开） */
  private resetWingState(): void {
    this.wingCharge = 0;
    this.wingActive = 0;
    this.wingCd = 0;
    this.wingDuration = GameRoot.WING_DURATION;
    this.wingPrevView = -1;
    this.wingReadyPinged = false;
    this.wingDive = false;
    this.wingLowWarned = false;
    this.wingFold = 0;
    if (this.wingNode) { this.wingNode.destroy(); this.wingNode = null; }
    this.wingStyleBuilt = -1;
    this.wingL = null;
    this.wingR = null;
  }

  /** 翅膀飞行：按住跳跃升高、松开缓降；按住攻击则俯冲，触地释放冲击波 */
  private updateWingFlight(d: number, mx: number, mz: number): void {
    const p = this.player.pos;
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    // 俯冲时横向速度打折，落点更好控；平时保持全速
    const sp = GameRoot.WING_FLY_SPEED * (this.wingDive ? 0.55 : 1);
    p.x += (rx * mx + fx * mz) * sp * d;
    p.z += (rz * mx + fz * mz) * sp * d;
    this.clampArenaFlight(d);
    const up = this.jumpHeld || this.keys.has(KEY.SPACE);
    // 俯冲 19 m/s：比自由下落快得多，形成明确的「砸下去」手感
    const vy = this.wingDive ? -19 : up ? 7.6 : -2.0;
    p.y += vy * d;
    // 飞行时持续的风声（每 0.5s 一次，轻音量）
    this.flyWindT += d;
    if (this.flyWindT >= 0.5) {
      this.flyWindT = 0;
      this.playSfx('sfx_wind', 0.28);
    }
    const gy = this.world.findGroundY(p.x, p.z);
    if (gy > 0) {
      this.wingHeight = Math.max(0, p.y - gy);
      if (p.y < gy + 1.0) {
        p.y = gy + 1.0;
        // 触地：若正在俯冲则结算冲击波；否则只是贴地悬停
        if (this.wingDive) this.wingImpact(p.x, gy, p.z);
      }
      if (p.y > gy + 70) p.y = gy + 70;
    } else if (this.wingDive && p.y < 1.0) {
      // 无地形高度数据的区域（如虚空 / 水下），按 y=1 兜底触发
      p.y = Math.max(p.y, 1.0);
      this.wingImpact(p.x, 0.2, p.z);
    }
    this.player.vel.set(0, 0, 0);
    this.player.onGround = false;
  }

  /** 俯冲落地：半径 3.6m 环形冲击波，伤害 1.8 倍攻击力，越高的地方砸下来越疼 */
  private wingImpact(x: number, gy: number, z: number): void {
    this.wingDive = false;
    const def = this.wingDef;
    const dmg = Math.round(this.attackValue * 1.8);
    let hits = 0;
    for (const m of this.mobs.mobs) {
      if (!m.alive) continue;
      const dx = m.x - x;
      const dz = m.z - z;
      if (dx * dx + dz * dz > 3.6 * 3.6) continue;
      if (Math.abs(m.y - gy) > 3.5) continue;
      const died = m.takeDamage(dmg, dx * 0.6, dz * 0.6, 0);
      this.pushDmgText(m, dmg, true);
      if (died) this.onMobKilled(m);
      hits++;
    }
    // 视觉：紫色冲击环 + 光柱 + 一圈尘土
    this.spawnUltRing(x, gy + 0.15, z, 4.2, def.glow, 0.55);
    this.spawnUltBeam(x, gy + 0.1, z, 6, def.accent, 0.4);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.spawnFxTrail(x + Math.cos(a) * 0.4, gy + 0.1, z + Math.sin(a) * 0.4,
        i % 2 ? '#D7C0A0' : def.accent, Math.cos(a) * 4.2, 1.4, Math.sin(a) * 4.2, 0.4, 0.11);
    }
    this.shakeT = Math.max(this.shakeT, hits > 0 ? 0.42 : 0.26);
    this.playSfx(hits > 0 ? 'sfx_hit' : 'sfx_wind', hits > 0 ? 0.85 : 0.4);
    if (hits > 0) this.pushToast(`俯冲冲击波命中 ${hits} 只`, def.accent);
  }

  /**
   * 翅膀常驻穿戴姿态：平时收拢贴在背后（轻微呼吸），变身时 0.25s 展开扇动。
   * 朝向与身体完全一致（同一个 yaw），不再是过去「转 180° 挂在胸前」的错位。
   */
  private tickWingPose(d: number): void {
    const active = this.wingActive > 0;
    const visible = (this.state === 'playing' || this.state === 'paused')
      && (active || this.viewMode === 1);
    if (!visible) {
      if (this.wingNode) this.wingNode.active = false;
      return;
    }
    // 款式变了就重建网格（穿上/换款后立刻生效）
    if (!this.wingNode || this.wingStyleBuilt !== this.wingIndex) this.buildWingNode();
    const n = this.wingNode;
    if (!n || !n.isValid) return;
    n.active = true;
    const p = this.player.pos;
    // 收拢时整体抬高 0.22m：翼尖从肩膀上方露出，正面视角也能确认「背着翅膀」
    n.setPosition(p.x, p.y - 0.45 + (1 - Math.max(0, Math.min(1, this.wingFold))) * 0.22, p.z);
    const diving = this.wingDive;
    const flying = this.jumpHeld || this.keys.has(KEY.SPACE);
    const rising = active && !diving && flying;
    const pitch = active ? (diving ? 26 : rising ? -10 : 6) : 3;
    // 与 playerNode 同角度：翅膀永远固定在背上，转身/侧移都跟身体一起动
    n.setRotationFromEuler(pitch, -this.player.yaw * 180 / Math.PI, 0);
    // 展开度插值（0.25s）
    const target = active ? 1 : 0;
    const step = d / 0.25;
    this.wingFold += Math.max(-step, Math.min(step, target - this.wingFold));
    const fold = Math.max(0, Math.min(1, this.wingFold));
    this.wingFlapT += d;
    // 收拢时几乎不扇（慢呼吸 1.2Hz、幅度 6°），展开后按飞行状态加大
    const fre = active ? (diving ? 16 : flying ? 11 : 5.5) : 1.2;
    const amp = active ? (diving ? 0.62 : flying ? 0.5 : 0.3) : 0.1;
    const swing = Math.sin(this.wingFlapT * fre) * amp * 180 / Math.PI;
    // 收拢 = 绕 Y 轴向后收 100° + 轻微下垂 16°，像真的把翅膀折到背上；
    // 展开 = 收拢量归零，只剩扇翅角
    const sweep = 55 * (1 - fold);
    const droop = -16 * (1 - fold);
    // 收拢态给一点极慢的呼吸（3°），背在身后不显得是块死板模型
    const breathe = Math.sin(this.wingFlapT * 1.6) * 3 * (1 - fold);
    if (this.wingL) this.wingL.setRotationFromEuler(0, -sweep, droop + breathe + fold * (-swing));
    if (this.wingR) this.wingR.setRotationFromEuler(0, sweep, -droop - breathe + fold * swing);
  }

  /** 翼尖拖尾粒子 */
  private updateWingTrail(d: number): void {
    this.wingTrailT += d;
    const flying = this.jumpHeld || this.keys.has(KEY.SPACE);
    if (this.wingTrailT < (flying ? 0.06 : 0.13)) return;
    this.wingTrailT = 0;
    // 低帧率时隔帧发射，减轻低端机粒子压力
    if (this.lowFps) {
      this.lowFxToggle = !this.lowFxToggle;
      if (this.lowFxToggle) return;
    }
    const def = this.wingDef;
    const p = this.player.pos;
    const yaw = this.player.yaw;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    for (const s of [-1, 1]) {
      const x = p.x + rx * s * 1.55;
      const z = p.z + rz * s * 1.55;
      this.spawnFxTrail(
        x, p.y + 1.5, z, s > 0 ? def.accent : def.main,
        -rx * s * 1.3, flying ? -1.8 : -0.7, -rz * s * 1.3, 0.42,
      );
    }
  }

  /** 组装翅膀体素模型（左右各一层，原点在肩部） */
  private buildWingNode(): void {
    if (this.wingNode) { this.wingNode.destroy(); this.wingNode = null; }
    const def = this.wingDef;
    this.wingStyleBuilt = this.wingIndex;
    const node = new Node('wings');
    node.parent = this.world.root;
    const mk = (side: number): Node => {
      const sideNode = new Node(side > 0 ? 'wingR' : 'wingL');
      sideNode.parent = node;
      // 翼根略外移、上抬：收拢时翼尖会从肩后斜上冒出一点，正面也看得出「背着翅膀」
      sideNode.setPosition(side * 0.3, 1.92, -0.26);
      const mr = sideNode.addComponent(MeshRenderer);
      mr.mesh = this.ultMesh(`wingBody${def.style}${side > 0 ? 'R' : 'L'}`, () => this.wingBoxes(def.style, side, def.main, def.accent, def.glow));
      mr.setSharedMaterial(getVoxMaterial(), 0);
      return sideNode;
    };
    this.wingR = mk(1);
    this.wingL = mk(-1);
    this.wingNode = node;
    // 位置/朝向/收拢角由 tickWingPose 每帧统一处理，这里只负责建网格
  }

  /** 六款翅膀的体素外形：以右翼为基准，左翼镜像 x */
  private wingBoxes(style: number, side: number, main: string, accent: string, glow: string): BoxDef[] {
    const b: BoxDef[] = [];
    const put = (x: number, y: number, z: number, w: number, h: number, d: number, color: string): void => {
      b.push({ x: side > 0 ? x : -(x + w), y, z, w, h, d, color });
    };
    // 肩部关节
    put(0, -0.06, -0.08, 0.2, 0.2, 0.2, accent);
    const cell = 0.15;
    if (style === 2) {
      // 蝶影：上下两片椭圆蝶翼（逐列填充，轮廓平滑）
      const lobe = (cx: number, cy: number, rx: number, ry: number): void => {
        const cols = 8;
        const cw = rx / cols;
        for (let i = 0; i < cols; i++) {
          const t = ((i + 0.5) / cols) * 2 - 1;
          const half = ry * Math.sqrt(Math.max(0, 1 - t * t));
          const rows = Math.max(1, Math.round((half * 2) / cell));
          for (let j = 0; j < rows; j++) {
            const edge = j === 0 || j === rows - 1;
            put(cx + i * cw, cy - half + j * cell, -0.06 - i * 0.003, cw + 0.02, cell, 0.08, edge ? accent : main);
          }
        }
        // 白色斑点
        for (let i = 3; i <= 4; i++) {
          put(cx + i * cw, cy - cell * 0.8, -0.12, cw * 0.7, cell * 1.6, 0.04, '#FFFFFF');
        }
      };
      lobe(0.05, 0.34, 1.18, 0.36);
      lobe(0.1, -0.55, 0.82, 0.26);
    } else if (style === 1) {
      // 霓虹：三条层叠能量刃 + 发光内芯
      for (let i = 0; i < 3; i++) {
        const len = 1.55 - i * 0.12;
        const y = 0.18 + i * 0.24;
        put(0.12, y, -0.06, len, 0.1, 0.06, main);
        put(0.12, y - 0.02, -0.09, len * 0.85, 0.032, 0.05, accent);
        put(0.12 + len - 0.14, y + 0.01, -0.1, 0.14, 0.16, 0.06, glow);
      }
      put(0.14, -0.02, -0.09, 0.16, 0.42, 0.08, glow);
    } else {
      // 天使 / 龙炎 / 凤凰 / 虚空：整片扇形翼膜，逐列生成平滑轮廓
      const depth = style === 3 ? 1.0 : style === 4 ? 0.92 : style === 5 ? 0.88 : 0.82;
      const cols = 11;
      for (let i = 0; i < cols; i++) {
        const t = i / (cols - 1);
        const x = 0.12 + i * cell;
        const top = 0.58 - 0.26 * t * t;
        const bot = 0.08 - depth * Math.sin(Math.PI * Math.min(1, t * 1.06));
        const rows = Math.max(1, Math.round((top - bot) / cell));
        for (let j = 0; j < rows; j++) {
          const y = bot + j * cell;
          let color = main;
          if (style === 0) color = j >= rows - 2 ? accent : i % 2 ? '#FFFFFF' : main;
          else if (style === 3) color = j >= rows - 2 ? accent : main;
          else if (style === 4) color = j >= rows - 2 ? accent : i % 2 ? accent : main;
          else color = j >= rows - 2 ? accent : main;
          put(x, y, -0.06 - i * 0.0025, cell + 0.02, cell, 0.08, color);
        }
        // 下缘羽尖 / 翼骨装饰
        if (style === 0 && i % 2 === 0) {
          put(x, bot - cell * 1.1, -0.09, cell * 0.7, cell * 1.1, 0.04, '#FFFFFF');
        } else if (style === 4) {
          put(x, bot - cell * 1.2, -0.09, cell * 0.8, cell * 1.3, 0.05, glow);
        } else if (style === 5) {
          put(x, bot - cell * 0.9, -0.09, cell * 0.5, cell * 0.9, 0.045, glow);
        } else if (style === 3) {
          put(x, bot, -0.1, 0.05, top - bot, 0.05, accent);
        }
      }
      // 前缘装饰条
      put(0.12, 0.54, -0.1, 1.58, 0.06, 0.05, accent);
    }
    // 翼尖能量点
    if (style !== 2) put(1.62, -0.18, -0.1, 0.14, 0.34, 0.06, glow);
    return b;
  }

  /** 选择已解锁的翅膀 */
  private selectWing(index: number): void {
    if (index < 0 || index >= WING_PRESETS.length) return;
    if (!this.wingUnlocked[index]) {
      this.pushToast('该翅膀尚未解锁', '#FFB74D');
      return;
    }
    this.wingIndex = index;
    this.saveWingUnlocks();
    this.overlay = 'none';
    this.jumpHeld = false;
    if (this.wingActive > 0) this.buildWingNode();
    this.playSfx('sfx_switch', 0.6);
    this.pushToast(`已装备翅膀：${WING_PRESETS[index].name}`, WING_PRESETS[index].accent);
  }

  /** 解锁并装备（广告 / 金币共用） */
  private unlockWing(index: number): void {
    if (index < 0 || index >= WING_PRESETS.length) return;
    this.wingUnlocked[index] = true;
    this.wingIndex = index;
    this.saveWingUnlocks();
    if (this.wingActive > 0) this.buildWingNode();
    this.playSfx('sfx_wing_unlock', 0.9);
    this.pushToast(`翅膀已解锁：${WING_PRESETS[index].name}`, WING_PRESETS[index].accent);
  }

  private unlockWingByAd(index: number): void {
    if (index < 0 || index >= WING_PRESETS.length || this.wingUnlocked[index]) return;
    this.openAd('wing', () => this.unlockWing(index));
  }

  private unlockWingByCoin(index: number): void {
    if (index < 0 || index >= WING_PRESETS.length || this.wingUnlocked[index]) return;
    const def = WING_PRESETS[index];
    if (this.coins < def.cost) {
      this.pushToast(`金币不足 · 还差 ${def.cost - Math.floor(this.coins)}`, '#FFB74D');
      return;
    }
    this.coins -= def.cost;
    this.coinDirty = false;
    try { sys.localStorage.setItem(GameRoot.COIN_STORAGE_KEY, String(Math.floor(this.coins))); } catch (e) { /* 忽略 */ }
    this.unlockWing(index);
  }

  /** 按 key 缓存的大招特效网格 */
  private ultMesh(key: string, make: () => BoxDef[]): Mesh {
    let mesh = this.fxColorMeshes[key];
    if (!mesh) {
      mesh = buildBoxesMesh(make());
      this.fxColorMeshes[key] = mesh;
    }
    return mesh;
  }

  private newUltNode(key: string, boxes: () => BoxDef[]): Node {
    const node = new Node('ultFx');
    node.parent = this.world.root;
    const mr = node.addComponent(MeshRenderer);
    mr.mesh = this.ultMesh(key, boxes);
    mr.setSharedMaterial(getVoxMaterial(), 0);
    return node;
  }

  /** 向外扩散的地面光环 */
  private spawnUltRing(x: number, y: number, z: number, radius: number, color: string, ttl = 0.5): void {
    const node = this.newUltNode('ultRing' + color, () => {
      const boxes: BoxDef[] = [];
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        boxes.push({ x: Math.cos(a) - 0.06, y: -0.03, z: Math.sin(a) - 0.06, w: 0.13, h: 0.06, d: 0.13, color });
      }
      return boxes;
    });
    node.setPosition(x, y + 0.06, z);
    node.setScale(radius * 0.3, 1, radius * 0.3);
    this.addUltFx(node, ttl, (n, p) => {
      const s = radius * (0.3 + p * 0.85);
      n.setScale(s, 1, s);
    });
  }

  /** 从天而降的光柱 */
  private spawnUltBeam(x: number, y: number, z: number, height: number, color: string, ttl = 0.4): void {
    const node = this.newUltNode('ultBeam' + color, () => [
      { x: -0.3, y: 0, z: -0.3, w: 0.6, h: 1, d: 0.6, color },
    ]);
    node.setPosition(x, y, z);
    this.addUltFx(node, ttl, (n, p) => {
      n.setScale(1 - p * 0.75, height * Math.min(1, p * 3), 1 - p * 0.75);
    });
  }

  /** 沿两点画一段点状电弧（雷霆连锁用） */
  private spawnUltArc(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: string): void {
    const n = 7;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const jx = (Math.random() - 0.5) * 0.6;
      const jz = (Math.random() - 0.5) * 0.6;
      this.spawnFxColor(x0 + (x1 - x0) * t + jx, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t + jz, color);
    }
    // 白色电弧核心：更细更亮
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      this.spawnFxColor(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + 0.08, z0 + (z1 - z0) * t, '#FFFFFF');
    }
  }

  /** 立起的旋转符文法阵（起手式 / 爆发中心） */
  private spawnUltRuneRing(x: number, y: number, z: number, radius: number, color: string, ttl = 0.7): void {
    const node = this.newUltNode('ultRune' + color, () => {
      const boxes: BoxDef[] = [];
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        boxes.push({ x: Math.cos(a) - 0.05, y: 0, z: Math.sin(a) - 0.05, w: 0.1, h: 0.9, d: 0.1, color });
      }
      // 内侧四个更高符文柱
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        boxes.push({ x: Math.cos(a) * 0.7 - 0.07, y: 0, z: Math.sin(a) * 0.7 - 0.07, w: 0.14, h: 1.5, d: 0.14, color: '#FFFFFF' });
      }
      return boxes;
    });
    node.setPosition(x, y + 0.04, z);
    this.addUltFx(node, ttl, (n, p) => {
      const s = radius * (0.5 + p * 0.55);
      n.setScale(s, 1.4 * (1 - p * 0.35), s);
      n.setRotationFromEuler(0, p * 260, 0);
    });
  }

  /** 大块碎屑：陨石岩块 / 冰爆碎片，比普通粒子更大且受重力 */
  private spawnUltDebris(x: number, y: number, z: number, colors: string[], count: number, power = 1): void {
    for (let i = 0; i < count; i++) {
      const color = colors[i % colors.length];
      const size = 0.22 + Math.random() * 0.26;
      const key = `ultChunk${color}${size.toFixed(2)}`;
      let mesh = this.fxColorMeshes[key];
      if (!mesh) {
        mesh = buildBoxesMesh([{ x: -size / 2, y: -size / 2, z: -size / 2, w: size, h: size, d: size, color }]);
        this.fxColorMeshes[key] = mesh;
      }
      const node = this.takeFxNode('ultDebris');
      node.setPosition(x, y, z);
      node.setRotationFromEuler(Math.random() * 360, Math.random() * 360, 0);
      const mr = node.getComponent(MeshRenderer)!;
      mr.mesh = mesh;
      mr.setSharedMaterial(getVoxMaterial(), 0);
      const a = Math.random() * Math.PI * 2;
      const v = (3 + Math.random() * 4) * power;
      const ttl = 0.75 + Math.random() * 0.4;
      this.fx.push({
        node,
        vel: new Vec3(Math.sin(a) * v, (3.5 + Math.random() * 4.2) * power, Math.cos(a) * v),
        ttl,
        ttl0: ttl,
      });
    }
  }

  /** 冰锥：从地面刺出后碎裂，用于冰封大招 */
  private spawnUltSpike(x: number, y: number, z: number, height: number, color: string, ttl = 0.9): void {
    const node = this.newUltNode('ultSpike' + color + height.toFixed(1), () => [
      { x: -0.17, y: 0, z: -0.17, w: 0.34, h: height * 0.62, d: 0.34, color },
      { x: -0.1, y: height * 0.62, z: -0.1, w: 0.2, h: height * 0.26, d: 0.2, color },
      { x: -0.045, y: height * 0.88, z: -0.045, w: 0.09, h: height * 0.12, d: 0.09, color: '#E1F5FE' },
    ]);
    node.setPosition(x, y, z);
    node.setRotationFromEuler(0, Math.random() * 360, 0);
    node.setScale(0.04, 0.04, 0.04);
    this.addUltFx(node, ttl, (n, p) => {
      const grow = p < 0.26 ? p / 0.26 : 1;
      const shrink = p > 0.74 ? 1 - (p - 0.74) / 0.26 : 1;
      const s = Math.max(0.03, grow * shrink);
      n.setScale(s, s, s);
    });
  }

  /** 天空劈下的折线闪电（粒子双层模拟） */
  private spawnUltBolt(x: number, z: number, y: number, color: string): void {
    const n = 9;
    let px = x + (Math.random() - 0.5) * 3;
    let py = y + 13;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const nx = x + (Math.random() - 0.5) * 2.6 * (1 - t);
      const ny = y + 13 * (1 - t);
      for (let k = 1; k <= 2; k++) {
        const tt = k / 2;
        this.spawnFxColor(px + (nx - px) * tt, py + (ny - py) * tt, z + (Math.random() - 0.5) * 0.4, k === 2 ? '#FFFFFF' : color);
      }
      px = nx;
      py = ny;
    }
  }

  /** 上升的能量光球（大招起手） */
  private spawnUltOrb(x: number, y: number, z: number, color: string, ttl = 0.55): void {
    const node = this.newUltNode('ultOrb' + color, () => [
      { x: -0.35, y: -0.35, z: -0.35, w: 0.7, h: 0.7, d: 0.7, color },
      { x: -0.5, y: -0.12, z: -0.12, w: 0.12, h: 0.24, d: 0.24, color: '#FFFFFF' },
      { x: 0.38, y: -0.12, z: -0.12, w: 0.12, h: 0.24, d: 0.24, color: '#FFFFFF' },
    ]);
    node.setPosition(x, y + 0.8, z);
    this.addUltFx(node, ttl, (n, p) => {
      n.setPosition(x, y + 0.8 + p * 2.4, z);
      const s = 0.35 + p * 1.35;
      n.setScale(s, s, s);
      n.setRotationFromEuler(0, p * 540, 0);
    });
  }

  /** 大招范围伤害：可选冰冻（减速）与眩晕 */
  private ultDamage(x: number, z: number, radius: number, dmg: number, stun = 0, slow = 0): number {
    const r2 = radius * radius;
    let hits = 0;
    for (const m of this.mobs.mobs) {
      if (!m.alive) continue;
      const dx = m.x - x;
      const dz = m.z - z;
      if (dx * dx + dz * dz > r2) continue;
      if (Math.abs(m.y - this.player.pos.y) > 9) continue;
      const died = m.takeDamage(dmg, dx * 0.35, dz * 0.35, 0);
      if (stun > 0 && !m.def.worldBoss) m.applyStun(stun);
      if (slow > 0) m.applySlow(slow, 2.6);
      this.pushDmgText(m, dmg, true);
      if (died) this.onMobKilled(m);
      hits++;
    }
    return hits;
  }

  /** 释放第 index 个大招 */
  private castUlt(index: number): void {
    if (this.state !== 'playing' || this.overlay !== 'none' || this.mapSwitchT > 0) return;
    const s = this.ults[index];
    if (!s || s.cd > 0) return;
    if (s.charge < 100 && s.charges <= 0) {
      this.pushToast(`「${s.name}」能量不足 ${Math.floor(s.charge)}%`, 'rgba(255,255,255,0.82)');
      return;
    }
    if (s.charge >= 100) s.charge = 0;
    else s.charges--;
    s.cd = 1.1;
    this.ultShow = { id: s.id, name: s.name, color: s.color, t: 1.5, total: 1.5 };
    this.shakeT = Math.max(this.shakeT, 0.6);
    // 起手式：脚下升起能量光球 + 法阵
    this.spawnUltOrb(this.player.pos.x, this.player.pos.y, this.player.pos.z, s.color, 0.6);
    this.spawnUltRuneRing(this.player.pos.x, this.player.pos.y, this.player.pos.z, 4.2, s.color, 0.8);
    this.playSfx('sfx_win', 0.7);
    if (s.id === 'meteor') this.castMeteor();
    else if (s.id === 'thunder') this.castThunder();
    else this.castFrost();
  }

  /** 陨石天降：5 颗陨石依次砸落，大范围高额伤害 */
  private castMeteor(): void {
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    const yaw = this.camNode.eulerAngles.y * Math.PI / 180;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const dmg = 260 + this.wave * 10;
    for (let i = 0; i < 5; i++) {
      let x: number;
      let z: number;
      if (i === 0) {
        x = px + fx * 6;
        z = pz + fz * 6;
      } else {
        const a = Math.random() * Math.PI * 2;
        const r = 3 + Math.random() * 11;
        x = px + Math.sin(a) * r;
        z = pz + Math.cos(a) * r;
      }
      this.later(0.12 + i * 0.14, () => this.meteorLand(x, z, dmg));
    }
  }

  private meteorLand(x: number, z: number, dmg: number): void {
    const gy = this.world.findGroundY(x, z);
    const y = gy > 0 ? gy + 0.05 : this.player.pos.y;
    // 落点预警环（陨石下落期间可见）
    this.spawnUltRing(x, y, z, 2.2, '#FF7043', 0.34);
    // 下落陨石
    const rock = this.newUltNode('ultRock', () => [
      { x: -0.55, y: -0.55, z: -0.55, w: 1.1, h: 1.1, d: 1.1, color: '#4A3A34' },
      { x: -0.6, y: -0.2, z: -0.1, w: 0.22, h: 0.3, d: 0.9, color: '#FF7043' },
      { x: -0.2, y: -0.62, z: -0.4, w: 0.8, h: 0.24, d: 0.3, color: '#FFD54F' },
    ]);
    rock.setPosition(x, y + 20, z);
    rock.setScale(1.5, 1.5, 1.5);
    let trail = 0;
    this.addUltFx(rock, 0.3, (n, p) => {
      n.setPosition(x, y + 20 * (1 - p), z);
      n.setRotationFromEuler(p * 420, p * 320, 0);
      // 尾焰：每隔几帧喷出火星
      if (++trail % 3 === 0) {
        this.spawnFxColor(n.position.x, n.position.y + 0.6, n.position.z, p < 0.55 ? '#FFD54F' : '#FF7043');
      }
    });
    this.later(0.3, () => {
      this.ultDamage(x, z, 4.6, dmg);
      // 双重冲击环 + 法阵 + 岩块崩飞
      this.spawnUltRing(x, y, z, 4.6, '#FFB74D', 0.5);
      this.spawnUltRing(x, y, z, 6.6, '#FFD54F', 0.42);
      this.spawnUltRuneRing(x, y, z, 3.4, '#FF7043', 0.6);
      this.spawnUltBeam(x, y, z, 8, '#FF7043', 0.36);
      this.spawnUltBeam(x, y, z, 8, '#FFF3E0', 0.2);
      for (let i = 0; i < 16; i++) this.spawnFxColor(x, y + 0.7, z, '#FF7043');
      for (let i = 0; i < 10; i++) this.spawnFxColor(x, y + 1.1, z, '#FFD54F');
      this.spawnUltDebris(x, y + 0.5, z, ['#4A3A34', '#FF7043', '#FFD54F'], 12, 1);
      // 地面灼烧痕迹
      const scorch = this.newUltNode('ultScorch', () => {
        const boxes: BoxDef[] = [];
        for (let i = 0; i < 18; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 3.2;
          boxes.push({
            x: Math.cos(a) * r - 0.3, y: 0, z: Math.sin(a) * r - 0.3,
            w: 0.6, h: 0.04, d: 0.6,
            color: i % 3 === 0 ? '#FF8A65' : '#3E2723',
          });
        }
        return boxes;
      });
      scorch.setPosition(x, y + 0.02, z);
      this.addUltFx(scorch, 1.3, (n, p) => {
        const s = 1 + p * 0.18;
        n.setScale(s, 1, s);
      });
      this.shakeT = Math.max(this.shakeT, 0.3);
      this.playSfx('sfx_hit', 1);
      // 余波：延迟的二次爆燃
      this.later(0.16, () => {
        this.spawnUltRing(x, y, z, 8.5, '#FF7043', 0.36);
        for (let i = 0; i < 8; i++) this.spawnFxColor(x, y + 0.4, z, '#FFB74D');
        this.spawnUltDebris(x, y + 0.3, z, ['#FF7043', '#4A3A34'], 5, 0.8);
      });
    });
  }

  /** 雷霆万钧：22m 内最多 8 个敌人依次落雷并被电弧串联 */
  private castThunder(): void {
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    const dmg = 220 + this.wave * 9;
    const list = this.mobs.mobs
      .filter((m) => m.alive && (m.x - px) * (m.x - px) + (m.z - pz) * (m.z - pz) < 22 * 22)
      .sort((a, b) => {
        const da = (a.x - px) * (a.x - px) + (a.z - pz) * (a.z - pz);
        const db = (b.x - px) * (b.x - px) + (b.z - pz) * (b.z - pz);
        return da - db;
      })
      .slice(0, 8);
    if (!list.length) {
      for (let i = 0; i < 16; i++) this.spawnFxColor(px + (Math.random() - 0.5) * 6, this.player.pos.y + 2, pz + (Math.random() - 0.5) * 6, '#FFEB3B');
      this.spawnUltBolt(px, pz, this.player.pos.y, '#FFEB3B');
      this.spawnUltBeam(px, this.player.pos.y, pz, 11, '#FFEB3B', 0.4);
      this.spawnUltBeam(px, this.player.pos.y, pz, 11, '#FFFFFF', 0.22);
      this.spawnUltRing(px, this.player.pos.y, pz, 10, '#FFEB3B', 0.5);
      this.spawnUltRuneRing(px, this.player.pos.y, pz, 6, '#FFF176', 0.6);
      return;
    }
    let prev: Mob | null = null;
    list.forEach((m, i) => {
      this.later(i * 0.08, () => {
        if (!m.alive) return;
        const my = m.y + m.def.height * m.scale * 0.5;
        // 粗光柱 + 白色核心 + 天降折线雷
        this.spawnUltBeam(m.x, m.y, m.z, 12, '#FFEB3B', 0.3);
        this.spawnUltBeam(m.x, m.y, m.z, 12, '#FFFFFF', 0.18);
        this.spawnUltBolt(m.x, m.z, m.y, '#FFEB3B');
        this.spawnUltRing(m.x, m.y, m.z, 2.6, '#FFF176', 0.32);
        for (let k = 0; k < 10; k++) this.spawnFxColor(m.x, my, m.z, '#FFF176');
        for (let k = 0; k < 4; k++) this.spawnFxColor(m.x, my, m.z, '#FFFFFF');
        if (prev && prev.alive) {
          this.spawnUltArc(prev.x, prev.y + prev.def.height * prev.scale * 0.6, prev.z, m.x, my, m.z, '#FFEB3B');
        }
        const died = m.takeDamage(dmg, 0, 0, 0);
        this.pushDmgText(m, dmg, true);
        if (died) this.onMobKilled(m);
        if (!died) m.applyStun(0.6);
        this.playSfx('sfx_hit', 0.9);
        prev = m;
      });
    });
    // 中心雷域：三重扩散环 + 符文阵
    this.spawnUltRing(px, this.player.pos.y, pz, 22, '#FFEB3B', 0.6);
    this.spawnUltRing(px, this.player.pos.y, pz, 14, '#FFF176', 0.68);
    this.spawnUltRuneRing(px, this.player.pos.y, pz, 8, '#FFEB3B', 0.75);
  }

  /** 冰封千里：16m 内全部冻结 3.2s 并承受寒冰伤害 */
  private castFrost(): void {
    const px = this.player.pos.x;
    const py = this.player.pos.y;
    const pz = this.player.pos.z;
    const dmg = 160 + this.wave * 7;
    this.ultDamage(px, pz, 16, dmg, 3.2, 0.7);
    // 三重冰环 + 符文法阵
    this.spawnUltRing(px, py, pz, 16, '#81D4FA', 0.75);
    this.spawnUltRing(px, py, pz, 10, '#E1F5FE', 0.6);
    this.spawnUltRing(px, py, pz, 5.5, '#FFFFFF', 0.5);
    this.spawnUltRuneRing(px, py, pz, 6.5, '#81D4FA', 0.8);
    // 寒冰锥：从地面成片刺出
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 2.5 + Math.random() * 12.5;
      const sx = px + Math.sin(a) * r;
      const sz = pz + Math.cos(a) * r;
      const gy = this.world.findGroundY(sx, sz);
      this.spawnUltSpike(sx, gy > 0 ? gy + 0.02 : py, sz, 1.3 + Math.random() * 1.6, i % 3 === 0 ? '#E1F5FE' : '#81D4FA');
    }
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 15;
      this.spawnFxColor(px + Math.sin(a) * r, py + 0.4 + Math.random() * 2.4, pz + Math.cos(a) * r, i % 4 === 0 ? '#E1F5FE' : '#B3E5FC');
    }
    this.spawnUltDebris(px, py + 0.6, pz, ['#B3E5FC', '#E1F5FE', '#81D4FA'], 10, 0.8);
    for (const m of this.mobs.mobs) {
      if (!m.alive) continue;
      const dx = m.x - px;
      const dz = m.z - pz;
      if (dx * dx + dz * dz > 16 * 16) continue;
      this.spawnUltBeam(m.x, m.y, m.z, 5, '#81D4FA', 0.4);
      this.spawnUltRing(m.x, m.y, m.z, 1.9, '#E1F5FE', 0.4);
      // 敌人脚下冰刺 + 冻结碎屑
      this.spawnUltSpike(m.x + 0.7, m.y, m.z + 0.4, 1.5, '#E1F5FE', 0.75);
      this.spawnUltSpike(m.x - 0.6, m.y, m.z - 0.5, 1.2, '#B3E5FC', 0.7);
      for (let k = 0; k < 6; k++) {
        this.spawnFxColor(m.x, m.y + m.def.height * m.scale * 0.5, m.z, '#E1F5FE');
      }
    }
  }

  private updateClouds(dt: number): void {
    const px = this.player.pos.x;
    for (const c of this.clouds) {
      const p = c.node.position;
      let nx = p.x + c.speed * dt;
      if (nx - px > 80) nx -= 160;
      if (px - nx > 80) nx += 160;
      c.node.setPosition(nx, p.y, p.z);
    }
  }

  /** 手持模型姿态：挥砍弧线 + 换装弹出缩放 */
  private updateHandPose(): void {
    const swingP = this.swingT > 0 ? 1 - this.swingT / 0.22 : 0;
    const swing = Math.sin(swingP * Math.PI);
    let pop = 1;
    if (this.switchFxT > 0) {
      const t = 1 - this.switchFxT / 0.15; // 0 → 1
      pop = t < 0.55 ? (t / 0.55) * 1.15 : 1.15 - ((t - 0.55) / 0.45) * 0.15;
    }
    // 手臂姿态统一在 updatePlayerLegs 里按「步态 + 挥砍」计算，避免两处互相覆盖
    // 第一人称手部随步态轻颠、微摆；静止时归零
    const bob = (Math.abs(Math.sin(this.legPhase)) - 0.5) * 0.05 * this.walkAmp;
    const sway = Math.cos(this.legPhase) * 0.025 * this.walkAmp;
    if (this.viewModel) {
      // 挥砍前冲：起手 40% 内追加 Z 轴前推（推向画面内），让攻击更有「送出去」的力感
      const lunge = swingP < 0.4 ? Math.sin((swingP / 0.4) * Math.PI) * 0.18 : 0;
      this.viewModel.setPosition(
        VM_POS.x + sway, VM_POS.y - 0.04 * swing + bob, VM_POS.z - 0.08 * swing - lunge,
      );
      this.viewModel.setRotationFromEuler(
        VM_ROT.x + 16 * swing + lunge * 60, VM_ROT.y - sway * 60, VM_ROT.z + 8 * swing + sway * 90,
      );
      this.viewModel.setScale(VM_SCALE * pop, VM_SCALE * pop, VM_SCALE * pop);
    }
    if (this.handNode) {
      const base = this.handItem ? 1.3 : 0.85;
      this.handNode.setScale(base * pop, base * pop, base * pop);
    }
  }

  // ---------------- 主循环 ----------------
  update(dt: number): void {
    let d = dt;
    if (!isFinite(d) || d <= 0) d = 0.016;
    if (d > 0.05) d = 0.05;
    // 命中顿帧：命中/暴击的瞬间世界推进压到 20%，几十毫秒后自然回弹（HUD 计时不受影响）
    if (this.hitStopT > 0) {
      this.hitStopT = Math.max(0, this.hitStopT - d);
      d *= 0.2;
    }
    this.updateAudioState();
    this.updateAdFlow(d);
    // 分帧释放待销毁节点（怪物/宝箱/掉落物），任何状态下都推进
    this.mobs.flushGraveyard(2);
    flushNodeGraveyard(2);

    // 游戏圈按钮：仅菜单 / 暂停时显示，避免遮挡摇杆与战斗按钮
    const showClub = this.state === 'menu' || this.state === 'paused';
    if (showClub !== this.clubVisible) {
      this.clubVisible = showClub;
      setGameClubVisible(showClub);
    }

    if (this.actionCd > 0) this.actionCd -= d;
    this.lastDt = d;
    if (this.attackCd > 0) this.attackCd -= d;
    if (this.energyT > 0) this.energyT -= d;
    if (this.shieldT > 0) {
      this.shieldT -= d;
      if (this.shieldT <= 0) {
        this.shieldT = 0;
        this.shield = 0;
      }
    }
    if (this.swingT > 0) this.swingT -= d;
    // 连杀窗口 / 受击方向指示 / 波次结算浮层的计时
    if (this.comboT > 0) {
      this.comboT -= d;
      if (this.comboT <= 0) {
        this.comboT = 0;
        // v4.2 连杀中断：断掉 5 连以上给一次文字提示，玩家知道刚才断在多少
        if (this.comboN >= 5) {
          this.comboBreakN = this.comboN;
          this.comboBreakT = 1.1;
        }
        this.comboN = 0;
      }
    }
    if (this.hurtDirT > 0) this.hurtDirT -= d;
    if (this.hurtValT > 0) this.hurtValT -= d;
    if (this.bossCamT > 0) this.bossCamT = Math.max(0, this.bossCamT - d);
    // v4.1 准星命中反馈计时
    if (this.hitMarkT > 0) this.hitMarkT = Math.max(0, this.hitMarkT - d);
    // v4.2 强化粒子 / 连杀中断计时
    if (this.enhanceFxT > 0) this.enhanceFxT = Math.max(0, this.enhanceFxT - d);
    if (this.comboBreakT > 0) this.comboBreakT = Math.max(0, this.comboBreakT - d);
    // v4.0 三段连击断连计时 / 消耗品格冷却
    if (this.meleeChainT > 0) {
      this.meleeChainT -= d;
      if (this.meleeChainT <= 0) this.meleeChain = 0;
    }
    for (let i = 0; i < this.consCds.length; i++) {
      if (this.consCds[i] > 0) this.consCds[i] = Math.max(0, this.consCds[i] - d);
    }
    // v4.0 失败页长按 0.8s 快捷重开
    if (this.state === 'fail' && this.failHolding) {
      this.failHoldT += d;
      if (this.failHoldT >= 0.8) {
        this.failHolding = false;
        this.failHoldT = 0;
        this.retryWave();
      }
    } else if (!this.failHolding && this.failHoldT > 0) {
      this.failHoldT = 0;
    }
    // 视角切换平滑：0.18s 内把 viewBlend 追到目标值，第一/第三人称不再瞬间硬跳
    {
      const tgt = this.viewMode === 1 ? 1 : 0;
      const diff = tgt - this.viewBlend;
      if (Math.abs(diff) > 0.001) {
        const step = d / 0.18;
        this.viewBlend += Math.max(-step, Math.min(step, diff));
      } else {
        this.viewBlend = tgt;
      }
    }
    if (this.waveSettleT > 0) this.waveSettleT -= d;
    if (this.state === 'playing') this.runT += d;
    if (this.blockNameTimer > 0) this.blockNameTimer -= d;
    if (this.hintTimer > 0) this.hintTimer -= d;
    if (this.safeT > 0) this.safeT -= d;
    if (this.state === 'playing' && this.mode === 'treasure') this.updateTutorial(d);
    if (this.hurtT > 0) this.hurtT -= d * 2.2;
    if (this.shakeT > 0) this.shakeT -= d;
    if (this.invT > 0) this.invT -= d;
    if (this.bannerT > 0) this.bannerT -= d;
    if (this.slotFlash > 0) this.slotFlash -= d;
    if (this.lootT > 0) this.lootT -= d;
    if (this.switchFxT > 0) this.switchFxT -= d;
    this.timeAcc += d;
    this.updateHandPose();
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const t = this.toasts[i];
      // 新条 0.15s 淡入（HUD 用 fade 做透明度 + 左滑入场）
      if ((t.fade ?? 1) < 1) t.fade = Math.min(1, (t.fade ?? 0) + d / 0.15);
      t.alpha -= d / 2.4;
      if (t.alpha <= 0) this.toasts.splice(i, 1);
    }

    this.fpsAccum += dt;
    this.fpsFrames++;
    // 帧耗时平滑（0.1 权重），避免数字剧烈跳动
    this.frameMs = this.frameMs * 0.9 + dt * 1000 * 0.1;
    if (this.fpsAccum >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      // 低帧率自适应：持续低于 42fps 进入降载，回到 52fps 以上再恢复
      if (this.fps < 42) {
        this.lowFpsT += 0.5;
        this.highFpsT = 0;
      } else if (this.fps > 52) {
        this.highFpsT += 0.5;
        this.lowFpsT = 0;
      }
      if (!this.lowFps && this.lowFpsT >= 2) {
        this.lowFps = true;
        // 降载时同步收紧粒子预算到 45%：软件渲染 / 老机型上粒子是最大的单帧开销
        this.fxBudget = 0.45;
        this.applyRenderResolution(true);
      } else if (this.lowFps && this.highFpsT >= 4) {
        this.lowFps = false;
        this.fxBudget = 1;
        this.applyRenderResolution(false);
      }
    }

    const vis = view.getVisibleSize();
    if (vis.width !== this.lastW || vis.height !== this.lastH) this.relayout();

    // 换图倒计时必须无条件推进：即使过场内的世界更新抛异常，也不会把玩家锁死
    if (this.state === 'playing' && this.mapSwitchT > 0) {
      this.mapSwitchT = Math.max(0, this.mapSwitchT - d);
      if (this.mapSwitchT === 0 && this.mapSwitchDef) this.finishMapTransition();
    }

    if (this.state === 'loading') {
      this.loadTime += d;
      this.world.update(this.spawnX, this.spawnZ, 6, 4);
      const { ready, total } = this.world.readyCount(this.spawnX, this.spawnZ, 2);
      this.progress = Math.min(0.99, 0.1 + 0.9 * (ready / Math.max(1, total)));
      if (ready >= total && this.loadTime > 0.7) {
        this.progress = 1;
        this.state = 'menu';
      }
    } else if (this.state === 'menu') {
      this.world.update(this.spawnX, this.spawnZ, 2, 2);
      this.orbitCamera(d);
      this.updateClouds(d);
      this.updateFx(d);
    } else if (this.state === 'playing' || this.state === 'dead' || this.state === 'fail') {
      if (this.overlay === 'ad') {
        // 模拟广告倒计时不受状态限制（死亡页点「看广告复活」时 state 仍是 dead）
        if (this.mockAdResolve) {
          this.adT -= d;
          if (this.adT <= 0) this.finishMockAd();
        }
      } else if (this.state === 'playing') {
        if (this.overlay === 'reward') {
          // 宝箱奖励面板：3 秒倒计时自动关闭
          this.rewardT -= d;
          if (this.rewardT <= 0) this.closeReward();
        } else if (this.overlay === 'none') {
          this.updatePlaying(d);
        }
      }
    }

    // v3.2 一局结束（死亡 / 超时失败）写入战绩榜，只写一次
    if ((this.state === 'dead' || this.state === 'fail') && !this.runRecorded) {
      this.runRecorded = true;
      const wave = Math.max(1, this.wave);
      const isNewBest = recordRun(this.rank, wave, this.kills, todayStr());
      this.syncRankCloud();
      if (isNewBest) this.pushToast(`新纪录 · 第 ${wave} 波！`, '#FFD54F');
      // 最高连杀持久化：跨局保留，方便失败页与历史成绩对比
      try { sys.localStorage.setItem(GameRoot.COMBO_BEST_KEY, String(this.comboBestEver)); } catch { /* 忽略 */ }
    }

    // HUD 节流重绘：Graphics 几何会保留，30fps 足够流畅，且省下约一半 UI 绘制开销
    // 低帧率时进一步降到约 24fps，把 CPU 让给世界渲染
    this.hudAccum += dt;
    const hudInterval = this.lowFps ? GameRoot.HUD_INTERVAL_LOW : GameRoot.HUD_INTERVAL;
    if (this.hudAccum >= hudInterval) {
      this.hudAccum = 0;
      this.drawHud();
    }
  }

  /** v2.3 换图过场推进：分帧生成出生点周边区块并对齐镜头，完成后恢复玩法 */
  private updateMapTransition(d: number): void {
    // 生成/建模预算交给时间切片兜底，靠近点优先就绪
    try {
      this.world.update(this.spawnX, this.spawnZ, 2, 2);
      // 只等出生点贴身 3×3 就绪即揭幕，外圈交给 mapLoadT 加速流式补齐
      const { ready, total } = this.world.readyCount(this.spawnX, this.spawnZ, 1);
      this.mapSwitchProg = total > 0 ? ready / total : 0;
      if (ready >= total && this.mapSwitchT <= 0.6) {
        this.mapSwitchT = 0;
      }
    } catch (e) {
      // 任何异常都不能把玩家锁在过场里
      console.error('[map] transition error', e);
      this.mapSwitchT = 0;
    }
    this.updateCameraFollow();
    this.updateClouds(d);
    if (this.mapSwitchT === 0) this.finishMapTransition();
  }

  /** 揭幕：确保脚下有地面并落位（过场结束时统一调用一次） */
  private finishMapTransition(): void {
    this.mapSwitchDef = null;
    this.mapSwitchProg = 1;
    // 兜底：万一脚下尚未生成，则同步补齐，防止落地穿模
    if (this.world.findGroundY(this.spawnX, this.spawnZ) < 0) {
      this.world.preloadAt(this.spawnX, this.spawnZ, 1);
      this.world.buildMeshesNow(this.spawnX, this.spawnZ, 1);
    }
    this.player.spawn(this.spawnX, this.spawnY, this.spawnZ);
    this.mapLoadT = 0.9;
    console.log('[map] transition finished');
  }

  private updatePlaying(d: number): void {
    // 换图过场期间冻结玩法，只推进区块生成与镜头（完成后自动恢复）
    if (this.mapSwitchT > 0) {
      this.updateMapTransition(d);
      return;
    }
    // 攻击键长按自动连击：按住期间 CD 一转好就自动出手，连点手指不用抽筋
    // （机甲形态保留长按激光；翅膀形态的 tryAttack 内部已改为俯冲）
    if (this.attackTouchId >= 0 && this.mechActive <= 0) this.tryAttack();
    // v4.0 按住「放置」连续砌方块（actionCd 控制 0.14s 一次），造地形不用一格一格点
    if (this.placeHeld && this.overlay === 'none' && this.mode === 'treasure') this.placeBlock();
    this.updateDmgTexts(d);
    this.updateCoinFx(d);
    this.tickUlts(d);
    this.tickMech(d);
    this.tickWing(d);
    this.updateBombs(d);
    this.projectiles.update(
      d, this.mobs.mobs,
      (m, dmg, burn, chain) => this.onProjectileHit(m, dmg, burn, chain),
      (x, y, z) => this.spawnFxColor(x, y, z, '#9E9E9E'),
    );
    // 进场冻结期间加大构建预算，确保斗兽场网格快速生成完毕
    const warming = this.mode === 'arena' && this.arenaCd > 0;
    // 换图后短暂加大预算（分帧补齐，避免一帧同步重建几十个区块造成卡顿）
    if (this.mapLoadT > 0) this.mapLoadT -= d;
    const boost = warming || this.mapLoadT > 0;
    this.world.update(this.player.pos.x, this.player.pos.z, boost ? 2 : 1, boost ? 2 : 1);
    // v2.2 斗兽场地形兜底：极端情况掉出场地时拉回场心
    if (this.mode === 'arena' && this.player.pos.y < ARENA_GROUND_Y - 6) {
      this.player.spawn(ARENA_CX + 0.5, ARENA_GROUND_Y + 1.02, ARENA_CZ + 0.5);
      this.pushToast('已回到斗兽场中心', '#FFD54F');
    }
    // 玩家物理必须每帧推进（此前遗漏调用导致人物无法移动）
    this.updatePlayer(d);
    this.updateClones(d);
    this.updateClouds(d);
    this.updateFx(d);
    this.updateTarget();
    this.updateCameraFollow(d);

    // 波次流程（仅斗兽场；寻宝模式走传送门与宝箱懒生成）
    if (this.mode === 'arena' && this.arenaCd > 0) {
      // 进场倒计时结束开波
      this.arenaCd -= d;
      if (this.arenaCd <= 0) {
        this.arenaCd = 0;
        this.nextWave();
      }
    } else if (this.mode === 'arena' && this.freeT > 0) {
      // 通关后的自由活动时间：倒计时结束自动进入下一波
      this.freeT -= d;
      // 大 BOSS 波提前 3 秒预警（只提示一次），让玩家有时间补血/换装
      if (!this.bossWarned && this.freeT < 3 && this.freeT > 0 && (this.wave + 1) % 10 === 0) {
        this.bossWarned = true;
        this.pushToast(`⚠ 第 ${this.wave + 1} 波 · 大 BOSS 即将登场`, '#FF7043');
        this.playSfx('sfx_win', 0.6);
      }
      if (this.freeT <= 0) {
        this.freeT = 0;
        this.nextWave();
      }
    } else if (this.mode === 'arena' && this.betweenT > 0) {
      this.betweenT -= d;
      if (this.betweenT <= 0) this.waveActive = true;
    } else if (this.mode === 'arena' && this.spawnQueue.length > 0) {
      this.spawnT -= d;
      // v3.3 斗兽场：同屏上限 64 只 + 更快的入场节奏（0.12s 一只）
      const cap = this.mode === 'arena' ? 96 : MAX_ALIVE_MOBS;
      if (this.spawnT <= 0 && this.mobs.countHostile() < cap) {
        const ok = this.spawnMobFromQueue();
        // 前 3 波热身：刷怪间隔再缩 30%，开场别让玩家干等
        const fast = this.wave <= 3;
        this.spawnT = ok ? (fast ? 0.07 : 0.1) : (fast ? 0.42 : 0.6);
      }
    } else if (this.mode === 'arena' && this.waveActive) {
      if (!this.waveNoTimer) this.timeLeft -= d;
      // v4.4 清场判定双保险：场上没怪，或本波怪物已全部刷出且击杀数达标
      // （后者专治「一只怪卡在墙外/远处不动 → 整波永远清不掉 → 到点判负」）
      const allKilled = this.spawnQueue.length === 0 && this.waveKills >= this.waveTotal;
      if (this.mobs.countHostile() === 0 || allKilled) {
        this.waveCleared();
      } else if (!this.waveNoTimer && this.timeLeft <= 0) {
        this.timeLeft = 0;
        this.failByDeath = false;
        this.state = 'fail';
        this.jumpHeld = false;
      }
    } else if (this.mode === 'treasure') {
      // 传送门已移除，通过 HUD「挑战」按钮进入斗兽场
      // 宝箱点位懒生成（走近 44m 且区块就绪才生成实体）
      for (const s of this.treasureSpots) {
        if (s.spawned) continue;
        const sx = s.x - this.player.pos.x;
        const sz = s.z - this.player.pos.z;
        if (sx * sx + sz * sz > 44 * 44) continue;
        const gy = this.world.findGroundY(s.x, s.z);
        if (gy > SEA_LEVEL + 1) {
          s.spawned = true;
          // 品质随距离圈提升：内圈 ~第2波 / 中圈 ~第4波 / 外圈 ~第7波
          this.chests.spawn(s.x, gy, s.z, [2, 4, 7][s.ring] || 7, true);
        }
      }
      // 世界 BOSS 懒生成（走近 40m 且区块就绪才生成实体，本局一次；新手保护期内不激活）
      for (let i = 0; i < WORLD_BOSSES.length; i++) {
        if (this.bossSpawned[i] || this.safeT > 0) continue;
        const b = WORLD_BOSSES[i];
        const bdx = b.x - this.player.pos.x;
        const bdz = b.z - this.player.pos.z;
        if (bdx * bdx + bdz * bdz > 40 * 40) continue;
        const bm = this.mobs.spawn(b.kind, b.x, b.z, { scale: b.scale });
        if (bm) {
          this.bossSpawned[i] = true;
          this.pushToast(`世界BOSS · ${mobName(b.kind)} 就在附近！`, '#FFD54F');
        }
      }
      // v2.7 野外主动动物：密度翻倍（间隔 12s→6s，同屏上限 5→16，每轮最多 2 只）
      // v3.6 新手保护期内不刷野怪，出生点附近保持空旷
      if (this.safeT <= 0) {
        this.wildT -= d;
        if (this.wildT <= 0) {
          this.wildT = 6;
          if (this.mobs.countWild() < 16) {
            this.spawnWildAnimal();
            if (this.mobs.countWild() < 16) this.spawnWildAnimal();
          }
        }
      }
    }

    // 生物 AI
    const hasTarget = this.state === 'playing' && this.invT <= 0;
    this.mobs.update(d, this.player.pos.x, this.player.pos.y, this.player.pos.z,
      hasTarget, this.camNode.position.x, this.camNode.position.z);
    // 怪物事件：攻击玩家 / 苦力怕爆炸
    for (const mob of this.mobs.mobs) {
      if (mob.evAttack > 0) {
        // v2.5 新怪物攻击音效
        const atkSfx = this.mobSfxName(mob.def.kind);
        if (atkSfx) this.playSfx(atkSfx, 0.9);
        const dx = this.player.pos.x - mob.x;
        const dz = this.player.pos.z - mob.z;
        const dl = Math.sqrt(dx * dx + dz * dz) || 1;
        // v2.3 北极熊等：击退倍率
        // v3.6 斗兽场人多：击退力度减半，避免被四面乱推到怪身上
        const knock = (mob.def.knock || 1) * (this.mode === 'arena' ? 0.5 : 1);
        this.hurtPlayer(mob.evAttack, (dx / dl) * 4 * knock, (dz / dl) * 4 * knock, mob.def.name);
        // v2.3 蝎子：命中中毒
        if (mob.def.poisonHit) {
          this.poisonT = Math.max(this.poisonT, mob.def.poisonHit.dur);
          this.poisonDps = Math.max(this.poisonDps, mob.def.poisonHit.dps);
        }
        // v2.3 词缀：灼烧（玩家 3s 燃烧）/ 吸血（怪回血 20%）
        if (mob.affix === 'burn') {
          this.burnT = Math.max(this.burnT, 3);
          this.burnDps = Math.max(this.burnDps, 2);
        } else if (mob.affix === 'vamp') {
          mob.hp = Math.min(mob.maxHp, mob.hp + mob.evAttack * 0.2);
        }
        mob.evAttack = 0;
      }
      if (mob.evExplode > 0) {
        this.explode(mob.x, mob.y + 0.8, mob.z, mob.evExplode);
        mob.evExplode = 0;
      }
      if (mob.evSummon > 0) {
        // 蜘蛛女皇召唤小蜘蛛
        for (let i = 0; i < mob.evSummon; i++) {
          const a = Math.random() * Math.PI * 2;
          this.mobs.spawn('spider', mob.x + Math.sin(a) * 2, mob.z + Math.cos(a) * 2, { hp: 0.6, scale: 0.7 });
        }
        this.pushToast('蜘蛛女皇召唤了小蜘蛛！', '#EF5350');
        mob.evSummon = 0;
      }
    }
    // 灼烧致死等延迟死亡结算
    for (const mob of this.mobs.mobs) {
      if (!mob.alive && !mob.exploded && !(mob as any)._dropDone) {
        (mob as any)._dropDone = true;
        this.onMobKilled(mob);
      }
    }

    // 毒雾更新 + 玩家碰撞中毒
    this.updatePoison(d);

    // 掉落物拾取
    const picked = this.drops.update(
      d, this.player.pos.x, this.player.pos.y, this.player.pos.z,
      this.camNode.position.x, this.camNode.position.y, this.camNode.position.z,
    );
    for (const d2 of picked) {
      if (d2.coin > 0) {
        this.coins += d2.coin;
        this.coinDirty = true;
        // 金币从拾取处的屏幕位置飞向 HUD 金币面板
        const s = this.projectHud(d2.px, d2.py, d2.pz);
        // 数量上限保护：同屏最多 48 条飞行金币，超出丢最早的，避免 HUD 绘制暴涨
        if (this.coinFlies.length >= 48) this.coinFlies.shift();
        this.coinFlies.push({
          x0: s ? s.x : this.lastW * 0.5,
          y0: s ? s.y : this.lastH * 0.62,
          t: 0.55,
          ttl: 0.55,
          value: d2.coin,
        });
      } else if (d2.item) this.applyEquip(d2.item);
      else if (d2.cons) {
        if (this.addConsumable(d2.cons)) this.pushToast(`拾取 ${CONSUMABLES[d2.cons].name}`, CONSUMABLES[d2.cons].color);
        else this.pushToast(`${CONSUMABLES[d2.cons].name} 已满`, 'rgba(255,255,255,0.7)');
      } else if (d2.heal > 0) {
        this.hp = Math.min(this.maxHp, this.hp + d2.heal);
        this.pushToast(`+${d2.heal} 生命`, '#7BE38A');
      }
    }

    // 宝箱：漂浮 / 自转 / 靠近 1.6m 自动开启
    const opened = this.chests.update(d, this.player.pos.x, this.player.pos.y, this.player.pos.z);
    if (opened) this.onChestOpened(opened);
    const nd = this.chests.nearestDist(this.player.pos.x, this.player.pos.y, this.player.pos.z);
    this.chestHint = nd < 6.5 ? Math.max(0, Math.min(1, (6.5 - nd) / 4)) : 0;
    this.chestProgress = this.chests.openProgress(this.player.pos.x, this.player.pos.y, this.player.pos.z);

    // 冲刺时轻微拉宽视野，跑动更有速度感；BOSS 出场瞬间收窄视野做「推近」
    const bkV = Math.max(0, Math.min(1, this.bossCamT / 1.2));
    const wantFov = ((this.sprintHeld || this.joySprint) ? 92 : 85) - 6 * bkV;
    this.fov += (wantFov - this.fov) * Math.min(1, d * 8);
    if (Math.abs(this.fov - this.cam.fov) > 0.05) this.cam.fov = this.fov;

    // 戒指回血
    if (this.regenValue > 0 && this.hp < this.maxHp) {
      this.regenAcc += d * this.regenValue;
      while (this.regenAcc >= 1) {
        this.regenAcc -= 1;
        this.hp = Math.min(this.maxHp, this.hp + 1);
      }
    }

    // 动物补充
    this.animalT -= d;
    if (this.animalT <= 0) {
      this.animalT = 6;
      if (this.mobs.countAnimals() < 9) this.spawnAnimal();
    }
  }

  private updatePlayer(d: number): void {
    // 斗兽场进场读秒：冻结物理，避免落点未生成时自由落体
    if (this.mode === 'arena' && this.arenaCd > 0) {
      this.player.vel.set(0, 0, 0);
      this.player.pos.y = ARENA_GROUND_Y + 1.02;
      this.player.onGround = true;
      return;
    }
    let mx = this.joyX;
    let mz = -this.joyY;
    if (this.keys.has(KEY.W)) mz += 1;
    if (this.keys.has(KEY.S)) mz -= 1;
    if (this.keys.has(KEY.D)) mx += 1;
    if (this.keys.has(KEY.A)) mx -= 1;
    const len = Math.sqrt(mx * mx + mz * mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    // 摇杆推满 0.8s 自动冲刺：手机横屏单手也能跑起来，拇指不用一直顶到边缘
    const jm = Math.sqrt(this.joyX * this.joyX + this.joyY * this.joyY);
    if (jm >= 0.92) this.joyFullT += d;
    else this.joyFullT = 0;
    const joySprint = this.joyFullT >= 0.8;
    this.joySprint = joySprint;

    // v2.8 机甲形态：自由飞行，不走常规重力与碰撞
    if (this.mechActive > 0) {
      this.updateMechFlight(d, mx, mz);
      return;
    }
    // v3.7 翅膀形态：同样自由飞行
    if (this.wingActive > 0) {
      this.updateWingFlight(d, mx, mz);
      return;
    }

    this.player.update(d, this.world, mx, mz, this.jumpHeld || this.keys.has(KEY.SPACE), this.sprintHeld || joySprint);

    // 落地尘土：从空中（!prevOnGround）落地瞬间脚下喷一圈砂色粒子
    if (!this.prevOnGround && this.player.onGround) {
      const p = this.player.pos;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        this.spawnFxTrail(
          p.x + Math.cos(a) * 0.2, p.y + 0.05, p.z + Math.sin(a) * 0.2,
          '#D7C0A0',
          Math.cos(a) * 1.4, 1.6, Math.sin(a) * 1.4,
          0.32, 0.09,
        );
      }
    }
    this.prevOnGround = this.player.onGround;
  }

  private updateTarget(): void {
    const dir = this.player.forward(this.tmpDir);
    const hit = this.world.raycast(
      this.player.eyeX, this.player.eyeY, this.player.eyeZ,
      dir.x, dir.y, dir.z, 6,
    );
    this.target = hit;
    if (hit) {
      this.highlight.active = true;
      this.highlight.setPosition(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else {
      this.highlight.active = false;
    }
  }

  private updateCameraFollow(d: number = 0): void {
    const p = this.player;
    const dir = p.forward(this.tmpLook);

    // 视角插值：0.18s 内相机从「眼睛位置」平滑拉到「身后 5.2m」，切视角不再是硬切
    const vb = Math.max(0, Math.min(1, this.viewBlend));
    if (vb > 0.02) {
      // 第三人称：相机在玩家身后上方（拉远，视野更开阔）
      let dist = 5.2 * vb;
      // v4.0 BOSS 出场：0~1 的推近系数，镜头拉近 28%
      const bk = Math.max(0, Math.min(1, this.bossCamT / 1.2));
      if (bk > 0) dist *= 1 - 0.28 * bk;
      const height = p.eyeH + (3.05 - p.eyeH) * vb;
      // 相机避障①：从头部向后探测，撞到树/山体就把相机收到障碍前方，避免被挡
      const hlen = Math.sqrt(dir.x * dir.x + dir.z * dir.z) || 1;
      const backHit = this.world.raycast(
        p.pos.x, p.pos.y + p.eyeH, p.pos.z,
        -dir.x / hlen, 0, -dir.z / hlen, dist + 0.6,
      );
      if (backHit) {
        const hx = backHit.x + 0.5 - p.pos.x;
        const hz = backHit.z + 0.5 - p.pos.z;
        const hd = Math.sqrt(hx * hx + hz * hz);
        dist = Math.min(dist, Math.max(1.3 * vb, hd - 0.55));
      }
      // 相机避障②：相机点若落进方块内部，逐步向人物收缩
      let eye = new Vec3(
        p.pos.x - dir.x * dist,
        p.pos.y + height,
        p.pos.z - dir.z * dist,
      );
      for (let k = 1; k >= 0.3; k -= 0.05) {
        const cx = p.pos.x - dir.x * dist * k;
        const cy = p.pos.y + height * (0.5 + 0.5 * k);
        const cz = p.pos.z - dir.z * dist * k;
        eye = new Vec3(cx, cy, cz);
        if (!this.world.isSolidAt(cx, cy, cz)) break;
      }
      if (this.shakeT > 0) {
        const s = this.shakeT * 0.35;
        eye.x += (Math.random() - 0.5) * s;
        eye.y += (Math.random() - 0.5) * s;
        eye.z += (Math.random() - 0.5) * s;
      }
      this.camNode.setPosition(eye);
      // v1.4：看向玩家头顶上方稍前方（原为 eyeH*0.6），让人物整体下移到屏幕中心以下，
      // 中心准星不再压住脸部表情；瞄准射线本就由玩家视线方向发出，不受相机取景影响
      const target = new Vec3(p.pos.x + dir.x * 2, p.pos.y + p.eyeH + 0.2, p.pos.z + dir.z * 2);
      this.camNode.lookAt(target, Vec3.UP);
    } else {
      // 第一人称
      const eye = new Vec3(p.eyeX, p.eyeY, p.eyeZ);
      if (this.shakeT > 0) {
        const s = this.shakeT * 0.35;
        eye.x += (Math.random() - 0.5) * s;
        eye.y += (Math.random() - 0.5) * s;
        eye.z += (Math.random() - 0.5) * s;
      }
      this.camNode.setPosition(eye);
      this.camNode.lookAt(new Vec3(eye.x + dir.x, eye.y + dir.y, eye.z + dir.z), Vec3.UP);
    }

    // 同步人物模型位置、朝向
    if (this.playerNode) {
      this.playerNode.setPosition(p.pos.x, p.pos.y, p.pos.z);
      this.playerNode.setRotationFromEuler(0, -p.yaw * 180 / Math.PI, 0);
    }
    this.updatePlayerLegs(d);
  }

  /** 主角色走路：按水平位移估算速度，双腿前后分开摆动，双臂反相摆动（静止时自动回正） */
  private updatePlayerLegs(d: number): void {
    if (!this.playerNode || !this.legL || !this.legR) return;
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    if (!this.legInit) {
      this.legLastX = px;
      this.legLastZ = pz;
      this.legInit = true;
    }
    const dx = px - this.legLastX;
    const dz = pz - this.legLastZ;
    this.legLastX = px;
    this.legLastZ = pz;
    const spd = d > 0 ? Math.sqrt(dx * dx + dz * dz) / d : 0;
    const amp = Math.min(1, spd / 4.5);
    this.walkAmp = amp;
    this.legPhase += Math.min(spd, 8) * d * 2.6;
    const swing = Math.sin(this.legPhase) * 0.5 * amp * 180 / Math.PI;
    this.legL.setRotationFromEuler(swing, 0, 0);
    this.legR.setRotationFromEuler(-swing, 0, 0);
    // 双臂：与同侧腿反相摆动；挥砍时右臂（持械手）向前挥出 70°
    const atk = this.swingT > 0 ? Math.sin((1 - this.swingT / 0.22) * Math.PI) : 0;
    const armWalk = swing * 0.8;
    if (this.armL) this.armL.setRotationFromEuler(-armWalk * (1 - atk) - 10 * atk, 0, 0);
    if (this.armR) this.armR.setRotationFromEuler(armWalk * (1 - atk) + 70 * atk, 0, 0);
  }

  private applyCameraLook(target: Vec3, pos: Vec3): void {
    this.camNode.setPosition(pos);
    this.camNode.lookAt(target, Vec3.UP);
  }

  private orbitCamera(d: number): void {
    const spawn = new Vec3(this.spawnX, ARENA_GROUND_Y + 4.5, this.spawnZ);
    this.orbit += d * 0.22;
    const r = 15;
    const pos = new Vec3(
      spawn.x + Math.sin(this.orbit) * r,
      spawn.y + 3.2,
      spawn.z + Math.cos(this.orbit) * r,
    );
    this.applyCameraLook(spawn, pos);
  }

  private charPanelData(): CharPanelData {
    return {
      equip: this.equip,
      collected: this.collectedWeapons,
      attack: this.attackValue,
      maxHp: this.maxHp,
      armor: this.armorValue,
      regen: this.regenValue,
      skinIndex: this.skinIndex,
      skinUnlocked: this.skinUnlocked,
      titleLevel: this.titleLv,
    };
  }

  /** 寻宝模式：存活世界 BOSS 的方向指引（angle 相对相机朝向，弧度，0=正前方） */
  private collectBossArrows(): Array<{ angle: number; dist: number; name: string; hpRatio: number }> | null {
    if (this.state !== 'playing' || this.mode !== 'treasure') return null;
    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    const camBearing = Math.atan2(fx, fz);
    const out: Array<{ angle: number; dist: number; name: string; hpRatio: number }> = [];
    for (const m of this.mobs.mobs) {
      if (!m.def.worldBoss || !m.alive) continue;
      const dx = m.x - this.player.pos.x;
      const dz = m.z - this.player.pos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      let rel = Math.atan2(dx, dz) - camBearing;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      out.push({ angle: rel, dist, name: mobName(m.def.kind), hpRatio: m.hp / m.maxHp });
    }
    return out.length ? out : null;
  }

  /** 寻宝模式：最近宝箱的方位（相对相机弧度）+ 距离，用于准星旁的宝箱指引 */
  private collectChestArrow(): { angle: number; dist: number } | null {
    if (this.state !== 'playing' || this.mode !== 'treasure') return null;
    const n = this.chests.nearest(this.player.pos.x, this.player.pos.z);
    // 7m 内已有「靠近自动开启」提示条，40m 外还没生成实体，都不用指
    if (!n || n.dist < 7 || n.dist > 60) return null;
    const camBearing = Math.atan2(-Math.sin(this.player.yaw), -Math.cos(this.player.yaw));
    let rel = Math.atan2(n.x - this.player.pos.x, n.z - this.player.pos.z) - camBearing;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    return { angle: rel, dist: n.dist };
  }

  /**
   * v4.1 目标锁定：视野中心 ±45°、20m 内最贴近准星的敌人，投影成屏幕框。
   * 只做视觉提示（四角括号 + 距离 + 血条），不改动原有攻击判定。
   */
  private collectTargetLock(): { x: number; y: number; dist: number; name: string; hp: number; boss: boolean } | null {
    if (this.state !== 'playing') return null;
    const fx = -Math.sin(this.player.yaw);
    const fz = -Math.cos(this.player.yaw);
    let best: Mob | null = null;
    let bestScore = -Infinity;
    for (const m of this.mobs.mobs) {
      if (!m.alive || !m.def.hostile) continue;
      const dx = m.x - this.player.pos.x;
      const dz = m.z - this.player.pos.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < 1.4 || dist > 20) continue;
      const dot = (dx / dist) * fx + (dz / dist) * fz;
      if (dot < 0.7) continue;
      // 准星贴合度优先，其次才是距离：玩家瞄谁就锁谁
      const score = dot * 2 - dist / 20;
      if (score > bestScore) { bestScore = score; best = m; }
    }
    if (!best) return null;
    const s = this.projectHud(best.x, best.y + best.def.height * best.scale * 0.55, best.z);
    if (!s) return null;
    const dx = best.x - this.player.pos.x;
    const dz = best.z - this.player.pos.z;
    return {
      x: s.x, y: s.y,
      dist: Math.sqrt(dx * dx + dz * dz),
      name: best.def.name,
      hp: best.maxHp > 0 ? Math.max(0, best.hp / best.maxHp) : 1,
      boss: !!(best.def.worldBoss || best.def.bossBar),
    };
  }

  /** 世界坐标 → HUD 虚拟坐标（出屏返回 null） */
  private projectHud(x: number, y: number, z: number): { x: number; y: number } | null {
    this.tmpUiWorld.set(x, y, z);
    this.cam.convertToUINode(this.tmpUiWorld, this.hudNode, this.tmpUiPos);
    const sx = this.tmpUiPos.x + this.lastW * 0.5;
    const sy = this.lastH * 0.5 - this.tmpUiPos.y;
    if (sx < -30 || sx > this.lastW + 30 || sy < -30 || sy > this.lastH + 30) return null;
    return { x: sx, y: sy };
  }

  /** 命中飘字：上浮 0.8m / 0.6s，暴击金色弹跳 */
  private buildDmgTexts(): Array<{ x: number; y: number; text: string; crit: boolean; big?: boolean; alpha: number; scale: number }> {
    const out: Array<{ x: number; y: number; text: string; crit: boolean; big?: boolean; alpha: number; scale: number }> = [];
    for (const t of this.dmgTexts) {
      const prog = 1 - Math.max(0, t.t) / 0.6;
      // 飘字上浮 0.6m 后收住（0.05 → 0.65m），始终在 1.35m 的名牌之下
      const s = this.projectHud(t.x, t.y + prog * 0.6, t.z);
      if (!s) continue;
      out.push({
        x: s.x,
        y: s.y,
        text: `${t.n}`,
        crit: t.crit,
        big: t.n >= 100, // 大数字（≥100）金色描边 + 更大字号，区分普通小伤害
        alpha: Math.min(1, t.t / 0.25),
        scale: t.crit ? 1.2 + Math.sin(prog * Math.PI) * 0.35 : 1,
      });
    }
    return out;
  }

  /** 怪物头顶状态图标（眩晕 > 冰冻 > 灼烧，30m 内） */
  private buildStatusIcons(): Array<{ x: number; y: number; kind: 'burn' | 'slow' | 'stun' }> {
    const out: Array<{ x: number; y: number; kind: 'burn' | 'slow' | 'stun' }> = [];
    for (const m of this.mobs.mobs) {
      if (!m.alive) continue;
      const kind: 'burn' | 'slow' | 'stun' | null =
        m.stunT > 0 ? 'stun' : m.slowT > 0 ? 'slow' : m.burnT > 0 ? 'burn' : null;
      if (!kind) continue;
      const dx = m.x - this.player.pos.x;
      const dz = m.z - this.player.pos.z;
      if (dx * dx + dz * dz > 30 * 30) continue;
      const s = this.projectHud(m.x, m.y + m.def.height * m.scale + 0.75, m.z);
      if (s) out.push({ x: s.x, y: s.y, kind });
    }
    return out;
  }

  /** 头顶名牌：敌对怪按距离投影，颜色按等级区分（普通白 / 精锐绿 / 精英蓝 / 领主紫 / BOSS 金） */
  private buildMobNames(): Array<{ x: number; y: number; text: string; color: string; boss: boolean; near?: boolean }> {
    const out: Array<{ x: number; y: number; text: string; color: string; boss: boolean; near?: boolean }> = [];
    // 普通怪名牌只留最近的 2 只：百波斗兽场同屏几十只，全画会糊成一片文字墙
    const near: Array<{ d2: number; x: number; y: number; text: string; color: string }> = [];
    for (const m of this.mobs.mobs) {
      if (!m.alive || !m.def.hostile) continue;
      const boss = !!(m.def.worldBoss || m.def.bossBar);
      const lim = boss ? 70 : 34;
      const dx = m.x - this.player.pos.x;
      const dz = m.z - this.player.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > lim * lim) continue;
      // 名牌锚点抬到头顶 1.35m：给伤害飘字（0.35~1.15m）让出空间，两者不再叠字
      const s = this.projectHud(m.x, m.y + m.def.height * m.scale + 1.35, m.z);
      if (!s) continue;
      // 展示串缓存到怪物实例：百波同屏几十只时，每帧重拼字符串纯属浪费
      let text = (m as any)._nm as string | undefined;
      if (text === undefined) {
        text = m.affix ? `${m.def.name}·${AFFIX_NAMES[m.affix]}` : m.def.name;
        if (boss) text = '👑 ' + text;
        else if (m.tier >= 3) text = '★ ' + text;
        (m as any)._nm = text;
      }
      const color = MOB_TIER_COLORS[m.tier];
      // BOSS 与精英怪始终显示名字，普通怪进入候选池
      if (boss || m.tier >= 3) out.push({ x: s.x, y: s.y, text, color, boss, hp: m.maxHp > 0 ? m.hp / m.maxHp : 1 });
      else near.push({ d2, x: s.x, y: s.y, text, color });
    }
    near.sort((a, b) => a.d2 - b.d2);
    for (let i = 0; i < Math.min(2, near.length); i++) {
      const n = near[i];
      // near 标记：这两只是普通怪，HUD 只给淡底胶囊，不抢 BOSS/精英的视觉重心
      out.push({ x: n.x, y: n.y, text: n.text, color: n.color, boss: false, near: true });
    }
    return out;
  }

  /** 斗兽场 BOSS 在场时返回顶部大血条数据 */
  private buildArenaBoss(): { name: string; ratio: number; wave: number } | null {
    if (this.mode !== 'arena' || this.state !== 'playing') return null;
    for (const m of this.mobs.mobs) {
      if (!m.alive) continue;
      // 只统计斗兽场内的 BOSS：广场上的世界 BOSS（烈焰巨龙等）远在场外，不能串到斗兽场血条
      if (!isInArena(m.x, m.z)) continue;
      // 只给 10 波大 BOSS（体型明显放大）显示顶部大血条，小 BOSS 只显示头顶血条
      if (m.def.worldBoss || (m.def.bossBar && m.scale >= 2.4)) {
        return { name: m.def.name, ratio: Math.max(0, m.hp / m.maxHp), wave: this.wave };
      }
    }
    return null;
  }

  private drawHud(): void {
    // 翅膀穿戴姿态每帧对齐（收拢/展开、跟随身体朝向），必须在 HUD 与渲染之前更新
    this.tickWingPose(this.lastDt);
    const nameAlpha = this.blockNameTimer > 0 ? Math.min(1, this.blockNameTimer / 0.5) : 0;
    const hintAlpha = this.hintTimer > 0 ? Math.min(1, this.hintTimer / 1.2) : 0;
    const playing = this.state === 'playing';
    this.hud.draw({
      state: this.state,
      failByDeath: this.failByDeath,
      overlay: this.overlay,
      w: this.lastW,
      h: this.lastH,
      progress: this.progress,
      fps: this.fps,
      chunks: this.world.chunkCount(),
      backpack: this.backpack,
      selected: this.selected,
      slotFlash: this.slotFlash,
      reward: this.overlay === 'reward' ? this.reward : null,
      lootFeed: playing && this.lootT > 0 ? this.lootShow : null,
      lootAlpha: Math.min(1, Math.max(0, this.lootT) / 0.5),
      legendReady: playing,
      adPurpose: this.adPurpose,
      chestHint: playing ? this.chestHint : 0,
      chestProgress: playing ? this.chestProgress : 0,
      time: this.timeAcc,
      bannerSub: this.bannerSub,
      viewMode: this.viewMode,
      blockName: playing ? this.blockName : '',
      blockNameAlpha: nameAlpha,
      // 新手引导条只在开局 25 秒新手保护期内显示（末尾 2 秒淡出），不再永久占据画面中央
      hintAlpha: playing
        ? (this.mode === 'treasure' && !this.tutDone ? Math.min(1, Math.max(0, this.safeT) / 2) : hintAlpha)
        : 0,
      hintText: this.mode === 'treasure'
        ? this.tutorialText()
        : '「攻」击杀怪物 · 清空怪物进入下一波',
      joyActive: this.joyTouchId !== -1,
      joyX: this.joyX,
      joyY: this.joyY,
      musicOn: this.musicOn,
      musicVol: this.musicVol,
      sfxOn: this.sfxOn,
      failHold: this.state === 'fail' ? Math.min(1, this.failHoldT / 0.8) : 0,
      mobNames: playing ? this.buildMobNames() : [],
      arenaBoss: playing ? this.buildArenaBoss() : null,
      mapPanel: this.state === 'playing' && this.mapPanelOpen,
      mapSwitching: this.state === 'playing' && this.mapSwitchT > 0 && this.mapSwitchDef
        ? { id: this.mapSwitchDef.id, icon: this.mapSwitchDef.icon, name: this.mapSwitchDef.name, progress: this.mapSwitchProg }
        : null,
      mapName: MAPS[this.mapSave.selected].name,
      maps: MAP_LIST.map((m) => {
        const unlocked = isMapUnlocked(m.id, this.mapSave);
        const p = unlockProgress(m.id, this.mapSave);
        return {
          id: m.id,
          name: m.name,
          icon: m.icon,
          desc: m.desc,
          unlocked,
          selected: this.mapSave.selected === m.id,
          lockText: unlocked ? '' : `看广告解锁 · 宝箱 ${p.cur}/${p.need}`,
        };
      }),
      coords: { x: this.player.pos.x, y: this.player.pos.y, z: this.player.pos.z },
      hp: Math.ceil(this.hp),
      maxHp: this.maxHp,
      wave: this.wave,
      mobsLeft: this.mobs.countHostile() + this.spawnQueue.length,
      timeLeft: this.timeLeft,
      timeMax: this.timeMax,
      freeT: this.freeT,
      mode: this.mode,
      arenaCd: this.arenaCd,
      rewardPicked: this.rewardPicked,
      rewardSecond: this.rewardSecond,
      bossArrows: this.collectBossArrows(),
      chestArrow: this.collectChestArrow(),
      yaw: this.player.yaw,
      lowFps: this.lowFps,
      hitMark: this.hitMarkT > 0 ? { crit: this.hitMarkCrit, t: this.hitMarkT / 0.22 } : null,
      targetLock: playing ? this.collectTargetLock() : null,
      dmgTexts: this.buildDmgTexts(),
      statusIcons: this.buildStatusIcons(),
      consumables: this.consumables.map((c) => (c ? { id: c.id, name: CONSUMABLES[c.id].name, count: c.count, color: CONSUMABLES[c.id].color } : null)),
      shield: this.shield,
      energyT: this.energyT,
      bombArmed: this.bombArmed,
      safeTop: this.safeTopU,
      safeLeft: this.safeLeftU,
      kills: this.kills,
      coins: this.coins,
      titleLevel: this.titleLv,
      titleKills: this.titleStats.totalKills,
      titleBestWave: Math.max(this.rank.bestWave, this.wave),
      cloneCount: this.clones.length,
      cloneMax: GameRoot.CLONE_MAX,
      cloneCost: this.cloneCost(),
      coinFlies: this.coinFlies.map((f) => ({
        x0: f.x0, y0: f.y0, p: 1 - Math.max(0, f.t) / f.ttl,
      })),
      banner: this.banner,
      bannerAlpha: this.bannerT > 0 ? Math.min(1, this.bannerT / 0.6) : 0,
      toasts: this.toasts,
      hurt: Math.max(0, this.hurtT),
      combo: this.comboT > 0 ? this.comboN : 0,
      comboAlpha: Math.min(1, this.comboT / 0.5),
      comboLeft: Math.max(0, Math.min(1, this.comboT / 2.5)),
      hurtDir: this.hurtDirT > 0 ? this.hurtDirA : null,
      hurtDirAlpha: Math.min(1, this.hurtDirT / 0.4),
      hurtVal: this.hurtValT > 0 ? this.hurtVal : 0,
      lastHurtBy: this.lastHurtBy,
      consCd: this.consCds.map((t) => Math.max(0, t)),
      sprinting: this.sprintHeld || this.joySprint,
      atkHolding: this.attackTouchId >= 0 && this.mechActive <= 0 && this.wingActive <= 0,
      waveKills: this.waveKills,
      // v4.2 下一波预告 / 三段连击 / 连放 / 受击强度 / 强化粒子 / 连杀中断 / 本局金币
      nextWave: playing && this.mode === 'arena' && this.wave > 0 ? this.previewNextWave() : null,
      meleeChain: this.meleeChainT > 0 ? this.meleeChain : 0,
      placeHolding: this.placeHeld,
      hurtPower: this.hurtPower,
      enhanceFx: this.enhanceFxT > 0
        ? { slot: this.enhanceFxSlot, t: this.enhanceFxT, bonus: this.enhanceFxBonus }
        : null,
      comboBreak: this.comboBreakT > 0 ? { n: this.comboBreakN, t: this.comboBreakT } : null,
      runCoins: Math.max(0, this.coins - this.coinsRunStart),
      waveSettle: this.waveSettleT > 0 ? { ...this.waveSettle } : null,
      waveSettleAlpha: Math.min(1, this.waveSettleT / 0.4),
      runT: this.runT,
      runStats: this.state === 'fail' || this.state === 'dead' || this.state === 'paused'
        ? {
          kills: this.kills, wave: this.wave, time: this.runT,
          comboBest: this.comboBest, comboEver: this.comboBestEver,
        }
        : null,
      swing: this.swingT > 0 ? this.swingT / 0.22 : 0,
      adT: Math.max(0, this.adT),
      adReal: this.overlay === 'ad' && !this.mockAdResolve,
      adTotal: this.adPurpose === 'ult' ? AD_MOCK_SECONDS_ULT : AD_MOCK_SECONDS,
      ults: this.ults.map((s) => ({
        id: s.id, name: s.name, icon: s.icon, color: s.color,
        charge: s.charge, charges: s.charges, cd: s.cd,
      })),
      ultFx: this.ultShow ? { ...this.ultShow } : null,
      mech: {
        charge: this.mechCharge, charges: this.mechCharges, active: this.mechActive,
        cd: this.mechCd, duration: this.mechDuration,
        form: this.mechForm.id, formName: this.mechForm.name,
      },
      wing: {
        charge: this.wingCharge, charges: this.wingCharges, active: this.wingActive,
        cd: this.wingCd, duration: this.wingDuration,
        index: this.wingIndex, unlocked: this.wingUnlocked, coins: this.coins,
        height: this.wingHeight, dive: this.wingDive,
      },
      perfOn: this.showPerf,
      perf: this.showPerf
        ? {
          fps: this.fps, frameMs: this.frameMs,
          chunks: this.world.chunks.size, mobs: this.mobs.mobs.length, fx: this.fx.length,
        }
        : null,
      upgrades: UPGRADE_DEFS.map((def) => {
        const level = this.upg[def.key];
        const maxed = level >= def.max;
        const cost = upgradeCost(def, level);
        return {
          key: def.key, name: def.name, icon: def.icon, color: def.color,
          desc: def.desc(level), level, max: def.max, cost,
          canBuy: !maxed && this.coins >= cost,
        };
      }),
      daily: {
        checkedIn: checkedInToday(this.daily),
        day: checkInDay(this.daily),
        checkReward: todayCheckInReward(this.daily),
        streak: this.daily.streak,
        claimable: !checkedInToday(this.daily) || DAILY_TASKS.some((def) => {
          return !isTaskClaimed(this.daily, def.key) && taskProgress(this.daily, def.key) >= def.need;
        }),
        tasks: DAILY_TASKS.map((def) => {
          const cur = taskProgress(this.daily, def.key);
          const claimed = isTaskClaimed(this.daily, def.key);
          return {
            key: def.key, name: def.name, desc: def.desc,
            cur, need: def.need, reward: def.reward,
            done: cur >= def.need, claimed,
          };
        }),
      },
      rank: {
        bestWave: this.rank.bestWave,
        bestKills: this.rank.bestKills,
        runs: this.rank.runs.slice(0, 5).map((r) => ({ wave: r.wave, kills: r.kills, date: r.date })),
      },
      reviveCoins: this.revive.coins,
      char: this.overlay === 'character' ? this.charPanelData() : null,
      bag: this.overlay === 'bag'
        ? {
          items: this.inventory,
          collected: this.collectedWeapons,
          weaponId: this.equip.weapon?.id ?? null,
          // v4.0 已穿戴集合：物品栏里给当前装备打勾，避免同名装备分不清哪件在用
          equippedIds: (Object.keys(this.equip) as SlotId[])
            .map((s) => this.equip[s]?.id)
            .filter((v): v is string => !!v),
        }
        : null,
    });
  }
}

function mainStatText(item: EquipDef): string {
  if (item.slot === 'weapon') return `攻${item.dmg}`;
  if (item.slot === 'helmet') return `命+${item.hp}`;
  if (item.slot === 'armor') return `减伤${Math.round((item.armor || 0) * 100)}%`;
  if (item.slot === 'ring') return `回血${item.regen}/s`;
  return `攻+${item.dmg}`;
}
