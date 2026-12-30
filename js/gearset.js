// Converts between share codes and the gearset shape used by this app.
import { JOBS, slotsOf } from './game.js';
import { parse, stringify, ShareError } from './share.js';
import { syncedLevel } from './calc.js';

export function gearsetFromCode(data, code) {
  const parsed = parse(code);
  if (!(parsed.job in JOBS)) throw new ShareError('這是生產或採集職業的配裝，目前只支援戰鬥職業。');
  const set = { job: parsed.job, jobLevel: parsed.jobLevel, syncLevel: parsed.syncLevel, clan: 0, pieces: {}, food: undefined };
  const unknown = [];
  const slots = slotsOf(set.job);
  for (const { id, materias, customStats } of parsed.gears) {
    if (data.foods.has(id)) {
      set.food = id;
      continue;
    }
    const gear = data.gears.get(id);
    const slot = gear && slots.find(s => s.slot === gear.slot && !set.pieces[s.key]);
    if (slot === undefined) {
      unknown.push(id);
      continue;
    }
    set.pieces[slot.key] = { id, materias, ...(customStats ? { customStats } : {}) };
  }
  if (Object.keys(set.pieces).length === 0) throw new ShareError('連結裡沒有找到可用的裝備。');
  return { set, unknown };
}

export function codeFromGearset(data, set) {
  const gears = [];
  for (const { key } of slotsOf(set.job)) {
    const piece = set.pieces[key];
    if (!piece) continue;
    const gear = data.gears.get(piece.id);
    gears.push({
      id: piece.id,
      materias: syncedLevel(gear, set) !== undefined ? [] : piece.materias,
      customStats: gear.custom ? piece.customStats ?? {} : undefined,
    });
  }
  if (set.food) gears.push({ id: set.food, materias: [] });
  return stringify({ job: set.job, jobLevel: set.jobLevel, syncLevel: set.syncLevel, gears });
}
