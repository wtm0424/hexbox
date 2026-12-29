import type { Augment } from '../types/game';

/**
 * Common OCR character confusion clusters in Chinese game fonts (FZLTH / Source Han Sans).
 * Characters in the same cluster incur a discounted substitution cost (0.25 instead of 1.0).
 */
const CONFUSION_GROUPS = [
  '已己巳',
  '未末',
  '土士干千于',
  '日曰目白自',
  '人入八',
  '大太天犬夫',
  '刀力',
  '爆暴',
  '迅讯',
  '剑敛敛',
  '盾看眉',
  '魔麻磨',
  '炽织识',
  '闪问间',
  '斩渐暂',
  '律津',
  '涌通痛',
  '击出',
  '戒成或',
  '转传',
  '疗序',
  '护抓',
  '符付附',
  '环坏怀',
  '灵灭',
  '秘密',
  '瞄描',
  '狙阻',
  '锋峰蜂',
  '影景',
  '魂魄',
  '契刻',
  '锻段',
  '叠垒',
];

const CONFUSION_MAP = new Map<string, Set<string>>();
for (const group of CONFUSION_GROUPS) {
  const chars = [...group];
  for (const c of chars) {
    if (!CONFUSION_MAP.has(c)) CONFUSION_MAP.set(c, new Set());
    for (const other of chars) {
      if (other !== c) CONFUSION_MAP.get(c)!.add(other);
    }
  }
}

const NOISE_WORDS = [
  '白银',
  '黄金',
  '棱彩',
  '新',
  '刷新',
  '强化符文',
  '海克斯',
  '选择',
  'NEW',
];

export function normalizeOcrChinese(raw: string): string {
  if (!raw) return '';
  let text = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[【】\[\]()（）<>《》"'`~!@#$%^&*_+=|\\/?.,，。、；;！!·…—\-]/g, '')
    .replace(/\s+/g, '')
    .trim();

  // Normalize full-width colons/punctuation while keeping meaningful colon in "升级：xxx"
  text = text.replace(/[:：]/g, '');

  for (const noise of NOISE_WORDS) {
    if (text.length > noise.length + 1 && text.startsWith(noise)) {
      text = text.slice(noise.length);
    }
    if (text.length > noise.length + 1 && text.endsWith(noise)) {
      text = text.slice(0, -noise.length);
    }
  }
  return text;
}

function weightedLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const ca = a[i - 1];
      const cb = b[j - 1];
      let subCost = 1;
      if (ca === cb) {
        subCost = 0;
      } else if (CONFUSION_MAP.get(ca)?.has(cb)) {
        subCost = 0.28;
      }
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + subCost
      );
    }
  }
  return dp[m][n];
}

function charDiceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const countA = new Map<string, number>();
  for (const c of a) countA.set(c, (countA.get(c) || 0) + 1);
  let overlap = 0;
  for (const c of b) {
    const left = countA.get(c) || 0;
    if (left > 0) {
      overlap++;
      countA.set(c, left - 1);
    }
  }
  return (2 * overlap) / (a.length + b.length);
}

export interface AugmentMatchCandidate {
  augment: Augment;
  confidence: number;
}

export interface AugmentMatchResult {
  best: AugmentMatchCandidate | null;
  candidates: AugmentMatchCandidate[];
  normalizedInput: string;
}

/**
 * Matches noisy Chinese OCR text against all 244 official KIWI augment names.
 */
export function matchAugmentFromOcrText(
  rawText: string,
  augments: Augment[],
  minConfidence = 0.48
): AugmentMatchResult {
  const normalizedInput = normalizeOcrChinese(rawText);
  if (!normalizedInput) {
    return { best: null, candidates: [], normalizedInput: '' };
  }

  const scored: AugmentMatchCandidate[] = [];

  for (const aug of augments) {
    const target = normalizeOcrChinese(aug.name);
    if (!target) continue;

    let score = 0;

    if (normalizedInput === target) {
      score = 1.0;
    } else if (normalizedInput.includes(target) && target.length >= 2) {
      // Captured title plus surrounding noise
      const extraRatio = Math.max(0, normalizedInput.length - target.length) / Math.max(normalizedInput.length, 1);
      score = Math.max(0.84, 0.97 - extraRatio * 0.22);
    } else if (target.includes(normalizedInput) && normalizedInput.length >= 2) {
      // Partial title cut off slightly
      const coverage = normalizedInput.length / target.length;
      score = 0.62 + coverage * 0.32;
    } else {
      const dist = weightedLevenshtein(normalizedInput, target);
      const maxLen = Math.max(normalizedInput.length, target.length);
      const editSim = Math.max(0, 1 - dist / maxLen);
      const diceSim = charDiceSimilarity(normalizedInput, target);
      score = editSim * 0.68 + diceSim * 0.32;
    }

    scored.push({
      augment: aug,
      confidence: Number(Math.min(1, Math.max(0, score)).toFixed(3)),
    });
  }

  scored.sort((a, b) => b.confidence - a.confidence || b.augment.name.length - a.augment.name.length);
  const topCandidates = scored.slice(0, 4);
  const best = topCandidates[0] && topCandidates[0].confidence >= minConfidence ? topCandidates[0] : null;

  return {
    best,
    candidates: topCandidates,
    normalizedInput,
  };
}

/**
 * Compares OCR results from the 3-card standard layout vs the 4-card Maestro Jhin layout
 * captured from the same screenshot, picking whichever layout yields more unique confident
 * augment hits (with confidence sum tie-breaker).
 */
export function selectBestOcrLayout(
  slots3: Array<{ slotIndex: number; rawText: string; matchedAugmentId: number | null; confidence: number; candidates: Array<{ augmentId: number; name: string; confidence: number }> }>,
  slots4: Array<{ slotIndex: number; rawText: string; matchedAugmentId: number | null; confidence: number; candidates: Array<{ augmentId: number; name: string; confidence: number }> }>,
  minConfidence = 0.48
): { layout: 3 | 4; slots: typeof slots3 } {
  const scoreSet = (list: typeof slots3) => {
    const bestByAugment = new Map<number, number>();
    for (const s of list) {
      if (s.matchedAugmentId !== null && s.confidence >= minConfidence) {
        const prev = bestByAugment.get(s.matchedAugmentId) ?? 0;
        if (s.confidence > prev) bestByAugment.set(s.matchedAugmentId, s.confidence);
      }
    }
    let confSum = 0;
    for (const c of bestByAugment.values()) confSum += c;
    return { uniqueHits: bestByAugment.size, confSum };
  };

  const s3 = scoreSet(slots3);
  const s4 = scoreSet(slots4);

  // Clear winner by unique matched augment count
  if (s4.uniqueHits > s3.uniqueHits && s4.uniqueHits >= 2) {
    return { layout: 4, slots: slots4 };
  }
  if (s3.uniqueHits > s4.uniqueHits && s3.uniqueHits >= 1) {
    return { layout: 3, slots: slots3 };
  }

  // Tie-breaker: require 4-card layout to beat 3-card confidence sum by a small margin (+0.08)
  if (s4.uniqueHits >= 2 && s4.confSum > s3.confSum + 0.08) {
    return { layout: 4, slots: slots4 };
  }
  if (s4.uniqueHits > 0 && s3.uniqueHits === 0) {
    return { layout: 4, slots: slots4 };
  }

  return { layout: 3, slots: slots3 };
}
