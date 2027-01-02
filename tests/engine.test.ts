import { describe, expect, it } from 'vitest';
import { defaultDatabase } from '../src/data/database';
import { evaluateAugmentChoices, rankAllAugmentsForChampion } from '../src/engine/augmentEngine';
import { recommendBuild } from '../src/engine/buildEngine';
import { computePresetCalibration, normalizedToPixels } from '../src/engine/calibration';
import { evaluateChampSelect } from '../src/engine/champSelectEngine';
import {
  buildHorseChatLines,
  computeHorseScore,
  evaluateHorseMatchup,
} from '../src/engine/horseEngine';
import { matchAugmentFromOcrText } from '../src/engine/ocrMatcher';
import { analyzePostMatch, aggregateHistoryStats } from '../src/engine/postMatchEngine';
import {
  computeComprehensivePlayerReport,
  computeMatchMetrics,
} from '../src/engine/matchAnalytics';
import {
  createDemoLiveScout,
  createDemoPlayerLookup,
  createSeedHistory,
  createSimulatorChampSelect,
} from '../src/engine/simulator';
import {
  buildCandidateLockfiles,
  parseLeagueClientCommandLine,
  parseLockfileContent,
  parseRegistryInstallPath,
} from '../electron/services/lcuService';
import {
  getQueueMeta,
  parseLcuGame,
  parseSgpGame,
  parseSummonerSearchQuery,
  resolveTencentSgpServer,
  summarizePlayerMatches,
} from '../electron/services/sgpService';

describe('Offline Official Patch 16.24.1 zh_CN Database', () => {
  it('loads all 244 KIWI augments, 170+ champions, clean Howling Abyss items, and ARAM summoners', () => {
    expect(defaultDatabase.augments.length).toBeGreaterThanOrEqual(240);
    expect(defaultDatabase.champions.length).toBeGreaterThanOrEqual(170);
    expect(defaultDatabase.items.length).toBeGreaterThanOrEqual(100);
    expect(defaultDatabase.summoners.length).toBeGreaterThanOrEqual(8);

    const jinx = defaultDatabase.championById.get('Jinx');
    expect(jinx).toBeDefined();
    expect(jinx?.name).toBe('金克丝');
    expect(jinx?.damageType).toBe('ad');
  });
});

describe('Offline Augment 3-Pick-1 Scoring & Combo Synergy Engine', () => {
  it('ranks marksman crit/range augments well above enchanter augments for Jinx', () => {
    const jinx = defaultDatabase.championById.get('Jinx')!;
    const scopier = defaultDatabase.augments.find((a) => a.apiName === 'ARAM_ScopierWeapons')!;
    const critRhythm = defaultDatabase.augments.find((a) => a.apiName === 'CriticalRhythm')!;
    const allForYou = defaultDatabase.augments.find((a) => a.apiName === 'ARAM_AllForYou')!;

    const result = evaluateAugmentChoices({
      champion: jinx,
      offeredAugments: [allForYou, critRhythm, scopier],
      pickedAugments: [],
      db: defaultDatabase,
    });

    expect(result.recommendations[0].augment.apiName).toBe('ARAM_ScopierWeapons');
    expect(result.recommendations[2].augment.apiName).toBe('ARAM_AllForYou');
    expect(result.recommendations[0].score).toBeGreaterThan(result.recommendations[2].score + 15);
    expect(result.rerollAdvice.shouldReroll).toBe(false);
  });

  it('dynamically boosts crit augments for an AP mage after Jeweled Gauntlet (珠光护手) is picked', () => {
    const lux = defaultDatabase.championById.get('Lux')!;
    const jeweled = defaultDatabase.augments.find(
      (a) => /JeweledGauntlet/i.test(a.apiName) || a.name.includes('珠光护手')
    );
    const critCard = defaultDatabase.augments.find((a) => a.apiName === 'CriticalRhythm')!;

    if (jeweled) {
      const before = evaluateAugmentChoices({
        champion: lux,
        offeredAugments: [critCard],
        pickedAugments: [],
        db: defaultDatabase,
      }).recommendations[0];

      const after = evaluateAugmentChoices({
        champion: lux,
        offeredAugments: [critCard],
        pickedAugments: [jeweled],
        db: defaultDatabase,
      }).recommendations[0];

      expect(after.score).toBeGreaterThan(before.score + 10);
      expect(after.synergyTags).toContain('珠光法暴联动');
    }
  });

  it('ranks full 244 augments for any champion without NaN or out-of-range scores', () => {
    const ornn = defaultDatabase.championById.get('Ornn')!;
    const ranked = rankAllAugmentsForChampion(ornn, defaultDatabase);
    expect(ranked.length).toBe(defaultDatabase.augments.length);
    for (const item of ranked) {
      expect(Number.isFinite(item.score)).toBe(true);
      expect(item.score).toBeGreaterThanOrEqual(35);
      expect(item.score).toBeLessThanOrEqual(99);
    }
  });
});

describe('Dynamic Augment-Aware Build Engine', () => {
  it('promotes linked upgrade item (升级：无尽之刃) to core slot 1 and recommends anti-heal vs healers', () => {
    const jinx = defaultDatabase.championById.get('Jinx')!;
    const upgradeIe = defaultDatabase.augments.find((a) => a.apiName === 'ARAM_Upgrade_IE')!;
    const soraka = defaultDatabase.championById.get('Soraka')!;
    const mundo = defaultDatabase.championById.get('DrMundo')!;
    const ornn = defaultDatabase.championById.get('Ornn')!;

    const build = recommendBuild({
      champion: jinx,
      pickedAugments: [upgradeIe],
      enemyChampions: [soraka, mundo, ornn],
      db: defaultDatabase,
    });

    expect(build.coreItems[0].item.id).toBe('3031'); // 无尽之刃
    expect(build.coreItems[0].forcedByAugment).toBe(upgradeIe.name);
    expect(build.situationalItems.some((s) => s.item.traits.includes('antiHeal'))).toBe(true);
  });
});

describe('Champ Select Advisor', () => {
  it('warns about missing frontline and highlights tank bench swap gap-filler', () => {
    const simCs = createSimulatorChampSelect(defaultDatabase);
    const advice = evaluateChampSelect(simCs, defaultDatabase);
    expect(advice.compSummary.tankCount).toBe(0);
    expect(advice.compSummary.warnings.length).toBeGreaterThan(0);
    expect(advice.benchSuggestions[0].fillsGap).toBe(true);
  });
});

describe('Offline Chinese OCR Fuzzy Augment Matcher', () => {
  it('recovers official KIWI augments from noisy/misread Chinese OCR strings', () => {
    const cases: Array<[string, string]> = [
      ['更方用的描准镜', '更万用的瞄准镜'],
      ['白银 升级收集着', '升级：收集者'],
      ['暴击津动', '暴击律动'],
      ['物理传魔法', '物理转魔法'],
      ['[新] 蛋白粉奶昔', '蛋白粉奶昔'],
    ];

    for (const [noisy, expected] of cases) {
      const res = matchAugmentFromOcrText(noisy, defaultDatabase.augments);
      expect(res.best).not.toBeNull();
      expect(res.best?.augment.name).toBe(expected);
      expect(res.best!.confidence).toBeGreaterThanOrEqual(0.65);
    }
  });
});

describe('Multi-Resolution Calibration Geometry', () => {
  it('generates horizontally symmetric, in-bounds title boxes across 1080p, 2K, 16:10, and 21:9 ultrawide', () => {
    const resolutions: Array<[number, number]> = [
      [1920, 1080],
      [2560, 1440],
      [3840, 2160],
      [2560, 1600],
      [3440, 1440],
    ];

    for (const [w, h] of resolutions) {
      const cal = computePresetCalibration(w, h);
      expect(cal.slots.length).toBe(3);

      const p0 = normalizedToPixels(cal.slots[0], w, h);
      const p1 = normalizedToPixels(cal.slots[1], w, h);
      const p2 = normalizedToPixels(cal.slots[2], w, h);

      // Center slot should sit centered horizontally on screen
      const centerMid = p1.x + p1.width / 2;
      expect(Math.abs(centerMid - w / 2)).toBeLessThanOrEqual(3);

      // Left and right slots should be strictly ordered and symmetric around center
      expect(p0.x + p0.width).toBeLessThan(p1.x);
      expect(p1.x + p1.width).toBeLessThan(p2.x);
      const leftDist = (p1.x + p1.width / 2) - (p0.x + p0.width / 2);
      const rightDist = (p2.x + p2.width / 2) - (p1.x + p1.width / 2);
      expect(Math.abs(leftDist - rightDist)).toBeLessThanOrEqual(4);
    }
  });
});

describe('China WeGame LCU Command-Line & Lockfile Parser', () => {
  it('extracts port, token, and Chinese install path from WeGame LeagueClientUx command line', () => {
    const wegameCmd =
      '"D:\\WeGameApps\\英雄联盟\\LeagueClient\\LeagueClientUx.exe" "--riotclient-auth-token=abc" "--app-port=54321" "--remoting-auth-token=My_Token-9988" "--install-directory=D:\\WeGameApps\\英雄联盟\\LeagueClient"';
    const creds = parseLeagueClientCommandLine(wegameCmd);
    expect(creds).not.toBeNull();
    expect(creds?.port).toBe(54321);
    expect(creds?.password).toBe('My_Token-9988');
    expect(creds?.installDir).toContain('英雄联盟');
  });

  it('parses standard LCU lockfile content', () => {
    const creds = parseLockfileContent('LeagueClient:12345:61234:SecretPass_123:https');
    expect(creds).toEqual({
      port: 61234,
      password: 'SecretPass_123',
      protocol: 'https',
    });
  });

  it('extracts Tencent LOL install path from Windows reg.exe query output and expands lockfile candidates', () => {
    const regOut = `
HKEY_CURRENT_USER\\Software\\Tencent\\LOL
    InstallPath    REG_SZ    E:\\Games\\英雄联盟
`;
    const installDir = parseRegistryInstallPath(regOut);
    expect(installDir).toBe('E:\\Games\\英雄联盟');
    const candidates = buildCandidateLockfiles(installDir!);
    expect(candidates).toContain('E:\\Games\\英雄联盟\\LeagueClient\\lockfile');
    expect(candidates).toContain('E:\\Games\\英雄联盟\\lockfile');
  });
});

describe('China SGP & LCU Match Lookup Engine', () => {
  it('resolves Tencent China SGP clusters including prefixed and legacy server IDs', () => {
    expect(resolveTencentSgpServer('HN1')?.serverName).toBe('艾欧尼亚');
    expect(resolveTencentSgpServer('TENCENT_HN10')?.baseUrl).toContain('hn10-k8s-sgp.lol.qq.com:21019');
    expect(resolveTencentSgpServer('NJ100')?.serverName).toBe('联盟一区');
    expect(resolveTencentSgpServer('BGP2')?.serverName).toBe('峡谷之巅');
    expect(resolveTencentSgpServer('HN2')?.platformKey).toBe('TENCENT_NJ100');
    expect(resolveTencentSgpServer('UNKNOWN_REGION')).toBeNull();
  });

  it('classifies ARAM Mayhem and standard queues accurately', () => {
    expect(getQueueMeta(2400)).toEqual({ name: '海克斯大乱斗', isMayhem: true });
    expect(getQueueMeta(2410)).toEqual({ name: '海克斯大乱斗 巅峰赛', isMayhem: true });
    expect(getQueueMeta(450)).toEqual({ name: '极地大乱斗', isMayhem: false });
  });

  it('parses self, Riot ID (ASCII and full-width hash), PUUID, and plain name queries', () => {
    expect(parseSummonerSearchQuery('')).toEqual({ type: 'self' });
    expect(parseSummonerSearchQuery('破晓狙击手#1024')).toEqual({
      type: 'riotId',
      gameName: '破晓狙击手',
      tagLine: '1024',
    });
    expect(parseSummonerSearchQuery('极地老法师＃8888')).toEqual({
      type: 'riotId',
      gameName: '极地老法师',
      tagLine: '8888',
    });
    expect(parseSummonerSearchQuery('puuid:abc-123')).toEqual({
      type: 'puuid',
      puuid: 'abc-123',
    });
    expect(parseSummonerSearchQuery('纯名字查询')).toEqual({
      type: 'name',
      name: '纯名字查询',
    });
  });

  it('normalizes 10-player China SGP SUMMARY matches and LCU fallback games with augments and summarizes stats', () => {
    const sgpRaw = {
      json: {
        gameId: 99001122,
        gameCreation: Date.now() - 1800_000,
        gameDuration: 960,
        queueId: 2400,
        participants: Array.from({ length: 10 }, (_, idx) => ({
          puuid: `p-${idx}`,
          riotIdGameName: `玩家${idx}`,
          riotIdTagline: `100${idx}`,
          teamId: idx < 5 ? 100 : 200,
          championId: idx === 0 ? 222 : 103 + idx,
          win: idx < 5,
          kills: idx === 0 ? 18 : 6,
          deaths: idx === 0 ? 4 : 7,
          assists: idx === 0 ? 14 : 9,
          totalDamageDealtToChampions: idx === 0 ? 48000 : 22000,
          totalDamageTaken: 16000,
          totalHeal: 2500,
          goldEarned: 15800,
          totalMinionsKilled: 40,
          neutralMinionsKilled: 0,
          item0: 3031,
          item1: 3094,
          item2: 3006,
          item3: 0,
          playerAugment1: 484,
          playerAugment2: 240,
          playerAugment3: 0,
        })),
      },
    };

    const parsedSgp = parseSgpGame(sgpRaw, 'p-0');
    expect(parsedSgp).not.toBeNull();
    expect(parsedSgp?.source).toBe('sgp');
    expect(parsedSgp?.isMayhem).toBe(true);
    expect(parsedSgp?.participants.length).toBe(10);
    expect(parsedSgp?.me.riotId).toBe('玩家0#1000');
    expect(parsedSgp?.me.itemIds).toEqual(['3031', '3094', '3006']);
    expect(parsedSgp?.me.augmentIds).toEqual([484, 240]);

    const lcuRaw = {
      gameId: 99001123,
      gameCreation: Date.now() - 3600_000,
      gameDuration: 900,
      queueId: 2400,
      participantIdentities: [
        { participantId: 1, player: { puuid: 'p-0', gameName: '玩家0', tagLine: '1000' } },
      ],
      participants: [
        {
          participantId: 1,
          teamId: 100,
          championId: 222,
          stats: {
            win: false,
            kills: 10,
            deaths: 6,
            assists: 12,
            totalDamageDealtToChampions: 30000,
            totalDamageTaken: 14000,
            item0: 3031,
            playerAugment1: 484,
          },
        },
      ],
    };

    const parsedLcu = parseLcuGame(lcuRaw, 'p-0');
    expect(parsedLcu).not.toBeNull();
    expect(parsedLcu?.source).toBe('lcu');
    expect(parsedLcu?.me.augmentIds).toEqual([484]);

    const summary = summarizePlayerMatches([parsedSgp!, parsedLcu!]);
    expect(summary.totalGames).toBe(2);
    expect(summary.wins).toBe(1);
    expect(summary.winRate).toBe(50);
    expect(summary.streak).toBe(1);
    expect(summary.topChampions[0].championId).toBe(222);
    expect(summary.topAugments[0]).toEqual({ augmentId: 484, games: 2, wins: 1, winRate: 50 });
  });
});

describe('Post-Match Analyzer & Personal History Aggregator', () => {
  it('computes match grade and aggregates personal win rate & augment history', () => {
    const seed = createSeedHistory(defaultDatabase);
    const analysis = analyzePostMatch(seed[0], defaultDatabase);
    expect(analysis.score).toBeGreaterThanOrEqual(75);
    expect(analysis.dpm).toBeGreaterThan(2000);

    const summary = aggregateHistoryStats(seed);
    expect(summary.totalGames).toBe(3);
    expect(summary.wins).toBe(2);
    expect(summary.winRate).toBe(67);
    expect(summary.topAugments.length).toBeGreaterThan(0);
  });
});

describe('Editorial Match Analytics & Career Report Engine', () => {
  it('excludes remakes from winrate/score, computes shares/conversion/session record, and tracks recurring duo teammates', () => {
    const demo = createDemoPlayerLookup(defaultDatabase);
    const report = computeComprehensivePlayerReport(demo.matches);

    expect(report.totalSampled).toBe(8);
    expect(report.remakeGames).toBe(1);
    expect(report.validGames).toBe(7);
    expect(report.wins + report.losses).toBe(7);
    expect(report.avgScore).toBeGreaterThan(55);
    expect(report.avgKillParticipation).toBeGreaterThan(40);
    expect(report.avgDamageShare).toBeGreaterThan(15);
    expect(Number(report.damageConversion)).toBeGreaterThan(0.5);
    expect(report.estimatedRating).toBeGreaterThanOrEqual(1400);
    expect(report.estimatedRating).toBeLessThanOrEqual(2750);

    // Remake row gets null score and remake badge
    const remakeMetrics = computeMatchMetrics(demo.matches[0]);
    expect(remakeMetrics.isRemake).toBe(true);
    expect(remakeMetrics.matchScore).toBeNull();
    expect(remakeMetrics.badges.some((b) => b.label === '疑似重开')).toBe(true);

    // Viego carry row gets quadra-kill and high score
    const viegoMetrics = computeMatchMetrics(demo.matches[1]);
    expect(viegoMetrics.isRemake).toBe(false);
    expect(viegoMetrics.matchScore).toBeGreaterThanOrEqual(75);
    expect(viegoMetrics.badges.some((b) => b.label === '四杀')).toBe(true);

    // Current session groups continuous matches (< 3h apart)
    expect(report.sessionRecord.games).toBe(4);
    expect(report.sideDistribution.blueGames + report.sideDistribution.redGames).toBe(8);

    // Recurring duo teammates (>= 2 games together)
    expect(report.recentTeammates.length).toBeGreaterThanOrEqual(2);
    expect(report.recentTeammates[0].games).toBeGreaterThanOrEqual(5);

    // Career champion & augment breakdowns
    expect(report.championStats.length).toBeGreaterThanOrEqual(5);
    expect(report.augmentStats.length).toBeGreaterThan(0);
    expect(report.queueStats.length).toBeGreaterThanOrEqual(2);
  });
});

describe('China ARAM Mayhem Global Win-Rate Stats Integration (aramhex-data)', () => {
  it('loads 64M+ valid China server matches, Mayhem-exclusive items, and Bayesian-smoothed lookups', () => {
    expect(defaultDatabase.globalStatsMeta).not.toBeNull();
    expect(defaultDatabase.globalStatsMeta!.validMatches).toBeGreaterThan(50_000_000);
    expect(defaultDatabase.globalStatsMeta!.license).toBe('CC BY-NC 4.0');

    // Jinx (222) champion global stats & rank
    const jinxStat = defaultDatabase.getChampionGlobalStat(222);
    expect(jinxStat).not.toBeNull();
    expect(jinxStat!.winRate).toBeGreaterThan(40);
    expect(jinxStat!.winRate).toBeLessThan(65);
    expect(jinxStat!.games).toBeGreaterThan(100_000);
    expect(jinxStat!.rank).toBeGreaterThanOrEqual(1);
    expect(jinxStat!.rank).toBeLessThanOrEqual(defaultDatabase.champions.length);

    // Champion x Augment empirical stats + Bayesian smoothing
    const scopier = defaultDatabase.augments.find((a) => a.apiName === 'ARAM_ScopierWeapons')!;
    const augStat = defaultDatabase.getAugmentGlobalStat(222, scopier.id);
    expect(augStat).not.toBeNull();
    expect(augStat!.games).toBeGreaterThan(1000);
    expect(Number.isFinite(augStat!.smoothedWinRate)).toBe(true);
    expect(Number.isFinite(augStat!.winRateDelta)).toBe(true);

    // Mayhem-exclusive item 123430 (毁坏仪式) merged into offline item database
    const mayhemItem = defaultDatabase.itemById.get('123430');
    expect(mayhemItem).toBeDefined();
    expect(mayhemItem!.name).toBe('毁坏仪式');

    // Core builds resolve cleanly for Jinx & Yasuo
    const jinxBuilds = defaultDatabase.getCoreBuildsGlobal(222);
    expect(jinxBuilds.length).toBeGreaterThanOrEqual(1);
    expect(jinxBuilds[0].items.length).toBe(3);
    expect(jinxBuilds[0].winRate).toBeGreaterThan(40);

    // Engines populate real global stats fields end-to-end
    const jinx = defaultDatabase.championById.get('Jinx')!;
    const evalRes = evaluateAugmentChoices({
      champion: jinx,
      offeredAugments: [scopier],
      pickedAugments: [],
      db: defaultDatabase,
    });
    expect(evalRes.recommendations[0].globalWinRate).toBeDefined();
    expect(evalRes.recommendations[0].globalGames).toBeGreaterThan(1000);

    const buildRes = recommendBuild({
      champion: jinx,
      pickedAugments: [],
      db: defaultDatabase,
    });
    expect(buildRes.globalCoreBuilds && buildRes.globalCoreBuilds.length).toBeGreaterThanOrEqual(1);
    expect(buildRes.coreItems[0].winRate).toBeGreaterThan(40);

    const simCs = createSimulatorChampSelect(defaultDatabase);
    const csAdvice = evaluateChampSelect(simCs, defaultDatabase);
    expect(csAdvice.globalStat).not.toBeNull();
    expect(csAdvice.spellPairWinRate).toBeGreaterThan(40);
    expect(csAdvice.benchSuggestions[0].globalWinRate).toBeGreaterThan(35);
  });
});

describe('Ally & Enemy Top/Bottom Horse Rating & Chat Broadcast Engine', () => {
  it('ranks allies and enemies into top/bottom horses and formats clean chat lines', () => {
    const strong = computeHorseScore({
      recentGames: 12,
      recentWinRate: 75,
      mayhemGames: 10,
      mayhemWinRate: 80,
      avgKda: '5.1',
      streak: 4,
    });
    expect(strong.tier).toBe('top');
    expect(strong.label).toBe('上等马');
    expect(strong.score).toBeGreaterThanOrEqual(70);

    const mid = computeHorseScore({
      recentGames: 12,
      recentWinRate: 58,
      avgKda: '3.4',
      streak: 1,
    });
    expect(mid.tier).toBe('mid');
    expect(mid.label).toBe('中等马');
    expect(mid.score).toBeGreaterThanOrEqual(48);
    expect(mid.score).toBeLessThan(70);

    const weak = computeHorseScore({
      recentGames: 10,
      recentWinRate: 30,
      mayhemGames: 8,
      mayhemWinRate: 25,
      avgKda: '1.6',
      streak: -4,
    });
    expect(weak.tier).toBe('bottom');
    expect(weak.label).toBe('牛马');
    expect(weak.score).toBeLessThan(34);

    const lower = computeHorseScore({
      recentGames: 10,
      recentWinRate: 42,
      avgKda: '2.4',
      streak: 0,
    });
    expect(lower.tier).toBe('lower');
    expect(lower.label).toBe('下等马');

    const hidden = computeHorseScore({
      recentGames: 0,
      recentWinRate: 50,
      avgKda: '-',
      streak: 0,
    });
    expect(hidden.tier).toBe('unknown');
    expect(hidden.label).toBe('隐身马');

    const demoScout = createDemoLiveScout(defaultDatabase);
    const report = evaluateHorseMatchup({
      allies: demoScout.allies,
      enemies: demoScout.enemies,
      db: defaultDatabase,
    });
    const allLabels = [...report.allies.players, ...report.enemies.players].map((p) => p.horseLabel);
    expect(allLabels).not.toContain('中上马');
    expect(report.allies.topHorse?.championName).toBe('金克丝');
    expect(report.allies.bottomHorse?.championName).toBe('布兰德');
    expect(report.allies.bottomHorse?.horseLabel).toBe('牛马');
    expect(report.enemies.topHorse?.championName).toBe('索拉卡');
    expect(report.enemies.bottomHorse?.championName).toBe('劫');
    expect(report.enemies.bottomHorse?.horseLabel).toBe('牛马');

    // Default polite anti-report mode (enabled by default to avoid verbal-abuse reports)
    const politeSummary = buildHorseChatLines(report, {
      scope: 'both',
      detail: 'summary',
      anonymous: true,
      polite: true,
    });
    expect(politeSummary.length).toBe(2);
    expect(politeSummary[0]).toContain('核心大腿:金克丝');
    expect(politeSummary[0]).toContain('状态低迷:布兰德');
    expect(politeSummary[0]).not.toContain('牛马');
    expect(politeSummary[0]).not.toContain('海克斯大乱斗玩家');

    // Classic horse copy when user explicitly toggles off polite mode
    const summaryLines = buildHorseChatLines(report, {
      scope: 'both',
      detail: 'summary',
      anonymous: false,
      polite: false,
    });
    expect(summaryLines.length).toBe(2);
    expect(summaryLines[0]).toContain('[我方]');
    expect(summaryLines[0]).toContain('上等马:金克丝');
    expect(summaryLines[0]).toContain('牛马:布兰德');
    expect(summaryLines[1]).toContain('[敌方]');
    expect(summaryLines[1]).toContain('上等马:索拉卡');
    expect(summaryLines[1]).toContain('牛马:劫');

    const fullLines = buildHorseChatLines(report, {
      scope: 'both',
      detail: 'full',
      anonymous: false,
      polite: false,
    });
    expect(fullLines.length).toBe(4);
    expect(fullLines.join('\n')).toContain('▼牛马:布兰德');
    expect(fullLines.join('\n')).toContain('▼牛马:劫');
    expect(fullLines.join('\n')).not.toContain('中上马');

    const anonLines = buildHorseChatLines(report, {
      scope: 'allies',
      detail: 'summary',
      anonymous: true,
      polite: false,
    });
    expect(anonLines.length).toBe(1);
    expect(anonLines[0]).not.toContain('海克斯大乱斗玩家');
    expect(anonLines[0]).toContain('金克丝');

    // Custom horse tier labels & score thresholds
    const customRules = {
      labels: {
        top: '大爹',
        mid: '稳健哥',
        lower: '小坑',
        bottom: '大冤种',
        unknown: '神秘人',
      },
      thresholds: {
        topMin: 75,
        midMin: 55,
        lowerMin: 40,
      },
    };
    const customReport = evaluateHorseMatchup({
      allies: demoScout.allies,
      enemies: demoScout.enemies,
      db: defaultDatabase,
      rules: customRules,
    });
    expect(customReport.allies.topHorse?.horseLabel).toBe('大爹');
    expect(customReport.allies.bottomHorse?.horseLabel).toBe('大冤种');
    const customChat = buildHorseChatLines(customReport, {
      scope: 'allies',
      detail: 'summary',
      anonymous: true,
      polite: false,
      rules: customRules,
    });
    expect(customChat[0]).toContain('大爹:金克丝');
    expect(customChat[0]).toContain('大冤种:布兰德');
  });
});

describe('Online Global Win-Rate Sync & Hot-Reload', () => {
  it('compiles aramhex-data payload and hot-reloads database without restart', async () => {
    const { compileAramHexGlobalStats } = await import(
      '../electron/services/globalStatsSyncService'
    );
    const { createDatabaseWithGlobalStats } = await import('../src/data/database');

    const compiled = compileAramHexGlobalStats({
      latest: {
        patch: '16.25.1',
        seq: 999,
        snapshot_at: '2026-12-30T12:00:00Z',
        matches: 71230000,
      },
      ahHeroes: {
        '222': { win_rate: 0.5621, pick_rate: 0.0812, games: 500000, rank: 1 },
      },
      ahHighHeroes: {
        '222': { win_rate: 0.579, games: 40000, rank: 1 },
      },
      ahHeroAugs: {
        '222': {
          '1001': { win_rate: 0.612, games: 12000 },
        },
      },
      ahCoreBuilds: {
        '222': [{ items: [3031, 3085, 3036], win: 0.591, pick: 0.145, games: 24000 }],
      },
    });

    expect(compiled.meta.patch).toBe('16.25.1');
    expect(compiled.meta.seq).toBe(999);
    expect(compiled.meta.validMatches).toBe(71230000);
    expect(compiled.champions['222'].w).toBe(56.21);

    const hotDb = createDatabaseWithGlobalStats(compiled);
    expect(hotDb.globalStatsMeta?.patch).toBe('16.25.1');
    expect(hotDb.getChampionGlobalStat(222)?.winRate).toBe(56.21);
    expect(hotDb.getCoreBuildsGlobal(222)[0]?.items).toEqual(['3031', '3085', '3036']);
  });
});

describe('Windows Anti-Cheat & Safe Settings Defaults', () => {
  it('keeps PowerShell scripts pure 7-bit ASCII, enforces Unicode/UIPI chat guards, and sets safe defaults', async () => {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const { createDefaultSettings } = await import('../src/engine/simulator');

    const defaults = createDefaultSettings();
    expect(defaults.chatSendHotkey).toBe('PageDown');
    expect(defaults.autoScanEnabled).toBe(false);
    expect(defaults.autoScanIntervalMs).toBeGreaterThanOrEqual(4500);
    expect(defaults.strictReadOnlyMode).toBe(false);
    expect(defaults.autoShowOverlayOnMatch).toBe(true);
    expect(defaults.minimizeToTray).toBe(false);
    expect(defaults.launchAtStartup).toBe(false);
    expect(defaults.horseChat).toEqual({
      scope: 'both',
      detail: 'summary',
      polite: true,
      anonymous: true,
    });
    expect(defaults.horseRules).toEqual({
      labels: {
        top: '上等马',
        mid: '中等马',
        lower: '下等马',
        bottom: '牛马',
        unknown: '隐身马',
      },
      thresholds: {
        topMin: 70,
        midMin: 48,
        lowerMin: 34,
      },
    });

    const content = await fs.readFile(
      path.resolve(process.cwd(), 'electron/scripts/winrt-ocr.ps1'),
      'utf8'
    );
    for (let i = 0; i < content.length; i++) {
      expect(content.charCodeAt(i), `winrt-ocr.ps1 char index ${i}`).toBeLessThan(128);
    }

    const chatScript = await fs.readFile(
      path.resolve(process.cwd(), 'electron/scripts/send-game-chat.ps1'),
      'utf8'
    );
    for (let i = 0; i < chatScript.length; i++) {
      expect(chatScript.charCodeAt(i), `send-game-chat.ps1 char index ${i}`).toBeLessThan(128);
    }
    expect(chatScript).toContain('KEYEVENTF_UNICODE');
    expect(chatScript).toContain('GetForegroundWindow');
    expect(chatScript).toContain('UIPI_BLOCKED');
    expect(chatScript).not.toContain('Clipboard');
  });
});

describe('3-Pick-1 & 4-Pick-1 (Maestro Jhin) Adaptive Support', () => {
  it('computes non-overlapping 3-slot and 4-slot calibration presets across aspect ratios', async () => {
    const { computePresetCalibration, ensureCalibrationSlots4 } = await import(
      '../src/engine/calibration'
    );

    for (const [w, h] of [
      [1920, 1080],
      [2560, 1440],
      [2560, 1600],
      [3440, 1440],
    ] as const) {
      const cal = computePresetCalibration(w, h);
      expect(cal.slots.length).toBe(3);
      expect(cal.layoutMode).toBe('auto');
      const s4 = ensureCalibrationSlots4(cal);
      expect(s4.length).toBe(4);
      // Verify slots4 are strictly ordered left-to-right with zero overlap and within [0, 1]
      for (let i = 0; i < 4; i++) {
        expect(s4[i].x).toBeGreaterThanOrEqual(0);
        expect(s4[i].x + s4[i].width).toBeLessThanOrEqual(1);
        if (i > 0) {
          expect(s4[i].x).toBeGreaterThan(s4[i - 1].x + s4[i - 1].width);
        }
      }
    }
  });

  it('auto-detects 4-card vs 3-card screens via selectBestOcrLayout and evaluates 4 offered augments', async () => {
    const { selectBestOcrLayout } = await import('../src/engine/ocrMatcher');

    // Scenario A: 4-card Maestro Jhin screen -> 4-slot boxes hit 4 distinct augments, 3-slot boxes miss/garble
    const maestroPicked = selectBestOcrLayout(
      [
        { slotIndex: 0, rawText: '破', matchedAugmentId: null, confidence: 0, candidates: [] },
        { slotIndex: 1, rawText: '升级', matchedAugmentId: 101, confidence: 0.55, candidates: [] },
        { slotIndex: 2, rawText: '', matchedAugmentId: null, confidence: 0, candidates: [] },
      ],
      [
        { slotIndex: 0, rawText: '暴击律动', matchedAugmentId: 201, confidence: 0.96, candidates: [] },
        { slotIndex: 1, rawText: '珠光护手', matchedAugmentId: 202, confidence: 0.95, candidates: [] },
        { slotIndex: 2, rawText: '升级：无尽之刃', matchedAugmentId: 203, confidence: 0.94, candidates: [] },
        { slotIndex: 3, rawText: '全心为你', matchedAugmentId: 204, confidence: 0.91, candidates: [] },
      ]
    );
    expect(maestroPicked.layout).toBe(4);
    expect(maestroPicked.slots.length).toBe(4);

    // Scenario B: Standard 3-card screen -> 3-slot boxes hit 3 augments cleanly, 4-slot boxes hit <= 1
    const standardPicked = selectBestOcrLayout(
      [
        { slotIndex: 0, rawText: '暴击律动', matchedAugmentId: 201, confidence: 0.97, candidates: [] },
        { slotIndex: 1, rawText: '珠光护手', matchedAugmentId: 202, confidence: 0.96, candidates: [] },
        { slotIndex: 2, rawText: '全心为你', matchedAugmentId: 204, confidence: 0.92, candidates: [] },
      ],
      [
        { slotIndex: 0, rawText: '律', matchedAugmentId: null, confidence: 0, candidates: [] },
        { slotIndex: 1, rawText: '珠光', matchedAugmentId: 202, confidence: 0.65, candidates: [] },
        { slotIndex: 2, rawText: '护手', matchedAugmentId: 202, confidence: 0.62, candidates: [] },
        { slotIndex: 3, rawText: '', matchedAugmentId: null, confidence: 0, candidates: [] },
      ]
    );
    expect(standardPicked.layout).toBe(3);
    expect(standardPicked.slots.length).toBe(3);

    // Augment decision engine cleanly scores and ranks 4 offered augments (#1..#4)
    const jinx = defaultDatabase.championById.get('Jinx')!;
    const fourOffered = defaultDatabase.augments.filter((a) => a.rarity === 'gold').slice(0, 4);
    const decision = evaluateAugmentChoices({
      champion: jinx,
      offeredAugments: fourOffered,
      pickedAugments: [],
      allyChampions: [jinx],
      enemyChampions: [],
      db: defaultDatabase,
    });
    expect(decision.recommendations.length).toBe(4);
    expect(decision.recommendations.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
  });
});

describe('ChampSelect Scout Freshness & Clipboard Broadcast Guard (v1.6.1)', () => {
  it('never uses stale gameflow teamOne/teamTwo during ChampSelect, Lobby, or EndOfGame', async () => {
    const { resolveScoutSourceMode } = await import('../electron/services/sgpService');

    expect(resolveScoutSourceMode('ChampSelect', 'ChampSelect')).toBe('champ-select');
    expect(resolveScoutSourceMode('InProgress', 'ChampSelect')).toBe('champ-select');
    expect(resolveScoutSourceMode('ChampSelect', 'Lobby')).toBe('champ-select');
    expect(resolveScoutSourceMode('Lobby', 'Lobby')).toBe('none');
    expect(resolveScoutSourceMode('EndOfGame', 'EndOfGame')).toBe('none');
    expect(resolveScoutSourceMode('Idle', 'None')).toBe('none');
    expect(resolveScoutSourceMode('InProgress', 'GameStart')).toBe('in-progress');
    expect(resolveScoutSourceMode('InProgress', 'InProgress')).toBe('in-progress');
    expect(resolveScoutSourceMode('InProgress', 'Reconnect')).toBe('in-progress');
  });

  it('rejects previous-match scout data in ChampSelect and syncs live champion swaps', async () => {
    const { buildChampSelectRosterKey, selectFreshHorseInputs } = await import(
      '../src/engine/horseEngine'
    );

    const newLobbyTeammates = [
      {
        puuid: 'new-p1',
        summonerName: '新队友一#111',
        championId: 222,
        recentGames: 10,
        recentWinRate: 70,
        avgKda: '4.50',
        avgDamageShare: 22,
        streak: 3,
        badge: '3连胜大腿',
        note: '',
      },
      {
        puuid: 'new-p2',
        summonerName: '新队友二#222',
        championId: 99,
        recentGames: 10,
        recentWinRate: 40,
        avgKda: '2.10',
        avgDamageShare: 18,
        streak: -2,
        badge: '发挥平稳',
        note: '',
      },
    ];

    // Order-independent roster key ignores placeholder slot-* entries
    expect(
      buildChampSelectRosterKey([
        ...newLobbyTeammates.slice().reverse(),
        { ...newLobbyTeammates[0], puuid: 'slot-0' },
      ])
    ).toBe('new-p1,new-p2');

    // Scenario A: Stale scout from last game (different PUUIDs + sourcePhase InProgress + enemies)
    const staleScout = {
      ok: true,
      channel: 'sgp' as const,
      sourcePhase: 'InProgress' as const,
      updatedAt: new Date().toISOString(),
      allies: [
        {
          puuid: 'old-game-p1',
          riotId: '上把大腿#999',
          team: 'ally' as const,
          championId: 157,
          recentGames: 12,
          recentWinRate: 83,
          mayhemGames: 8,
          mayhemWinRate: 88,
          avgKda: '5.60',
          streak: 6,
          badge: '6连胜大腿',
          topChampionIds: [],
        },
      ],
      enemies: [
        {
          puuid: 'old-enemy-1',
          riotId: '上把对手#888',
          team: 'enemy' as const,
          championId: 238,
          recentGames: 12,
          recentWinRate: 75,
          mayhemGames: 6,
          mayhemWinRate: 75,
          avgKda: '4.10',
          streak: 3,
          badge: '3连胜',
          topChampionIds: [],
        },
      ],
    };

    const guarded = selectFreshHorseInputs({
      phase: 'ChampSelect',
      liveScout: staleScout,
      champSelectTeammates: newLobbyTeammates,
    });
    expect(guarded.isStaleScout).toBe(true);
    expect(guarded.allies.map((a) => a.puuid)).toEqual(['new-p1', 'new-p2']);
    expect(guarded.enemies).toEqual([]);

    // Scenario B: Fresh ChampSelect scout matching current lobby -> syncs bench champion swap (222 -> 81)
    const freshChampSelectScout = {
      ok: true,
      channel: 'sgp' as const,
      sourcePhase: 'ChampSelect' as const,
      updatedAt: new Date().toISOString(),
      allies: [
        {
          puuid: 'new-p1',
          riotId: '队友 new-p',
          team: 'ally' as const,
          championId: 222,
          recentGames: 12,
          recentWinRate: 75,
          mayhemGames: 9,
          mayhemWinRate: 78,
          avgKda: '4.80',
          streak: 4,
          badge: '4连胜大腿',
          topChampionIds: [222],
        },
      ],
      enemies: [],
    };
    const swappedTeammates = [
      { ...newLobbyTeammates[0], championId: 81 }, // swapped to Ezreal on bench
      newLobbyTeammates[1],
    ];
    const synced = selectFreshHorseInputs({
      phase: 'ChampSelect',
      liveScout: freshChampSelectScout,
      champSelectTeammates: swappedTeammates,
    });
    expect(synced.isStaleScout).toBe(false);
    expect(synced.allies[0].championId).toBe(81);
    expect(synced.allies[0].riotId).toBe('新队友一#111');
  });

  it('formats concise 2-line broadcast into single-line clipboard text and preserves multi-line for long full rosters', async () => {
    const { formatClipboardBroadcast } = await import('../src/engine/horseEngine');

    const summary = formatClipboardBroadcast([
      '[我方] 核心大腿:金克丝 胜率72% KDA4.6 | 状态低迷:布兰德 胜率35% KDA1.8',
      '[敌方] 核心大腿:拉克丝 胜率69% KDA5.1 | 状态起伏:亚索 胜率41% KDA2.1',
    ]);
    expect(summary).not.toContain('\n');
    expect(summary).toContain(' ｜ ');

    const fullRoster = formatClipboardBroadcast([
      '[我方1] ★大腿:金克丝(72%) / 稳健:拉克丝(55%) / 稳健:娜美(52%)',
      '[我方2] ▼起伏:石头人(44%) / ▼低迷:布兰德(33%)',
      '[敌方1] ★大腿:女警(70%) / 稳健:泽拉斯(56%) / 稳健:锤石(51%)',
      '[敌方2] ▼起伏:盖伦(42%) / ▼低迷:亚索(31%)',
    ]);
    expect(fullRoster.split('\n').length).toBe(4);
  });
});

describe('Data-Driven Build Engine & Holdings Pipeline (v1.7.0)', () => {
  it('guarantees zero invalid IDs, zero duplicates, and zero LoL exclusive-group conflicts across all 173 champions x 3 variants', () => {
    const forbiddenIds = new Set([
      '3026', // GA (not on Map 12)
      '3193', // Gargoyle (removed)
      '6697', // Old SR Hubris ID (Map 12 uses 126697)
      '228002', // Wooglet quest reward
      '223069',
      '226668',
      '994403',
      '3400',
    ]);
    const exclusiveGroups = [
      ['3003', '3004', '3119', '2526'],
      ['3036', '3033', '6694', '3071', '3302'],
      ['3135', '3137', '4010'],
      ['3156', '3053', '6673', '3003'],
      ['3074', '3748', '6698', '6631'],
    ];

    for (const champ of defaultDatabase.champions) {
      for (const variantIdx of [0, 1, 2]) {
        const build = recommendBuild({
          champion: champ,
          pickedAugments: [],
          selectedBuildIndex: variantIdx,
          db: defaultDatabase,
        });
        expect(build.boots, `${champ.id} boots`).toBeDefined();
        expect(build.coreItems.length, `${champ.id}#${variantIdx} core`).toBe(3);
        expect(build.situationalItems.length, `${champ.id}#${variantIdx} sit`).toBe(3);

        const sixItems = [
          ...build.coreItems.map((x) => x.item.id),
          ...build.situationalItems.map((x) => x.item.id),
        ];
        expect(new Set(sixItems).size, `${champ.id}#${variantIdx} unique`).toBe(6);

        for (const id of [build.starter?.id, build.boots.id, ...sixItems].filter(Boolean) as string[]) {
          expect(forbiddenIds.has(id), `${champ.id}#${variantIdx} forbidden ${id}`).toBe(false);
          expect(defaultDatabase.itemById.has(id), `${champ.id}#${variantIdx} exists ${id}`).toBe(true);
        }

        for (const group of exclusiveGroups) {
          const hits = sixItems.filter((id) => group.includes(id));
          expect(hits.length, `${champ.id}#${variantIdx} exclusive group ${hits.join(',')}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('never recommends AD items to enchanter supports under any enemy composition', () => {
    const adOnlyIds = new Set(['3072', '6333', '3139', '3036', '3156', '6676']);
    const enchanters = ['Sona', 'Nami', 'Lulu', 'Soraka', 'Janna', 'Yuumi', 'Milio', 'Karma'];
    const enemyPresets = [
      [],
      ['Ornn', 'DrMundo', 'Malphite', 'Soraka', 'Sona'],
      ['Lux', 'Brand', 'Xerath', 'Syndra', 'Ahri'],
      ['Jinx', 'Jhin', 'Lucian', 'Yasuo', 'Zed'],
    ];

    for (const champId of enchanters) {
      const champ = defaultDatabase.championById.get(champId)!;
      for (const enemies of enemyPresets) {
        const enemyChamps = enemies.map((id) => defaultDatabase.championById.get(id)!);
        const build = recommendBuild({
          champion: champ,
          pickedAugments: [],
          enemyChampions: enemyChamps,
          db: defaultDatabase,
        });
        const allIds = [
          ...build.coreItems.map((x) => x.item.id),
          ...build.situationalItems.map((x) => x.item.id),
        ];
        for (const id of allIds) {
          expect(adOnlyIds.has(id), `${champId} should never get AD item ${id}`).toBe(false);
        }
      }
    }
  });

  it('uses real China-server boots, adapts tank boots to enemy damage, and aligns dual-archetype variant switches', () => {
    // Jhin -> Swifties (3009), NOT Berserker's Greaves (3006)
    const jhin = defaultDatabase.championById.get('Jhin')!;
    const jhinBuild = recommendBuild({ champion: jhin, pickedAugments: [], db: defaultDatabase });
    expect(jhinBuild.boots.id).toBe('3009');
    expect(jhinBuild.bootsMeta?.pickRate).toBeGreaterThan(40);
    expect(jhinBuild.globalCoreBuilds?.[0].tag).toBe('主流稳健');
    expect(jhinBuild.globalCoreBuilds?.[0].pickRate).toBeGreaterThan(15);

    // Ezreal -> Ionian Boots (3158)
    const ezreal = defaultDatabase.championById.get('Ezreal')!;
    const ezBuild = recommendBuild({ champion: ezreal, pickedAugments: [], db: defaultDatabase });
    expect(ezBuild.boots.id).toBe('3158');

    // Ornn adapts Mercs (3111) -> Plated Steelcaps (3047) vs 3+ AD team
    const ornn = defaultDatabase.championById.get('Ornn')!;
    const ornnDefault = recommendBuild({ champion: ornn, pickedAugments: [], db: defaultDatabase });
    expect(ornnDefault.boots.id).toBe('3111');
    const ornnVsAd = recommendBuild({
      champion: ornn,
      pickedAugments: [],
      enemyChampions: ['Jinx', 'Jhin', 'Lucian', 'Soraka', 'DrMundo'].map(
        (id) => defaultDatabase.championById.get(id)!
      ),
      db: defaultDatabase,
    });
    expect(ornnVsAd.boots.id).toBe('3047');

    // Lux & Brand default to high-pick mainstream build rather than low-sample snowball outlier
    const lux = defaultDatabase.championById.get('Lux')!;
    const luxBuild = recommendBuild({ champion: lux, pickedAugments: [], db: defaultDatabase });
    expect(luxBuild.globalCoreBuilds?.[0].tag).toBe('主流稳健');
    expect(luxBuild.globalCoreBuilds?.[0].pickRate).toBeGreaterThan(10);
    expect(luxBuild.globalCoreBuilds?.[1].tag).toBe('高胜率');

    // Malphite switching #0 (AP) -> #1 (Tank) flips starter, boots, and situational items consistently
    const malphite = defaultDatabase.championById.get('Malphite')!;
    const apMalph = recommendBuild({
      champion: malphite,
      pickedAugments: [],
      selectedBuildIndex: 0,
      db: defaultDatabase,
    });
    const tankMalph = recommendBuild({
      champion: malphite,
      pickedAugments: [],
      selectedBuildIndex: 1,
      db: defaultDatabase,
    });
    expect(apMalph.boots.id).toBe('3020');
    expect(apMalph.situationalItems.some((s) => s.item.id === '3084')).toBe(false);
    expect(tankMalph.starter?.id).toBe('2051');
    expect(['3111', '3047']).toContain(tankMalph.boots.id);

    // Kai'Sa switching #0 (AP) -> #1 (On-Hit AD) flips boots from Sorc Shoes (3020) to Berserker's (3006)
    const kaisa = defaultDatabase.championById.get('Kaisa')!;
    const apKaisa = recommendBuild({
      champion: kaisa,
      pickedAugments: [],
      selectedBuildIndex: 0,
      db: defaultDatabase,
    });
    const adKaisa = recommendBuild({
      champion: kaisa,
      pickedAugments: [],
      selectedBuildIndex: 1,
      db: defaultDatabase,
    });
    expect(apKaisa.boots.id).toBe('3020');
    expect(adKaisa.boots.id).toBe('3006');
  });

  it('promotes empirical augment-item synergies (命运之武器) and compiles holdings/Tear merges cleanly in online sync', async () => {
    const jinx = defaultDatabase.championById.get('Jinx')!;
    const weaponOfDestiny = defaultDatabase.augmentById.get(3081)!;
    expect(weaponOfDestiny).toBeDefined();

    const build = recommendBuild({
      champion: jinx,
      pickedAugments: [weaponOfDestiny],
      db: defaultDatabase,
    });
    expect(build.coreItems[0].item.id).toBe('3153'); // 破败王者之刃
    expect(build.coreItems[0].forcedByAugment).toBe(weaponOfDestiny.name);
    expect(build.coreItems[0].delta).toBeGreaterThan(5);
    expect(build.augmentItemSynergies?.length).toBeGreaterThanOrEqual(1);

    // All Upgrade_* augments resolve to real Map 12 items
    for (const augId of [1379, 2143, 2140, 2157, 3150]) {
      const aug = defaultDatabase.augmentById.get(augId)!;
      expect(aug.linkedItemId, `augment ${aug.name} linkedItemId`).toBeTruthy();
      expect(defaultDatabase.itemById.has(aug.linkedItemId!)).toBe(true);
    }

    // Online sync Tear merge + boot/starter/augment-item compilation + quest item exclusion
    const { compileAramHexGlobalStats } = await import(
      '../electron/services/globalStatsSyncService'
    );
    const { createDatabaseWithGlobalStats } = await import('../src/data/database');
    const compiled = compileAramHexGlobalStats({
      latest: { patch: '16.25', seq: 31, snapshot_at: '2027-01-02T00:00:00Z', matches: 65000000 },
      ahHeroes: { '37': { win_rate: 0.54, pick_rate: 0.05, games: 100000, rank: 2 } },
      ahItemMeta: {
        '2526': { category: 'complete_equipment', total: 2250, name: '耳语头环' },
        '6621': { category: 'complete_equipment', total: 2500, name: '黎明核心' },
        '228002': { category: 'other', total: 6000, name: '沃格勒特的巫师帽' },
      },
      ahHeroItemHoldings: {
        '37': {
          '3158': { games: 40000, wins: 22000, win_rate: 0.55 },
          '3020': { games: 10000, wins: 5000, win_rate: 0.5 },
          '3112': { games: 9000, wins: 5100, win_rate: 0.5667 },
          '2526': { games: 5000, wins: 2300, win_rate: 0.46 },
          '2530': { games: 45000, wins: 25200, win_rate: 0.56 },
          '228002': { games: 1000, wins: 700, win_rate: 0.7 },
          '3400': { games: 2000, wins: 1000, win_rate: 0.5 },
        },
      },
      ahHeroAugmentItems: {
        '37': {
          '3081': {
            baseline: { games: 100000, wins: 54000 },
            items: [
              {
                item: '6621',
                games: 4000,
                wins: 2360,
                low_sample: false,
                control: { games: 90000, wins: 49500 },
              },
            ],
          },
        },
      },
    });

    const hotDb = createDatabaseWithGlobalStats(compiled);
    expect(hotDb.getHeroBootsGlobal(37)[0]).toMatchObject({ itemId: '3158', pickRate: 80 });
    expect(hotDb.getHeroStartersGlobal(37)[0]?.itemId).toBe('3112');
    // 2526 (5000g) + 2530 (45000g) merged cleanly to 50000 games (50% pickRate, 55% WR)
    const tearItem = hotDb.getItemGlobalStat(37, '2526');
    expect(tearItem?.games).toBe(50000);
    expect(tearItem?.winRate).toBe(55);
    expect(hotDb.getItemGlobalStat(37, '228002')).toBeNull();
    expect(hotDb.getItemGlobalStat(37, '3400')).toBeNull();
    expect(hotDb.getAugmentItemsGlobal(37, 3081)[0]).toMatchObject({
      itemId: '6621',
      winRate: 59,
      delta: 4,
    });
  });
});

describe('Full-Repo CR Regression Suite (v1.7.1)', () => {
  it('guards disk global-stats cache against pre-v1.7 schema shadowing and older patch downgrades', async () => {
    const {
      comparePatchVersion,
      isGlobalStatsOverrideCompatibleAndNewer,
    } = await import('../electron/services/globalStatsSyncService');

    expect(comparePatchVersion('16.25', '16.9')).toBe(1);
    expect(comparePatchVersion('16.25.1', '16.25')).toBe(1);
    expect(comparePatchVersion('16.24', '16.25')).toBe(-1);
    expect(comparePatchVersion('16.25', '16.25')).toBe(0);

    const makeDataset = (patch: string, seq: number, withV17Holdings: boolean) => {
      const champions: Record<string, any> = {};
      const heroBoots: Record<string, any> = {};
      const heroStarters: Record<string, any> = {};
      for (let i = 1; i <= 60; i++) {
        champions[String(i)] = { w: 50, p: 2, g: 1000, r: i, hw: null, hg: 0, hr: null };
        if (withV17Holdings) {
          heroBoots[String(i)] = [{ i: '3020', w: 51, p: 60, g: 600 }];
          heroStarters[String(i)] = [{ i: '3112', w: 52, p: 20, g: 200 }];
        }
      }
      return {
        meta: {
          source: 'test',
          repoUrl: 'https://github.com/czgreat/aramhex-data',
          license: 'CC BY-NC 4.0',
          patch,
          seq,
          snapshotAt: '2027-01-01T00:00:00Z',
          validMatches: 60000000,
          collectedMatches: 60000000,
          regions: ['CN'],
          highBandMinRank: 20,
          highBandMinGames: 10,
        },
        champions,
        heroAugments: {},
        coreBuilds: {},
        heroItems: {},
        heroSpells: {},
        ...(withV17Holdings ? { heroBoots, heroStarters } : {}),
      };
    };

    const bundledMeta = { patch: '16.25', seq: 30 };
    // Reject pre-v1.7 cache missing heroBoots/heroStarters even if seq is higher
    expect(
      isGlobalStatsOverrideCompatibleAndNewer(makeDataset('16.25', 99, false), bundledMeta)
    ).toBe(false);
    // Reject older patch even with v1.7 holdings
    expect(
      isGlobalStatsOverrideCompatibleAndNewer(makeDataset('16.24', 99, true), bundledMeta)
    ).toBe(false);
    // Reject same patch + equal seq
    expect(
      isGlobalStatsOverrideCompatibleAndNewer(makeDataset('16.25', 30, true), bundledMeta)
    ).toBe(false);
    // Accept same patch + strictly newer seq with v1.7 holdings
    expect(
      isGlobalStatsOverrideCompatibleAndNewer(makeDataset('16.25', 31, true), bundledMeta)
    ).toBe(true);
    // Accept newer patch with v1.7 holdings
    expect(
      isGlobalStatsOverrideCompatibleAndNewer(makeDataset('16.26', 1, true), bundledMeta)
    ).toBe(true);
  });

  it('matches active LiveClient player without undefined===undefined bug and resolves case-insensitive champion keys', async () => {
    const { findActiveLivePlayer, resolveLiveChampionKey } = await import(
      '../electron/services/liveClientService'
    );

    const allPlayers = [
      {
        championName: '金克丝',
        rawChampionName: 'game_character_displayname_Jinx',
        summonerName: '',
        riotId: 'PlayerOne#1111',
        riotIdGameName: 'PlayerOne',
        riotIdTagLine: '1111',
        team: 'ORDER' as const,
        level: 6,
        items: [],
        scores: { kills: 1, deaths: 2, assists: 3 },
      },
      {
        championName: '费德提克',
        rawChampionName: 'game_character_displayname_FiddleSticks',
        summonerName: '',
        riotId: 'SameName#2222',
        riotIdGameName: 'SameName',
        riotIdTagLine: '2222',
        team: 'CHAOS' as const,
        level: 7,
        items: [],
        scores: { kills: 5, deaths: 1, assists: 8 },
      },
      {
        championName: '拉克斯',
        rawChampionName: 'game_character_displayname_Lux',
        summonerName: '',
        riotId: 'SameName#9999',
        riotIdGameName: 'SameName',
        riotIdTagLine: '9999',
        team: 'CHAOS' as const,
        level: 7,
        items: [],
        scores: { kills: 2, deaths: 2, assists: 4 },
      },
    ];

    // Active player has empty/missing summonerName — must match SameName#2222, NOT allPlayers[0] or SameName#9999!
    const matched = findActiveLivePlayer(
      {
        riotId: 'SameName#2222',
        riotIdGameName: 'SameName',
        riotIdTagLine: '2222',
        level: 7,
        currentGold: 1200,
      },
      allPlayers
    );
    expect(matched?.riotId).toBe('SameName#2222');

    // Case-insensitive rawChampionName resolution ("FiddleSticks" -> Fiddlesticks key 9)
    expect(resolveLiveChampionKey(matched!, defaultDatabase)).toBe(9);
  });

  it('excludes remake matches from SGP player winrate/KDA/streak summaries and resolves non-match scout mode to none', async () => {
    const { summarizePlayerMatches, resolveScoutSourceMode } = await import(
      '../electron/services/sgpService'
    );

    const makeMatch = (id: string, win: boolean, isRemake: boolean) => ({
      gameId: id,
      gameCreation: Date.now(),
      gameDurationSec: isRemake ? 160 : 980,
      queueId: 2400,
      queueName: '海克斯大乱斗',
      isMayhem: true,
      isRemake,
      source: 'sgp' as const,
      me: {
        puuid: 'p1',
        riotId: 'Test#1',
        teamId: 100,
        championId: 222,
        champLevel: 16,
        win,
        kills: isRemake ? 0 : 10,
        deaths: isRemake ? 0 : 5,
        assists: isRemake ? 0 : 10,
        damageDealt: isRemake ? 500 : 28000,
        damageTaken: 10000,
        damageSelfMitigated: 5000,
        healingDone: 1500,
        goldEarned: 12000,
        cs: 40,
        itemIds: [],
        augmentIds: [],
        spell1Id: 4,
        spell2Id: 32,
        doubleKills: 0,
        tripleKills: 0,
        quadraKills: 0,
        pentaKills: 0,
        largestMultiKill: 1,
      },
      participants: [],
    });

    // Latest match is a remake (win=false), followed by 2 real wins -> must show 2 games, 100% WR, +2 streak!
    const stats = summarizePlayerMatches([
      makeMatch('g3', false, true),
      makeMatch('g2', true, false),
      makeMatch('g1', true, false),
    ]);
    expect(stats.totalGames).toBe(2);
    expect(stats.wins).toBe(2);
    expect(stats.winRate).toBe(100);
    expect(stats.streak).toBe(2);

    // Pure-remake history returns 0 valid games instead of false 0% winrate loss
    const onlyRemake = summarizePlayerMatches([makeMatch('g4', false, true)]);
    expect(onlyRemake.totalGames).toBe(0);
    expect(onlyRemake.streak).toBe(0);

    // Unknown gameflow phase outside ChampSelect/InProgress returns 'none'
    expect(resolveScoutSourceMode('Disconnected', '')).toBe('none');
    expect(resolveScoutSourceMode('Lobby', '')).toBe('none');
  });

  it('clamps normalizedToPixels strictly inside image bounds, guards non-match horse inputs, and adapts 4-card copy', async () => {
    const { normalizedToPixels } = await import('../src/engine/calibration');
    const { selectFreshHorseInputs } = await import('../src/engine/horseEngine');

    // Extreme right/bottom edge rect must never overflow imageWidth/imageHeight
    const edge = normalizedToPixels({ x: 0.998, y: 0.998, width: 0.2, height: 0.2 }, 1920, 1080);
    expect(edge.x + edge.width).toBeLessThanOrEqual(1920);
    expect(edge.y + edge.height).toBeLessThanOrEqual(1080);
    expect(edge.width).toBeGreaterThanOrEqual(16);
    expect(edge.height).toBeGreaterThanOrEqual(12);

    // Non-match phases must never leak stale scout players
    const leaked = selectFreshHorseInputs({
      phase: 'Lobby',
      liveScout: {
        ok: true,
        sourcePhase: 'InProgress',
        updatedAt: '2027-01-01T00:00:00Z',
        allies: [
          {
            puuid: 'old-1',
            riotId: 'Old#1',
            team: 'ally',
            championId: 222,
            recentGames: 10,
            recentWinRate: 80,
            mayhemGames: 5,
            mayhemWinRate: 80,
            avgKda: '5.0',
            streak: 4,
            badge: '4连胜',
            topChampionIds: [222],
          },
        ],
        enemies: [],
        channel: 'sgp',
      },
    });
    expect(leaked.allies).toEqual([]);
    expect(leaked.enemies).toEqual([]);
    expect(leaked.isStaleScout).toBe(true);

    // 4-card augment decision uses dynamic card count copy instead of hardcoded "三张卡"/"其余两张卡"
    const jinx = defaultDatabase.championById.get('Jinx')!;
    const fourWeakOrNormal = defaultDatabase.augments.filter((a) => a.rarity === 'silver').slice(0, 4);
    const decision = evaluateAugmentChoices({
      champion: jinx,
      offeredAugments: fourWeakOrNormal,
      pickedAugments: [],
      allyChampions: [jinx],
      enemyChampions: [],
      db: defaultDatabase,
    });
    expect(decision.rerollAdvice.detail).not.toContain('三张卡');
    expect(decision.rerollAdvice.detail).not.toContain('其余两张卡');
  });
});

describe('In-App Auto-Updater & Release Manifest Pipeline (v1.8.0)', () => {
  it('compares semver versions and enforces strict manifest, URL, filename & SHA-256 security guards', async () => {
    const {
      BINARY_DOWNLOAD_MIRRORS,
      buildMirrorDownloadUrls,
      compareSemver,
      isAllowedExternalReleaseUrl,
      validateUpdateManifest,
    } = await import('../electron/services/appUpdateService');

    expect(compareSemver('1.10.0', '1.8.0')).toBe(1);
    expect(compareSemver('v1.8.0', '1.8.0')).toBe(0);
    expect(compareSemver('1.8.0', '1.8.0-beta.1')).toBe(1);
    expect(compareSemver('1.7.1', '1.8.0')).toBe(-1);

    expect(isAllowedExternalReleaseUrl('https://github.com/wtm0424/hexbox/releases/tag/v1.8.0')).toBe(true);
    expect(isAllowedExternalReleaseUrl('https://evil.example.com/HexPilot.exe')).toBe(false);
    expect(isAllowedExternalReleaseUrl('javascript:alert(1)')).toBe(false);

    const validHash = 'a'.repeat(64);
    const validManifest = {
      version: '1.8.0',
      tag: 'v1.8.0',
      publishedAt: '2027-01-02T00:00:00Z',
      releaseUrl: 'https://github.com/wtm0424/hexbox/releases/tag/v1.8.0',
      notes: ['新增应用内一键更新'],
      installer: {
        fileName: 'HexPilot-1.8.0-win-x64-Setup.exe',
        size: 85_000_000,
        sha256: validHash,
        url: 'https://github.com/wtm0424/hexbox/releases/download/v1.8.0/HexPilot-1.8.0-win-x64-Setup.exe',
      },
    };
    const parsed = validateUpdateManifest(validManifest);
    expect(parsed?.version).toBe('1.8.0');
    expect(parsed?.installer?.sha256).toBe(validHash);

    // Reject hijacked external download URL
    expect(
      validateUpdateManifest({
        ...validManifest,
        installer: {
          ...validManifest.installer,
          url: 'https://evil.example.com/HexPilot-1.8.0-win-x64-Setup.exe',
        },
      })
    ).toBeNull();

    // Reject path-traversal filename
    expect(
      validateUpdateManifest({
        ...validManifest,
        installer: {
          ...validManifest.installer,
          fileName: '..\\..\\evil.exe',
        },
      })
    ).toBeNull();

    // Reject invalid SHA-256
    expect(
      validateUpdateManifest({
        ...validManifest,
        installer: {
          ...validManifest.installer,
          sha256: 'not-a-valid-sha256',
        },
      })
    ).toBeNull();

    // China mirrors come before direct GitHub fallback
    const mirrorUrls = buildMirrorDownloadUrls(validManifest.installer.url);
    expect(mirrorUrls.length).toBe(BINARY_DOWNLOAD_MIRRORS.length);
    expect(mirrorUrls[0].url).toContain('ghfast.top');
    expect(mirrorUrls[mirrorUrls.length - 1].url).toBe(validManifest.installer.url);
  });

  it('generates valid latest.json & release-notes.md with matching SHA-256 hashes', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const manifestScriptPath = '../scripts/generate-release-manifest.mjs';
    const { generateReleaseManifest } = (await import(manifestScriptPath)) as {
      generateReleaseManifest: (opts?: { rootDir?: string; releaseDir?: string }) => {
        manifest: { version: string; tag: string; notes: string[] };
        latestJsonPath: string;
        notesMdPath: string;
      };
    };
    const { computeFileSha256, validateUpdateManifest } = await import(
      '../electron/services/appUpdateService'
    );

    const tmpReleaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexpilot-manifest-test-'));
    try {
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
      );
      const ver = pkg.version;
      const setupPath = path.join(tmpReleaseDir, `HexPilot-${ver}-win-x64-Setup.exe`);
      const portablePath = path.join(tmpReleaseDir, `HexPilot-${ver}-win-x64-Portable.exe`);

      // Write minimal >1MB PE-headed dummy binaries
      const bufSetup = Buffer.alloc(1_050_000, 0x41);
      bufSetup[0] = 0x4d; // 'M'
      bufSetup[1] = 0x5a; // 'Z'
      fs.writeFileSync(setupPath, bufSetup);

      const bufPortable = Buffer.alloc(1_060_000, 0x42);
      bufPortable[0] = 0x4d;
      bufPortable[1] = 0x5a;
      fs.writeFileSync(portablePath, bufPortable);

      const { manifest, latestJsonPath, notesMdPath } = generateReleaseManifest({
        rootDir: process.cwd(),
        releaseDir: tmpReleaseDir,
      });

      const validated = validateUpdateManifest(
        JSON.parse(fs.readFileSync(latestJsonPath, 'utf8'))
      );
      expect(validated).not.toBeNull();
      expect(validated?.version).toBe(ver);
      expect(validated?.installer?.sha256).toBe(await computeFileSha256(setupPath));
      expect(validated?.portable?.sha256).toBe(await computeFileSha256(portablePath));
      expect(manifest.notes.length).toBeGreaterThan(0);

      const notesMd = fs.readFileSync(notesMdPath, 'utf8');
      expect(notesMd).toContain(`HexPilot v${ver}`);
      expect(notesMd).toContain(validated!.installer!.sha256);
    } finally {
      fs.rmSync(tmpReleaseDir, { recursive: true, force: true });
    }
  });
});




