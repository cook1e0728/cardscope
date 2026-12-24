// 純函式：將無英文名（nameEn）的日版寶可夢卡名對照成 eBay 查詢用英文名；不寫資料庫、不覆蓋 nameEn。
import { NAME_PATTERN } from './ebay-listings.mjs';

const ENERGY_TYPES = {
  草: 'Grass',
  炎: 'Fire',
  水: 'Water',
  雷: 'Lightning',
  超: 'Psychic',
  闘: 'Fighting',
  悪: 'Darkness',
  鋼: 'Metal',
  フェアリー: 'Fairy'
};

const RADIANT_PREFIX = 'かがやく';
const FORM_PREFIXES = [
  ['アローラ', 'Alolan'],
  ['ガラル', 'Galarian'],
  ['ヒスイ', 'Hisuian'],
  ['パルデア', 'Paldean'],
  ['メガ', 'Mega'],
  ['M', 'Mega']
];

const SUFFIX_RE = /^(.*?)(VSTAR|VMAX|LV\.X|ex|EX|GX|V)$/;
const jaKey = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
const fitPattern = value => (value && NAME_PATTERN.test(value) ? value : null);

function resolveSpeciesPart(part, species) {
  if (!part || !species) return null;
  if (Object.hasOwn(species, part)) return species[part];

  // 先嘗試拆可確定對應的「かがやく」（Radiant）與地區型態／Mega 前綴，其餘未知前綴（如訓練家名、名探偵）一律回 null。
  const prefixes = [];
  let rest = part;
  if (rest.startsWith(RADIANT_PREFIX)) {
    prefixes.push('Radiant');
    rest = rest.slice(RADIANT_PREFIX.length);
  }
  for (const [jaPrefix, enPrefix] of FORM_PREFIXES) {
    if (rest.startsWith(jaPrefix)) {
      prefixes.push(enPrefix);
      rest = rest.slice(jaPrefix.length);
      break;
    }
  }
  if (!prefixes.length || !rest || !Object.hasOwn(species, rest)) return null;
  return `${prefixes.join(' ')} ${species[rest]}`;
}

/**
 * 解析日版寶可夢卡名（nameJa）為可送進 /api/ebay-listings 的英文查詢名稱；無法確定對應時回傳 null。
 */
export function resolvePokemonJaToEn(nameJa, dict) {
  const norm = jaKey(nameJa);
  if (!norm || !dict || typeof dict !== 'object') return null;

  const energyMatch = /^基本(草|炎|水|雷|超|闘|悪|鋼|フェアリー)エネルギー$/.exec(norm);
  if (energyMatch) return fitPattern(`Basic ${ENERGY_TYPES[energyMatch[1]]} Energy`);

  const trainers = dict.trainers || {};
  const items = dict.items || {};
  const species = dict.species || {};

  if (Object.hasOwn(trainers, norm)) return fitPattern(String(trainers[norm] || '').trim());
  if (Object.hasOwn(items, norm)) return fitPattern(String(items[norm] || '').trim());
  if (Object.hasOwn(species, norm)) return fitPattern(String(species[norm] || '').trim());

  const suffixMatch = SUFFIX_RE.exec(norm);
  const core = suffixMatch ? suffixMatch[1] : norm;
  const suffix = suffixMatch ? suffixMatch[2] : '';
  if (!core) return null;

  let baseEn = null;
  if (core.includes('&')) {
    const parts = core.split('&');
    if (parts.length >= 2 && parts.every(Boolean)) {
      const resolved = parts.map(part => resolveSpeciesPart(part, species));
      if (resolved.every(Boolean)) baseEn = resolved.join(' & ');
    }
  } else {
    baseEn = resolveSpeciesPart(core, species);
  }
  if (!baseEn) return null;
  return fitPattern(suffix ? `${baseEn} ${suffix}` : baseEn);
}
