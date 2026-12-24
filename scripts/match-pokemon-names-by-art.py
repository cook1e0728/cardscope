#!/usr/bin/env python3
"""Match Pokemon Trainer/Energy cards across JP/EN/TW by artwork dHash.

Reads read-only card lists via `node scripts/run-sql.mjs --read-only`,
downloads card images into a local cache (outside the repo), computes
256-bit artwork dHashes, matches missing-zh targets against official-zh
donors, and aggregates consistent name mappings.

Usage examples:
  python scripts/match-pokemon-names-by-art.py --self-test
  python scripts/match-pokemon-names-by-art.py --calibrate --limit 200
  python scripts/match-pokemon-names-by-art.py --limit 150
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import random
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
RUN_SQL_SCRIPT = REPO_ROOT / "scripts" / "run-sql.mjs"
DICT_PATH = REPO_ROOT / "data" / "pokemon-trainer-names-zh.json"
DEFAULT_OUT_DIR = REPO_ROOT / "docs" / "evidence" / "pokemon-art-match-20261204"
DEFAULT_CACHE_DIR = Path(tempfile.gettempdir()) / "cardscope-art-cache"

USER_AGENT = "CardScope-art-match/1.0"
CROP_BOX = (0.08, 0.10, 0.92, 0.50)
DHASH_SIZE = 16
DEFAULT_MAX_D1 = 24
DEFAULT_MIN_MARGIN = 30
MAX_PER_HOST_CONCURRENCY = 2
MIN_HOST_INTERVAL_SEC = 0.5
REQUEST_TIMEOUT_SEC = 20
ART_MATCH_NOTE_SNIPPET = (
    "art-match:<target>~<donor>:<d1> = 256-bit artwork dHash match against "
    "an official Chinese-named card within distance and margin thresholds."
)

# 256-entry popcount lookup table for fast uint8 XOR Hamming distance.
_POPCOUNT_LUT = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint16)


@dataclass(frozen=True)
class CardRecord:
    card_id: str
    side: str  # 'ja', 'en', or 'donor'
    key: str  # name_ja / name_en / name_zh
    image_url: str
    donor_group: str = ""  # 'tw' or 'jp' for donors


def pokemontcg_image_url(provider_id: str) -> str | None:
    """Split provider_id on the first '-' to build the images.pokemontcg.io URL."""
    if not provider_id or "-" not in provider_id:
        return None
    set_id, number = provider_id.split("-", 1)
    set_id = set_id.strip()
    number = number.strip()
    if not set_id or not number:
        return None
    return f"https://images.pokemontcg.io/{set_id}/{number}.png"


def compute_dhash_from_image(
    img: Image.Image,
    box: tuple[float, float, float, float] = CROP_BOX,
    size: int = DHASH_SIZE,
) -> np.ndarray:
    """Compute a 256-bit dHash (packed as 32 uint8 bytes) from a PIL Image.

    Palette images ('P'/'PA') are converted to RGBA first before converting to 'L'
    so transparency is handled cleanly without Pillow warnings.
    """
    if img.mode in ("P", "PA", "LA", "RGBA"):
        gray = img.convert("RGBA").convert("L")
    else:
        gray = img.convert("L")
    w, h = gray.size
    left = int(box[0] * w)
    top = int(box[1] * h)
    right = max(left + 1, int(box[2] * w))
    bottom = max(top + 1, int(box[3] * h))
    cropped = gray.crop((left, top, right, bottom)).resize(
        (size + 1, size), Image.Resampling.LANCZOS
    )
    arr = np.asarray(cropped, dtype=np.int16)
    bits = (arr[:, 1:] > arr[:, :-1]).reshape(-1)
    return np.packbits(bits.astype(np.uint8))


def compute_dhash_from_file(path: Path) -> np.ndarray:
    with Image.open(path) as img:
        return compute_dhash_from_image(img)


def hamming_distance_matrix(
    hashes_a: np.ndarray, hashes_b: np.ndarray
) -> np.ndarray:
    """Compute pairwise Hamming distances between (N, 32) and (M, 32) packed hashes."""
    if hashes_a.size == 0 or hashes_b.size == 0:
        return np.zeros((len(hashes_a), len(hashes_b)), dtype=np.uint16)
    # Process in chunks to keep peak memory small even for thousands x thousands.
    n = hashes_a.shape[0]
    m = hashes_b.shape[0]
    out = np.empty((n, m), dtype=np.uint16)
    chunk = 256
    for start in range(0, n, chunk):
        end = min(start + chunk, n)
        xor = np.bitwise_xor(hashes_a[start:end, None, :], hashes_b[None, :, :])
        out[start:end] = _POPCOUNT_LUT[xor].sum(axis=2, dtype=np.uint16)
    return out


def match_targets(
    targets: list[dict[str, Any]],
    target_hashes: np.ndarray,
    donors: list[dict[str, Any]],
    donor_hashes: np.ndarray,
    max_d1: int = DEFAULT_MAX_D1,
    min_margin: int = DEFAULT_MIN_MARGIN,
) -> list[dict[str, Any]]:
    """Find best donor (d1) and best different-zh donor (d2) for each target.

    Returns accepted matches:
      [{side, key, target, donor, zh, d1, d2}]
    """
    if not targets or not donors:
        return []

    dist_matrix = hamming_distance_matrix(target_hashes, donor_hashes)
    donor_zhs = [d["zh"] for d in donors]
    donor_ids = [d["id"] for d in donors]

    # Map each unique zh to an integer index for fast masked min.
    unique_zhs: dict[str, int] = {}
    donor_zh_idx = np.empty(len(donors), dtype=np.int32)
    for idx, zh in enumerate(donor_zhs):
        if zh not in unique_zhs:
            unique_zhs[zh] = len(unique_zhs)
        donor_zh_idx[idx] = unique_zhs[zh]

    accepted: list[dict[str, Any]] = []
    for i, target in enumerate(targets):
        row = dist_matrix[i]
        best_idx = int(np.argmin(row))
        d1 = int(row[best_idx])
        if d1 > max_d1:
            continue

        best_zh_code = donor_zh_idx[best_idx]
        diff_mask = donor_zh_idx != best_zh_code
        if not np.any(diff_mask):
            continue
        d2 = int(row[diff_mask].min())
        if d2 - d1 < min_margin:
            continue

        accepted.append(
            {
                "side": target["side"],
                "key": target["key"],
                "target": target["id"],
                "donor": donor_ids[best_idx],
                "zh": donor_zhs[best_idx],
                "d1": d1,
                "d2": d2,
            }
        )
    return accepted


def aggregate_by_name(
    accepted_matches: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Group accepted matches by (side, key).

    Only keys where every accepted match agrees on the same zh enter `plan`.
    Disagreements go into `conflicts`.
    """
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for m in accepted_matches:
        grouped[(m["side"], m["key"])].append(m)

    plan: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []

    for (side, key) in sorted(grouped.keys()):
        items = sorted(grouped[(side, key)], key=lambda x: (x["d1"], x["target"], x["donor"]))
        zhs = sorted({x["zh"] for x in items})
        compact_matches = [
            {
                "target": x["target"],
                "donor": x["donor"],
                "d1": x["d1"],
                "d2": x["d2"],
            }
            for x in items
        ]
        if len(zhs) == 1:
            plan.append(
                {
                    "side": side,
                    "key": key,
                    "zh": zhs[0],
                    "matches": compact_matches,
                }
            )
        else:
            by_zh: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for x in items:
                by_zh[x["zh"]].append(
                    {
                        "target": x["target"],
                        "donor": x["donor"],
                        "d1": x["d1"],
                        "d2": x["d2"],
                    }
                )
            conflicts.append(
                {
                    "side": side,
                    "key": key,
                    "candidates": [
                        {"zh": zh, "count": len(by_zh[zh]), "matches": by_zh[zh]}
                        for zh in zhs
                    ],
                }
            )

    return plan, conflicts


def merge_into_dictionary(
    dict_data: dict[str, Any], plan: list[dict[str, Any]]
) -> tuple[dict[str, Any], dict[str, int]]:
    """Return an updated dictionary object with plan entries appended (no duplicates)."""
    updated = {
        "note": dict_data.get("note", ""),
        "en": list(dict_data.get("en", [])),
        "ja": list(dict_data.get("ja", [])),
    }
    for k, v in dict_data.items():
        if k not in updated:
            updated[k] = v

    existing_keys = {
        "en": {entry["en"] for entry in updated["en"]},
        "ja": {entry["ja"] for entry in updated["ja"]},
    }
    added = {"en": 0, "ja": 0, "skipped_existing": 0}

    for item in plan:
        side = item["side"]
        key = item["key"]
        if side not in ("en", "ja"):
            continue
        if key in existing_keys[side]:
            added["skipped_existing"] += 1
            continue
        evidence = [
            f"art-match:{m['target']}~{m['donor']}:{m['d1']}"
            for m in item["matches"][:3]
        ]
        updated[side].append(
            {
                side: key,
                "zh": item["zh"],
                "basis": evidence,
            }
        )
        existing_keys[side].add(key)
        added[side] += 1

    if added["en"] > 0 or added["ja"] > 0:
        note = updated.get("note", "").rstrip()
        if "art-match:" not in note:
            updated["note"] = (note + " " + ART_MATCH_NOTE_SNIPPET).strip()

    return updated, added


def summarize_distances(distances: list[int] | np.ndarray) -> dict[str, Any]:
    arr = np.asarray(distances, dtype=np.float64)
    if arr.size == 0:
        return {"count": 0, "min": None, "p50": None, "p95": None, "p99": None, "max": None}
    return {
        "count": int(arr.size),
        "min": int(np.min(arr)),
        "p50": round(float(np.percentile(arr, 50)), 2),
        "p95": round(float(np.percentile(arr, 95)), 2),
        "p99": round(float(np.percentile(arr, 99)), 2),
        "max": int(np.max(arr)),
    }


def run_sql_readonly(query: str) -> list[dict[str, Any]]:
    """Run a read-only SQL query via `node scripts/run-sql.mjs --read-only`."""
    proc = subprocess.run(
        ["node", str(RUN_SQL_SCRIPT), "--read-only", "-e", query],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"run-sql.mjs failed (code {proc.returncode}): {proc.stderr.strip() or proc.stdout.strip()}"
        )
    return json.loads(proc.stdout)


def load_existing_dict_keys(dict_path: Path) -> dict[str, set[str]]:
    if not dict_path.exists():
        return {"en": set(), "ja": set()}
    data = json.loads(dict_path.read_text(encoding="utf-8"))
    return {
        "en": {e["en"] for e in data.get("en", [])},
        "ja": {e["ja"] for e in data.get("ja", [])},
    }


def fetch_jp_targets() -> list[CardRecord]:
    sql = """
    with _t as (select set_config('statement_timeout', '30s', true))
    select distinct on (c.id)
      c.id,
      btrim(c.name_ja) as name_ja,
      btrim(ci.image_url) as image_url
    from public.tcg_cards c
    join public.tcg_series s on s.id = c.series_id
    join public.card_images ci on ci.card_id = c.id
    where c.game_id = 'pokemon'
      and s.region = 'JP'
      and nullif(btrim(c.name_zh), '') is null
      and nullif(btrim(c.name_ja), '') is not null
      and nullif(btrim(ci.image_url), '') is not null
    order by c.id, ci.is_primary desc nulls last, ci.id
    """
    rows = run_sql_readonly(sql)
    return [
        CardRecord(card_id=r["id"], side="ja", key=r["name_ja"], image_url=r["image_url"])
        for r in rows
    ]


def fetch_us_targets() -> list[CardRecord]:
    sql = """
    with _t as (select set_config('statement_timeout', '30s', true))
    select
      c.id,
      btrim(c.name_en) as name_en,
      btrim(c.provider_id) as provider_id
    from public.tcg_cards c
    where c.game_id = 'pokemon'
      and c.source = 'pokemontcg'
      and c.metadata->>'supertype' in ('Trainer', 'Energy')
      and nullif(btrim(c.name_zh), '') is null
      and nullif(btrim(c.name_en), '') is not null
      and nullif(btrim(c.provider_id), '') is not null
    order by c.id
    """
    rows = run_sql_readonly(sql)
    records: list[CardRecord] = []
    for r in rows:
        url = pokemontcg_image_url(r["provider_id"])
        if url:
            records.append(
                CardRecord(card_id=r["id"], side="en", key=r["name_en"], image_url=url)
            )
    return records


def fetch_donors() -> tuple[list[CardRecord], list[CardRecord]]:
    sql_tw = """
    with _t as (select set_config('statement_timeout', '30s', true)),
    used_zh as (
      select distinct btrim(name_zh) as name_zh
      from public.tcg_cards
      where game_id = 'pokemon'
        and nullif(btrim(name_zh), '') is not null
        and (nullif(btrim(name_ja), '') is not null or nullif(btrim(name_en), '') is not null)
    )
    select distinct on (c.id)
      c.id,
      btrim(c.name_zh) as name_zh,
      btrim(ci.image_url) as image_url
    from public.tcg_cards c
    join public.card_images ci on ci.card_id = c.id
    where c.game_id = 'pokemon'
      and (c.id like 'pokemon-official-tw-%' or c.id like 'pokemon-tcgdex-tw-%')
      and nullif(btrim(c.name_zh), '') is not null
      and nullif(btrim(ci.image_url), '') is not null
      and not exists (select 1 from used_zh u where u.name_zh = btrim(c.name_zh))
    order by c.id, ci.is_primary desc nulls last, ci.id
    """
    sql_jp = """
    with _t as (select set_config('statement_timeout', '30s', true))
    select distinct on (c.id)
      c.id,
      btrim(c.name_zh) as name_zh,
      btrim(ci.image_url) as image_url
    from public.tcg_cards c
    join public.tcg_series s on s.id = c.series_id
    join public.card_images ci on ci.card_id = c.id
    where c.game_id = 'pokemon'
      and s.region = 'JP'
      and (
        strpos(regexp_replace(ci.image_url, '^.*/', ''), '_T_') > 0
        or strpos(regexp_replace(ci.image_url, '^.*/', ''), '_E_') > 0
      )
      and nullif(btrim(c.name_zh), '') is not null
      and coalesce(c.metadata->>'nameZhBasis', '') <> 'derived-community'
      and btrim(c.name_zh) <> coalesce(btrim(c.name_ja), '')
    order by c.id, ci.is_primary desc nulls last, ci.id
    """
    tw_rows = run_sql_readonly(sql_tw)
    jp_rows = run_sql_readonly(sql_jp)
    tw_donors = [
        CardRecord(
            card_id=r["id"],
            side="donor",
            key=r["name_zh"],
            image_url=r["image_url"],
            donor_group="tw",
        )
        for r in tw_rows
    ]
    jp_donors = [
        CardRecord(
            card_id=r["id"],
            side="donor",
            key=r["name_zh"],
            image_url=r["image_url"],
            donor_group="jp",
        )
        for r in jp_rows
    ]
    return tw_donors, jp_donors


def fetch_calibration_pairs(limit: int = 200) -> list[dict[str, str]]:
    sql = """
    with _t as (select set_config('statement_timeout', '30s', true)),
    ja_img as (
      select distinct on (card_id) card_id, btrim(image_url) as image_url
      from public.card_images
      where nullif(btrim(image_url), '') is not null
      order by card_id, is_primary desc nulls last, id
    ),
    tw_img as (
      select distinct on (card_id) card_id, btrim(image_url) as image_url
      from public.card_images
      where nullif(btrim(image_url), '') is not null
      order by card_id, is_primary desc nulls last, id
    )
    select
      ja.id as ja_id,
      tw.id as tw_id,
      btrim(ja.name_zh) as name_zh,
      ji.image_url as ja_url,
      ti.image_url as tw_url
    from public.tcg_cards ja
    join public.tcg_cards tw
      on tw.id = regexp_replace(ja.id, '^pokemon-(official|tcgdex)-ja-', 'pokemon-tcgdex-tw-')
    join ja_img ji on ji.card_id = ja.id
    join tw_img ti on ti.card_id = tw.id
    where ja.game_id = 'pokemon'
      and ja.metadata->>'nameZhBasis' = 'tw-official-same-number'
      and btrim(ja.name_zh) = btrim(tw.name_zh)
    order by ja.id
    """
    rows = run_sql_readonly(sql)
    if limit and len(rows) > limit:
        rng = random.Random(42)
        rows = rng.sample(rows, limit)
    return rows


class RateLimitedDownloader:
    """Downloads URLs into a sha1-named cache with per-host rate/concurrency limits."""

    def __init__(
        self,
        cache_dir: Path,
        max_per_host: int = MAX_PER_HOST_CONCURRENCY,
        min_interval_sec: float = MIN_HOST_INTERVAL_SEC,
        user_agent: str = USER_AGENT,
        timeout_sec: int = REQUEST_TIMEOUT_SEC,
    ) -> None:
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.max_per_host = max_per_host
        self.min_interval_sec = min_interval_sec
        self.user_agent = user_agent
        self.timeout_sec = timeout_sec

        self._meta_lock = threading.Lock()
        self._host_semaphores: dict[str, threading.Semaphore] = {}
        self._host_rate_locks: dict[str, threading.Lock] = {}
        self._host_last_req: dict[str, float] = {}

        self.stats_lock = threading.Lock()
        self.cache_hits = 0
        self.downloaded = 0
        self.failed = 0
        self.failures: list[dict[str, str]] = []

    def cache_path(self, url: str) -> Path:
        digest = hashlib.sha1(url.encode("utf-8")).hexdigest()
        return self.cache_dir / digest

    def _get_host_controls(self, host: str) -> tuple[threading.Semaphore, threading.Lock]:
        with self._meta_lock:
            if host not in self._host_semaphores:
                self._host_semaphores[host] = threading.Semaphore(self.max_per_host)
                self._host_rate_locks[host] = threading.Lock()
                self._host_last_req[host] = 0.0
            return self._host_semaphores[host], self._host_rate_locks[host]

    def _wait_host_interval(self, host: str, rate_lock: threading.Lock) -> None:
        with rate_lock:
            now = time.monotonic()
            elapsed = now - self._host_last_req[host]
            if elapsed < self.min_interval_sec:
                time.sleep(self.min_interval_sec - elapsed)
            self._host_last_req[host] = time.monotonic()

    def fetch_one(self, url: str) -> Path | None:
        dest = self.cache_path(url)
        if dest.exists() and dest.stat().st_size > 0:
            with self.stats_lock:
                self.cache_hits += 1
            return dest

        host = urllib.parse.urlparse(url).netloc.lower()
        sem, rate_lock = self._get_host_controls(host)

        last_err = ""
        for attempt in range(2):
            with sem:
                self._wait_host_interval(host, rate_lock)
                req = urllib.request.Request(
                    url,
                    headers={"User-Agent": self.user_agent},
                )
                try:
                    with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
                        data = resp.read()
                    if not data:
                        raise ValueError("empty response body")
                    tmp_path = dest.with_suffix(f".tmp.{threading.get_ident()}")
                    tmp_path.write_bytes(data)
                    os.replace(tmp_path, dest)
                    with self.stats_lock:
                        self.downloaded += 1
                    return dest
                except Exception as exc:  # noqa: BLE001
                    last_err = f"{type(exc).__name__}: {exc}"
                    if attempt == 0:
                        time.sleep(0.5)

        with self.stats_lock:
            self.failed += 1
            if len(self.failures) < 50:
                self.failures.append({"url": url, "error": last_err})
        return None

    def fetch_all(self, urls: list[str], max_workers: int = 6) -> dict[str, Path]:
        unique_urls = list(dict.fromkeys(urls))
        results: dict[str, Path] = {}
        if not unique_urls:
            return results
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
            future_map = {pool.submit(self.fetch_one, u): u for u in unique_urls}
            for fut in concurrent.futures.as_completed(future_map):
                url = future_map[fut]
                path = fut.result()
                if path is not None:
                    results[url] = path
        return results


def hash_urls(url_to_path: dict[str, Path]) -> tuple[dict[str, np.ndarray], int]:
    hashes: dict[str, np.ndarray] = {}
    decode_errors = 0
    for url, path in url_to_path.items():
        try:
            hashes[url] = compute_dhash_from_file(path)
        except Exception:  # noqa: BLE001
            decode_errors += 1
    return hashes, decode_errors


def run_calibration(args: argparse.Namespace) -> dict[str, Any]:
    pair_limit = args.limit if args.limit else 200
    print(f"[calibrate] Fetching up to {pair_limit} known JP/TW pairs...", file=sys.stderr)
    pairs = fetch_calibration_pairs(limit=pair_limit)
    urls: list[str] = []
    for p in pairs:
        urls.append(p["ja_url"])
        urls.append(p["tw_url"])

    downloader = RateLimitedDownloader(Path(args.cache))
    t0 = time.monotonic()
    url_paths = downloader.fetch_all(urls)
    url_hashes, decode_errors = hash_urls(url_paths)
    elapsed = round(time.monotonic() - t0, 2)

    valid_pairs: list[tuple[dict[str, str], np.ndarray, np.ndarray]] = []
    same_dists: list[int] = []
    for p in pairs:
        h_ja = url_hashes.get(p["ja_url"])
        h_tw = url_hashes.get(p["tw_url"])
        if h_ja is not None and h_tw is not None:
            dist = int(_POPCOUNT_LUT[np.bitwise_xor(h_ja, h_tw)].sum())
            same_dists.append(dist)
            valid_pairs.append((p, h_ja, h_tw))

    # Sample 2,000 random cross pairs with different name_zh.
    rng = random.Random(42)
    diff_dists: list[int] = []
    n_valid = len(valid_pairs)
    if n_valid >= 2:
        attempts = 0
        max_attempts = 20000
        while len(diff_dists) < 2000 and attempts < max_attempts:
            attempts += 1
            i = rng.randrange(n_valid)
            j = rng.randrange(n_valid)
            if i == j:
                continue
            if valid_pairs[i][0]["name_zh"] == valid_pairs[j][0]["name_zh"]:
                continue
            h_ja = valid_pairs[i][1]
            h_tw = valid_pairs[j][2]
            diff_dists.append(int(_POPCOUNT_LUT[np.bitwise_xor(h_ja, h_tw)].sum()))

    cal_result = {
        "requested_pairs": len(pairs),
        "hashed_pairs": len(valid_pairs),
        "download": {
            "unique_urls": len(set(urls)),
            "cache_hits": downloader.cache_hits,
            "downloaded": downloader.downloaded,
            "failed": downloader.failed,
            "decode_errors": decode_errors,
            "elapsed_sec": elapsed,
        },
        "same_card": summarize_distances(same_dists),
        "different_card": summarize_distances(diff_dists),
    }

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    stats_path = out_dir / "stats.json"
    existing_stats: dict[str, Any] = {}
    if stats_path.exists():
        try:
            existing_stats = json.loads(stats_path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            existing_stats = {}
    existing_stats["calibration"] = cal_result
    stats_path.write_text(
        json.dumps(existing_stats, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps(cal_result, ensure_ascii=False, indent=2))
    return cal_result


def select_donors_with_limit(
    tw_donors: list[CardRecord], jp_donors: list[CardRecord], limit: int | None
) -> list[CardRecord]:
    if not limit:
        return tw_donors + jp_donors
    half_tw = min(len(tw_donors), limit // 2)
    rem_jp = min(len(jp_donors), limit - half_tw)
    # If JP had fewer than needed, top up from TW.
    extra_tw = min(len(tw_donors) - half_tw, limit - half_tw - rem_jp)
    return tw_donors[: half_tw + extra_tw] + jp_donors[:rem_jp]


def run_match_pipeline(args: argparse.Namespace) -> dict[str, Any]:
    dict_keys = load_existing_dict_keys(DICT_PATH)

    print("[match] Querying database...", file=sys.stderr)
    jp_all = fetch_jp_targets()
    us_all = fetch_us_targets()
    tw_donors_all, jp_donors_all = fetch_donors()

    jp_filtered = [c for c in jp_all if c.key not in dict_keys["ja"]]
    us_filtered = [c for c in us_all if c.key not in dict_keys["en"]]

    if args.limit:
        jp_targets = jp_filtered[: args.limit]
        us_targets = us_filtered[: args.limit]
        donors = select_donors_with_limit(tw_donors_all, jp_donors_all, args.limit)
    else:
        jp_targets = jp_filtered
        us_targets = us_filtered
        donors = tw_donors_all + jp_donors_all

    all_targets = jp_targets + us_targets
    urls = [c.image_url for c in all_targets] + [c.image_url for c in donors]

    print(
        f"[match] Downloading/hashing {len(set(urls))} unique images "
        f"(jp={len(jp_targets)}, us={len(us_targets)}, donors={len(donors)})...",
        file=sys.stderr,
    )
    downloader = RateLimitedDownloader(Path(args.cache))
    t0 = time.monotonic()
    url_paths = downloader.fetch_all(urls)
    url_hashes, decode_errors = hash_urls(url_paths)
    elapsed = round(time.monotonic() - t0, 2)

    hashed_targets: list[dict[str, Any]] = []
    target_hash_list: list[np.ndarray] = []
    for c in all_targets:
        h = url_hashes.get(c.image_url)
        if h is not None:
            hashed_targets.append({"id": c.card_id, "side": c.side, "key": c.key})
            target_hash_list.append(h)

    hashed_donors: list[dict[str, Any]] = []
    donor_hash_list: list[np.ndarray] = []
    for c in donors:
        h = url_hashes.get(c.image_url)
        if h is not None:
            hashed_donors.append({"id": c.card_id, "zh": c.key, "group": c.donor_group})
            donor_hash_list.append(h)

    target_arr = (
        np.vstack(target_hash_list) if target_hash_list else np.zeros((0, 32), dtype=np.uint8)
    )
    donor_arr = (
        np.vstack(donor_hash_list) if donor_hash_list else np.zeros((0, 32), dtype=np.uint8)
    )

    accepted = match_targets(
        hashed_targets,
        target_arr,
        hashed_donors,
        donor_arr,
        max_d1=args.max_d1,
        min_margin=args.min_margin,
    )
    plan, conflicts = aggregate_by_name(accepted)

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    stats_path = out_dir / "stats.json"
    existing_cal: Any = None
    if stats_path.exists():
        try:
            existing_cal = json.loads(stats_path.read_text(encoding="utf-8")).get("calibration")
        except Exception:  # noqa: BLE001
            existing_cal = None

    stats: dict[str, Any] = {
        "limit": args.limit,
        "thresholds": {
            "max_d1": args.max_d1,
            "min_margin": args.min_margin,
        },
        "counts": {
            "jp_targets_db": len(jp_all),
            "jp_targets_after_dict_filter": len(jp_filtered),
            "jp_targets_selected": len(jp_targets),
            "us_targets_db": len(us_all),
            "us_targets_after_dict_filter": len(us_filtered),
            "us_targets_selected": len(us_targets),
            "tw_donors_db": len(tw_donors_all),
            "jp_donors_db": len(jp_donors_all),
            "donors_selected": len(donors),
            "targets_hashed": len(hashed_targets),
            "donors_hashed": len(hashed_donors),
        },
        "download": {
            "unique_urls": len(set(urls)),
            "cache_hits": downloader.cache_hits,
            "downloaded": downloader.downloaded,
            "failed": downloader.failed,
            "decode_errors": decode_errors,
            "elapsed_sec": elapsed,
            "sample_failures": downloader.failures[:10],
        },
        "matching": {
            "accepted_card_matches": len(accepted),
            "accepted_ja_cards": sum(1 for m in accepted if m["side"] == "ja"),
            "accepted_en_cards": sum(1 for m in accepted if m["side"] == "en"),
            "plan_keys": len(plan),
            "plan_ja_keys": sum(1 for p in plan if p["side"] == "ja"),
            "plan_en_keys": sum(1 for p in plan if p["side"] == "en"),
            "conflict_keys": len(conflicts),
        },
    }
    if existing_cal is not None:
        stats["calibration"] = existing_cal

    (out_dir / "plan.json").write_text(
        json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (out_dir / "conflicts.json").write_text(
        json.dumps(conflicts, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    stats_path.write_text(
        json.dumps(stats, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    if args.write_dict:
        dict_data = json.loads(DICT_PATH.read_text(encoding="utf-8"))
        updated_dict, added = merge_into_dictionary(dict_data, plan)
        DICT_PATH.write_text(
            json.dumps(updated_dict, ensure_ascii=False, indent=1) + "\n",
            encoding="utf-8",
            newline="\n",  # keep the repo's LF; Windows would write CRLF
        )
        stats["write_dict"] = added
        stats_path.write_text(
            json.dumps(stats, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )

    print(json.dumps(stats, ensure_ascii=False, indent=2))
    return stats


def run_self_test() -> None:
    """Offline unit tests for pure functions using synthetic arrays/images."""
    # 1. pokemontcg_image_url
    assert pokemontcg_image_url("bw1-94") == "https://images.pokemontcg.io/bw1/94.png"
    assert (
        pokemontcg_image_url("cel25c-76_A")
        == "https://images.pokemontcg.io/cel25c/76_A.png"
    )
    assert (
        pokemontcg_image_url("smp-SM108")
        == "https://images.pokemontcg.io/smp/SM108.png"
    )
    assert pokemontcg_image_url("swsh1-1-a") == "https://images.pokemontcg.io/swsh1/1-a.png"
    assert pokemontcg_image_url("invalid") is None

    # 2. compute_dhash_from_image on synthetic RGB, slightly brightened copy, palette PNG, and inverted image
    rng = np.random.default_rng(123)
    base_arr = rng.integers(30, 225, size=(120, 90, 3), dtype=np.uint8)
    img_rgb = Image.fromarray(base_arr, mode="RGB")
    img_bright = Image.fromarray(np.clip(base_arr.astype(np.int16) + 10, 0, 255).astype(np.uint8), mode="RGB")
    img_inv = Image.fromarray(255 - base_arr, mode="RGB")
    img_palette = img_rgb.convert("P", palette=Image.Palette.ADAPTIVE, colors=64)
    img_palette.info["transparency"] = 0

    h_rgb = compute_dhash_from_image(img_rgb)
    h_bright = compute_dhash_from_image(img_bright)
    h_inv = compute_dhash_from_image(img_inv)
    h_pal = compute_dhash_from_image(img_palette)

    assert h_rgb.shape == (32,) and h_rgb.dtype == np.uint8
    d_self = int(hamming_distance_matrix(h_rgb[None, :], h_rgb[None, :])[0, 0])
    d_bright = int(hamming_distance_matrix(h_rgb[None, :], h_bright[None, :])[0, 0])
    d_inv = int(hamming_distance_matrix(h_rgb[None, :], h_inv[None, :])[0, 0])
    d_pal = int(hamming_distance_matrix(h_rgb[None, :], h_pal[None, :])[0, 0])
    assert d_self == 0, f"expected 0, got {d_self}"
    assert d_bright <= 10, f"expected small distance for brightness shift, got {d_bright}"
    assert d_inv >= 200, f"expected large distance for inverted image, got {d_inv}"
    assert d_pal <= 40, f"expected palette image to stay close, got {d_pal}"

    # 3. match_targets thresholds and same-zh d2 skipping
    def bits_to_hash(bit_indices: list[int]) -> np.ndarray:
        bits = np.zeros(256, dtype=np.uint8)
        for idx in bit_indices:
            bits[idx] = 1
        return np.packbits(bits)

    h0 = bits_to_hash([])
    h_near_5 = bits_to_hash(list(range(5)))
    h_near_10 = bits_to_hash(list(range(10)))
    h_far_60 = bits_to_hash(list(range(60)))
    h_margin_fail = bits_to_hash(list(range(21)))  # d1=11 to tw-1b, d2=39 to tw-2 -> margin=28 < 30
    h_d1_fail = bits_to_hash(list(range(100, 125)))  # d1=25 to tw-1 -> d1 > 24

    donors = [
        {"id": "tw-1", "zh": "博士的研究"},
        {"id": "tw-1b", "zh": "博士的研究"},  # same zh at distance 10, must NOT become d2
        {"id": "tw-2", "zh": "老大的指令"},
    ]
    donor_hashes = np.vstack([h0, h_near_10, h_far_60])

    targets = [
        {"id": "ja-ok", "side": "ja", "key": "博士の研究"},
        {"id": "ja-margin-fail", "side": "ja", "key": "微妙なカード"},
        {"id": "ja-d1-fail", "side": "ja", "key": "遠いカード"},
        {"id": "en-ok", "side": "en", "key": "Boss's Orders"},
    ]
    target_hashes = np.vstack([h_near_5, h_margin_fail, h_d1_fail, h_far_60])

    accepted = match_targets(targets, target_hashes, donors, donor_hashes, max_d1=24, min_margin=30)
    assert len(accepted) == 2, f"expected 2 accepted, got {accepted}"
    assert accepted[0]["target"] == "ja-ok" and accepted[0]["d1"] == 5 and accepted[0]["d2"] == 55
    assert accepted[1]["target"] == "en-ok" and accepted[1]["zh"] == "老大的指令" and accepted[1]["d1"] == 0 and accepted[1]["d2"] == 50

    # 4. aggregate_by_name: consistent vs conflict
    plan, conflicts = aggregate_by_name(
        [
            {"side": "ja", "key": "博士の研究", "target": "ja-1", "donor": "tw-1", "zh": "博士的研究", "d1": 5, "d2": 80},
            {"side": "ja", "key": "博士の研究", "target": "ja-2", "donor": "tw-2", "zh": "博士的研究", "d1": 2, "d2": 90},
            {"side": "en", "key": "Ambiguous", "target": "us-1", "donor": "tw-1", "zh": "甲", "d1": 4, "d2": 70},
            {"side": "en", "key": "Ambiguous", "target": "us-2", "donor": "tw-2", "zh": "乙", "d1": 6, "d2": 75},
        ]
    )
    assert len(plan) == 1 and plan[0]["key"] == "博士の研究" and plan[0]["zh"] == "博士的研究"
    assert [m["d1"] for m in plan[0]["matches"]] == [2, 5]
    assert len(conflicts) == 1 and conflicts[0]["key"] == "Ambiguous"

    # 5. merge_into_dictionary: basis capped at 3, no duplicate keys, note updated once
    sample_dict = {"note": "Base note.", "en": [{"en": "Existing", "zh": "既有", "basis": ["x"]}], "ja": []}
    plan_for_dict = [
        {"side": "en", "key": "Existing", "zh": "重複", "matches": [{"target": "t0", "donor": "d0", "d1": 1, "d2": 90}]},
        {
            "side": "ja",
            "key": "博士の研究",
            "zh": "博士的研究",
            "matches": [
                {"target": f"t{i}", "donor": f"d{i}", "d1": i, "d2": 90} for i in range(5)
            ],
        },
    ]
    merged, added = merge_into_dictionary(sample_dict, plan_for_dict)
    assert added == {"en": 0, "ja": 1, "skipped_existing": 1}
    assert len(merged["ja"]) == 1
    assert merged["ja"][0]["basis"] == ["art-match:t0~d0:0", "art-match:t1~d1:1", "art-match:t2~d2:2"]
    assert "art-match:" in merged["note"]
    merged_again, added_again = merge_into_dictionary(merged, plan_for_dict)
    assert added_again == {"en": 0, "ja": 0, "skipped_existing": 2}
    assert merged_again["note"].count("art-match:") == 1

    print("SELF_TEST_OK")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Match Pokemon Trainer/Energy cards by artwork dHash."
    )
    parser.add_argument(
        "--cache",
        default=str(DEFAULT_CACHE_DIR),
        help=f"Image cache directory (default: {DEFAULT_CACHE_DIR})",
    )
    parser.add_argument(
        "--out",
        default=str(DEFAULT_OUT_DIR),
        help=f"Output directory for plan/conflicts/stats (default: {DEFAULT_OUT_DIR})",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Max cards per group for small-sample testing (or max pairs for --calibrate).",
    )
    parser.add_argument(
        "--max-d1",
        type=int,
        default=DEFAULT_MAX_D1,
        help=f"Max nearest-neighbor dHash distance d1 (default: {DEFAULT_MAX_D1})",
    )
    parser.add_argument(
        "--min-margin",
        type=int,
        default=DEFAULT_MIN_MARGIN,
        help=f"Min margin (d2 - d1) against nearest different-zh donor (default: {DEFAULT_MIN_MARGIN})",
    )
    parser.add_argument(
        "--calibrate",
        action="store_true",
        help="Run known JP/TW same-card vs random different-card distance calibration.",
    )
    parser.add_argument(
        "--write-dict",
        action="store_true",
        help="Append accepted plan keys into data/pokemon-trainer-names-zh.json.",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run offline self-tests for pure functions and exit.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.self_test:
        run_self_test()
        return 0
    if args.calibrate:
        run_calibration(args)
        return 0
    run_match_pipeline(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
