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

export function createDefaultSettings(): AppSettings {
  return {
    scanHotkey: 'Alt+F',
    toggleOverlayHotkey: 'Alt+H',
    toggleClickThroughHotkey: 'Alt+L',
    overlayVisible: true,
    overlayClickThrough: false,
    overlayOpacity: 0.92,
    overlaySide: 'right',
    autoScanEnabled: true,
    autoScanIntervalMs: 2500,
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
      : `${cleanQuery}#国服`;
  const [gameName, tagLine = '艾欧尼亚'] = displayName.split('#');
  const puuid = cleanQuery && cleanQuery !== 'sim-self' ? `demo-${gameName}` : 'sim-self';

  const jinx = db.championById.get('Jinx')?.key ?? 222;
  const brand = db.championById.get('Brand')?.key ?? 63;
  const lux = db.championById.get('Lux')?.key ?? 99;
  const ornn = db.championById.get('Ornn')?.key ?? 516;
  const zeri = db.championById.get('Zeri')?.key ?? 221;
  const kindred = db.championById.get('Kindred')?.key ?? 203;
  const neeko = db.championById.get('Neeko')?.key ?? 518;
  const seraphine = db.championById.get('Seraphine')?.key ?? 147;
  const nautilus = db.championById.get('Nautilus')?.key ?? 111;
  const zed = db.championById.get('Zed')?.key ?? 238;

  const augA = findAugId(db, ['ScopierWeapons', '更万用的瞄准镜'], 0);
  const augB = findAugId(db, ['CriticalRhythm', '暴击律动'], 1);
  const augC = findAugId(db, ['Upgrade_IE', '升级：无尽之刃'], 2);
  const augD = findAugId(db, ['Recursion', '循环往复'], 3);
  const augE = findAugId(db, ['BladeWaltz', '利刃华尔兹'], 4);
  const augF = findAugId(db, ['JeweledGauntlet', '珠光护手'], 5);

  const makeParticipant = (
    p: Partial<MatchParticipantDetail> & { puuid: string; riotId: string; championId: number; teamId: number; win: boolean }
  ): MatchParticipantDetail => ({
    kills: 10,
    deaths: 6,
    assists: 16,
    damageDealt: 36500,
    damageTaken: 21000,
    healingDone: 4200,
    goldEarned: 16800,
    cs: 62,
    itemIds: ['3006', '6676', '3031', '3085', '3036'],
    augmentIds: [augA, augB, augC],
    ...p,
  });

  const demoMatches: DetailedMatch[] = [
    {
      gameId: 'demo-88001',
      gameCreation: Date.now() - 35 * 60 * 1000,
      gameDurationSec: 1120,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      source: 'demo',
      me: makeParticipant({
        puuid,
        riotId: displayName,
        championId: jinx,
        teamId: 100,
        win: true,
        kills: 19,
        deaths: 4,
        assists: 22,
        damageDealt: 62400,
        itemIds: ['3006', '6676', '3031', '3085', '3036', '3072'],
        augmentIds: [augA, augB, augC],
      }),
      participants: [
        makeParticipant({ puuid, riotId: displayName, championId: jinx, teamId: 100, win: true, kills: 19, deaths: 4, assists: 22, damageDealt: 62400, augmentIds: [augA, augB, augC] }),
        makeParticipant({ puuid: 'demo-p2', riotId: displayName === '光辉炮台#艾欧尼亚' ? '海克斯大乱斗玩家#艾欧尼亚' : '光辉炮台#艾欧尼亚', championId: lux, teamId: 100, win: true, kills: 11, deaths: 6, assists: 28, damageDealt: 48900, itemIds: ['3020', '6655', '4645', '3089', '3135'], augmentIds: [augF, augD] }),
        makeParticipant({ puuid: 'demo-p3', riotId: displayName === '深海锚钩#黑色玫瑰' ? '寒冰射手#艾欧尼亚' : '深海锚钩#黑色玫瑰', championId: nautilus, teamId: 100, win: true, kills: 4, deaths: 8, assists: 34, damageDealt: 18500, damageTaken: 61200, itemIds: ['3111', '3084', '2504', '3075'], augmentIds: [augD] }),
        makeParticipant({ puuid: 'demo-p4', riotId: displayName === '祖安花火#11451' ? '圣枪游侠#国服' : '祖安花火#11451', championId: zeri, teamId: 100, win: true, kills: 14, deaths: 5, assists: 17, damageDealt: 45200, augmentIds: [augB, augE] }),
        makeParticipant({ puuid: 'demo-p5', riotId: displayName === '星籁歌姬#国服' ? '风暴之怒#艾欧尼亚' : '星籁歌姬#国服', championId: seraphine, teamId: 100, win: true, kills: 5, deaths: 4, assists: 38, damageDealt: 24100, healingDone: 18600, augmentIds: [augD] }),
        makeParticipant({ puuid: 'demo-e1', riotId: displayName === '永猎双子#峡谷之巅' ? '探险家#峡谷之巅' : '永猎双子#峡谷之巅', championId: kindred, teamId: 200, win: false, kills: 13, deaths: 9, assists: 11, damageDealt: 42300, augmentIds: [augE, augB] }),
        makeParticipant({ puuid: 'demo-e2', riotId: displayName === '万花通灵#比尔吉沃特' ? '九尾妖狐#比尔吉沃特' : '万花通灵#比尔吉沃特', championId: neeko, teamId: 200, win: false, kills: 8, deaths: 11, assists: 16, damageDealt: 33800, augmentIds: [augD, augF] }),
        makeParticipant({ puuid: 'demo-e3', riotId: displayName === '山隐之焰#祖安' ? '熔岩巨兽#祖安' : '山隐之焰#祖安', championId: ornn, teamId: 200, win: false, kills: 3, deaths: 10, assists: 19, damageDealt: 19200, damageTaken: 68400, augmentIds: [augD] }),
        makeParticipant({ puuid: 'demo-e4', riotId: displayName === '复仇焰魂#联盟一区' ? '远古巫灵#联盟一区' : '复仇焰魂#联盟一区', championId: brand, teamId: 200, win: false, kills: 10, deaths: 12, assists: 15, damageDealt: 51400, augmentIds: [augF] }),
        makeParticipant({ puuid: 'demo-e5', riotId: displayName === '影流之主#黑色玫瑰' ? '刀锋之影#黑色玫瑰' : '影流之主#黑色玫瑰', championId: zed, teamId: 200, win: false, kills: 11, deaths: 11, assists: 9, damageDealt: 36100, augmentIds: [augE] }),
      ],
    },
    {
      gameId: 'demo-88002',
      gameCreation: Date.now() - 2 * 60 * 60 * 1000,
      gameDurationSec: 1245,
      queueId: 2410,
      queueName: '海克斯大乱斗 巅峰赛',
      isMayhem: true,
      source: 'demo',
      me: makeParticipant({
        puuid,
        riotId: displayName,
        championId: neeko,
        teamId: 100,
        win: true,
        kills: 13,
        deaths: 6,
        assists: 25,
        damageDealt: 54100,
        itemIds: ['3020', '2503', '4645', '3157', '3089'],
        augmentIds: [augD, augF, augA],
      }),
      participants: [
        makeParticipant({ puuid, riotId: displayName, championId: neeko, teamId: 100, win: true, kills: 13, deaths: 6, assists: 25, damageDealt: 54100, augmentIds: [augD, augF, augA] }),
        makeParticipant({ puuid: 'demo-p6', riotId: '海克斯老司机#艾欧尼亚', championId: brand, teamId: 100, win: true, kills: 15, deaths: 8, assists: 24, damageDealt: 60200, augmentIds: [augF] }),
        makeParticipant({ puuid: 'demo-e6', riotId: '乱斗战神#联盟二区', championId: kindred, teamId: 200, win: false, kills: 12, deaths: 10, assists: 14, damageDealt: 44800, augmentIds: [augE] }),
      ],
    },
    {
      gameId: 'demo-88003',
      gameCreation: Date.now() - 5 * 60 * 60 * 1000,
      gameDurationSec: 1080,
      queueId: 450,
      queueName: '极地大乱斗',
      isMayhem: false,
      source: 'demo',
      me: makeParticipant({
        puuid,
        riotId: displayName,
        championId: kindred,
        teamId: 200,
        win: false,
        kills: 9,
        deaths: 8,
        assists: 14,
        damageDealt: 31200,
        itemIds: ['3006', '6672', '3031', '3036'],
        augmentIds: [],
      }),
      participants: [
        makeParticipant({ puuid, riotId: displayName, championId: kindred, teamId: 200, win: false, kills: 9, deaths: 8, assists: 14, damageDealt: 31200, augmentIds: [] }),
        makeParticipant({ puuid: 'demo-p7', riotId: '极地常客#艾欧尼亚', championId: ornn, teamId: 100, win: true, kills: 5, deaths: 5, assists: 29, damageDealt: 22100, augmentIds: [] }),
      ],
    },
  ];

  const matches = mayhemOnly ? demoMatches.filter((m) => m.isMayhem) : demoMatches;
  const wins = matches.filter((m) => m.me.win).length;
  const totalGames = matches.length;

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
      serverName: '艾欧尼亚（模拟）',
      soloRank: '翡翠 II 64LP',
      flexRank: '铂金 I 42LP',
    },
    matches,
    stats: {
      totalGames,
      wins,
      winRate: totalGames > 0 ? Math.round((wins / totalGames) * 100) : 0,
      avgKda: '5.67',
      avgDpm: 2680,
      streak: 2,
      topChampions: [
        { championId: jinx, games: 1, wins: 1, winRate: 100 },
        { championId: neeko, games: 1, wins: 1, winRate: 100 },
        { championId: kindred, games: 1, wins: 0, winRate: 0 },
      ],
      topAugments: [
        { augmentId: augD, games: 2, wins: 2, winRate: 100 },
        { augmentId: augA, games: 2, wins: 2, winRate: 100 },
        { augmentId: augF, games: 1, wins: 1, winRate: 100 },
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
