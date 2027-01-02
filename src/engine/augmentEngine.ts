import type {
  Augment,
  AugmentDecisionResult,
  AugmentRecommendation,
  Champion,
  PowerTier,
} from '../types/game';
import type { GameDatabase } from '../data/database';

const TRAIT_LABELS: Record<string, string> = {
  ap: '法强增益',
  ad: '物理增益',
  crit: '暴击流派',
  attackSpeed: '攻速联动',
  onHit: '普攻特效',
  abilityHaste: '技能急速',
  tank: '坦度前排',
  hp: '生命成长',
  healShield: '盾奶增益',
  mobility: '机动拉扯',
  burnDot: '持续灼烧',
  snowball: '雪球联动',
  ult: '大招强化',
  execute: '残血收割',
  mana: '法力循环',
  cc: '控制链',
  range: '射程优势',
  lifesteal: '吸血续航',
  gold: '经济滚雪球',
  poke: '远程消耗',
  burst: '瞬时爆发',
  stacking: '后期叠加',
  curse: '诅咒联动',
  utility: '团队功能',
  damage: '直接增伤',
  convertAdToAp: '物转法流派',
  convertApToAd: '法转物流派',
};

const ARCHETYPE_WEIGHTS: Record<string, Record<string, number>> = {
  ap: {
    ap: 10,
    abilityHaste: 8,
    burnDot: 7,
    poke: 6,
    burst: 7,
    mana: 5,
    ult: 5,
    execute: 4,
    mobility: 3,
    healShield: 2,
    gold: 3,
    stacking: 4,
    ad: -11,
    crit: -9,
    attackSpeed: -8,
    onHit: -8,
    lifesteal: -5,
    tank: -3,
  },
  ad: {
    ad: 10,
    crit: 8,
    attackSpeed: 8,
    onHit: 7,
    range: 7,
    lifesteal: 6,
    execute: 6,
    burst: 6,
    mobility: 5,
    abilityHaste: 4,
    gold: 3,
    ap: -11,
    mana: -5,
    healShield: -5,
    burnDot: -4,
  },
  hybrid: {
    ap: 7,
    ad: 7,
    attackSpeed: 7,
    onHit: 8,
    abilityHaste: 6,
    burst: 6,
    lifesteal: 5,
    mobility: 5,
    crit: 4,
    range: 5,
    stacking: 5,
  },
  tank: {
    tank: 11,
    hp: 10,
    cc: 8,
    snowball: 7,
    healShield: 6,
    abilityHaste: 6,
    burnDot: 5,
    mobility: 4,
    ult: 5,
    curse: 6,
    crit: -11,
    range: -8,
    ad: -5,
    attackSpeed: -6,
    ap: -3,
  },
  support: {
    healShield: 13,
    abilityHaste: 9,
    utility: 8,
    ap: 7,
    mana: 6,
    cc: 6,
    ult: 5,
    mobility: 4,
    gold: 4,
    crit: -12,
    ad: -11,
    attackSpeed: -9,
    onHit: -9,
    lifesteal: -6,
    range: -4,
  },
};

export function scoreToTier(score: number): PowerTier {
  if (score >= 88) return 'S+';
  if (score >= 80) return 'S';
  if (score >= 72) return 'A';
  if (score >= 63) return 'B';
  return 'C';
}

function scoreToAction(score: number, rarity: Augment['rarity']): AugmentRecommendation['actionLabel'] {
  const highBar = rarity === 'prismatic' ? 86 : rarity === 'gold' ? 83 : 80;
  const goodBar = rarity === 'prismatic' ? 78 : rarity === 'gold' ? 75 : 72;
  const okBar = rarity === 'prismatic' ? 68 : rarity === 'gold' ? 66 : 64;
  if (score >= highBar) return '必拿核心';
  if (score >= goodBar) return '优先选择';
  if (score >= okBar) return '稳健可用';
  return '建议刷新';
}

export interface ScoreAugmentInput {
  champion: Champion;
  augment: Augment;
  pickedAugments: Augment[];
  allyChampions: Champion[];
  enemyChampions: Champion[];
  db: GameDatabase;
}

function formatSampleZh(games: number): string {
  if (games >= 10000) return `${(games / 10000).toFixed(1)}万场`;
  if (games >= 1000) return `${(games / 1000).toFixed(1)}千场`;
  return `${games}场`;
}

export function scoreSingleAugment(input: ScoreAugmentInput): {
  score: number;
  tier: PowerTier;
  synergyTags: string[];
  reasons: string[];
  globalWinRate?: number;
  globalGames?: number;
  highWinRate?: number | null;
  highGames?: number;
  winRateDelta?: number;
  lowSample?: boolean;
} {
  const { champion, augment, pickedAugments, allyChampions, enemyChampions, db } = input;
  const champTraits = new Set(champion.traits);
  const augTraits = new Set(augment.traits);
  const pickedNames = new Set(pickedAugments.map((a) => a.apiName));
  const pickedTraitCount = new Map<string, number>();

  for (const picked of pickedAugments) {
    for (const t of picked.traits) {
      pickedTraitCount.set(t, (pickedTraitCount.get(t) || 0) + 1);
    }
  }

  // Check special conversion augments already picked
  const hasJeweled =
    pickedAugments.some((a) => /JeweledGauntlet/i.test(a.apiName) || a.name.includes('珠光护手'));
  const hasAdToAp =
    pickedAugments.some((a) => a.traits.includes('convertAdToAp') || a.name.includes('物理转魔法'));
  const hasApToAd =
    pickedAugments.some((a) => a.traits.includes('convertApToAd') || a.name.includes('魔法转物理'));

  let staticRuleScore = augment.basePower;
  let liveSynergyDelta = 0;
  const reasons: string[] = [];
  const tags: string[] = [];

  // 1. Archetype baseline weight (split static fit vs live conversion boost)
  const archWeights = ARCHETYPE_WEIGHTS[champion.damageType] || ARCHETYPE_WEIGHTS.ad;
  let archDelta = 0;
  const matchedPositiveTraits: string[] = [];
  const mismatchedTraits: string[] = [];

  for (const t of augTraits) {
    let w = archWeights[t] ?? 0;

    // Flip/boost weights when special conversion augments are active (applied as live delta!)
    if (hasJeweled && t === 'crit' && (champion.damageType === 'ap' || champion.damageType === 'support')) {
      liveSynergyDelta += 14;
      w = Math.max(w, 4);
      tags.push('珠光法暴联动');
    }
    if (hasAdToAp && t === 'ad' && champion.damageType === 'ap') {
      liveSynergyDelta += 10;
      w = Math.max(w, 3);
      tags.push('物转法加成');
    }
    if (hasApToAd && t === 'ap' && champion.damageType === 'ad') {
      liveSynergyDelta += 10;
      w = Math.max(w, 3);
      tags.push('法转物加成');
    }

    // Champion-specific trait overlap amplifies match
    if (champTraits.has(t) && w >= 0) {
      w += 3.2;
      matchedPositiveTraits.push(t);
    } else if (w > 4) {
      matchedPositiveTraits.push(t);
    } else if (w <= -6) {
      mismatchedTraits.push(t);
    }

    archDelta += w;
  }

  // Cap archetype delta so multi-tagged augments don't explode
  archDelta = Math.max(-22, Math.min(20, archDelta * 0.72));
  staticRuleScore += archDelta;

  // 2. Signature mechanic checks (range, melee, spell-crit, conversion, item upgrades)
  const api = augment.apiName;
  if (/ScopedWeapons|ScopierWeapons|ScopiestWeapons/i.test(api) || augment.name.includes('瞄准镜')) {
    if (champion.roles.includes('Marksman') || champTraits.has('onHit')) {
      staticRuleScore += 12;
      tags.push('射程质变');
      reasons.push(`${champion.name} 依赖普攻输出，额外射程在大乱斗团战拉扯中属于质变提升。`);
    } else if (!champion.isRanged && (champion.roles.includes('Fighter') || champion.roles.includes('Assassin'))) {
      staticRuleScore += 4;
      tags.push('近战手感提升');
    } else {
      staticRuleScore -= 8;
      reasons.push(`${champion.name} 以技能输出为主，普攻射程收益相对有限。`);
    }
  }

  if (/JeweledGauntlet/i.test(api) || augment.name.includes('珠光护手')) {
    if (champion.damageType === 'ap' || champTraits.has('burst') || champion.roles.includes('Mage')) {
      staticRuleScore += 13;
      tags.push('技能暴击天花板');
      reasons.push(`技能可暴击大幅拉高 ${champion.name} 的团战爆发上限，后续拿暴击卡或出影焰收益翻倍。`);
    }
  }

  if (augTraits.has('convertAdToAp')) {
    if (champion.damageType === 'ap' || champion.damageType === 'hybrid') {
      staticRuleScore += 7;
      tags.push('高法强转换');
      reasons.push(`可把高性价比物理装/攻击力转为法强，给 ${champion.name} 提供额外出装路线。`);
    } else {
      staticRuleScore -= 10;
    }
  }

  if (augTraits.has('convertApToAd')) {
    if (champion.damageType === 'ad' || champion.damageType === 'hybrid') {
      staticRuleScore += 7;
      tags.push('法强转物理');
    } else {
      staticRuleScore -= 10;
    }
  }

  if (augTraits.has('snowball')) {
    if (!champion.isRanged || champion.damageType === 'tank' || champion.roles.includes('Assassin')) {
      staticRuleScore += 8;
      tags.push('雪球开团');
      reasons.push(`近战/突进定位与雪球机制高度契合，强化进场频率与黏人能力。`);
    } else {
      staticRuleScore -= 5;
    }
  }

  if (augTraits.has('mana') && !champTraits.has('mana')) {
    staticRuleScore -= 12;
    reasons.push(`${champion.name} 不消耗法力值，蓝量相关收益几乎吃不到。`);
  }

  if (augment.linkedItemId) {
    const linked = db.itemById.get(augment.linkedItemId);
    if (linked) {
      const linkedStat = db.getItemGlobalStat(champion.key, linked.id);
      const sheenFits =
        linked.id === '3057' &&
        ['3078', '3100', '6662', '3508'].some((id) => {
          const st = db.getItemGlobalStat(champion.key, id);
          return Boolean(st && st.pickRate >= 4);
        });
      const dataBackedFit = Boolean(linkedStat && linkedStat.pickRate >= 5);
      const itemFits =
        dataBackedFit ||
        sheenFits ||
        (linked.traits.includes('ap') && (champion.damageType === 'ap' || champion.damageType === 'hybrid')) ||
        (linked.traits.includes('ad') && (champion.damageType === 'ad' || champion.damageType === 'hybrid')) ||
        (linked.traits.includes('tank') && champion.damageType === 'tank') ||
        (linked.traits.includes('healShield') && champion.damageType === 'support');

      if (itemFits) {
        staticRuleScore += 7;
        tags.push(`绑定升级·${linked.name}`);
        reasons.push(`自带「${linked.name}」强化且契合 ${champion.name} 核心出装，成型速度快。`);
      } else {
        staticRuleScore -= 7;
        reasons.push(`绑定的「${linked.name}」偏离 ${champion.name} 常规出装路线，容易拖节奏。`);
      }
    }
  }

  // 3. Already-picked augment combo synergy (整局联动 — live delta)
  let comboBonus = 0;
  const comboTraits: string[] = [];
  for (const t of augTraits) {
    const existing = pickedTraitCount.get(t) || 0;
    if (existing > 0 && ['crit', 'burnDot', 'healShield', 'abilityHaste', 'onHit', 'attackSpeed', 'tank', 'hp', 'snowball', 'curse', 'stacking'].includes(t)) {
      comboBonus += Math.min(6, existing * 3.5);
      comboTraits.push(TRAIT_LABELS[t] || t);
    }
  }
  if (pickedNames.size > 0 && comboBonus >= 3.5) {
    const cappedCombo = Math.min(11, comboBonus);
    liveSynergyDelta += cappedCombo;
    tags.push('整局流派联动');
    reasons.push(`与已选海克斯在「${comboTraits.slice(0, 2).join(' + ')}」方向形成滚雪球联动。`);
  }

  // 4. Enemy & Ally Composition Adjustments (阵容针对 — live delta)
  const enemyTanks = enemyChampions.filter((c) => c.damageType === 'tank' || c.roles.includes('Tank')).length;
  const enemyAp = enemyChampions.filter((c) => c.damageType === 'ap').length;
  const enemyAssassins = enemyChampions.filter((c) => c.roles.includes('Assassin')).length;
  const enemySquishy = enemyChampions.filter((c) => c.isRanged && c.damageType !== 'tank').length;

  if (enemyTanks >= 2 && (augTraits.has('burnDot') || augTraits.has('onHit') || augTraits.has('execute') || augTraits.has('lifesteal'))) {
    liveSynergyDelta += 5;
    tags.push('克制多前排');
    reasons.push(`敌方有 ${enemyTanks} 名坦度前排，持续打坦/续航收益显著放大。`);
  }
  if (enemyAssassins >= 2 && (augTraits.has('healShield') || augTraits.has('tank') || augTraits.has('cc') || augment.name.includes('中娅'))) {
    liveSynergyDelta += 4.5;
    tags.push('防突进保命');
    reasons.push(`敌方突进刺客较多，保命与反手控制可明显提升团战存活率。`);
  }
  if (enemySquishy >= 3 && (augTraits.has('poke') || augTraits.has('burst') || augTraits.has('range') || augTraits.has('snowball'))) {
    liveSynergyDelta += 4;
    tags.push('压制脆皮阵容');
  }
  if (enemyAp >= 3 && (augTraits.has('healShield') || augTraits.has('tank'))) {
    liveSynergyDelta += 3;
  }

  // Ally enchanter / front-line check
  const allyCarries = allyChampions.filter((c) => c.roles.includes('Marksman') || c.roles.includes('Mage')).length;
  if (allyCarries >= 3 && champion.damageType === 'support' && augTraits.has('healShield')) {
    liveSynergyDelta += 4;
    tags.push('多核保护收益高');
  }

  // 5. Blend real China ARAM: Mayhem global win-rate stats (64.45M matches) with rule baseline
  const globalStat = db.getAugmentGlobalStat(champion.key, augment.id);
  let blendedBase = staticRuleScore;
  if (globalStat) {
    // Map Bayesian-smoothed win-rate delta vs champion baseline into calibrated 38..96 score
    const empiricalScore = Math.max(38, Math.min(96, 73 + globalStat.winRateDelta * 4.4));
    const empWeight = Math.min(0.68, (globalStat.games / (globalStat.games + 400)) * 0.68);
    blendedBase = empiricalScore * empWeight + staticRuleScore * (1 - empWeight);

    const deltaSign = globalStat.winRateDelta >= 0 ? '+' : '';
    const statLine = globalStat.lowSample
      ? `国服 ${db.globalStatsMeta?.patch || db.meta.patch} 胜率 ${globalStat.winRate.toFixed(1)}%（样本偏少 ${formatSampleZh(globalStat.games)}，结合规则评估）。`
      : `国服 ${db.globalStatsMeta?.patch || db.meta.patch} 实测胜率 ${globalStat.winRate.toFixed(1)}%（较${champion.name}均值 ${deltaSign}${globalStat.winRateDelta.toFixed(1)}%，样本 ${formatSampleZh(globalStat.games)}）。`;
    reasons.unshift(statLine);

    if (!globalStat.lowSample && globalStat.winRateDelta >= 3.0) {
      tags.unshift('国服高胜率核心');
    } else if (!globalStat.lowSample && globalStat.winRateDelta <= -3.5) {
      tags.unshift('国服低胜率慎选');
    }
  } else if (db.getChampionGlobalStat(champion.key)) {
    // Champion has full China empirical coverage, so unrecorded/out-of-pool augments
    // stay capped below verified empirical S/S+ meta winners unless boosted by live synergies.
    blendedBase = Math.min(staticRuleScore, 78);
  }

  const totalScore = blendedBase + liveSynergyDelta;

  // Ensure every card has clean, specific Chinese reasons & tags
  if (reasons.length === 0) {
    if (matchedPositiveTraits.length > 0) {
      const topLabels = matchedPositiveTraits
        .slice(0, 3)
        .map((t) => TRAIT_LABELS[t] || t)
        .join('、');
      reasons.push(`契合 ${champion.name} 的核心属性方向（${topLabels}），团战触发稳定。`);
    } else if (mismatchedTraits.length > 0) {
      const badLabels = mismatchedTraits
        .slice(0, 2)
        .map((t) => TRAIT_LABELS[t] || t)
        .join('、');
      reasons.push(`该卡偏向「${badLabels}」，与 ${champion.name} 常规玩法契合度偏低。`);
    } else {
      reasons.push(`通用型强化符文，无明显短板，可作为过渡或功能补充。`);
    }
  }

  if (tags.length === 0) {
    for (const t of matchedPositiveTraits.slice(0, 2)) {
      if (TRAIT_LABELS[t]) tags.push(TRAIT_LABELS[t]);
    }
    if (tags.length === 0) {
      tags.push(mismatchedTraits.length > 0 ? '契合度偏低' : '通用强化');
    }
  }

  const finalScore = Math.round(Math.min(99, Math.max(35, totalScore)));
  return {
    score: finalScore,
    tier: scoreToTier(finalScore),
    synergyTags: Array.from(new Set(tags)).slice(0, 3),
    reasons: reasons.slice(0, 2),
    globalWinRate: globalStat?.winRate,
    globalGames: globalStat?.games,
    highWinRate: globalStat?.highWinRate,
    highGames: globalStat?.highGames,
    winRateDelta: globalStat?.winRateDelta,
    lowSample: globalStat?.lowSample,
  };
}

export function evaluateAugmentChoices(params: {
  champion: Champion;
  offeredAugments: Augment[];
  pickedAugments: Augment[];
  allyChampions?: Champion[];
  enemyChampions?: Champion[];
  confidences?: number[];
  db: GameDatabase;
}): AugmentDecisionResult {
  const {
    champion,
    offeredAugments,
    pickedAugments,
    allyChampions = [],
    enemyChampions = [],
    confidences = [],
    db,
  } = params;

  const evaluated: AugmentRecommendation[] = offeredAugments.map((augment, slotIndex) => {
    const res = scoreSingleAugment({
      champion,
      augment,
      pickedAugments,
      allyChampions,
      enemyChampions,
      db,
    });
    return {
      augment,
      slotIndex,
      rank: 1,
      score: res.score,
      tier: res.tier,
      actionLabel: scoreToAction(res.score, augment.rarity),
      synergyTags: res.synergyTags,
      reasons: res.reasons,
      linkedItem: augment.linkedItemId ? db.itemById.get(augment.linkedItemId) : undefined,
      confidence: confidences[slotIndex],
      globalWinRate: res.globalWinRate,
      globalGames: res.globalGames,
      highWinRate: res.highWinRate,
      highGames: res.highGames,
      winRateDelta: res.winRateDelta,
      lowSample: res.lowSample,
    };
  });

  const sorted = [...evaluated].sort((a, b) => b.score - a.score);
  sorted.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  const best = sorted[0];
  const rarity = best?.augment.rarity || 'gold';
  const rerollThreshold = rarity === 'prismatic' ? 74 : rarity === 'gold' ? 70 : 66;
  const shouldReroll = Boolean(best && best.score < rerollThreshold);

  const cardCount = offeredAugments.length;
  const cardCountText = `${cardCount} 张卡`;
  const otherCardText = cardCount > 1 ? `其余 ${cardCount - 1} 张卡` : '候选卡';

  let headline = '等待识别或选择本轮海克斯卡片';
  let detail = '按快捷键抓取屏幕三选一/四选一区域，或直接在下方搜索选择卡片进行离线评分。';

  if (best) {
    const wrTag =
      best.globalWinRate !== undefined ? ` · 国服胜率 ${best.globalWinRate.toFixed(1)}%` : '';
    if (shouldReroll) {
      headline = `建议刷新（当前最高仅 ${best.score} 分 · ${best.tier}${wrTag}）`;
      detail = `本轮 ${cardCountText}对 ${champion.name} 均非核心质变，如还有刷新次数建议优先赌更契合的流派卡；若无刷新则选 #1「${best.augment.name}」。`;
    } else if (best.score >= 86) {
      headline = `强烈建议直接拿「${best.augment.name}」（${best.score} 分 · ${best.tier}${wrTag}）`;
      detail = `属于 ${champion.name} 的顶级核心符文，无需消耗刷新次数；选完后记得点击「确认已选」自动刷新出装建议。`;
    } else {
      const gap = sorted[1] ? best.score - sorted[1].score : 10;
      headline = `推荐首选「${best.augment.name}」（${best.score} 分 · ${best.tier}${wrTag}）`;
      detail =
        gap <= 3 && sorted[1]
          ? `与次选「${sorted[1].augment.name}」分差较小，可根据本局更缺输出还是保命二选一。`
          : `相比${otherCardText}综合收益领先明显，稳健拿下即可。`;
    }
  }

  const pickedNamesText =
    pickedAugments.length > 0
      ? `已选流派：${pickedAugments.map((a) => a.name).join(' + ')}`
      : `当前流派：${champion.name}（${champion.damageType.toUpperCase()} / ${champion.isRanged ? '远程' : '近战'}）`;

  return {
    recommendations: sorted,
    rerollAdvice: {
      shouldReroll,
      headline,
      detail,
    },
    archetypeSummary: pickedNamesText,
  };
}

export function rankAllAugmentsForChampion(
  champion: Champion,
  db: GameDatabase,
  options?: { rarity?: Augment['rarity'] | 'all'; pickedAugments?: Augment[] }
): Array<{
  augment: Augment;
  score: number;
  tier: PowerTier;
  synergyTags: string[];
  reasons: string[];
  globalWinRate?: number;
  globalGames?: number;
  highWinRate?: number | null;
  highGames?: number;
  winRateDelta?: number;
  lowSample?: boolean;
}> {
  const rarityFilter = options?.rarity ?? 'all';
  const picked = options?.pickedAugments ?? [];
  return db.augments
    .filter((a) => rarityFilter === 'all' || a.rarity === rarityFilter)
    .map((augment) => ({
      augment,
      ...scoreSingleAugment({
        champion,
        augment,
        pickedAugments: picked,
        allyChampions: [],
        enemyChampions: [],
        db,
      }),
    }))
    .sort((a, b) => b.score - a.score);
}
