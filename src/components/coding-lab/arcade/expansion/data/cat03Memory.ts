/**
 * Category 3: Memory and Observation (Games 41..60)
 * 20 distinct memory games across 4 rich interactive mechanics:
 *  - 'sequence_pad': watch/listen to glowing voxel pads and replay (forward or reverse)
 *  - 'grid_flash': memorise lit star/tile/footstep/glyph cells on a 4x4 grid, then tap them back
 *  - 'pair_flip': beveled voxel matchbox/flashcard pair flipping
 *  - 'scene_study': study a visual voxel scene/shelf/palace before the shutter closes, then recall!
 */

export type MemoryMechanic = 'sequence_pad' | 'grid_flash' | 'pair_flip' | 'scene_study';

export interface PadItem {
  label: string;
  color: string;
  freq: number;
  voice?: 'marimba' | 'bell' | 'synth' | 'tom' | 'bass';
}

export interface SceneSlot {
  label: string;
  color: string;
  detail: string;
  changed?: boolean;
  missing?: boolean;
}

export interface SceneRound {
  title: string;
  studySeconds: number;
  slots: SceneSlot[];
  question: string;
  options: string[];
  answerIndex: number;
}

export interface MemoryGameSpec {
  id: string;
  mechanic: MemoryMechanic;
  venue: string;
  reverseOrder?: boolean;
  orderMatters?: boolean; // for grid_flash (footstep_recall requires exact step order!)
  roundsCount: number;
  pads?: PadItem[];
  gridSize?: number; // 4 => 4x4
  gridGlyphs?: string[];
  pairSymbols?: Array<{ key: string; label: string; color: string }>;
  scenes?: SceneRound[];
}

export const MEMORY_GAME_SPECS: Record<string, MemoryGameSpec> = {
  snapshot_recall: {
    id: 'snapshot_recall',
    mechanic: 'scene_study',
    venue: 'Voxel Shutter Gallery',
    roundsCount: 4,
    scenes: [
      {
        title: 'Market Square Snapshot',
        studySeconds: 6,
        slots: [
          { label: 'Red Awning', color: '#EF4444', detail: '3 Apples' },
          { label: 'Blue Cart', color: '#3B82F6', detail: '2 Fish' },
          { label: 'Gold Lamp', color: '#F59E0B', detail: 'Lit' },
          { label: 'Green Crate', color: '#22C55E', detail: '5 Melons' },
          { label: 'Stone Fountain', color: '#94A3B8', detail: 'Centre' },
          { label: 'Violet Banner', color: '#8B5CF6', detail: 'East Wall' },
        ],
        question: 'How many melons were stacked inside the Green Crate?',
        options: ['5 Melons', '3 Melons', '2 Melons', '8 Melons'],
        answerIndex: 0,
      },
      {
        title: 'Harbour Pier Snapshot',
        studySeconds: 6,
        slots: [
          { label: 'Lighthouse', color: '#EF4444', detail: 'White & Red' },
          { label: 'Ferry Boat', color: '#0EA5E9', detail: 'Dock 2' },
          { label: 'Anchor Post', color: '#64748B', detail: 'Iron' },
          { label: 'Seagull Nest', color: '#FACC15', detail: 'Roof' },
          { label: 'Cargo Crane', color: '#F97316', detail: 'Orange' },
          { label: 'Compass Rose', color: '#14B8A6', detail: 'Tile Floor' },
        ],
        question: 'Which dock was the Ferry Boat moored at?',
        options: ['Dock 1', 'Dock 2', 'Dock 4', 'South Pier'],
        answerIndex: 1,
      },
      {
        title: 'Observatory Deck Snapshot',
        studySeconds: 5,
        slots: [
          { label: 'Brass Telescope', color: '#D97706', detail: 'Aimed North' },
          { label: 'Star Atlas', color: '#6366F1', detail: 'Open Page 7' },
          { label: 'Comet Globe', color: '#38BDF8', detail: 'Spinning' },
          { label: 'Tea Mug', color: '#EC4899', detail: 'Pink' },
          { label: 'Prism Jar', color: '#22C55E', detail: '4 Crystals' },
          { label: 'Hourglass', color: '#F59E0B', detail: 'Half Full' },
        ],
        question: 'Which direction was the Brass Telescope aimed?',
        options: ['North', 'East', 'South', 'West'],
        answerIndex: 0,
      },
      {
        title: 'Workshop Bench Snapshot',
        studySeconds: 5,
        slots: [
          { label: 'Copper Gear', color: '#EA580C', detail: '12 Teeth' },
          { label: 'Blueprint Roll', color: '#2563EB', detail: 'Tied Gold' },
          { label: 'Oak Mallet', color: '#A16207', detail: 'Top Shelf' },
          { label: 'Glass Lens', color: '#06B6D4', detail: 'Convex' },
          { label: 'Toolbox', color: '#DC2626', detail: 'Unlocked' },
          { label: 'Pocket Watch', color: '#FACC15', detail: '4:15' },
        ],
        question: 'What time did the Pocket Watch show?',
        options: ['3:00', '4:15', '6:30', '12:05'],
        answerIndex: 1,
      },
    ],
  },
  pattern_parade: {
    id: 'pattern_parade',
    mechanic: 'grid_flash',
    venue: 'Voxel Light Arena',
    roundsCount: 5,
    gridSize: 4,
    orderMatters: false,
  },
  sound_sequence: {
    id: 'sound_sequence',
    mechanic: 'sequence_pad',
    venue: 'Acoustic Chime Stage',
    roundsCount: 5,
    pads: [
      { label: 'DO · C5', color: '#EF4444', freq: 523.25, voice: 'bell' },
      { label: 'RE · D5', color: '#F59E0B', freq: 587.33, voice: 'bell' },
      { label: 'MI · E5', color: '#22C55E', freq: 659.25, voice: 'bell' },
      { label: 'SOL · G5', color: '#3B82F6', freq: 783.99, voice: 'bell' },
      { label: 'LA · A5', color: '#A855F7', freq: 880.0, voice: 'bell' },
      { label: 'DO · C6', color: '#EC4899', freq: 1046.5, voice: 'bell' },
    ],
  },
  hidden_object_pantry: {
    id: 'hidden_object_pantry',
    mechanic: 'scene_study',
    venue: 'Oak Spice Cupboard',
    roundsCount: 4,
    scenes: [
      {
        title: 'Top Pantry Cupboard',
        studySeconds: 6,
        slots: [
          { label: 'Honey Jar', color: '#F59E0B', detail: 'Shelf A1' },
          { label: 'Cinnamon Tin', color: '#B45309', detail: 'Shelf A2' },
          { label: 'Berry Jam', color: '#E11D48', detail: 'Shelf A3' },
          { label: 'Sourdough Loaf', color: '#D97706', detail: 'Shelf B1' },
          { label: 'Mint Tea', color: '#16A34A', detail: 'Shelf B2' },
          { label: 'Sea Salt', color: '#38BDF8', detail: 'Shelf B3' },
        ],
        question: 'Which shelf held the Berry Jam?',
        options: ['Shelf A1', 'Shelf A3', 'Shelf B1', 'Shelf B2'],
        answerIndex: 1,
      },
      {
        title: 'Baker’s Spice Rack',
        studySeconds: 5,
        slots: [
          { label: 'Cocoa Tin', color: '#78350F', detail: 'Left' },
          { label: 'Vanilla Pod', color: '#FDE047', detail: 'Glass Tube' },
          { label: 'Ginger Root', color: '#EA580C', detail: 'Basket' },
          { label: 'Flour Sack', color: '#E2E8F0', detail: 'Bottom' },
          { label: 'Nutmeg Mill', color: '#92400E', detail: 'Brass' },
          { label: 'Lemon Zest', color: '#EAB308', detail: 'Blue Bowl' },
        ],
        question: 'What container held the Lemon Zest?',
        options: ['Glass Tube', 'Blue Bowl', 'Brass Mill', 'Basket'],
        answerIndex: 1,
      },
      {
        title: 'Cellar Preserves',
        studySeconds: 5,
        slots: [
          { label: 'Peach Compote', color: '#FB923C', detail: '4 Jars' },
          { label: 'Olive Oil', color: '#65A30D', detail: 'Tall Bottle' },
          { label: 'Maple Syrup', color: '#B45309', detail: 'Leaf Jug' },
          { label: 'Pickled Beets', color: '#BE123C', detail: '2 Jars' },
          { label: 'Oat Canister', color: '#D6D3D1', detail: 'Red Lid' },
          { label: 'Clove Box', color: '#7C2D12', detail: 'Cedar' },
        ],
        question: 'What colour lid was on the Oat Canister?',
        options: ['Green Lid', 'Blue Lid', 'Red Lid', 'Gold Lid'],
        answerIndex: 2,
      },
      {
        title: 'Breakfast Counter',
        studySeconds: 5,
        slots: [
          { label: 'Butter Dish', color: '#FACC15', detail: 'Ceramic' },
          { label: 'Orange Juice', color: '#F97316', detail: 'Pitcher' },
          { label: 'Blueberry Bowl', color: '#4F46E5', detail: 'Chilled' },
          { label: 'Toast Rack', color: '#D97706', detail: '4 Slices' },
          { label: 'Cocoa Mug', color: '#991B1B', detail: 'Striped' },
          { label: 'Waffle Plate', color: '#F59E0B', detail: 'Warm' },
        ],
        question: 'How many slices were in the Toast Rack?',
        options: ['2 Slices', '4 Slices', '6 Slices', '3 Slices'],
        answerIndex: 1,
      },
    ],
  },
  colour_echo: {
    id: 'colour_echo',
    mechanic: 'sequence_pad',
    venue: 'Lantern Echo Courtyard',
    roundsCount: 5,
    pads: [
      { label: 'Ruby', color: '#EF4444', freq: 329.63, voice: 'synth' },
      { label: 'Amber', color: '#F59E0B', freq: 392.0, voice: 'synth' },
      { label: 'Emerald', color: '#22C55E', freq: 440.0, voice: 'synth' },
      { label: 'Sapphire', color: '#3B82F6', freq: 523.25, voice: 'synth' },
    ],
  },
  disappearing_gallery: {
    id: 'disappearing_gallery',
    mechanic: 'scene_study',
    venue: 'Flickering Art Wing',
    roundsCount: 4,
    scenes: [
      {
        title: 'North Portrait Wall',
        studySeconds: 6,
        slots: [
          { label: 'Sunlit Mill', color: '#F59E0B', detail: 'Frame #1' },
          { label: 'Cobalt Wave', color: '#2563EB', detail: 'Frame #2', missing: true },
          { label: 'Autumn Fox', color: '#EA580C', detail: 'Frame #3' },
          { label: 'Emerald Pond', color: '#10B981', detail: 'Frame #4' },
          { label: 'Starlit Bridge', color: '#6366F1', detail: 'Frame #5' },
          { label: 'Rose Garden', color: '#EC4899', detail: 'Frame #6' },
        ],
        question: 'The lights flickered and Frame #2 vanished! Which painting hung in Frame #2?',
        options: ['Cobalt Wave', 'Autumn Fox', 'Sunlit Mill', 'Starlit Bridge'],
        answerIndex: 0,
      },
      {
        title: 'Sculpture Alcove',
        studySeconds: 5,
        slots: [
          { label: 'Jade Owl', color: '#16A34A', detail: 'Pedestal A' },
          { label: 'Bronze Lion', color: '#B45309', detail: 'Pedestal B' },
          { label: 'Crystal Swan', color: '#38BDF8', detail: 'Pedestal C' },
          { label: 'Marble Globe', color: '#CBD5E1', detail: 'Pedestal D', missing: true },
          { label: 'Gold Crown', color: '#EAB308', detail: 'Pedestal E' },
          { label: 'Quartz Ship', color: '#A855F7', detail: 'Pedestal F' },
        ],
        question: 'Pedestal D is suddenly empty! Which sculpture stood on Pedestal D?',
        options: ['Jade Owl', 'Crystal Swan', 'Marble Globe', 'Quartz Ship'],
        answerIndex: 2,
      },
      {
        title: 'Tapestry Hall',
        studySeconds: 5,
        slots: [
          { label: 'Dragon Loom', color: '#DC2626', detail: 'Bay 1' },
          { label: 'Forest Map', color: '#15803D', detail: 'Bay 2' },
          { label: 'Moon Tides', color: '#4F46E5', detail: 'Bay 3' },
          { label: 'Golden Harvest', color: '#D97706', detail: 'Bay 4' },
          { label: 'Cloud Castle', color: '#0EA5E9', detail: 'Bay 5', missing: true },
          { label: 'Coral Reef', color: '#F43F5E', detail: 'Bay 6' },
        ],
        question: 'Which tapestry disappeared from Bay 5?',
        options: ['Moon Tides', 'Cloud Castle', 'Coral Reef', 'Forest Map'],
        answerIndex: 1,
      },
      {
        title: 'Miniature Cabinet',
        studySeconds: 5,
        slots: [
          { label: 'Silver Train', color: '#94A3B8', detail: 'Slot 1', missing: true },
          { label: 'Red Biplane', color: '#EF4444', detail: 'Slot 2' },
          { label: 'Oak Galleon', color: '#92400E', detail: 'Slot 3' },
          { label: 'Brass Rocket', color: '#F59E0B', detail: 'Slot 4' },
          { label: 'Teal Tram', color: '#14B8A6', detail: 'Slot 5' },
          { label: 'Violet Balloon', color: '#8B5CF6', detail: 'Slot 6' },
        ],
        question: 'Which miniature vanished from Slot 1?',
        options: ['Silver Train', 'Red Biplane', 'Teal Tram', 'Brass Rocket'],
        answerIndex: 0,
      },
    ],
  },
  matchbox_memory: {
    id: 'matchbox_memory',
    mechanic: 'pair_flip',
    venue: 'Carved Matchbox Table',
    roundsCount: 2,
    pairSymbols: [
      { key: 'sun', label: 'SUN', color: '#F59E0B' },
      { key: 'leaf', label: 'LEAF', color: '#22C55E' },
      { key: 'wave', label: 'WAVE', color: '#0EA5E9' },
      { key: 'gem', label: 'GEM', color: '#EC4899' },
      { key: 'star', label: 'STAR', color: '#A855F7' },
      { key: 'key', label: 'KEY', color: '#F97316' },
    ],
  },
  order_the_orchestra: {
    id: 'order_the_orchestra',
    mechanic: 'sequence_pad',
    venue: 'Grand Concert Hall',
    roundsCount: 5,
    pads: [
      { label: 'Violin', color: '#E11D48', freq: 659.25, voice: 'synth' },
      { label: 'Marimba', color: '#F59E0B', freq: 440.0, voice: 'marimba' },
      { label: 'Chimes', color: '#38BDF8', freq: 880.0, voice: 'bell' },
      { label: 'Cello', color: '#8B5CF6', freq: 261.63, voice: 'bass' },
      { label: 'Timpani', color: '#10B981', freq: 196.0, voice: 'tom' },
    ],
  },
  footstep_recall: {
    id: 'footstep_recall',
    mechanic: 'grid_flash',
    venue: 'Courtyard Stepping Stones',
    roundsCount: 5,
    gridSize: 4,
    orderMatters: true,
  },
  what_changed_in_the_room: {
    id: 'what_changed_in_the_room',
    mechanic: 'scene_study',
    venue: 'Curator’s Study Room',
    roundsCount: 4,
    scenes: [
      {
        title: 'Study Room — Before Curtain',
        studySeconds: 6,
        slots: [
          { label: 'Armchair', color: '#B45309', detail: 'Leather Brown' },
          { label: 'Wall Clock', color: '#3B82F6', detail: '2:00 PM' },
          { label: 'Desk Globe', color: '#10B981', detail: 'Blue Ocean', changed: true },
          { label: 'Bookshelf', color: '#78350F', detail: '3 Rows' },
          { label: 'Floor Rug', color: '#DC2626', detail: 'Crimson' },
          { label: 'Window', color: '#38BDF8', detail: 'Open' },
        ],
        question: 'Curtain raised: Now the Desk Globe is painted SOLID GOLD! Which item changed?',
        options: ['Armchair', 'Wall Clock', 'Desk Globe', 'Floor Rug'],
        answerIndex: 2,
      },
      {
        title: 'Greenhouse Conservatory',
        studySeconds: 5,
        slots: [
          { label: 'Cactus Pot', color: '#16A34A', detail: 'Terracotta' },
          { label: 'Watering Can', color: '#0EA5E9', detail: 'Tin Blue' },
          { label: 'Glass Roof', color: '#93C5FD', detail: 'Clear' },
          { label: 'Orchid Stand', color: '#EC4899', detail: '5 Blooms', changed: true },
          { label: 'Garden Bench', color: '#A16207', detail: 'Cedar' },
          { label: 'Seed Box', color: '#F59E0B', detail: 'Closed' },
        ],
        question: 'After the curtain, the Orchid Stand has ONLY 2 BLOOMS instead of 5. What changed?',
        options: ['Seed Box', 'Orchid Stand', 'Watering Can', 'Cactus Pot'],
        answerIndex: 1,
      },
      {
        title: 'Captain’s Cabin',
        studySeconds: 5,
        slots: [
          { label: 'Brass Compass', color: '#F59E0B', detail: 'Desk' },
          { label: 'Ship Wheel', color: '#92400E', detail: '8 Spokes' },
          { label: 'Spyglass', color: '#D97706', detail: 'Extended' },
          { label: 'Porthole', color: '#0284C7', detail: 'Latched' },
          { label: 'Logbook', color: '#6366F1', detail: 'Blue Cover', changed: true },
          { label: 'Lantern', color: '#FACC15', detail: 'Hanging' },
        ],
        question: 'After the curtain, the Logbook now has a RED COVER instead of Blue. Which item changed?',
        options: ['Logbook', 'Brass Compass', 'Spyglass', 'Lantern'],
        answerIndex: 0,
      },
      {
        title: 'Music Lounge',
        studySeconds: 5,
        slots: [
          { label: 'Grand Piano', color: '#334155', detail: 'Lid Open' },
          { label: 'Metronome', color: '#B45309', detail: '60 BPM' },
          { label: 'Sheet Stand', color: '#E2E8F0', detail: 'Sonata' },
          { label: 'Velvet Curtain', color: '#991B1B', detail: 'Drawn', changed: true },
          { label: 'Guitar Rack', color: '#EA580C', detail: '3 Guitars' },
          { label: 'Floor Lamp', color: '#FACC15', detail: 'Dimmed' },
        ],
        question: 'After the curtain, the Velvet Curtain was changed to EMERALD GREEN! Which item changed?',
        options: ['Grand Piano', 'Guitar Rack', 'Velvet Curtain', 'Floor Lamp'],
        answerIndex: 2,
      },
    ],
  },
  shadow_sequence: {
    id: 'shadow_sequence',
    mechanic: 'sequence_pad',
    venue: 'Clocktower Shadow Wall',
    roundsCount: 5,
    pads: [
      { label: 'Owl', color: '#475569', freq: 392.0, voice: 'marimba' },
      { label: 'Fox', color: '#6366F1', freq: 493.88, voice: 'marimba' },
      { label: 'Stag', color: '#0EA5E9', freq: 587.33, voice: 'marimba' },
      { label: 'Crane', color: '#F59E0B', freq: 659.25, voice: 'marimba' },
      { label: 'Wolf', color: '#A855F7', freq: 783.99, voice: 'marimba' },
    ],
  },
  flashcard_frenzy: {
    id: 'flashcard_frenzy',
    mechanic: 'pair_flip',
    venue: 'Speed Archive Desk',
    roundsCount: 2,
    pairSymbols: [
      { key: 'pi', label: 'π 3.14', color: '#0284C7' },
      { key: 'h2o', label: 'H₂O', color: '#06B6D4' },
      { key: 'dna', label: 'DNA', color: '#10B981' },
      { key: 'lux', label: 'LUX', color: '#F59E0B' },
      { key: 'hex', label: 'HEX', color: '#8B5CF6' },
      { key: 'bit', label: '0101', color: '#EC4899' },
    ],
  },
  museum_memorist: {
    id: 'museum_memorist',
    mechanic: 'scene_study',
    venue: 'Grand Display Wing',
    roundsCount: 4,
    scenes: [
      {
        title: 'Ancient Era Vitrine',
        studySeconds: 6,
        slots: [
          { label: 'Clay Amphora', color: '#EA580C', detail: '400 BCE' },
          { label: 'Bronze Astrolabe', color: '#D97706', detail: '1100 CE' },
          { label: 'Jade Seal', color: '#16A34A', detail: '200 BCE' },
          { label: 'Gold Coin', color: '#EAB308', detail: '50 CE' },
          { label: 'Obsidian Blade', color: '#475569', detail: '900 BCE' },
          { label: 'Silver Lyre', color: '#94A3B8', detail: '300 BCE' },
        ],
        question: 'Which era was the Bronze Astrolabe dated to?',
        options: ['400 BCE', '1100 CE', '50 CE', '900 BCE'],
        answerIndex: 1,
      },
      {
        title: 'Mineral Hall Cases',
        studySeconds: 5,
        slots: [
          { label: 'Amethyst', color: '#9333EA', detail: 'Purple' },
          { label: 'Malachite', color: '#15803D', detail: 'Banded Green' },
          { label: 'Pyrite', color: '#CA8A04', detail: 'Cubic Gold' },
          { label: 'Lapis Lazuli', color: '#1D4ED8', detail: 'Deep Blue' },
          { label: 'Rose Quartz', color: '#F472B6', detail: 'Soft Pink' },
          { label: 'Obsidian', color: '#1E293B', detail: 'Volcanic Glass' },
        ],
        question: 'Which mineral was described as "Cubic Gold"?',
        options: ['Amethyst', 'Pyrite', 'Malachite', 'Lapis Lazuli'],
        answerIndex: 1,
      },
      {
        title: 'Invention Alcove',
        studySeconds: 5,
        slots: [
          { label: 'Printing Press', color: '#B45309', detail: '1440' },
          { label: 'Telescope', color: '#0284C7', detail: '1608' },
          { label: 'Steam Engine', color: '#64748B', detail: '1712' },
          { label: 'Telegraph', color: '#0D9488', detail: '1837' },
          { label: 'Light Bulb', color: '#FACC15', detail: '1879' },
          { label: 'Transistor', color: '#6366F1', detail: '1947' },
        ],
        question: 'What year appeared on the Printing Press plaque?',
        options: ['1440', '1608', '1712', '1879'],
        answerIndex: 0,
      },
      {
        title: 'Voyager Wing',
        studySeconds: 5,
        slots: [
          { label: 'Sextant', color: '#D97706', detail: 'Brass' },
          { label: 'Caravel Model', color: '#92400E', detail: '3 Masts' },
          { label: 'Silk Scroll', color: '#E11D48', detail: 'Crimson' },
          { label: 'Chronometer', color: '#0EA5E9', detail: 'Marine' },
          { label: 'Compass Box', color: '#10B981', detail: 'Mahogany' },
          { label: 'Dive Helmet', color: '#F59E0B', detail: 'Copper' },
        ],
        question: 'How many masts did the Caravel Model have?',
        options: ['1 Mast', '2 Masts', '3 Masts', '5 Masts'],
        answerIndex: 2,
      },
    ],
  },
  recipe_recall: {
    id: 'recipe_recall',
    mechanic: 'sequence_pad',
    venue: 'Voxel Chef Kitchen',
    roundsCount: 5,
    pads: [
      { label: 'Flour', color: '#E2E8F0', freq: 349.23, voice: 'marimba' },
      { label: 'Honey', color: '#F59E0B', freq: 440.0, voice: 'marimba' },
      { label: 'Berry', color: '#E11D48', freq: 523.25, voice: 'marimba' },
      { label: 'Mint', color: '#22C55E', freq: 587.33, voice: 'marimba' },
      { label: 'Cocoa', color: '#92400E', freq: 659.25, voice: 'marimba' },
    ],
  },
  constellation_recall: {
    id: 'constellation_recall',
    mechanic: 'grid_flash',
    venue: 'Star-Map Dome',
    roundsCount: 5,
    gridSize: 4,
    orderMatters: false,
    gridGlyphs: ['✦', '★', '✧', '✦', '★', '✧', '✦', '★', '✧', '✦', '★', '✧', '✦', '★', '✧', '✦'],
  },
  symbol_safari: {
    id: 'symbol_safari',
    mechanic: 'grid_flash',
    venue: 'Rune Canopy Clearing',
    roundsCount: 5,
    gridSize: 4,
    orderMatters: false,
    gridGlyphs: ['▲', '◆', '●', '■', '★', '✚', '❖', '⬟', '▲', '◆', '●', '■', '★', '✚', '❖', '⬟'],
  },
  number_echo: {
    id: 'number_echo',
    mechanic: 'sequence_pad',
    venue: 'Vault Digit Keypad',
    roundsCount: 5,
    pads: [
      { label: '1', color: '#06B6D4', freq: 329.63, voice: 'bell' },
      { label: '2', color: '#3B82F6', freq: 392.0, voice: 'bell' },
      { label: '3', color: '#6366F1', freq: 440.0, voice: 'bell' },
      { label: '4', color: '#8B5CF6', freq: 493.88, voice: 'bell' },
      { label: '5', color: '#EC4899', freq: 587.33, voice: 'bell' },
      { label: '6', color: '#F59E0B', freq: 659.25, voice: 'bell' },
    ],
  },
  object_trail: {
    id: 'object_trail',
    mechanic: 'sequence_pad',
    venue: 'Caravan Garden Trail',
    roundsCount: 5,
    pads: [
      { label: 'Oak Arch', color: '#16A34A', freq: 349.23, voice: 'marimba' },
      { label: 'Stone Well', color: '#0EA5E9', freq: 440.0, voice: 'marimba' },
      { label: 'Windmill', color: '#F59E0B', freq: 523.25, voice: 'marimba' },
      { label: 'Red Bridge', color: '#EF4444', freq: 587.33, voice: 'marimba' },
      { label: 'Bell Gate', color: '#A855F7', freq: 698.46, voice: 'marimba' },
    ],
  },
  reverse_recall: {
    id: 'reverse_recall',
    mechanic: 'sequence_pad',
    venue: 'Mirror Clock Chamber',
    reverseOrder: true,
    roundsCount: 5,
    pads: [
      { label: 'NORTH', color: '#EC4899', freq: 523.25, voice: 'synth' },
      { label: 'EAST', color: '#38BDF8', freq: 587.33, voice: 'synth' },
      { label: 'SOUTH', color: '#F59E0B', freq: 659.25, voice: 'synth' },
      { label: 'WEST', color: '#22C55E', freq: 783.99, voice: 'synth' },
    ],
  },
  the_memory_palace: {
    id: 'the_memory_palace',
    mechanic: 'scene_study',
    venue: 'Citadel Memory Chambers',
    roundsCount: 4,
    scenes: [
      {
        title: 'Palace Wing — Room Locations',
        studySeconds: 6,
        slots: [
          { label: 'Sun Hall', color: '#F59E0B', detail: 'Golden Harp' },
          { label: 'Jade Study', color: '#10B981', detail: 'Emerald Key' },
          { label: 'Azure Library', color: '#2563EB', detail: 'Star Scroll' },
          { label: 'Ruby Kitchen', color: '#E11D48', detail: 'Spiced Tea' },
          { label: 'Silver Tower', color: '#94A3B8', detail: 'Telescope' },
          { label: 'Violet Loft', color: '#8B5CF6', detail: 'Velvet Cloak' },
        ],
        question: 'In which palace room did you store the Emerald Key?',
        options: ['Sun Hall', 'Jade Study', 'Silver Tower', 'Azure Library'],
        answerIndex: 1,
      },
      {
        title: 'Lower Vault Corridors',
        studySeconds: 5,
        slots: [
          { label: 'North Arch', color: '#0EA5E9', detail: 'Sapphire Ring' },
          { label: 'East Alcove', color: '#D97706', detail: 'Bronze Mask' },
          { label: 'South Vault', color: '#DC2626', detail: 'Ruby Crown' },
          { label: 'West Niche', color: '#16A34A', detail: 'Ivory Flute' },
          { label: 'Central Well', color: '#6366F1', detail: 'Crystal Orb' },
          { label: 'Spiral Stair', color: '#F97316', detail: 'Copper Bell' },
        ],
        question: 'Where in the palace is the Crystal Orb located?',
        options: ['North Arch', 'East Alcove', 'Central Well', 'West Niche'],
        answerIndex: 2,
      },
      {
        title: 'Garden Pavilion Map',
        studySeconds: 5,
        slots: [
          { label: 'Lotus Pond', color: '#14B8A6', detail: 'Silver Koi' },
          { label: 'Cedar Gazebo', color: '#A16207', detail: 'Chess Set' },
          { label: 'Rose Arbor', color: '#EC4899', detail: 'Glass Prism' },
          { label: 'Stone Sundial', color: '#64748B', detail: 'Gold Compass' },
          { label: 'Orchard Gate', color: '#22C55E', detail: 'Woven Basket' },
          { label: 'Lantern Walk', color: '#FACC15', detail: 'Paper Crane' },
        ],
        question: 'Which pavilion holds the Chess Set?',
        options: ['Cedar Gazebo', 'Lotus Pond', 'Rose Arbor', 'Orchard Gate'],
        answerIndex: 0,
      },
      {
        title: 'Grand Observatory Rooms',
        studySeconds: 5,
        slots: [
          { label: 'Comet Gallery', color: '#4F46E5', detail: 'Meteor Shard' },
          { label: 'Clock Room', color: '#D97706', detail: 'Brass Pendulum' },
          { label: 'Map Rotunda', color: '#0891B2', detail: 'World Atlas' },
          { label: 'Prism Chamber', color: '#A855F7', detail: 'Rainbow Lens' },
          { label: 'Cloud Balcony', color: '#38BDF8', detail: 'Wind Vane' },
          { label: 'Signal Spire', color: '#EF4444', detail: 'Beacon Mirror' },
        ],
        question: 'Retrieve the Rainbow Lens—which room is it in?',
        options: ['Map Rotunda', 'Clock Room', 'Prism Chamber', 'Signal Spire'],
        answerIndex: 2,
      },
    ],
  },
};
