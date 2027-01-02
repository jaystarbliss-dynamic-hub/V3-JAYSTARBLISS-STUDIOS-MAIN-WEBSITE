/**
 * Category 4: Board Games and Strategy (Games 61..80)
 * 20 distinct turn-based strategy games vs tactical AI across 3 rich board engines:
 *  - 'territory_board': 5x5 tactical territory / flip / lantern / tide / road board vs Bot
 *  - 'squad_tactics': unit movement, capture & checkpoint control on a 5x5 voxel arena vs Bot
 *  - 'card_dice_tactics': multi-round tactical card drafting, dice allocation, trade & diplomacy vs Rival
 */

export type StrategyMechanic = 'territory_board' | 'squad_tactics' | 'card_dice_tactics';

export interface StrategyCardOption {
  name: string;
  tag: string;
  power: number;
  bonusRule: string;
  color: string;
}

export interface StrategyGameSpec {
  id: string;
  mechanic: StrategyMechanic;
  venue: string;
  playerLabel: string;
  rivalLabel: string;
  ruleSummary: string;
  boardSize?: number; // default 5
  flipOrthogonal?: boolean;
  cornerBonus?: number;
  tidalFlood?: boolean;
  connectWestEast?: boolean;
  totalTurns?: number;
  // squad_tactics
  playerUnits?: Array<{ r: number; c: number; label: string; range: number }>;
  rivalUnits?: Array<{ r: number; c: number; label: string }>;
  checkpoints?: Array<{ r: number; c: number }>;
  // card_dice_tactics
  deck?: StrategyCardOption[];
  isDiceMode?: boolean;
}

export const STRATEGY_GAME_SPECS: Record<string, StrategyGameSpec> = {
  hexa_kingdoms: {
    id: 'hexa_kingdoms',
    mechanic: 'territory_board',
    venue: 'Hexa Province Map',
    playerLabel: 'Azure Crown',
    rivalLabel: 'Crimson Baron',
    ruleSummary: 'Claim provinces and flip adjacent enemy tiles. Hold the majority after 8 turns!',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 2,
    totalTurns: 8,
  },
  tiny_tactician: {
    id: 'tiny_tactician',
    mechanic: 'squad_tactics',
    venue: 'Voxel Battlefield',
    playerLabel: 'Blue Squad',
    rivalLabel: 'Iron Raiders',
    ruleSummary: 'Move your Knight, Archer, and Scout to capture golden flags or eliminate rival pieces!',
    boardSize: 5,
    totalTurns: 10,
    playerUnits: [
      { r: 4, c: 0, label: 'KNT', range: 2 },
      { r: 4, c: 2, label: 'ARC', range: 2 },
      { r: 4, c: 4, label: 'SCT', range: 1 },
    ],
    rivalUnits: [
      { r: 0, c: 1, label: 'RDR' },
      { r: 0, c: 3, label: 'RDR' },
      { r: 1, c: 2, label: 'CAP' },
    ],
    checkpoints: [
      { r: 2, c: 1 },
      { r: 2, c: 3 },
      { r: 1, c: 4 },
    ],
  },
  island_majority: {
    id: 'island_majority',
    mechanic: 'territory_board',
    venue: 'Emerald Archipelago',
    playerLabel: 'Voyagers',
    rivalLabel: 'Corsairs',
    ruleSummary: 'Settle adjacent island chains—each corner harbour grants +2 bonus influence!',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 3,
    totalTurns: 8,
  },
  castle_lines: {
    id: 'castle_lines',
    mechanic: 'territory_board',
    venue: 'Citadel Ramparts',
    playerLabel: 'Keep Guard',
    rivalLabel: 'Siege Guild',
    ruleSummary: 'Build unbroken defensive ramparts across the 5×5 courtyard to convert flanking invaders.',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 2,
    totalTurns: 8,
  },
  checkpoint_chess: {
    id: 'checkpoint_chess',
    mechanic: 'squad_tactics',
    venue: 'Grand Voxel Chessboard',
    playerLabel: 'Ivory Court',
    rivalLabel: 'Obsidian Court',
    ruleSummary: 'Guide your Rook, Bishop, and King to seize all 3 golden board checkpoints before the bot!',
    boardSize: 5,
    totalTurns: 10,
    playerUnits: [
      { r: 4, c: 0, label: 'ROOK', range: 2 },
      { r: 4, c: 2, label: 'KING', range: 1 },
      { r: 4, c: 4, label: 'BISH', range: 2 },
    ],
    rivalUnits: [
      { r: 0, c: 0, label: 'PAWN' },
      { r: 0, c: 2, label: 'LORD' },
      { r: 0, c: 4, label: 'PAWN' },
    ],
    checkpoints: [
      { r: 2, c: 0 },
      { r: 2, c: 2 },
      { r: 2, c: 4 },
    ],
  },
  fox_and_geese: {
    id: 'fox_and_geese',
    mechanic: 'squad_tactics',
    venue: 'Meadow Fence Board',
    playerLabel: 'Geese Flock',
    rivalLabel: 'Sly Fox',
    ruleSummary: 'Advance your geese to claim all 3 meadow roosts and box in the agile fox!',
    boardSize: 5,
    totalTurns: 10,
    playerUnits: [
      { r: 4, c: 0, label: 'GSE', range: 1 },
      { r: 4, c: 2, label: 'GSE', range: 1 },
      { r: 4, c: 4, label: 'GSE', range: 1 },
      { r: 3, c: 2, label: 'GSE', range: 1 },
    ],
    rivalUnits: [
      { r: 0, c: 2, label: 'FOX' },
      { r: 1, c: 1, label: 'CUB' },
    ],
    checkpoints: [
      { r: 1, c: 0 },
      { r: 1, c: 2 },
      { r: 1, c: 4 },
    ],
  },
  river_traders: {
    id: 'river_traders',
    mechanic: 'card_dice_tactics',
    venue: 'Driftvale River Docks',
    playerLabel: 'Your Fleet',
    rivalLabel: 'Guild Rival',
    ruleSummary: 'Choose the sharpest cargo barge each turn to out-earn the rival guild over 6 voyages.',
    totalTurns: 6,
    deck: [
      { name: 'Amber Spice Barge', tag: 'High Margin', power: 9, bonusRule: '+3 when paired with Silk', color: '#D97706' },
      { name: 'Emerald Timber Raft', tag: 'Steady', power: 7, bonusRule: 'Reliable dock payout', color: '#16A34A' },
      { name: 'Azure Silk Clipper', tag: 'Combo', power: 8, bonusRule: '+3 after Spice cargo', color: '#0284C7' },
      { name: 'Quartz Ore Skiff', tag: 'Heavy', power: 10, bonusRule: 'Beats light crafts', color: '#6366F1' },
      { name: 'Harbour Express', tag: 'Swift', power: 6, bonusRule: 'Steals +2 toll bonus', color: '#EC4899' },
      { name: 'Golden Tea Packet', tag: 'Luxury', power: 11, bonusRule: 'Top bazaar demand', color: '#EAB308' },
    ],
  },
  four_corners: {
    id: 'four_corners',
    mechanic: 'territory_board',
    venue: 'Stone Reversi Arena',
    playerLabel: 'Emerald Stones',
    rivalLabel: 'Ruby Stones',
    ruleSummary: 'Flip adjacent enemy stones and capture all four strategic corners (+4 bonus each)!',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 4,
    totalTurns: 9,
  },
  lantern_strategy: {
    id: 'lantern_strategy',
    mechanic: 'territory_board',
    venue: 'Night Courtyard',
    playerLabel: 'Gold Lanterns',
    rivalLabel: 'Shadow Mist',
    ruleSummary: 'Place glowing lanterns to brighten adjacent courtyard blocks and claim the majority.',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 2,
    totalTurns: 8,
  },
  garden_grid: {
    id: 'garden_grid',
    mechanic: 'territory_board',
    venue: 'Botanical Plaza',
    playerLabel: 'Bloom Beds',
    rivalLabel: 'Briar Hedges',
    ruleSummary: 'Plant flowerbeds adjacent to existing blooms to convert neighbouring squares!',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 2,
    totalTurns: 8,
  },
  tidal_territory: {
    id: 'tidal_territory',
    mechanic: 'territory_board',
    venue: 'Shifting Sandbar Coast',
    playerLabel: 'Coast Guard',
    rivalLabel: 'Tide Raiders',
    ruleSummary: 'High tide floods rotating sea tiles every turn—claim dry high-ground tiles fast!',
    boardSize: 5,
    flipOrthogonal: true,
    tidalFlood: true,
    cornerBonus: 3,
    totalTurns: 8,
  },
  pattern_pacts: {
    id: 'pattern_pacts',
    mechanic: 'territory_board',
    venue: 'Rune Pact Sanctuary',
    playerLabel: 'Sun Sigils',
    rivalLabel: 'Moon Sigils',
    ruleSummary: 'Cluster sigils into crosses and corners to convert neighbouring runes and win!',
    boardSize: 5,
    flipOrthogonal: true,
    cornerBonus: 3,
    totalTurns: 8,
  },
  merchants_hand: {
    id: 'merchants_hand',
    mechanic: 'card_dice_tactics',
    venue: 'Grand Bazaar Table',
    playerLabel: 'Your Vault',
    rivalLabel: 'Master Broker',
    ruleSummary: 'Play rare commodity cards across 6 bazaar auctions to outbid the Master Broker!',
    totalTurns: 6,
    deck: [
      { name: 'Saffron Chest', tag: 'Spice', power: 9, bonusRule: '+3 combo with Ruby', color: '#EA580C' },
      { name: 'Starlight Silk', tag: 'Textile', power: 8, bonusRule: 'Consistent bid winner', color: '#8B5CF6' },
      { name: 'Ruby Brooch', tag: 'Gem', power: 11, bonusRule: 'High prestige auction', color: '#E11D48' },
      { name: 'Cedar Perfume', tag: 'Rare', power: 7, bonusRule: '+2 vault dividend', color: '#14B8A6' },
      { name: 'Porcelain Vase', tag: 'Art', power: 10, bonusRule: 'Strong mid-game lead', color: '#0EA5E9' },
      { name: 'Jade Compass', tag: 'Relic', power: 12, bonusRule: 'Masterpiece card', color: '#16A34A' },
    ],
  },
  royal_draft: {
    id: 'royal_draft',
    mechanic: 'card_dice_tactics',
    venue: 'Royal Tournament Court',
    playerLabel: 'Your Champions',
    rivalLabel: 'Rival Court',
    ruleSummary: 'Draft synergistic voxel champions each round to outscore the rival court!',
    totalTurns: 6,
    deck: [
      { name: 'Shieldwarden', tag: 'Defense', power: 8, bonusRule: 'Fortifies your lead', color: '#2563EB' },
      { name: 'Sky Falconer', tag: 'Swift', power: 9, bonusRule: '+2 aerial initiative', color: '#06B6D4' },
      { name: 'Clockwork Mage', tag: 'Arcane', power: 11, bonusRule: 'High burst strength', color: '#7C3AED' },
      { name: 'Sun Paladin', tag: 'Royal', power: 12, bonusRule: 'Court champion', color: '#D97706' },
      { name: 'Forest Ranger', tag: 'Scout', power: 7, bonusRule: 'Reliable skirmisher', color: '#16A34A' },
      { name: 'Iron Golem', tag: 'Titan', power: 10, bonusRule: 'Heavy frontline anchor', color: '#475569' },
    ],
  },
  path_of_the_crown: {
    id: 'path_of_the_crown',
    mechanic: 'territory_board',
    venue: 'Royal Roadway',
    playerLabel: 'Golden Road',
    rivalLabel: 'Iron Wall',
    ruleSummary: 'Build a continuous stone road from the LEFT edge to the RIGHT edge for an instant +600 victory!',
    boardSize: 5,
    flipOrthogonal: false,
    connectWestEast: true,
    cornerBonus: 1,
    totalTurns: 9,
  },
  hidden_treasure_cards: {
    id: 'hidden_treasure_cards',
    mechanic: 'card_dice_tactics',
    venue: 'Buried Vault Cavern',
    playerLabel: 'Explorer Pack',
    rivalLabel: 'Cavern Guardian',
    ruleSummary: 'Play compass, torch, and vault-key cards to unearth bigger chests than the Guardian!',
    totalTurns: 6,
    deck: [
      { name: 'Golden Compass', tag: 'Scout', power: 8, bonusRule: 'Spots safe vault', color: '#F59E0B' },
      { name: 'Sapphire Key', tag: 'Unlock', power: 11, bonusRule: 'Opens master chest', color: '#2563EB' },
      { name: 'Torch Bundle', tag: 'Reveal', power: 7, bonusRule: 'Clears cavern shadows', color: '#EA580C' },
      { name: 'Grapple Hook', tag: 'Reach', power: 9, bonusRule: 'Crosses chasm', color: '#14B8A6' },
      { name: 'Emerald Idol', tag: 'Treasure', power: 12, bonusRule: 'Huge vault score', color: '#16A34A' },
      { name: 'Map Scroll', tag: 'Plan', power: 10, bonusRule: 'Reveals hidden bonus', color: '#8B5CF6' },
    ],
  },
  seven_stones: {
    id: 'seven_stones',
    mechanic: 'card_dice_tactics',
    venue: 'Courtyard Stone Circle',
    playerLabel: 'Stack Builders',
    rivalLabel: 'Ring Challengers',
    ruleSummary: 'Roll and allocate precision throws to stack 7 numbered stones higher than your rival!',
    totalTurns: 6,
    isDiceMode: true,
    deck: [
      { name: 'Steady Toss (Safe)', tag: 'Low Risk', power: 7, bonusRule: 'Guaranteed +7 stability', color: '#10B981' },
      { name: 'Curved Arc (Balanced)', tag: 'Medium', power: 9, bonusRule: 'Strong precision throw', color: '#0EA5E9' },
      { name: 'Power Strike (Bold)', tag: 'High Impact', power: 11, bonusRule: 'Massive stack boost', color: '#EA580C' },
    ],
  },
  dice_architect: {
    id: 'dice_architect',
    mechanic: 'card_dice_tactics',
    venue: 'Skyline Drafting Table',
    playerLabel: 'Chief Architect',
    rivalLabel: 'Rival Planner',
    ruleSummary: 'Roll voxel dice and assign them to Towers, Bridges, or Plazas to build the richest skyline!',
    totalTurns: 6,
    isDiceMode: true,
    deck: [
      { name: 'Build Sky Tower', tag: 'Vertical', power: 10, bonusRule: 'Scales with high rolls', color: '#3B82F6' },
      { name: 'Span Arch Bridge', tag: 'Connect', power: 8, bonusRule: 'Consistent skyline score', color: '#14B8A6' },
      { name: 'Design Sun Plaza', tag: 'Civic', power: 9, bonusRule: 'Balanced civic bonus', color: '#F59E0B' },
    ],
  },
  caravan_routes: {
    id: 'caravan_routes',
    mechanic: 'territory_board',
    venue: 'Oasis Trade Map',
    playerLabel: 'Gold Caravans',
    rivalLabel: 'Sand Syndicate',
    ruleSummary: 'Link desert oases from West to East or dominate trading posts across the 5×5 map!',
    boardSize: 5,
    flipOrthogonal: true,
    connectWestEast: true,
    cornerBonus: 2,
    totalTurns: 8,
  },
  miniature_diplomats: {
    id: 'miniature_diplomats',
    mechanic: 'card_dice_tactics',
    venue: 'Summit Council Hall',
    playerLabel: 'Your Envoys',
    rivalLabel: 'Rival Summit',
    ruleSummary: 'Balance Trade Treaties, Cultural Gifts, and Peace Accords across 6 council rounds!',
    totalTurns: 6,
    deck: [
      { name: 'Open Trade Charter', tag: 'Economy', power: 9, bonusRule: 'Mutual prosperity +9', color: '#D97706' },
      { name: 'Festival Exchange', tag: 'Culture', power: 8, bonusRule: 'High goodwill', color: '#EC4899' },
      { name: 'Science Pact', tag: 'Innovation', power: 11, bonusRule: 'Strong alliance leap', color: '#6366F1' },
      { name: 'Border Bridge', tag: 'Trust', power: 10, bonusRule: 'Lasting diplomatic bond', color: '#10B981' },
      { name: 'Archive Gift', tag: 'Wisdom', power: 7, bonusRule: 'Steady trust gain', color: '#0EA5E9' },
      { name: 'Grand Accord', tag: 'Summit', power: 12, bonusRule: 'Crown treaty card', color: '#8B5CF6' },
    ],
  },
};
