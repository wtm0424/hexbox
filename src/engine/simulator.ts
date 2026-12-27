import type {
  AppSettings,
  ChampSelectState,
  LiveMatchState,
  PostMatchRecord,
} from '../types/game';
import type { GameDatabase } from '../data/database';
import { computePresetCalibration } from './calibration';

export function createDefaultSettings(): AppSettings {
  return {
    scanHotkey: 'Alt+F',
    toggleOverlayHotkey: 'Alt+H',
    toggleClickThroughHotkey: 'Alt+L',
    overlayVisible: true,
    overlayClickThrough: false,
    overlayOpacity: 0.92,
    overlaySide: 'right',
    autoScanEnabled: false,
    autoScanIntervalMs: 3500,
    calibration: computePresetCalibration(1920, 1080, '1920 × 1080 (16:9)'),
  };
}

function findAugId(db: GameDatabase, patterns: string[], fallbackIndex: number): number {
  for (const p of patterns) {
    const found = db.augments.find(
      (a) => a.apiName.toLowerCase().includes(p.toLowerCase()) || a.name.includes(p)
    );
    if (found) return found.id;
  }
  return db.augments[fallbackIndex % db.augments.length]?.id ?? 0;
}

export function createSimulatorChampSelect(db: GameDatabase): ChampSelectState {
  const jinx = db.championById.get('Jinx')?.key ?? 222;
  const lux = db.championById.get('Lux')?.key ?? 99;
  const ahri = db.championById.get('Ahri')?.key ?? 103;
  const cait = db.championById.get('Caitlyn')?.key ?? 51;
  const ezreal = db.championById.get('Ezreal')?.key ?? 81;
  const nautilus = db.championById.get('Nautilus')?.key ?? 111;
  const seraphine = db.championById.get('Seraphine')?.key ?? 147;
  const ornn = db.championById.get('Ornn')?.key ?? 516;
  const brand = db.championById.get('Brand')?.key ?? 63;

  return {
    queueId: 2400,
    myChampionId: jinx,
    allyChampionIds: [jinx, lux, ahri, cait, ezreal],
    benchChampionIds: [nautilus, ornn, seraphine, brand],
    timerSeconds: 38,
    teammates: [
      {
        puuid: 'sim-1',
        summonerName: '暴走萝莉本命#国服',
        championId: jinx,
        recentGames: 10,
        recentWinRate: 70,
        avgKda: '4.6',
        avgDamageShare: 29,
        streak: 4,
        badge: '4连胜大腿',
        note: '近10场海克斯大乱斗输出稳定，擅长射手位',
      },
      {
        puuid: 'sim-2',
        summonerName: '光辉炮台#艾欧尼亚',
        championId: lux,
        recentGames: 10,
        recentWinRate: 60,
        avgKda: '3.9',
        avgDamageShare: 25,
        streak: 2,
        badge: '乱斗老手',
        note: '擅长 Poke 法师与技能急速流派',
      },
      {
        puuid: 'sim-3',
        summonerName: '九尾魅惑#黑色玫瑰',
        championId: ahri,
        recentGames: 10,
        recentWinRate: 50,
        avgKda: '3.1',
        avgDamageShare: 20,
        streak: 0,
        badge: '发挥平稳',
        note: '近10场胜率五五开，团战切入积极',
      },
      {
        puuid: 'sim-4',
        summonerName: '皮城狙击手#比尔吉沃特',
        championId: cait,
        recentGames: 10,
        recentWinRate: 40,
        avgKda: '2.1',
        avgDamageShare: 18,
        streak: -3,
        badge: '近期连败',
        note: '近3连败，可留意阵容前排保护',
      },
      {
        puuid: 'sim-5',
        summonerName: '探险家EZ#祖安',
        championId: ezreal,
        recentGames: 8,
        recentWinRate: 63,
        avgKda: '3.5',
        avgDamageShare: 22,
        streak: 1,
        badge: '稳定上分',
        note: '走位拉扯熟练，参团率高',
      },
    ],
  };
}

export function createSimulatorLiveMatch(db: GameDatabase): LiveMatchState {
  const jinx = db.championById.get('Jinx')?.key ?? 222;
  const lux = db.championById.get('Lux')?.key ?? 99;
  const nautilus = db.championById.get('Nautilus')?.key ?? 111;
  const seraphine = db.championById.get('Seraphine')?.key ?? 147;
  const brand = db.championById.get('Brand')?.key ?? 63;

  const ornn = db.championById.get('Ornn')?.key ?? 516;
  const mundo = db.championById.get('DrMundo')?.key ?? 36;
  const soraka = db.championById.get('Soraka')?.key ?? 16;
  const zed = db.championById.get('Zed')?.key ?? 238;
  const kaisa = db.championById.get('Kaisa')?.key ?? 145;

  const picked1 = findAugId(db, ['ScopierWeapons', 'ScopedWeapons', '万用瞄准镜'], 0);
  const offer1 = findAugId(db, ['CriticalRhythm', '暴击律动', 'TapDancer'], 1);
  const offer2 = findAugId(db, ['Upgrade_IE', '升级：无尽之刃', 'Upgrade_Collector'], 2);
  const offer3 = findAugId(db, ['AllForYou', '全心为你', 'WindspeakersBlessing'], 3);

  const aug1 = db.augmentById.get(offer1);
  const aug2 = db.augmentById.get(offer2);
  const aug3 = db.augmentById.get(offer3);

  return {
    myChampionId: jinx,
    level: 11,
    gold: 2850,
    kills: 9,
    deaths: 3,
    assists: 14,
    gameTimeSec: 642,
    currentItemIds: ['3006', '6676'],
    allyChampionIds: [jinx, lux, nautilus, seraphine, brand],
    enemyChampionIds: [ornn, mundo, soraka, zed, kaisa],
    pickedAugmentIds: [picked1],
    offeredAugmentIds: [offer1, offer2, offer3],
    lastOcrRawTexts: [aug1?.name || '', aug2?.name || '', aug3?.name || ''],
    lastOcrConfidences: [0.99, 0.96, 0.94],
    lastOcrAt: new Date().toISOString(),
  };
}

export function createSeedHistory(db: GameDatabase): PostMatchRecord[] {
  const jinx = db.championById.get('Jinx')?.key ?? 222;
  const brand = db.championById.get('Brand')?.key ?? 63;
  const ornn = db.championById.get('Ornn')?.key ?? 516;

  return [
    {
      id: 'demo-match-1',
      timestamp: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
      patch: db.meta.patch,
      championId: jinx,
      win: true,
      kills: 18,
      deaths: 5,
      assists: 21,
      damageDealt: 58400,
      damageTaken: 16200,
      healingDone: 4800,
      goldEarned: 19400,
      durationSec: 1120,
      pickedAugmentIds: [
        findAugId(db, ['ScopierWeapons', '更万用的瞄准镜'], 0),
        findAugId(db, ['CriticalRhythm', '暴击律动'], 1),
        findAugId(db, ['Upgrade_IE', '升级：无尽之刃'], 2),
      ],
      itemIds: ['3006', '6676', '3031', '3085', '3036', '3072'],
      allyChampionIds: [jinx, 99, 111, 147, 63],
      enemyChampionIds: [516, 36, 16, 238, 145],
    },
    {
      id: 'demo-match-2',
      timestamp: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      patch: db.meta.patch,
      championId: brand,
      win: true,
      kills: 14,
      deaths: 7,
      assists: 26,
      damageDealt: 64200,
      damageTaken: 19800,
      healingDone: 2100,
      goldEarned: 18100,
      durationSec: 1240,
      pickedAugmentIds: [
        findAugId(db, ['InfernalConduit', '炼狱导管', 'BigBrain'], 4),
        findAugId(db, ['JeweledGauntlet', '珠光护手'], 5),
        findAugId(db, ['Upgrade_ZH', '升级：中娅'], 6),
      ],
      itemIds: ['3020', '2503', '6653', '3157', '4645', '3135'],
      allyChampionIds: [brand, 222, 516, 235, 412],
      enemyChampionIds: [86, 122, 53, 21, 103],
    },
    {
      id: 'demo-match-3',
      timestamp: new Date(Date.now() - 8 * 60 * 60 * 1000).toISOString(),
      patch: db.meta.patch,
      championId: ornn,
      win: false,
      kills: 5,
      deaths: 9,
      assists: 23,
      damageDealt: 24900,
      damageTaken: 67500,
      healingDone: 9400,
      goldEarned: 15800,
      durationSec: 1185,
      pickedAugmentIds: [
        findAugId(db, ['Goliath', '巨人杀手', 'ProteinShake'], 7),
        findAugId(db, ['Upgrade_Immolate', '升级：献祭'], 8),
      ],
      itemIds: ['3111', '3084', '3068', '2504', '3075'],
      allyChampionIds: [ornn, 81, 134, 40, 64],
      enemyChampionIds: [67, 145, 16, 117, 54],
    },
  ];
}
