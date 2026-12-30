// Game constants and formulas, ported from Asvel/ffxiv-gearing (MIT).

const tank = (name, main, hp) => ({ name, role: 'tank', main: 'STR', mods: { STR: main, VIT: 110 }, hp, trait: 1 });
const healer = name => ({ name, role: 'healer', main: 'MND', mods: { MND: 115, VIT: 100 }, hp: 105, trait: 1.3 });
const melee = (name, main, mod, vit, hp, gcd) =>
  ({ name, role: 'melee', main, mods: { [main]: mod, VIT: vit }, hp, trait: 1, gcd });
const ranged = name => ({ name, role: 'ranged', main: 'DEX', mods: { DEX: 115, VIT: 100 }, hp: 105, trait: 1.2 });
const caster = name => ({ name, role: 'caster', main: 'INT', mods: { INT: 115, VIT: 100 }, hp: 105, trait: 1.3 });

// `gcd` is the permanent haste of the job in percent, applied from level 80 like upstream does.
export const JOBS = {
  PLD: { ...tank('騎士', 100, 140), shield: true },
  WAR: tank('戰士', 105, 145),
  DRK: tank('暗黑騎士', 105, 140),
  GNB: tank('絕槍戰士', 100, 140),
  WHM: healer('白魔道士'),
  SCH: healer('學者'),
  AST: healer('占星術師'),
  SGE: healer('賢者'),
  MNK: melee('武僧', 'STR', 110, 100, 110, 80),
  DRG: melee('龍騎士', 'STR', 115, 105, 115),
  NIN: melee('忍者', 'DEX', 110, 100, 108, 85),
  SAM: melee('武士', 'STR', 112, 100, 109, 87),
  RPR: melee('奪魂者', 'STR', 115, 105, 115),
  VPR: melee('毒蛇劍士', 'DEX', 110, 100, 111, 85),
  BST: { ...melee('馴獸師', 'STR', 110, 100, 110), shield: true, partyBonus: 1, maxLevel: 50 },
  BRD: ranged('吟遊詩人'),
  MCH: ranged('機工士'),
  DNC: ranged('舞者'),
  BLM: caster('黑魔道士'),
  SMN: caster('召喚士'),
  RDM: caster('赤魔道士'),
  PCT: caster('繪靈法師'),
  BLU: { ...caster('青魔道士'), trait: 1.5, partyBonus: 1.01, maxLevel: 80 },
};
for (const job of Object.values(JOBS)) {
  job.speed = job.role === 'healer' || job.role === 'caster' ? 'SPS' : 'SKS';
  job.damage = job.speed === 'SPS' ? 'MDMG' : 'PDMG';
  job.secondary = job.role === 'tank' ? 'TEN' : job.role === 'healer' ? 'PIE' : 'DHT';
  job.subs = ['CRT', 'DET', 'DHT', job.speed];
  if (job.role === 'tank') job.subs.push('TEN');
  if (job.role === 'healer') job.subs.push('PIE');
}
export const COMBAT_JOBS = Object.keys(JOBS);

export const STAT_NAMES = {
  STR: '力量', DEX: '靈巧', INT: '智力', MND: '精神', VIT: '耐力',
  CRT: '暴擊', DHT: '直擊', DET: '信念', SKS: '技速', SPS: '詠速', TEN: '堅韌', PIE: '信仰',
};

export const LEVELS = {
  50: { main: 202, sub: 341, div: 341, det: 202, detTrunc: 5, ap: 75, apTank: 53 },
  60: { main: 218, sub: 354, div: 600, det: 600, detTrunc: 2, ap: 100, apTank: 78 },
  70: { main: 292, sub: 364, div: 900, det: 900, detTrunc: 1, ap: 125, apTank: 105 },
  80: { main: 340, sub: 380, div: 1300, det: 1300, detTrunc: 1, ap: 165, apTank: 115 },
  90: { main: 390, sub: 400, div: 1900, det: 1900, detTrunc: 1, ap: 195, apTank: 156 },
  100: { main: 440, sub: 420, div: 2780, det: 2780, detTrunc: 1, ap: 237, apTank: 190 },
};
// Duties with a fixed item level, from the game data of the Traditional Chinese client.
export const DUTIES = [
  { name: '異聞阿羅阿羅島', jobLevel: 90, syncLevel: 665 },
  { name: '異聞六根山', jobLevel: 90, syncLevel: 665 },
  { name: '異聞希拉狄哈水道', jobLevel: 90, syncLevel: 635 },
  { name: '100 級副本，沒有同步', jobLevel: 100 },
  { name: '絕 光暗未來殲滅戰', jobLevel: 100, syncLevel: 735 },
  { name: '絕 歐米茄驗證戰', jobLevel: 90, syncLevel: 635 },
  { name: '絕 龍詩戰爭', jobLevel: 90, syncLevel: 605 },
  { name: '絕 亞歷山大殲滅戰', jobLevel: 80, syncLevel: 475 },
  { name: '絕 究極武器破壞作戰', jobLevel: 70, syncLevel: 375 },
  { name: '絕 巴哈姆特殲滅戰', jobLevel: 70, syncLevel: 345 },
];
export const ROLE_NAMES = { tank: '坦克', healer: '治療', melee: '近戰', ranged: '遠程物理', caster: '遠程魔法' };

export const JOB_LEVELS = [50, 60, 70, 80, 90, 100];
export const SYNC_LEVEL_OF_JOB_LEVEL = { 50: 130, 60: 270, 70: 400, 80: 530, 90: 660, 100: 790 };

export const MATERIA_VALUES = [1, 2, 3, 4, 6, 16, 8, 24, 12, 36, 18, 54];
const GRADE_LEVELS = [15, 30, 45, 70, 160, 290, 420, 420, 560, 560, 690, 690];
const RESTRICTED = new Set([6, 8, 10, 12]); // usable in guaranteed slots and the first overmeld only
const SUCCESS = [
  [90, 82, 70, 58, 17, 17, 17, 17, 17, 17, 17, 17],
  [48, 44, 38, 32, 10, 0, 10, 0, 10, 0, 10, 0],
  [28, 26, 22, 20, 7, 0, 7, 0, 7, 0, 7, 0],
  [16, 16, 14, 12, 5, 0, 5, 0, 5, 0, 5, 0],
];

export function bestGrade(gear, index) {
  const big = index <= gear.materiaSlot && gear.level >= 290;
  for (let grade = 12; grade >= 1; grade--) {
    if (gear.level >= GRADE_LEVELS[grade - 1] && RESTRICTED.has(grade) === big) return grade;
  }
  return undefined;
}

export function successRate(gear, index, grade) {
  const advanced = index - gear.materiaSlot;
  return advanced < 0 ? 100 : SUCCESS[advanced]?.[grade - 1] ?? 0;
}

export const SLOTS = [
  { key: '13', slot: 13, name: '武器' },
  { key: '1', slot: 1, name: '武器' },
  { key: '2', slot: 2, name: '盾牌' },
  { key: '3', slot: 3, name: '頭部' },
  { key: '4', slot: 4, name: '身體' },
  { key: '5', slot: 5, name: '手部' },
  { key: '7', slot: 7, name: '腿部' },
  { key: '8', slot: 8, name: '腳部' },
  { key: '9', slot: 9, name: '耳飾' },
  { key: '10', slot: 10, name: '項鍊' },
  { key: '11', slot: 11, name: '手鐲' },
  { key: '12', slot: 12, name: '戒指' },
  { key: '-12', slot: 12, name: '戒指' },
];
export const slotsOf = job => SLOTS.filter(s =>
  JOBS[job].shield ? s.slot !== 13 : s.slot !== 1 && s.slot !== 2);

export const RACES = ['人族', '精靈族', '拉拉菲爾族', '貓魅族', '魯加族', '敖龍族', '硌獅族', '維艾拉族'];
export const CLANS = [
  '中原之民', '高地之民', '森林之民', '黑影之民', '平原之民', '沙漠之民', '逐日之民', '護月之民',
  '北洋之民', '紅焰之民', '晨曦之民', '暮暉之民', '掠日之民', '迷蹤之民', '密林之民', '山林之民',
];
export const CLAN_STATS = {
  STR: [2, 3, 0, 0, -1, -1, 2, -1, 2, 0, -1, 3, 3, 3, 0, -1],
  DEX: [-1, 0, 3, 0, 3, 1, 3, 2, -1, -2, 2, 0, -3, -3, 3, 0],
  VIT: [0, 2, -1, -1, -1, -2, 0, -2, 3, 3, -1, 2, 3, 3, -2, -1],
  INT: [3, -2, 2, 3, 2, 2, -1, 1, -2, 0, 0, 0, -3, -3, 1, 3],
  MND: [-1, 0, -1, 1, 0, 3, -1, 3, 1, 2, 3, -2, 3, 3, 1, 2],
};

// Extra magic damage of blue mages by intelligence gained from equipment and food.
const BLU_STEPS = [
  0, 12, 9, 13, 10, 14, 11, 15, 12, 16, 13, 18, 14, 20, 16, 21, 17, 22, 18, 23, 19, 24, 20, 26, 21, 27, 23, 28, 24,
  29, 26, 30, 28, 31, 30, 32, 32, 33, 34, 34, 36, 35, 38, 36, 40, 37, 44, 38, 46, 39, 49, 40, 52, 41, 54, 42, 57,
  43, 60, 44, 62, 45, 63, 46, 65, 47, 66, 48, 67, 49, 69, 50, 71, 51, 73, 52, 74, 53, 76, 54, 78, 55, 79, 56, 81,
  57, 94, 58, 140, 59, 160, 60, 180, 61, 230, 62, 250, 63, 280, 64, 320, 65, 350, 66, 360, 67, 380, 68, 400, 69,
  420, 70, 440, 71, 460, 72, 480, 73, 500, 74, 510, 75, 530, 76, 550, 77, 570, 78, 590, 79, 620, 80, 650, 81, 680,
  82, 710, 83, 740, 84, 750, 85, 770, 86, 790, 87, 810, 88, 830, 89, 860, 90, 880, 91, 900, 92, 930, 93, 960, 94,
  990, 95, 1030, 96, 1060, 97, 1080, 98, 1110, 99, 1140, 100, 1170, 101, 1200, 102, 1230, 103, 1260, 104, 1290, 105
];
export const BLU_MAGIC_DAMAGE = [];
for (let i = 0; i < BLU_STEPS.length; i += 2) {
  const end = BLU_STEPS[i + 2] ?? 1308;
  for (let j = BLU_STEPS[i]; j < end; j++) BLU_MAGIC_DAMAGE[j] = BLU_STEPS[i + 1];
}
