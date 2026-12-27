import augmentsJson from './generated/augments.json';
import championsJson from './generated/champions.json';
import itemsJson from './generated/items.json';
import summonersJson from './generated/summoners.json';
import metaJson from './generated/meta.json';
import type {
  Augment,
  Champion,
  GameDataMeta,
  GameItem,
  SummonerSpell,
} from '../types/game';

export interface GameDatabase {
  meta: GameDataMeta;
  augments: Augment[];
  champions: Champion[];
  items: GameItem[];
  summoners: SummonerSpell[];
  augmentById: Map<number, Augment>;
  augmentByApiName: Map<string, Augment>;
  augmentByName: Map<string, Augment>;
  championByKey: Map<number, Champion>;
  championById: Map<string, Champion>;
  itemById: Map<string, GameItem>;
  summonerByShortKey: Map<string, SummonerSpell>;
  summonerByKey: Map<number, SummonerSpell>;
}

export function createDatabase(data: {
  meta: GameDataMeta;
  augments: Augment[];
  champions: Champion[];
  items: GameItem[];
  summoners: SummonerSpell[];
}): GameDatabase {
  const augmentById = new Map<number, Augment>();
  const augmentByApiName = new Map<string, Augment>();
  const augmentByName = new Map<string, Augment>();
  for (const aug of data.augments) {
    augmentById.set(aug.id, aug);
    augmentByApiName.set(aug.apiName, aug);
    augmentByName.set(aug.name, aug);
  }

  const championByKey = new Map<number, Champion>();
  const championById = new Map<string, Champion>();
  for (const champ of data.champions) {
    championByKey.set(champ.key, champ);
    championById.set(champ.id, champ);
  }

  const itemById = new Map<string, GameItem>();
  for (const item of data.items) {
    itemById.set(item.id, item);
  }

  const summonerByShortKey = new Map<string, SummonerSpell>();
  const summonerByKey = new Map<number, SummonerSpell>();
  for (const spell of data.summoners) {
    summonerByShortKey.set(spell.shortKey, spell);
    summonerByKey.set(spell.key, spell);
  }

  return {
    ...data,
    augmentById,
    augmentByApiName,
    augmentByName,
    championByKey,
    championById,
    itemById,
    summonerByShortKey,
    summonerByKey,
  };
}

export const defaultDatabase: GameDatabase = createDatabase({
  meta: metaJson as GameDataMeta,
  augments: augmentsJson as Augment[],
  champions: championsJson as Champion[],
  items: itemsJson as GameItem[],
  summoners: summonersJson as SummonerSpell[],
});
