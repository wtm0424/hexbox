import type {
  BenchSuggestion,
  ChampSelectAdvice,
  ChampSelectState,
  Champion,
  SummonerSpell,
} from '../types/game';
import type { GameDatabase } from '../data/database';
import { scoreToTier } from './augmentEngine';

function championEmpiricalScore(champ: Champion, db: GameDatabase): number {
  const stat = db.getChampionGlobalStat(champ.key);
  if (!stat) return champ.baseRating;
  // Map China Mayhem win rate (~43%..57%) cleanly onto 54..94 rating scale
  const fromWr = 74 + (stat.winRate - 50) * 3.1;
  return Math.max(52, Math.min(94, Math.round(fromWr)));
}

export function evaluateChampSelect(
  state: ChampSelectState,
  db: GameDatabase
): ChampSelectAdvice {
  const myChampion = db.championByKey.get(state.myChampionId) || null;
  const allies = state.allyChampionIds
    .map((id) => db.championByKey.get(id))
    .filter((c): c is Champion => Boolean(c));

  const adCount = allies.filter((c) => c.damageType === 'ad').length;
  const apCount = allies.filter((c) => c.damageType === 'ap').length;
  const tankCount = allies.filter((c) => c.damageType === 'tank' || c.roles.includes('Tank')).length;
  const supportCount = allies.filter((c) => c.damageType === 'support').length;

  const warnings: string[] = [];
  if (allies.length >= 4 && tankCount === 0) {
    warnings.push('队伍缺少前排开团与抗伤位，后期易被强开或难进场。');
  }
  if (allies.length >= 4 && apCount === 0 && allies.every((c) => c.damageType !== 'hybrid')) {
    warnings.push('纯物理输出阵容，敌方前排叠护甲后团战容易刮痧。');
  }
  if (allies.length >= 4 && adCount === 0 && allies.every((c) => c.damageType !== 'hybrid')) {
    warnings.push('纯魔法伤害阵容，敌方全员做魔抗/败魔后输出受限。');
  }
  if (supportCount >= 2) {
    warnings.push('辅助位偏多，注意确认团队持续输出是否充足。');
  }

  // Prefer real China ARAM Mayhem top spell pair when available
  let recommendedSpells: SummonerSpell[] = (myChampion?.recommendedSpells || ['Flash', 'Mark'])
    .map((shortKey) => db.summonerByShortKey.get(shortKey))
    .filter((s): s is SummonerSpell => Boolean(s));
  let spellReason = myChampion?.spellReason || '默认推荐闪现 + 雪球（标记）。';
  let spellPairWinRate: number | undefined;
  let spellPairPickRate: number | undefined;

  if (myChampion) {
    const topSpellPairs = db.getTopSpellsGlobal(myChampion.key);
    const bestPair = topSpellPairs[0];
    if (bestPair) {
      const resolved = bestPair.spells
        .map((key) => db.summonerByKey.get(key))
        .filter((s): s is SummonerSpell => Boolean(s));
      if (resolved.length === 2) {
        recommendedSpells = resolved;
        spellPairWinRate = bestPair.winRate;
        spellPairPickRate = bestPair.pickRate;
        spellReason = `国服 ${db.globalStatsMeta?.patch || db.meta.patch} 最常用技能组合（胜率 ${bestPair.winRate.toFixed(1)}% · 选取率 ${bestPair.pickRate.toFixed(1)}%）。${myChampion.spellReason}`;
      }
    }
  }

  const benchSuggestions: BenchSuggestion[] = state.benchChampionIds
    .map((id) => db.championByKey.get(id))
    .filter((c): c is Champion => Boolean(c))
    .map((champ) => {
      const stat = db.getChampionGlobalStat(champ.key);
      let score = championEmpiricalScore(champ, db);
      let fillsGap = false;
      const reasons: string[] = [];

      if (tankCount === 0 && (champ.damageType === 'tank' || champ.roles.includes('Tank'))) {
        score += 14;
        fillsGap = true;
        reasons.push('补足队伍急需的前排与开团控制');
      }
      if (apCount === 0 && champ.damageType === 'ap') {
        score += 10;
        fillsGap = true;
        reasons.push('补齐魔法伤害，避免被敌方全护甲针对');
      }
      if (adCount === 0 && champ.damageType === 'ad') {
        score += 10;
        fillsGap = true;
        reasons.push('补足持续物理输出与拆塔能力');
      }
      if (
        supportCount === 0 &&
        champ.damageType === 'support' &&
        allies.filter((c) => c.roles.includes('Marksman')).length >= 1
      ) {
        score += 7;
        fillsGap = true;
        reasons.push('搭配己方射手触发盾奶海克斯收益极高');
      }

      if (stat) {
        const statText = `国服海斗胜率 ${stat.winRate.toFixed(1)}%（排名 #${stat.rank}）`;
        if (reasons.length > 0) {
          reasons[0] = `${reasons[0]} · ${statText}`;
        } else {
          reasons.push(
            stat.winRate >= 52
              ? `${statText}，当前版本强势版本答案`
              : `${statText}，${champ.isRanged ? '远程消耗表现稳健' : '近战进场上限出色'}`
          );
        }
      } else if (reasons.length === 0) {
        reasons.push(
          champ.isRanged
            ? '海克斯大乱斗长手消耗与吃卡上限都很稳定'
            : '近战进场与雪球/坦度海克斯上限出色'
        );
      }

      const finalScore = Math.min(97, Math.round(score));
      return {
        champion: champ,
        score: finalScore,
        tier: scoreToTier(finalScore),
        reason: reasons[0],
        fillsGap,
        globalWinRate: stat?.winRate,
        globalPickRate: stat?.pickRate,
        globalRank: stat?.rank,
        highWinRate: stat?.highWinRate,
      };
    })
    .sort((a, b) => b.score - a.score);

  const myGlobalStat = myChampion ? db.getChampionGlobalStat(myChampion.key) : null;
  const myRating = myChampion ? championEmpiricalScore(myChampion, db) : 70;

  return {
    myChampion,
    rating: Math.min(96, myRating),
    tier: scoreToTier(myRating),
    globalStat: myGlobalStat,
    recommendedSpells,
    spellReason,
    spellPairWinRate,
    spellPairPickRate,
    compSummary: {
      adCount,
      apCount,
      tankCount,
      supportCount,
      warnings,
    },
    benchSuggestions,
  };
}
