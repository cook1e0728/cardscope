// 玩家回報成交價（ADR 0077）的本機預覽：畫面用這個 checkout，卡片資料唯讀轉自正式站，回報只存在記憶體，關掉就沒了。
// 用法：node scripts/demos/player-price-preview.mjs [port]，再開 http://127.0.0.1:4310/demo
import { createServer } from 'node:http';
import { createPriceReports, taipeiDay } from '../../providers/price-reports.mjs';
import { memoryReports } from '../../test/helpers/price-reports-db.mjs';

const port = Number(process.argv[2] || 4310), CARD = 'pokemon-official-tw-m2a-240', TOKEN = 'demo-token-local-only';
process.argv[2] = String(port + 1);
await import('../preview-proxy.mjs');

const db = memoryReports();
const api = createPriceReports({
  getEnv: () => ({ SUPABASE2_URL: 'memory', SUPABASE2_SERVICE_KEY: 'memory', SUPABASE2_ANON_KEY: 'memory' }),
  supabaseFetch: db.supabaseFetch,
  accountKey: async (env, token) => (token === TOKEN ? 'me' : '')
});
const FAKE = [8800, 9200, 8500, 9000, 9600, 8900];
const seed = n => db.rows.splice(0, db.rows.length, ...FAKE.slice(0, n).map((amount_twd, i) => ({ account_hash: `fake-${i}`, card_id: CARD, condition: 'NM', amount_twd, traded_on: taipeiDay(Date.now(), i * 6 + 1), updated_at: new Date().toISOString() })));
const readBody = async req => { let text = ''; for await (const chunk of req) text += chunk; return JSON.parse(text); };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost'), json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    if (url.pathname === '/demo' && !url.search) {
      const link = (n, login) => `<li><a href="/demo?n=${n}&login=${login}">別人已回報 ${n} 筆，我${login ? '已登入' : '未登入'}</a></li>`;
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><title>玩家回報預覽</title><h1>玩家回報預覽（假資料）</h1><ul>${link(0, 0)}${[0, 2, 3, 4, 5].map(n => link(n, 1)).join('')}</ul>`);
    }
    if (url.pathname === '/demo') {
      seed(Number(url.searchParams.get('n')) || 0);
      const auth = JSON.stringify({ accessToken: TOKEN, refreshToken: TOKEN, expiresAt: 4102444800, email: 'demo@example.com' });
      return res.writeHead(200, { 'content-type': 'text/html' }).end(`<script>${url.searchParams.get('login') === '1' ? `localStorage.setItem('cardscope-auth',${JSON.stringify(auth)})` : "localStorage.removeItem('cardscope-auth')"};location.replace('/?card=${CARD}')</script>`);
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
