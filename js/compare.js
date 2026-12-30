// Reads gearsets and settings pasted from other tools, so that they can be compared in the same duty.
import { JOBS, COMBAT_JOBS, JOB_LEVELS, CLANS, MATERIA_VALUES, slotsOf } from './game.js';
import { extractCode, ShareError } from './share.js';
import { gearsetFromCode } from './gearset.js';

const MAX_TEXT = 20000;
const BIS_LINK = /https?:\/\/bis\.xivtc\.com\/[^\s]*/;
const WEAPON_SLOTS = [1, 13];
// Attribute labels are often shortened to their first characters.
const BONUS = /(暴擊?|直擊?|信念|信仰|詠[唱速度]*|技[能速度]*|堅韌?)\s*\+\s*(\d+)(?:\s*[×x*]\s*(\d))?/g;
const STAT_LABELS = { 暴: 'CRT', 直: 'DHT', 詠: 'SPS', 技: 'SKS', 堅: 'TEN', 信念: 'DET', 信仰: 'PIE' };

// Links of that site ask for the character level, so a level 90 duty often comes with level 100.
export function dutyLevel(data, { jobLevel, syncLevel }) {
  if (syncLevel === undefined || data.syncLevels[jobLevel].includes(syncLevel)) return jobLevel;
  return JOB_LEVELS.filter(l => l < jobLevel && data.syncLevels[l].includes(syncLevel)).pop() ?? jobLevel;
}

export const isBisText = text => BIS_LINK.test(text);

const normalize = text => text.normalize('NFKC').replace(/[・‧•]/g, '·');

// Returns { set, own, unknown } for a gearset, or { settings } for a link that only holds settings.
// `own` is the duty the gearset was made for, when that is known.
export function readPasted(data, text, defaultJob) {
  const trimmed = text.trim();
  if (trimmed === '') throw new ShareError('請先貼上要比較的配裝。');
  const link = trimmed.match(BIS_LINK)?.[0];
  const settings = link && readSettings(data, link);
  const found = readGearText(data, trimmed.replace(BIS_LINK, ' '), defaultJob);
  if (found) return { ...found, own: settings ? { jobLevel: settings.jobLevel, syncLevel: settings.syncLevel, clan: settings.clan } : found.own };
  if (settings) return { settings };
  if (!/^https?:\/\/\S+$/.test(trimmed)) {
    throw new ShareError('認不出裡面的裝備。請貼上 Asvel 或本站的分享連結，或從自動配裝網站整頁複製的文字。');
  }
  const own = new URLSearchParams(trimmed.slice(trimmed.indexOf('?') + 1));
  const { set, unknown } = gearsetFromCode(data, own.has('s') ? extractCode(own.get('r') ?? own.get('s')) : extractCode(trimmed));
  return { set, unknown, own: { jobLevel: set.jobLevel, syncLevel: set.syncLevel } };
}

function readSettings(data, link) {
  const params = new URL(link).searchParams;
  const number = name => Number(params.get(name)) || undefined;
  const job = params.get('job')?.toUpperCase();
  if (!COMBAT_JOBS.includes(job)) throw new ShareError('這個連結裡沒有職業，請在那個網站選好職業再複製。');
  const jobLevel = number('lv') ?? 100;
  if (!JOB_LEVELS.includes(jobLevel)) throw new ShareError(`目前只能算 ${JOB_LEVELS.join('、')} 級，連結裡是 ${jobLevel} 級。`);
  const syncLevel = number('ilvl');
  if (syncLevel !== undefined && !data.levelIndex.has(syncLevel)) throw new ShareError(`連結裡的同步裝等 ${syncLevel} 沒有資料。`);
  const clan = number('clan') ?? 0;
  return { job, jobLevel, syncLevel, clan: CLANS[clan] ? clan : 0, gcd: number('tg') };
}

// Finds the known gear and food names in a text, in reading order. Bonuses like "直+36" that follow a name belong to it.
function readGearText(data, text, defaultJob) {
  const source = normalize(text.slice(0, MAX_TEXT));
  const hits = findNames(data, source);
  if (!hits.some(h => h.gears.length > 0)) return undefined;
  const job = findJob(data, source, hits, defaultJob);
  const slots = slotsOf(job);
  const set = { job, jobLevel: undefined, syncLevel: undefined, clan: 0, pieces: {}, food: undefined };
  const unknown = [];
  hits.forEach(({ end, name, gears, food }, i) => {
    if (gears.length === 0) {
      if (data.usableBy(food, job)) set.food ??= food.id;
      return;
    }
    const section = source.slice(end, hits[i + 1]?.start);
    const usable = gears.filter(g => data.usableBy(g, job)).sort((a, b) => b.level - a.level);
    const level = Number(section.match(/\bil?(\d{2,3})\b/)?.[1]);
    const gear = usable.find(g => g.level === level) ?? usable[0];
    const slot = gear && slots.find(s => s.slot === gear.slot && !set.pieces[s.key]);
    if (slot === undefined) {
      unknown.push(name);
      return;
    }
    set.pieces[slot.key] = { id: gear.id, ...readBonuses(gear, section, job) };
  });
  if (Object.keys(set.pieces).length === 0) return undefined;
  const duty = source.match(/角色\s*(\d+)\s*級(?:\s*·\s*裝等同步\s*il?(\d+))?/);
  const jobLevel = Number(duty?.[1]);
  const syncLevel = Number(duty?.[2]) || undefined;
  const shown = syncLevel ?? Number(source.match(/↓\s*il?(\d+)/)?.[1]);
  if (data.levelIndex.has(shown)) set.syncLevel = shown;
  const known = JOB_LEVELS.includes(jobLevel) && (syncLevel === undefined || data.levelIndex.has(syncLevel));
  return { set, unknown, own: known ? { jobLevel, syncLevel } : undefined };
}

function readBonuses(gear, section, job) {
  const materias = [];
  const customStats = {};
  for (const [, label, value, times = 1] of section.matchAll(BONUS)) {
    const stat = STAT_LABELS[label] ?? STAT_LABELS[label[0]];
    if (!JOBS[job].subs.includes(stat)) continue;
    if (gear.custom) customStats[stat] ??= Number(value);
    const grade = MATERIA_VALUES.indexOf(Number(value)) + 1;
    if (grade > 0) for (let i = 0; i < times; i++) materias.push([stat, grade]);
  }
  return gear.custom ? { materias: [], customStats }
    : { materias: materias.slice(0, gear.advanced ? 5 : gear.materiaSlot) };
}

function findNames(data, source) {
  const names = new Map();
  const entry = name => {
    const key = normalize(name);
    if (!names.has(key)) names.set(key, { name, gears: [], food: undefined });
    return names.get(key);
  };
  for (const gear of data.gears.values()) entry(gear.name).gears.push(gear);
  for (const food of data.foods.values()) entry(food.name).food = food;
  const hits = [];
  for (const [key, value] of names) {
    for (let start = source.indexOf(key); start >= 0; start = source.indexOf(key, start + key.length)) {
      const end = start + key.length;
      // Very short names also occur inside other words.
      if (key.length < 3 && !(/^\s?$/.test(source.charAt(start - 1)) && /^\s?$/.test(source.charAt(end)))) continue;
      hits.push({ start, end, ...value });
    }
  }
  // A name may be part of a longer one, such as the augmented version of the same gear.
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  let last = 0;
  return hits.filter(h => {
    if (h.start < last) return false;
    last = h.end;
    return true;
  });
}

function findJob(data, source, hits, defaultJob) {
  const weapon = hits.flatMap(h => h.gears).find(g => WEAPON_SLOTS.includes(g.slot));
  const jobs = COMBAT_JOBS.filter(job => !weapon || data.usableBy(weapon, job));
  const named = [...source.matchAll(/\(([A-Z]{3})\)/g)].map(m => m[1]).find(job => jobs.includes(job));
  return named ?? (jobs.includes(defaultJob) ? defaultJob : jobs[0]);
}

// The original relic, or the same relic of another job, because its attributes are chosen by the player.
export function relicPieces(data, set, job) {
  const pieces = {};
  for (const { key, slot } of slotsOf(job)) {
    if (slot !== 2 && !WEAPON_SLOTS.includes(slot)) continue;
    const piece = Object.values(set.pieces).find(p => {
      const gear = data.gears.get(p.id);
      return gear.custom && (gear.slot === slot || slot !== 2 && WEAPON_SLOTS.includes(gear.slot));
    });
    if (!piece || Object.keys(piece.customStats ?? {}).some(stat => !JOBS[job].subs.includes(stat))) continue;
    const { level, source, equipLevel } = data.gears.get(piece.id);
    const relic = data.usableBy(data.gears.get(piece.id), job) ? data.gears.get(piece.id)
      : [...data.gears.values()].find(g => g.custom && g.slot === slot && g.level === level && g.equipLevel === equipLevel &&
        g.source.category === source.category && data.usableBy(g, job));
    if (relic) pieces[key] = { ...piece, id: relic.id };
  }
  return pieces;
}
