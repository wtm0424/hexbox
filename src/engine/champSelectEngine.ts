import type {
  BenchSuggestion,
  ChampSelectAdvice,
  ChampSelectState,
  Champion,
  SummonerSpell,
} from '../types/game';
import type { GameDatabase } from '../data/database';
import { scoreToTier } from './augmentEngine';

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

  const recommendedSpells: SummonerSpell[] = (myChampion?.recommendedSpells || ['Flash', 'Mark'])
    .map((shortKey) => db.summonerByShortKey.get(shortKey))
    .filter((s): s is SummonerSpell => Boolean(s));

  const benchSuggestions: BenchSuggestion[] = state.benchChampionIds
    .map((id) => db.championByKey.get(id))
    .filter((c): c is Champion => Boolean(c))
    .map((champ) => {
      let score = champ.baseRating;
      let fillsGap = false;
      const reasons: string[] = [];

      if (tankCount === 0 && (champ.damageType === 'tank' || champ.roles.includes('Tank'))) {
        score += 11;
        fillsGap = true;
        reasons.push('补足队伍急需的前排与开团控制');
      }
      if (apCount === 0 && champ.damageType === 'ap') {
        score += 9;
        fillsGap = true;
        reasons.push('补齐魔法伤害，避免被敌方全护甲针对');
      }
      if (adCount === 0 && champ.damageType === 'ad') {
        score += 9;
        fillsGap = true;
        reasons.push('补足持续物理输出与拆塔能力');
      }
      if (supportCount === 0 && champ.damageType === 'support' && allies.filter((c) => c.roles.includes('Marksman')).length >= 1) {
        score += 6;
        fillsGap = true;
        reasons.push('搭配己方射手触发盾奶海克斯收益极高');
      }
      if (reasons.length === 0) {
        reasons.push(
          champ.isRanged
            ? '海克斯大乱斗长手消耗与吃卡上限都很稳定'
            : '近战进场与雪球/坦度海克斯上限出色'
        );
      }

      const finalScore = Math.min(96, Math.round(score));
      return {
        champion: champ,
        score: finalScore,
        tier: scoreToTier(finalScore),
        reason: reasons[0],
        fillsGap,
      };
    })
    .sort((a, b) => b.score - a.score);

  const myRating = myChampion ? myChampion.baseRating + (myChampion.isRanged ? 3 : 1) : 70;

  return {
    myChampion,
    rating: Math.min(95, myRating),
    tier: scoreToTier(myRating),
    recommendedSpells,
    spellReason: myChampion?.spellReason || '默认推荐闪现 + 雪球（标记）。',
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
