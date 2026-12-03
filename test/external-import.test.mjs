import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const storeSource = read('collection-store.js');
const ui = read('ui-enhancements.js');
const win = {};
new Function('window', storeSource)(win);
const CS = win.CollectionStore;

const between = (from, to) => {
  const start = ui.indexOf(from), end = ui.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return ui.slice(start, end);
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

test('readExternalCsv: Collectr CSV with BOM, quoted commas, PSA 10, qty 3, blank rows and bad qty', () => {
  const csv = '\uFEFF' + [
    'Portfolio Name,Category,Set,Product Name,Card Number,Rarity,Variance,Grade,Card Condition,Average Cost Paid,Quantity,Market Price,Price Override,Watchlist,Date Added,Notes',
    'Main,Pokemon,"Scarlet & Violet, 151",Charizard ex,199/165,SIR,Holofoil,PSA 10,Near Mint,120.00,1,200.00,,false,2026-10-01,',
    'Main,Pokemon,Silver Tempest,"Jirachi V, Full Art",170/195,Ultra Rare,Holofoil,Ungraded,Near Mint,5.00,3,8.50,,false,2026-10-02,',
    ' , , , , , , , , , , , , , , , ',
    'Main,Pokemon,151,Pikachu,025/165,Common,Normal,Raw,Lightly Played,1.00,0,1.20,,false,2026-10-03,',
    'Main,Pokemon,151,Bulbasaur,001/165,Common,Normal,,Near Mint,1.00,abc,1.00,,false,2026-10-04,'
  ].join('\r\n');
  const out = CS.readExternalCsv(csv);
  assert.equal(out.error, undefined);
  assert.equal(out.source, 'collectr');
  assert.equal(out.rows.length, 2);
  assert.deepEqual(out.rows[0], {
    line: 2,
    name: 'Charizard ex',
    set: 'Scarlet & Violet, 151',
    number: '199/165',
    quantity: 1,
    graded: true
  });
  assert.deepEqual(out.rows[1], {
    line: 3,
    name: 'Jirachi V, Full Art',
    set: 'Silver Tempest',
    number: '170/195',
    quantity: 3,
    graded: false
  });
  assert.equal(out.problems.length, 2);
  assert.equal(out.problems[0].line, 5);
  assert.match(out.problems[0].reason, /數量必須是 1–999/);
  assert.equal(out.problems[1].line, 6);
  assert.match(out.problems[1].reason, /數量必須是 1–999/);
});

test('readExternalCsv: PriceCharting CSV pulls trailing #170 and 123/189 from name', () => {
  const csv = [
    'id,product-name,console-name,loose-price',
    '1001,Jirachi V #170,Pokemon Silver Tempest,$8.50',
    '1002,Pikachu VMAX 123/189,Pokemon Darkness Ablaze,$12.00',
    '1003,Dark Magician,YuGiOh Legend of Blue Eyes,$20.00'
  ].join('\n');
  const out = CS.readExternalCsv(csv);
  assert.equal(out.source, 'pricecharting');
  assert.equal(out.problems.length, 0);
  assert.deepEqual(out.rows, [
    { line: 2, name: 'Jirachi V', set: 'Pokemon Silver Tempest', number: '170', quantity: 1, graded: false },
    { line: 3, name: 'Pikachu VMAX', set: 'Pokemon Darkness Ablaze', number: '123/189', quantity: 1, graded: false },
    { line: 4, name: 'Dark Magician', set: 'YuGiOh Legend of Blue Eyes', number: '', quantity: 1, graded: false }
  ]);
});

test('readExternalCsv: generic CSV, missing name column error, and 301-row limit error', () => {
  const generic = CS.readExternalCsv([
    'Name,Set,Number,Qty,Condition',
    'Monkey.D.Luffy,OP-05,OP05-119,2,BGS 9.5',
    'Nami,OP-01,OP01-016,,Raw'
  ].join('\n'));
  assert.equal(generic.source, 'generic');
  assert.deepEqual(generic.rows, [
    { line: 2, name: 'Monkey.D.Luffy', set: 'OP-05', number: 'OP05-119', quantity: 2, graded: true },
    { line: 3, name: 'Nami', set: 'OP-01', number: 'OP01-016', quantity: 1, graded: false }
  ]);

  const noName = CS.readExternalCsv('Set,Number,Qty\n151,025/165,1');
  assert.equal(noName.error, '認不出這個 CSV 的欄位（需要卡名欄，例如 Product Name）');

  const ok300 = CS.readExternalCsv(['Name,Number', ...Array.from({ length: 300 }, (_, i) => `Card ${i},${i + 1}`)].join('\n'));
  assert.equal(ok300.error, undefined);
  assert.equal(ok300.rows.length, 300);

  const tooMany = CS.readExternalCsv(['Name,Number', ...Array.from({ length: 301 }, (_, i) => `Card ${i},${i + 1}`)].join('\n'));
  assert.equal(tooMany.error, '外部 CSV 一次最多 300 列，請分批匯入');
});

test('cardNumberKey normalises leading #, slash suffix, case and pure-digit leading zeros', () => {
  assert.equal(CS.cardNumberKey('007/165'), '7');
  assert.equal(CS.cardNumberKey('#007/165'), '7');
  assert.equal(CS.cardNumberKey('#170'), '170');
  assert.equal(CS.cardNumberKey('SV-P 050'), 'SV-P 050');
  assert.equal(CS.cardNumberKey('OP05-119'), 'OP05-119');
  assert.equal(CS.cardNumberKey('TG05'), 'TG05');
  assert.equal(CS.cardNumberKey('tg05/tg30'), 'TG05');
  assert.equal(CS.cardNumberKey('  000  '), '0');
  assert.equal(CS.cardNumberKey(''), '');
});

test('pickExternalMatch: unique, no match, ambiguous resolved by set, ambiguous unresolved, and empty number fallback', () => {
  const seriesNames = {
    'sv-151': 'Scarlet & Violet — 151',
    'swsh-st': 'Sword & Shield: Silver Tempest',
    'base-1': 'Base Set',
    'base-2': 'Base Set 2'
  };
  const seriesNameOf = id => seriesNames[id] || '';
  const results = [
    {
      id: 'canon-jirachi',
      nameEn: 'Jirachi V',
      nameZh: '基拉祈 V',
      seriesId: 'swsh-st',
      printings: [{ cardId: 'phys-jirachi-170', localCardNumber: '170/195', seriesId: 'swsh-st', nameEn: 'Jirachi V' }]
    },
    {
      id: 'canon-pika-a',
      nameEn: 'Pikachu',
      nameZh: '皮卡丘',
      seriesId: 'sv-151',
      printings: [{ cardId: 'phys-pika-151', localCardNumber: '025/165', seriesId: 'sv-151', nameEn: 'Pikachu' }]
    },
    {
      id: 'canon-pika-b',
      nameEn: 'Pikachu',
      nameZh: '皮卡丘',
      seriesId: 'base-1',
      printings: [
        { cardId: 'phys-pika-base1', localCardNumber: '025/102', seriesId: 'base-1', nameEn: 'Pikachu' },
        { cardId: 'phys-pika-base2', localCardNumber: '25/130', seriesId: 'base-2', nameEn: 'Pikachu' }
      ]
    }
  ];

  // Unique match by normalised number, returns printing's cardId
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'Jirachi V', set: '', number: '#170' }, results, seriesNameOf),
    { id: 'phys-jirachi-170' }
  );

  // No match
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'Jirachi V', set: 'Silver Tempest', number: '999' }, results, seriesNameOf),
    { reason: '找不到相符的卡' }
  );

  // Ambiguous resolved by set (case-insensitive, ignore punctuation)
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'Pikachu', set: 'Scarlet & Violet, 151!', number: '25' }, results, seriesNameOf),
    { id: 'phys-pika-151' }
  );
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'Pikachu', set: 'Base Set 2', number: '025' }, results, seriesNameOf),
    { id: 'phys-pika-base2' }
  );

  // Ambiguous unresolved (no set or multiple sets still match)
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'Pikachu', set: '', number: '025' }, results, seriesNameOf),
    { reason: '有多張同名同號，無法判斷系列' }
  );
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'Pikachu', set: 'Base Set', number: '025' }, results, seriesNameOf),
    { reason: '有多張同名同號，無法判斷系列' }
  );

  // Empty row.number falls back to exact case-insensitive nameEn
  assert.deepEqual(
    CS.pickExternalMatch({ name: 'jirachi v', set: '', number: '' }, results, seriesNameOf),
    { id: 'phys-jirachi-170' }
  );
});

test('parseImport: Collectr returns format external; CardSeek CSV and unknown CSV keep existing behaviour', () => {
  const collectr = 'Portfolio Name,Set,Product Name,Card Number,Quantity\nMain,151,Pikachu,025/165,2';
  const ext = CS.parseImport(collectr);
  assert.equal(ext.format, 'external');
  assert.equal(ext.external.source, 'collectr');
  assert.equal(ext.external.rows.length, 1);
  assert.equal(ext.problems.length, 0);

  const cardseek = '卡片 ID,數量\npkmn-1,3\n';
  const native = CS.parseImport(cardseek);
  assert.equal(native.format, 'csv');
  assert.equal(native.items.length, 1);
  assert.equal(native.items[0].id, 'pkmn-1');
  assert.equal(native.items[0].quantity, 3);

  assert.match(CS.parseImport('foo,bar\n1,2').error, /不是 CardSeek 匯出的 CSV/);
});

test('UI external import: max 2 concurrent requests, deduplicates identical names, handles 5xx, previews source & cost disclaimer', async () => {
  assert.match(ui, /data-coll-import title="匯入 CardSeek 備份，或 Collectr／PriceCharting 匯出的 CSV"/);

  let inFlight = 0, maxInFlight = 0;
  const requested = [], statuses = [];
  const fetchMock = async url => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    requested.push(url);
    await new Promise(r => setTimeout(r, 10));
    inFlight--;
    const q = new URL('https://x' + url).searchParams.get('q');
    if (q === 'Broken Card') return { ok: false, status: 503, json: async () => ({}) };
    if (q === 'Pikachu') {
      return {
        ok: true,
        json: async () => ({
          data: [
            { id: 'p-151', nameEn: 'Pikachu', seriesId: 's-151', printings: [{ cardId: 'phys-pika-151', localCardNumber: '025/165', seriesId: 's-151' }] },
            { id: 'p-base', nameEn: 'Pikachu', seriesId: 's-base', printings: [{ cardId: 'phys-pika-base', localCardNumber: '025/102', seriesId: 's-base' }] }
          ]
        })
      };
    }
    if (q === 'Charizard ex') {
      return {
        ok: true,
        json: async () => ({
          data: [
            { id: 'c-151', nameEn: 'Charizard ex', seriesId: 's-151', printings: [{ cardId: 'phys-zard-199', localCardNumber: '199/165', seriesId: 's-151' }] }
          ]
        })
      };
    }
    return { ok: true, json: async () => ({ data: [] }) };
  };

  const sandbox = vm.createContext({
    CS, e: esc, fetch: fetchMock,
    C: { series: [{ id: 's-151', nameEn: 'Scarlet & Violet 151', nameZh: '寶可夢 151' }, { id: 's-base', nameEn: 'Base Set' }] },
    collectionUi: { pending: null, pricesState: 'idle', showSeries: false },
    collectionStatus: msg => statuses.push(msg),
    renderCollectionExtras() {},
    $: () => null,
    collectionItems: () => [],
    collectionEntries: () => [],
    commitItems: () => true,
    confirm: () => true,
    refreshGrid() {}, resolveCollection: async () => {}, rerenderCollection() {}, loadCollectionPrices: async () => {}, loadSeriesTotals() {}
  });
  vm.runInContext(between('// 匯入預覽：確認前不動既有收藏。', 'function refreshGrid'), sandbox);
  vm.runInContext(between('async function importCollectionFile', '// 側板的欄位'), sandbox);

  const csv = [
    'Portfolio Name,Set,Product Name,Card Number,Grade,Quantity',
    'Main,151,Pikachu,025/165,,2',
    'Main,Base Set,Pikachu,025/102,PSA 10,1',
    'Main,151,Charizard ex,199/165,PSA 10,1',
    'Main,151,Broken Card,001/165,,1',
    'Main,151,Ghost Card,888/165,,1'
  ].join('\n');

  await sandbox.importCollectionFile({ name: 'collectr.csv', size: csv.length, text: async () => csv });

  assert.equal(maxInFlight <= 2, true, `max concurrent requests was ${maxInFlight}`);
  assert.equal(requested.length, 4, 'Pikachu queried only once despite appearing twice');
  assert.match(statuses[0], /正在比對 5 列（Collectr）…/);

  const pending = sandbox.collectionUi.pending;
  assert.ok(pending);
  assert.equal(pending.parsed.format, 'external');
  assert.equal(pending.parsed.source, 'collectr');
  assert.equal(pending.parsed.items.length, 3);
  const byId = Object.fromEntries(pending.parsed.items.map(i => [i.id, i]));
  assert.equal(byId['phys-pika-151'].quantity, 2);
  assert.equal(byId['phys-pika-151'].condition, '');
  assert.equal(byId['phys-pika-base'].condition, 'SLAB');
  assert.equal(byId['phys-zard-199'].condition, 'SLAB');
  assert.equal(pending.parsed.problems.length, 2);
  assert.match(pending.parsed.problems[0].reason, /Broken Card 001\/165：暫時查不到，請稍後再匯入一次/);
  assert.match(pending.parsed.problems[1].reason, /Ghost Card 888\/165：找不到相符的卡/);

  const previewHtml = sandbox.importPreviewHtml();
  assert.match(previewHtml, /從 Collectr 匯入/);
  assert.match(previewHtml, /外部檔案的購入價幣別不明，沒有匯入成本，可在卡片上自行填寫。/);
  assert.match(previewHtml, /第 5 列：Broken Card 001\/165：暫時查不到，請稍後再匯入一次/);
});
