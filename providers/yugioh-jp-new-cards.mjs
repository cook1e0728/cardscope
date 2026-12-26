// 還沒有美版的遊戲王日版卡：官方詳細頁 → tcg_cards、tcg_printings 的列（純函式，不連網、不寫資料庫）。
// 只用官方資料。英文名只用官方英文頁（TCG 或亞洲英文）上的；沒有就留空，YGOPRODeck 的英文名是玩家譯名，不用。中文名一律留空。
// 卡片 id 是 yugioh-neuron-官方編號，以後不變；美版出現時由每日同步合到同一張（yugioh-official-jp.mjs 的 jpFirstCardIds）。
import { normalizeRarityValue } from './normalize.mjs';
import { decodeEntities, konamiIdMap, parseYgoJpDetail, YGO_JP_CARD_PREFIX, YGO_JP_SOURCE, ygoJpRows } from './yugioh-official-jp.mjs';

const text = html => decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const numeric = value => (/^\d+$/.test(value || '') ? Number(value) : null);
const nameKey = name => String(name || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** 官方頁的卡種與能力值，照官方寫法存；攻守是「?」就存 '?'，連結怪獸沒有守備就是 null。 */
export function parseOfficialStats(html) {
  const boxes = new Map([...String(html).matchAll(/<span class="item_box_title">([\s\S]*?)<\/span>\s*<span class="item_box_value">([\s\S]*?)<\/span>/g)].map(([, title, value]) => [text(title) || title.match(/(attribute|icon_level|icon_rank|icon_pendulum)/)?.[1] || 'link', text(value)]));
  const species = text(String(html).match(/<p class="species">([\s\S]*?)<\/p>/)?.[1]).split('／').map(part => part.trim()).filter(Boolean);
  const point = value => (value == null || value === '-' ? null : numeric(value) ?? value), digits = name => numeric(boxes.get(name)?.match(/(\d+)$/)?.[1]);
  if (!species.length) return boxes.get('効果') ? { kind: boxes.get('効果').match(/(魔法|罠)$/)?.[1] || null, effectKind: boxes.get('効果') } : null;
  const stats = { kind: 'モンスター', attribute: boxes.get('attribute') || null, species: species[0], types: species.slice(1), level: digits('icon_level'), rank: digits('icon_rank'), link: digits('link'), scale: digits('icon_pendulum'), atk: point(boxes.get('ATK')), def: point(boxes.get('DEF')) };
  return Object.fromEntries(Object.entries(stats).filter(([, value]) => value !== null));
}

/**
 * pages: crawl-yugioh-jp-new-cards.mjs 的快取 [{ cid, locale, html }]；misc: YGOPRODeck（misc=yes）的卡，只用來找重複與記卡片密碼；
 * site: 站上遊戲王 { cards: [{ id, name_en, name_ja }], printings: [{ provider_id, card_id }]（日版的） }。
 * 回傳 { cards, printings, skipped: [{ cid, name, reason, cardId }] }；站上可能已有的一律不建。
 */
export function planNewCards({ pages, misc, site }) {
  const byCid = pages.reduce((map, page) => map.set(String(page.cid), { ...map.get(String(page.cid)), [page.locale]: page.html }), new Map());
  const siteIds = new Set(site.cards.map(card => card.id)), others = site.cards.filter(card => !card.id.startsWith(YGO_JP_CARD_PREFIX));
  const upstream = konamiIdMap(misc, others), passcodeByCid = new Map(misc.map(card => [String(card.misc_info?.[0]?.konami_id), String(card.id)]));
  const attached = new Map(site.printings.map(row => [String(row.provider_id).split(':')[1], row.card_id])), hasCid = new Set(attached.values());
  const byName = field => others.filter(card => card[field]).reduce((map, card) => map.set(nameKey(card[field]), [...(map.get(nameKey(card[field])) || []), card.id]), new Map()), siteJa = byName('name_ja'), siteEn = byName('name_en');
  const cards = [], printings = [], skipped = [];
  for (const [cid, page] of [...byCid].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const id = YGO_JP_CARD_PREFIX + cid, detail = parseYgoJpDetail(page.ja || ''), stats = parseOfficialStats(page.ja || ''), locale = ['en', 'ae'].find(name => page[name]);
    const nameEn = locale ? text(page[locale].match(/<h1>([\s\S]*?)<\/h1>/)?.[1].replace(/<span class="ruby">[\s\S]*?<\/span>/, '')) || null : null;
    const skip = (reason, cardId = null) => skipped.push({ cid, name: detail.name, reason, cardId });
    const already = [attached.get(cid), upstream.get(cid)?.cardId].find(cardId => cardId && cardId !== id && siteIds.has(cardId)), twin = [...(siteJa.get(nameKey(detail.name)) || []), ...(nameEn && siteEn.get(nameKey(nameEn)) || [])].find(cardId => !hasCid.has(cardId));
    if (already) { skip('站上已有（官方編號相同）', already); continue; }
    if (!detail.name || !stats?.kind) { skip('官方頁讀不到卡名或卡種'); continue; }
    // 同名但官方給兩個編號的是兩張不同的卡（例如通常怪獸版的 カオス・ソルジャー）；站上那張沒有官方編號可比，就分不清，不建
    if (twin) { skip('和站上的卡同名，站上那張沒有官方編號，分不清是不是同一張', twin); continue; }
    // 沒印卡號的老卡：卡號留空；借用同一套「每種卡圖取最早一次」的規則，再把卡號拿掉
    const numbered = detail.printings.length > 0, source = numbered ? detail.printings : detail.unnumbered;
    const rows = ygoJpRows({ cardId: id, cid, detail: { ...detail, printings: source.map(row => ({ ...row, number: row.number || 'x' })) } }).printings.map(row => {
      const pack = source.filter(item => item.ciid === row.metadata.ciid && item.date === row.release_date)[0];
      return { ...row, ...(numbered ? {} : { local_set_code: null, local_card_number: null }), metadata: { ...row.metadata, ...(numbered ? {} : { packCodes: [], numberStatus: 'not-printed' }), pid: pack.pid, packName: pack.packName } };
    });
    if (!rows.length) { skip('官方沒有日版收錄'); continue; }
    const first = rows.reduce((a, b) => (b.release_date < a.release_date ? b : a)), rarity = normalizeRarityValue('yugioh', first.rarity), passcode = passcodeByCid.get(cid);
    printings.push(...rows);
    cards.push({ id, canonical_id: id, game_id: 'yugioh', series_id: null, official_card_number: first.local_card_number, rarity: first.rarity, rarity_tier: rarity.rank, name_ja: detail.name, name_en: nameEn, name_zh: null, name_ko: null, aliases: [],
      source: YGO_JP_SOURCE, provider_id: `jp:${cid}`, search_text: [detail.name, nameEn, ...rows.map(row => row.local_card_number)].filter(Boolean).join(' '), data_status: 'verified',
      metadata: { cid, ...(passcode ? { passcode } : {}), ...(numbered ? {} : { numberStatus: 'not-printed' }), ...(nameEn ? { nameEnSource: `yugioh-card.com/${locale}` } : {}), official: stats } });
  }
  return { cards, printings, skipped };
}
