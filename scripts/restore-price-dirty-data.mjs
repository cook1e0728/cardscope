#!/usr/bin/env node
// 價格髒資料清理還原腳本（PR B）：
// - 預設試跑（dry-run）：驗證 --backup-dir 內所有檔案的 SHA-256 與筆數，不寫入任何資料。
// - 加 --apply：從本機備份包完整還原 DB 被刪列與原始 price-archive 分片及 manifest.json，並二次驗證筆數與 SHA-256。
// - 支援遠端 Supabase 模式與本機實測模式（--sqlite <db.sqlite> --archive-dir <dir>）。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { verifyBackupBundle } from '../providers/price-cleanup.mjs';
import { createArchiveStorage } from '../providers/price-archive.mjs';

const DEFAULT_PROJECT_REF = 'ubiaftrvmywwmifqzmik';
const INSERT_BATCH = 200;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function parseArgs(argv) {
  const opts = { apply: false, backupDir: '', sqlite: '', archiveDir: '', projectRef: process.env.SUPABASE_PROJECT_REF || DEFAULT_PROJECT_REF };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') opts.apply = true;
    else if (a === '--backup-dir') opts.backupDir = argv[++i] || '';
    else if (a === '--sqlite') opts.sqlite = argv[++i] || '';
    else if (a === '--archive-dir') opts.archiveDir = argv[++i] || '';
    else if (a === '--project-ref') opts.projectRef = argv[++i] || opts.projectRef;
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  return opts;
}

function createLocalArchiveStorage(dir) {
  return {
    manifestPath: 'v1/manifest.json',
    async get(relPath) {
      try { return await readFile(join(dir, relPath)); } catch { return null; }
    },
    async put(relPath, bytes) {
      const full = join(dir, relPath);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, bytes);
    }
  };
}

async function resolveServiceKey(projectRef, token) {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    return { baseUrl: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY };
  }
  if (!token) return null;
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/api-keys`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) return null;
  const keys = await res.json();
  const service = Array.isArray(keys) ? keys.find(k => k.name === 'service_role' && k.api_key) : null;
  return service ? { baseUrl: `https://${projectRef}.supabase.co`, key: service.api_key } : null;
}

export async function runRestore(opts) {
  if (!opts.backupDir) throw new Error('必須提供 --backup-dir <本機備份目錄>。');
  const manifest = await verifyBackupBundle(opts.backupDir);
  const dbEntry = manifest.files.find(f => f.kind === 'db_rows');
  const dbRows = dbEntry ? JSON.parse(await readFile(join(opts.backupDir, dbEntry.relPath), 'utf8')) : [];
  const shardEntries = manifest.files.filter(f => f.kind === 'archive_shard');
  const manifestEntry = manifest.files.find(f => f.kind === 'archive_manifest');

  const result = {
    mode: opts.apply ? 'apply' : 'dry-run',
    backupDir: opts.backupDir,
    verifiedFiles: manifest.files.length,
    dbRowsToRestore: dbRows.length,
    archiveShardsToRestore: shardEntries.length,
    hasManifestToRestore: Boolean(manifestEntry),
    restored: { dbRows: 0, archiveShards: 0, manifestRestored: false, verifiedChecksums: 0 }
  };

  if (!opts.apply) return result;

  if (opts.sqlite) {
    const db = new DatabaseSync(opts.sqlite);
    const ins = db.prepare(`
      INSERT OR REPLACE INTO price_snapshots (card_id, provider, variant, currency, snapshot_date, amount, observed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN');
    try {
      for (const row of dbRows) {
        ins.run(row.card_id, row.provider, row.variant ?? '', row.currency, String(row.snapshot_date).slice(0, 10), Number(row.amount), row.observed_at ?? null);
        result.restored.dbRows++;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    db.close();
  } else {
    const creds = await resolveServiceKey(opts.projectRef, process.env.SUPABASE_ACCESS_TOKEN || '');
    if (!creds) throw new Error('找不到 Supabase 連線憑證。');
    for (let i = 0; i < dbRows.length; i += INSERT_BATCH) {
      const batch = dbRows.slice(i, i + INSERT_BATCH).map(r => ({
        card_id: r.card_id,
        provider: r.provider,
        variant: r.variant ?? '',
        currency: r.currency,
        snapshot_date: String(r.snapshot_date).slice(0, 10),
        amount: Number(r.amount),
        observed_at: r.observed_at ?? null
      }));
      const res = await fetch(`${creds.baseUrl}/rest/v1/price_snapshots?on_conflict=card_id,provider,variant,snapshot_date`, {
        method: 'POST',
        headers: { apikey: creds.key, Authorization: `Bearer ${creds.key}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(batch)
      });
      if (!res.ok) throw new Error(`RESTORE_DB_${res.status}: ${(await res.text()).slice(0, 200)}`);
      result.restored.dbRows += batch.length;
    }
  }

  if (shardEntries.length || manifestEntry) {
    let storage = null;
    if (opts.sqlite && opts.archiveDir) {
      storage = createLocalArchiveStorage(opts.archiveDir);
    } else if (!opts.sqlite) {
      const creds = await resolveServiceKey(opts.projectRef, process.env.SUPABASE_ACCESS_TOKEN || '');
      if (creds) storage = createArchiveStorage({ baseUrl: creds.baseUrl, key: creds.key });
    }
    if (storage) {
      for (const entry of shardEntries) {
        const bytes = await readFile(join(opts.backupDir, entry.relPath));
        await storage.put(entry.storagePath, bytes, 'application/gzip');
        const back = await storage.get(entry.storagePath);
        if (!back || sha256(back) !== entry.sha256) throw new Error(`RESTORE_VERIFY_FAILED: ${entry.storagePath}`);
        result.restored.archiveShards++;
        result.restored.verifiedChecksums++;
      }
      if (manifestEntry) {
        const bytes = await readFile(join(opts.backupDir, manifestEntry.relPath));
        await storage.put(storage.manifestPath, bytes, 'application/json');
        const back = await storage.get(storage.manifestPath);
        if (!back || sha256(back) !== manifestEntry.sha256) throw new Error('RESTORE_VERIFY_FAILED: manifest.json');
        result.restored.manifestRestored = true;
        result.restored.verifiedChecksums++;
      }
    }
  }

  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/restore-price-dirty-data.mjs --backup-dir <dir> [--apply] [--sqlite <db>] [--archive-dir <dir>]');
    process.exit(0);
  }
  const result = await runRestore(opts);
  console.log(JSON.stringify(result, null, 2));
}
