/**
 * Category 10: Nature, Ecology and Environment (Games 181..200)
 * 20 bespoke ecology games across 3 rich engines:
 *  - 'habitat_grid': 5x5 ecological habitat & corridor connectivity builder
 *  - 'eco_seasons': 5-season live biodiversity/water/shelter balance simulator
 *  - 'nature_field': synthesized birdsong bioacoustics, compost/zero-waste sorter & dendrochronology
 */

export type NatureMechanic = 'habitat_grid' | 'eco_seasons' | 'nature_field';

export interface HabitatStage {
  title: string;
  tileLabel: string;
  tileColor: string;
  start: { r: number; c: number };
  goal: { r: number; c: number };
  hazards: Array<{ r: number; c: number }>;
  budget: number;
}

export interface SeasonChoice {
  label: string;
  dWater: number;
  dBio: number;
  dShelter: number;
  note: string;
}

export interface NatureFieldItem {
  prompt: string;
  badge: string;
  birdPattern?: number[]; // Hz sequence for birdsong_identifier
  bins: string[];
  correctBin: number;
  fact: string;
}

export interface NatureGameSpec {
  id: string;
  mechanic: NatureMechanic;
  reserveName: string;
  habitatStages?: HabitatStage[];
  seasonChoices?: SeasonChoice[];
  fieldItems?: NatureFieldItem[];
}

export const NATURE_GAME_SPECS: Record<string, NatureGameSpec> = {
  coral_gardener: {
    id: 'coral_gardener',
    mechanic: 'habitat_grid',
    reserveName: 'Azure Barrier Reef',
    habitatStages: [
      { title: 'Reef 1: Connect the Lagoon Atolls', tileLabel: 'CORAL', tileColor: '#F43F5E', start: { r: 2, c: 0 }, goal: { r: 2, c: 4 }, hazards: [{ r: 2, c: 2 }], budget: 7 },
      { title: 'Reef 2: Shelter Around Bleached Rock', tileLabel: 'KELP', tileColor: '#10B981', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, hazards: [{ r: 1, c: 1 }, { r: 2, c: 2 }, { r: 3, c: 3 }], budget: 10 },
    ],
  },
  forest_balance: {
    id: 'forest_balance',
    mechanic: 'eco_seasons',
    reserveName: 'Driftvale Woodland Reserve',
    seasonChoices: [
      { label: 'Plant Native Oak Saplings', dWater: -5, dBio: 18, dShelter: 15, note: 'Boosts canopy shelter & wildlife.' },
      { label: 'Restore Creek Beaver Dams', dWater: 22, dBio: 8, dShelter: 5, note: 'Replenishes watershed moisture.' },
      { label: 'Clear Dead Brush Safely', dWater: 5, dBio: 10, dShelter: 16, note: 'Prevents wildfire & nurtures soil.' },
    ],
  },
  pollinator_path: {
    id: 'pollinator_path',
    mechanic: 'habitat_grid',
    reserveName: 'Wildflower Meadow Corridor',
    habitatStages: [
      { title: 'Meadow 1: Link Hive to Orchard', tileLabel: 'BLOOM', tileColor: '#F59E0B', start: { r: 0, c: 0 }, goal: { r: 0, c: 4 }, hazards: [{ r: 0, c: 2 }], budget: 7 },
      { title: 'Meadow 2: Butterfly Sanctuary Bridge', tileLabel: 'CLOVER', tileColor: '#EC4899', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, hazards: [{ r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }], budget: 11 },
    ],
  },
  river_rescue_planner: {
    id: 'river_rescue_planner',
    mechanic: 'eco_seasons',
    reserveName: 'Clearwater Watershed',
    seasonChoices: [
      { label: 'Plant Riparian Reed Filters', dWater: 20, dBio: 14, dShelter: 6, note: 'Naturally purifies river runoff.' },
      { label: 'Build Fish Migration Ladder', dWater: 4, dBio: 20, dShelter: 10, note: 'Helps salmon reach spawning pools.' },
      { label: 'Reinforce Shade Riverbanks', dWater: 12, dBio: 8, dShelter: 18, note: 'Keeps water cool and stable.' },
    ],
  },
  wetland_builder: {
    id: 'wetland_builder',
    mechanic: 'habitat_grid',
    reserveName: 'Emerald Marsh Basin',
    habitatStages: [
      { title: 'Marsh 1: Flood-Sponge Channel', tileLabel: 'REED', tileColor: '#14B8A6', start: { r: 1, c: 0 }, goal: { r: 3, c: 4 }, hazards: [{ r: 2, c: 2 }], budget: 8 },
      { title: 'Marsh 2: Heron Nesting Islands', tileLabel: 'POND', tileColor: '#0EA5E9', start: { r: 0, c: 4 }, goal: { r: 4, c: 0 }, hazards: [{ r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }], budget: 11 },
    ],
  },
  birdsong_identifier: {
    id: 'birdsong_identifier',
    mechanic: 'nature_field',
    reserveName: 'Dawn Chorus Canopy',
    fieldItems: [
      { prompt: 'Play the dawn call! Two bright rising notes (Low → High):', badge: 'AUDIO CALL #1', birdPattern: [620, 880, 1120], bins: ['Rising Robin', 'Descending Owl', 'Steady Woodpecker'], correctBin: 0, fact: 'Robins sing bright upward melodic phrases at sunrise.' },
      { prompt: 'Play Call #2! Deep, slow falling hoots (High → Low):', badge: 'AUDIO CALL #2', birdPattern: [520, 410, 320], bins: ['Rising Robin', 'Descending Owl', 'Rapid Sparrow'], correctBin: 1, fact: 'Woodland owls use low-frequency descending hoots that carry far.' },
      { prompt: 'Play Call #3! Quick repeated rapid taps at one steady pitch:', badge: 'AUDIO CALL #3', birdPattern: [760, 760, 760, 760], bins: ['Descending Owl', 'Steady Woodpecker', 'Song Thrush'], correctBin: 1, fact: 'Rhythmic steady drumming marks woodpecker territory.' },
      { prompt: 'Play Call #4! Playful up-down-up trill:', badge: 'AUDIO CALL #4', birdPattern: [680, 960, 680, 960], bins: ['Trilling Nightingale', 'Deep Heron', 'Silent Swan'], correctBin: 0, fact: 'Nightingales are famous for alternating trills.' },
    ],
  },
  seed_dispersal: {
    id: 'seed_dispersal',
    mechanic: 'nature_field',
    reserveName: 'Botanical Seed Meadow',
    fieldItems: [
      { prompt: 'A Dandelion seed has a fluffy white parachute tuft. How does it travel?', badge: 'BOTANY SPECIMEN', bins: ['Wind Dispersal', 'Ocean Floating', 'Animal Hooks'], correctBin: 0, fact: 'Fluffy pappus hairs catch gentle breezes to soar kilometres.' },
      { prompt: 'A Coconut has a hollow waterproof fibrous husk. How does it reach new islands?', badge: 'BOTANY SPECIMEN', bins: ['Wind Dispersal', 'Water / Ocean Drift', 'Explosive Pod'], correctBin: 1, fact: 'Coconuts float across salty seas for months and sprout on beaches.' },
      { prompt: 'A Burdock seed pod has tiny curved Velcro-like hooks. How does it spread?', badge: 'BOTANY SPECIMEN', bins: ['Hitching on Animal Fur', 'Floating on Rivers', 'Rolling Down Ice'], correctBin: 0, fact: 'Burdock hooks even inspired the invention of Velcro!' },
      { prompt: 'A Maple samara spins like a twin-blade helicopter wing. How does it spread?', badge: 'BOTANY SPECIMEN', bins: ['Wind Gliding', 'Underground Tunnels', 'Ocean Tides'], correctBin: 0, fact: 'Spinning samaras slow descent so wind carries them away from the parent tree.' },
    ],
  },
  bee_colony_balance: {
    id: 'bee_colony_balance',
    mechanic: 'eco_seasons',
    reserveName: 'Sunlit Meadow Apiary',
    seasonChoices: [
      { label: 'Sow Clover & Lavender Strips', dWater: 4, dBio: 22, dShelter: 10, note: 'Continuous nectar across seasons.' },
      { label: 'Set Shallow Pebble Water Dish', dWater: 24, dBio: 10, dShelter: 6, note: 'Safe drinking station for bees.' },
      { label: 'Insulate Cedar Hive Boxes', dWater: 6, dBio: 8, dShelter: 22, note: 'Protects brood from sudden chills.' },
    ],
  },
  turtle_nest_protector: {
    id: 'turtle_nest_protector',
    mechanic: 'eco_seasons',
    reserveName: 'Moonlit Coral Cove',
    seasonChoices: [
      { label: 'Switch Beach Lamps to Amber-Red', dWater: 10, dBio: 22, dShelter: 12, note: 'Guides hatchlings safely to the sea.' },
      { label: 'Clear Drift Plastic & Nets', dWater: 22, dBio: 14, dShelter: 6, note: 'Keeps tide lanes clean for turtles.' },
      { label: 'Fence & Shade Dune Nests', dWater: 4, dBio: 10, dShelter: 22, note: 'Shields eggs from heat and predators.' },
    ],
  },
  wildlife_corridor: {
    id: 'wildlife_corridor',
    mechanic: 'habitat_grid',
    reserveName: 'Highland Crossing Reserve',
    habitatStages: [
      { title: 'Crossing 1: Overpass Over Highway', tileLabel: 'BRIDGE', tileColor: '#22C55E', start: { r: 2, c: 0 }, goal: { r: 2, c: 4 }, hazards: [{ r: 1, c: 2 }, { r: 2, c: 2 }], budget: 8 },
      { title: 'Crossing 2: Connect North & South Parks', tileLabel: 'GROVE', tileColor: '#16A34A', start: { r: 0, c: 1 }, goal: { r: 4, c: 3 }, hazards: [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 3 }], budget: 10 },
    ],
  },
  rainforest_canopy: {
    id: 'rainforest_canopy',
    mechanic: 'habitat_grid',
    reserveName: 'Emerald Canopy Sanctuary',
    habitatStages: [
      { title: 'Canopy 1: Link Emergent Vines', tileLabel: 'VINE', tileColor: '#16A34A', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, hazards: [{ r: 1, c: 2 }, { r: 3, c: 2 }], budget: 10 },
      { title: 'Canopy 2: Macaw Nesting Highway', tileLabel: 'CANOPY', tileColor: '#84CC16', start: { r: 0, c: 4 }, goal: { r: 4, c: 0 }, hazards: [{ r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }], budget: 11 },
    ],
  },
  compost_quest: {
    id: 'compost_quest',
    mechanic: 'nature_field',
    reserveName: 'Garden Compost Station',
    fieldItems: [
      { prompt: 'Where do APPLE CORES & BANANA PEELS belong?', badge: 'ORGANIC ITEM', bins: ['Green Compost (Nitrogen)', 'Dry Brown Compost', 'Do Not Compost (Recycle/Trash)'], correctBin: 0, fact: 'Fruit scraps are nitrogen-rich "greens" that feed compost microbes.' },
      { prompt: 'Where do CRISP FALLEN AUTUMN LEAVES belong?', badge: 'ORGANIC ITEM', bins: ['Green Compost', 'Brown Compost (Carbon)', 'Do Not Compost'], correctBin: 1, fact: 'Dry leaves add carbon-rich "browns" that keep compost airy.' },
      { prompt: 'Where does a SHINY PLASTIC CHIP WRAPPER belong?', badge: 'PACKAGING', bins: ['Green Compost', 'Brown Compost', 'Do Not Compost (Keep Out!)'], correctBin: 2, fact: 'Foil-lined plastic wrappers never break down in soil compost.' },
      { prompt: 'Where do COFFEE GROUNDS & TEA LEAVES belong?', badge: 'ORGANIC ITEM', bins: ['Green Compost (Nitrogen)', 'Brown Compost', 'Do Not Compost'], correctBin: 0, fact: 'Coffee grounds are nitrogen-rich compost boosters earthworms love!' },
    ],
  },
  ocean_current_mapper: {
    id: 'ocean_current_mapper',
    mechanic: 'habitat_grid',
    reserveName: 'Pelagic Drift Observatory',
    habitatStages: [
      { title: 'Current 1: Guide Sea Turtles Around Gyre', tileLabel: 'FLOW', tileColor: '#0EA5E9', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, hazards: [{ r: 2, c: 2 }, { r: 3, c: 1 }], budget: 10 },
      { title: 'Current 2: Warm Nutrient Upwelling', tileLabel: 'STREAM', tileColor: '#06B6D4', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, hazards: [{ r: 0, c: 2 }, { r: 2, c: 2 }, { r: 4, c: 2 }], budget: 11 },
    ],
  },
  arctic_habitat: {
    id: 'arctic_habitat',
    mechanic: 'eco_seasons',
    reserveName: 'Polar Ice Research Bay',
    seasonChoices: [
      { label: 'Protect Sea-Ice Nursery Floes', dWater: 14, dBio: 14, dShelter: 20, note: 'Preserves seal & polar bear habitat.' },
      { label: 'Switch Station to Wind Power', dWater: 18, dBio: 16, dShelter: 10, note: 'Zero local soot keeps ice bright & reflective.' },
      { label: 'Monitor Krill & Fish Quotas', dWater: 10, dBio: 22, dShelter: 10, note: 'Protects the polar marine food chain.' },
    ],
  },
  desert_bloom: {
    id: 'desert_bloom',
    mechanic: 'eco_seasons',
    reserveName: 'Saffron Oasis Sanctuary',
    seasonChoices: [
      { label: 'Install Night-Dew Catcher Nets', dWater: 24, dBio: 10, dShelter: 6, note: 'Harvests clean moisture from cool desert air.' },
      { label: 'Plant Shade Date Palms & Sage', dWater: 6, dBio: 16, dShelter: 20, note: 'Cools oasis soil and slows evaporation.' },
      { label: 'Protect Desert Pollinator Moths', dWater: 8, dBio: 22, dShelter: 10, note: 'Helps cacti bloom after rare rains.' },
    ],
  },
  reef_food_chain: {
    id: 'reef_food_chain',
    mechanic: 'nature_field',
    reserveName: 'Coral Reef Trophic Lab',
    fieldItems: [
      { prompt: 'Which microscopic plant-like drifters start the coral reef food chain using sunlight?', badge: 'LEVEL 1', bins: ['Phytoplankton & Algae', 'Reef Shark', 'Moray Eel'], correctBin: 0, fact: 'Phytoplankton produce over half of Earth’s oxygen!' },
      { prompt: 'Parrotfish nibble algae off coral skeletons so baby corals can grow. What role are they?', badge: 'REEF GRAZER', bins: ['Primary Consumer (Herbivore)', 'Apex Predator', 'Decomposer'], correctBin: 0, fact: 'Parrotfish keep reefs clean and even make white beach sand!' },
      { prompt: 'Sea cucumbers sift dead organic bits on the seabed into clean minerals. What is their role?', badge: 'CLEANUP CREW', bins: ['Decomposer / Detritivore', 'Sunlight Producer', 'Top Predator'], correctBin: 0, fact: 'Detritivores recycle ocean nutrients naturally.' },
      { prompt: 'A balanced reef has healthy Reef Sharks keeping mid-predators in check. What role is that?', badge: 'TOP GUARDIAN', bins: ['Apex Predator', 'Producer', 'Plant Herbivore'], correctBin: 0, fact: 'Apex predators keep entire marine ecosystems balanced.' },
    ],
  },
  tree_ring_detective: {
    id: 'tree_ring_detective',
    mechanic: 'nature_field',
    reserveName: 'Dendrochronology Cabin',
    fieldItems: [
      { prompt: 'An oak cross-section shows 42 pairs of light-and-dark annual rings. Roughly how old was the tree?', badge: 'RING COUNT', bins: ['About 42 years old', '4 years old', '420 years old'], correctBin: 0, fact: 'Trees in temperate climates add one growth ring pair per year.' },
      { prompt: 'Ring #18 is unusually WIDE and bright. What weather occurred during year 18?', badge: 'WIDTH CLUE', bins: ['Warm, rainy growing season', 'Severe multi-year drought', 'Complete darkness'], correctBin: 0, fact: 'Ample rain and sunshine let trees build wide growth rings.' },
      { prompt: 'Rings #25–27 are squeezed razor-THIN together. What happened in those years?', badge: 'THIN BANDS', bins: ['A tough dry drought or cold snap', 'Record rainfall', 'Tree turned into rock'], correctBin: 0, fact: 'Stressful dry years drastically slow annual wood growth.' },
      { prompt: 'A dark charcoal scar appears on one side of Ring #31, healed over by newer rings. What caused it?', badge: 'SCAR RECORD', bins: ['A forest fire the tree survived', 'A gentle snowfall', 'A visiting butterfly'], correctBin: 0, fact: 'Fire scars let scientists date ancient forest fires accurately.' },
    ],
  },
  mushroom_network: {
    id: 'mushroom_network',
    mechanic: 'habitat_grid',
    reserveName: 'Wood-Wide Mycelium Floor',
    habitatStages: [
      { title: 'Mycelium 1: Link Mother Oak to Sapling', tileLabel: 'HYPHAE', tileColor: '#A855F7', start: { r: 2, c: 0 }, goal: { r: 2, c: 4 }, hazards: [{ r: 2, c: 2 }], budget: 7 },
      { title: 'Mycelium 2: Share Nutrients Around Rocks', tileLabel: 'FUNGI', tileColor: '#D97706', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, hazards: [{ r: 1, c: 1 }, { r: 3, c: 3 }, { r: 2, c: 2 }], budget: 10 },
    ],
  },
  migrating_herd_planner: {
    id: 'migrating_herd_planner',
    mechanic: 'habitat_grid',
    reserveName: 'Savanna Migration Plains',
    habitatStages: [
      { title: 'Route 1: Guide Herd to Green Waterhole', tileLabel: 'TRAIL', tileColor: '#D97706', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, hazards: [{ r: 2, c: 1 }, { r: 2, c: 2 }], budget: 9 },
      { title: 'Route 2: Safe River Ford', tileLabel: 'FORD', tileColor: '#10B981', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, hazards: [{ r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }], budget: 11 },
    ],
  },
  planet_cleanup_sorter: {
    id: 'planet_cleanup_sorter',
    mechanic: 'nature_field',
    reserveName: 'Zero-Waste Sorting Hub',
    fieldItems: [
      { prompt: 'Sort a clean ALUMINIUM SODA CAN into the best bin:', badge: 'ITEM #1', bins: ['Recycle Bin', 'Compost Bin', 'Hazardous E-Waste'], correctBin: 0, fact: 'Aluminium can be recycled endlessly using 95% less energy!' },
      { prompt: 'Sort an OLD RECHARGEABLE BATTERY safely:', badge: 'ITEM #2', bins: ['Recycle Bin', 'Compost Bin', 'Hazardous E-Waste Drop-Off'], correctBin: 2, fact: 'Batteries must go to special e-waste recycling so metals never leak.' },
      { prompt: 'Sort FRESH VEGETABLE PEELS from lunch prep:', badge: 'ITEM #3', bins: ['Recycle Bin', 'Compost Bin', 'Landfill'], correctBin: 1, fact: 'Composting food scraps prevents landfill methane and builds rich soil.' },
      { prompt: 'Sort a clean FLATTENED CARDBOARD BOX:', badge: 'ITEM #4', bins: ['Recycle Bin', 'Hazardous E-Waste', 'Ocean Dump'], correctBin: 0, fact: 'Clean dry cardboard recycles straight into fresh paper fibres.' },
    ],
  },
};
