import type { GlobalStatsSyncResponse, RawGlobalStatsDataset } from '../../src/types/game';

const MIRRORS: Array<{ name: string; baseUrl: string }> = [
  {
    name: 'jsDelivr Fastly CDN',
    baseUrl: 'https://fastly.jsdelivr.net/gh/czgreat/aramhex-data@main',
  },
  {
    name: 'jsDelivr Global CDN',
    baseUrl: 'https://cdn.jsdelivr.net/gh/czgreat/aramhex-data@main',
  },
  {
    name: 'GHFast Mirror',
    baseUrl: 'https://ghfast.top/https://raw.githubusercontent.com/czgreat/aramhex-data/main',
  },
  {
    name: 'GitHub Raw',
    baseUrl: 'https://raw.githubusercontent.com/czgreat/aramhex-data/main',
  },
];

const round2 = (n: unknown): number => Math.round(Number(n || 0) * 100) / 100;
const pct2 = (ratio: unknown): number => round2(Number(ratio || 0) * 100);

async function fetchJsonWithTimeout<T = any>(url: string, timeoutMs = 12000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

const TEAR_UPGRADE_MAP: Record<string, string> = {
  '3040': '3003', // 炽天使之拥 -> 大天使之杖
  '3042': '3004', // 魔切 -> 魔宗
  '3121': '3119', // 末日寒冬 -> 凛冬之临
  '2530': '2526', // 歌之权冠 -> 耳语头环
};

const COMPLETED_BOOT_IDS = new Set(['3006', '3008', '3009', '3020', '3047', '3111', '3158']);
const GUARDIAN_STARTER_IDS = new Set(['2051', '3112', '3177', '3184']);
const EXCLUDED_ITEM_IDS = new Set(['3400', '228002', '223069', '226668', '994403', '3599', '3600']);

const normalizeItemId = (id: unknown): string => {
  const s = String(id ?? '').trim();
  return TEAR_UPGRADE_MAP[s] || s;
};

export function compileAramHexGlobalStats(raw: {
  latest: any;
  ahMeta?: any;
  ahHeroes?: Record<string, any>;
  ahHighHeroes?: Record<string, any>;
  ahHeroAugs?: Record<string, Record<string, any>>;
  ahHighHeroAugs?: Record<string, Record<string, any>>;
  ahCoreBuilds?: Record<string, any[]>;
  ahHeroItems?: Record<string, Record<string, any>>;
  ahHeroItemHoldings?: Record<string, Record<string, any>>;
  ahHeroAugmentItems?: Record<string, Record<string, any>>;
  ahItemMeta?: Record<string, any>;
  ahEqHeroes?: Record<string, any>;
  ahHeroSpells?: Record<string, Record<string, any>>;
}): RawGlobalStatsDataset {
  const {
    latest,
    ahMeta,
    ahHeroes,
    ahHighHeroes,
    ahHeroAugs,
    ahHighHeroAugs,
    ahCoreBuilds,
    ahHeroItems,
    ahHeroItemHoldings,
    ahHeroAugmentItems,
    ahItemMeta,
    ahEqHeroes,
    ahHeroSpells,
  } = raw;

  const hasItemMeta = Boolean(ahItemMeta && Object.keys(ahItemMeta).length > 0);
  const isCompletedShopItem = (normId: string, coreSet: Set<string>): boolean => {
    if (!normId || EXCLUDED_ITEM_IDS.has(normId)) return false;
    if (COMPLETED_BOOT_IDS.has(normId) || GUARDIAN_STARTER_IDS.has(normId)) return false;
    if (coreSet.has(normId)) return true;
    if (hasItemMeta) {
      const im = ahItemMeta?.[normId];
      if (!im) return false;
      return im.category === 'complete_equipment';
    }
    return true;
  };

  const gsChampions: RawGlobalStatsDataset['champions'] = {};
  for (const [ck, h] of Object.entries(ahHeroes || {})) {
    const hi = ahHighHeroes?.[ck];
    gsChampions[ck] = {
      w: pct2(h?.win_rate),
      p: pct2(h?.pick_rate),
      g: Number(h?.games || 0),
      r: Number(h?.rank || 0),
      hw: hi ? pct2(hi.win_rate) : null,
      hg: hi ? Number(hi.games || 0) : 0,
      hr: hi ? Number(hi.rank || 0) : null,
    };
  }

  const gsHeroAugments: RawGlobalStatsDataset['heroAugments'] = {};
  for (const [ck, augMap] of Object.entries(ahHeroAugs || {})) {
    const hiMap = ahHighHeroAugs?.[ck] || {};
    const out: Record<string, [number, number, number | null, number]> = {};
    for (const [aid, st] of Object.entries(augMap || {})) {
      const games = Number(st?.games || 0);
      if (games < 10) continue;
      const hi = hiMap[aid];
      const hiGames = Number(hi?.games || 0);
      out[aid] = [
        pct2(st?.win_rate),
        games,
        hi && hiGames >= 20 ? pct2(hi.win_rate) : null,
        hiGames,
      ];
    }
    gsHeroAugments[ck] = out;
  }

  const gsCoreBuilds: RawGlobalStatsDataset['coreBuilds'] = {};
  for (const [ck, builds] of Object.entries(ahCoreBuilds || {})) {
    if (!Array.isArray(builds) || builds.length === 0) continue;
    gsCoreBuilds[ck] = builds.slice(0, 3).map((b) => ({
      items: (b?.items || []).map(normalizeItemId),
      w: pct2(b?.win),
      p: pct2(b?.pick),
      g: Number(b?.games || 0),
    }));
  }

  const gsHeroItems: RawGlobalStatsDataset['heroItems'] = {};
  const gsHeroBoots: NonNullable<RawGlobalStatsDataset['heroBoots']> = {};
  const gsHeroStarters: NonNullable<RawGlobalStatsDataset['heroStarters']> = {};

  const allItemChampKeys = new Set<string>([
    ...Object.keys(ahHeroItemHoldings || {}),
    ...Object.keys(ahHeroItems || {}),
    ...Object.keys(gsCoreBuilds),
  ]);

  for (const ck of allItemChampKeys) {
    const denom = Math.max(1, Number(ahEqHeroes?.[ck]?.games || ahHeroes?.[ck]?.games || 1));
    const coreSet = new Set((gsCoreBuilds[ck] || []).flatMap((b) => b.items));
    const holdingMap = ahHeroItemHoldings?.[ck];
    const fallbackItemMap = ahHeroItems?.[ck];

    // 1. Boots & Starters from full-game holdings
    if (holdingMap) {
      const bootEntries: Array<{ id: string; w: number; g: number }> = [];
      const starterEntries: Array<{ id: string; w: number; g: number }> = [];

      for (const [rawId, st] of Object.entries(holdingMap)) {
        const id = String(rawId);
        const games = Number(st?.games || 0);
        if (COMPLETED_BOOT_IDS.has(id) && games >= 100) {
          bootEntries.push({ id, w: pct2(st?.win_rate), g: games });
        } else if (GUARDIAN_STARTER_IDS.has(id) && games >= 50) {
          starterEntries.push({ id, w: pct2(st?.win_rate), g: games });
        }
      }

      if (bootEntries.length > 0) {
        const bootTotal = Math.max(1, bootEntries.reduce((acc, x) => acc + x.g, 0));
        gsHeroBoots[ck] = bootEntries
          .sort((a, b) => b.g - a.g)
          .slice(0, 3)
          .map((x) => [x.id, x.w, pct2(x.g / bootTotal), x.g]);
      }

      if (starterEntries.length > 0) {
        const starterTotal = Math.max(1, starterEntries.reduce((acc, x) => acc + x.g, 0));
        gsHeroStarters[ck] = starterEntries
          .sort((a, b) => b.g - a.g)
          .slice(0, 2)
          .map((x) => [x.id, x.w, pct2(x.g / starterTotal), x.g]);
      }
    }

    // 2. Completed shop items (merged Tear upgrades, prioritizing full-game holdings over early hero_items)
    const merged = new Map<string, { games: number; wins: number }>();
    const sourceMap = holdingMap && Object.keys(holdingMap).length > 0 ? holdingMap : fallbackItemMap;

    for (const [rawId, st] of Object.entries(sourceMap || {})) {
      const normId = normalizeItemId(rawId);
      if (!isCompletedShopItem(normId, coreSet)) continue;
      const games = Number(st?.games || 0);
      if (games <= 0) continue;
      const wins =
        st?.wins !== undefined ? Number(st.wins || 0) : Number(st?.win_rate || 0) * games;
      const prev = merged.get(normId);
      if (prev) {
        prev.games += games;
        prev.wins += wins;
      } else {
        merged.set(normId, { games, wins });
      }
    }

    // Ensure any core build item missing from holdings still gets stats from fallback hero_items
    if (fallbackItemMap && sourceMap !== fallbackItemMap) {
      for (const [rawId, st] of Object.entries(fallbackItemMap)) {
        const normId = normalizeItemId(rawId);
        if (merged.has(normId) || !isCompletedShopItem(normId, coreSet)) continue;
        const games = Number(st?.games || 0);
        if (games <= 0) continue;
        const wins =
          st?.wins !== undefined ? Number(st.wins || 0) : Number(st?.win_rate || 0) * games;
        merged.set(normId, { games, wins });
      }
    }

    const entries = Array.from(merged.entries())
      .map(([id, agg]) => ({
        id,
        w: pct2(agg.games > 0 ? agg.wins / agg.games : 0),
        p: pct2(agg.games / denom),
        g: agg.games,
      }))
      .filter((x) => coreSet.has(x.id) || x.g >= 200)
      .sort((a, b) => b.g - a.g);

    const kept = new Map<string, [number, number, number]>();
    for (const item of entries) {
      if (coreSet.has(item.id) || kept.size < 28) {
        kept.set(item.id, [item.w, item.p, item.g]);
      }
    }
    if (kept.size > 0) {
      gsHeroItems[ck] = Object.fromEntries(kept);
    }
  }

  // 3. Champion x Augment -> real high-lift items
  const gsHeroAugmentItems: NonNullable<RawGlobalStatsDataset['heroAugmentItems']> = {};
  for (const [ck, augMap] of Object.entries(ahHeroAugmentItems || {})) {
    const coreSet = new Set((gsCoreBuilds[ck] || []).flatMap((b) => b.items));
    const perChamp: Record<string, Array<[string, number, number, number]>> = {};

    for (const [aid, info] of Object.entries(augMap || {})) {
      const baselineGames = Number(info?.baseline?.games || 0);
      const baselineWr =
        baselineGames > 0 ? Number(info?.baseline?.wins || 0) / baselineGames : 0.5;
      const mergedAug = new Map<string, { games: number; wins: number; ctrlWr: number }>();

      for (const it of info?.items || []) {
        if (it?.low_sample) continue;
        const normId = normalizeItemId(it?.item);
        if (!isCompletedShopItem(normId, coreSet)) continue;
        const games = Number(it?.games || 0);
        if (games < 500) continue;
        const wins = Number(it?.wins || 0);
        const ctrlGames = Number(it?.control?.games || 0);
        const ctrlWr = ctrlGames > 0 ? Number(it?.control?.wins || 0) / ctrlGames : baselineWr;
        const prev = mergedAug.get(normId);
        if (prev) {
          prev.games += games;
          prev.wins += wins;
        } else {
          mergedAug.set(normId, { games, wins, ctrlWr });
        }
      }

      const ranked = Array.from(mergedAug.entries())
        .map(([id, agg]) => {
          const wr = agg.games > 0 ? agg.wins / agg.games : 0;
          const delta = round2((wr - agg.ctrlWr) * 100);
          return { id, w: pct2(wr), d: delta, g: agg.games };
        })
        .filter((x) => x.d >= 0.8)
        .sort((a, b) => b.d - a.d || b.g - a.g)
        .slice(0, 2);

      if (ranked.length > 0) {
        perChamp[String(aid)] = ranked.map((x) => [x.id, x.w, x.d, x.g]);
      }
    }

    if (Object.keys(perChamp).length > 0) {
      gsHeroAugmentItems[ck] = perChamp;
    }
  }

  const gsHeroSpells: RawGlobalStatsDataset['heroSpells'] = {};
  for (const [ck, spellMap] of Object.entries(ahHeroSpells || {})) {
    const denom = Math.max(1, Number(ahHeroes?.[ck]?.games || 1));
    const pairs = Object.entries(spellMap || {})
      .map(([pairKey, st]) => {
        const parts = pairKey
          .split('+')
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0);
        if (parts.length !== 2) return null;
        return {
          s: [parts[0], parts[1]] as [number, number],
          w: pct2(st?.win_rate),
          p: pct2(Number(st?.games || 0) / denom),
          g: Number(st?.games || 0),
        };
      })
      .filter((x): x is { s: [number, number]; w: number; p: number; g: number } =>
        Boolean(x && x.g >= 200)
      )
      .sort((a, b) => b.g - a.g)
      .slice(0, 3);
    if (pairs.length > 0) gsHeroSpells[ck] = pairs;
  }

  return {
    meta: {
      source: 'AramHex 国服海克斯大乱斗公开统计',
      repoUrl: 'https://github.com/czgreat/aramhex-data',
      license: 'CC BY-NC 4.0',
      patch: String(latest?.patch || ahMeta?.patch || ''),
      seq: Number(latest?.seq || 0),
      snapshotAt: String(latest?.snapshot_at || new Date().toISOString()),
      validMatches: Number(latest?.matches || ahMeta?.matches?.valid || 0),
      collectedMatches: Number(
        latest?.matches_detail?.collected || ahMeta?.matches?.collected || 0
      ),
      regions: Array.isArray(ahMeta?.regions)
        ? ahMeta.regions
        : ['艾欧尼亚', '黑色玫瑰', '联盟一区', '联盟二区', '联盟三区', '联盟四区', '联盟五区'],
    },
    champions: gsChampions,
    heroAugments: gsHeroAugments,
    coreBuilds: gsCoreBuilds,
    heroItems: gsHeroItems,
    heroBoots: gsHeroBoots,
    heroStarters: gsHeroStarters,
    heroAugmentItems: gsHeroAugmentItems,
    heroSpells: gsHeroSpells,
  };
}

/**
 * Compares dot-separated Riot patch strings numerically (e.g. "16.25" > "16.24.1" > "16.9").
 */
export function comparePatchVersion(a?: string, b?: string): number {
  const pa = String(a || '')
    .split('.')
    .map((x) => Number.parseInt(x, 10))
    .filter((n) => Number.isFinite(n));
  const pb = String(b || '')
    .split('.')
    .map((x) => Number.parseInt(x, 10))
    .filter((n) => Number.isFinite(n));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

/**
 * Validates that a disk-cached online global-stats snapshot has full v1.7+ holdings schema
 * (boots + starters) AND is strictly newer than the bundled dataset so upgrading the app
 * never gets shadowed by an older or pre-v1.7 cache file.
 */
export function isGlobalStatsOverrideCompatibleAndNewer(
  override: RawGlobalStatsDataset | null | undefined,
  bundledMeta?: { patch?: string; seq?: number } | null
): boolean {
  if (!override?.meta?.patch || !override.champions) return false;
  if (Object.keys(override.champions).length < 50) return false;
  const bootsCount = override.heroBoots ? Object.keys(override.heroBoots).length : 0;
  const startersCount = override.heroStarters ? Object.keys(override.heroStarters).length : 0;
  if (bootsCount < 50 || startersCount < 50) return false;

  const bundledPatch = bundledMeta?.patch || '';
  const bundledSeq = bundledMeta?.seq || 0;
  const patchCmp = comparePatchVersion(override.meta.patch, bundledPatch);
  if (patchCmp > 0) return true;
  if (patchCmp < 0) return false;
  return (override.meta.seq || 0) > bundledSeq;
}

/**
 * Fetches and compiles the latest China ARAM: Mayhem global win-rate snapshot from
 * czgreat/aramhex-data (CC BY-NC 4.0) with automatic mainland-China CDN mirror failover.
 */
export async function fetchLatestGlobalStatsFromMirrors(
  currentSeq = 0,
  currentPatch = ''
): Promise<GlobalStatsSyncResponse> {
  const errors: string[] = [];

  for (const mirror of MIRRORS) {
    try {
      const latest = await fetchJsonWithTimeout<any>(`${mirror.baseUrl}/latest.json`, 10000);
      if (!latest?.path) {
        throw new Error('latest.json 缺少 path 字段');
      }

      const statBase = `${mirror.baseUrl}/${String(latest.path).replace(/^\/+/, '')}`;
      const [
        ahMeta,
        ahHeroes,
        ahHighHeroes,
        ahHeroAugs,
        ahHighHeroAugs,
        ahCoreBuilds,
        ahHeroItems,
        ahHeroItemHoldings,
        ahHeroAugmentItems,
        ahItemMeta,
        ahEqHeroes,
        ahHeroSpells,
      ] = await Promise.all([
        fetchJsonWithTimeout(`${statBase}/meta.json`, 12000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/heroes.json`, 15000),
        fetchJsonWithTimeout(`${statBase}/bands/high/heroes.json`, 12000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/hero_augments.json`, 18000),
        fetchJsonWithTimeout(`${statBase}/bands/high/hero_augments.json`, 15000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/core_builds.json`, 15000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/hero_items.json`, 15000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/hero_item_holdings.json`, 22000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/hero_augment_items.json`, 15000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/item_metadata.json`, 12000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/equipment_heroes.json`, 12000).catch(() => ({})),
        fetchJsonWithTimeout(`${statBase}/hero_spells.json`, 12000).catch(() => ({})),
      ]);

      const dataset = compileAramHexGlobalStats({
        latest,
        ahMeta,
        ahHeroes,
        ahHighHeroes,
        ahHeroAugs,
        ahHighHeroAugs,
        ahCoreBuilds,
        ahHeroItems,
        ahHeroItemHoldings,
        ahHeroAugmentItems,
        ahItemMeta,
        ahEqHeroes,
        ahHeroSpells,
      });

      const champCount = Object.keys(dataset.champions).length;
      if (champCount < 50) {
        throw new Error(`返回英雄数量异常 (${champCount})`);
      }
      const bootsCount = dataset.heroBoots ? Object.keys(dataset.heroBoots).length : 0;
      const startersCount = dataset.heroStarters ? Object.keys(dataset.heroStarters).length : 0;
      if (bootsCount < 50 || startersCount < 50) {
        throw new Error(`出装持有率数据不完整 (boots=${bootsCount}, starters=${startersCount})`);
      }

      const patchCmp = comparePatchVersion(dataset.meta.patch, currentPatch);
      const isNewer = patchCmp > 0 || (patchCmp === 0 && dataset.meta.seq > currentSeq);
      const matchesWan = Math.round(dataset.meta.validMatches / 10000).toLocaleString('zh-CN');

      return {
        ok: true,
        meta: dataset.meta,
        dataset,
        mirror: mirror.name,
        isNewer,
        message: isNewer
          ? `已同步最新国服胜率快照（Patch ${dataset.meta.patch} · ${matchesWan} 万场 · 通道：${mirror.name}）`
          : `已是最新国服胜率快照（Patch ${dataset.meta.patch} · ${matchesWan} 万场 · 通道：${mirror.name}）`,
      };
    } catch (err) {
      errors.push(`${mirror.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    ok: false,
    message: '在线更新全服胜率失败：所有数据源节点均超时或不可达，已继续使用本地离线胜率库',
    error: errors.join(' | '),
  };
}
