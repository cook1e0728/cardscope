// 美版寶可夢同步不可把 ADR 0062 已連到日版的 canonical_id 蓋回自己（2026-12-11 曾整批蓋掉 711 張）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { syncCatalog } from '../providers/catalog-sync.mjs';

test('pokemontcg 同步：已連日版的卡保留 canonical_id，新卡用自己的 id', async () => {
  const realFetch = globalThis.fetch, posted = [];
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.endsWith('/sets/en.json')) return new Response(JSON.stringify([{ id: 'sv1', name: 'Scarlet & Violet', series: 'Scarlet & Violet', printedTotal: 198, total: 258, releaseDate: '2023/03/31', images: {} }]));
    if (u.endsWith('pokemon_species_names.csv')) return new Response('pokemon_species_id,local_language_id,name,genus\n');
    if (u.endsWith('/cards/en/sv1.json')) return new Response(JSON.stringify([
      { id: 'sv1-211', name: 'Ralts', number: '211', rarity: 'Illustration Rare', nationalPokedexNumbers: [280], images: { small: 's', large: 'l' } },
      { id: 'sv1-1', name: 'Pineco', number: '1', rarity: 'Common', nationalPokedexNumbers: [204], images: { small: 's', large: 'l' } }
    ]));
    return new Response('not found', { status: 404 });
  };
  const db = async (path, opts = {}) => {
    if (path === '/catalog_sync_runs' && opts.method === 'POST') return [{ id: 1 }];
    if (opts.method === 'POST') { posted.push({ path, rows: JSON.parse(opts.body) }); return null; }
    if (opts.method === 'PATCH') return null;
    if (path.startsWith('/tcg_cards?select=id,canonical_id&source=eq.pokemontcg&canonical_id=not.like.')) return path.includes('offset=0') ? [{ id: 'pokemon-pokemontcg-sv1-211', canonical_id: 'pokemon-official-tw-sv1s-083' }] : [];
    return [];
  };
  try {
    const result = await syncCatalog(db, { providers: ['pokemon'] });
    assert.ok(!result.pokemon?.error, result.pokemon?.error);
  } finally { globalThis.fetch = realFetch; }
  const cards = posted.filter(p => p.path.startsWith('/tcg_cards?')).flatMap(p => p.rows);
  const byId = new Map(cards.map(c => [c.id, c.canonical_id]));
  assert.equal(byId.get('pokemon-pokemontcg-sv1-211'), 'pokemon-official-tw-sv1s-083');
  assert.equal(byId.get('pokemon-pokemontcg-sv1-1'), 'pokemon-pokemontcg-sv1-1');
});
