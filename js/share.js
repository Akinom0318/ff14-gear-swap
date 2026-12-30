// Gearset share codes, compatible with Asvel/ffxiv-gearing (MIT) format versions 4 to 6.
// The code is a base62 big integer, packed in a mixed radix: value = value * range + item.

const COMMON = ['CRT', 'DET', 'DHT'];
const TANK = [...COMMON, 'SKS', 'TEN'];
const HEALER = [...COMMON, 'SPS', 'PIE'];
const PHYSICAL = [...COMMON, 'SKS'];
const MAGICAL = [...COMMON, 'SPS'];
const CRAFT = ['CMS', 'CRL', 'CP'];
const GATHER = ['GTH', 'PCP', 'GP'];
const JOB_STATS = [
  ['PLD', TANK], ['WAR', TANK], ['DRK', TANK], ['GNB', TANK],
  ['WHM', HEALER], ['SCH', HEALER], ['AST', HEALER], ['SGE', HEALER],
  ['MNK', PHYSICAL], ['DRG', PHYSICAL], ['NIN', PHYSICAL], ['SAM', PHYSICAL], ['RPR', PHYSICAL], ['VPR', PHYSICAL],
  ['BRD', PHYSICAL], ['MCH', PHYSICAL], ['DNC', PHYSICAL],
  ['BLM', MAGICAL], ['SMN', MAGICAL], ['RDM', MAGICAL], ['PCT', MAGICAL], ['BLU', MAGICAL],
  ['CRP', CRAFT], ['BSM', CRAFT], ['ARM', CRAFT], ['GSM', CRAFT],
  ['LTW', CRAFT], ['WVR', CRAFT], ['ALC', CRAFT], ['CUL', CRAFT],
  ['MIN', GATHER], ['BTN', GATHER], ['FSH', GATHER],
  ['BST', PHYSICAL],
];
const EW_JOB_STATS = JOB_STATS.filter(([job]) => !['VPR', 'PCT', 'BST'].includes(job));

const VERSION_RANGE = 77;
const GEAR_TYPES = 8;
const TYPE_SPECIAL = 6;
const TYPE_CUSTOM = 7;
const SPECIAL_GEARS = [10337, 10338, 10339, 10340, 10341, 10342, 10343, 10344, 17726];
const CUSTOM_STAT_RANGE = 1001;

function formatOf(version) {
  if (version === 4) {
    return { jobs: EW_JOB_STATS, levels: [50, 60, 70, 80, 90], sync: 670, gearId: 50000, grades: 10 };
  }
  return {
    jobs: version === 5 ? JOB_STATS.slice(0, 33) : JOB_STATS,
    levels: [50, 60, 70, 80, 90, 100], sync: 800, gearId: 60000, grades: 12,
  };
}

const CHARSET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function encode62(n) {
  let ret = '';
  do {
    ret = CHARSET[Number(n % 62n)] + ret;
    n /= 62n;
  } while (n > 0n);
  return ret;
}

function decode62(s) {
  let ret = 0n;
  for (const char of s) ret = ret * 62n + BigInt(CHARSET.indexOf(char));
  return ret;
}

export class ShareError extends Error {}

// Accepts a whole link or a bare code.
export function extractCode(text) {
  const trimmed = text.trim();
  const query = trimmed.includes('?') ? trimmed.slice(trimmed.indexOf('?') + 1).replace(/[#&].*$/, '') : trimmed;
  if (!/^[0-9A-Za-z]{4,400}$/.test(query)) {
    throw new ShareError('看不懂這條連結。請貼上 Asvel 配裝器「分享」產生的連結。');
  }
  return query;
}

export function parse(code) {
  let input = decode62(code);
  const read = range => {
    if (!(range > 0)) throw new ShareError('分享碼內容不完整，請重新複製連結。');
    const r = BigInt(range);
    const value = Number(input % r);
    input /= r;
    return value;
  };
  const readBoolean = () => read(2) === 1;

  const version = read(VERSION_RANGE);
  if (version < 4) throw new ShareError('這是漆黑版（5.x）以前的舊連結，目前不支援。');
  if (version > 6) throw new ShareError('分享碼版本無法辨識，請確認連結有完整複製。');
  const format = formatOf(version);
  const entry = format.jobs[read(format.jobs.length)];
  const [job, stats] = entry;

  const synced = readBoolean();
  const jobLevel = format.levels[synced ? read(format.levels.length) : format.levels.length - 1];
  const syncLevel = synced && read(format.sync) || undefined;

  const gearTypes = [];
  for (let i = 0; i < GEAR_TYPES; i++) if (readBoolean()) gearTypes.push(i);

  const minGrade = read(format.grades + 1);
  const materiaTable = [];
  for (let grade = format.grades; grade >= Math.max(minGrade, 1); grade--) {
    for (const stat of stats) if (readBoolean()) materiaTable.push([stat, grade]);
  }
  if (minGrade === 0) materiaTable.push(null);

  const gears = [];
  let deltaRange = 0;
  let direction = 0;
  let ringsInversed = false;
  let id = -1;
  while (input !== 0n) {
    if (gears.length > 20) throw new ShareError('分享碼內容異常，請確認連結有完整複製。');
    const type = gearTypes[read(gearTypes.length)];
    if (type === TYPE_SPECIAL) {
      gears.push({ id: SPECIAL_GEARS[read(SPECIAL_GEARS.length)], materias: [] });
      continue;
    }
    const materias = [];
    let customStats;
    if (type === TYPE_CUSTOM) {
      customStats = {};
      for (const stat of stats) {
        const value = read(CUSTOM_STAT_RANGE);
        if (value > 0) customStats[stat] = value;
      }
    } else {
      for (let i = 0; i < type; i++) materias.push(materiaTable[read(materiaTable.length)]);
    }
    if (id === -1) {
      id = read(format.gearId);
      deltaRange = read(id);
      direction = readBoolean() ? 1 : -1;
      ringsInversed = readBoolean();
    } else {
      id += (read(deltaRange) - (input === 0n ? 1 : 0)) * direction;
    }
    gears.push({ id, materias, customStats });
  }
  if (ringsInversed !== (direction === -1)) gears.reverse();
  return { job, jobLevel, syncLevel, gears };
}

export function stringify({ job, jobLevel, syncLevel, gears }) {
  const version = 6;
  const format = formatOf(version);
  const jobIndex = format.jobs.findIndex(([name]) => name === job);
  const stats = format.jobs[jobIndex][1];

  const typeUsed = new Set();
  const materiaUsed = new Set();
  let hasEmpty = false;
  const key = ([stat, grade]) => grade * 10 + stats.indexOf(stat);
  for (const { materias, customStats } of gears) {
    typeUsed.add(customStats ? TYPE_CUSTOM : materias.length);
    if (customStats) continue;
    for (const materia of materias) {
      if (materia) materiaUsed.add(key(materia));
      else hasEmpty = true;
    }
  }
  const types = [...typeUsed].sort((a, b) => a - b);
  const materiaTable = [];
  for (let grade = format.grades; grade >= 1; grade--) {
    for (let s = 0; s < stats.length; s++) if (materiaUsed.has(grade * 10 + s)) materiaTable.push(grade * 10 + s);
  }
  const materiaRange = materiaTable.length + (hasEmpty ? 1 : 0);
  // Upstream writes the full grade range as the minimum when there is no materia at all.
  const minGrade = hasEmpty ? 0
    : materiaTable.length > 0 ? Math.floor(materiaTable[materiaTable.length - 1] / 10) : format.grades;

  const codes = gears.map(g => ({
    id: g.id,
    customStats: g.customStats,
    materias: g.materias.map(m => m ? materiaTable.indexOf(key(m)) : materiaRange - 1),
  }));
  if (codes.length === 0) return '';

  let ring = codes.length - 1;
  while (codes[ring]?.materias.length === 0) ring--;
  const ringsInversed = codes[ring - 1]?.id > codes[ring]?.id;

  codes.sort((a, b) => a.id - b.id);
  let deltaRange = 0;
  for (let i = 1; i < codes.length; i++) deltaRange = Math.max(deltaRange, codes[i].id - codes[i - 1].id);
  deltaRange += 1;
  let direction = 1;
  const n = codes.length;
  if (n > 1) {
    if (deltaRange >= codes[0].id || codes[1].id - codes[0].id < codes[n - 1].id - codes[n - 2].id) {
      direction = -1;
      codes.reverse();
    }
    // The last delta is stored plus one so that decoding can detect the end.
    if (codes[n - 1].id - codes[n - 2].id === direction * (deltaRange - 1)) deltaRange += 1;
  }

  let result = 0n;
  const write = (value, range) => {
    result = result * BigInt(range) + BigInt(Math.min(value, range - 1));
  };
  const writeBoolean = value => write(value ? 1 : 0, 2);

  for (let i = n - 1; i >= 0; i--) {
    const { id, materias, customStats } = codes[i];
    if (i > 0) {
      write((id - codes[i - 1].id) * direction + (i === n - 1 ? 1 : 0), deltaRange);
    } else {
      writeBoolean(ringsInversed);
      writeBoolean(direction === 1);
      write(deltaRange, id);
      write(id, format.gearId);
    }
    if (customStats) {
      for (let s = stats.length - 1; s >= 0; s--) write(customStats[stats[s]] ?? 0, CUSTOM_STAT_RANGE);
    } else {
      for (let m = materias.length - 1; m >= 0; m--) write(materias[m], materiaRange);
    }
    write(types.indexOf(customStats ? TYPE_CUSTOM : materias.length), types.length);
  }
  for (let grade = Math.max(minGrade, 1); grade <= format.grades; grade++) {
    for (let s = stats.length - 1; s >= 0; s--) writeBoolean(materiaUsed.has(grade * 10 + s));
  }
  write(minGrade, format.grades + 1);
  for (let i = GEAR_TYPES - 1; i >= 0; i--) writeBoolean(typeUsed.has(i));
  if (syncLevel !== undefined || jobLevel !== format.levels[format.levels.length - 1]) {
    write(syncLevel ?? 0, format.sync);
    write(format.levels.indexOf(jobLevel), format.levels.length);
    writeBoolean(true);
  } else {
    writeBoolean(false);
  }
  write(jobIndex, format.jobs.length);
  write(version, VERSION_RANGE);
  return encode62(result);
}
