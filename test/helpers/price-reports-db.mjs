// 記憶體版的 user_price_reports＋user_price_report_hidden＋tcg_printings，行為照 supabase/ip2/20261224200000_user_price_reports.sql。
// 測試與本機預覽（scripts/demos/player-price-preview.mjs）共用，不連任何真的資料庫。
export function memoryReports(rows = [], hidden = []) {
  const pkOf = {
    '/user_price_reports': ['account_hash', 'card_id', 'condition'],
    '/user_price_report_hidden': ['account_hash', 'card_id']
  };
  const tables = { '/user_price_reports': rows, '/user_price_report_hidden': hidden };
  return {
    rows,
    hidden,
    async supabaseFetch(path, { method = 'GET', body, db } = {}) {
      const url = new URL(path, 'http://memory');
      if (url.pathname === '/tcg_printings' && db === 'main') return url.searchParams.get('card_id').startsWith('eq.pokemon-official-tw-') ? [{}] : [];
      const table = db === 'ip2' ? tables[url.pathname] : null;
      if (!table) throw new Error(`unexpected ${db}${path}`);
      if (method === 'POST') {
        const pk = pkOf[url.pathname];
        const row = JSON.parse(body), at = table.findIndex(item => pk.every(key => item[key] === row[key]));
        if (at < 0) table.push(row); else table[at] = { ...table[at], ...row };
        return null;
      }
      const tests = { eq: (a, b) => a === b, gt: (a, b) => a > b, gte: (a, b) => a >= b, lt: (a, b) => a < b, lte: (a, b) => a <= b };
      const hit = row => [...url.searchParams].every(([key, value]) => {
        const [, op, want] = /^(\w+)\.(.*)$/.exec(value) || [];
        return !(key in row) || !tests[op] || tests[op](row[key], want);
      });
      if (method === 'DELETE') { table.splice(0, table.length, ...table.filter(row => !hit(row))); return null; }
      let out = table.filter(hit);
      const order = url.searchParams.get('order');
      if (order) {
        const [col, dir] = order.split('.');
        out = [...out].sort((a, b) => (dir === 'desc' ? -1 : 1) * String(a[col] ?? '').localeCompare(String(b[col] ?? '')));
      }
      return out.slice(0, Number(url.searchParams.get('limit')) || undefined);
    }
  };
}
