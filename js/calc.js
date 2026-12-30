// Gear data access, attribute totals and damage expectation. Formulas ported from Asvel/ffxiv-gearing (MIT).
import { JOBS, LEVELS, SYNC_LEVEL_OF_JOB_LEVEL, MATERIA_VALUES, CLAN_STATS, COMBAT_JOBS, BLU_MAGIC_DAMAGE, slotsOf } from './game.js';
import { CATEGORIES } from './categories.js';

export const floor = value => Math.trunc(value + 1e-7);

export class GearData {
  constructor(raw) {
    this.tcMaxLevel = raw.tcMaxLevel;
    this.syncLevels = raw.syncLevels;
    this.raw = raw;
    this.levelIndex = new Map(raw.levelCaps.level.map((level, i) => [level, i]));
    this.capsCache = new Map();
    const unpack = packed => {
      const stats = {};
      for (let i = 0; i < packed.length; i += 2) stats[raw.statKeys[packed[i]]] = packed[i + 1];
      return stats;
    };
    const sources = raw.sources.map(([category, detail, dead]) =>
      ({ category: CATEGORIES[category], detail, dead: dead === 1 }));
    this.gears = new Map();
    for (const r of raw.gears) {
      const bits = r[9];
      this.gears.set(r[0], {
        id: r[0], name: r[1], level: r[2], slot: r[3], composite: r[4] !== 0, capSlot: r[4] || r[3], role: r[5],
        jobs: raw.jobCategories[r[6]], equipLevel: r[7], materiaSlot: r[8],
        hq: !!(bits & 1), advanced: !!(bits & 2), custom: !!(bits & 4), unique: !!(bits & 8), noTc: !!(bits & 16),
        variable: !!(bits & 32), restricted: !!(bits & 64), tradable: !!(bits & 128),
        source: sources[r[10]], dead: sources[r[10]].dead || !!(bits & 256),
        stats: unpack(r[11]), bonusType: r[12], bonusStats: r[13] && unpack(r[13]),
      });
    }
    this.foods = new Map(raw.foods.map(r => [r[0],
      { id: r[0], name: r[1], level: r[2], jobs: raw.jobCategories[r[3]], stats: unpack(r[4]), rates: unpack(r[5]), noTc: r[6] === 1 }]));
  }

  caps(gear, level = gear.level) {
    const key = `${level},${gear.capSlot},${gear.role}`;
    let caps = this.capsCache.get(key);
    if (caps === undefined) {
      caps = {};
      const { levelCaps, slotCaps, roleCaps } = this.raw;
      for (const stat of Object.keys(slotCaps)) {
        caps[stat] = Math.round(levelCaps[stat][this.levelIndex.get(level)] *
          slotCaps[stat][gear.capSlot] * roleCaps[stat][gear.role] / 100000);
      }
      caps.DLY = Infinity;
      this.capsCache.set(key, caps);
    }
    return caps;
  }

  usableBy(item, job) {
    return (item.jobs & (1 << COMBAT_JOBS.indexOf(job))) !== 0;
  }
}

// The item level a gear is synced down to, or undefined when it keeps its own attributes and materia.
export function syncedLevel(gear, set) {
  let sync = set.syncLevel ?? Infinity;
  if (gear.variable) sync = Math.min(sync, SYNC_LEVEL_OF_JOB_LEVEL[set.jobLevel]);
  if (sync < gear.level) return sync;
  if (set.jobLevel < gear.equipLevel) return Math.min(gear.level, SYNC_LEVEL_OF_JOB_LEVEL[set.jobLevel]);
  return undefined;
}

export function gearStats(data, gear, materias, customStats, set) {
  const job = JOBS[set.job];
  // Upstream resolves "main" to VIT for tanks; the game grants the attack attribute, so STR is used here.
  const concrete = stat => stat === 'main' ? job.main : stat === 'secondary' ? job.secondary : stat;
  const stats = {};
  for (const [stat, value] of Object.entries(gear.stats)) {
    const key = concrete(stat);
    stats[key] = (stats[key] ?? 0) + value;
  }
  if (gear.custom && customStats) Object.assign(stats, customStats);
  const synced = syncedLevel(gear, set);
  if (synced !== undefined) {
    const caps = data.caps(gear, synced);
    for (const stat of Object.keys(stats)) stats[stat] = Math.min(stats[stat], caps[stat]);
  } else if (gear.materiaSlot > 0) {
    const added = {};
    for (const materia of materias) {
      if (materia) added[materia[0]] = (added[materia[0]] ?? 0) + MATERIA_VALUES[materia[1] - 1];
    }
    const caps = data.caps(gear);
    for (const stat of Object.keys(added)) {
      const base = stats[stat] ?? 0;
      stats[stat] = Math.min(base + added[stat], Math.max(base, caps[stat]));
    }
  }
  if (gear.bonusStats && (gear.bonusType === 9 && synced === 700 || gear.bonusType === 11 && set.job === 'BST')) {
    for (const [stat, value] of Object.entries(gear.bonusStats)) {
      const key = concrete(stat);
      stats[key] = (stats[key] ?? 0) + value;
    }
  }
  return stats;
}

export function baseStats(set) {
  const job = JOBS[set.job];
  const level = LEVELS[set.jobLevel];
  const stats = { PDMG: 0, MDMG: 0, CRT: level.sub, DHT: level.sub, DET: level.main, [job.speed]: level.sub,
    TEN: level.sub, PIE: level.main };
  for (const stat of [job.main, 'VIT']) {
    stats[stat] = floor(level.main * job.mods[stat] / 100) + CLAN_STATS[stat][set.clan ?? 0];
  }
  return stats;
}

// Compact attribute vector used by the search: everything that affects damage or recast time.
export const VECTOR_SIZE = 7;
const TABLE_SIZE = 10000;
export const vectorStats = job => [job.main, job.damage, 'CRT', 'DET', 'DHT', job.speed, 'TEN'];

export class Evaluator {
  constructor(data, set) {
    this.data = data;
    this.set = set;
    this.job = JOBS[set.job];
    this.level = LEVELS[set.jobLevel];
    this.keys = vectorStats(this.job);
    this.haste = set.jobLevel >= 80 && this.job.gcd || 100;
    this.party = this.job.partyBonus ?? 1.05;
    this.ap = this.job.role === 'tank' ? this.level.apTank : this.level.ap;
    this.jobDamage = floor(this.level.main * this.job.mods[this.job.main] / 1000);
    this.tank = this.job.role === 'tank';
    this.blue = set.job === 'BLU';
    this.baseMain = baseStats(set)[this.job.main];
    this.mimicry = this.blue ? 200 : 0;
    const food = set.food && data.foods.get(set.food);
    this.food = food;
    this.foodCap = this.keys.map(k => food?.stats[k] ?? 0);
    this.foodRate = this.keys.map(k => food?.stats[k] === undefined ? 0 : food.rates[k] ?? Infinity);
  }

  toVector(stats) {
    // Tenacity on gear does nothing for other roles.
    return this.keys.map(k => k === 'TEN' && !this.tank ? 0 : stats[k] ?? 0);
  }

  withFood(value, i) {
    const cap = this.foodCap[i];
    return cap === 0 ? value : value + Math.min(cap, floor(value * this.foodRate[i] / 100));
  }

  // Every attribute contributes its own factor to the damage. Index is the position in the attribute vector.
  factor(i, value) {
    const { main: lvMain, sub, div, det: lvDet, detTrunc } = this.level;
    value = this.withFood(value, i);
    if (i === 0) return floor(this.ap * (floor(value * this.party) - lvMain) / lvMain + 100) / 100;
    if (i === 2) {
      const crt = floor(200 * (value - sub) / div);
      return (crt + 400) / 1000 * ((crt + 50 + this.mimicry) / 1000) + 1;
    }
    if (i === 3) return floor((140 * (value - lvMain) / lvDet + 1000) / detTrunc) * detTrunc / 1000;
    if (i === 4) return 0.25 * floor(550 * (value - sub) / div + this.mimicry) / 1000 + 1;
    return this.tank ? floor(112 * (value - sub) / div + 1000) / 1000 : 1;
  }

  // Looks factors up instead of calculating them again, for searches that rate millions of combinations.
  tabulate() {
    this.tables = [0, 2, 3, 4, 6].reduce((ret, i) => {
      ret[i] = Float64Array.from({ length: TABLE_SIZE }, (_, value) => this.factor(i, value));
      return ret;
    }, []);
    this.gcds = Float64Array.from({ length: TABLE_SIZE }, (_, speed) => this.gcd(speed));
  }

  // Expected damage per 1 potency for total attributes without food.
  damage(main, weapon, crt, det, dht, ten) {
    if (this.blue) weapon += BLU_MAGIC_DAMAGE[this.withFood(main, 0) - this.baseMain] ?? 0;
    const t = this.tables;
    if (t && main < TABLE_SIZE && crt < TABLE_SIZE && det < TABLE_SIZE && dht < TABLE_SIZE && ten < TABLE_SIZE) {
      return 0.01 * (this.jobDamage + weapon) * t[0][main] * t[3][det] * t[6][ten] * this.job.trait * t[2][crt] * t[4][dht];
    }
    return 0.01 * (this.jobDamage + weapon) * this.factor(0, main) * this.factor(3, det) * this.factor(6, ten) *
      this.job.trait * this.factor(2, crt) * this.factor(4, dht);
  }

  damageOf(v) {
    return this.damage(v[0], v[1], v[2], v[3], v[4], v[6]);
  }

  gcd(speed) {
    if (this.gcds && speed < TABLE_SIZE) return this.gcds[speed];
    const { sub, div } = this.level;
    const value = this.withFood(speed, 5);
    return floor(floor((1000 - floor(130 * (value - sub) / div)) * 2500 / 1000) * this.haste / 1000) / 100;
  }
}

export function gearsetTotals(data, set) {
  const evaluator = new Evaluator(data, set);
  const { job, level, food } = evaluator;
  const stats = baseStats(set);
  let levels = 0;
  let weights = 0;
  for (const { key, slot } of slotsOf(set.job)) {
    const weight = slot !== 13 ? 1 : set.job === 'BLU' ? 0 : 2;
    weights += weight;
    const piece = set.pieces[key];
    if (!piece) continue;
    const gear = data.gears.get(piece.id);
    levels += gear.level * weight;
    for (const [stat, value] of Object.entries(gearStats(data, gear, piece.materias, piece.customStats, set))) {
      if (stat in stats) stats[stat] += value;
    }
  }
  const vector = evaluator.toVector(stats);
  const final = { ...stats };
  if (food) {
    for (const [stat, cap] of Object.entries(food.stats)) {
      if (stat in final) final[stat] += Math.min(cap, floor(stats[stat] * (food.rates[stat] ?? Infinity) / 100));
    }
  }
  const shown = [job.main, ...job.subs, 'VIT'];
  return {
    level: floor(levels / weights),
    stats: Object.fromEntries(shown.map(stat => [stat, final[stat]])),
    mitigation: job.role === 'tank' ? floor(200 * (final.TEN - level.sub) / level.div) / 10 : undefined,
    damage: evaluator.damageOf(vector),
    gcd: evaluator.gcd(vector[5]),
    vector,
  };
}
