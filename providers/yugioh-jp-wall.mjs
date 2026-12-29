// 遊戲王日版卡牆（測試版）：把 yugioh_jp_packs／yugioh_jp_releases 轉成站上系列與印刷的格式，
// 之後的排序、篩選、分頁、快取都走原本那一套。開關 YUGIOH_JP_WALL 不是 on 時，這裡沒有任何函式會被用到。
import { REGION_PRIORITY, comparePrintings, seriesWallPrinting, rarityCanonicalToken, browseRarityRank } from './catalog-core.mjs';
import { ygoJpImageUrl } from './yugioh-official-jp.mjs';

export const yugiohJpWallOn = env => String(env?.YUGIOH_JP_WALL || '').trim().toLowerCase() === 'on';
// 只有認得日版收錄的前端會在網址帶 jpwall=1。沒帶的（開關打開前就開著的舊分頁）一律拿原本的清單：舊前端拿到換過的清單會把舊收藏配到別張。
// 重複或互相矛盾的標記當成沒帶。
export const jpWallAsked = url => url.searchParams.getAll('jpwall').join() === '1';
export const jpSeriesId = pid => `yugioh-jp-${pid}`;
export const jpPackId = seriesId => /^yugioh-jp-(\d+)$/.exec(String(seriesId || ''))?.[1] || null;

export const JP_PACKS_PATH = '/yugioh_jp_packs?select=pid,nameJa:name_ja,category,releaseDate:release_date,codes,officialCount:official_count&order=release_date.desc,pid.desc';
const RELEASE_FIELDS = 'id,cardId:card_id,cid,pid,ciid,cardNumber:card_number,rarity,rarityVersion:rarity_version,enc,printingId:printing_id';
const PACK_FIELDS = 'pack:yugioh_jp_packs(nameJa:name_ja,releaseDate:release_date,codes)';
export const jpPackReleasesPath = pid => `/yugioh_jp_releases?select=${RELEASE_FIELDS},${PACK_FIELDS}&pid=eq.${pid}&order=id.asc`;
export const jpCardReleasesPath = cardId => `/yugioh_jp_releases?${new URLSearchParams({ select: `${RELEASE_FIELDS},${PACK_FIELDS}`, card_id: `eq.${cardId}`, order: 'id.asc' })}`;

// 雜誌附錄、大會獎品這類多半只有一兩張卡：清單照列，但不拿來當預設打開的系列或首頁最新系列。
const MAIN_CATEGORIES = new Set(['基本ブースターパック', 'その他ブースターパック', '構築済みデッキ', 'デュエルターミナル']);

export function jpPackSeries(pack) {
  const [officialCode = null, ...aliases] = pack.codes || [];
  return {
    id: jpSeriesId(pack.pid),
    game: 'yugioh',
    officialCode,
    nameJa: pack.nameJa,
    region: 'JP',
    language: 'ja-JP',
    releaseDate: pack.releaseDate,
    ...(aliases.length ? { aliases } : {}),
    metadata: { ...(pack.officialCount ? { cardsCount: pack.officialCount } : {}), ...(MAIN_CATEGORIES.has(pack.category) ? {} : { sideRelease: true }) }
  };
}

/** 收錄的固定編號：用官方資料的唯一組合，不用資料表的流水號，重建表之後收藏與網址還認得同一次收錄。收藏編號只收英數與 . _ : -（collection-store 的 PRINTING_ID），「P+HR」「SE SPECIAL」這類改成底線。 */
export const jpReleaseKey = r => `jp-${[r.cid, r.pid, r.ciid, r.cardNumber || '', r.rarity || '', ...(r.rarityVersion ? [r.rarityVersion] : [])].join('.')}`.replace(/[^A-Za-z0-9._:-]/g, '_');

/** 一次收錄 → 站上的印刷格式。卡號、稀有度、卡圖都只取這一次收錄自己的，官方沒有就留空。 */
export function jpReleasePrinting(release) {
  const key = jpReleaseKey(release);
  return {
    // 已經對到站上原本的印刷就沿用它的編號：收藏與 ?printing= 網址存的是那個編號；固定編號另放 release.key，之後才對到的也認得
    id: release.printingId ?? key,
    cardId: release.cardId,
    seriesId: jpSeriesId(release.pid),
    region: 'JP',
    language: 'ja-JP',
    localSetCode: release.cardNumber?.split('-')[0] || null,
    localCardNumber: release.cardNumber || null,
    rarity: release.rarity || null,
    imageUrl: ygoJpImageUrl(release.cid, release.ciid, release.enc),
    sourceUrl: `https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=${release.cid}&request_locale=ja`,
    source: 'yugioh-neuron',
    releaseDate: release.pack?.releaseDate || null,
    imageRehostRequired: false,
    imageRightsStatus: 'not-provided',
    metadata: { release: { pack: release.pack?.nameJa || null, ...(release.printingId == null ? {} : { key }), ...(release.rarityVersion ? { version: release.rarityVersion } : {}) } }
  };
}

const rank = release => browseRarityRank('yugioh', release.rarity);

/** 和 browse_series_cards 同一種格式。一張卡一格，格子上是一般卡圖裡稀有度最高的那次收錄，其餘張數寫在 releaseCount。 */
export function jpWallBundle(seriesId, releases, cards) {
  const byId = new Map(cards.map(card => [card.id, card])), counts = new Map();
  for (const { cardId } of releases) counts.set(cardId, (counts.get(cardId) || 0) + 1);
  const ordered = [...releases].sort((a, b) => a.ciid - b.ciid || rank(a) - rank(b) || Boolean(a.rarityVersion) - Boolean(b.rarityVersion) || a.id - b.id);
  return {
    printings: ordered.map(jpReleasePrinting),
    // officialCardNumber 是卡片密碼、rarity 是美版的：都不能出現在日版卡牆
    cards: [...counts].map(([id, count]) => {
      const card = byId.get(id) || {};
      return { ...card, id, canonicalId: card.canonicalId || id, game: 'yugioh', seriesId, officialCardNumber: null, rarity: null, metadata: {}, ...(count > 1 ? { releaseCount: count } : {}) };
    }),
    images: [],
    siblingImages: []
  };
}

/** 篩了稀有度時，排序、分頁、格子都只看符合的那幾次收錄；篩選選單與「共 N 種」另外照全部算。 */
export function jpRarityOnly(printingByCard, rarity) {
  const wanted = rarityCanonicalToken('yugioh', rarity);
  return new Map([...printingByCard].map(([id, printings]) => [id, printings.filter(p => rarityCanonicalToken('yugioh', p.rarity) === wanted)]));
}

/** 格子的圖只能是顯示的那次收錄自己的；官方沒給就留空，不借同一張卡的另一種。 */
export const jpOwnImages = (rows, options) => rows.map(row => ({ ...row, imageUrl: seriesWallPrinting(row, row.printings, options)?.imageUrl || null }));

/**
 * 卡片頁：原本的日版印刷換成同編號的收錄，再補上其他次收錄。
 * 對不準是哪次收錄的舊印刷照留（收藏可能存了它），標 unconfirmed，不猜。整串數字是補進來的卡片密碼，不是卡號。
 * releases 是 null 代表這次讀不到：舊印刷全部標 unavailable，卡號、價格都不能當成某一次收錄的。
 * 換掉的印刷原本的系列、稀有度放在 release.was：沒有印刷編號的舊收藏（匯出檔、舊同步）要拿它來對。
 */
export function withJpReleases(card, releases) {
  const jp = (releases || []).map(jpReleasePrinting), linked = new Set(jp.map(p => String(p.id)));
  const kept = card.printings.filter(p => !linked.has(String(p.id)))
    .map(p => (p.region === 'JP' ? { ...p, localCardNumber: /^\d+$/.test(p.localCardNumber || '') ? null : p.localCardNumber, metadata: { ...p.metadata, release: releases ? { unconfirmed: true } : { unavailable: true } } } : p));
  const before = new Map(card.printings.map(p => [String(p.id), p]));
  const link = p => {
    const old = before.get(String(p.id));
    if (!old) return p;
    const was = { seriesId: old.seriesId || '', rarity: old.rarity || '' };
    return { ...p, ...(old.updatedAt ? { updatedAt: old.updatedAt } : {}), metadata: { release: { ...p.metadata.release, was } } };
  };
  return {
    ...card,
    printings: [...jp.map(link), ...kept]
      .sort((a, b) => (REGION_PRIORITY[a.region] ?? 9) - (REGION_PRIORITY[b.region] ?? 9) || comparePrintings(a, b))
  };
}

/** 卡片頁要的系列資料（麵包屑、系列名）：這張卡收錄過的每個日版系列。 */
export function jpReleaseSeries(releases) {
  const packs = new Map(releases.filter(r => r.pack).map(r => [r.pid, { pid: r.pid, ...r.pack }]));
  return [...packs.values()].map(jpPackSeries).map(({ metadata, ...series }) => series);
}
