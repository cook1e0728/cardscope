// 記憶體版的 user_price_reports＋tcg_printings，行為照 supabase/ip2/20261224200000_user_price_reports.sql：主鍵相同就取代。
// 測試與本機預覽（scripts/demos/player-price-preview.mjs）共用，不連任何真的資料庫。
export function memoryReports(rows = []) {
  const same = (a, b) => ['account_hash', 'card_id', 'condition'].every(key => a[key] === b[key]);
  return {
    rows,
    async supabaseFetch(path, { method = 'GET', body, db } = {}) {
      const url = new URL(path, 'http://memory');
      if (url.pathname === '/tcg_printings' && db === 'main') return url.searchParams.get('card_id').startsWith('eq.pokemon-official-tw-') ? [{}] : [];
      if (url.pathname !== '/user_price_reports' || db !== 'ip2') throw new Error(`unexpected ${db}${path}`);
      if (method === 'POST') {
        const row = JSON.parse(body), at = rows.findIndex(item => same(item, row));
        if (at < 0) rows.push(row); else rows[at] = row;
        return null;
      }
      const tests = { eq: (a, b) => a === b, gt: (a, b) => a > b, gte: (a, b) => a >= b };
      const hit = row => [...url.searchParams].every(([key, value]) => {
        const [, op, want] = /^(\w+)\.(.*)$/.exec(value) || [];
        return !(key in row) || tests[op](row[key], want);
      });
      if (method === 'DELETE') { rows.splice(0, rows.length, ...rows.filter(row => !hit(row))); return null; }
      return rows.filter(hit).slice(0, Number(url.searchParams.get('limit')) || undefined);
    }
  };
}
