// 玩家回報成交價（ADR 0077）的本機預覽：畫面用這個 checkout，卡片資料唯讀轉自正式站，回報只存在記憶體，關掉就沒了。
// 用法：node scripts/demos/player-price-preview.mjs [port]，再開 http://127.0.0.1:4310/demo
import { createServer } from 'node:http';
import { createPriceReports, taipeiDay } from '../../providers/price-reports.mjs';
import { runModerationCli } from '../moderate-price-reports.mjs';
import { memoryReports } from '../../test/helpers/price-reports-db.mjs';

const port = Number(process.argv[2] || 4310), CARD = 'pokemon-official-tw-m2a-240', TOKEN = 'demo-token-local-only';
const DAY_MS = 86400000;
const ME_HASH = 'a'.repeat(64);
process.argv[2] = String(port + 1);
await import('../preview-proxy.mjs');

const db = memoryReports();
let dayOffset = 0;
const now = () => Date.now() + dayOffset * DAY_MS;

const api = createPriceReports({
  getEnv: () => ({ SUPABASE2_URL: 'memory', SUPABASE2_SERVICE_KEY: 'memory', SUPABASE2_ANON_KEY: 'memory' }),
  supabaseFetch: db.supabaseFetch,
  accountKey: async (_env, token) => (token === TOKEN ? ME_HASH : ''),
  now
});
const FAKE = [8800, 9200, 8500, 9000, 9600, 8900];
const fakeHash = i => `${(i + 1).toString(16).padStart(8, '0')}${'0'.repeat(56)}`;
const seed = (n, { mineToday = false, hideFirst = false } = {}) => {
  dayOffset = 0;
  db.rows.splice(0, db.rows.length);
  db.hidden.splice(0, db.hidden.length);
  const yesterdayIso = new Date(Date.now() - 2 * DAY_MS).toISOString();
  for (let i = 0; i < n; i++) {
    db.rows.push({
      account_hash: fakeHash(i),
      card_id: CARD,
      condition: 'NM',
      amount_twd: FAKE[i],
      traded_on: taipeiDay(Date.now(), i * 6 + 2),
      updated_at: yesterdayIso
    });
  }
  if (mineToday) {
    db.rows.push({
      account_hash: ME_HASH,
      card_id: CARD,
      condition: 'NM',
      amount_twd: 9400,
      traded_on: taipeiDay(Date.now(), 0),
      updated_at: new Date(Date.now()).toISOString()
    });
  }
  if (hideFirst && db.rows.length) {
    db.hidden.push({
      account_hash: db.rows[0].account_hash,
      card_id: CARD,
      condition: 'NM',
      hidden_at: new Date(Date.now()).toISOString(),
      reason: '示範隱藏'
    });
  }
};
const readBody = async req => { let text = ''; for await (const chunk of req) text += chunk; return JSON.parse(text); };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    if (url.pathname === '/demo' && !url.search) {
      const link = (qs, label) => `<li><a href="/demo?${qs}">${label}</a></li>`;
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
        `<!doctype html><meta name="viewport" content="width=device-width"><title>玩家回報預覽</title><h1>玩家回報預覽（假資料）</h1><ul>` +
        link('n=0&login=0', '別人已回報 0 筆，我未登入') +
        link('n=2&login=1&mineToday=1', '送出當天：別人昨天已有 2 筆，我今天送出 1 筆（待明天計入）') +
        link('n=2&login=1&mineToday=1&day=1', '隔天計入後：跨日 00:00 後滿 3 筆顯示區間') +
        link('n=3&login=1&hideFirst=1', '隱藏一筆後：原本 3 筆區間，隱藏 1 筆後立即退回 2 筆') +
        link('n=5&login=1', '別人已回報 5 筆（中位數主價格），我已登入') +
        `</ul>`
      );
    }
    if (url.pathname === '/demo') {
      seed(Number(url.searchParams.get('n')) || 0, {
        mineToday: url.searchParams.get('mineToday') === '1',
        hideFirst: url.searchParams.get('hideFirst') === '1'
      });
      dayOffset = Number(url.searchParams.get('day')) || 0;
      const auth = JSON.stringify({ accessToken: TOKEN, refreshToken: TOKEN, expiresAt: 4102444800, email: 'demo@example.com' });
      return res.writeHead(200, { 'content-type': 'text/html' }).end(`<script>${url.searchParams.get('login') === '1' ? `localStorage.setItem('cardscope-auth',${JSON.stringify(auth)})` : "localStorage.removeItem('cardscope-auth')"};location.replace('/?card=${CARD}')</script>`);
    }
    if (url.pathname === '/demo/clock' && req.method === 'POST') {
      dayOffset = Number(url.searchParams.get('days')) || 0;
      return json(200, { ok: true, dayOffset, taipeiDay: taipeiDay(now()) });
    }
    if (url.pathname === '/demo/moderate' && req.method === 'POST') {
      const body = await readBody(req);
      const reply = await runModerationCli(body.args || ['list'], { supabaseFetch: db.supabaseFetch, now });
      return json(200, reply);
    }
    if (url.pathname === '/api/auth/config') return json(200, { data: { url: null, googleClientId: null } });
    if (url.pathname === '/api/price-reports' && req.method === 'GET') {
      const reply = await api.read({ cardId: url.searchParams.get('card'), authorizationHeader: req.headers.authorization });
      return json(reply.status, reply.body);
    }
    if (/^\/api\/price-reports(\/delete)?$/.test(url.pathname) && req.method === 'POST') {
      const reply = await api.write({ action: url.pathname.endsWith('delete') ? 'delete' : 'save', authorizationHeader: req.headers.authorization, readBody: () => readBody(req) });
      return json(reply.status, reply.body);
    }
    const upstream = await fetch(`http://127.0.0.1:${port + 1}${req.url}`, { method: req.method, headers: { accept: req.headers.accept || '*/*', ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}) }, ...(req.method === 'POST' ? { body: JSON.stringify(await readBody(req)) } : {}) });
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'text/plain' }).end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) { json(502, { error: String(error) }); }
}).listen(port, '127.0.0.1', () => console.log(`玩家回報預覽：http://127.0.0.1:${port}/demo`));
