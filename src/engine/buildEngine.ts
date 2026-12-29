import type { Augment, BuildRecommendation, Champion, GameItem } from '../types/game';
import type { GameDatabase } from '../data/database';

function pickItemByIds(db: GameDatabase, ids: string[]): GameItem | null {
  for (const id of ids) {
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
    .filter((i) => !i.isBoots && !i.isStarter && !excludeIds.has(i.id))
    .map((item) => ({ item, score: scoreFn(item) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.item);
}

/**
 * Generates an augment-aware, enemy-adaptive Howling Abyss build path completely offline.
 */
export function recommendBuild(params: {
  champion: Champion;
  pickedAugments: Augment[];
  enemyChampions?: Champion[];
  db: GameDatabase;
}): BuildRecommendation {
  const { champion, pickedAugments, enemyChampions = [], db } = params;
  const champTraits = new Set(champion.traits);
  const pickedTraits = new Set(pickedAugments.flatMap((a) => a.traits));

  const hasJeweled = pickedAugments.some(
    (a) => /JeweledGauntlet/i.test(a.apiName) || a.name.includes('珠光护手')
  );
  const hasAdToAp = pickedTraits.has('convertAdToAp');
  const hasBurnAugment = pickedTraits.has('burnDot');

  const enemyAp = enemyChampions.filter((c) => c.damageType === 'ap').length;
  const enemyAd = enemyChampions.filter((c) => c.damageType === 'ad').length;
  const enemyTanks = enemyChampions.filter((c) => c.damageType === 'tank' || c.roles.includes('Tank')).length;
  const enemyHealers = enemyChampions.filter(
    (c) => c.traits.includes('healShield') || c.traits.includes('lifesteal')
  ).length;
  const enemyCc = enemyChampions.filter((c) => c.traits.includes('cc')).length;

  // 1. Starter item
  let starterIds = ['3184']; // 守护者战锤
  if (champion.damageType === 'ap' || champion.damageType === 'support') {
    starterIds = ['3112']; // 守护者法球
  } else if (champion.damageType === 'tank') {
    starterIds = ['2051']; // 守护者号角
  } else if (champion.roles.includes('Assassin')) {
    starterIds = ['3177', '3184']; // 守护者之刃
  }
  const starter = pickItemByIds(db, starterIds);

  // 2. Boots
  let bootsIds = ['3158', '3111'];
  if (champion.damageType === 'tank') {
    bootsIds = enemyAp >= 3 || enemyCc >= 3 ? ['3111', '3047'] : ['3047', '3111'];
  } else if (champion.damageType === 'ap') {
    bootsIds = pickedTraits.has('abilityHaste') ? ['3020', '3158'] : ['3020', '3158'];
  } else if (champion.damageType === 'support') {
    bootsIds = ['3158', '3111'];
  } else if (champTraits.has('attackSpeed') || champion.roles.includes('Marksman')) {
    bootsIds = ['3006', '3009'];
  } else {
    bootsIds = enemyCc >= 3 ? ['3111', '3158'] : ['3158', '3047'];
  }
  const boots =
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

  // 3. Core 3 items (prioritizing Augment-linked upgrade items!)
  const usedIds = new Set<string>([boots.id]);
  if (starter) usedIds.add(starter.id);

  const coreItems: BuildRecommendation['coreItems'] = [];

  for (const aug of pickedAugments) {
    if (aug.linkedItemId && !usedIds.has(aug.linkedItemId)) {
      const linked = db.itemById.get(aug.linkedItemId);
      if (linked) {
        usedIds.add(linked.id);
        coreItems.push({
          item: linked,
          reason: `触发海克斯「${aug.name}」专属升级效果，优先裸出收益拉满。`,
          forcedByAugment: aug.name,
        });
      }
    }
  }

  // Special build pivots driven by major augments
  if (hasJeweled && champion.damageType === 'ap') {
    const shadowflame = pickItemByIds(db, ['4645']);
    if (shadowflame && !usedIds.has(shadowflame.id) && coreItems.length < 3) {
      usedIds.add(shadowflame.id);
      coreItems.push({
        item: shadowflame,
        reason: '配合「珠光护手」放大技能暴击斩杀伤害。',
        forcedByAugment: '珠光护手',
      });
    }
  }
  if (hasBurnAugment && (champion.damageType === 'ap' || champion.damageType === 'support')) {
    const burnItem = pickItemByIds(db, ['6653', '2503']); // 兰德里 / 黯炎火炬
    if (burnItem && !usedIds.has(burnItem.id) && coreItems.length < 3) {
      usedIds.add(burnItem.id);
      coreItems.push({
        item: burnItem,
        reason: '与灼烧系海克斯叠加持续百分比烫伤，打团总伤极高。',
      });
    }
  }

  // Resolve real China server top-3 core 3-item builds for this champion
  const rawGlobalBuilds = db.getCoreBuildsGlobal(champion.key);
  const globalCoreBuilds = rawGlobalBuilds
    .map((b) => ({
      items: b.items
        .map((id) => db.itemById.get(id))
        .filter((it): it is GameItem => Boolean(it)),
      winRate: b.winRate,
      pickRate: b.pickRate,
      games: b.games,
    }))
    .filter((b) => b.items.length >= 2);

  const attachItemStat = (
    item: GameItem,
    reason: string,
    forcedByAugment?: string
  ) => {
    const st = db.getItemGlobalStat(champion.key, item.id);
    return {
      item,
      reason,
      forcedByAugment,
      winRate: st?.winRate,
      pickRate: st?.pickRate,
      games: st?.games,
    };
  };

  // Fill remaining core slots from #1 China server Mayhem core build first!
  if (globalCoreBuilds.length > 0 && coreItems.length < 3) {
    const primaryBuild = globalCoreBuilds[0];
    for (const item of primaryBuild.items) {
      if (coreItems.length >= 3) break;
      if (usedIds.has(item.id)) continue;
      usedIds.add(item.id);
      const st = db.getItemGlobalStat(champion.key, item.id);
      const statNote = st
        ? `国服热门核心（单件胜率 ${st.winRate.toFixed(1)}% · 持有率 ${st.pickRate.toFixed(1)}%）`
        : `国服高分段主流三件套核心（套装胜率 ${primaryBuild.winRate.toFixed(1)}%）`;
      coreItems.push(attachItemStat(item, statNote));
    }
  }

  // Enrich already-pushed augment-forced core items with global single-item stats
  for (let i = 0; i < coreItems.length; i++) {
    if (coreItems[i].winRate === undefined) {
      const st = db.getItemGlobalStat(champion.key, coreItems[i].item.id);
      if (st) {
        coreItems[i] = {
          ...coreItems[i],
          winRate: st.winRate,
          pickRate: st.pickRate,
          games: st.games,
        };
      }
    }
  }

  // Fill any remaining core slots from curated archetype pools (all validated against Patch 16.24 db)
  let archetypePool: Array<{ ids: string[]; reason: string }> = [];

  if (champion.damageType === 'ap') {
    archetypePool = [
      { ids: ['6655', '2503', '6653'], reason: '法力续航 + 技能急速与爆发消耗核心' },
      { ids: ['4645', '4628', '3157'], reason: '拉高团战法穿爆发与斩杀线' },
      { ids: ['3089', '3135', '4646'], reason: '中后期法强质变，放大所有技能与海克斯加成' },
    ];
  } else if (champion.damageType === 'support') {
    archetypePool = [
      { ids: ['6617', '3107', '6620'], reason: '放大团队治疗护盾链，契合软辅海克斯' },
      { ids: ['3504', '6616', '3107'], reason: '给己方核心提供攻速/法强增益' },
      { ids: ['4005', '2065', '3222'], reason: '强化团战拉扯与功能保核能力' },
    ];
  } else if (champion.damageType === 'tank') {
    archetypePool = [
      { ids: ['3084', '2502', '3068'], reason: '大乱斗频繁团战快速叠层，拉满前排身板' },
      { ids: ['2504', '3065', '3075'], reason: '针对敌方主要伤害类型提供高额双抗与回复' },
      { ids: ['3083', '3143', '3193'], reason: '大幅提升持续作战与二次进场容错' },
    ];
  } else if (champTraits.has('onHit') && !champTraits.has('crit')) {
    archetypePool = [
      { ids: ['3153', '6672', '3124'], reason: '高攻速 + 攻击特效核心，打前排效率极高' },
      { ids: ['3124', '3091', '3302'], reason: '双倍触发攻击特效，与普攻海克斯高度联动' },
      { ids: ['3085', '3091', '3072'], reason: '团战多目标AOE溅射与吸血续航' },
    ];
  } else if (champion.roles.includes('Marksman') || champTraits.has('crit')) {
    archetypePool = [
      { ids: ['6676', '3032', '6672'], reason: '前期高攻击力/暴击平滑过渡，团战收割强' },
      { ids: ['3031', '3085', '3046'], reason: '暴击流核心质变件，大幅拉高普攻输出' },
      { ids: ['3036', '3033', '3072'], reason: '中期护穿打坦 + 吸血拉扯保障持续输出' },
    ];
  } else if (champion.roles.includes('Assassin')) {
    archetypePool = [
      { ids: ['6697', '6692', '3142'], reason: '大乱斗击杀频繁，高穿甲快速滚雪球' },
      { ids: ['6698', '6694', '3814'], reason: '强化一套技能秒杀后排与进场容错' },
      { ids: ['6694', '6333', '3026'], reason: '破甲收割并防止进场后被瞬间反杀' },
    ];
  } else {
    // Fighter / Bruiser / Hybrid
    archetypePool = [
      { ids: ['6610', '3078', '3071'], reason: '战士核心：技能急速、血量与持续换血能力兼备' },
      { ids: ['3053', '6333', '3119'], reason: '进场抗爆发护盾与减伤，提高团战存活时间' },
      { ids: ['3071', '3065', '3748'], reason: '团队破甲与坦度兼顾，越打越强' },
    ];
  }

  for (const entry of archetypePool) {
    if (coreItems.length >= 3) break;
    const item = pickItemByIds(db, entry.ids.filter((id) => !usedIds.has(id)));
    if (item) {
      usedIds.add(item.id);
      coreItems.push(attachItemStat(item, entry.reason));
    }
  }

  // Fallback fill from traits if any slot still open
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

  // 4. Situational 3 items (enemy-adaptive)
  const situationalItems: BuildRecommendation['situationalItems'] = [];
  const pushSituational = (ids: string[], reason: string) => {
    if (situationalItems.length >= 3) return;
    const item = pickItemByIds(db, ids.filter((id) => !usedIds.has(id)));
    if (item) {
      usedIds.add(item.id);
      situationalItems.push(attachItemStat(item, reason));
    }
  };

  if (enemyHealers >= 2) {
    const antiHealIds =
      champion.damageType === 'ap' || champion.damageType === 'support'
        ? ['3165']
        : champion.damageType === 'tank'
          ? ['3075']
          : ['3033', '6609'];
    pushSituational(antiHealIds, `敌方回复/盾奶较多（${enemyHealers} 人），尽早补重伤限制回血。`);
  }

  if (enemyTanks >= 2) {
    const antiTankIds =
      champion.damageType === 'ap'
        ? ['3135', '6653', '3137']
        : champion.damageType === 'tank'
          ? ['3075', '3068']
          : ['3036', '3153', '3071'];
    pushSituational(antiTankIds, `敌方前排较多（${enemyTanks} 人），补百分比穿透/打坦装。`);
  }

  if (enemyAp >= 3) {
    const mrIds =
      champion.damageType === 'ap'
        ? ['3102']
        : champion.damageType === 'tank'
          ? ['2504', '4401', '3065']
          : ['3156', '3091', '3139'];
    pushSituational(mrIds, `敌方魔法伤害偏重（${enemyAp} 人），补魔抗装提升容错。`);
  }

  if (enemyAd >= 3) {
    const armorIds =
      champion.damageType === 'ap'
        ? ['3157']
        : champion.damageType === 'tank'
          ? ['3143', '3110', '3075']
          : ['6333', '3026'];
    pushSituational(armorIds, `敌方物理爆发较多（${enemyAd} 人），补护甲/保命装防秒杀。`);
  }

  // General high-value safety fallbacks to fill up to 3 situational items
  if (champion.damageType === 'ap') {
    pushSituational(['3157', '3102', '3135'], '中娅/女妖防开团秒杀，保住关键输出轮次。');
    pushSituational(['3135', '3137', '4629'], '后期补法穿或移速拉扯。');
  } else if (champion.damageType === 'tank') {
    pushSituational(['3083', '3110', '3143'], '狂徒/冰心/兰顿提升持续抗伤与团战续航。');
    pushSituational(['3065', '2504', '3190'], '振奋/败魔/鸟盾强化团战承伤与团队保护。');
  } else {
    pushSituational(['3072', '3026', '6333'], '补吸血或复活甲，防止团战先手阵亡。');
    pushSituational(['3139', '3156', '3036'], '解控水银弯刀或大穿甲收尾。');
  }

  const summaryParts: string[] = [];
  if (coreItems.some((c) => c.forcedByAugment)) {
    const augNames = coreItems
      .map((c) => c.forcedByAugment)
      .filter(Boolean)
      .join('、');
    summaryParts.push(`已围绕海克斯「${augNames}」动态调整国服高胜率核心顺序`);
  } else if (hasAdToAp) {
    summaryParts.push('已触发「物理转魔法」思路，可优先兼顾高属性装');
  } else if (globalCoreBuilds.length > 0) {
    summaryParts.push(
      `基于国服 ${db.globalStatsMeta?.patch || db.meta.patch} 高分段三件套（首选胜率 ${globalCoreBuilds[0].winRate.toFixed(1)}%）`
    );
  } else {
    summaryParts.push(`${champion.name} 常规海克斯大乱斗强势出装路线`);
  }
  if (enemyHealers >= 2) summaryParts.push('注意中期补重伤');
  if (enemyTanks >= 2) summaryParts.push('优先做百分比穿透');

  return {
    starter,
    boots,
    coreItems,
    situationalItems,
    globalCoreBuilds,
    buildSummary: `${summaryParts.join('；')}。`,
  };
}
