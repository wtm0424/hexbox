#!/usr/bin/env node
/**
 * Official Patch Data Sync Script for HexPilot (海克斯大乱斗助手)
 * Pulls live zh_CN game data from Riot Data Dragon + CommunityDragon
 * and compiles a compact, 100% offline-ready dataset into src/data/generated/.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../src/data/generated');

const CDRAGON_BASE = 'https://raw.communitydragon.org/latest';
const CDRAGON_ZH = `${CDRAGON_BASE}/plugins/rcp-be-lol-game-data/global/zh_cn/v1`;

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'HexPilot-DataSync/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

function cleanHtml(raw) {
  if (!raw) return '';
  let text = String(raw)
    .replace(/<br\s*\/?>/gi, '；')
    .replace(/%i:[^%]+%/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/@[A-Za-z0-9_.*:+\-/()]+@/g, '数值')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/；+/g, '；')
    .replace(/\s+/g, ' ')
    .trim();
  // Clean awkward "数值%" or repeated punctuation
  text = text
    .replace(/至多至数值/g, '可叠加至上限')
    .replace(/持续数值秒/g, '持续数秒')
    .replace(/每数值秒/g, '周期性')
    .replace(/数值%/g, '一定比例')
    .replace(/数值点/g, '一定')
    .replace(/数值/g, '一定数值')
    .replace(/【\s*】|「\s*」|\(\s*\)|（\s*）/g, '对应技能')
    .replace(/^；+|；+$/g, '')
    .trim();
  return text;
}

function mapRarity(raw) {
  const r = String(raw || '').toLowerCase();
  if (r.includes('prismatic') || r === '3') return 'prismatic';
  if (r.includes('gold') || r === '2') return 'gold';
  return 'silver';
}

function mapDisplayTags(rawTags) {
  if (!Array.isArray(rawTags)) return ['general'];
  const mapped = rawTags
    .map((t) => String(t).replace(/^k/i, '').toLowerCase())
    .filter(Boolean);
  return mapped.length ? mapped : ['general'];
}

function buildIconUrl(assetPath) {
  if (!assetPath) return '';
  const lower = assetPath
    .replace(/^\/lol-game-data\/assets\//i, '')
    .toLowerCase();
  return `${CDRAGON_BASE}/plugins/rcp-be-lol-game-data/global/default/${lower}`;
}

/**
 * Curated trait inference from Chinese augment name + description + official display tags.
 * Produces rich semantic tags used by the offline synergy & build engine.
 */
function inferAugmentTraits(name, desc, apiName, displayTags) {
  const text = `${name} ${desc} ${apiName}`.toLowerCase();
  const traits = new Set();

  // Official display tags (careful not to confuse ally heal/shield with tank)
  for (const t of displayTags) {
    if (t === 'damage') traits.add('damage');
    if (t === 'utility') traits.add('utility');
    if (t === 'speed') traits.add('mobility');
    if (t === 'ally') traits.add('healShield');
  }

  const rules = [
    ['ap', /法术强度|法强|魔法伤害|巫术|中娅|帽子|卢登|兰德里|法穿|法术暴击/],
    ['ad', /攻击力|物理伤害|穿甲|破甲|收集者|无尽|饮血|幽梦|死舞/],
    ['crit', /暴击|无尽|珠光|crit|幻影/],
    ['attackSpeed', /攻击速度|攻速|普攻|弹跳|飓风|双刀|台风|onhit|节奏|连射/],
    ['onHit', /攻击特效|普攻命中|命中时|每第三次|多重射击|鬼索|羊刀|破败|附带/],
    ['abilityHaste', /技能急速|冷却缩减|基础技能冷却|施放技能|递归|尤里卡|技能冷却|缩短冷却/],
    ['tank', /最大生命值|额外生命值|护甲|魔抗|双抗|坦克|减伤|格挡|巨像|钢化|泰坦|献祭|日炎|心之钢|体型|韧性/],
    ['hp', /最大生命值|额外生命值|生命值|生命回复|心之钢|巨像/],
    ['healShield', /治疗|护盾|回复|治愈|风语者|急救|救赎|回春|保护|友军/],
    ['mobility', /移动速度|移速|冲刺|闪烁|位移|闪现|突进|滑步|疾跑|快步|逃跑|跃/],
    ['burnDot', /灼烧|燃烧|持续伤害|中毒|流血|炼狱|焦灼|dot|引燃/],
    ['snowball', /雪球|标记|下雪|snowball/],
    ['ult', /终极技能|大招|ultimate/],
    ['execute', /处决|斩杀|收集者|低生命值|收割/],
    ['mana', /法力|蓝量|魔宗|大天使|mana/],
    ['cc', /眩晕|禁锢|定身|击飞|魅惑|恐惧|沉默|减速|控制|定住|斥退|惊惧/],
    ['range', /攻击距离|射程|瞄准镜|最大距离|狙击|scoped/],
    ['lifesteal', /生命偷取|全能吸血|吸血|虹吸/],
    ['gold', /金币|赏金|经济|锻造|优惠|发财|coin|gold/],
    ['poke', /最大距离|弹体|激光|彗星|导弹|闪电|poke|远程/],
    ['burst', /爆发|真实伤害|斩杀|引爆|爆炸/],
    ['stacking', /叠加|每层|永久|层数|stack/],
    ['curse', /诅咒|curse|不祥/],
    ['convertAdToAp', /物理转魔法|adapt/],
    ['convertApToAd', /魔法转物理|escapade/],
  ];

  for (const [trait, regex] of rules) {
    if (regex.test(text)) {
      traits.add(trait);
    }
  }

  // Only add tank from displayTag 'resilience' if it's not purely an ally/shield/AP utility card
  if (displayTags.includes('resilience') && !displayTags.includes('ally') && !traits.has('ap')) {
    traits.add('tank');
  }

  return Array.from(traits);
}

function detectLinkedItem(apiName, name) {
  const key = `${apiName} ${name}`.toLowerCase();
  if (key.includes('collector') || name.includes('收集者')) return '6676';
  if (key.includes('upgrade_ie') || name.includes('无尽之刃')) return '3031';
  if (key.includes('upgrade_zh') || name.includes('中娅')) return '3157';
  if (key.includes('immolate') || name.includes('献祭')) return '3068';
  if (key.includes('hubris') || name.includes('狂妄') || name.includes('傲慢')) return '126697';
  if (key.includes('swordofblossom') || name.includes('花晓之剑')) return '124011';
  if (key.includes('sunderedsky') || name.includes('焚天')) return '6610';
  if (key.includes('upgrade_ravenous') || name.includes('贪欲九头蛇')) return '3074';
  if (key.includes('deathdance') || name.includes('死亡之舞')) return '6333';
  if (key.includes('stormsurge') || name.includes('风暴狂涌')) return '4646';
  if (key.includes('heartsteel') || name.includes('心之钢')) return '3084';
  if (key.includes('mikael') || name.includes('米凯尔')) return '3222';
  if (key.includes('sheen') || name.includes('耀光')) return '3078';
  if (key.includes('thornmail') || name.includes('荆棘之甲')) return '3075';
  if (key.includes('rodofages') || name.includes('时光之杖')) return '6657';
  return null;
}

/**
 * Curated high-impact / signature augment base power overrides (0-100 baseline)
 * reflects ARAM Mayhem meta archetypes without copying any proprietary dataset.
 */
const SIGNATURE_AUGMENT_POWER = {
  // Prismatic standouts
  ARAM_JeweledGauntlet: 84,
  JeweledGauntlet: 84,
  ARAM_Eureka: 83,
  Eureka: 83,
  ARAM_TapDancer: 82,
  TapDancer: 82,
  ARAM_DualWield: 82,
  DualWield: 82,
  ARAM_BladeWaltz: 80,
  BladeWaltz: 80,
  ARAM_Goliath: 82,
  Goliath: 82,
  ARAM_MysticPunch: 81,
  MysticPunch: 81,
  ARAM_InfernalConduit: 83,
  InfernalConduit: 83,
  ARAM_ProteinShake: 79,
  ARAM_WindspeakersBlessing: 80,
  OminousPact: 78,
  ARAM_MasterOfDuality: 81,
  MasterOfDuality: 81,
  ARAM_DrawYourSword: 77,
  DrawYourSword: 77,
  ARAM_QuantumComputing: 78,
  // Gold standouts
  ARAM_ScopierWeapons: 80,
  ARAM_GetExcited: 77,
  CriticalRhythm: 77,
  ARAM_Upgrade_IE: 78,
  ARAM_ThreadTheNeedle: 78,
  ThreadTheNeedle: 78,
  ARAM_BreadAndButter: 79,
  BreadAndButter: 79,
  ARAM_BreadAndJam: 78,
  BreadAndJam: 78,
  ARAM_BreadAndCheese: 77,
  BreadAndCheese: 77,
  ARAM_PhenomenalEvil: 78,
  PhenomenalEvil: 78,
  ARAM_Marksmage: 79,
  Marksmage: 79,
  ARAM_ItIsCritical: 76,
  // Silver standouts
  ARAM_ScopedWeapons: 74,
  ARAM_ADAPt: 73,
  ARAM_Upgrade_Collector: 74,
  ARAM_Upgrade_ZH: 73,
  ARAM_Upgrade_Immolate: 73,
  ARAM_MindToMatter: 72,
  MindToMatter: 72,
  ARAM_OceanSoul: 73,
  OceanSoul: 73,
  ARAM_InfernalSoul: 73,
  InfernalSoul: 73,
  ARAM_Flashy: 72,
  Flashy: 72,
};

function inferChampionProfile(champ) {
  const tags = champ.tags || [];
  const info = champ.info || {};
  const stats = champ.stats || {};
  const spellsText = [
    champ.passive?.name || '',
    champ.passive?.description || '',
    ...(champ.spells || []).map((s) => `${s.name} ${s.description}`),
  ].join(' ');

  const attackRange = Number(stats.attackrange || 150);
  const isRanged = attackRange >= 325;
  const traits = new Set();

  traits.add(isRanged ? 'ranged' : 'melee');
  if (champ.partype === '法力' || champ.partype === 'Mana') traits.add('mana');

  const atk = Number(info.attack || 5);
  const mag = Number(info.magic || 5);
  const def = Number(info.defense || 5);

  let damageType = 'ad';
  if (tags.includes('Tank') && def >= 7 && mag <= 5 && atk <= 5) {
    damageType = 'tank';
  } else if (tags.includes('Support') && !tags.includes('Mage') && mag >= atk) {
    damageType = 'support';
  } else if (mag >= atk + 2 || (tags[0] === 'Mage' && mag >= 6)) {
    damageType = 'ap';
  } else if (Math.abs(mag - atk) <= 1 && mag >= 5 && atk >= 5) {
    damageType = 'hybrid';
  } else {
    damageType = 'ad';
  }

  const apOverrides = new Set([
    'Evelynn', 'Gwen', 'Lillia', 'Mordekaiser', 'Rumble', 'Singed', 'Sylas',
    'Diana', 'Ekko', 'Fizz', 'Kassadin', 'Katarina', 'Akali', 'Kayle', 'Teemo',
    'Kennen', 'Vladimir', 'Swain', 'Fiddlesticks', 'Karthus', 'AurelionSol',
    'Azir', 'Cassiopeia', 'Ryze', 'Viktor', 'Malzahar', 'Brand', 'Zyra',
    'Heimerdinger', 'Morgana', 'Lux', 'Xerath', 'Velkoz', 'Ziggs', 'Hwei',
    'Aurora', 'Mel', 'Ahri', 'Leblanc', 'Syndra', 'Orianna', 'Taliyah',
    'Vex', 'Neeko', 'Lissandra', 'Anivia', 'Annie', 'Veigar', 'Zoe', 'Seraphine',
  ]);
  const adCritOverrides = new Set([
    'Jinx', 'Caitlyn', 'Ashe', 'Jhin', 'Aphelios', 'Sivir', 'Tristana',
    'Xayah', 'Lucian', 'Draven', 'Samira', 'Nilah', 'Smolder', 'Yunara',
    'Kindred', 'Quinn', 'Tryndamere', 'Yasuo', 'Yone', 'Gangplank', 'MissFortune',
  ]);
  const onHitOverrides = new Set([
    'KogMaw', 'Vayne', 'Varus', 'Kaisa', 'Kalista', 'Twitch', 'MasterYi',
    'Belveth', 'Irelia', 'Jax', 'Kayle', 'Teemo', 'Akshan', 'Zeri', 'Warwick',
    'Azir', 'Diana', 'Gwen',
  ]);
  const enchanterOverrides = new Set([
    'Soraka', 'Sona', 'Lulu', 'Janna', 'Nami', 'Yuumi', 'Milio', 'Karma',
    'Seraphine', 'Renata', 'Taric', 'Ivern', 'Senna',
  ]);
  const tankOverrides = new Set([
    'Ornn', 'Malphite', 'Maokai', 'Nautilus', 'Leona', 'Alistar', 'Braum',
    'TahmKench', 'Sejuani', 'Zac', 'Amumu', 'Rammus', 'Shen', 'Sion',
    'Chogath', 'DrMundo', 'Skarner', 'KSante', 'Poppy', 'Galio', 'Thresh',
    'Blitzcrank', 'Rell', 'Gragas', 'Nunu', 'Volibear',
  ]);

  if (tankOverrides.has(champ.id)) damageType = 'tank';
  else if (enchanterOverrides.has(champ.id)) damageType = 'support';
  else if (apOverrides.has(champ.id)) damageType = 'ap';

  if (damageType === 'ap') traits.add('ap');
  if (damageType === 'ad') traits.add('ad');
  if (damageType === 'hybrid') {
    traits.add('ap');
    traits.add('ad');
  }
  if (damageType === 'tank') {
    traits.add('tank');
    traits.add('hp');
  }
  if (damageType === 'support') {
    traits.add('ap');
    traits.add('utility');
    traits.add('healShield');
  }

  if (tags.includes('Marksman') || adCritOverrides.has(champ.id)) {
    traits.add('ad');
    traits.add('attackSpeed');
    traits.add('crit');
    if (isRanged) traits.add('range');
  }
  if (onHitOverrides.has(champ.id)) {
    traits.add('attackSpeed');
    traits.add('onHit');
    if (isRanged) traits.add('range');
  }
  if (tags.includes('Mage')) {
    traits.add('ap');
    traits.add('abilityHaste');
    traits.add('poke');
    traits.add('burst');
  }
  if (tags.includes('Assassin')) {
    traits.add('burst');
    traits.add('mobility');
    traits.add('execute');
  }
  if (tags.includes('Fighter')) {
    traits.add('hp');
    traits.add('lifesteal');
    traits.add('abilityHaste');
  }
  if (tags.includes('Tank')) {
    traits.add('tank');
    traits.add('hp');
    traits.add('cc');
  }

  // Kit text trait inference (avoid falsely tagging pure casters with AS/crit)
  if (/治疗|护盾|回复自身|为友军/.test(spellsText)) traits.add('healShield');
  if (/眩晕|禁锢|击飞|魅惑|恐惧|嘲讽|压制/.test(spellsText)) traits.add('cc');
  if (/冲刺|突进|闪烁|位移|跃向|滑行/.test(spellsText)) traits.add('mobility');
  if (/灼烧|持续.*秒.*伤害|流血|中毒/.test(spellsText)) traits.add('burnDot');
  if (damageType !== 'ap' && damageType !== 'support') {
    if (/暴击/.test(spellsText)) traits.add('crit');
    if (/攻击速度/.test(spellsText) && (tags.includes('Marksman') || tags.includes('Fighter') || atk >= 6)) {
      traits.add('attackSpeed');
    }
    if (/攻击特效/.test(spellsText)) traits.add('onHit');
  }

  // Recommended ARAM summoner spells
  let recommendedSpells = ['Flash', 'Mark'];
  let spellReason = '雪球（标记）提供先手开团、追击与躲技能机动性，闪现保底。';
  if (tags.includes('Marksman') && isRanged) {
    recommendedSpells = ['Flash', 'Ghost'];
    spellReason = '射手位优先疾跑拉扯走A，若敌方刺客过多可换屏障或净化。';
  } else if (enchanterOverrides.has(champ.id)) {
    recommendedSpells = ['Flash', 'Heal'];
    spellReason = '软辅带治疗术/虚弱收益极高，配合盾奶海克斯拉满团队容错。';
  } else if (tags.includes('Mage') && isRanged && !['Lissandra', 'Kennen', 'Neeko', 'Morgana', 'Fiddlesticks', 'Swain', 'Vladimir', 'Sylas'].includes(champ.id)) {
    recommendedSpells = ['Flash', 'Ghost'];
    spellReason = '长手法师带疾跑/清晰术拉扯输出，防止被雪球突脸强开。';
  } else if (damageType === 'tank' || !isRanged) {
    recommendedSpells = ['Flash', 'Mark'];
    spellReason = '近战/前排必带雪球（标记），解决大乱斗腿短难题并联动雪球系海克斯。';
  }

  // Baseline ARAM Mayhem power rating (60-84) based on ARAM archetype strength
  let baseRating = 70;
  if (['Jinx', 'Sivir', 'Ashe', 'Brand', 'Lux', 'Xerath', 'Seraphine', 'Sona', 'Janna', 'Maokai', 'AurelionSol', 'Smolder', 'Hwei', 'KogMaw', 'Varus', 'Senna', 'Swain', 'Veigar', 'Nautilus', 'Ornn'].includes(champ.id)) {
    baseRating = 80;
  } else if (isRanged && (tags.includes('Marksman') || tags.includes('Mage') || enchanterOverrides.has(champ.id))) {
    baseRating = 75;
  } else if (tags.includes('Tank')) {
    baseRating = 74;
  } else if (tags.includes('Assassin')) {
    baseRating = 67;
  }

  return {
    damageType,
    attackRange,
    isRanged,
    traits: Array.from(traits),
    recommendedSpells,
    spellReason,
    baseRating,
  };
}

function inferItemTraits(item) {
  const traits = new Set();
  const stats = item.stats || {};
  const tags = item.tags || [];
  const text = `${item.name} ${item.plaintext || ''} ${item.description || ''}`;

  if (stats.FlatMagicDamageMod > 0 || tags.includes('SpellDamage')) traits.add('ap');
  if (stats.FlatPhysicalDamageMod > 0 || tags.includes('Damage')) traits.add('ad');
  if (stats.FlatCritChanceMod > 0 || tags.includes('CriticalStrike')) traits.add('crit');
  if (stats.PercentAttackSpeedMod > 0 || tags.includes('AttackSpeed')) traits.add('attackSpeed');
  if (stats.FlatHPPoolMod > 0 || tags.includes('Health')) traits.add('hp');
  if (stats.FlatArmorMod > 0 || tags.includes('Armor')) traits.add('armor');
  if (stats.FlatSpellBlockMod > 0 || tags.includes('SpellBlock')) traits.add('mr');
  if (tags.includes('Armor') || tags.includes('SpellBlock') || (stats.FlatHPPoolMod >= 400 && !stats.FlatMagicDamageMod && !stats.FlatPhysicalDamageMod)) {
    traits.add('tank');
  }
  if (tags.includes('AbilityHaste') || /技能急速/.test(text)) traits.add('abilityHaste');
  if (tags.includes('OnHit') || /攻击特效/.test(text)) traits.add('onHit');
  if (tags.includes('LifeSteal') || tags.includes('SpellVamp') || /吸血|生命偷取/.test(text)) traits.add('lifesteal');
  if (tags.includes('Mana') || tags.includes('ManaRegen') || /法力/.test(text)) traits.add('mana');
  if (/治疗和护盾强度|护盾|治疗友军/.test(text)) traits.add('healShield');
  if (/重伤/.test(text)) traits.add('antiHeal');
  if (/灼烧|最大生命值.*魔法伤害|兰德里|黑火炬/.test(text)) traits.add('burnDot');
  if (/法术穿透|护甲穿透|穿甲|破甲/.test(text)) traits.add('penetration');
  if (/凝滞|不可被选取|护盾|复活/.test(text)) traits.add('defensive');

  return Array.from(traits);
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  console.log('1/5 Fetching Data Dragon latest version...');
  const versions = await fetchJson('https://ddragon.leagueoflegends.com/api/versions.json');
  const patch = versions[0];
  console.log(`    Latest Patch: ${patch}`);

  console.log('2/5 Fetching CommunityDragon KIWI augments & zh_cn stringtable...');
  const [augmentLists, cherryAugments, arenaZh, stringtable] = await Promise.all([
    fetchJson(`${CDRAGON_ZH}/augment-lists.json`),
    fetchJson(`${CDRAGON_ZH}/cherry-augments.json`),
    fetchJson(`${CDRAGON_BASE}/cdragon/arena/zh_cn.json`).catch(() => ({ augments: [] })),
    fetchJson(`${CDRAGON_BASE}/game/zh_cn/data/menu/en_us/lol.stringtable.json`),
  ]);

  const entries = stringtable.entries || {};
  const kiwiListEntry = augmentLists.find((x) => x.modeName === 'KIWI');
  if (!kiwiListEntry) throw new Error('KIWI augment list not found');

  const caByName = new Map(cherryAugments.map((x) => [x.augmentNameId, x]));
  const arenaByApi = new Map((arenaZh.augments || []).map((x) => [String(x.apiName || '').toLowerCase(), x]));
  const arenaByZhName = new Map((arenaZh.augments || []).map((x) => [x.name, x]));

  // Build title -> tooltip map from stringtable entries
  const titleMap = new Map();
  const titleRegex = /^<titleLeft>([^<]+)<\/titleLeft><titleRight><\/titleRight><mainText>(.+?)<\/mainText>/;
  const buffRegex = /^<titleLeft>([^<]+)<\/titleLeft>(?:<br>|<mainText>)(.+)/;
  for (const val of Object.values(entries)) {
    if (typeof val !== 'string') continue;
    const m = titleRegex.exec(val);
    if (m && val.includes('来自：@SourceName@')) {
      titleMap.set(m[1].trim(), m[2]);
    } else if (val.startsWith('<titleLeft>') && !val.includes('[@Hotkey@]')) {
      const m2 = buffRegex.exec(val);
      if (m2 && !titleMap.has(m2[1].trim()) && m2[2].length > 8 && m2[2].length < 400) {
        titleMap.set(m2[1].trim(), m2[2]);
      }
    }
  }

  // Also index kiwi_* keys by normalized suffix for fuzzy tooltip lookup
  const kiwiDescIndex = new Map();
  for (const [k, v] of Object.entries(entries)) {
    if ((k.startsWith('kiwi_') || k.startsWith('cherry_')) && (k.endsWith('_summary') || k.endsWith('_tooltip') || k.endsWith('_desc') || k.endsWith('_buffbar'))) {
      const base = k
        .replace(/^(kiwi|cherry)_/, '')
        .replace(/^augment_/, '')
        .replace(/^aram_/, '')
        .replace(/_(summary|tooltip|desc|buffbar)$/, '');
      if (!kiwiDescIndex.has(base) || k.endsWith('_summary')) {
        kiwiDescIndex.set(base, v);
      }
    }
  }

  const augments = [];
  for (const fullPath of kiwiListEntry.augmentList) {
    const apiName = fullPath.split('/').pop();
    const ca = caByName.get(apiName);
    if (!ca) continue;

    const lk = apiName.toLowerCase();
    const baseLk = lk.replace(/^aram_/, '').replace(/_/g, '');
    const baseLkRaw = lk.replace(/^aram_/, '');
    const name = ca.nameTRA || apiName;
    const rarity = mapRarity(ca.rarity);
    const displayTags = mapDisplayTags(ca.augmentDisplayTags);

    const rawDesc =
      entries[`kiwi_${lk}_summary`] ||
      entries[`kiwi_${lk}_tooltip`] ||
      entries[`kiwi_${lk}_desc`] ||
      entries[`kiwi_${baseLkRaw}_summary`] ||
      entries[`kiwi_${baseLkRaw}_tooltip`] ||
      entries[`kiwi_augment_${baseLkRaw}_summary`] ||
      entries[`cherry_${lk}_summary`] ||
      entries[`cherry_${baseLkRaw}_summary`] ||
      entries[`cherry_${baseLkRaw}_desc`] ||
      kiwiDescIndex.get(baseLkRaw) ||
      kiwiDescIndex.get(baseLk) ||
      arenaByApi.get(lk)?.desc ||
      arenaByApi.get(baseLkRaw)?.desc ||
      arenaByZhName.get(name)?.desc ||
      titleMap.get(name) ||
      ca.summaryDescription ||
      '';

    let description = cleanHtml(rawDesc);
    if (!description) {
      const tagZh = {
        damage: '输出伤害强化',
        resilience: '生存与坦度强化',
        utility: '功能与团队辅助强化',
        speed: '移速与机动性强化',
        general: '综合机制强化',
      };
      const tagLabel = displayTags.map((t) => tagZh[t] || '综合强化').join(' / ');
      description = `海克斯大乱斗专属强化符文（${tagLabel}），可根据当前英雄定位与整局流派灵活联动。`;
    }

    const traits = inferAugmentTraits(name, description, apiName, displayTags);
    const rarityBase = rarity === 'prismatic' ? 76 : rarity === 'gold' ? 71 : 67;
    const basePower = SIGNATURE_AUGMENT_POWER[apiName] ?? rarityBase;

    augments.push({
      id: ca.id,
      apiName,
      name,
      rarity,
      displayTags,
      description,
      iconUrl: buildIconUrl(ca.augmentLargeIconPath || ca.augmentSmallIconPath),
      traits,
      basePower,
      linkedItemId: detectLinkedItem(apiName, name),
    });
  }

  console.log(`    Compiled ${augments.length} official KIWI augments.`);

  console.log('3/5 Fetching Data Dragon zh_CN champions, items, and summoner spells...');
  const [champFull, itemData, summonerData] = await Promise.all([
    fetchJson(`https://ddragon.leagueoflegends.com/cdn/${patch}/data/zh_CN/championFull.json`),
    fetchJson(`https://ddragon.leagueoflegends.com/cdn/${patch}/data/zh_CN/item.json`),
    fetchJson(`https://ddragon.leagueoflegends.com/cdn/${patch}/data/zh_CN/summoner.json`),
  ]);

  const champions = Object.values(champFull.data)
    .map((c) => {
      const profile = inferChampionProfile(c);
      return {
        id: c.id,
        key: Number(c.key),
        // In zh_CN Data Dragon: c.name is epitaph ("黑暗之女"), c.title is the actual champion name ("安妮")
        name: c.title,
        epithet: c.name,
        fullName: `${c.name} ${c.title}`,
        roles: c.tags || [],
        damageType: profile.damageType,
        attackRange: profile.attackRange,
        isRanged: profile.isRanged,
        resource: c.partype || '无',
        traits: profile.traits,
        recommendedSpells: profile.recommendedSpells,
        spellReason: profile.spellReason,
        baseRating: profile.baseRating,
        iconUrl: `https://ddragon.leagueoflegends.com/cdn/${patch}/img/champion/${c.id}.png`,
      };
    })
    .sort((a, b) => a.key - b.key);

  console.log(`    Compiled ${champions.length} official champions.`);

  const TEAR_UPGRADE_MAP = {
    3040: '3003', // 炽天使之拥 -> 大天使之杖
    3042: '3004', // 魔切 -> 魔宗
    3121: '3119', // 末日寒冬 -> 凛冬之临
    2530: '2526', // 歌之权冠 -> 耳语头环
  };
  const COMPLETED_BOOT_IDS = new Set(['3006', '3008', '3009', '3020', '3047', '3111', '3158']);
  const GUARDIAN_STARTER_IDS = new Set(['2051', '3112', '3177', '3184']);
  const EXCLUDED_ITEM_IDS = new Set(['3400', '228002', '223069', '226668', '994403', '3599', '3600']);
  const normalizeItemId = (id) => {
    const s = String(id ?? '').trim();
    return TEAR_UPGRADE_MAP[s] || s;
  };

  const items = [];
  const seenItemIds = new Set();
  const seenItemNames = new Set();
  for (const [id, item] of Object.entries(itemData.data)) {
    // Only standard Howling Abyss (Map 12) shop items (exclude 22xxxx/32xxxx/77xxxx duplicates)
    if (Number(id) >= 10000) continue;
    if (!item.maps?.['12']) continue;
    if (!item.gold?.purchasable) continue;
    if (item.requiredChampion || item.requiredAlly) continue;
    if (seenItemNames.has(item.name)) continue;
    const totalGold = Number(item.gold.total || 0);
    const isBoots = (item.tags || []).includes('Boots') && totalGold >= 900;
    const isStarter =
      GUARDIAN_STARTER_IDS.has(String(id)) ||
      (totalGold >= 950 &&
        totalGold <= 1400 &&
        (!item.into || item.into.length === 0) &&
        /守护者/.test(item.name));
    const onlyUpgradesToTearTransform =
      Array.isArray(item.into) &&
      item.into.length > 0 &&
      item.into.every((nextId) => Boolean(TEAR_UPGRADE_MAP[String(nextId)]));
    const isCompleted =
      (!item.into || item.into.length === 0 || onlyUpgradesToTearTransform) && totalGold >= 2000;
    if (!isBoots && !isStarter && !isCompleted) continue;

    seenItemIds.add(String(id));
    seenItemNames.add(item.name);
    items.push({
      id: String(id),
      name: item.name,
      gold: totalGold,
      plaintext: item.plaintext || cleanHtml(item.description).slice(0, 70),
      tags: item.tags || [],
      traits: inferItemTraits(item),
      isBoots,
      isStarter,
      iconUrl: `https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${id}.png`,
    });
  }

  const aramSpellIds = new Set([
    'SummonerFlash',
    'SummonerSnowball',
    'SummonerHaste',
    'SummonerBarrier',
    'SummonerExhaust',
    'SummonerHeal',
    'SummonerBoost',
    'SummonerMana',
    'SummonerDot',
  ]);
  const spellShortKey = {
    SummonerFlash: 'Flash',
    SummonerSnowball: 'Mark',
    SummonerHaste: 'Ghost',
    SummonerBarrier: 'Barrier',
    SummonerExhaust: 'Exhaust',
    SummonerHeal: 'Heal',
    SummonerBoost: 'Cleanse',
    SummonerMana: 'Clarity',
    SummonerDot: 'Ignite',
  };

  const summoners = Object.values(summonerData.data)
    .filter((s) => aramSpellIds.has(s.id))
    .map((s) => ({
      id: s.id,
      shortKey: spellShortKey[s.id] || s.id,
      key: Number(s.key),
      name: s.name,
      description: cleanHtml(s.description),
      cooldown: Number(s.cooldownBurn || 0),
      iconUrl: `https://ddragon.leagueoflegends.com/cdn/${patch}/img/spell/${s.id}.png`,
    }));

  console.log('4/6 Fetching China ARAM: Mayhem global win-rate stats (czgreat/aramhex-data, CC BY-NC 4.0)...');
  const ARAMHEX_RAW = 'https://raw.githubusercontent.com/czgreat/aramhex-data/main';
  const latest = await fetchJson(`${ARAMHEX_RAW}/latest.json`);
  const statBase = `${ARAMHEX_RAW}/${latest.path}`;
  console.log(`    Dataset: Patch ${latest.patch} (${latest.mode_label}, seq ${latest.seq}, ${latest.matches.toLocaleString()} valid matches)`);

  const [
    ahMeta,
    ahHeroes,
    ahHighHeroes,
    ahHeroAugs,
    ahHighHeroAugs,
    ahCoreBuilds,
    ahHeroItems,
    ahHeroItemHoldings,
    ahHeroAugmentItems,
    ahEqHeroes,
    ahHeroSpells,
    ahItemMeta,
  ] = await Promise.all([
    fetchJson(`${statBase}/meta.json`),
    fetchJson(`${statBase}/heroes.json`),
    fetchJson(`${statBase}/bands/high/heroes.json`).catch(() => ({})),
    fetchJson(`${statBase}/hero_augments.json`),
    fetchJson(`${statBase}/bands/high/hero_augments.json`).catch(() => ({})),
    fetchJson(`${statBase}/core_builds.json`).catch(() => ({})),
    fetchJson(`${statBase}/hero_items.json`).catch(() => ({})),
    fetchJson(`${statBase}/hero_item_holdings.json`).catch(() => ({})),
    fetchJson(`${statBase}/hero_augment_items.json`).catch(() => ({})),
    fetchJson(`${statBase}/equipment_heroes.json`).catch(() => ({})),
    fetchJson(`${statBase}/hero_spells.json`).catch(() => ({})),
    fetchJson(`${statBase}/item_metadata.json`).catch(() => ({})),
  ]);

  const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
  const pct2 = (ratio) => round2(Number(ratio || 0) * 100);
  const hasItemMeta = Boolean(ahItemMeta && Object.keys(ahItemMeta).length > 0);
  const isCompletedShopItem = (normId, coreSet) => {
    if (!normId || EXCLUDED_ITEM_IDS.has(normId)) return false;
    if (COMPLETED_BOOT_IDS.has(normId) || GUARDIAN_STARTER_IDS.has(normId)) return false;
    if (coreSet.has(normId)) return true;
    if (hasItemMeta) {
      const im = ahItemMeta?.[normId];
      if (!im) return false;
      return im.category === 'complete_equipment';
    }
    return true;
  };

  // Merge Mayhem-exclusive / missing purchasable completed items referenced in stats (e.g., 123430, 124011, 126697)
  const referencedItemIds = new Set();
  for (const builds of Object.values(ahCoreBuilds || {})) {
    for (const b of builds || []) {
      for (const id of b.items || []) referencedItemIds.add(normalizeItemId(id));
    }
  }
  for (const itemMap of Object.values(ahHeroItems || {})) {
    for (const [id, st] of Object.entries(itemMap || {})) {
      if (Number(st?.games || 0) >= 500) referencedItemIds.add(normalizeItemId(id));
    }
  }
  for (const itemMap of Object.values(ahHeroItemHoldings || {})) {
    for (const [id, st] of Object.entries(itemMap || {})) {
      if (Number(st?.games || 0) >= 500) {
        const normId = normalizeItemId(id);
        if (
          COMPLETED_BOOT_IDS.has(normId) ||
          GUARDIAN_STARTER_IDS.has(normId) ||
          ahItemMeta?.[normId]?.category === 'complete_equipment'
        ) {
          referencedItemIds.add(normId);
        }
      }
    }
  }
  for (const augMap of Object.values(ahHeroAugmentItems || {})) {
    for (const info of Object.values(augMap || {})) {
      for (const it of info?.items || []) {
        if (!it?.low_sample && Number(it?.games || 0) >= 500) {
          const normId = normalizeItemId(it.item);
          if (ahItemMeta?.[normId]?.category === 'complete_equipment') {
            referencedItemIds.add(normId);
          }
        }
      }
    }
  }

  let addedMayhemItems = 0;
  for (const itemId of referencedItemIds) {
    if (seenItemIds.has(itemId) || EXCLUDED_ITEM_IDS.has(itemId)) continue;
    const im = ahItemMeta?.[itemId];
    const ddItem = itemData.data?.[itemId];
    const name = im?.name || ddItem?.name;
    if (!name) continue;
    const tags = Array.isArray(im?.types) ? im.types : ddItem?.tags || [];
    const totalGold = Number(im?.total || ddItem?.gold?.total || 2800);
    const fakeItemObj = {
      name,
      plaintext: ddItem?.plaintext || '',
      description: ddItem?.description || '',
      tags,
      stats: ddItem?.stats || {},
    };
    seenItemIds.add(itemId);
    items.push({
      id: itemId,
      name,
      gold: totalGold,
      plaintext: ddItem?.plaintext || `海克斯大乱斗成装 (${totalGold}G)`,
      tags,
      traits: inferItemTraits(fakeItemObj),
      isBoots: COMPLETED_BOOT_IDS.has(itemId) || tags.includes('Boots'),
      isStarter: GUARDIAN_STARTER_IDS.has(itemId),
      iconUrl: im?.icon || `https://ddragon.leagueoflegends.com/cdn/${patch}/img/item/${itemId}.png`,
    });
    addedMayhemItems++;
  }
  items.sort((a, b) => Number(a.id) - Number(b.id));
  console.log(`    Compiled ${items.length} items (including ${addedMayhemItems} ARAM Mayhem items).`);

  // Compact globalStats dataset
  const gsChampions = {};
  for (const [ck, h] of Object.entries(ahHeroes || {})) {
    const hi = ahHighHeroes?.[ck];
    gsChampions[ck] = {
      w: pct2(h.win_rate),
      p: pct2(h.pick_rate),
      g: Number(h.games || 0),
      r: Number(h.rank || 0),
      hw: hi ? pct2(hi.win_rate) : null,
      hg: hi ? Number(hi.games || 0) : 0,
      hr: hi ? Number(hi.rank || 0) : null,
    };
  }

  const gsHeroAugments = {};
  for (const [ck, augMap] of Object.entries(ahHeroAugs || {})) {
    const hiMap = ahHighHeroAugs?.[ck] || {};
    const out = {};
    for (const [aid, st] of Object.entries(augMap || {})) {
      const games = Number(st.games || 0);
      if (games < 10) continue;
      const hi = hiMap[aid];
      const hiGames = Number(hi?.games || 0);
      // Tuple: [winRatePct, games, highWinRatePct | null, highGames]
      out[aid] = [
        pct2(st.win_rate),
        games,
        hi && hiGames >= 20 ? pct2(hi.win_rate) : null,
        hiGames,
      ];
    }
    gsHeroAugments[ck] = out;
  }

  const gsCoreBuilds = {};
  for (const [ck, builds] of Object.entries(ahCoreBuilds || {})) {
    if (!Array.isArray(builds) || builds.length === 0) continue;
    gsCoreBuilds[ck] = builds.slice(0, 3).map((b) => ({
      items: (b.items || []).map(normalizeItemId),
      w: pct2(b.win),
      p: pct2(b.pick),
      g: Number(b.games || 0),
    }));
  }

  const gsHeroItems = {};
  const gsHeroBoots = {};
  const gsHeroStarters = {};
  const allItemChampKeys = new Set([
    ...Object.keys(ahHeroItemHoldings || {}),
    ...Object.keys(ahHeroItems || {}),
    ...Object.keys(gsCoreBuilds),
  ]);

  for (const ck of allItemChampKeys) {
    const denom = Math.max(1, Number(ahEqHeroes?.[ck]?.games || ahHeroes?.[ck]?.games || 1));
    const coreSet = new Set((gsCoreBuilds[ck] || []).flatMap((b) => b.items));
    const holdingMap = ahHeroItemHoldings?.[ck];
    const fallbackItemMap = ahHeroItems?.[ck];

    if (holdingMap) {
      const bootEntries = [];
      const starterEntries = [];
      for (const [rawId, st] of Object.entries(holdingMap)) {
        const id = String(rawId);
        const games = Number(st?.games || 0);
        if (COMPLETED_BOOT_IDS.has(id) && games >= 100) {
          bootEntries.push({ id, w: pct2(st?.win_rate), g: games });
        } else if (GUARDIAN_STARTER_IDS.has(id) && games >= 50) {
          starterEntries.push({ id, w: pct2(st?.win_rate), g: games });
        }
      }
      if (bootEntries.length > 0) {
        const bootTotal = Math.max(1, bootEntries.reduce((acc, x) => acc + x.g, 0));
        gsHeroBoots[ck] = bootEntries
          .sort((a, b) => b.g - a.g)
          .slice(0, 3)
          .map((x) => [x.id, x.w, pct2(x.g / bootTotal), x.g]);
      }
      if (starterEntries.length > 0) {
        const starterTotal = Math.max(1, starterEntries.reduce((acc, x) => acc + x.g, 0));
        gsHeroStarters[ck] = starterEntries
          .sort((a, b) => b.g - a.g)
          .slice(0, 2)
          .map((x) => [x.id, x.w, pct2(x.g / starterTotal), x.g]);
      }
    }

    const merged = new Map();
    const sourceMap = holdingMap && Object.keys(holdingMap).length > 0 ? holdingMap : fallbackItemMap;
    for (const [rawId, st] of Object.entries(sourceMap || {})) {
      const normId = normalizeItemId(rawId);
      if (!isCompletedShopItem(normId, coreSet)) continue;
      const games = Number(st?.games || 0);
      if (games <= 0) continue;
      const wins =
        st?.wins !== undefined ? Number(st.wins || 0) : Number(st?.win_rate || 0) * games;
      const prev = merged.get(normId);
      if (prev) {
        prev.games += games;
        prev.wins += wins;
      } else {
        merged.set(normId, { games, wins });
      }
    }

    if (fallbackItemMap && sourceMap !== fallbackItemMap) {
      for (const [rawId, st] of Object.entries(fallbackItemMap)) {
        const normId = normalizeItemId(rawId);
        if (merged.has(normId) || !isCompletedShopItem(normId, coreSet)) continue;
        const games = Number(st?.games || 0);
        if (games <= 0) continue;
        const wins =
          st?.wins !== undefined ? Number(st.wins || 0) : Number(st?.win_rate || 0) * games;
        merged.set(normId, { games, wins });
      }
    }

    const entries = Array.from(merged.entries())
      .map(([id, agg]) => ({
        id,
        w: pct2(agg.games > 0 ? agg.wins / agg.games : 0),
        p: pct2(agg.games / denom),
        g: agg.games,
      }))
      .filter((x) => coreSet.has(x.id) || x.g >= 200)
      .sort((a, b) => b.g - a.g);

    // Keep all core-build items plus top 28 most-held completed items per champion
    const kept = new Map();
    for (const item of entries) {
      if (coreSet.has(item.id) || kept.size < 28) {
        kept.set(item.id, [item.w, item.p, item.g]);
      }
    }
    if (kept.size > 0) gsHeroItems[ck] = Object.fromEntries(kept);
  }

  const gsHeroAugmentItems = {};
  for (const [ck, augMap] of Object.entries(ahHeroAugmentItems || {})) {
    const coreSet = new Set((gsCoreBuilds[ck] || []).flatMap((b) => b.items));
    const perChamp = {};
    for (const [aid, info] of Object.entries(augMap || {})) {
      const baselineGames = Number(info?.baseline?.games || 0);
      const baselineWr =
        baselineGames > 0 ? Number(info?.baseline?.wins || 0) / baselineGames : 0.5;
      const mergedAug = new Map();
      for (const it of info?.items || []) {
        if (it?.low_sample) continue;
        const normId = normalizeItemId(it?.item);
        if (!isCompletedShopItem(normId, coreSet)) continue;
        const games = Number(it?.games || 0);
        if (games < 500) continue;
        const wins = Number(it?.wins || 0);
        const ctrlGames = Number(it?.control?.games || 0);
        const ctrlWr = ctrlGames > 0 ? Number(it?.control?.wins || 0) / ctrlGames : baselineWr;
        const prev = mergedAug.get(normId);
        if (prev) {
          prev.games += games;
          prev.wins += wins;
        } else {
          mergedAug.set(normId, { games, wins, ctrlWr });
        }
      }
      const ranked = Array.from(mergedAug.entries())
        .map(([id, agg]) => {
          const wr = agg.games > 0 ? agg.wins / agg.games : 0;
          const delta = round2((wr - agg.ctrlWr) * 100);
          return { id, w: pct2(wr), d: delta, g: agg.games };
        })
        .filter((x) => x.d >= 0.8)
        .sort((a, b) => b.d - a.d || b.g - a.g)
        .slice(0, 2);
      if (ranked.length > 0) {
        perChamp[String(aid)] = ranked.map((x) => [x.id, x.w, x.d, x.g]);
      }
    }
    if (Object.keys(perChamp).length > 0) gsHeroAugmentItems[ck] = perChamp;
  }

  const gsHeroSpells = {};
  for (const [ck, spellMap] of Object.entries(ahHeroSpells || {})) {
    const denom = Math.max(1, Number(ahHeroes?.[ck]?.games || 1));
    const pairs = Object.entries(spellMap || {})
      .map(([pairKey, st]) => {
        const parts = pairKey.split('+').map(Number).filter((n) => Number.isFinite(n) && n > 0);
        if (parts.length !== 2) return null;
        return {
          s: [parts[0], parts[1]],
          w: pct2(st.win_rate),
          p: pct2(Number(st.games || 0) / denom),
          g: Number(st.games || 0),
        };
      })
      .filter((x) => x && x.g >= 200)
      .sort((a, b) => b.g - a.g)
      .slice(0, 3);
    if (pairs.length > 0) gsHeroSpells[ck] = pairs;
  }

  const globalStats = {
    meta: {
      source: 'AramHex 国服海克斯大乱斗公开统计',
      repoUrl: 'https://github.com/czgreat/aramhex-data',
      license: 'CC BY-NC 4.0',
      patch: String(latest.patch || patch),
      seq: Number(latest.seq || 0),
      snapshotAt: String(latest.snapshot_at || new Date().toISOString()),
      validMatches: Number(latest.matches || ahMeta?.matches?.valid || 0),
      collectedMatches: Number(latest.matches_detail?.collected || ahMeta?.matches?.collected || 0),
      regions: Array.isArray(ahMeta?.regions)
        ? ahMeta.regions
        : ['艾欧尼亚', '黑色玫瑰', '联盟一区', '联盟二区', '联盟三区', '联盟四区', '联盟五区'],
    },
    champions: gsChampions,
    heroAugments: gsHeroAugments,
    coreBuilds: gsCoreBuilds,
    heroItems: gsHeroItems,
    heroBoots: gsHeroBoots,
    heroStarters: gsHeroStarters,
    heroAugmentItems: gsHeroAugmentItems,
    heroSpells: gsHeroSpells,
  };

  const meta = {
    patch,
    syncedAt: new Date().toISOString(),
    source: 'Riot Data Dragon + CommunityDragon (zh_CN) + AramHex 国服统计 (CC BY-NC 4.0)',
    augmentCount: augments.length,
    championCount: champions.length,
    itemCount: items.length,
    mayhemQueueIds: [2400, 2401, 2403, 2405, 2410, 2450, 3240, 3270, 3280],
    globalStatsPatch: globalStats.meta.patch,
    globalStatsMatches: globalStats.meta.validMatches,
    globalStatsSnapshotAt: globalStats.meta.snapshotAt,
    globalStatsSource: 'github.com/czgreat/aramhex-data (CC BY-NC 4.0)',
  };

  console.log('5/6 Writing offline JSON datasets...');
  await Promise.all([
    fs.writeFile(path.join(OUT_DIR, 'augments.json'), JSON.stringify(augments, null, 2)),
    fs.writeFile(path.join(OUT_DIR, 'champions.json'), JSON.stringify(champions, null, 2)),
    fs.writeFile(path.join(OUT_DIR, 'items.json'), JSON.stringify(items, null, 2)),
    fs.writeFile(path.join(OUT_DIR, 'summoners.json'), JSON.stringify(summoners, null, 2)),
    fs.writeFile(path.join(OUT_DIR, 'globalStats.json'), JSON.stringify(globalStats)),
    fs.writeFile(path.join(OUT_DIR, 'meta.json'), JSON.stringify(meta, null, 2)),
  ]);

  const gsSizeKb = Math.round(Buffer.byteLength(JSON.stringify(globalStats), 'utf8') / 1024);
  console.log(`6/6 Done! globalStats.json = ${gsSizeKb} KB`, meta);
}

main().catch((err) => {
  console.error('Data sync failed:', err);
  process.exit(1);
});
