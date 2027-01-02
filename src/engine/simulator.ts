import type {
  AppSettings,
  ChampSelectState,
  DetailedMatch,
  LiveMatchState,
  LiveTenPlayerScoutResult,
  MatchParticipantDetail,
  PlayerMatchLookupResult,
  PostMatchRecord,
} from '../types/game';
import type { GameDatabase } from '../data/database';
import { computePresetCalibration } from './calibration';
import { DEFAULT_HORSE_RULES } from './horseEngine';

export function createDefaultSettings(): AppSettings {
  return {
    theme: 'light',
    scanHotkey: 'Alt+F',
    toggleOverlayHotkey: 'Alt+H',
    toggleClickThroughHotkey: 'Alt+L',
    chatSendHotkey: 'PageDown',
    overlayVisible: true,
    overlayClickThrough: false,
    overlayOpacity: 0.92,
    overlaySide: 'right',
    autoShowOverlayOnMatch: true,
    autoScanEnabled: false,
    autoScanIntervalMs: 4500,
    strictReadOnlyMode: false,
    minimizeToTray: false,
    launchAtStartup: false,
    autoCheckAppUpdate: true,
    horseChat: {
      scope: 'both',
      detail: 'summary',
      polite: true,
      anonymous: true,
    },
    horseRules: {
      labels: { ...DEFAULT_HORSE_RULES.labels },
      thresholds: { ...DEFAULT_HORSE_RULES.thresholds },
    },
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

export function createDemoPlayerLookup(
  db: GameDatabase,
  query?: string,
  mayhemOnly = false
): PlayerMatchLookupResult {
  const cleanQuery = (query || '').replace(/^puuid:/, '').trim();
  const displayName = !cleanQuery || cleanQuery === 'sim-self'
    ? '海克斯大乱斗玩家#艾欧尼亚'
    : cleanQuery.includes('#')
      ? cleanQuery
      : `${cleanQuery}#艾欧尼亚`;
  const [gameName, tagLine = '艾欧尼亚'] = displayName.split('#');
  const puuid = cleanQuery && cleanQuery !== 'sim-self' ? `demo-${gameName}` : 'sim-self';

  const ch = (id: string, fallback: number) => db.championById.get(id)?.key ?? fallback;
  const viego = ch('Viego', 234);
  const elise = ch('Elise', 60);
  const jinx = ch('Jinx', 222);
  const brand = ch('Brand', 63);
  const lux = ch('Lux', 99);
  const ornn = ch('Ornn', 516);
  const zeri = ch('Zeri', 221);
  const kindred = ch('Kindred', 203);
  const neeko = ch('Neeko', 518);
  const seraphine = ch('Seraphine', 147);
  const nautilus = ch('Nautilus', 111);
  const zed = ch('Zed', 238);
  const teemo = ch('Teemo', 17);
  const ambessa = ch('Ambessa', 799);
  const ahri = ch('Ahri', 103);
  const kaisa = ch('Kaisa', 145);
  const ezreal = ch('Ezreal', 81);
  const ryze = ch('Ryze', 13);

  const augA = findAugId(db, ['ScopierWeapons', '更万用的瞄准镜'], 0);
  const augB = findAugId(db, ['CriticalRhythm', '暴击律动'], 1);
  const augC = findAugId(db, ['Upgrade_IE', '升级：无尽之刃'], 2);
  const augD = findAugId(db, ['Recursion', '循环往复'], 3);
  const augE = findAugId(db, ['BladeWaltz', '利刃华尔兹'], 4);
  const augF = findAugId(db, ['JeweledGauntlet', '珠光护手'], 5);
  const augG = findAugId(db, ['Goliath', '巨人'], 6);
  const augH = findAugId(db, ['Upgrade_Collector', '升级：收集者'], 7);

  const safeRiot = (candidate: string, alt: string) =>
    displayName === candidate ? alt : candidate;

  const makeParticipant = (
    p: Partial<MatchParticipantDetail> & {
      puuid: string;
      riotId: string;
      championId: number;
      teamId: number;
      win: boolean;
    }
  ): MatchParticipantDetail => ({
    profileIconId: 4025,
    champLevel: 16,
    spell1Id: 4, // Flash
    spell2Id: 32, // Mark / Snowball
    kills: 10,
    deaths: 7,
    assists: 16,
    damageDealt: 34500,
    damageTaken: 24000,
    damageSelfMitigated: 18000,
    healingDone: 4200,
    goldEarned: 15800,
    cs: 42,
    largestMultiKill: 2,
    itemIds: ['3006', '6676', '3031', '3085', '3036'],
    augmentIds: [augA, augB, augC, augE],
    ...p,
  });

  const duo1 = { puuid: 'demo-p2', riotId: safeRiot('光辉炮台#艾欧尼亚', '极地老法师#艾欧尼亚'), profileIconId: 4568 };
  const duo2 = { puuid: 'demo-p3', riotId: safeRiot('深海锚钩#黑色玫瑰', '深渊泰坦#黑色玫瑰'), profileIconId: 5022 };
  const duo3 = { puuid: 'demo-p5', riotId: safeRiot('星籁歌姬#国服', '风暴之怒#国服'), profileIconId: 5367 };

  const now = Date.now();
  const min = 60 * 1000;
  const hr = 60 * min;

  const buildStandardRoster = (opts: {
    myChamp: number;
    myTeam: 100 | 200;
    myWin: boolean;
    myLevel: number;
    mySpells: [number, number];
    myKda: [number, number, number];
    myDmg: number;
    myTaken: number;
    myMit: number;
    myGold: number;
    myCs: number;
    myMulti: number;
    myItems: string[];
    myAugs: number[];
    includeDuo3?: boolean;
  }) => {
    const enemyTeam = opts.myTeam === 100 ? 200 : 100;
    const me = makeParticipant({
      puuid,
      riotId: displayName,
      profileIconId: 5028,
      championId: opts.myChamp,
      champLevel: opts.myLevel,
      spell1Id: opts.mySpells[0],
      spell2Id: opts.mySpells[1],
      teamId: opts.myTeam,
      win: opts.myWin,
      kills: opts.myKda[0],
      deaths: opts.myKda[1],
      assists: opts.myKda[2],
      damageDealt: opts.myDmg,
      damageTaken: opts.myTaken,
      damageSelfMitigated: opts.myMit,
      goldEarned: opts.myGold,
      cs: opts.myCs,
      largestMultiKill: opts.myMulti,
      itemIds: opts.myItems,
      augmentIds: opts.myAugs,
    });

    const allies: MatchParticipantDetail[] = [
      me,
      makeParticipant({
        ...duo1,
        championId: opts.myChamp === lux ? ahri : lux,
        teamId: opts.myTeam,
        win: opts.myWin,
        kills: 11,
        deaths: 8,
        assists: 24,
        damageDealt: Math.round(opts.myDmg * 0.78),
        damageTaken: 21000,
        damageSelfMitigated: 16000,
        goldEarned: Math.round(opts.myGold * 0.9),
        itemIds: ['3020', '6655', '4645', '3089', '3135'],
        augmentIds: [augF, augD, augA],
      }),
      makeParticipant({
        ...duo2,
        championId: opts.myChamp === nautilus ? ornn : nautilus,
        teamId: opts.myTeam,
        win: opts.myWin,
        kills: 5,
        deaths: 10,
        assists: 29,
        damageDealt: Math.round(opts.myDmg * 0.36),
        damageTaken: 48000,
        damageSelfMitigated: 52000,
        goldEarned: Math.round(opts.myGold * 0.78),
        itemIds: ['3111', '3084', '2504', '3075'],
        augmentIds: [augG, augD],
      }),
      makeParticipant({
        ...(opts.includeDuo3 === false
          ? { puuid: 'demo-r4', riotId: safeRiot('祖安花火#11451', '圣枪游侠#11451'), profileIconId: 4089 }
          : duo3),
        championId: opts.myChamp === seraphine ? ezreal : seraphine,
        teamId: opts.myTeam,
        win: opts.myWin,
        kills: 6,
        deaths: 6,
        assists: 32,
        damageDealt: Math.round(opts.myDmg * 0.45),
        damageTaken: 18500,
        damageSelfMitigated: 21000,
        goldEarned: Math.round(opts.myGold * 0.84),
        augmentIds: [augD, augF],
      }),
      makeParticipant({
        puuid: 'demo-r5',
        riotId: safeRiot('说好不急眼的#2025', '海斗大魔王#2025'),
        profileIconId: 4310,
        championId: opts.myChamp === zeri ? kaisa : zeri,
        teamId: opts.myTeam,
        win: opts.myWin,
        kills: 12,
        deaths: 9,
        assists: 16,
        damageDealt: Math.round(opts.myDmg * 0.76),
        damageTaken: 23000,
        damageSelfMitigated: 15000,
        goldEarned: Math.round(opts.myGold * 0.92),
        augmentIds: [augB, augE],
      }),
    ];

    const enemies: MatchParticipantDetail[] = [
      makeParticipant({ puuid: 'demo-e1', riotId: safeRiot('永猎双子#峡谷之巅', '探险家#峡谷之巅'), championId: kindred, teamId: enemyTeam, win: !opts.myWin, kills: 13, deaths: 11, assists: 14, damageDealt: 42300, augmentIds: [augE, augB] }),
      makeParticipant({ puuid: 'demo-e2', riotId: safeRiot('万花通灵#比尔吉沃特', '九尾妖狐#比尔吉沃特'), championId: neeko, teamId: enemyTeam, win: !opts.myWin, kills: 9, deaths: 12, assists: 17, damageDealt: 33800, augmentIds: [augD, augF] }),
      makeParticipant({ puuid: 'demo-e3', riotId: safeRiot('山隐之焰#祖安', '熔岩巨兽#祖安'), championId: ornn, teamId: enemyTeam, win: !opts.myWin, kills: 4, deaths: 10, assists: 22, damageDealt: 21200, damageTaken: 58000, damageSelfMitigated: 54000, augmentIds: [augG] }),
      makeParticipant({ puuid: 'demo-e4', riotId: safeRiot('复仇焰魂#联盟一区', '远古巫灵#联盟一区'), championId: brand, teamId: enemyTeam, win: !opts.myWin, kills: 11, deaths: 13, assists: 16, damageDealt: 51400, augmentIds: [augF] }),
      makeParticipant({ puuid: 'demo-e5', riotId: safeRiot('影流之主#黑色玫瑰', '刀锋之影#黑色玫瑰'), championId: zed, teamId: enemyTeam, win: !opts.myWin, kills: 12, deaths: 12, assists: 10, damageDealt: 36100, augmentIds: [augE, augH] }),
    ];

    return {
      me,
      participants: opts.myTeam === 100 ? [...allies, ...enemies] : [...enemies, ...allies],
    };
  };

  // Match 1: Recent custom remake (like the screenshot top rows!)
  const remakeMe = makeParticipant({
    puuid,
    riotId: displayName,
    profileIconId: 5028,
    championId: elise,
    champLevel: 4,
    spell1Id: 4,
    spell2Id: 32,
    teamId: 100,
    win: false,
    kills: 0,
    deaths: 0,
    assists: 0,
    damageDealt: 0,
    damageTaken: 0,
    damageSelfMitigated: 0,
    goldEarned: 1750,
    cs: 0,
    largestMultiKill: 0,
    itemIds: ['3020'],
    augmentIds: [],
  });

  const m2 = buildStandardRoster({
    myChamp: viego,
    myTeam: 100,
    myWin: true,
    myLevel: 18,
    mySpells: [4, 32],
    myKda: [28, 18, 23],
    myDmg: 62400,
    myTaken: 58000,
    myMit: 58000,
    myGold: 22100,
    myCs: 64,
    myMulti: 4,
    myItems: ['3153', '6676', '3031', '3036', '3111', '6333'],
    myAugs: [augE, augB, augC, augH],
  });

  const m3 = buildStandardRoster({
    myChamp: jinx,
    myTeam: 200,
    myWin: true,
    myLevel: 17,
    mySpells: [4, 6],
    myKda: [19, 5, 22],
    myDmg: 58400,
    myTaken: 16200,
    myMit: 9800,
    myGold: 19400,
    myCs: 72,
    myMulti: 3,
    myItems: ['3006', '6676', '3031', '3085', '3036', '3072'],
    myAugs: [augA, augB, augC, augH],
  });

  const m4 = buildStandardRoster({
    myChamp: ambessa,
    myTeam: 100,
    myWin: false,
    myLevel: 10,
    mySpells: [4, 32],
    myKda: [3, 9, 9],
    myDmg: 7400,
    myTaken: 17200,
    myMit: 11800,
    myGold: 7400,
    myCs: 18,
    myMulti: 1,
    myItems: ['3111', '6692', '3071'],
    myAugs: [augE, augG],
  });

  const m5 = buildStandardRoster({
    myChamp: teemo,
    myTeam: 200,
    myWin: false,
    myLevel: 12,
    mySpells: [4, 14],
    myKda: [9, 7, 8],
    myDmg: 13200,
    myTaken: 12400,
    myMit: 6600,
    myGold: 9100,
    myCs: 26,
    myMulti: 2,
    myItems: ['3020', '6653', '2503', '3115'],
    myAugs: [augD, augF],
    includeDuo3: false,
  });

  const m6 = buildStandardRoster({
    myChamp: viego,
    myTeam: 100,
    myWin: true,
    myLevel: 16,
    mySpells: [4, 32],
    myKda: [16, 9, 19],
    myDmg: 43800,
    myTaken: 39000,
    myMit: 31000,
    myGold: 17600,
    myCs: 51,
    myMulti: 3,
    myItems: ['3153', '3078', '3053', '6333', '3111'],
    myAugs: [augE, augB, augD],
  });

  const m7 = buildStandardRoster({
    myChamp: ryze,
    myTeam: 200,
    myWin: true,
    myLevel: 16,
    mySpells: [4, 6],
    myKda: [14, 6, 21],
    myDmg: 47200,
    myTaken: 24000,
    myMit: 19500,
    myGold: 16900,
    myCs: 58,
    myMulti: 2,
    myItems: ['3020', '3040', '6657', '3089', '3157'],
    myAugs: [augF, augD, augA],
  });

  const m8 = buildStandardRoster({
    myChamp: kindred,
    myTeam: 200,
    myWin: false,
    myLevel: 15,
    mySpells: [4, 7],
    myKda: [11, 8, 13],
    myDmg: 31200,
    myTaken: 21000,
    myMit: 12500,
    myGold: 14800,
    myCs: 44,
    myMulti: 2,
    myItems: ['3006', '6672', '3031', '3036'],
    myAugs: [],
    includeDuo3: false,
  });

  const demoMatches: DetailedMatch[] = [
    {
      gameId: 'demo-88000',
      gameCreation: now - 14 * min,
      gameDurationSec: 115,
      queueId: 0,
      queueName: '海克斯大乱斗(自定义)',
      isMayhem: true,
      isRemake: true,
      source: 'demo',
      me: remakeMe,
      participants: [remakeMe],
    },
    {
      gameId: 'demo-88001',
      gameCreation: now - 42 * min,
      gameDurationSec: 1195,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      isRemake: false,
      source: 'demo',
      ...m2,
    },
    {
      gameId: 'demo-88002',
      gameCreation: now - 78 * min,
      gameDurationSec: 1120,
      queueId: 2410,
      queueName: '海克斯大乱斗 巅峰赛',
      isMayhem: true,
      isRemake: false,
      source: 'demo',
      ...m3,
    },
    {
      gameId: 'demo-88003',
      gameCreation: now - 115 * min,
      gameDurationSec: 492,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      isRemake: false,
      source: 'demo',
      ...m4,
    },
    {
      gameId: 'demo-88004',
      gameCreation: now - 142 * min,
      gameDurationSec: 587,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      isRemake: false,
      source: 'demo',
      ...m5,
    },
    {
      gameId: 'demo-88005',
      gameCreation: now - 7 * hr,
      gameDurationSec: 1064,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      isRemake: false,
      source: 'demo',
      ...m6,
    },
    {
      gameId: 'demo-88006',
      gameCreation: now - 8 * hr,
      gameDurationSec: 1010,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      isRemake: false,
      source: 'demo',
      ...m7,
    },
    {
      gameId: 'demo-88007',
      gameCreation: now - 12 * hr,
      gameDurationSec: 1080,
      queueId: 450,
      queueName: '极地大乱斗',
      isMayhem: false,
      isRemake: false,
      source: 'demo',
      ...m8,
    },
  ];

  const matches = mayhemOnly ? demoMatches.filter((m) => m.isMayhem) : demoMatches;
  const valid = matches.filter((m) => !m.isRemake);
  const wins = valid.filter((m) => m.me.win).length;
  const totalGames = valid.length;

  return {
    ok: true,
    channel: 'demo',
    serverName: '艾欧尼亚（模拟演示）',
    summoner: {
      puuid,
      gameName,
      tagLine,
      displayName,
      summonerLevel: 386,
      profileIconId: 5028,
      serverName: '艾欧尼亚',
      soloRank: '翡翠 II 64LP',
      flexRank: '铂金 I 42LP',
    },
    matches,
    stats: {
      totalGames,
      wins,
      winRate: totalGames > 0 ? Math.round((wins / totalGames) * 100) : 0,
      avgKda: '3.68',
      avgDpm: 2460,
      streak: 2,
      topChampions: [
        { championId: viego, games: 2, wins: 2, winRate: 100 },
        { championId: jinx, games: 1, wins: 1, winRate: 100 },
        { championId: ryze, games: 1, wins: 1, winRate: 100 },
      ],
      topAugments: [
        { augmentId: augE, games: 3, wins: 2, winRate: 67 },
        { augmentId: augB, games: 3, wins: 3, winRate: 100 },
        { augmentId: augD, games: 3, wins: 2, winRate: 67 },
      ],
    },
    hasMore: false,
  };
}

export function createDemoLiveScout(db: GameDatabase): LiveTenPlayerScoutResult {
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

  return {
    ok: true,
    channel: 'demo',
    updatedAt: new Date().toISOString(),
    allies: [
      { puuid: 'sim-self', riotId: '海克斯大乱斗玩家#艾欧尼亚', team: 'ally', championId: jinx, recentGames: 12, recentWinRate: 75, mayhemGames: 10, mayhemWinRate: 80, avgKda: '5.12', streak: 4, badge: '4连胜大腿', topChampionIds: [jinx, lux, brand] },
      { puuid: 'demo-p2', riotId: '光辉炮台#艾欧尼亚', team: 'ally', championId: lux, recentGames: 12, recentWinRate: 58, mayhemGames: 8, mayhemWinRate: 63, avgKda: '3.94', streak: 2, badge: '稳定上分', topChampionIds: [lux, seraphine, brand] },
      { puuid: 'demo-p3', riotId: '深海锚钩#黑色玫瑰', team: 'ally', championId: nautilus, recentGames: 10, recentWinRate: 60, mayhemGames: 7, mayhemWinRate: 57, avgKda: '3.45', streak: 1, badge: '发挥平稳', topChampionIds: [nautilus, ornn, mundo] },
      { puuid: 'demo-p5', riotId: '星籁歌姬#国服', team: 'ally', championId: seraphine, recentGames: 12, recentWinRate: 67, mayhemGames: 9, mayhemWinRate: 67, avgKda: '4.60', streak: 3, badge: '3连胜', topChampionIds: [seraphine, soraka, lux] },
      { puuid: 'demo-p6', riotId: '复仇焰魂#联盟一区', team: 'ally', championId: brand, recentGames: 10, recentWinRate: 40, mayhemGames: 6, mayhemWinRate: 33, avgKda: '2.25', streak: -3, badge: '3连败', topChampionIds: [brand, lux, jinx] },
    ],
    enemies: [
      { puuid: 'demo-e3', riotId: '山隐之焰#祖安', team: 'enemy', championId: ornn, recentGames: 12, recentWinRate: 67, mayhemGames: 10, mayhemWinRate: 70, avgKda: '4.10', streak: 3, badge: '高胜率绝活', topChampionIds: [ornn, nautilus, mundo] },
      { puuid: 'demo-e7', riotId: '祖安狂人#艾欧尼亚', team: 'enemy', championId: mundo, recentGames: 10, recentWinRate: 50, mayhemGames: 5, mayhemWinRate: 60, avgKda: '2.85', streak: 0, badge: '发挥平稳', topChampionIds: [mundo, ornn] },
      { puuid: 'demo-e8', riotId: '众星之子#黑色玫瑰', team: 'enemy', championId: soraka, recentGames: 12, recentWinRate: 75, mayhemGames: 11, mayhemWinRate: 73, avgKda: '5.40', streak: 5, badge: '5连胜大腿', topChampionIds: [soraka, seraphine] },
      { puuid: 'demo-e5', riotId: '影流之主#黑色玫瑰', team: 'enemy', championId: zed, recentGames: 12, recentWinRate: 42, mayhemGames: 8, mayhemWinRate: 38, avgKda: '2.40', streak: -2, badge: '发挥平稳', topChampionIds: [zed, kaisa] },
      { puuid: 'demo-e9', riotId: '虚空之女#联盟二区', team: 'enemy', championId: kaisa, recentGames: 12, recentWinRate: 58, mayhemGames: 9, mayhemWinRate: 56, avgKda: '3.78', streak: 1, badge: '发挥平稳', topChampionIds: [kaisa, jinx] },
    ],
  };
}
