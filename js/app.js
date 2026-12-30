import { JOBS, STAT_NAMES, CLANS, RACES, JOB_LEVELS, MATERIA_VALUES, SYNC_LEVEL_OF_JOB_LEVEL, slotsOf } from './game.js';
import { CATEGORIES, TIERS } from './categories.js';
import { GearData, floor, gearsetTotals, syncedLevel } from './calc.js';
import { extractCode, ShareError } from './share.js';
import { gearsetFromCode, codeFromGearset } from './gearset.js';
import { Finder, overmeldCost } from './search.js';
import { dutyLevel, isBisText, readPasted, relicPieces } from './compare.js';

const EXAMPLE = '17i3Geo9w2PHWDIthhk5fCv1B6pMv5qNY0SiP9vzdXTKW';
const ASVEL = 'https://asvel.github.io/ffxiv-gearing/?';
const STORAGE_KEY = 'ff14-gear-swap.options';
const LEVEL_MARGIN = 30;
const FOOD = 'food';
const FOOD_LIMIT = 10;
const RIVAL_LIMIT = 4;
const SIMULATION_RANGE = 65; // item levels below the limit that are still worth trying

const $ = id => document.getElementById(id);
const app = $('app');
const bar = $('bar');
const esc = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

let data;
let original;   // the recommended gearset, never changed
let current;    // the gearset being edited
let unknown = [];
let origin = '';  // how the original was made, when it did not come from a share link
let selected = new Set();
let open;       // slot whose alternatives are shown, or FOOD
let alternatives;
let foodPicked = false; // a food chosen by hand is kept, otherwise the best one is used
let busy = false;
let rivals = [];    // pasted gearsets to compare with: { title, set, own, problems, simulated }
let rivalText = '';
let rivalMessage = '';
const openDetails = new Set();
let notice = '';
const options = { categories: CATEGORIES.filter(c => c.on).map(c => c.id), meld: 'none', gcd: 'keep', clan: 0,
  minLevel: 1, wearLevel: 100, tcOnly: true, ...storedOptions() };

function storedOptions() {
  try {
    const { categories, meld, gcd, clan, wearLevel } = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    const ret = {};
    if (Array.isArray(categories)) ret.categories = categories.filter(id => CATEGORIES.some(c => c.id === id));
    if (['none', 'one', 'full'].includes(meld)) ret.meld = meld;
    if (['keep', 'same', 'any'].includes(gcd)) ret.gcd = gcd;
    if (clan >= 0 && clan < CLANS.length) ret.clan = clan;
    if (JOB_LEVELS.includes(wearLevel)) ret.wearLevel = wearLevel;
    return ret;
  } catch {
    return {};
  }
}

function storeOptions() {
  try {
    const { categories, meld, gcd, clan, wearLevel } = options;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ categories, meld, gcd, clan, wearLevel }));
  } catch { /* storage may be unavailable, options just will not persist */ }
}

// --- worker ---------------------------------------------------------------------------------------------------------

let worker;
let requestId = 0;
let pending;

function startWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.postMessage({ type: 'load', raw: data.raw });
  worker.onmessage = ({ data: message }) => {
    if (message.id !== pending?.id) return;
    if (message.progress !== undefined) {
      pending.onProgress?.(message.progress);
      return;
    }
    const { resolve, reject } = pending;
    pending = undefined;
    if (message.error) reject(new Error(message.error));
    else resolve(message.result);
  };
  worker.onerror = () => {
    pending?.reject(new Error('worker'));
    pending = undefined;
  };
}

// A running search cannot be interrupted, so its worker is replaced.
function cancel() {
  if (!pending) return;
  worker.terminate();
  pending.reject(new DOMException('', 'AbortError'));
  pending = undefined;
  startWorker();
}

// Only the latest request matters.
function ask(message, onProgress) {
  cancel();
  return new Promise((resolve, reject) => {
    pending = { id: ++requestId, resolve, reject, onProgress };
    worker.postMessage({ id: requestId, set: current, options, reference: original, ...message });
  });
}

// --- loading --------------------------------------------------------------------------------------------------------

const load = (code, resultCode) => show(gearsetFromCode(data, code), resultCode);

function show(loaded, resultCode) {
  cancel();
  busy = false;
  original = { ...loaded.set, clan: options.clan };
  unknown = loaded.unknown;
  origin = '';
  current = copy(original);
  if (resultCode) {
    try {
      const result = gearsetFromCode(data, resultCode).set;
      if (result.job === original.job) current = { ...result, clan: options.clan };
      // Share codes do not keep the order of rings without materia.
      const { '12': a, '-12': b } = current.pieces;
      const [ringA, ringB] = [original.pieces['12']?.id, original.pieces['-12']?.id];
      if (a && b && a.id !== ringA && b.id !== ringB && (a.id === ringB || b.id === ringA)) {
        current.pieces = { ...current.pieces, '12': b, '-12': a };
      }
    } catch (error) {
      if (!(error instanceof ShareError)) throw error;
    }
  }
  const gears = Object.values(original.pieces).map(p => data.gears.get(p.id));
  options.minLevel = defaultMinLevel();
  options.tcOnly = gears.every(g => !g.noTc);
  foodPicked = resultCode !== undefined && current.food !== bestFood();
  useBestFood();
  selected = new Set(slotKeys().filter(isHard));
  open = alternatives = undefined;
  notice = rivalMessage = '';
  rivals = [];
  updateUrl();
  render();
}

const defaultMinLevel = () => Math.max(1, Math.min(original.syncLevel ?? Infinity,
  ...Object.values(original.pieces).map(p => data.gears.get(p.id).level)) - LEVEL_MARGIN);
const rankFoods = () => new Finder(data, current, options, original).foods();

// The current food stays when it is as good as the best one, or when no food fits.
function bestFood() {
  const foods = rankFoods();
  const [best] = foods;
  const now = foods.find(f => f.id === current.food);
  return best?.allowed && !(now?.allowed && best.damage <= now.damage * 1.00005) ? best.id : current.food;
}

function useBestFood() {
  if (!foodPicked) current.food = bestFood();
}

const copy = set => ({ ...set, pieces: { ...set.pieces } });
const slotKeys = () => slotsOf(original.job).map(s => s.key).filter(key => original.pieces[key]);
const isHard = key => !options.categories.includes(data.gears.get(original.pieces[key].id).source.category.id);
const isSwapped = key => JSON.stringify(current.pieces[key]) !== JSON.stringify(original.pieces[key]);

function updateUrl() {
  const s = codeFromGearset(data, original);
  const r = codeFromGearset(data, current);
  history.replaceState(null, '', `?s=${s}${r === s ? '' : `&r=${r}`}`);
}

// --- actions --------------------------------------------------------------------------------------------------------

async function solve() {
  const keys = slotKeys().filter(key => selected.has(key));
  if (keys.length === 0) return;
  busy = true;
  notice = '';
  open = alternatives = undefined;
  render();
  try {
    const { pieces, skipped, gcdMet } = await ask({ type: 'solve', keys }, progress => {
      const meter = $('progress');
      if (meter) meter.value = progress;
    });
    current = { ...current, pieces: { ...current.pieces, ...pieces } };
    useBestFood();
    const messages = [];
    if (skipped.length > 0) {
      const names = skipped.map(key => slotsOf(original.job).find(s => s.key === key).name).join('、');
      messages.push(`${names}找不到符合條件的裝備，維持原樣。可以多開幾種取得方式，或調低裝等下限。`);
    }
    if (!gcdMet) messages.push('這些條件下湊不到指定的 GCD，已給出最接近的組合。');
    notice = messages.join('');
    updateUrl();
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error(error);
    notice = '計算時出錯了，請重新整理後再試一次。';
  }
  busy = false;
  render();
}

async function toggleAlternatives(key) {
  cancel();
  if (open === key) {
    open = alternatives = undefined;
    render();
    return;
  }
  open = key;
  await refreshAlternatives();
}

async function refreshAlternatives() {
  if (open === undefined || open === FOOD) {
    render();
    return;
  }
  alternatives = undefined;
  render();
  try {
    alternatives = await ask({ type: 'alternatives', key: open });
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error(error);
    open = undefined;
    notice = '計算時出錯了，請重新整理後再試一次。';
  }
  render();
}

function setPiece(key, piece) {
  const pieces = { ...current.pieces, [key]: piece };
  notice = '';
  const other = { '12': '-12', '-12': '12' }[key];
  if (other && pieces[other]?.id === piece.id && data.gears.get(piece.id).unique) {
    pieces[other] = original.pieces[other];
    notice = '這枚戒指只能裝備一個，另一枚戒指也一起換回原本的。';
  }
  current = { ...current, pieces };
  useBestFood();
  open = alternatives = undefined;
  updateUrl();
  render();
}

function setFood(id) {
  current = { ...current, food: id };
  foodPicked = id !== bestFood();
  notice = '';
  open = alternatives = undefined;
  updateUrl();
  render();
}

function setJobLevel(level) {
  original.jobLevel = current.jobLevel = level;
  setSyncLevel(data.syncLevels[level].includes(original.syncLevel) ? original.syncLevel : undefined);
}

function setSyncLevel(level) {
  original.syncLevel = level;
  current.syncLevel = level;
  options.minLevel = Math.min(options.minLevel, defaultMinLevel());
}

async function addRival() {
  rivalMessage = '';
  try {
    const { settings, set, own, unknown: missing } = readPasted(data, rivalText, original.job);
    if (settings) {
      await simulate(settings);
      return;
    }
    const problems = [];
    if (missing.length > 0) problems.push(`有 ${missing.length} 件認不出來，沒有算進去`);
    pushRival({ title: '貼上的配裝', set, own, problems });
  } catch (error) {
    if (!(error instanceof ShareError)) console.error(error);
    rivalMessage = error instanceof ShareError ? error.message : '讀取時出錯了，請確認內容有完整複製。';
  }
  render();
}

function pushRival(rival) {
  rivals = [...rivals, rival].slice(-RIVAL_LIMIT);
  rivalText = '';
}

// Links of the automatic gearing site hold no gear, so the gearset is worked out here from the same settings.
async function solveSettings({ job, jobLevel, syncLevel, clan, gcd }, relic, onProgress) {
  const limit = Math.min(syncLevel ?? SYNC_LEVEL_OF_JOB_LEVEL[jobLevel], data.tcMaxLevel);
  const search = { categories: CATEGORIES.map(c => c.id), meld: 'full', gcd: gcd ? 'keep' : 'any', targetGcd: gcd,
    minLevel: Math.max(1, limit - SIMULATION_RANGE), wearLevel: Math.max(options.wearLevel, jobLevel), tcOnly: true };
  const keys = slotsOf(job).map(s => s.key).filter(key => !relic[key]);
  let set = { job, jobLevel, syncLevel, clan, food: undefined, pieces: relic };
  let met;
  // The best food depends on the gear and the other way around.
  for (let round = 0; round < 2; round++) {
    const result = await ask({ type: 'solve', keys, set, options: search, reference: set }, p => onProgress((round + p) / 2));
    const { food } = set;
    set = { ...set, pieces: { ...relic, ...result.pieces } };
    met = result.gcdMet;
    const [best] = new Finder(data, set, search).foods();
    if (best) set.food = best.id;
    if (set.food === food) break;
  }
  return { set, problems: met ? [] : [`湊不到 GCD ${gcd}`] };
}

async function simulate(settings) {
  const { jobLevel, syncLevel, clan } = settings;
  busy = true;
  notice = '正在依連結的設定模擬配裝…';
  open = alternatives = undefined;
  render();
  try {
    const { set, problems } = await solveSettings(settings, relicPieces(data, original, settings.job), progress => {
      const meter = $('progress');
      if (meter) meter.value = progress;
    });
    pushRival({ title: '模擬的自動配裝', set, own: { jobLevel, syncLevel, clan }, simulated: true, problems });
    notice = '';
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error(error);
    notice = '';
    rivalMessage = '模擬時出錯了，請重新整理後再試一次。';
  }
  busy = false;
  render();
}

async function copyLink(button) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(location.href);
    button.textContent = '已複製';
  } catch {
    window.prompt('複製這個連結：', location.href);
  }
  setTimeout(() => { button.textContent = label; }, 1500);
}

// --- rendering ------------------------------------------------------------------------------------------------------

const signed = (value, digits = 0) =>
  `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`;
const tone = value => value > 0 ? 'up' : value < 0 ? 'down' : '';
const percent = (value, base) => {
  const p = Math.round((value / base - 1) * 10000) / 100;
  return `<span class="${tone(p)}">${signed(p, 2)}%</span>`;
};

// Change of expected damage, as a number and a percentage.
const damageChange = (value, base) => {
  const difference = Math.round((value - base) * 100) / 100;
  return `<strong class="${tone(difference)}">${signed(difference, 2)}</strong> <span class="ratio">${percent(value, base)}</span>`;
};
// Damage when only one slot, or the food, goes back to the original.
const damageWithOriginal = key => gearsetTotals(data, key === FOOD ? { ...current, food: original.food }
  : { ...current, pieces: { ...current.pieces, [key]: original.pieces[key] } }).damage;

function sourceTag(gear) {
  const { category, detail } = gear.source;
  const tier = category.tier;
  return `<span class="tag ${tier}" title="${esc(TIERS[tier])}">${esc(category.name)}</span>` +
    (detail ? `<span class="detail">${esc(detail)}</span>` : '') +
    (gear.tradable ? '<span class="detail">可在市場板交易</span>' : '');
}

function gearName(gear) {
  return `<span class="name">${esc(gear.name)}</span><span class="il">il${gear.level}${gear.hq ? ' HQ' : ''}</span>` +
    (gear.noTc ? '<span class="tag plain">繁中服尚無</span>' : '');
}

// Says which of the two sync rules applies, because the second one also affects gear below the item level limit.
function syncReason(gear, synced, { jobLevel, syncLevel }) {
  if (gear.level > (syncLevel ?? Infinity)) return `裝等超過上限，壓到 il${synced}，魔晶石無效`;
  if (gear.equipLevel <= jobLevel) return `同步到 il${synced}，魔晶石無效`;
  return `${gear.equipLevel} 級裝備，${synced < gear.level ? `壓到 il${synced}` : '屬性不變'}，魔晶石無效`;
}

function materiaList(gear, piece, set = current) {
  if (piece.customStats) {
    return `<span class="materias">${Object.entries(piece.customStats)
      .map(([stat, value]) => `<span class="custom">${STAT_NAMES[stat]} ${value}</span>`).join('')}</span>`;
  }
  const synced = syncedLevel(gear, set);
  if (synced !== undefined) return `<span class="detail">${syncReason(gear, synced, set)}</span>`;
  if (piece.materias.length === 0) return '';
  const cost = overmeldCost(gear, piece.materias);
  return `<span class="materias">${piece.materias.map((m, i) => m
    ? `<span class="materia ${m[0]}${i >= gear.materiaSlot ? ' over' : ''}">${STAT_NAMES[m[0]]} ${MATERIA_VALUES[m[1] - 1]}</span>`
    : '<span class="materia empty">空孔</span>').join('')}</span>` +
    (cost > 0 ? `<span class="detail">禁斷平均耗 ${cost} 顆</span>` : '');
}

function row({ key, name }, after) {
  const piece = current.pieces[key];
  const gear = data.gears.get(piece.id);
  const swapped = isSwapped(key);
  const before = data.gears.get(original.pieces[key].id);
  return `<li class="row${swapped ? ' swapped' : ''}">
    <label class="pick"><input type="checkbox" id="pick${key}" data-pick="${key}" ${selected.has(key) ? 'checked' : ''} ${busy ? 'disabled' : ''}>
      <span class="slot">${name}</span></label>
    <div class="piece">
      <div class="line">${gearName(gear)}</div>
      <div class="line">${sourceTag(gear)}</div>
      ${swapped ? `<div class="line was">原本：${esc(before.name)}（${esc(before.source.category.name)}）
        <button type="button" class="link" id="undo${key}" data-undo="${key}" ${busy ? 'disabled' : ''}>換回來</button></div>` : ''}
    </div>
    <div class="melds">${materiaList(gear, piece)}</div>
    <div class="effect">${swapped ? damageChange(after.damage, damageWithOriginal(key)) : ''}</div>
    <button type="button" id="alt${key}" data-alt="${key}" aria-expanded="${open === key}" ${busy ? 'disabled' : ''}>${open === key ? '收起' : '看替代品'}</button>
    ${open === key ? alternativeList(key) : ''}
  </li>`;
}

function alternativeList(key) {
  if (!alternatives) return '<p class="alts detail">計算中…</p>';
  if (alternatives.length === 0) {
    return '<p class="alts detail">沒有符合條件的裝備。可以多開幾種取得方式，或調低裝等下限。</p>';
  }
  const base = damageWithOriginal(key);
  return `<div class="alts"><p class="detail">傷害增減是和這格原本的裝備比，其他部位照你現在這套。</p><ol>${alternatives.map((a, i) => {
    const gear = data.gears.get(a.id);
    return `<li><div class="piece"><div class="line">${gearName(gear)}</div><div class="line">${sourceTag(gear)}</div></div>
      <div class="melds">${materiaList(gear, a)}</div>
      <div class="effect"><div>${damageChange(a.damage, base)}</div>
        <span class="detail ${a.allowed ? '' : 'down'}">GCD ${a.gcd.toFixed(2)}${a.allowed ? '' : '，不符條件'}</span></div>
      <button type="button" id="use${i}" data-use="${i}">換這件</button></li>`;
  }).join('')}</ol></div>`;
}

// What a food really adds to the given attributes, which do not include food.
const foodStats = (food, stats) => Object.entries(food.stats).filter(([stat]) => stat in stats)
  .map(([stat, cap]) => `${STAT_NAMES[stat]} +${Math.min(cap, floor(stats[stat] * (food.rates[stat] ?? Infinity) / 100))}`)
  .join('、');

function foodName(food) {
  return `<span class="name">${esc(food.name)}</span><span class="il">il${food.level} HQ</span>` +
    (food.noTc ? '<span class="tag plain">繁中服尚無</span>' : '');
}

function foodRow(after) {
  const foods = rankFoods();
  const [best] = foods;
  const { stats } = gearsetTotals(data, { ...current, food: undefined });
  const food = data.foods.get(current.food);
  const before = data.foods.get(original.food);
  const swapped = current.food !== original.food;
  const isOpen = open === FOOD;
  const base = damageWithOriginal(FOOD);
  const better = best?.allowed && best.damage > after.damage * 1.00005;
  return `<li class="row${swapped ? ' swapped' : ''}">
    <span class="pick no-box"><span class="slot">食物</span></span>
    <div class="piece">
      <div class="line">${food ? foodName(food) : '<span class="detail">沒有使用食物</span>'}</div>
      ${better ? `<div class="line"><button type="button" class="link" id="best-food" data-food="${best.id}" ${busy ? 'disabled' : ''}>換成最划算的${esc(data.foods.get(best.id).name)}</button><span class="detail">比現在 ${percent(best.damage, after.damage)}</span></div>` : ''}
      ${swapped ? `<div class="line was">原本：${before ? esc(before.name) : '沒有使用食物'}
        <button type="button" class="link" id="undo-food" data-undo-food="1" ${busy ? 'disabled' : ''}>換回來</button></div>` : ''}
    </div>
    <div class="melds detail">${food ? foodStats(food, stats) : ''}</div>
    <div class="effect">${swapped ? damageChange(after.damage, base) : ''}</div>
    <button type="button" id="alt${FOOD}" data-alt="${FOOD}" aria-expanded="${isOpen}" ${busy ? 'disabled' : ''}>${isOpen ? '收起' : '看其他食物'}</button>
    ${isOpen ? `<div class="alts"><p class="detail">食物不受裝等同步影響。傷害增減是和原本的食物比，裝備照你現在這套。</p><ol>${
      foods.filter(f => f.id !== current.food).slice(0, FOOD_LIMIT).map(f => {
        const item = data.foods.get(f.id);
        return `<li><div class="piece"><div class="line">${foodName(item)}</div></div>
          <div class="melds detail">${foodStats(item, stats)}</div>
          <div class="effect"><div>${damageChange(f.damage, base)}</div>
            <span class="detail ${f.allowed ? '' : 'down'}">GCD ${f.gcd.toFixed(2)}${f.allowed ? '' : '，不符條件'}</span></div>
          <button type="button" id="food${f.id}" data-food="${f.id}">換這個</button></li>`;
      }).join('')}</ol></div>` : ''}
  </li>`;
}

function dutySettings(disabled) {
  const { jobLevel, syncLevel } = original;
  const limit = SYNC_LEVEL_OF_JOB_LEVEL[jobLevel];
  const levels = [...new Set([...data.syncLevels[jobLevel], ...(syncLevel ? [syncLevel] : [])])].sort((a, b) => b - a);
  const none = jobLevel === 100 ? '沒有同步' : `沒有另外設定（最高 il${limit}）`;
  return `<div class="more duty">
      <label class="field">副本等級<select id="jobLevel" ${disabled}>${JOB_LEVELS.map(l =>
        `<option ${l === jobLevel ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">你的角色等級<select id="wearLevel" ${disabled}>${JOB_LEVELS.map(l =>
        `<option ${l === options.wearLevel ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">副本同步裝等<select id="syncLevel" ${disabled}><option value="">${none}</option>${levels.map(l =>
        `<option value="${l}" ${l === syncLevel ? 'selected' : ''}>il${l}</option>`).join('')}</select></label>
      <p class="hint">這套配裝是打 ${jobLevel} 級副本用的。裝等超過上限的裝備也會一起比較，屬性壓到上限，魔晶石失效。</p>
    </div>
    ${syncRules()}`;
}

function syncRules() {
  const { jobLevel, syncLevel } = original;
  if (jobLevel === 100 && !syncLevel) return '';
  const limit = SYNC_LEVEL_OF_JOB_LEVEL[jobLevel];
  const rules = [];
  if (syncLevel) rules.push(`<strong>裝等超過 il${syncLevel}</strong>：壓到 il${syncLevel}，魔晶石無效。`);
  if (jobLevel < 100) {
    rules.push(`<strong>要 ${jobLevel + 1} 級以上才能穿</strong>：壓到 il${limit}，魔晶石無效。裝等本來就沒超過 il${limit} 的，屬性不變，但魔晶石還是無效。`);
  }
  rules.push('<strong>都不是</strong>：屬性不變，魔晶石有效。');
  return `<details class="box" id="sync-rules" ${openDetails.has('sync-rules') ? 'open' : ''}><summary>同步怎麼算？</summary>
    <p>進副本後，角色會被當成副本的等級（這裡是 ${jobLevel} 級）。你還是可以穿更高等的裝備，但每一件會照順序檢查，符合哪一條就停在哪一條：</p>
    <ol>${rules.map(r => `<li>${r}</li>`).join('')}</ol>
    <ul>
      <li>「壓到」是每種屬性分開看上限：超過的降到上限，沒超過的保留。所以高等裝備比較低的副屬性常常不會少。</li>
      <li>只會往下壓。比上限弱的裝備不會變強。</li>
      <li>食物當作不受影響來算，這點沒有找到官方說明。</li>
    </ul>
    <p class="detail">規則整理自灰機 wiki「品級同步」和 <a href="https://github.com/Asvel/ffxiv-gearing/issues/29" target="_blank" rel="noopener">Asvel 作者的說明</a>，都是玩家整理，不是官方資料。</p>
  </details>`;
}

// --- comparison with other gearsets ---

const dutyName = ({ jobLevel, syncLevel }) => `${jobLevel} 級${syncLevel ? `、同步 il${syncLevel}` : ''}`;
// The same gear, rated in the duty of the recommended gearset.
const inDuty = set => ({ ...set, jobLevel: original.jobLevel, syncLevel: original.syncLevel, clan: options.clan });

function rivalRow({ title, set, own, simulated, problems = [] }, base, index) {
  const here = inDuty(set);
  const totals = gearsetTotals(data, here);
  const notes = [...problems];
  const pieces = slotsOf(set.job).filter(s => here.pieces[s.key])
    .map(({ key, name }) => ({ name, piece: here.pieces[key], gear: data.gears.get(here.pieces[key].id) }));
  const lost = pieces.filter(({ gear, piece }) => piece.materias.length > 0 && syncedLevel(gear, here) !== undefined);
  if (index !== undefined) {
    if (set.job !== original.job) notes.push(`職業是${JOBS[set.job].name}，和這套的${JOBS[original.job].name}不同`);
    const absent = slotsOf(set.job).filter(s => !set.pieces[s.key]);
    if (absent.length > 0) notes.push(`缺少${absent.map(s => s.name).join('、')}，數字會偏低`);
    if (!set.food) notes.push('沒有食物');
    if (lost.length > 0) {
      notes.push(`${lost.length} 件的魔晶石在這裡無效（共 ${lost.reduce((n, { piece }) => n + piece.materias.length, 0)} 顆）`);
    }
    const elsewhere = own && gearsetTotals(data, { ...here, ...own });
    if (elsewhere && (elsewhere.damage.toFixed(2) !== totals.damage.toFixed(2) || elsewhere.gcd !== totals.gcd) &&
      (own.jobLevel !== here.jobLevel || own.syncLevel !== here.syncLevel)) {
      notes.push(`它原本是用 ${dutyName(own)} 算的，那樣是 ${elsewhere.damage.toFixed(2)}、GCD ${elsewhere.gcd.toFixed(2)}，不能直接拿來比`);
    }
    if (simulated) notes.push('由本站依連結的設定算出，和那個網站的結果可能略有不同');
  }
  const perGcd = totals.damage / totals.gcd / (base.damage / base.gcd);
  return `<li class="rival">
    <div class="piece"><div class="line"><span class="name">${title}</span>${index === undefined ? ''
      : `<button type="button" class="link" id="drop${index}" data-drop="${index}" ${busy ? 'disabled' : ''}>移除</button>`}</div>
      ${notes.map(n => `<div class="was">${esc(n)}</div>`).join('')}</div>
    <div><strong>${totals.damage.toFixed(2)}</strong>${totals.damage === base.damage ? '' : `<div>${damageChange(totals.damage, base.damage)}</div>`}</div>
    <div>GCD ${totals.gcd.toFixed(2)}${totals.gcd === base.gcd ? '' : `<div class="detail">算入 GCD 約 ${percent(perGcd, 1)}</div>`}</div>
    ${index === undefined ? '' : `<details id="rival${index}" ${openDetails.has(`rival${index}`) ? 'open' : ''}><summary>看裝備</summary><ul>${
      pieces.map(({ name, piece, gear }) => `<li><span class="slot">${name}</span>
        <div class="piece"><div class="line">${gearName(gear)}</div><div class="line">${sourceTag(gear)}</div></div>
        <div class="melds">${materiaList(gear, piece, here)}</div></li>`).join('')}${set.food
        ? `<li><span class="slot">食物</span><div class="line">${foodName(data.foods.get(set.food))}</div></li>` : ''}</ul></details>`}
  </li>`;
}

function comparison(before, changed) {
  const disabled = busy ? 'disabled' : '';
  return `<section class="compare" aria-labelledby="compare-title">
    <h2 id="compare-title">和其他配裝比較</h2>
    <p class="hint">全部用同一個條件算：${dutyName(original)}。</p>
    <ul class="rows">${rivalRow({ title: '推薦配裝（原本）', set: original }, before)}${
      changed ? rivalRow({ title: '你現在這套', set: current }, before) : ''}${
      rivals.map((r, i) => rivalRow(r, before, i)).join('')}</ul>
    <form id="rival-form">
      <label for="rival-text">貼上另一套配裝</label>
      <textarea id="rival-text" rows="3" spellcheck="false" aria-describedby="rival-help rival-message" ${disabled}>${esc(rivalText)}</textarea>
      <button type="submit" ${disabled}>加入比較</button>
      <p id="rival-message" class="message" role="alert">${esc(rivalMessage)}</p>
      <ul id="rival-help" class="detail">
        <li>Asvel 或本站的分享連結。</li>
        <li>自動配裝網站 bis.xivtc.com：在它的頁面全選、複製，再貼上，就會讀出整套裝備和魔晶石。</li>
        <li>只貼它的網址也可以，但網址裡沒有裝備，會由本站依同樣的設定模擬一套，最多約 15 秒。</li>
      </ul>
    </form>
  </section>`;
}

function radios(name, legend, choices) {
  return `<fieldset><legend>${legend}</legend><div class="choices">${choices.map(([value, label]) =>
    `<label><input type="radio" name="${name}" id="${name}-${value}" value="${value}" ${options[name] === value ? 'checked' : ''} ${busy ? 'disabled' : ''}>${label}</label>`).join('')}</div></fieldset>`;
}

function settings() {
  const disabled = busy ? 'disabled' : '';
  return `<section class="settings" aria-labelledby="settings-title">
    <h2 id="settings-title">你願意刷哪些？</h2>
    <p class="hint">沒勾的取得方式不會出現在替代品裡，推薦配裝中屬於這些的部位會自動勾選替換。</p>
    ${Object.entries(TIERS).map(([tier, label]) => `<fieldset class="tier"><legend>${label}</legend><div class="choices">${
      CATEGORIES.filter(c => c.tier === tier).map(c => `<label class="chip ${tier}"><input type="checkbox" id="cat-${c.id}" data-category="${c.id}" ${
        options.categories.includes(c.id) ? 'checked' : ''} ${disabled}>${c.name}</label>`).join('')}</div></fieldset>`).join('')}
    ${dutySettings(disabled)}
    <details class="box" id="more-options" ${openDetails.has('more-options') ? 'open' : ''}><summary id="more">更多條件：禁斷、GCD、裝等、種族</summary><div class="more">
      ${radios('meld', '禁斷鑲嵌（只有製作裝可以）', [['none', '不禁斷'], ['one', '多鑲 1 顆'], ['full', '鑲滿 5 顆']])}
      ${radios('gcd', 'GCD', [['keep', '不能比原本慢'], ['same', '和原本相同'], ['any', '不限']])}
      <label class="field">裝等下限<input type="number" id="minLevel" min="1" max="999" value="${options.minLevel}" ${disabled}></label>
      <label class="field">種族<select id="clan" ${disabled}>${CLANS.map((clan, i) =>
        `<option value="${i}" ${i === options.clan ? 'selected' : ''}>${RACES[i >> 1]}・${clan}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" id="tcOnly" ${options.tcOnly ? 'checked' : ''} ${disabled}>只列繁中服已有的裝備（目前到 il${data.tcMaxLevel}）</label>
    </div></details>
  </section>`;
}

function statsTable(before, after) {
  const cells = Object.keys(before.stats).map(stat => {
    const diff = after.stats[stat] - before.stats[stat];
    return `<div><dt>${STAT_NAMES[stat]}</dt><dd>${after.stats[stat]}${diff ? ` <span class="${tone(diff)}">${signed(diff)}</span>` : ''}</dd></div>`;
  });
  if (before.mitigation !== undefined) {
    cells.push(`<div><dt>堅韌減傷</dt><dd>${after.mitigation.toFixed(1)}%</dd></div>`);
  }
  return `<dl class="stats">${cells.join('')}</dl>`;
}

function render() {
  const focused = document.activeElement?.id;
  const job = JOBS[original.job];
  const before = gearsetTotals(data, original);
  const after = gearsetTotals(data, current);
  const changed = codeFromGearset(data, current) !== codeFromGearset(data, original);
  const sync = original.syncLevel ? `，同步 il${original.syncLevel}` : '';
  const count = slotKeys().filter(key => selected.has(key)).length;
  app.hidden = bar.hidden = false;
  app.innerHTML = `
    ${settings()}
    <section class="set" aria-labelledby="set-title">
      <h2 id="set-title">${job.name} <span class="detail">${original.jobLevel} 級${sync}，平均 il${after.level}</span></h2>
      ${unknown.length > 0 ? `<p class="message">有 ${unknown.length} 件裝備不在資料裡，已略過（${unknown.map(esc).join('、')}）。</p>` : ''}
      ${origin ? `<p class="hint">${esc(origin)}</p>` : ''}
      <ul class="rows">${slotsOf(original.job).filter(s => original.pieces[s.key]).map(s => row(s, after)).join('')}${foodRow(after)}</ul>
      ${changed ? '<p class="hint note">每格的傷害增減，是只把那一格換回原本時的差距；各格相加不一定等於總差距。</p>' : ''}
      ${statsTable(before, after)}
    </section>
    ${comparison(before, changed)}`;
  bar.innerHTML = `
    <div class="numbers">
      <div><span class="label">傷害期望</span> <strong>${after.damage.toFixed(2)}</strong> ${after.damage === before.damage ? '' : damageChange(after.damage, before.damage)}</div>
      <div><span class="label">GCD</span> <strong>${after.gcd.toFixed(2)}</strong>${after.gcd === before.gcd ? '' : ` <span class="label">原 ${before.gcd.toFixed(2)}</span>`}</div>
    </div>
    <p class="notice" role="status">${esc(notice)}</p>
    <div class="actions">
      ${changed ? `<a class="button" href="${ASVEL}${codeFromGearset(data, current)}" target="_blank" rel="noopener">在 Asvel 開啟</a>
        <button type="button" id="copy">複製連結</button>` : ''}
      ${busy ? '<progress id="progress" max="1" value="0" aria-label="計算進度"></progress>'
        : `<button type="button" id="solve" class="primary" ${count === 0 ? 'disabled' : ''}>替換勾選的 ${count} 件</button>`}
    </div>`;
  if (focused) $(focused)?.focus({ preventScroll: true });
}

// --- events ---------------------------------------------------------------------------------------------------------

app.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { alt, use, undo, food, undoFood, drop } = button.dataset;
  if (alt) toggleAlternatives(alt);
  if (use) {
    const { id, materias } = alternatives[use];
    setPiece(open, { id, materias });
  }
  if (undo) setPiece(undo, original.pieces[undo]);
  if (food) setFood(Number(food));
  if (undoFood) setFood(original.food);
  if (drop) {
    rivals = rivals.filter((_, i) => i !== Number(drop));
    for (let i = 0; i < RIVAL_LIMIT; i++) openDetails.delete(`rival${i}`);
    render();
  }
});

app.addEventListener('change', event => {
  const { id, name, value, checked, dataset } = event.target;
  if (id === 'rival-text') return;
  if (dataset.pick) {
    if (checked) selected.add(dataset.pick);
    else selected.delete(dataset.pick);
    render();
    return;
  }
  if (dataset.category) {
    options.categories = CATEGORIES.map(c => c.id)
      .filter(c => c === dataset.category ? checked : options.categories.includes(c));
    for (const key of slotKeys()) {
      if (data.gears.get(original.pieces[key].id).source.category.id !== dataset.category) continue;
      if (checked) selected.delete(key);
      else selected.add(key);
    }
  } else if (name === 'meld' || name === 'gcd') options[name] = value;
  else if (id === 'minLevel') options.minLevel = Math.max(1, Math.floor(Number(value)) || 1);
  else if (id === 'wearLevel') options.wearLevel = Number(value);
  else if (id === 'jobLevel') setJobLevel(Number(value));
  else if (id === 'syncLevel') setSyncLevel(Number(value) || undefined);
  else if (id === 'clan') options.clan = original.clan = current.clan = Number(value);
  else if (id === 'tcOnly') options.tcOnly = checked;
  storeOptions();
  useBestFood();
  updateUrl();
  if (open === undefined) render();
  else refreshAlternatives();
});

app.addEventListener('toggle', event => {
  const { id, open: isOpen } = event.target;
  if (isOpen) openDetails.add(id);
  else openDetails.delete(id);
}, true);

app.addEventListener('input', event => {
  if (event.target.id === 'rival-text') rivalText = event.target.value;
});

app.addEventListener('submit', event => {
  event.preventDefault();
  addRival();
});

bar.addEventListener('click', event => {
  if (event.target.id === 'solve') solve();
  if (event.target.id === 'copy') copyLink(event.target);
});

let submission = 0;

async function submit(text) {
  const id = ++submission;
  const message = $('load-message');
  const status = $('load-status');
  message.textContent = '';
  status.hidden = true;
  try {
    const own = new URLSearchParams(text.trim().slice(text.indexOf('?') + 1));
    if (own.has('s')) load(extractCode(own.get('s')), own.get('r') ?? undefined);
    else if (isBisText(text) || /[^\x00-\x7f]/.test(text)) await start(readPasted(data, text, original?.job), status);
    else load(extractCode(text));
  } catch (error) {
    if (error.name === 'AbortError') return;
    if (!(error instanceof ShareError)) console.error(error);
    message.textContent = error instanceof ShareError ? error.message : '讀取這條連結時出錯了，請確認連結有完整複製。';
  } finally {
    if (id === submission) status.hidden = true;
  }
}

// Starts from an automatic gearset instead of a recommended one, rated in the duty that its item level sync belongs to.
async function start({ settings, set, own, unknown: missing = [] }, status) {
  const wanted = settings ?? own ?? { jobLevel: 100, syncLevel: set.syncLevel };
  const duty = { jobLevel: dutyLevel(data, wanted), syncLevel: wanted.syncLevel, clan: options.clan };
  const notes = [];
  if (settings) {
    cancel();
    busy = false;
    if (original) render();
    const meter = status.querySelector('progress');
    meter.value = 0;
    status.hidden = false;
    const result = await solveSettings({ ...settings, ...duty }, {}, progress => { meter.value = progress; });
    set = result.set;
    notes.push('網址裡沒有裝備，這套是本站依同樣的設定模擬的。', ...result.problems.map(p => `${p}。`));
  }
  show({ set: { ...set, ...duty }, unknown: missing });
  const absent = slotsOf(set.job).filter(s => !set.pieces[s.key]).map(s => s.name);
  if (absent.length > 0) notes.push(`沒有讀到${absent.join('、')}，這些部位沒有列出，傷害會偏低。`);
  if ((settings ?? own) && duty.jobLevel !== wanted.jobLevel) {
    notes.push(`同步 il${duty.syncLevel} 是 ${duty.jobLevel} 級副本，已改用 ${duty.jobLevel} 級計算（原本設定 ${wanted.jobLevel} 級）。`);
  }
  origin = notes.join('');
  render();
}

$('load').addEventListener('submit', event => {
  event.preventDefault();
  ready.then(() => submit($('link').value));
});
$('link').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  $('load').requestSubmit();
});
$('example').addEventListener('click', () => {
  $('link').value = `https://asvel.github.io/ffxiv-gearing/ew/?${EXAMPLE}`;
  ready.then(() => submit($('link').value));
});

const ready = (async () => {
  // Always revalidate, so that new code never runs with old cached data.
  const response = await fetch(new URL('../data/gear.json', import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  data = new GearData(await response.json());
  startWorker();
})();

ready.then(() => {
  const params = new URLSearchParams(location.search);
  const code = params.get('s');
  if (!code) return;
  try {
    load(extractCode(code), params.get('r') ?? undefined);
  } catch (error) {
    if (!(error instanceof ShareError)) console.error(error);
    $('load-message').textContent = '這條分享連結讀不出來，請確認有完整複製。';
  }
}, error => {
  console.error(error);
  $('load-message').textContent = '裝備資料下載失敗，請檢查網路後重新整理。';
});
