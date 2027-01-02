import augmentsJson from './generated/augments.json';
import championsJson from './generated/champions.json';
import itemsJson from './generated/items.json';
import summonersJson from './generated/summoners.json';
import metaJson from './generated/meta.json';
import globalStatsJson from './generated/globalStats.json';
import type {
  Augment,
  AugmentGlobalStat,
  AugmentItemGlobalStat,
  Champion,
  ChampionGlobalStat,
  CoreBuildGlobalStat,
  GameDataMeta,
  GameItem,
  GlobalStatsMeta,
  HeroItemEntryGlobalStat,
  ItemGlobalStat,
  RawGlobalStatsDataset,
  SpellPairGlobalStat,
  SummonerSpell,
} from '../types/game';

export interface GameDatabase {
  meta: GameDataMeta;
  globalStatsMeta: GlobalStatsMeta | null;
  augments: Augment[];
  champions: Champion[];
  items: GameItem[];
  summoners: SummonerSpell[];
  augmentById: Map<number, Augment>;
  augmentByApiName: Map<string, Augment>;
  augmentByName: Map<string, Augment>;
  championByKey: Map<number, Champion>;
  championById: Map<string, Champion>;
  itemById: Map<string, GameItem>;
  summonerByShortKey: Map<string, SummonerSpell>;
  summonerByKey: Map<number, SummonerSpell>;
  getChampionGlobalStat: (champKey: number) => ChampionGlobalStat | null;
  getAugmentGlobalStat: (champKey: number, augmentId: number) => AugmentGlobalStat | null;
  getCoreBuildsGlobal: (champKey: number) => CoreBuildGlobalStat[];
  getItemGlobalStat: (champKey: number, itemId: string) => ItemGlobalStat | null;
  getHeroItemsGlobal: (champKey: number) => HeroItemEntryGlobalStat[];
  getHeroBootsGlobal: (champKey: number) => HeroItemEntryGlobalStat[];
  getHeroStartersGlobal: (champKey: number) => HeroItemEntryGlobalStat[];
  getAugmentItemsGlobal: (champKey: number, augmentId: number) => AugmentItemGlobalStat[];
  getTopSpellsGlobal: (champKey: number) => SpellPairGlobalStat[];
}

const SMOOTH_K = 300;

export function createDatabase(data: {
  meta: GameDataMeta;
  augments: Augment[];
  champions: Champion[];
  items: GameItem[];
  summoners: SummonerSpell[];
  globalStats?: RawGlobalStatsDataset;
}): GameDatabase {
  const augmentById = new Map<number, Augment>();
  const augmentByApiName = new Map<string, Augment>();
  const augmentByName = new Map<string, Augment>();
  for (const aug of data.augments) {
    augmentById.set(aug.id, aug);
    augmentByApiName.set(aug.apiName, aug);
    augmentByName.set(aug.name, aug);
  }

  const championByKey = new Map<number, Champion>();
  const championById = new Map<string, Champion>();
  for (const champ of data.champions) {
    championByKey.set(champ.key, champ);
    championById.set(champ.id, champ);
  }

  const itemById = new Map<string, GameItem>();
  for (const item of data.items) {
    itemById.set(item.id, item);
  }

  const summonerByShortKey = new Map<string, SummonerSpell>();
  const summonerByKey = new Map<number, SummonerSpell>();
  for (const spell of data.summoners) {
    summonerByShortKey.set(spell.shortKey, spell);
    summonerByKey.set(spell.key, spell);
  }

  const gs = data.globalStats;

  const getChampionGlobalStat = (champKey: number): ChampionGlobalStat | null => {
    const raw = gs?.champions?.[String(champKey)];
    if (!raw) return null;
    return {
      winRate: raw.w,
      pickRate: raw.p,
      games: raw.g,
      rank: raw.r,
      highWinRate: raw.hw,
      highGames: raw.hg,
      highRank: raw.hr,
    };
  };

  const getAugmentGlobalStat = (champKey: number, augmentId: number): AugmentGlobalStat | null => {
    const tuple = gs?.heroAugments?.[String(champKey)]?.[String(augmentId)];
    if (!tuple) return null;
    const [winRate, games, highWinRate, highGames] = tuple;
    const champBase = gs?.champions?.[String(champKey)]?.w ?? 50;
    const winsEst = (winRate / 100) * games;
    const smoothed = ((winsEst + (champBase / 100) * SMOOTH_K) / (games + SMOOTH_K)) * 100;
    const smoothedWinRate = Math.round(smoothed * 100) / 100;
    const winRateDelta = Math.round((smoothedWinRate - champBase) * 100) / 100;
    return {
      winRate,
      smoothedWinRate,
      winRateDelta,
      games,
      highWinRate,
      highGames,
      lowSample: games < 300,
    };
  };

  const getCoreBuildsGlobal = (champKey: number): CoreBuildGlobalStat[] => {
    const raw = gs?.coreBuilds?.[String(champKey)];
    if (!Array.isArray(raw)) return [];
    return raw.map((b) => ({
      items: b.items,
      winRate: b.w,
      pickRate: b.p,
      games: b.g,
    }));
  };

  const getItemGlobalStat = (champKey: number, itemId: string): ItemGlobalStat | null => {
    const tuple = gs?.heroItems?.[String(champKey)]?.[String(itemId)];
    if (!tuple) return null;
    return {
      winRate: tuple[0],
      pickRate: tuple[1],
      games: tuple[2],
    };
  };

  const getHeroItemsGlobal = (champKey: number): HeroItemEntryGlobalStat[] => {
    const raw = gs?.heroItems?.[String(champKey)];
    if (!raw) return [];
    return Object.entries(raw)
      .map(([itemId, tuple]) => ({
        itemId: String(itemId),
        winRate: tuple[0],
        pickRate: tuple[1],
        games: tuple[2],
      }))
      .sort((a, b) => b.games - a.games);
  };

  const getHeroBootsGlobal = (champKey: number): HeroItemEntryGlobalStat[] => {
    const raw = gs?.heroBoots?.[String(champKey)];
    if (!Array.isArray(raw)) return [];
    return raw.map(([itemId, winRate, pickRate, games]) => ({
      itemId: String(itemId),
      winRate,
      pickRate,
      games,
    }));
  };

  const getHeroStartersGlobal = (champKey: number): HeroItemEntryGlobalStat[] => {
    const raw = gs?.heroStarters?.[String(champKey)];
    if (!Array.isArray(raw)) return [];
    return raw.map(([itemId, winRate, pickRate, games]) => ({
      itemId: String(itemId),
      winRate,
      pickRate,
      games,
    }));
  };

  const getAugmentItemsGlobal = (
    champKey: number,
    augmentId: number
  ): AugmentItemGlobalStat[] => {
    const raw = gs?.heroAugmentItems?.[String(champKey)]?.[String(augmentId)];
    if (!Array.isArray(raw)) return [];
    return raw.map(([itemId, winRate, delta, games]) => ({
      itemId: String(itemId),
      winRate,
      delta,
      games,
    }));
  };

  const getTopSpellsGlobal = (champKey: number): SpellPairGlobalStat[] => {
    const raw = gs?.heroSpells?.[String(champKey)];
    if (!Array.isArray(raw)) return [];
    return raw.map((sp) => ({
      spells: sp.s,
      winRate: sp.w,
      pickRate: sp.p,
      games: sp.g,
    }));
  };

  return {
    meta: data.meta,
    globalStatsMeta: gs?.meta ?? null,
    augments: data.augments,
    champions: data.champions,
    items: data.items,
    summoners: data.summoners,
    augmentById,
    augmentByApiName,
    augmentByName,
    championByKey,
    championById,
    itemById,
    summonerByShortKey,
    summonerByKey,
    getChampionGlobalStat,
    getAugmentGlobalStat,
    getCoreBuildsGlobal,
    getItemGlobalStat,
    getHeroItemsGlobal,
    getHeroBootsGlobal,
    getHeroStartersGlobal,
    getAugmentItemsGlobal,
    getTopSpellsGlobal,
  };
}

const BUNDLED_GLOBAL_STATS = globalStatsJson as unknown as RawGlobalStatsDataset;

export function createDatabaseWithGlobalStats(
  override?: RawGlobalStatsDataset | null
): GameDatabase {
  const effectiveGlobal = override && override.meta && override.champions ? override : BUNDLED_GLOBAL_STATS;
  const baseMeta = metaJson as GameDataMeta;
  const mergedMeta: GameDataMeta =
    effectiveGlobal?.meta
      ? {
          ...baseMeta,
          globalStatsPatch: effectiveGlobal.meta.patch,
          globalStatsMatches: effectiveGlobal.meta.validMatches,
          globalStatsSnapshotAt: effectiveGlobal.meta.snapshotAt,
        }
      : baseMeta;

  return createDatabase({
    meta: mergedMeta,
    augments: augmentsJson as Augment[],
    champions: championsJson as Champion[],
    items: itemsJson as GameItem[],
    summoners: summonersJson as SummonerSpell[],
    globalStats: effectiveGlobal,
  });
}

export const defaultDatabase: GameDatabase = createDatabaseWithGlobalStats(null);
