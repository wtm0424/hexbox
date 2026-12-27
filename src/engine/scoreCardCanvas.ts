import type { GameDatabase } from '../data/database';
import type { SummonerOverview } from '../types/game';
import type { ComprehensivePlayerReport } from './matchAnalytics';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImageSafe(url: string, timeoutMs = 2600): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Renders a crisp high-DPI (1200x680) shareable PNG match score card matching the active theme.
 */
export async function renderScoreCardDataUrl(params: {
  summoner: SummonerOverview;
  report: ComprehensivePlayerReport;
  db: GameDatabase;
  theme: 'light' | 'dark';
}): Promise<string> {
  const { summoner, report, db, theme } = params;
  const W = 1200;
  const H = 680;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const isLight = theme === 'light';
  const pal = isLight
    ? {
        bg: '#f4f0e6',
        surface: '#faf8f2',
        inset: '#efeae0',
        border: '#dfd8c8',
        ink: '#1f1d18',
        sub: '#5f5a4f',
        muted: '#8c8678',
        accent: '#9a742b',
        good: '#1c7c54',
        bad: '#c24136',
        blue: '#2f6f9f',
      }
    : {
        bg: '#0c1017',
        surface: '#141a25',
        inset: '#10151f',
        border: 'rgba(255,255,255,0.1)',
        ink: '#eef2f7',
        sub: '#9aa7b8',
        muted: '#69778a',
        accent: '#e4cb96',
        good: '#34d399',
        bad: '#f87171',
        blue: '#38bdf8',
      };

  // Background
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  roundRect(ctx, 28, 28, W - 56, H - 56, 18);
  ctx.fillStyle = pal.surface;
  ctx.fill();
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Top editorial accent rule
  ctx.fillStyle = pal.accent;
  ctx.fillRect(56, 56, 5, 42);

  // Header brand & date
  ctx.fillStyle = pal.ink;
  ctx.font = '700 28px "Noto Sans SC", "Microsoft YaHei UI", sans-serif';
  ctx.fillText('HexPilot · 海克斯大乱斗查分卡', 74, 84);

  ctx.fillStyle = pal.muted;
  ctx.font = '500 15px "JetBrains Mono", "Microsoft YaHei UI", monospace';
  const dateStr = new Date().toLocaleDateString('zh-CN');
  ctx.fillText(
    `Patch ${db.meta.patch} · 近 ${report.totalSampled} 场（有效 ${report.validGames} 场）· ${dateStr}`,
    74,
    108
  );

  // Summoner avatar + Name
  const avatarUrl = `https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/profileicon/${summoner.profileIconId}.png`;
  const avatarImg = await loadImageSafe(avatarUrl);
  ctx.save();
  roundRect(ctx, 56, 134, 72, 72, 12);
  ctx.clip();
  if (avatarImg) {
    ctx.drawImage(avatarImg, 56, 134, 72, 72);
  } else {
    ctx.fillStyle = pal.inset;
    ctx.fillRect(56, 134, 72, 72);
    ctx.fillStyle = pal.accent;
    ctx.font = '700 28px sans-serif';
    ctx.fillText(summoner.gameName.slice(0, 1) || 'H', 82, 180);
  }
  ctx.restore();
  roundRect(ctx, 56, 134, 72, 72, 12);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.font = '800 30px "Noto Sans SC", "Microsoft YaHei UI", sans-serif';
  ctx.fillText(summoner.gameName, 146, 168);
  const nameWidth = ctx.measureText(summoner.gameName).width;
  if (summoner.tagLine) {
    ctx.fillStyle = pal.muted;
    ctx.font = '600 20px "JetBrains Mono", monospace';
    ctx.fillText(`#${summoner.tagLine}`, 154 + nameWidth, 168);
  }

  ctx.fillStyle = pal.sub;
  ctx.font = '500 16px "Noto Sans SC", "Microsoft YaHei UI", sans-serif';
  const metaParts = [
    summoner.serverName || '国服',
    summoner.summonerLevel > 0 ? `Lv.${summoner.summonerLevel}` : '',
    summoner.soloRank ? `单双排 ${summoner.soloRank}` : '',
    summoner.flexRank ? `灵活 ${summoner.flexRank}` : '',
  ].filter(Boolean);
  ctx.fillText(metaParts.join('  ·  '), 146, 198);

  // Right-top Estimated Rating Badge
  roundRect(ctx, W - 290, 124, 234, 92, 14);
  ctx.fillStyle = pal.inset;
  ctx.fill();
  ctx.strokeStyle = pal.border;
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = '600 14px "Noto Sans SC", sans-serif';
  ctx.fillText('本机海斗战力预估分', W - 270, 152);
  ctx.fillStyle = pal.ink;
  ctx.font = '800 44px "JetBrains Mono", monospace';
  ctx.fillText(String(report.estimatedRating), W - 270, 200);

  // 4 Primary KPI Boxes
  const kpis = [
    { label: '对局均分', value: report.avgScore.toFixed(1), color: pal.ink },
    { label: '有效胜负', value: `${report.wins}胜 ${report.losses}负`, color: pal.ink },
    {
      label: '有效胜率',
      value: `${report.winRate}%`,
      color: report.winRate >= 50 ? pal.good : pal.bad,
    },
    { label: '均 KDA / 参团', value: `${report.avgKda} · ${report.avgKillParticipation}%`, color: pal.ink },
  ];

  const boxW = 258;
  const boxGap = 18;
  kpis.forEach((k, idx) => {
    const bx = 56 + idx * (boxW + boxGap);
    const by = 236;
    roundRect(ctx, bx, by, boxW, 92, 12);
    ctx.fillStyle = pal.inset;
    ctx.fill();
    ctx.strokeStyle = pal.border;
    ctx.stroke();

    ctx.fillStyle = pal.muted;
    ctx.font = '600 14px "Noto Sans SC", sans-serif';
    ctx.fillText(k.label, bx + 18, by + 30);

    ctx.fillStyle = k.color;
    ctx.font = '800 30px "JetBrains Mono", "Noto Sans SC", monospace';
    ctx.fillText(k.value, bx + 18, by + 72);
  });

  // Secondary Metrics Strip
  roundRect(ctx, 56, 348, W - 112, 62, 12);
  ctx.fillStyle = pal.inset;
  ctx.fill();
  ctx.strokeStyle = pal.border;
  ctx.stroke();

  const subMetrics = [
    `伤害比 ${report.avgDamageShare}%`,
    `承伤比 ${report.avgTankShare}%`,
    `经济比 ${report.avgGoldShare}%`,
    `伤转 ${report.damageConversion}`,
    `分均补刀 ${report.avgCsPerMin}`,
    `本次游玩 ${report.sessionRecord.wins}胜${report.sessionRecord.losses}负`,
    `蓝 ${report.sideDistribution.blueGames} / 红 ${report.sideDistribution.redGames}`,
  ];
  ctx.fillStyle = pal.sub;
  ctx.font = '600 15px "JetBrains Mono", "Noto Sans SC", sans-serif';
  let mx = 76;
  for (const text of subMetrics) {
    ctx.fillText(text, mx, 385);
    mx += ctx.measureText(text).width + 32;
  }

  // Bottom 3 Columns: Top Champions | Recent Teammates | Top Augments
  const colY = 430;
  const colH = 192;
  const colW = 348;

  // Col 1: Top Champions
  roundRect(ctx, 56, colY, colW, colH, 12);
  ctx.fillStyle = pal.inset;
  ctx.fill();
  ctx.strokeStyle = pal.border;
  ctx.stroke();
  ctx.fillStyle = pal.ink;
  ctx.font = '700 16px "Noto Sans SC", sans-serif';
  ctx.fillText('常用英雄表现', 74, colY + 30);

  report.championStats.slice(0, 4).forEach((cs, idx) => {
    const c = db.championByKey.get(cs.championId);
    const ry = colY + 64 + idx * 32;
    ctx.fillStyle = pal.ink;
    ctx.font = '600 15px "Noto Sans SC", sans-serif';
    ctx.fillText(c?.name || `#${cs.championId}`, 74, ry);

    ctx.fillStyle = pal.muted;
    ctx.font = '500 13px "JetBrains Mono", monospace';
    ctx.fillText(`${cs.games}场 · KDA ${cs.avgKda}`, 182, ry);

    ctx.fillStyle = cs.winRate >= 50 ? pal.good : pal.bad;
    ctx.font = '700 15px "JetBrains Mono", monospace';
    ctx.fillText(`${cs.winRate}%`, 340, ry);
  });

  // Col 2: Recent Teammates
  const c2x = 56 + colW + 22;
  roundRect(ctx, c2x, colY, colW, colH, 12);
  ctx.fillStyle = pal.inset;
  ctx.fill();
  ctx.strokeStyle = pal.border;
  ctx.stroke();
  ctx.fillStyle = pal.ink;
  ctx.font = '700 16px "Noto Sans SC", sans-serif';
  ctx.fillText('近期同队开黑搭子', c2x + 18, colY + 30);

  if (report.recentTeammates.length === 0) {
    ctx.fillStyle = pal.muted;
    ctx.font = '500 14px "Noto Sans SC", sans-serif';
    ctx.fillText('近 30 场暂无同队 ≥2 场的开黑搭子', c2x + 18, colY + 72);
  } else {
    report.recentTeammates.slice(0, 4).forEach((tm, idx) => {
      const ry = colY + 64 + idx * 32;
      ctx.fillStyle = pal.ink;
      ctx.font = '600 15px "Noto Sans SC", sans-serif';
      const short = tm.displayShort.length > 9 ? `${tm.displayShort.slice(0, 9)}…` : tm.displayShort;
      ctx.fillText(short, c2x + 18, ry);

      ctx.fillStyle = pal.muted;
      ctx.font = '500 13px "JetBrains Mono", monospace';
      ctx.fillText(`${tm.games}场 (${tm.wins}胜${tm.losses}负)`, c2x + 170, ry);

      ctx.fillStyle = tm.winRate >= 50 ? pal.good : pal.bad;
      ctx.font = '700 15px "JetBrains Mono", monospace';
      ctx.fillText(`${tm.winRate}%`, c2x + 286, ry);
    });
  }

  // Col 3: Top Augments
  const c3x = c2x + colW + 22;
  roundRect(ctx, c3x, colY, colW, colH, 12);
  ctx.fillStyle = pal.inset;
  ctx.fill();
  ctx.strokeStyle = pal.border;
  ctx.stroke();
  ctx.fillStyle = pal.ink;
  ctx.font = '700 16px "Noto Sans SC", sans-serif';
  ctx.fillText('常选海克斯强化符文', c3x + 18, colY + 30);

  if (report.augmentStats.length === 0) {
    ctx.fillStyle = pal.muted;
    ctx.font = '500 14px "Noto Sans SC", sans-serif';
    ctx.fillText('当前对局不含海克斯强化符文记录', c3x + 18, colY + 72);
  } else {
    report.augmentStats.slice(0, 4).forEach((as, idx) => {
      const aug = db.augmentById.get(as.augmentId);
      const ry = colY + 64 + idx * 32;
      ctx.fillStyle = pal.ink;
      ctx.font = '600 15px "Noto Sans SC", sans-serif';
      const label = aug ? (aug.name.length > 9 ? `${aug.name.slice(0, 9)}…` : aug.name) : `#${as.augmentId}`;
      ctx.fillText(label, c3x + 18, ry);

      ctx.fillStyle = pal.muted;
      ctx.font = '500 13px "JetBrains Mono", monospace';
      ctx.fillText(`${as.games}场`, c3x + 216, ry);

      ctx.fillStyle = as.winRate >= 50 ? pal.good : pal.bad;
      ctx.font = '700 15px "JetBrains Mono", monospace';
      ctx.fillText(`${as.winRate}%`, c3x + 284, ry);
    });
  }

  // Footer watermark
  ctx.fillStyle = pal.muted;
  ctx.font = '500 12.5px "JetBrains Mono", "Noto Sans SC", sans-serif';
  ctx.fillText('HexPilot 开源免费离线海克斯大乱斗助手 · 本机 SGP / LCU 只读分析 · 永久免费不限次', 56, H - 38);

  return canvas.toDataURL('image/png');
}
