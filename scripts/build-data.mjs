// Builds data/gear.json from public game data.
//   node scripts/build-data.mjs            use cached downloads in .cache/
//   node scripts/build-data.mjs --refresh  download everything again
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as OpenCC from 'opencc-js';
import { CATEGORIES } from '../js/categories.js';
import { COMBAT_JOBS } from '../js/game.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, '.cache');
fs.mkdirSync(cacheDir, { recursive: true });
const refresh = process.argv.includes('--refresh');

const ASVEL = 'https://raw.githubusercontent.com/Asvel/ffxiv-gearing/master/';
const TC = 'https://raw.githubusercontent.com/thewakingsands/ffxiv-datamining-tc/main/';
const CHS = 'https://raw.githubusercontent.com/skyborn-industries/xiv-data/main/exd/chs/';

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}: ${url}`));
        return;
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    }).on('error', reject);
  });
}

async function cached(name, url) {
  const file = path.join(cacheDir, name);
  if (!refresh && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const text = await get(url);
  fs.writeFileSync(file, text);
  return text;
}

// Upstream data files are `export default <JSON5 literal>;`. Convert the small JSON5 subset they use.
function parseUpstream(text) {
  const body = text.slice(text.indexOf('export default') + 14).trim().replace(/;$/, '');
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'" || c === '"') {
      let s = '';
      for (i++; body[i] !== c; i++) s += body[i] === '\\' ? body[++i] : body[i];
      out += JSON.stringify(s);
    } else {
      out += c;
    }
  }
  out = out.replace(/("(?:[^"\\]|\\.)*")|([{,]\s*)([A-Za-z_$][\w$]*|\d+)\s*:/g,
    (m, str, pre, key) => str ?? `${pre}"${key}":`);
  // sparse arrays are written with elided items: [,,{...}]
  let prev;
  do {
    prev = out;
    out = out.replace(/("(?:[^"\\]|\\.)*")|([[,])(\s*),/g, (m, str, open, ws) => str ?? `${open}null${ws},`);
  } while (out !== prev);
  out = out.replace(/("(?:[^"\\]|\\.)*")|,(\s*[\]}])/g, (m, str, close) => str ?? close);
  return JSON.parse(out);
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  return rows;
}

const column = (header, name) => {
  const index = header.indexOf(name);
  if (index < 0) throw new Error(`Column ${name} not found.`);
  return index;
};

const groups = [1, 70, 136, 210, 255, 271, 340, 385, 401, 470, 515, 531, 600, 645, 661, 730, 'recent'];
const tables = ['foods', 'jobCategories', 'levelCaps', 'slotCaps', 'roleCaps', 'syncLevels'];
const upstream = {};
const [chsItem, tcItem, changelog] = await Promise.all([
  cached('chs-Item.csv', CHS + 'Item.csv'),
  cached('tc-Item.csv', TC + 'Item.csv'),
  cached('CHANGELOG.md', ASVEL + 'CHANGELOG.md'),
  ...[...groups.map(g => `gears-${g}`), ...tables].map(async name => {
    upstream[name] = parseUpstream(await cached(`${name}.js`, `${ASVEL}data/out/${name}.js`));
  }),
]);

const tcNames = new Map();
{
  const rows = parseCsv(tcItem);
  const name = column(rows[1], 'Name');
  for (const r of rows.slice(3)) if (r[name]) tcNames.set(+r[0], r[name]);
}
const flags = new Map();
{
  const rows = parseCsv(chsItem);
  const unique = column(rows[0], 'IsUnique');
  const untradable = column(rows[0], 'IsUntradable');
  const restriction = column(rows[0], 'EquipRestriction');
  for (const r of rows.slice(1)) {
    flags.set(+r[0], { unique: r[unique] === 'True', tradable: r[untradable] === 'False', restriction: +r[restriction] });
  }
}

const toTw = OpenCC.Converter({ from: 'cn', to: 'tw' });
// Official Traditional Chinese client wording where it differs from a plain character conversion.
const terms = [
  ['中量級', '次重量級'], ['永遠之暗', '永恆黑暗'], ['澤蓮尼婭', '澤蓮尼亞'], ['澤蓮尼娅', '澤蓮尼亞'],
  ['→已廢棄', '（已絕版）'], ['→戰利品', '（換戰利品）'], ['→詩學', '（詩學可換）'],
  ['→兵團', '（軍票可換）'], ['→同盟', '（同盟徽章可換）'], ['→', '／'],
];
const localize = s => terms.reduce((text, [from, to]) => text.split(from).join(to), toTw(s));

const statKeys = ['STR', 'DEX', 'INT', 'MND', 'VIT', 'CRT', 'DHT', 'DET', 'SKS', 'SPS', 'TEN', 'PIE',
  'PDMG', 'MDMG', 'DLY', 'main', 'secondary'];
const packStats = stats => Object.entries(stats).flatMap(([k, v]) => {
  const index = statKeys.indexOf(k);
  return index < 0 ? [] : [index, v];
});

const isCombat = category => COMBAT_JOBS.some(job => upstream.jobCategories[category]?.[job]);
const sources = [];
const sourceIndex = new Map();
const uncategorized = new Set();
const internSource = raw => {
  if (!sourceIndex.has(raw)) {
    const [head, ...rest] = raw.split('/');
    const category = CATEGORIES.findIndex(c => c.match.includes(head));
    if (category < 0) uncategorized.add(head);
    const detail = localize(rest.join('/'));
    sourceIndex.set(raw, sources.length);
    sources.push([Math.max(category, 0), detail, /已废弃/.test(raw) || head === '旧空岛' ? 1 : 0]);
  }
  return sourceIndex.get(raw);
};

let missingFlags = 0;
const gears = [];
for (const g of groups.flatMap(name => upstream[`gears-${name}`])) {
  if (!isCombat(g.jobCategory) || g.equipLevel < 50) continue;
  const flag = flags.get(g.id);
  if (flag === undefined) missingFlags++;
  const tcName = tcNames.get(g.id);
  const bits = (g.hq ? 1 : 0) | (g.materiaAdvanced ? 2 : 0) | (g.customizable ? 4 : 0) |
    (flag?.unique ?? true ? 8 : 0) | (tcName === undefined ? 16 : 0) | (g.equipLevelVariable ? 32 : 0) |
    ((flag?.restriction ?? 1) > 1 ? 64 : 0) | (flag?.tradable ? 128 : 0) | (g.obsolete ? 256 : 0);
  const row = [g.id, tcName ?? toTw(g.name), g.level, g.slot, g.rawSlot ?? 0, g.role, g.jobCategory,
    g.equipLevel, g.materiaSlot, bits, internSource(g.source ?? '不明'), packStats(g.stats)];
  if (g.bonusType) row.push(g.bonusType, packStats(g.bonusStats));
  gears.push(row);
}

const foods = upstream.foods
  .filter(f => f.slot === -1 && isCombat(f.jobCategory))
  .map(f => [f.id, tcNames.get(f.id) ?? toTw(f.name), f.level, f.jobCategory, packStats(f.stats), packStats(f.statRates),
    tcNames.has(f.id) ? 0 : 1]);

const jobCategories = upstream.jobCategories.map(c =>
  COMBAT_JOBS.reduce((mask, job, i) => c?.[job] ? mask | (1 << i) : mask, 0));
const keepStats = caps => Object.fromEntries(Object.entries(caps).filter(([k]) => k === 'level' || statKeys.includes(k)));

const data = {
  gameVersion: /更新游戏数据至([\d.]+)/.exec(changelog)[1],
  tcMaxLevel: gears.reduce((max, g) => g[9] & 16 ? max : Math.max(max, g[2]), 0),
  statKeys, sources, gears, foods, jobCategories, syncLevels: upstream.syncLevels,
  levelCaps: keepStats(upstream.levelCaps),
  slotCaps: keepStats(upstream.slotCaps),
  roleCaps: keepStats(upstream.roleCaps),
};
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'data/gear.json'), JSON.stringify(data));
console.log(`version ${data.gameVersion}, TC max il${data.tcMaxLevel}, ${gears.length} gears, ${foods.length} foods, ` +
  `${gears.filter(g => g[9] & 16).length} without a TC name, ${missingFlags} without flags`);
if (uncategorized.size > 0) console.warn('Uncategorized sources:', [...uncategorized].join('、'));
