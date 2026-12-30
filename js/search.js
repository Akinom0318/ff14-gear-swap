// Finds substitutes for chosen slots of a gearset.
import { bestGrade, successRate, slotsOf, MATERIA_VALUES } from './game.js';
import { Evaluator, baseStats, gearStats, gearsetTotals, syncedLevel, VECTOR_SIZE } from './calc.js';

const TIER_ORDER = { easy: 0, mid: 1, hard: 2 };
const BEAM = 800;
const SHORTLIST = 100;

// Indices of the highest scores that are at least `minimum`, best first.
function topIndices(scores, limit, minimum = 0) {
  let threshold = minimum;
  if (scores.length > limit) threshold = Math.max(minimum, Float64Array.from(scores).sort()[scores.length - limit]);
  const ret = [];
  for (let i = 0; i < scores.length; i++) if (scores[i] >= threshold) ret.push(i);
  return ret.sort((a, b) => scores[b] - scores[a]);
}

// options: { categories: string[], meld: 'none'|'one'|'full', gcd: 'keep'|'same'|'any',
//            minLevel, wearLevel, tcOnly }
export class Finder {
  constructor(data, set, options, reference = set) {
    this.data = data;
    this.set = set;
    this.options = options;
    this.evaluator = new Evaluator(data, set);
    this.categories = new Set(options.categories);
    this.slots = slotsOf(set.job);
    this.vectors = Object.fromEntries(this.slots.map(({ key }) => [key, this.pieceVector(set.pieces[key])]));
    // The recast limit always refers to the recommended gearset, not to the one being edited.
    this.targetGcd = options.targetGcd ?? gearsetTotals(data, reference).gcd;
  }

  pieceVector(piece) {
    if (!piece) return new Array(VECTOR_SIZE).fill(0);
    const gear = this.data.gears.get(piece.id);
    return this.evaluator.toVector(gearStats(this.data, gear, piece.materias, piece.customStats, this.set));
  }

  gcdAllowed(speed, evaluator = this.evaluator) {
    if (this.options.gcd === 'any') return true;
    const gcd = evaluator.gcd(speed);
    return this.options.gcd === 'same' ? gcd === this.targetGcd : gcd <= this.targetGcd;
  }

  candidates(slot, excludeId) {
    const { minLevel, tcOnly } = this.options;
    const { job } = this.evaluator;
    const wearLevel = Math.min(this.options.wearLevel, job.maxLevel ?? 100);
    const ret = [];
    for (const gear of this.data.gears.values()) {
      if (gear.slot !== slot || gear.id === excludeId || gear.dead || gear.composite || gear.restricted || gear.custom) continue;
      if (gear.level < minLevel || gear.equipLevel > wearLevel || tcOnly && gear.noTc) continue;
      if (!this.categories.has(gear.source.category.id) || !this.data.usableBy(gear, this.set.job)) continue;
      if (slot !== 2 && gear.stats[job.main] === undefined && gear.stats.main === undefined) continue;
      ret.push(gear);
    }
    return ret;
  }

  // Every distinct way to meld a gear, as { gear, materias, vector }.
  melds(gear) {
    const { set, data, evaluator } = this;
    const { meld } = this.options;
    const stats = evaluator.job.subs.filter(s => s !== 'PIE');
    let count = syncedLevel(gear, set) !== undefined ? 0 : gear.materiaSlot;
    if (count > 0 && gear.advanced && meld !== 'none') count = meld === 'full' ? 5 : Math.min(5, count + 1);
    const grades = Array.from({ length: count }, (_, i) => bestGrade(gear, i));
    const groups = [];
    for (const grade of grades) {
      const last = groups[groups.length - 1];
      if (last && last.grade === grade) last.count++;
      else groups.push({ grade, count: 1 });
    }
    const pick = (n, from) => n === 0 ? [[]]
      : stats.slice(from).flatMap((stat, i) => pick(n - 1, from + i).map(rest => [stat, ...rest]));
    let combos = [[]];
    for (const { grade, count: n } of groups) {
      const picks = pick(n, 0).map(p => p.map(stat => [stat, grade]));
      combos = combos.flatMap(c => picks.map(p => [...c, ...p]));
    }
    const base = gearStats(data, gear, [], undefined, set);
    const caps = data.caps(gear);
    const seen = new Map();
    for (const materias of combos) {
      const total = { ...base };
      for (const [stat, grade] of materias) {
        const before = total[stat] ?? 0;
        total[stat] = Math.min(before + MATERIA_VALUES[grade - 1], Math.max(base[stat] ?? 0, caps[stat]));
      }
      const vector = evaluator.toVector(total);
      const key = vector.join();
      if (!seen.has(key)) seen.set(key, { gear, materias, vector });
    }
    return [...seen.values()];
  }

  // Drops melds and gears that can never be part of the best result.
  prune(options, isRing) {
    const mode = this.options.gcd;
    const covers = (a, b) => {
      for (let i = 0; i < VECTOR_SIZE; i++) {
        if (i === 5) {
          if (mode === 'same' ? a[5] !== b[5] : mode === 'keep' && a[5] < b[5]) return false;
        } else if (a[i] < b[i]) return false;
      }
      return true;
    };
    const sum = v => v.reduce((x, y) => x + y, 0) - (mode === 'any' ? v[5] * 0.999 : 0);
    const sorted = options.map(o => ({ o, s: sum(o.vector) })).sort((a, b) => b.s - a.s ||
      TIER_ORDER[a.o.gear.source.category.tier] - TIER_ORDER[b.o.gear.source.category.tier] || b.o.gear.id - a.o.gear.id);
    const kept = [];
    for (const { o } of sorted) {
      // A unique ring can only be worn once, so one better unique ring does not make another ring useless.
      let blockers = 0;
      const ids = new Set();
      for (const k of kept) {
        if (!covers(k.vector, o.vector)) continue;
        if (!isRing || !k.gear.unique || k.gear.id === o.gear.id) blockers = 2;
        else if (!ids.has(k.gear.id)) { ids.add(k.gear.id); blockers++; }
        if (blockers >= 2) break;
      }
      if (blockers < 2 && (isRing || blockers === 0)) kept.push(o);
    }
    return kept;
  }

  // Best meld of every candidate for one slot while the rest of the set stays the same.
  alternatives(key, limit = 12) {
    const { slot } = this.slots.find(s => s.key === key);
    const { evaluator } = this;
    const rest = this.fixedTotal([key]);
    const other = key === '12' ? '-12' : key === '-12' ? '12' : undefined;
    const otherId = other && this.set.pieces[other]?.id;
    const ret = [];
    for (const gear of this.candidates(slot, this.set.pieces[key]?.id)) {
      if (gear.unique && gear.id === otherId) continue;
      let best;
      for (const option of this.melds(gear)) {
        const v = rest.map((x, i) => x + option.vector[i]);
        const allowed = this.gcdAllowed(v[5]);
        const damage = evaluator.damageOf(v);
        if (!best || allowed && !best.allowed || allowed === best.allowed && damage > best.damage) {
          best = { id: gear.id, materias: option.materias, damage, gcd: evaluator.gcd(v[5]), allowed };
        }
      }
      if (best) ret.push(best);
    }
    return ret.sort((a, b) => b.allowed - a.allowed || b.damage - a.damage).slice(0, limit);
  }

  // Every usable food with the gear unchanged, best first. Food is never synced down.
  foods() {
    const { data, set } = this;
    const v = this.fixedTotal([]);
    const ret = [];
    for (const food of data.foods.values()) {
      if (this.options.tcOnly && food.noTc || !data.usableBy(food, set.job)) continue;
      const evaluator = new Evaluator(data, { ...set, food: food.id });
      ret.push({ id: food.id, level: food.level, damage: evaluator.damageOf(v), gcd: evaluator.gcd(v[5]),
        allowed: this.gcdAllowed(v[5], evaluator) });
    }
    return ret.sort((a, b) => b.allowed - a.allowed || b.damage - a.damage || b.level - a.level);
  }

  fixedTotal(excluded) {
    const total = this.evaluator.toVector(baseStats(this.set));
    for (const { key } of this.slots) {
      if (excluded.includes(key)) continue;
      const v = this.vectors[key];
      for (let i = 0; i < VECTOR_SIZE; i++) total[i] += v[i];
    }
    return total;
  }

  // Replaces all given slots at once. Beam search, then exhaustive pairwise improvement.
  solve(keys, progress = () => {}) {
    const { evaluator, slots, set } = this;
    const skipped = [];
    const lists = [];
    for (const key of keys) {
      const { slot } = slots.find(s => s.key === key);
      const all = this.candidates(slot, undefined).flatMap(gear => this.melds(gear));
      const ringBan = slot === 12 && !(keys.includes('12') && keys.includes('-12'))
        ? set.pieces[key === '12' ? '-12' : '12']?.id : undefined;
      const usable = all.filter(o => !(o.gear.unique && o.gear.id === ringBan));
      const list = this.prune(usable, slot === 12);
      if (list.length > 0) lists.push({ key, list });
      else skipped.push(key);
    }
    if (lists.length === 0) return { pieces: {}, skipped, gcdMet: true };
    lists.sort((a, b) => a.list.length - b.list.length);
    const ringA = lists.findIndex(l => l.key === '12');
    const ringB = lists.findIndex(l => l.key === '-12');
    const clash = (a, b) => a.gear.unique && a.gear.id === b.gear.id;

    const n = lists.length;
    const fixed = this.fixedTotal(lists.map(l => l.key));
    const rate = v => this.gcdAllowed(v[5]) ? evaluator.damageOf(v)
      : -1000 - Math.abs(evaluator.gcd(v[5]) - this.targetGcd) * 1000 + evaluator.damageOf(v) / 1000;

    // Reaching the recast limit may cost damage, so speed gets a weight in the score. The smallest weight that
    // satisfies the limit gives the best result; find it by bisection and collect good states on the way.
    const finals = [];
    const run = weight => {
      const states = this.beam(lists, fixed, weight, ringA, ringB, clash, rate, finals);
      const speed = states[0].v[5];
      return this.gcdAllowed(speed) ? 0 : Math.sign(evaluator.gcd(speed) - this.targetGcd);
    };
    const direction = run(0);
    progress(0.3);
    if (direction !== 0) {
      let low = 0;
      let high = 0.0002;
      while (high < 0.004 && run(direction * high) === direction) {
        low = high;
        high *= 2;
      }
      for (let i = 0; i < 4; i++) {
        const middle = (low + high) / 2;
        if (run(direction * middle) === direction) low = middle;
        else high = middle;
        progress(0.3 + 0.1 * (i + 1));
      }
    }
    finals.sort((x, y) => y.score - x.score);

    // Improve several distinct starting points so that one local optimum does not decide the result.
    const starts = finals.slice(0, 1);
    for (const s of finals) {
      if (starts.length >= 4) break;
      if (starts.every(t => t.choice.filter((c, i) => c !== s.choice[i]).length > n / 3)) starts.push(s);
    }
    let best = finals[0];
    for (const start of starts) {
      const improved = this.improve(start, lists, rate, (i, j, a, b, choice) => {
        if (ringA < 0 || ringB < 0) return false;
        const at = r => r === i ? a : r === j ? b : choice[r];
        return clash(lists[ringA].list[at(ringA)], lists[ringB].list[at(ringB)]);
      });
      if (improved.score > best.score) best = improved;
    }
    progress(1);
    const pieces = {};
    lists.forEach(({ key, list }, i) => {
      const o = list[best.choice[i]];
      pieces[key] = { id: o.gear.id, materias: o.materias };
    });
    return { pieces, skipped, gcdMet: this.gcdAllowed(best.v[5]) };
  }

  // Beam search over all lists, best state first. `weight` is the relative value of one point of speed.
  // The best complete sets under the real recast limit are added to `finals`.
  beam(lists, fixed, weight, ringA, ringB, clash, rate, finals) {
    const { evaluator } = this;
    const n = lists.length;
    // Slots not decided yet are represented by their best option judged alone.
    const guess = lists.map(({ key, list }) => {
      const rest = this.fixedTotal([key]);
      let best;
      for (const o of list) {
        const v = rest.map((x, i) => x + o.vector[i]);
        const damage = evaluator.damageOf(v) * Math.exp(weight * v[5]);
        if (!best || damage > best.damage) best = { damage, vector: o.vector };
      }
      return best.vector;
    });

    let states = [{ v: fixed, choice: [] }];
    for (let level = 0; level < n; level++) {
      const { list } = lists[level];
      const rest = new Array(VECTOR_SIZE).fill(0);
      for (let j = level + 1; j < n; j++) for (let i = 0; i < VECTOR_SIZE; i++) rest[i] += guess[j][i];
      const pairWith = level === ringA ? ringB : level === ringB ? ringA : -1;
      const size = list.length;
      const scores = new Float64Array(states.length * size);
      for (let p = 0; p < states.length; p++) {
        const s = states[p].v.map((x, i) => x + rest[i]);
        const partner = pairWith >= 0 && pairWith < level
          ? lists[pairWith].list[states[p].choice[pairWith]] : undefined;
        for (let c = 0; c < size; c++) {
          const o = list[c].vector;
          scores[p * size + c] = partner && clash(list[c], partner) ? -1
            : evaluator.damage(s[0] + o[0], s[1] + o[1], s[2] + o[2], s[3] + o[3], s[4] + o[4], s[6] + o[6]) *
              Math.exp(weight * (s[5] + o[5]));
        }
      }
      if (level === n - 1) {
        const rated = scores.map((score, index) => {
          if (score < 0) return -Infinity;
          const o = list[index % size].vector;
          return rate(states[Math.floor(index / size)].v.map((x, i) => x + o[i]));
        });
        for (const index of topIndices(rated, 200, -Number.MAX_VALUE)) {
          const parent = states[Math.floor(index / size)];
          const c = index % size;
          finals.push({ v: parent.v.map((x, i) => x + list[c].vector[i]), choice: [...parent.choice, c], score: rated[index] });
        }
      }
      // Two states with equal attributes are interchangeable, unless they block different unique rings later on.
      const openRing = level === ringA && ringB > level || level === ringB && ringA > level ? level
        : [ringA, ringB].find(r => r >= 0 && r < level && (r === ringA ? ringB : ringA) > level);
      const kept = new Map();
      for (const index of topIndices(scores, BEAM * 2)) {
        const parent = states[Math.floor(index / size)];
        const c = index % size;
        const o = list[c].vector;
        const v = parent.v.map((x, i) => x + o[i]);
        const ring = openRing === undefined ? 0
          : lists[openRing].list[openRing === level ? c : parent.choice[openRing]].gear.id;
        const id = `${v.join()},${ring}`;
        if (!kept.has(id)) kept.set(id, { v, choice: [...parent.choice, c] });
        if (kept.size >= BEAM) break;
      }
      states = [...kept.values()];
    }
    return states;
  }

  // The most promising options of a slot: best overall plus best of every speed, judged with the rest unchanged.
  shortlist(list, total, current) {
    const { evaluator } = this;
    if (list.length <= SHORTLIST) return list.map((_, i) => i);
    const t = total.map((x, k) => x - current[k]);
    const scored = list.map(({ vector: o }, i) => ({ i, speed: o[5], damage:
      evaluator.damage(t[0] + o[0], t[1] + o[1], t[2] + o[2], t[3] + o[3], t[4] + o[4], t[6] + o[6]) }))
      .sort((a, b) => b.damage - a.damage);
    const perSpeed = new Map();
    return scored.filter(({ speed }, rank) => {
      const used = perSpeed.get(speed) ?? 0;
      perSpeed.set(speed, used + 1);
      return rank < SHORTLIST || this.options.gcd !== 'any' && used < 12;
    }).map(x => x.i);
  }

  improve(start, lists, rate, clashes) {
    let { v, choice, score } = start;
    choice = [...choice];
    const n = lists.length;
    const w = new Array(VECTOR_SIZE);
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const li = lists[i].list;
          const lj = lists[j].list;
          const oi = li[choice[i]].vector;
          const oj = lj[choice[j]].vector;
          const rest = v.map((x, k) => x - oi[k] - oj[k]);
          const as = this.shortlist(li, v, oi);
          const bs = this.shortlist(lj, v, oj);
          let found;
          for (const a of as) {
            const va = li[a].vector;
            for (const b of bs) {
              const vb = lj[b].vector;
              for (let k = 0; k < VECTOR_SIZE; k++) w[k] = rest[k] + va[k] + vb[k];
              const s = rate(w);
              if (s > score + 1e-9 && !clashes(i, j, a, b, choice)) {
                score = s;
                found = { a, b, v: [...w] };
              }
            }
          }
          if (found) {
            choice[i] = found.a;
            choice[j] = found.b;
            v = found.v;
            changed = true;
          }
        }
      }
    }
    return { v, choice, score };
  }
}

// Expected number of materia consumed by overmelding a piece, successful ones included.
export function overmeldCost(gear, materias) {
  let cost = 0;
  materias.forEach((materia, i) => {
    if (!materia || i < gear.materiaSlot) return;
    const rate = successRate(gear, i, materia[1]);
    if (rate > 0) cost += 100 / rate;
  });
  return Math.round(cost);
}
