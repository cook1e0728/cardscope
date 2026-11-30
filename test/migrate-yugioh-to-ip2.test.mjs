import test from 'node:test';
import assert from 'node:assert/strict';
import { TABLES, ip2Filter, stripColumns } from '../scripts/migrate-yugioh-to-ip2.mjs';

test('遊戲王搬遷：外鍵順序、identity 欄位不帶、篩選式', () => {
  const order = TABLES.map(t => t.table);
  for (const [parent, child] of [['tcg_games', 'tcg_series'], ['tcg_series', 'tcg_products'], ['tcg_canonical_cards', 'tcg_cards'], ['tcg_cards', 'tcg_printings'], ['tcg_cards', 'card_images']]) {
    assert.ok(order.indexOf(parent) < order.indexOf(child), `${parent} 要先於 ${child}`);
  }
  assert.deepEqual(stripColumns([{ id: 9, card_id: 'yugioh-x' }], ['id']), [{ card_id: 'yugioh-x' }]);
  assert.equal(ip2Filter(TABLES.find(t => t.table === 'tcg_printings')), 'card_id=like.yugioh-*');
  assert.equal(ip2Filter(TABLES.find(t => t.table === 'tcg_cards')), 'game_id=eq.yugioh');
  assert.equal(ip2Filter(TABLES[0]), 'id=eq.yugioh');
});

test('遊戲王搬遷：每張表都用 upsert（可重跑），二庫筆數查詢失敗要中止而不是當 0', async () => {
  for (const t of TABLES) assert.ok(t.conflict, `${t.table} 要有 on_conflict 鍵`);
  const { migrate } = await import('../scripts/migrate-yugioh-to-ip2.mjs');
  const saved = { fetch: globalThis.fetch, url: process.env.SUPABASE2_URL, key: process.env.SUPABASE2_SERVICE_KEY, token: process.env.SUPABASE_ACCESS_TOKEN };
  Object.assign(process.env, { SUPABASE2_URL: 'https://ip2.example', SUPABASE2_SERVICE_KEY: 'k', SUPABASE_ACCESS_TOKEN: 't' });
  globalThis.fetch = async url => String(url).includes('api.supabase.com')
    ? new Response(JSON.stringify([{ n: 1 }]), { status: 201 })
    : new Response(null, { status: 401 });
  try {
    await assert.rejects(migrate({ mainRef: 'main', only: ['tcg_games'], log: () => {} }), /二庫筆數 tcg_games HTTP 401/);
  } finally {
    globalThis.fetch = saved.fetch;
    for (const [k, v] of [['SUPABASE2_URL', saved.url], ['SUPABASE2_SERVICE_KEY', saved.key], ['SUPABASE_ACCESS_TOKEN', saved.token]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
