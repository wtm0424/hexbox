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

export function compileAramHexGlobalStats(raw: {
  latest: any;
  ahMeta?: any;
  ahHeroes?: Record<string, any>;
  ahHighHeroes?: Record<string, any>;
  ahHeroAugs?: Record<string, Record<string, any>>;
  ahHighHeroAugs?: Record<string, Record<string, any>>;
  ahCoreBuilds?: Record<string, any[]>;
  ahHeroItems?: Record<string, Record<string, any>>;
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
    ahEqHeroes,
    ahHeroSpells,
  } = raw;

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
      items: (b?.items || []).map(String),
      w: pct2(b?.win),
      p: pct2(b?.pick),
      g: Number(b?.games || 0),
    }));
  }

  const gsHeroItems: RawGlobalStatsDataset['heroItems'] = {};
  for (const [ck, itemMap] of Object.entries(ahHeroItems || {})) {
    const denom = Math.max(1, Number(ahEqHeroes?.[ck]?.games || ahHeroes?.[ck]?.games || 1));
    const coreSet = new Set((gsCoreBuilds[ck] || []).flatMap((b) => b.items));
    const entries = Object.entries(itemMap || {})
      .map(([id, st]) => ({
        id: String(id),
        w: pct2(st?.win_rate),
        p: pct2(Number(st?.games || 0) / denom),
        g: Number(st?.games || 0),
      }))
      .filter((x) => coreSet.has(x.id) || x.g >= 200);

    const sorted = entries.sort((a, b) => b.g - a.g);
    const kept = new Map<string, [number, number, number]>();
    for (const item of sorted) {
      if (coreSet.has(item.id) || kept.size < 24) {
        kept.set(item.id, [item.w, item.p, item.g]);
      }
    }
    gsHeroItems[ck] = Object.fromEntries(kept);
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
    heroSpells: gsHeroSpells,
  };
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
        ahEqHeroes,
        ahHeroSpells,
      });

      const champCount = Object.keys(dataset.champions).length;
      if (champCount < 50) {
        throw new Error(`返回英雄数量异常 (${champCount})`);
      }

      const isNewer =
        dataset.meta.patch !== currentPatch || dataset.meta.seq > currentSeq;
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
