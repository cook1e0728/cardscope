// ADR 0062: link US Pokemon illustration-rare cards (AR/SAR) to their Japanese canonical by
// same rarity class + same normalized illustrator + same Pokemon (sorted dex numbers, or
// Chinese name when either side has no dex numbers). Pure functions, no I/O.

const BATCH = 100;
const VALID_CODES = new Set(['AR', 'SAR']);

export function normalizeIllustrator(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/g, '');
}

const normalizeZh = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '');

const normalizeDex = dex => {
  if (!Array.isArray(dex)) return '';
  const nums = dex.map(Number).filter(n => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  return nums.length ? nums.join(',') : '';
};

const usSetOf = row => {
  const pid = String(row.provider_id ?? '');
  if (pid.includes('-')) return pid.slice(0, pid.lastIndexOf('-'));
  const id = String(row.id ?? '').replace(/^pokemon-pokemontcg-/, '');
  return id.includes('-') ? id.slice(0, id.lastIndexOf('-')) : id || 'unknown';
};

export function planUsJpArtLinks(usRows, jpRows) {
  // Index JP rows by (rarity code, normalized illustrator) so each US row only scans its bucket.
  const jpBuckets = new Map();
  for (const jp of jpRows) {
    if (!VALID_CODES.has(jp.code)) continue;
    const artistKey = normalizeIllustrator(jp.artist);
    if (!artistKey) continue;
    const key = `${jp.code}|${artistKey}`;
    let list = jpBuckets.get(key);
    if (!list) { list = []; jpBuckets.set(key, list); }
    list.push({
      row: jp,
      dexKey: normalizeDex(jp.dex),
      zhKey: normalizeZh(jp.name_zh),
      hasOwnArtist: Boolean(typeof jp.artist === 'string' && jp.artist.trim())
    });
  }

  const tentative = [];
  const skipped = [];

  for (const us of usRows) {
    if (us.canonical_id !== us.id) {
      skipped.push({ usCardId: us.id, providerId: us.provider_id ?? null, code: us.code ?? null, reason: 'US_ALREADY_LINKED', candidates: [] });
      continue;
    }
    const artistKey = normalizeIllustrator(us.artist);
    if (!artistKey) {
      skipped.push({ usCardId: us.id, providerId: us.provider_id ?? null, code: us.code ?? null, reason: 'NO_ARTIST', candidates: [] });
      continue;
    }
    const bucket = VALID_CODES.has(us.code) ? jpBuckets.get(`${us.code}|${artistKey}`) : null;
    const usDex = normalizeDex(us.dex);
    const usZh = normalizeZh(us.name_zh);

    // Group matching JP rows by canonical_id; prefer the JP row whose own artist is set.
    const byCanonical = new Map();
    if (bucket) {
      for (const entry of bucket) {
        const matched = (usDex && entry.dexKey)
          ? usDex === entry.dexKey
          : Boolean(usZh && entry.zhKey && usZh === entry.zhKey);
        if (!matched) continue;
        const cid = entry.row.canonical_id;
        const prev = byCanonical.get(cid);
        if (!prev
          || (entry.hasOwnArtist && !prev.hasOwnArtist)
          || (entry.hasOwnArtist === prev.hasOwnArtist && String(entry.row.id).localeCompare(String(prev.row.id)) < 0)) {
          byCanonical.set(cid, entry);
        }
      }
    }

    const candidates = [...byCanonical.entries()]
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
      .map(([canonicalId, entry]) => ({ canonicalId, jpCardId: entry.row.id }));

    if (candidates.length === 0) {
      skipped.push({ usCardId: us.id, providerId: us.provider_id ?? null, code: us.code ?? null, reason: 'NO_MATCH', candidates: [] });
    } else if (candidates.length > 1) {
      skipped.push({ usCardId: us.id, providerId: us.provider_id ?? null, code: us.code ?? null, reason: 'AMBIGUOUS', candidates });
    } else {
      tentative.push({
        us,
        usCardId: us.id,
        jpCardId: candidates[0].jpCardId,
        canonicalId: candidates[0].canonicalId,
        illustrator: String(us.artist).trim(),
        artistSource: us.artistSource ?? null
      });
    }
  }

  // Reject any JP canonical claimed by more than one US card in the plan.
  const canonicalCounts = new Map();
  for (const item of tentative) {
    canonicalCounts.set(item.canonicalId, (canonicalCounts.get(item.canonicalId) || 0) + 1);
  }

  const rows = [];
  for (const item of tentative) {
    if (canonicalCounts.get(item.canonicalId) > 1) {
      skipped.push({
        usCardId: item.usCardId,
        providerId: item.us.provider_id ?? null,
        code: item.us.code ?? null,
        reason: 'JP_SHARED',
        candidates: [{ canonicalId: item.canonicalId, jpCardId: item.jpCardId }]
      });
    } else {
      rows.push(item);
    }
  }

  if (new Set(rows.map(r => r.usCardId)).size !== rows.length) throw new Error('US_CARD_PLANNED_TWICE');
  if (new Set(rows.map(r => r.canonicalId)).size !== rows.length) throw new Error('JP_CANONICAL_PLANNED_TWICE');

  rows.sort((a, b) => a.usCardId.localeCompare(b.usCardId));
  skipped.sort((a, b) => a.usCardId.localeCompare(b.usCardId));

  const plans = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    plans.push({
      version: 1,
      rule: 'adr-0062',
      rows: rows.slice(i, i + BATCH).map(({ usCardId, jpCardId, canonicalId, illustrator, artistSource }) => ({
        usCardId,
        jpCardId,
        canonicalId,
        illustrator,
        artistSource
      }))
    });
  }

  const byUsSet = {};
  for (const item of rows) {
    const setId = usSetOf(item.us);
    byUsSet[setId] = (byUsSet[setId] || 0) + 1;
  }

  return { plans, skipped, byUsSet };
}
