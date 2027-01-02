import type {
  Augment,
  BuildRecommendation,
  Champion,
  CoreBuildVariantTag,
  GameItem,
  HeroItemEntryGlobalStat,
} from '../types/game';
import type { GameDatabase } from '../data/database';

const ANTI_TANK_ITEM_IDS = new Set([
  '3036', // 多米尼克领主的致意
  '3033', // 凡性的提醒
  '6694', // 赛瑞尔达的怨恨
  '3071', // 黑色切割者
  '3302', // 界弓
  '3135', // 虚空之杖
  '3137', // 蜕生
  '4010', // 放血者的诅咒
  '6653', // 兰德里的折磨
  '3153', // 破败王者之刃
]);

const SHEEN_ITEM_IDS = ['3078', '3100', '6662', '3508']; // 三相 / 巫妖 / 冰脉 / 夺萃之镰

// Real League of Legends mutually-exclusive item groups (cannot buy two from the same group)
const EXCLUSIVE_ITEM_GROUPS: Array<Set<string>> = [
  new Set(['3003', '3004', '3119', '2526']), // 法力积攒 (女神泪系列)
  new Set(['3036', '3033', '6694', '3071', '3302']), // 百分比护甲穿透 / 轻语组
  new Set(['3135', '3137', '4010']), // 百分比法术穿透 / 枯萎组
  new Set(['3156', '3053', '6673', '3003']), // 救主灵刃 (Lifeline)
  new Set(['3074', '3748', '6698', '6631']), // 九头蛇组
];

function conflictsWithUsedGroups(candidateId: string, usedIds: Set<string>): boolean {
  for (const group of EXCLUSIVE_ITEM_GROUPS) {
    if (!group.has(candidateId)) continue;
    for (const used of usedIds) {
      if (used !== candidateId && group.has(used)) {
        return true;
      }
    }
  }
  return false;
}

function pickItemByIds(db: GameDatabase, ids: string[], usedIds?: Set<string>): GameItem | null {
  for (const id of ids) {
    if (usedIds && (usedIds.has(id) || conflictsWithUsedGroups(id, usedIds))) continue;
    const found = db.itemById.get(id);
    if (found) return found;
  }
  return null;
}

function findBestItemsByPredicate(
  db: GameDatabase,
  excludeIds: Set<string>,
  scoreFn: (item: GameItem) => number,
  count: number
): GameItem[] {
  return db.items
    .filter(
      (i) =>
        !i.isBoots &&
        !i.isStarter &&
        !excludeIds.has(i.id) &&
        !conflictsWithUsedGroups(i.id, excludeIds)
    )
    .map((item) => ({ item, score: scoreFn(item) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.item);
}

interface ResolvedCoreBuild {
  items: GameItem[];
  winRate: number;
  pickRate: number;
  games: number;
  tag: CoreBuildVariantTag;
}

type BuildStyle = 'ap' | 'ad' | 'tank' | 'support' | 'mixed';

function inferActiveBuildStyle(coreItems: GameItem[], fallbackDamageType: Champion['damageType']): BuildStyle {
  let apCount = 0;
  let adCount = 0;
  let tankCount = 0;
  let supportCount = 0;

  for (const item of coreItems) {
    const t = new Set(item.traits);
    const isEnchanter =
      t.has('healShield') &&
      item.id !== '3102' &&
      item.id !== '123430' &&
      item.id !== '3065';
    const isPureTank = t.has('tank') && !t.has('ap') && !t.has('ad');
    if (isEnchanter) supportCount++;
    else if (isPureTank) tankCount++;
    else if (t.has('ap') && !t.has('ad')) apCount++;
    else if (t.has('ad') && !t.has('ap')) adCount++;
  }

  if (supportCount >= 2) return 'support';
  if (tankCount >= 2) return 'tank';
  if (apCount >= 2) return 'ap';
  if (adCount >= 2) return 'ad';
  if (fallbackDamageType === 'hybrid') return 'mixed';
  return fallbackDamageType;
}

/**
 * Reorders and labels China-server 3-item core builds so the default (#1) avoids
 * low-pick snowball survivorship bias (e.g. 2% pick Rabadon 2nd) while preserving
 * the highest-win-rate variant right alongside it for one-click switching.
 */
function rankAndTagCoreBuilds(
  rawBuilds: Array<{ items: GameItem[]; winRate: number; pickRate: number; games: number }>
): ResolvedCoreBuild[] {
  if (rawBuilds.length === 0) return [];
  if (rawBuilds.length === 1) {
    return [{ ...rawBuilds[0], tag: '主流稳健' }];
  }

  let mainstreamIdx = 0;
  let highestWinIdx = 0;
  for (let i = 1; i < rawBuilds.length; i++) {
    if (
      rawBuilds[i].pickRate > rawBuilds[mainstreamIdx].pickRate ||
      (rawBuilds[i].pickRate === rawBuilds[mainstreamIdx].pickRate &&
        rawBuilds[i].winRate > rawBuilds[mainstreamIdx].winRate)
    ) {
      mainstreamIdx = i;
    }
    if (
      rawBuilds[i].winRate > rawBuilds[highestWinIdx].winRate ||
      (rawBuilds[i].winRate === rawBuilds[highestWinIdx].winRate &&
        rawBuilds[i].pickRate > rawBuilds[highestWinIdx].pickRate)
    ) {
      highestWinIdx = i;
    }
  }

  const mainstream = rawBuilds[mainstreamIdx];
  const highestWin = rawBuilds[highestWinIdx];

  // Prefer the mainstream high-pick build as default whenever the highest-WR build
  // has noticeably thinner adoption (classic snowball / 2nd-item Rabadon survivorship bias).
  const highestWinIsThinSample =
    mainstreamIdx !== highestWinIdx &&
    (highestWin.pickRate < mainstream.pickRate * 0.65 || highestWin.pickRate < 5.0);

  const orderedIndices: number[] = [];
  if (mainstreamIdx === highestWinIdx) {
    orderedIndices.push(mainstreamIdx);
  } else if (highestWinIsThinSample) {
    orderedIndices.push(mainstreamIdx, highestWinIdx);
  } else {
    orderedIndices.push(highestWinIdx, mainstreamIdx);
  }

  for (let i = 0; i < rawBuilds.length; i++) {
    if (!orderedIndices.includes(i)) {
      orderedIndices.push(i);
    }
  }

  return orderedIndices.map((origIdx, pos) => {
    const b = rawBuilds[origIdx];
    let tag: CoreBuildVariantTag = '备选流派';
    if (origIdx === mainstreamIdx && origIdx === highestWinIdx) {
      tag = '主流稳健';
    } else if (origIdx === mainstreamIdx) {
      tag = '主流稳健';
    } else if (origIdx === highestWinIdx) {
      tag = '高胜率';
    } else if (pos === 0) {
      tag = '主流稳健';
    }
    return { ...b, tag };
  });
}

function bayesianWinRate(winRate: number, games: number, baseWr: number, priorK = 1500): number {
  return (((winRate / 100) * games + (baseWr / 100) * priorK) / (games + priorK)) * 100;
}

/**
 * Generates a data-driven, augment-aware, enemy-adaptive Howling Abyss build path
 * backed by China-server full-game item holdings, boots, starters, core builds,
 * and empirical augment-item win-rate lifts.
 */
export function recommendBuild(params: {
  champion: Champion;
  pickedAugments: Augment[];
  enemyChampions?: Champion[];
  selectedBuildIndex?: number;
  db: GameDatabase;
}): BuildRecommendation {
  const { champion, pickedAugments, enemyChampions = [], selectedBuildIndex, db } = params;
  const champTraits = new Set(champion.traits);
  const pickedTraits = new Set(pickedAugments.flatMap((a) => a.traits));

  const hasJeweled = pickedAugments.some(
    (a) => /JeweledGauntlet/i.test(a.apiName) || a.name.includes('珠光护手')
  );
  const hasAdToAp = pickedTraits.has('convertAdToAp');
  const hasBurnAugment = pickedTraits.has('burnDot');

  const enemyAp = enemyChampions.filter((c) => c.damageType === 'ap').length;
  const enemyAd = enemyChampions.filter((c) => c.damageType === 'ad').length;
  const enemyTanks = enemyChampions.filter(
    (c) => c.damageType === 'tank' || c.roles.includes('Tank')
  ).length;
  const enemyHealers = enemyChampions.filter(
    (c) => c.traits.includes('healShield') || c.traits.includes('lifesteal')
  ).length;
  const enemyCc = enemyChampions.filter((c) => c.traits.includes('cc')).length;

  const champGlobalStat = db.getChampionGlobalStat(champion.key);
  const champBaseWr = champGlobalStat?.winRate ?? 50;

  // Resolve real China-server item pools for this champion
  const heroItemsGlobal = db.getHeroItemsGlobal(champion.key);
  const heroItemStatById = new Map<string, HeroItemEntryGlobalStat>(
    heroItemsGlobal.map((entry) => [entry.itemId, entry])
  );

  // 1. Rank & tag China-server 3-item core builds first (so boots & situational align with selected build!)
  const rawGlobalBuilds = db.getCoreBuildsGlobal(champion.key);
  const resolvedRawBuilds = rawGlobalBuilds
    .map((b) => ({
      items: b.items
        .map((id) => db.itemById.get(id))
        .filter((it): it is GameItem => Boolean(it)),
      winRate: b.winRate,
      pickRate: b.pickRate,
      games: b.games,
    }))
    .filter((b) => b.items.length >= 2);

  const globalCoreBuilds = rankAndTagCoreBuilds(resolvedRawBuilds);
  const activeBuildIndex =
    globalCoreBuilds.length > 0
      ? typeof selectedBuildIndex === 'number' &&
        selectedBuildIndex >= 0 &&
        selectedBuildIndex < globalCoreBuilds.length
        ? selectedBuildIndex
        : 0
      : undefined;
  const activeBuild =
    activeBuildIndex !== undefined ? globalCoreBuilds[activeBuildIndex] : undefined;

  const usedIds = new Set<string>();
  const coreItems: BuildRecommendation['coreItems'] = [];
  const augmentItemSynergies: NonNullable<BuildRecommendation['augmentItemSynergies']> = [];

  const attachItemStat = (
    item: GameItem,
    reason: string,
    forcedByAugment?: string,
    override?: { winRate?: number; pickRate?: number; delta?: number; games?: number }
  ) => {
    const st = heroItemStatById.get(item.id) || db.getItemGlobalStat(champion.key, item.id);
    return {
      item,
      reason,
      forcedByAugment,
      winRate: override?.winRate ?? st?.winRate,
      pickRate: override?.pickRate ?? st?.pickRate,
      delta: override?.delta,
      games: override?.games ?? st?.games,
    };
  };

  // 2. Core 3 items (Upgrade augments -> Empirical Augment x Item synergies -> Active Core Build -> Hero Holdings)
  // Priority 1: Upgrade-linked augments (e.g. 升级：无尽之刃, 升级：花晓之剑, 升级：耀光)
  for (const aug of pickedAugments) {
    if (coreItems.length >= 3) break;
    let targetId = aug.linkedItemId;
    if (aug.apiName === 'ARAM_Upgrade_Sheen') {
      const bestSheen = SHEEN_ITEM_IDS.map((id) => ({
        id,
        games: heroItemStatById.get(id)?.games ?? 0,
      })).sort((a, b) => b.games - a.games)[0];
      if (bestSheen && bestSheen.games > 0) {
        targetId = bestSheen.id;
      } else if (champion.damageType === 'ap' || champion.damageType === 'support') {
        targetId = '3100';
      } else if (champion.damageType === 'tank') {
        targetId = '6662';
      } else {
        targetId = '3078';
      }
    }
    if (targetId && !usedIds.has(targetId) && !conflictsWithUsedGroups(targetId, usedIds)) {
      const linked = db.itemById.get(targetId);
      if (linked) {
        usedIds.add(linked.id);
        coreItems.push(
          attachItemStat(
            linked,
            `触发海克斯「${aug.name}」专属升级效果，优先做出来吃满强化。`,
            aug.name
          )
        );
      }
    }
  }

  // Priority 2: Real China-server Champion x Augment -> Item synergy promotions (e.g. 命运之武器)
  for (const aug of pickedAugments) {
    const augItems = db.getAugmentItemsGlobal(champion.key, aug.id);
    if (augItems.length === 0) continue;

    for (const entry of augItems) {
      const item = db.itemById.get(entry.itemId);
      if (!item) continue;
      augmentItemSynergies.push({
        augmentName: aug.name,
        item,
        winRate: entry.winRate,
        delta: entry.delta,
        games: entry.games,
      });
    }

    const best = augItems[0];
    if (best && best.delta >= 1.2 && best.games >= 1000 && coreItems.length < 3) {
      const item = db.itemById.get(best.itemId);
      if (item && !usedIds.has(item.id) && !conflictsWithUsedGroups(item.id, usedIds)) {
        usedIds.add(item.id);
        coreItems.push(
          attachItemStat(
            item,
            `搭配「${aug.name}」国服实测质变（胜率 ${best.winRate.toFixed(1)}% · +${best.delta.toFixed(1)}% 提升）`,
            aug.name,
            { winRate: best.winRate, delta: best.delta, games: best.games }
          )
        );
      }
    }
  }

  // Priority 3: Signature build pivots for Jeweled Gauntlet (AP) & Burn DoT (AP mages only)
  if (hasJeweled && champion.damageType === 'ap' && coreItems.length < 3) {
    const shadowflame = pickItemByIds(db, ['4645', '123430'], usedIds);
    if (shadowflame) {
      usedIds.add(shadowflame.id);
      coreItems.push(
        attachItemStat(
          shadowflame,
          '配合「珠光护手」放大技能暴击斩杀伤害。',
          '珠光护手'
        )
      );
    }
  }
  if (hasBurnAugment && champion.damageType === 'ap' && coreItems.length < 3) {
    const burnCandidates = ['6653', '2503'].filter(
      (id) => !usedIds.has(id) && (heroItemStatById.size === 0 || heroItemStatById.has(id))
    );
    const burnItem = pickItemByIds(
      db,
      burnCandidates.length > 0 ? burnCandidates : ['6653', '2503'],
      usedIds
    );
    if (burnItem) {
      usedIds.add(burnItem.id);
      coreItems.push(
        attachItemStat(burnItem, '与灼烧系海克斯叠加持续百分比烫伤，打团总伤极高。')
      );
    }
  }

  // Priority 4: Active China-server 3-item core build
  if (activeBuild && coreItems.length < 3) {
    for (const item of activeBuild.items) {
      if (coreItems.length >= 3) break;
      if (usedIds.has(item.id) || conflictsWithUsedGroups(item.id, usedIds)) continue;
      usedIds.add(item.id);
      const st = heroItemStatById.get(item.id) || db.getItemGlobalStat(champion.key, item.id);
      const statNote = st
        ? `国服${activeBuild.tag}核心（胜率 ${st.winRate.toFixed(1)}% · 持有 ${st.pickRate.toFixed(1)}%）`
        : `国服${activeBuild.tag}三件套核心（套装胜率 ${activeBuild.winRate.toFixed(1)}%）`;
      coreItems.push(attachItemStat(item, statNote));
    }
  }

  // Priority 5: Data-driven fallback from this champion's real full-game holdings
  if (coreItems.length < 3 && heroItemsGlobal.length > 0) {
    for (const entry of heroItemsGlobal) {
      if (coreItems.length >= 3) break;
      if (usedIds.has(entry.itemId) || conflictsWithUsedGroups(entry.itemId, usedIds) || entry.pickRate < 5) {
        continue;
      }
      const item = db.itemById.get(entry.itemId);
      if (!item || item.isBoots || item.isStarter) continue;
      usedIds.add(item.id);
      coreItems.push(
        attachItemStat(
          item,
          `国服高频核心件（持有 ${entry.pickRate.toFixed(1)}% · 胜率 ${entry.winRate.toFixed(1)}%）`
        )
      );
    }
  }

  // Priority 6: Map-12 verified archetype fallback (only if dataset lacks stats for this champion)
  if (coreItems.length < 3) {
    let archetypePool: Array<{ ids: string[]; reason: string }> = [];
    if (champion.damageType === 'ap') {
      archetypePool = [
        { ids: ['6655', '2503', '6653'], reason: '法力续航 + 技能急速与爆发消耗核心' },
        { ids: ['4645', '4628', '3157'], reason: '拉高团战法穿爆发与斩杀线' },
        { ids: ['3089', '3135', '4646'], reason: '中后期法强质变，放大技能与海克斯加成' },
      ];
    } else if (champion.damageType === 'support') {
      archetypePool = [
        { ids: ['6617', '2526', '6621'], reason: '放大团队治疗护盾链，契合软辅定位' },
        { ids: ['3504', '6616', '3107'], reason: '给己方核心提供攻速/法强与团战群奶' },
        { ids: ['6621', '3107', '3222'], reason: '强化团战拉扯与功能保核能力' },
      ];
    } else if (champion.damageType === 'tank') {
      archetypePool = [
        { ids: ['3084', '2502', '3068'], reason: '大乱斗频繁团战快速叠层，拉满前排身板' },
        { ids: ['3083', '2504', '3075'], reason: '提升持续承伤、回复与双抗容错' },
        { ids: ['6665', '3143', '3065'], reason: '团战高额抗性收益与二次进场能力' },
      ];
    } else if (champTraits.has('onHit') && !champTraits.has('crit')) {
      archetypePool = [
        { ids: ['3153', '6672', '3124'], reason: '高攻速 + 攻击特效核心，打前排效率极高' },
        { ids: ['3124', '3091', '3302'], reason: '双倍触发攻击特效，与普攻海克斯高度联动' },
        { ids: ['3085', '3091', '3072'], reason: '团战多目标 AOE 溅射与吸血续航' },
      ];
    } else if (champion.roles.includes('Marksman') || champTraits.has('crit')) {
      archetypePool = [
        { ids: ['6676', '3032', '6672'], reason: '前期高攻击力/暴击平滑过渡，团战收割强' },
        { ids: ['3031', '3085', '3046'], reason: '暴击流核心质变件，大幅拉高普攻输出' },
        { ids: ['3036', '3033', '3072'], reason: '中期护穿打坦 + 吸血拉扯保障持续输出' },
      ];
    } else if (champion.roles.includes('Assassin')) {
      archetypePool = [
        { ids: ['126697', '6692', '3142'], reason: '大乱斗击杀频繁，高穿甲快速滚雪球' },
        { ids: ['6698', '6694', '3814'], reason: '强化一套技能秒杀后排与进场容错' },
        { ids: ['6694', '6333', '3814'], reason: '百分比破甲收割并防进场被瞬间反杀' },
      ];
    } else {
      archetypePool = [
        { ids: ['6610', '3078', '3071'], reason: '战士核心：技能急速、血量与持续换血兼备' },
        { ids: ['3053', '6333', '3119'], reason: '进场抗爆发护盾与减伤，提高团战存活时间' },
        { ids: ['3071', '3065', '3748'], reason: '团队破甲与坦度兼顾，越打越强' },
      ];
    }

    for (const entry of archetypePool) {
      if (coreItems.length >= 3) break;
      const item = pickItemByIds(db, entry.ids, usedIds);
      if (item) {
        usedIds.add(item.id);
        coreItems.push(attachItemStat(item, entry.reason));
      }
    }

    if (coreItems.length < 3) {
      const extra = findBestItemsByPredicate(
        db,
        usedIds,
        (item) => item.traits.filter((t) => champTraits.has(t)).length,
        3 - coreItems.length
      );
      for (const item of extra) {
        usedIds.add(item.id);
        coreItems.push(attachItemStat(item, '契合当前英雄核心属性的常规大件。'));
      }
    }
  }

  // Infer the active build's true damage archetype (handles dual-build champs like AP/Tank Malphite or AP/AD Kai'Sa)
  const activeStyle = inferActiveBuildStyle(
    coreItems.map((c) => c.item),
    champion.damageType
  );

  // 3. Data-driven Starter item (aligned with active build style when dual-archetype)
  const rawStarters = db.getHeroStartersGlobal(champion.key);
  const resolvedStarters = rawStarters
    .map((s) => ({ ...s, item: db.itemById.get(s.itemId) }))
    .filter((s): s is HeroItemEntryGlobalStat & { item: GameItem } => Boolean(s.item));

  let starter: GameItem | null = null;
  let starterMeta: BuildRecommendation['starterMeta'];

  if (resolvedStarters.length > 0) {
    let chosenStarter = resolvedStarters[0];
    if (activeStyle === 'tank' && chosenStarter.item.id === '3112') {
      const horn = resolvedStarters.find((s) => s.item.id === '2051');
      if (horn) chosenStarter = horn;
    } else if (activeStyle === 'ap' && chosenStarter.item.id === '2051') {
      const orb = resolvedStarters.find((s) => s.item.id === '3112');
      if (orb) chosenStarter = orb;
    }
    starter = chosenStarter.item;
    starterMeta = {
      winRate: chosenStarter.winRate,
      pickRate: chosenStarter.pickRate,
      games: chosenStarter.games,
      reason: `国服出门偏好 ${chosenStarter.pickRate.toFixed(0)}% · 胜率 ${chosenStarter.winRate.toFixed(1)}%`,
    };
  } else {
    let starterIds = ['3177', '3184'];
    if (activeStyle === 'ap' || activeStyle === 'support') {
      starterIds = ['3112'];
    } else if (activeStyle === 'tank') {
      starterIds = ['2051'];
    }
    starter = pickItemByIds(db, starterIds);
  }
  if (starter) usedIds.add(starter.id);

  // 4. Data-driven Boots (aligned with active build style + enemy-comp defensive adaptation)
  const rawBoots = db.getHeroBootsGlobal(champion.key);
  const resolvedBoots = rawBoots
    .map((b) => ({ ...b, item: db.itemById.get(b.itemId) }))
    .filter((b): b is HeroItemEntryGlobalStat & { item: GameItem } => Boolean(b.item));

  let boots: GameItem;
  let bootsMeta: BuildRecommendation['bootsMeta'];

  if (resolvedBoots.length > 0) {
    const primaryBoot = resolvedBoots[0];
    const mercBoot = resolvedBoots.find((b) => b.item.id === '3111');
    const tabiBoot = resolvedBoots.find((b) => b.item.id === '3047');
    const zerkerBoot = resolvedBoots.find((b) => b.item.id === '3006');
    const vampBoot = resolvedBoots.find((b) => b.item.id === '3008');

    let chosenBoot = primaryBoot;
    let bootReason = `国服首选鞋（选鞋占比 ${primaryBoot.pickRate.toFixed(0)}% · 胜率 ${primaryBoot.winRate.toFixed(1)}%）`;

    // Adapt boots if user switched to a different archetype build (e.g. Tank Malphite or On-Hit Kai'Sa)
    if (activeStyle === 'tank' && chosenBoot.item.id === '3020') {
      const tankBoot = mercBoot || tabiBoot;
      if (tankBoot) {
        chosenBoot = tankBoot;
        bootReason = `坦克流派适配抗性鞋（选鞋占比 ${tankBoot.pickRate.toFixed(0)}% · 胜率 ${tankBoot.winRate.toFixed(1)}%）`;
      }
    } else if (activeStyle === 'ad' && chosenBoot.item.id === '3020') {
      const adBoot = zerkerBoot || vampBoot;
      if (adBoot) {
        chosenBoot = adBoot;
        bootReason = `AD 流派适配攻速/吸血鞋（选鞋占比 ${adBoot.pickRate.toFixed(0)}% · 胜率 ${adBoot.winRate.toFixed(1)}%）`;
      }
    }

    const isDefensiveBootPool =
      activeStyle === 'tank' ||
      chosenBoot.item.id === '3111' ||
      chosenBoot.item.id === '3047' ||
      Boolean(mercBoot && tabiBoot && mercBoot.pickRate >= 15 && tabiBoot.pickRate >= 15);

    if (isDefensiveBootPool) {
      if (enemyAd >= 3 && enemyAd > enemyAp && tabiBoot) {
        chosenBoot = tabiBoot;
        bootReason = `敌方物理输出偏多（${enemyAd} 人），切换铁板鞋（选鞋占比 ${tabiBoot.pickRate.toFixed(0)}% · 胜率 ${tabiBoot.winRate.toFixed(1)}%）`;
      } else if ((enemyAp >= 3 || (enemyCc >= 4 && enemyAd <= 2)) && mercBoot) {
        chosenBoot = mercBoot;
        bootReason = `敌方 AP/控制较多，优先水银鞋（选鞋占比 ${mercBoot.pickRate.toFixed(0)}% · 胜率 ${mercBoot.winRate.toFixed(1)}%）`;
      }
    }

    boots = chosenBoot.item;
    bootsMeta = {
      winRate: chosenBoot.winRate,
      pickRate: chosenBoot.pickRate,
      games: chosenBoot.games,
      reason: bootReason,
      alternates: resolvedBoots
        .filter((b) => b.item.id !== chosenBoot.item.id)
        .slice(0, 2)
        .map((b) => ({
          item: b.item,
          winRate: b.winRate,
          pickRate: b.pickRate,
          games: b.games,
        })),
    };
  } else {
    let bootsIds = ['3158', '3111'];
    if (activeStyle === 'tank') {
      bootsIds = enemyAd >= 3 && enemyAd > enemyAp ? ['3047', '3111'] : ['3111', '3047'];
    } else if (activeStyle === 'ap') {
      bootsIds = ['3020', '3158'];
    } else if (activeStyle === 'support') {
      bootsIds = ['3158', '3009'];
    } else if (champTraits.has('attackSpeed') || champion.roles.includes('Marksman')) {
      bootsIds = ['3006', '3009'];
    } else {
      bootsIds = enemyCc >= 4 ? ['3111', '3158'] : ['3158', '3047'];
    }
    boots =
      pickItemByIds(db, bootsIds) ||
      db.items.find((i) => i.isBoots) || {
        id: '3158',
        name: '明朗之靴',
        gold: 900,
        plaintext: '技能急速与移速',
        tags: ['Boots'],
        traits: ['abilityHaste'],
        isBoots: true,
        isStarter: false,
        iconUrl: '',
      };
    bootsMeta = { reason: '按英雄定位推荐鞋履' };
  }
  usedIds.add(boots.id);

  // 5. 100% Data-Driven Situational 4th-6th Items (champion holdings + build alignment + LoL group exclusivity)
  const situationalItems: BuildRecommendation['situationalItems'] = [];
  const otherCoreBuildItemIds = new Set(
    globalCoreBuilds
      .filter((_, idx) => idx !== activeBuildIndex)
      .flatMap((b) => b.items.map((it) => it.id))
  );

  type ResolvedHeroItem = HeroItemEntryGlobalStat & { item: GameItem };
  const resolvedPool: ResolvedHeroItem[] = heroItemsGlobal
    .map((entry) => ({ ...entry, item: db.itemById.get(entry.itemId) }))
    .filter(
      (x): x is ResolvedHeroItem =>
        Boolean(x.item && !x.item.isBoots && !x.item.isStarter && x.games >= 300)
    );

  const styleAlignmentBonus = (item: GameItem): number => {
    const t = new Set(item.traits);
    const isPureTank = t.has('tank') && !t.has('ap') && !t.has('ad');
    const isPureAp = t.has('ap') && !t.has('ad');
    const isPureAd = t.has('ad') && !t.has('ap');

    if (activeStyle === 'ap') {
      // Never suggest 4th-item Heartsteel / pure tank / pure AD items on an AP burst build (e.g. AP Malphite)
      if (item.id === '3084') return -30;
      if (isPureTank) return -22;
      if (isPureAd) return hasJeweled && item.id === '3031' ? 6 : -18;
      if (isPureAp) return 8;
    } else if (activeStyle === 'tank') {
      if (isPureTank) return 10;
      if (isPureAp || isPureAd) return -18;
    } else if (activeStyle === 'ad') {
      if (item.id === '3084') return -24;
      if (isPureAp) return -18;
      if (isPureAd) return 6;
    } else if (activeStyle === 'support') {
      if (item.id === '3084') return -24;
      if (isPureAd) return -24;
      if (t.has('healShield')) return 8;
    }
    return 0;
  };

  const pickBestFromPool = (
    predicate: (entry: ResolvedHeroItem) => boolean,
    minPickRate: number
  ): ResolvedHeroItem | null => {
    const matches = resolvedPool.filter(
      (x) =>
        !usedIds.has(x.item.id) &&
        !conflictsWithUsedGroups(x.item.id, usedIds) &&
        x.pickRate >= minPickRate &&
        predicate(x)
    );
    if (matches.length === 0) return null;
    return matches.sort((a, b) => {
      const scoreA =
        Math.log10(a.pickRate + 1) * 20 +
        (bayesianWinRate(a.winRate, a.games, champBaseWr) - champBaseWr) * 1.4 +
        styleAlignmentBonus(a.item) * 0.6;
      const scoreB =
        Math.log10(b.pickRate + 1) * 20 +
        (bayesianWinRate(b.winRate, b.games, champBaseWr) - champBaseWr) * 1.4 +
        styleAlignmentBonus(b.item) * 0.6;
      return scoreB - scoreA;
    })[0];
  };

  const pushSituationalEntry = (entry: ResolvedHeroItem, reason: string) => {
    if (
      situationalItems.length >= 3 ||
      usedIds.has(entry.item.id) ||
      conflictsWithUsedGroups(entry.item.id, usedIds)
    ) {
      return;
    }
    usedIds.add(entry.item.id);
    situationalItems.push({
      item: entry.item,
      reason,
      winRate: entry.winRate,
      pickRate: entry.pickRate,
      games: entry.games,
    });
  };

  const pushSituationalFallback = (ids: string[], reason: string) => {
    if (situationalItems.length >= 3) return;
    const item = pickItemByIds(db, ids, usedIds);
    if (item) {
      usedIds.add(item.id);
      situationalItems.push(attachItemStat(item, reason));
    }
  };

  // 5A. Enemy-composition counters chosen from THIS champion's real item pool first
  if (enemyHealers >= 2) {
    const realAntiHeal = pickBestFromPool((x) => x.item.traits.includes('antiHeal'), 0.8);
    if (realAntiHeal) {
      pushSituationalEntry(
        realAntiHeal,
        `敌方回复较多（${enemyHealers} 人），补重伤克制回血（国服持有 ${realAntiHeal.pickRate.toFixed(1)}% · 胜率 ${realAntiHeal.winRate.toFixed(1)}%）`
      );
    } else {
      const antiHealIds =
        activeStyle === 'ap' || activeStyle === 'support'
          ? ['3165']
          : activeStyle === 'tank'
            ? ['3075']
            : ['6609', '3033'];
      pushSituationalFallback(
        antiHealIds,
        `敌方回复/盾奶较多（${enemyHealers} 人），尽早补重伤限制回血。`
      );
    }
  }

  if (enemyTanks >= 2 && situationalItems.length < 3) {
    const minTankCounterPick = activeStyle === 'support' ? 5.0 : 2.0;
    const realAntiTank = pickBestFromPool(
      (x) => ANTI_TANK_ITEM_IDS.has(x.item.id),
      minTankCounterPick
    );
    if (realAntiTank) {
      pushSituationalEntry(
        realAntiTank,
        `敌方前排较多（${enemyTanks} 人），补打坦/穿透装（国服持有 ${realAntiTank.pickRate.toFixed(1)}% · 胜率 ${realAntiTank.winRate.toFixed(1)}%）`
      );
    } else if (activeStyle !== 'support' && resolvedPool.length === 0) {
      const antiTankIds =
        activeStyle === 'ap'
          ? ['3135', '6653', '3137']
          : activeStyle === 'tank'
            ? ['3075', '3068']
            : ['3036', '3153', '3071'];
      pushSituationalFallback(
        antiTankIds,
        `敌方前排较多（${enemyTanks} 人），补百分比穿透/打坦装。`
      );
    }
  }

  if (enemyAp >= 3 && situationalItems.length < 3) {
    const realMr = pickBestFromPool(
      (x) => x.item.traits.includes('mr') || x.item.id === '3222',
      1.5
    );
    if (realMr) {
      pushSituationalEntry(
        realMr,
        `敌方魔法伤害偏重（${enemyAp} 人），补魔抗/保命装（国服持有 ${realMr.pickRate.toFixed(1)}% · 胜率 ${realMr.winRate.toFixed(1)}%）`
      );
    } else if (resolvedPool.length === 0) {
      const mrIds =
        activeStyle === 'ap'
          ? ['3102']
          : activeStyle === 'support'
            ? ['3222', '3190']
            : activeStyle === 'tank'
              ? ['2504', '4401', '3065']
              : ['3156', '3091', '3139'];
      pushSituationalFallback(mrIds, `敌方魔法伤害偏重（${enemyAp} 人），补魔抗装提升容错。`);
    }
  }

  if (enemyAd >= 3 && situationalItems.length < 3) {
    const realArmor = pickBestFromPool((x) => x.item.traits.includes('armor'), 1.5);
    if (realArmor) {
      pushSituationalEntry(
        realArmor,
        `敌方物理输出偏多（${enemyAd} 人），补护甲/保命装（国服持有 ${realArmor.pickRate.toFixed(1)}% · 胜率 ${realArmor.winRate.toFixed(1)}%）`
      );
    } else if (resolvedPool.length === 0) {
      const armorIds =
        activeStyle === 'ap'
          ? ['3157']
          : activeStyle === 'support'
            ? ['3190', '3157']
            : activeStyle === 'tank'
              ? ['3143', '3110', '3075']
              : ['6333', '3053'];
      pushSituationalFallback(armorIds, `敌方物理爆发较多（${enemyAd} 人），补护甲/保命装防秒杀。`);
    }
  }

  // 5B. Fill remaining situational slots up to 3 from THIS champion's real high-value late-game holdings
  if (situationalItems.length < 3 && resolvedPool.length > 0) {
    const remaining = resolvedPool
      .filter((x) => {
        if (usedIds.has(x.item.id) || conflictsWithUsedGroups(x.item.id, usedIds)) return false;
        if (x.pickRate < 2.0) return false;
        if (
          activeStyle === 'ap' &&
          !hasJeweled &&
          x.item.id === '3031' &&
          x.pickRate < 10
        ) {
          return false;
        }
        return true;
      })
      .map((x) => {
        const smoothed = bayesianWinRate(x.winRate, x.games, champBaseWr, 1500);
        const wrBonus = (smoothed - champBaseWr) * 1.6;
        const popScore = Math.log10(x.pickRate + 1) * 20;
        const alignScore = styleAlignmentBonus(x.item);
        const altCoreBonus = otherCoreBuildItemIds.has(x.item.id) && alignScore >= 0 ? 3 : 0;
        return {
          entry: x,
          smoothed,
          score: popScore + wrBonus + alignScore + altCoreBonus,
        };
      })
      .sort((a, b) => b.score - a.score);

    for (const candidate of remaining) {
      if (situationalItems.length >= 3) break;
      const { entry, smoothed } = candidate;
      const reason =
        smoothed >= champBaseWr + 1.5
          ? `国服高胜率后期大件（胜率 ${entry.winRate.toFixed(1)}% · 持有 ${entry.pickRate.toFixed(1)}%）`
          : `国服热门补强件（持有 ${entry.pickRate.toFixed(1)}% · 胜率 ${entry.winRate.toFixed(1)}%）`;
      pushSituationalEntry(entry, reason);
    }
  }

  // 5C. Class-safe fallback ONLY if dataset lacks holdings (never dumps support/hybrid into AD items!)
  if (situationalItems.length < 3) {
    if (activeStyle === 'ap') {
      pushSituationalFallback(['3157', '3102', '3135'], '中娅/女妖防开团秒杀，保住关键输出轮次。');
      pushSituationalFallback(['3135', '3137', '4629'], '后期补法穿或移速拉扯。');
      pushSituationalFallback(['3089', '4645', '4628'], '后期法强与爆发收尾。');
    } else if (activeStyle === 'support') {
      pushSituationalFallback(['3107', '6621', '3504'], '救赎/黎明核心/香炉强化团队盾奶收益。');
      pushSituationalFallback(['6616', '3222', '3190'], '流水法杖/米凯尔/鸟盾提升团战保护与拉扯。');
      pushSituationalFallback(['2526', '6617', '3157'], '补蓝量续航或金身防敌方切入。');
    } else if (activeStyle === 'tank') {
      pushSituationalFallback(['3083', '3110', '3143'], '狂徒/冰心/兰顿提升持续抗伤与团战续航。');
      pushSituationalFallback(['3065', '2504', '3190'], '振奋/败魔/鸟盾强化团战承伤与团队保护。');
      pushSituationalFallback(['6665', '3075', '2502'], '千变者贾修/反甲/无终恨意拉满后期坦度。');
    } else if (activeStyle === 'mixed') {
      pushSituationalFallback(['3157', '3124', '3091'], '中娅/羊刀/智慧末刃兼顾双修输出与生存。');
      pushSituationalFallback(['3102', '3153', '3302'], '女妖/破败/界弓提升混合伤害与容错。');
      pushSituationalFallback(['3089', '3072', '3135'], '按己方阵容补足法强或续航收尾。');
    } else {
      pushSituationalFallback(['3072', '6333', '3036'], '补吸血、死舞或大穿甲提升持续输出与容错。');
      pushSituationalFallback(['3139', '3156', '3814'], '水银弯刀/饮魔刀/夜之锋刃防控制或爆发秒杀。');
      pushSituationalFallback(['3094', '3085', '3046'], '后期补射程、暴击或移速拉扯。');
    }
  }

  // 6. Concise, truthful Chinese summary
  const summaryParts: string[] = [];
  const forcedNames = Array.from(
    new Set(coreItems.map((c) => c.forcedByAugment).filter((x): x is string => Boolean(x)))
  );
  if (forcedNames.length > 0) {
    summaryParts.push(`已围绕海克斯「${forcedNames.join('、')}」结合国服实测数据调整核心出装`);
  } else if (hasAdToAp) {
    summaryParts.push('已触发「物理转魔法」思路，可优先兼顾高属性装');
  } else if (activeBuild) {
    summaryParts.push(
      `基于国服 ${db.globalStatsMeta?.patch || db.meta.patch} ${activeBuild.tag}三件套（胜率 ${activeBuild.winRate.toFixed(1)}% · 选取 ${activeBuild.pickRate.toFixed(1)}%）`
    );
  } else {
    summaryParts.push(`${champion.name} 海克斯大乱斗常规出装路线`);
  }
  if (enemyHealers >= 2) summaryParts.push('注意中期补重伤');
  if (enemyTanks >= 2 && activeStyle !== 'support') summaryParts.push('优先做打坦穿透');

  return {
    starter,
    starterMeta,
    boots,
    bootsMeta,
    activeBuildIndex,
    coreItems,
    situationalItems,
    globalCoreBuilds,
    augmentItemSynergies: augmentItemSynergies.length > 0 ? augmentItemSynergies : undefined,
    buildSummary: `${summaryParts.join('；')}。`,
  };
}
