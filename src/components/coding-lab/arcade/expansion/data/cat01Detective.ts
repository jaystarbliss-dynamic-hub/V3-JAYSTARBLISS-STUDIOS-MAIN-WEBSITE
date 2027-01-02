/**
 * Category 1: Mystery, Detective and Deduction (20 Distinct Games)
 * Each game features bespoke multi-case interactive puzzles across 5 distinct detective modes:
 * - 'alibi'      : Inspect interactive evidence & suspect cards to spot the impossible claim
 * - 'cipher'     : Live flashing signal / cipher key decoder (watch animated beacon or shift rule)
 * - 'visual_diff': Inspect two side-by-side voxel grids/portraits/mirrors and tap the altered cell
 * - 'grid_logic' : Reconstruct blueprints, compass routes, maps, or star charts from directional clues
 * - 'colour_code': Mastermind-style deductive pigment codebreaker
 */

export type DetectiveMechanic = 'alibi' | 'cipher' | 'visual_diff' | 'grid_logic' | 'colour_code';

export interface DetectiveCase {
  title: string;
  briefing: string;
  clues: string[];
  hint: string;
  // For 'alibi' & 'cipher'
  options?: Array<{ id: string; label: string; detail: string; badge?: string }>;
  answerId?: string;
  // For 'cipher' live signal animation
  signalPattern?: Array<{ color: string; label: string; ms: number }>;
  cipherRule?: string;
  // For 'visual_diff' (4x4 voxel scene comparison)
  gridSize?: number;
  basePalette?: string[];
  alteredIndex?: number;
  alteredColor?: string;
  diffCaption?: string;
  // For 'grid_logic' (click exact target coordinates on 4x4 grid)
  targetCoords?: number[];
  axisLabels?: { rows: string[]; cols: string[] };
  // For 'colour_code'
  secretCode?: string[];
  paletteColors?: Array<{ id: string; name: string; hex: string }>;
}

export interface DetectiveGameSpec {
  id: string;
  mechanic: DetectiveMechanic;
  leadCharacter: string;
  locationName: string;
  cases: DetectiveCase[];
}

export const DETECTIVE_GAME_SPECS: Record<string, DetectiveGameSpec> = {
  clockmakers_alibi: {
    id: 'clockmakers_alibi',
    mechanic: 'alibi',
    leadCharacter: 'Master Pendulum',
    locationName: 'Brass Clocktower Workshop',
    cases: [
      {
        title: 'Case 1: The Chiming Gear Theft',
        briefing: 'The golden escapement vanished at exactly 15:20 while the bell tower struck.',
        clues: [
          'The workshop gate automatically locks from 15:10 to 15:25.',
          'The bakery across the square takes 15 minutes to reach on foot.',
          'All workshop clocks were synced to 15:00 at tea time.',
        ],
        hint: 'Check travel times carefully—who claims to be in two places too close together?',
        options: [
          { id: 'a', label: 'Clara (Apprentice)', detail: 'Left the workshop at 14:55 and bought bread at 15:15.', badge: '14:55 → 15:15' },
          { id: 'b', label: 'Bram (Oil Keeper)', detail: 'Polished gears at 15:12, then arrived at the bakery at 15:18.', badge: '15:12 → 15:18' },
          { id: 'c', label: 'Tessa (Glasscutter)', detail: 'Stayed in the skylight loft from 15:05 until 15:30.', badge: '15:05 → 15:30' },
          { id: 'd', label: 'Owen (Bell Ringer)', detail: 'Climbed the spire at 15:00 and rang the chime at 15:20.', badge: '15:00 → 15:20' },
        ],
        answerId: 'b',
      },
      {
        title: 'Case 2: The Backwards Sundial',
        briefing: 'Someone altered the Master Chronograph between 08:40 and 09:00.',
        clues: [
          'The River Ferry only departs on the exact hour (08:00, 09:00).',
          'Crossing the river takes 25 minutes.',
          'The observatory key log shows no entry before 08:45.',
        ],
        hint: 'Can anyone catch the 08:00 ferry AND still be back at the workshop by 08:40?',
        options: [
          { id: 'a', label: 'Felix (Courier)', detail: 'Took the 08:00 ferry, stayed on the far bank until 09:10.', badge: 'Ferry 08:00' },
          { id: 'b', label: 'Nora (Engraver)', detail: 'Arrived at the workshop at 08:30 and waited outside until 09:05.', badge: '08:30 → 09:05' },
          { id: 'c', label: 'Hugo (Brass Smith)', detail: 'Boarded the 08:00 ferry, crossed back by 08:35 to unlock the forge.', badge: '08:00 → 08:35' },
          { id: 'd', label: 'Mina (Archivist)', detail: 'Entered the observatory at 08:50 with the spare key.', badge: '08:50 Entry' },
        ],
        answerId: 'c',
      },
      {
        title: 'Case 3: Midnight Winding',
        briefing: 'The Grand Cuckoo stopped at 23:45 sharp.',
        clues: [
          'The night train passes the viaduct at 23:40 every night.',
          'The train station is 20 minutes away by bicycle.',
          'Only someone inside the tower hears the silent gear click at 23:45.',
        ],
        hint: 'Add 20 minutes to the 23:40 train sighting.',
        options: [
          { id: 'a', label: 'Soren (Watchman)', detail: 'Waved to the 23:40 train, then cycled back and heard the 23:45 click.', badge: '23:40 → 23:45' },
          { id: 'b', label: 'Lina (Tuner)', detail: 'Slept in the east cottage from 22:30 onward.', badge: '22:30 Sleep' },
          { id: 'c', label: 'Piotr (Painter)', detail: 'Left the tower at 23:10 and reached the station at 23:32.', badge: '23:10 → 23:32' },
          { id: 'd', label: 'Amina (Keeper)', detail: 'Checked the boiler at 23:35 and stayed downstairs until 00:05.', badge: '23:35 → 00:05' },
        ],
        answerId: 'a',
      },
    ],
  },
  cipher_cabinet: {
    id: 'cipher_cabinet',
    mechanic: 'cipher',
    leadCharacter: 'Archivist Cipher',
    locationName: 'Mahogany Cipher Cabinet',
    cases: [
      {
        title: 'Drawer I: Caesar +2 Shift',
        briefing: 'Each letter in the brass note was shifted forward by 2 in the alphabet (A→C, B→D).',
        cipherRule: 'Decode by shifting each letter BACK 2 places: U V C T → ?',
        clues: ['U minus 2 = S', 'V minus 2 = T', 'C minus 2 = A', 'T minus 2 = R'],
        hint: 'Move two letters backward in the alphabet for every letter of U-V-C-T.',
        signalPattern: [
          { color: '#8B5CF6', label: 'U', ms: 600 },
          { color: '#38BDF8', label: 'V', ms: 600 },
          { color: '#F59E0B', label: 'C', ms: 600 },
          { color: '#10B981', label: 'T', ms: 600 },
        ],
        options: [
          { id: 'star', label: 'STAR', detail: 'Matches S-T-A-R after -2 shift' },
          { id: 'stop', label: 'STOP', detail: 'Does not match third letter' },
          { id: 'stay', label: 'STAY', detail: 'Last letter differs' },
          { id: 'step', label: 'STEP', detail: 'Third and fourth letters differ' },
        ],
        answerId: 'star',
      },
      {
        title: 'Drawer II: Reverse & Number Key',
        briefing: 'A=1, B=2, C=3... The cabinet dial flashes numbers in REVERSE word order.',
        cipherRule: 'Numbers flashed: 25 - 5 - 11. Convert to letters, then reverse!',
        clues: ['25 = Y', '5 = E', '11 = K', 'Reverse Y-E-K to read the hidden item.'],
        hint: 'Read Y-E-K backwards!',
        signalPattern: [
          { color: '#F59E0B', label: '25', ms: 700 },
          { color: '#EC4899', label: '5', ms: 700 },
          { color: '#06B6D4', label: '11', ms: 700 },
        ],
        options: [
          { id: 'key', label: 'KEY', detail: 'K(11) - E(5) - Y(25) reversed' },
          { id: 'gem', label: 'GEM', detail: '7 - 5 - 13' },
          { id: 'map', label: 'MAP', detail: '13 - 1 - 16' },
          { id: 'box', label: 'BOX', detail: '2 - 15 - 24' },
        ],
        answerId: 'key',
      },
      {
        title: 'Drawer III: Mirror Alphabet (Atbash)',
        briefing: 'A swaps with Z, B with Y, C with X, D with W, E with V, G with T, L with O.',
        cipherRule: 'Decode the mirrored code: T - L - O - W',
        clues: ['T mirrors G (7th from end ↔ 7th from start)', 'L mirrors O', 'O mirrors L', 'W mirrors D'],
        hint: 'G - O - L - ?',
        signalPattern: [
          { color: '#FACC15', label: 'T', ms: 650 },
          { color: '#FB923C', label: 'L', ms: 650 },
          { color: '#38BDF8', label: 'O', ms: 650 },
          { color: '#22C55E', label: 'W', ms: 650 },
        ],
        options: [
          { id: 'gold', label: 'GOLD', detail: 'T↔G, L↔O, O↔L, W↔D' },
          { id: 'glow', label: 'GLOW', detail: 'Last two letters swapped' },
          { id: 'cold', label: 'COLD', detail: 'First letter X would mirror C' },
          { id: 'bold', label: 'BOLD', detail: 'First letter Y would mirror B' },
        ],
        answerId: 'gold',
      },
    ],
  },
  museum_mystery: {
    id: 'museum_mystery',
    mechanic: 'alibi',
    leadCharacter: 'Curator Voss',
    locationName: 'Grand Voxel Museum',
    cases: [
      {
        title: 'Hall A: The Relocated Relic',
        briefing: 'One artefact was secretly moved from its glass pedestal during the afternoon tour.',
        clues: [
          'The moved artefact is heavier than a parchment scroll.',
          'The guard saw emerald dust near the empty velvet cushion.',
          'No metal crowns were touched today.',
        ],
        hint: 'Combine "heavier than paper", "emerald dust", and "not a crown".',
        options: [
          { id: 'scroll', label: 'Papyrus Map Scroll', detail: 'Feather-light ancient parchment', badge: 'Light' },
          { id: 'crown', label: 'Gold Sun Crown', detail: 'Heavy forged gold headpiece', badge: 'Metal' },
          { id: 'scarab', label: 'Jade Scarab Statue', detail: 'Heavy carved green stone relic', badge: 'Green Stone' },
          { id: 'flute', label: 'Ivory Flute', detail: 'Hollow carved instrument', badge: 'Ivory' },
        ],
        answerId: 'scarab',
      },
      {
        title: 'Hall B: Gallery Footsteps',
        briefing: 'A pedestal in the West Wing was swapped while visitors sketched.',
        clues: [
          'The relocated exhibit comes from an island kingdom.',
          'It is taller than 50 cm and displays sea-blue glaze.',
          'The fossil ammonite never left its locked case.',
        ],
        hint: 'Look for an island artefact with blue glaze.',
        options: [
          { id: 'vase', label: 'Azure Reef Amphora', detail: '65 cm tall blue-glazed island vessel', badge: '65cm · Blue' },
          { id: 'fossil', label: 'Giant Ammonite', detail: 'Locked in fossil glass vault', badge: 'Locked' },
          { id: 'coin', label: 'Harbour Coin Pouch', detail: '10 cm leather pouch of bronze coins', badge: '10cm' },
          { id: 'mask', label: 'Cedar Forest Mask', detail: 'Carved inland woodland timber', badge: 'Inland' },
        ],
        answerId: 'vase',
      },
      {
        title: 'Hall C: The Silent Alarm',
        briefing: 'A sensor tripped in the Astronomy Room at dusk.',
        clues: [
          'The missing piece has rotating brass rings.',
          'It was displayed on the north table, not hanging from the ceiling.',
          'The telescope lens cap is still sealed.',
        ],
        hint: 'Rotating brass rings + tabletop display.',
        options: [
          { id: 'globe', label: 'Armillary Sphere', detail: 'Tabletop brass orbital rings', badge: 'North Table' },
          { id: 'chandelier', label: 'Star Chandelier', detail: 'Suspended from the vaulted dome', badge: 'Ceiling' },
          { id: 'scope', label: 'Brass Telescope', detail: 'Lens cap still sealed intact', badge: 'Sealed' },
          { id: 'sundial', label: 'Slate Sundial', detail: 'Solid carved stone slab', badge: 'Stone' },
        ],
        answerId: 'globe',
      },
    ],
  },
  the_missing_blueprint: {
    id: 'the_missing_blueprint',
    mechanic: 'grid_logic',
    leadCharacter: 'Engineer Kael',
    locationName: 'Drafting Table',
    cases: [
      {
        title: 'Blueprint 1: Bridge Support Piers',
        briefing: 'Click the 3 exact grid cells where the stone support piers belong on the blueprint.',
        clues: [
          'Pier 1 sits at Column A, Row 2.',
          'Pier 2 is directly two columns East of Pier 1 (Column C, Row 2).',
          'Pier 3 stands at the centre of the bottom row (Column B, Row 4).',
        ],
        hint: 'Select A2, C2, and B4 on the 4×4 drafting grid.',
        gridSize: 4,
        targetCoords: [4, 6, 13],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
      {
        title: 'Blueprint 2: Lighthouse Foundation',
        briefing: 'Mark the 4 corner anchor bolts forming a 2×2 square in the bottom-right quadrant.',
        clues: [
          'All 4 anchors occupy Columns C and D.',
          'All 4 anchors occupy Rows 3 and 4.',
          'No anchors appear in Rows 1 or 2.',
        ],
        hint: 'Select C3, D3, C4, and D4.',
        gridSize: 4,
        targetCoords: [10, 11, 14, 15],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
      {
        title: 'Blueprint 3: Diagonal Skywalk',
        briefing: 'Plot the 4 skylight struts running diagonally from top-left (A1) to bottom-right (D4).',
        clues: [
          'Start at A1 and step one East and one South each time.',
          'Every row and every column contains exactly one strut.',
        ],
        hint: 'Select A1, B2, C3, and D4.',
        gridSize: 4,
        targetCoords: [0, 5, 10, 15],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
    ],
  },
  lighthouse_signals: {
    id: 'lighthouse_signals',
    mechanic: 'cipher',
    leadCharacter: 'Keeper Marina',
    locationName: 'Striped Coastal Lighthouse',
    cases: [
      {
        title: 'Beacon 1: Incoming Schooner',
        briefing: 'Watch the lighthouse lamp sequence and identify which vessel is signalling.',
        cipherRule: 'RED = North Port · GOLD = South Cove · BLUE = Deep Reef',
        clues: ['Count the exact order of the three flashes.', 'Match the 3-colour callsign to the harbour manifest.'],
        hint: 'Watch: GOLD → BLUE → RED.',
        signalPattern: [
          { color: '#FACC15', label: 'GOLD', ms: 650 },
          { color: '#38BDF8', label: 'BLUE', ms: 650 },
          { color: '#EF4444', label: 'RED', ms: 650 },
        ],
        options: [
          { id: 'v1', label: 'SS Coral Dawn', detail: 'Callsign: GOLD · BLUE · RED → North Port' },
          { id: 'v2', label: 'MV Amber Gull', detail: 'Callsign: RED · GOLD · BLUE → South Cove' },
          { id: 'v3', label: 'HMS Tide Crest', detail: 'Callsign: BLUE · GOLD · RED → Deep Reef' },
          { id: 'v4', label: 'SS Sea Star', detail: 'Callsign: GOLD · RED · BLUE → East Quay' },
        ],
        answerId: 'v1',
      },
      {
        title: 'Beacon 2: Foghorn Relay',
        briefing: 'A cargo tug flashes four rapid lantern pulses through the coastal mist.',
        cipherRule: 'GREEN = Safe Cargo · GOLD = Mail · RED = Storm Alert',
        clues: ['Notice which colour repeats twice in the middle.'],
        hint: 'Watch: GREEN → GOLD → GOLD → GREEN.',
        signalPattern: [
          { color: '#22C55E', label: 'GREEN', ms: 580 },
          { color: '#FACC15', label: 'GOLD', ms: 580 },
          { color: '#FACC15', label: 'GOLD', ms: 580 },
          { color: '#22C55E', label: 'GREEN', ms: 580 },
        ],
        options: [
          { id: 't1', label: 'Mail Barge Orion', detail: 'GREEN · GOLD · GOLD · GREEN → Harbour Pier 2' },
          { id: 't2', label: 'Tugboat Brine', detail: 'GREEN · RED · GOLD · GREEN → Drydock' },
          { id: 't3', label: 'Clipper Swift', detail: 'GOLD · GREEN · GREEN · GOLD → Outer Buoy' },
          { id: 't4', label: 'Ferry Horizon', detail: 'GREEN · GOLD · RED · GREEN → Cove Pier' },
        ],
        answerId: 't1',
      },
      {
        title: 'Beacon 3: Midnight Rescue Code',
        briefing: 'Decode the urgent 4-flash signal from the rocky shoals.',
        cipherRule: 'BLUE = Anchor · RED = Assist · GOLD = Clear',
        clues: ['Starts with RED and ends with BLUE.'],
        hint: 'RED → BLUE → RED → BLUE.',
        signalPattern: [
          { color: '#EF4444', label: 'RED', ms: 550 },
          { color: '#38BDF8', label: 'BLUE', ms: 550 },
          { color: '#EF4444', label: 'RED', ms: 550 },
          { color: '#38BDF8', label: 'BLUE', ms: 550 },
        ],
        options: [
          { id: 'r1', label: 'Sloop Driftwood', detail: 'RED · BLUE · RED · BLUE → Needs Tug at Shoal' },
          { id: 'r2', label: 'Cutter Osprey', detail: 'RED · RED · BLUE · BLUE → Anchored Safely' },
          { id: 'r3', label: 'Brigantine Sun', detail: 'BLUE · RED · BLUE · RED → Passing North' },
          { id: 'r4', label: 'Yacht Pearl', detail: 'RED · GOLD · RED · BLUE → Fuel Request' },
        ],
        answerId: 'r1',
      },
    ],
  },
  parcel_detective: {
    id: 'parcel_detective',
    mechanic: 'alibi',
    leadCharacter: 'Postmaster Pip',
    locationName: 'Voxel Post Office',
    cases: [
      {
        title: 'Delivery 1: The Missing Label',
        briefing: 'A wooden crate lost its address tag. Match the parcel to its true recipient!',
        clues: [
          'The parcel rattles softly and weighs less than 1 kg.',
          'Its wax seal is stamped with a musical treble clef.',
          'The baker only ordered heavy sacks of flour today.',
        ],
        hint: 'Light weight + musical wax seal.',
        options: [
          { id: 'a', label: 'Chef Bruno (Bakery)', detail: 'Ordered 15 kg stone-ground flour' },
          { id: 'b', label: 'Lina (Music Shop)', detail: 'Ordered brass harmonica reeds (400 g)' },
          { id: 'c', label: 'Gideon (Blacksmith)', detail: 'Ordered iron horseshoes (8 kg)' },
          { id: 'd', label: 'Priya (Greenhouse)', detail: 'Ordered terracotta pots (5 kg)' },
        ],
        answerId: 'b',
      },
      {
        title: 'Delivery 2: Waterproof Canvas Sack',
        briefing: 'Whose damp parcel arrived by coastal express?',
        clues: [
          'The tag reads: "Keep Cool — Botanical Specimens".',
          'It was shipped from the Coral Lagoon.',
          'The astronomer ordered glass lenses, not plants.',
        ],
        hint: 'Botanical specimens from the lagoon.',
        options: [
          { id: 'a', label: 'Dr. Reef (Aquarium)', detail: 'Requested live kelp fronds from Coral Lagoon' },
          { id: 'b', label: 'Astro Vela (Observatory)', detail: 'Requested polished glass eyepieces' },
          { id: 'c', label: 'Mayor Finch (Town Hall)', detail: 'Requested velvet curtains' },
          { id: 'd', label: 'Toby (Bookshop)', detail: 'Requested vintage atlases' },
        ],
        answerId: 'a',
      },
      {
        title: 'Delivery 3: Fragile Hexagonal Box',
        briefing: 'Only one villager ordered a fragile six-sided package.',
        clues: [
          'Smells faintly of beeswax and lavender.',
          'Marked "Handle Upright — Glass Jar Inside".',
          'Not destined for the pottery studio.',
        ],
        hint: 'Beeswax + glass jar.',
        options: [
          { id: 'a', label: 'Maya (Apiary Café)', detail: 'Ordered hexagon glass honey jars' },
          { id: 'b', label: 'Kofi (Pottery Kiln)', detail: 'Ordered raw stoneware clay' },
          { id: 'c', label: 'Zara (Tailor)', detail: 'Ordered woven linen bolts' },
          { id: 'd', label: 'Leo (Toymaker)', detail: 'Ordered wooden axles' },
        ],
        answerId: 'a',
      },
    ],
  },
  starship_manifest: {
    id: 'starship_manifest',
    mechanic: 'alibi',
    leadCharacter: 'Captain Nova',
    locationName: 'Starship Bridge Deck',
    cases: [
      {
        title: 'Deck Audit 1: Cabin Overflow',
        briefing: 'Spot the single falsified passenger record on Starship Vega.',
        clues: [
          'Deck 1 cabins are numbered 101–110 only.',
          'All botanists travel on Deck 2 near the Hydroponics Bay.',
          'Every crew ID begins with VG-.',
        ],
        hint: 'Check cabin numbers and deck rules carefully!',
        options: [
          { id: 'p1', label: 'VG-04 · Dr. Lin', detail: 'Botanist · Deck 2 · Cabin 204', badge: 'Deck 2' },
          { id: 'p2', label: 'VG-11 · Pilot Jax', detail: 'Navigator · Deck 1 · Cabin 108', badge: 'Deck 1' },
          { id: 'p3', label: 'VG-19 · Mara Sol', detail: 'Geologist · Deck 1 · Cabin 114', badge: 'Cabin 114' },
          { id: 'p4', label: 'VG-22 · Eng. Kora', detail: 'Mechanic · Deck 3 · Cabin 302', badge: 'Deck 3' },
        ],
        answerId: 'p3',
      },
      {
        title: 'Deck Audit 2: Oxygen Permit Check',
        briefing: 'One passenger log breaks starship launch safety policy.',
        clues: [
          'Shuttle Bay passes expire at 18:00 prior to launch.',
          'Pets are only allowed in Bio-Cabins (Deck 2).',
          'Luggage cannot exceed 25 kg per traveller.',
        ],
        hint: 'Check luggage weight and deck rules.',
        options: [
          { id: 'p1', label: 'Tariq · Astronomer', detail: 'Deck 1 · 18 kg luggage · Pass 17:30', badge: '18 kg' },
          { id: 'p2', label: 'Sora · Med Tech', detail: 'Deck 2 · 20 kg luggage · Cat in Bio-Cabin', badge: 'Bio-Cabin' },
          { id: 'p3', label: 'Remo · Trader', detail: 'Deck 3 · 31 kg luggage · Pass 17:45', badge: '31 kg' },
          { id: 'p4', label: 'Yuki · Comms', detail: 'Deck 1 · 14 kg luggage · Pass 16:50', badge: '14 kg' },
        ],
        answerId: 'p3',
      },
      {
        title: 'Deck Audit 3: Cryo-Pod Code',
        briefing: 'Find the impossible boarding entry before hyperspace jump.',
        clues: [
          'Odd-numbered pods are on Port Side; Even pods are on Starboard.',
          'No visitor boarded after Airlock Seal at 21:00.',
        ],
        hint: 'Check odd/even pod side matching.',
        options: [
          { id: 'p1', label: 'Pod 08 · Starboard', detail: 'Boarded 20:15 · Verified', badge: 'Even · Stbd' },
          { id: 'p2', label: 'Pod 13 · Port', detail: 'Boarded 20:40 · Verified', badge: 'Odd · Port' },
          { id: 'p3', label: 'Pod 17 · Starboard', detail: 'Boarded 20:55 · Unverified', badge: 'Odd · Stbd' },
          { id: 'p4', label: 'Pod 24 · Starboard', detail: 'Boarded 19:50 · Verified', badge: 'Even · Stbd' },
        ],
        answerId: 'p3',
      },
    ],
  },
  the_secret_garden_case: {
    id: 'the_secret_garden_case',
    mechanic: 'alibi',
    leadCharacter: 'Botanist Fern',
    locationName: 'Walled Voxel Conservatory',
    cases: [
      {
        title: 'Plot 1: The Vanished Moonflower',
        briefing: 'Who transplanted the rare Moonflower out of the north greenhouse?',
        clues: [
          'Blue clay mud was left beside the empty terracotta pot.',
          'Blue clay is only found near the lily pond.',
          'A brass watering can was left beside the pond.',
        ],
        hint: 'Who worked near the lily pond with a brass watering can?',
        options: [
          { id: 'a', label: 'Rowan (Pruner)', detail: 'Trimmed dry lavender on the gravel terrace.' },
          { id: 'b', label: 'Clover (Pond Keeper)', detail: 'Filled the brass watering can by the blue-clay lily pond.' },
          { id: 'c', label: 'Bram (Beekeeper)', detail: 'Checked hives on the sunlit southern meadow.' },
          { id: 'd', label: 'Iris (Seed Archivist)', detail: 'Sorted dry packets inside the timber shed.' },
        ],
        answerId: 'b',
      },
      {
        title: 'Plot 2: Midnight Nibbles',
        briefing: 'Which garden creature nibbled the crisp voxel carrots at dawn?',
        clues: [
          'The fence gap is only 12 cm wide.',
          'The visitor left no feathers and hopped cleanly over the mud border.',
        ],
        hint: 'Fits through 12 cm + hops + no feathers.',
        options: [
          { id: 'a', label: 'Spotted Deer', detail: 'Too tall and wide for a 12 cm gap' },
          { id: 'b', label: 'Barn Owl', detail: 'Leaves soft feathers and hunts mice' },
          { id: 'c', label: 'Meadow Rabbit', detail: 'Small, hops cleanly, loves carrots' },
          { id: 'd', label: 'Pond Turtle', detail: 'Crawls low and leaves drag trails in mud' },
        ],
        answerId: 'c',
      },
      {
        title: 'Plot 3: The Wilted Orchid',
        briefing: 'Why did the tropical orchid droop overnight?',
        clues: [
          'Soil moisture meter reads 65% (ideal).',
          'Roof skylight latch was left wide open during a 4°C frost.',
        ],
        hint: 'Moisture is fine—check temperature!',
        options: [
          { id: 'a', label: 'Overwatering', detail: 'Moisture is right in the healthy zone' },
          { id: 'b', label: 'Cold Frost Draft', detail: 'Open skylight let 4°C night air chill the tropical plant' },
          { id: 'c', label: 'Too Much Sun', detail: 'Damage happened overnight in darkness' },
          { id: 'd', label: 'Dry Soil', detail: 'Meter confirms 65% dampness' },
        ],
        answerId: 'b',
      },
    ],
  },
  portrait_switch: {
    id: 'portrait_switch',
    mechanic: 'visual_diff',
    leadCharacter: 'Restorer Clara',
    locationName: 'Royal Portrait Gallery',
    cases: [
      {
        title: 'Portrait 1: The Pixel Monarch',
        briefing: 'Compare the Archive Portrait (left) with the Gallery Portrait (right) and click the single altered block!',
        clues: ['Inspect the crown gems and royal collar block by block.'],
        hint: 'Check Row 1, Column 3 on the right-hand canvas.',
        gridSize: 4,
        basePalette: [
          '#312E81', '#FACC15', '#FACC15', '#312E81',
          '#312E81', '#FDE68A', '#FDE68A', '#312E81',
          '#1E293B', '#EF4444', '#EF4444', '#1E293B',
          '#1E293B', '#38BDF8', '#38BDF8', '#1E293B',
        ],
        alteredIndex: 2,
        alteredColor: '#EC4899',
        diffCaption: 'Crown jewel swapped from gold to pink!',
      },
      {
        title: 'Portrait 2: The Sea Captain',
        briefing: 'A forger painted over one block on the Sea Captain’s jacket. Tap the forged tile on the right.',
        clues: ['Look closely at the bottom half of the uniform.'],
        hint: 'Check Row 3, Column 2.',
        gridSize: 4,
        basePalette: [
          '#0C4A6E', '#0F172A', '#0F172A', '#0C4A6E',
          '#0C4A6E', '#FDBA74', '#FDBA74', '#0C4A6E',
          '#0284C7', '#1D4ED8', '#FACC15', '#0284C7',
          '#0284C7', '#1D4ED8', '#1D4ED8', '#0284C7',
        ],
        alteredIndex: 9,
        alteredColor: '#22C55E',
        diffCaption: 'Emerald patch replaced navy wool!',
      },
      {
        title: 'Portrait 3: The Meadow Botanist',
        briefing: 'Spot the single subtly recoloured block in the botanist’s floral portrait.',
        clues: ['Scan the right border and blossom cluster carefully.'],
        hint: 'Check Row 4, Column 4.',
        gridSize: 4,
        basePalette: [
          '#064E3B', '#22C55E', '#22C55E', '#064E3B',
          '#22C55E', '#FEF3C7', '#FEF3C7', '#22C55E',
          '#16A34A', '#F97316', '#F97316', '#16A34A',
          '#14532D', '#D97706', '#D97706', '#14532D',
        ],
        alteredIndex: 15,
        alteredColor: '#38BDF8',
        diffCaption: 'Hidden blue tile tucked into the lower-right corner!',
      },
    ],
  },
  the_broken_compass: {
    id: 'the_broken_compass',
    mechanic: 'grid_logic',
    leadCharacter: 'Navigator Tamsin',
    locationName: 'Harbour Chart Room',
    cases: [
      {
        title: 'Bearing 1: Harbour Beacon',
        briefing: 'The compass needle is inverted (points South instead of North!). Mark the true Lighthouse cell.',
        clues: [
          'Start at the Boat in B2.',
          'Sail 2 squares TRUE EAST (toward D).',
          'Then sail 1 square TRUE NORTH (upward to Row 1).',
        ],
        hint: 'From B2 → D2 → D1. Click D1!',
        gridSize: 4,
        targetCoords: [3],
        axisLabels: { rows: ['1 (N)', '2', '3', '4 (S)'], cols: ['A (W)', 'B', 'C', 'D (E)'] },
      },
      {
        title: 'Bearing 2: Twin Reef Buoys',
        briefing: 'Mark BOTH hidden reef buoys on the chart using true compass bearings.',
        clues: [
          'Buoy 1 is directly West of C3 by 2 squares.',
          'Buoy 2 is directly South of C1 by 3 squares.',
        ],
        hint: 'Select A3 and C4.',
        gridSize: 4,
        targetCoords: [8, 14],
        axisLabels: { rows: ['1 (N)', '2', '3', '4 (S)'], cols: ['A (W)', 'B', 'C', 'D (E)'] },
      },
      {
        title: 'Bearing 3: Safe Channel Corridor',
        briefing: 'Plot the 3 safe buoy cells leading from A4 heading diagonally Northeast.',
        clues: [
          'First buoy sits at A4.',
          'Step 1 East + 1 North for Buoy 2, and again for Buoy 3.',
        ],
        hint: 'Select A4, B3, and C2.',
        gridSize: 4,
        targetCoords: [12, 9, 6],
        axisLabels: { rows: ['1 (N)', '2', '3', '4 (S)'], cols: ['A (W)', 'B', 'C', 'D (E)'] },
      },
    ],
  },
  library_of_clues: {
    id: 'library_of_clues',
    mechanic: 'alibi',
    leadCharacter: 'Librarian Sterling',
    locationName: 'Timber Grand Library',
    cases: [
      {
        title: 'Catalog 1: The Missing Atlas',
        briefing: 'Use the checkout register to pinpoint which book belongs in the empty slot 402-B.',
        clues: [
          'Shelf 400 holds Geography & Maps only.',
          'The missing volume has a crimson spine and gold corners.',
          'Volumes in 402 are published after 1990.',
        ],
        hint: 'Geography + crimson spine + after 1990.',
        options: [
          { id: 'b1', label: 'Atlas of Northern Isles (2008)', detail: 'Geography · Crimson leather · Gold trim' },
          { id: 'b2', label: 'Star Charts of 1974', detail: 'Astronomy · Navy cloth · 1974' },
          { id: 'b3', label: 'World Rivers (1982)', detail: 'Geography · Crimson cloth · 1982' },
          { id: 'b4', label: 'Botanical Sketchbook (2015)', detail: 'Botany · Emerald linen · 2015' },
        ],
        answerId: 'b1',
      },
      {
        title: 'Catalog 2: The Bookmark Trail',
        briefing: 'A pressed maple leaf bookmark points to one missing storybook.',
        clues: [
          'The author’s surname starts with M.',
          'It was borrowed by someone sitting at Reading Table 3.',
          'Only Fiction books have blue call stickers.',
        ],
        hint: 'Surname M + Blue Fiction sticker.',
        options: [
          { id: 'b1', label: 'Autumn Woods — R. Mercer', detail: 'Blue Fiction sticker · Table 3 slip' },
          { id: 'b2', label: 'Bridge Design — A. Mercer', detail: 'Green Science sticker · Table 1 slip' },
          { id: 'b3', label: 'Cloud Tales — H. Vance', detail: 'Blue Fiction sticker · Table 3 slip' },
          { id: 'b4', label: 'Maple Recipes — L. Moss', detail: 'Yellow Cooking sticker · Table 2 slip' },
        ],
        answerId: 'b1',
      },
      {
        title: 'Catalog 3: The Locked Folio',
        briefing: 'Which key opens the Rare Manuscript Alcove?',
        clues: [
          'The key is stamped with an even prime number.',
          'Its bow is shaped like an owl, not a lantern.',
        ],
        hint: '2 is the ONLY even prime number!',
        options: [
          { id: 'k1', label: 'Key #2 · Brass Owl', detail: 'Stamped 2 · Owl emblem' },
          { id: 'k2', label: 'Key #4 · Brass Owl', detail: 'Stamped 4 · Owl emblem' },
          { id: 'k3', label: 'Key #2 · Iron Lantern', detail: 'Stamped 2 · Lantern emblem' },
          { id: 'k4', label: 'Key #7 · Brass Owl', detail: 'Stamped 7 · Owl emblem' },
        ],
        answerId: 'k1',
      },
    ],
  },
  the_silent_orchestra: {
    id: 'the_silent_orchestra',
    mechanic: 'cipher',
    leadCharacter: 'Maestro Bell',
    locationName: 'Concert Hall Stage',
    cases: [
      {
        title: 'Rehearsal 1: Missing Percussion',
        briefing: 'The quartet should play 4 instruments (Strings, Brass, Woodwind, Percussion), yet only 3 tones sound!',
        cipherRule: 'Active sections lit on stage: Violin (Gold) · Flute (Sky) · Trumpet (Orange)',
        clues: ['Count which orchestra family is completely silent.'],
        hint: 'Strings, Woodwind, and Brass all played—who is missing?',
        signalPattern: [
          { color: '#FACC15', label: 'VIOLIN', ms: 600 },
          { color: '#38BDF8', label: 'FLUTE', ms: 600 },
          { color: '#F97316', label: 'TRUMPET', ms: 600 },
        ],
        options: [
          { id: 'timpani', label: 'Timpani Drum (Percussion)', detail: 'Percussion section was completely silent!' },
          { id: 'cello', label: 'Cello (Strings)', detail: 'Strings were already playing' },
          { id: 'clarinet', label: 'Clarinet (Woodwind)', detail: 'Woodwinds were heard clearly' },
          { id: 'horn', label: 'French Horn (Brass)', detail: 'Brass already sounded' },
        ],
        answerId: 'timpani',
      },
      {
        title: 'Rehearsal 2: The Missing Low Note',
        briefing: 'The C-Major chord needs C, E, and G. Watch which two notes light up and pick the missing note!',
        cipherRule: 'Chord requires: C + E + G',
        clues: ['Only C and G flashed on the stage risers.'],
        hint: 'Between C and G sits the major third: E.',
        signalPattern: [
          { color: '#EF4444', label: 'C', ms: 700 },
          { color: '#22C55E', label: 'G', ms: 700 },
        ],
        options: [
          { id: 'e', label: 'Note E (Marimba)', detail: 'Completes C – E – G triad' },
          { id: 'c', label: 'Note C (Viola)', detail: 'Already sounding' },
          { id: 'g', label: 'Note G (Harp)', detail: 'Already sounding' },
          { id: 'b', label: 'Note B (Oboe)', detail: 'Creates a seventh, not the missing third' },
        ],
        answerId: 'e',
      },
      {
        title: 'Rehearsal 3: Seating Gap',
        briefing: 'Front row seats hold Violins, middle row holds Woodwinds, back row holds Brass.',
        cipherRule: 'Signals heard: Front Row + Back Row only.',
        clues: ['The middle row stayed completely dark during the encore.'],
        hint: 'Which instrument sits in the middle Woodwind row?',
        signalPattern: [
          { color: '#FACC15', label: 'FRONT', ms: 650 },
          { color: '#F97316', label: 'BACK', ms: 650 },
        ],
        options: [
          { id: 'oboe', label: 'Oboe (Woodwind)', detail: 'Sits in the silent middle row' },
          { id: 'violin', label: 'First Violin', detail: 'Played in the front row' },
          { id: 'trombone', label: 'Trombone', detail: 'Played in the back row' },
          { id: 'tuba', label: 'Tuba', detail: 'Played in the back row' },
        ],
        answerId: 'oboe',
      },
    ],
  },
  the_lost_recipe: {
    id: 'the_lost_recipe',
    mechanic: 'alibi',
    leadCharacter: 'Baker Brioche',
    locationName: 'Voxel Bakery Kitchen',
    cases: [
      {
        title: 'Batch 1: The Golden Tart',
        briefing: 'One missing ingredient gives the tart its citrus aroma and bright yellow glaze.',
        clues: [
          'The pantry already has flour, butter, and sugar on the counter.',
          'The tasting note says: "Zesty, sour-sweet, bright yellow".',
        ],
        hint: 'Zesty yellow citrus fruit!',
        options: [
          { id: 'lemon', label: 'Fresh Lemon Zest', detail: 'Bright yellow, tangy citrus aroma' },
          { id: 'cocoa', label: 'Dark Cocoa Powder', detail: 'Rich brown and earthy' },
          { id: 'garlic', label: 'Roasted Garlic', detail: 'Savoury, not for sweet tarts' },
          { id: 'mint', label: 'Green Mint Leaves', detail: 'Cool green herb' },
        ],
        answerId: 'lemon',
      },
      {
        title: 'Batch 2: The Rising Loaf',
        briefing: 'The sourdough bread stayed completely flat! Which step or ingredient was skipped?',
        clues: [
          'Flour, warm water, and salt were all mixed properly.',
          'No tiny air bubbles formed during the 2-hour rise.',
        ],
        hint: 'What living ingredient creates bubbles to make bread rise?',
        options: [
          { id: 'yeast', label: 'Active Baker’s Yeast', detail: 'Produces CO₂ bubbles so dough rises' },
          { id: 'salt', label: 'Sea Salt', detail: 'Already measured into the bowl' },
          { id: 'sesame', label: 'Sesame Seeds', detail: 'Topping only, does not lift dough' },
          { id: 'olive', label: 'Olive Oil', detail: 'Adds richness but not fermentation' },
        ],
        answerId: 'yeast',
      },
      {
        title: 'Batch 3: Spiced Autumn Soup',
        briefing: 'Identify the final warming spice from the chef’s torn note.',
        clues: [
          'Grows as curled bark sticks, never green leaves.',
          'Pairs naturally with roasted pumpkin and nutmeg.',
        ],
        hint: 'Curled sweet bark sticks!',
        options: [
          { id: 'cinnamon', label: 'Cinnamon Quill', detail: 'Curled aromatic tree bark' },
          { id: 'basil', label: 'Sweet Basil', detail: 'Fresh green Mediterranean leaf' },
          { id: 'parsley', label: 'Curly Parsley', detail: 'Mild green garnish herb' },
          { id: 'chive', label: 'Garden Chives', detail: 'Onion-like green stems' },
        ],
        answerId: 'cinnamon',
      },
    ],
  },
  midnight_at_the_museum: {
    id: 'midnight_at_the_museum',
    mechanic: 'visual_diff',
    leadCharacter: 'Night Guard Theo',
    locationName: 'Moonlit Exhibition Hall',
    cases: [
      {
        title: 'Wing 1: Dusk vs Midnight',
        briefing: 'Compare the Dusk floorplan (left) with the Midnight scan (right) and tap the moved exhibit!',
        clues: ['One bright amber fossil case moved color/position overnight.'],
        hint: 'Check Row 2, Column 3 on the right grid.',
        gridSize: 4,
        basePalette: [
          '#334155', '#475569', '#475569', '#334155',
          '#475569', '#38BDF8', '#F59E0B', '#475569',
          '#475569', '#10B981', '#A855F7', '#475569',
          '#334155', '#475569', '#475569', '#334155',
        ],
        alteredIndex: 6,
        alteredColor: '#EF4444',
        diffCaption: 'Amber display case shifted to ruby alert!',
      },
      {
        title: 'Wing 2: The Pharaoh Vault',
        briefing: 'Find the single golden pedestal tile that changed after midnight.',
        clues: ['Check the outer ring of sandstone plinths.'],
        hint: 'Check Row 4, Column 2.',
        gridSize: 4,
        basePalette: [
          '#78350F', '#D97706', '#D97706', '#78350F',
          '#D97706', '#FACC15', '#FACC15', '#D97706',
          '#D97706', '#FACC15', '#FACC15', '#D97706',
          '#78350F', '#D97706', '#D97706', '#78350F',
        ],
        alteredIndex: 13,
        alteredColor: '#06B6D4',
        diffCaption: 'Turquoise relic appeared on the southern plinth!',
      },
      {
        title: 'Wing 3: Gem Rotunda',
        briefing: 'One jewel box swapped colours during the night shift—click it on the right.',
        clues: ['Inspect the first column top-to-bottom.'],
        hint: 'Check Row 3, Column 1.',
        gridSize: 4,
        basePalette: [
          '#1E1B4B', '#6366F1', '#6366F1', '#1E1B4B',
          '#6366F1', '#EC4899', '#38BDF8', '#6366F1',
          '#6366F1', '#22C55E', '#FACC15', '#6366F1',
          '#1E1B4B', '#6366F1', '#6366F1', '#1E1B4B',
        ],
        alteredIndex: 8,
        alteredColor: '#F97316',
        diffCaption: 'Orange topaz swapped onto the west column!',
      },
    ],
  },
  the_unfinished_map: {
    id: 'the_unfinished_map',
    mechanic: 'grid_logic',
    leadCharacter: 'Cartographer Ivy',
    locationName: 'Temple Survey Desk',
    cases: [
      {
        title: 'Sector 1: River Delta',
        briefing: 'Mark the 3 river tiles running straight down Column B from Row 1 to Row 3.',
        clues: ['The river enters at B1 and flows due South through B2 and B3.'],
        hint: 'Select B1, B2, and B3.',
        gridSize: 4,
        targetCoords: [1, 5, 9],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
      {
        title: 'Sector 2: Twin Volcano Peaks',
        briefing: 'Pinpoint the two volcanic peaks on opposite corners of the island map.',
        clues: ['Peak North sits at D1.', 'Peak South sits at A4.'],
        hint: 'Select D1 and A4.',
        gridSize: 4,
        targetCoords: [3, 12],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
      {
        title: 'Sector 3: Timber Bridge Crossing',
        briefing: 'Plot the 3 horizontal bridge planks crossing Row 3 from Column B to Column D.',
        clues: ['Starts at B3, spans C3, and anchors at D3.'],
        hint: 'Select B3, C3, and D3.',
        gridSize: 4,
        targetCoords: [9, 10, 11],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
    ],
  },
  signal_station: {
    id: 'signal_station',
    mechanic: 'cipher',
    leadCharacter: 'Operator Vega',
    locationName: 'Mountain Radio Tower',
    cases: [
      {
        title: 'Broadcast 1: Weather Relay',
        briefing: 'Isolate the authentic transmission—real relays always start with 01 and end with 09.',
        cipherRule: 'Valid header: 01 · Valid footer: 09 · Even middle code',
        clues: ['Ignore static bursts starting with 07 or odd middle values.'],
        hint: 'Check 01 – 04 – 09.',
        signalPattern: [
          { color: '#06B6D4', label: '01', ms: 600 },
          { color: '#22C55E', label: '04', ms: 600 },
          { color: '#FACC15', label: '09', ms: 600 },
        ],
        options: [
          { id: 's1', label: '01-04-09 · Clear Skies', detail: 'Header 01, even middle 04, footer 09' },
          { id: 's2', label: '01-05-09 · High Fog', detail: 'Odd middle code 05' },
          { id: 's3', label: '07-04-09 · Static Burst', detail: 'Invalid header 07' },
          { id: 's4', label: '01-04-03 · Echo Noise', detail: 'Invalid footer 03' },
        ],
        answerId: 's1',
      },
      {
        title: 'Broadcast 2: Satellite Ping',
        briefing: 'The orbital beacon doubles each frequency step.',
        cipherRule: 'Rule: Each pulse doubles the previous number (×2).',
        clues: ['Watch 3 → 6 → 12 → ?'],
        hint: '12 × 2 = 24.',
        signalPattern: [
          { color: '#6366F1', label: '3', ms: 580 },
          { color: '#38BDF8', label: '6', ms: 580 },
          { color: '#EC4899', label: '12', ms: 580 },
        ],
        options: [
          { id: 'f24', label: '24 MHz · Relay Alpha', detail: 'Follows ×2 doubling rule' },
          { id: 'f18', label: '18 MHz · Relay Beta', detail: 'Adds 6 instead of doubling' },
          { id: 'f15', label: '15 MHz · Relay Gamma', detail: 'Adds 3 only' },
          { id: 'f30', label: '30 MHz · Relay Delta', detail: 'Exceeds doubling' },
        ],
        answerId: 'f24',
      },
      {
        title: 'Broadcast 3: Checksum Lock',
        briefing: 'Authentic messages have digits that sum to exactly 15.',
        cipherRule: 'Checksum Rule: Digit Sum = 15',
        clues: ['Add the three digits of each transmission.'],
        hint: '4 + 5 + 6 = 15!',
        signalPattern: [
          { color: '#F59E0B', label: 'SUM', ms: 650 },
          { color: '#10B981', label: '= 15', ms: 650 },
        ],
        options: [
          { id: 'c1', label: 'Code 4-5-6', detail: '4 + 5 + 6 = 15 (Valid checksum)' },
          { id: 'c2', label: 'Code 3-4-5', detail: 'Sum = 12' },
          { id: 'c3', label: 'Code 5-6-7', detail: 'Sum = 18' },
          { id: 'c4', label: 'Code 2-8-3', detail: 'Sum = 13' },
        ],
        answerId: 'c1',
      },
    ],
  },
  curious_footprints: {
    id: 'curious_footprints',
    mechanic: 'alibi',
    leadCharacter: 'Ranger Oak',
    locationName: 'Emerald Forest Trail',
    cases: [
      {
        title: 'Track 1: Muddy Riverbank',
        briefing: 'Identify which woodland creature left three-toed webbed prints beside the stream.',
        clues: ['Webbing connects three forward toes.', 'Tracks lead directly into shallow water.'],
        hint: 'Webbed feet + aquatic bird.',
        options: [
          { id: 'duck', label: 'Mallard Duck', detail: 'Three forward toes joined by swimming webs' },
          { id: 'fox', label: 'Red Fox', detail: 'Four padded toes with claw marks' },
          { id: 'deer', label: 'Fallow Deer', detail: 'Split two-part cloven hooves' },
          { id: 'squirrel', label: 'Red Squirrel', detail: 'Five slender climbing toes' },
        ],
        answerId: 'duck',
      },
      {
        title: 'Track 2: Snowy Ridge',
        briefing: 'Deep paired heart-shaped hoof prints cross the pine clearing.',
        clues: ['Two symmetrical curved halves per print.', 'No claw marks and long stride.'],
        hint: 'Cloven hoof prints!',
        options: [
          { id: 'deer', label: 'Woodland Stag', detail: 'Distinctive two-part cloven hooves' },
          { id: 'bear', label: 'Forest Bear', detail: 'Wide five-toed padded paws' },
          { id: 'owl', label: 'Snowy Owl', detail: 'Two toes forward, two back' },
          { id: 'otter', label: 'River Otter', detail: 'Five webbed toes with tail drag' },
        ],
        answerId: 'deer',
      },
      {
        title: 'Track 3: Sandy Dune',
        briefing: 'Tiny zigzag pairs of prints with a fine continuous line down the centre.',
        clues: ['A long slender tail brushed the sand between tiny clawed feet.'],
        hint: 'Tiny desert reptile with a dragging tail!',
        options: [
          { id: 'lizard', label: 'Sand Gecko', detail: 'Spread toes with a central tail drag line' },
          { id: 'camel', label: 'Caravan Camel', detail: 'Large round two-toed cushions' },
          { id: 'hawk', label: 'Desert Hawk', detail: 'Lands cleanly without tail drag' },
          { id: 'beetle', label: 'Dune Beetle', detail: 'Six tiny dotted pinpricks, no tail' },
        ],
        answerId: 'lizard',
      },
    ],
  },
  the_room_of_mirrors: {
    id: 'the_room_of_mirrors',
    mechanic: 'visual_diff',
    leadCharacter: 'Optician Lyra',
    locationName: 'Hall of Voxel Mirrors',
    cases: [
      {
        title: 'Mirror 1: Reflected Mosaic',
        briefing: 'The right mirror should match the left chamber exactly—tap the single impossible tile!',
        clues: ['Scan the glowing cyan centre tiles carefully.'],
        hint: 'Look at Row 2, Column 2 on the right mirror.',
        gridSize: 4,
        basePalette: [
          '#1E293B', '#38BDF8', '#38BDF8', '#1E293B',
          '#38BDF8', '#FACC15', '#FACC15', '#38BDF8',
          '#38BDF8', '#A855F7', '#A855F7', '#38BDF8',
          '#1E293B', '#38BDF8', '#38BDF8', '#1E293B',
        ],
        alteredIndex: 5,
        alteredColor: '#EF4444',
        diffCaption: 'Red crystal appeared where gold should reflect!',
      },
      {
        title: 'Mirror 2: Candlelight Chamber',
        briefing: 'One reflection flickered to the wrong colour. Spot the anomaly on the right.',
        clues: ['Check the top border lanterns.'],
        hint: 'Look at Row 1, Column 4.',
        gridSize: 4,
        basePalette: [
          '#F59E0B', '#312E81', '#312E81', '#F59E0B',
          '#312E81', '#6366F1', '#6366F1', '#312E81',
          '#312E81', '#6366F1', '#6366F1', '#312E81',
          '#F59E0B', '#312E81', '#312E81', '#F59E0B',
        ],
        alteredIndex: 3,
        alteredColor: '#22C55E',
        diffCaption: 'Green lantern broke the four-corner amber reflection!',
      },
      {
        title: 'Mirror 3: Prism Corridor',
        briefing: 'Catch the single mismatched prism block inside the mirror.',
        clues: ['Check Row 3 across the middle.'],
        hint: 'Look at Row 3, Column 3.',
        gridSize: 4,
        basePalette: [
          '#0F172A', '#EC4899', '#EC4899', '#0F172A',
          '#06B6D4', '#F8FAFC', '#F8FAFC', '#06B6D4',
          '#06B6D4', '#F8FAFC', '#F8FAFC', '#06B6D4',
          '#0F172A', '#EC4899', '#EC4899', '#0F172A',
        ],
        alteredIndex: 10,
        alteredColor: '#F59E0B',
        diffCaption: 'Amber prism broke the white diamond core!',
      },
    ],
  },
  the_astronomers_notebook: {
    id: 'the_astronomers_notebook',
    mechanic: 'grid_logic',
    leadCharacter: 'Astronomer Galileo',
    locationName: 'Starlight Dome',
    cases: [
      {
        title: 'Chart 1: Orion Belt Trio',
        briefing: 'Plot the 3 stars of the Belt running horizontally across Row 2 (B2, C2, D2).',
        clues: ['All three stars shine in Row 2.', 'Column A stays dark empty space.'],
        hint: 'Select B2, C2, and D2.',
        gridSize: 4,
        targetCoords: [5, 6, 7],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
      {
        title: 'Chart 2: Southern Cross',
        briefing: 'Light the 4 stars forming a diamond around the centre (B1, A2, C2, B3).',
        clues: ['Top star at B1, bottom star at B3.', 'Left star at A2, right star at C2.'],
        hint: 'Select B1, A2, C2, and B3.',
        gridSize: 4,
        targetCoords: [1, 4, 6, 9],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
      {
        title: 'Chart 3: Comet Tail Arc',
        briefing: 'Trace the comet head at A1 and its two trailing sparks at B2 and C2.',
        clues: ['Head shines at A1.', 'Twin dust sparks glow at B2 and C2.'],
        hint: 'Select A1, B2, and C2.',
        gridSize: 4,
        targetCoords: [0, 5, 6],
        axisLabels: { rows: ['1', '2', '3', '4'], cols: ['A', 'B', 'C', 'D'] },
      },
    ],
  },
  the_vanishing_colours: {
    id: 'the_vanishing_colours',
    mechanic: 'colour_code',
    leadCharacter: 'Painter Chroma',
    locationName: 'Pigment Atelier',
    cases: [
      {
        title: 'Palette Vault 1',
        briefing: 'Deduce the hidden 3-colour pigment code! Exact matches glow green; right colour in wrong slot glows amber.',
        clues: ['Pick 3 colours and press Test Code to get Mastermind feedback.', 'No duplicate colours in Case 1.'],
        hint: 'Watch the Exact vs Misplaced count after each test!',
        secretCode: ['red', 'sky', 'gold'],
        paletteColors: [
          { id: 'red', name: 'Ruby', hex: '#EF4444' },
          { id: 'sky', name: 'Azure', hex: '#38BDF8' },
          { id: 'gold', name: 'Ochre', hex: '#FACC15' },
          { id: 'leaf', name: 'Emerald', hex: '#22C55E' },
        ],
      },
      {
        title: 'Palette Vault 2',
        briefing: 'Crack the 3-block stolen glaze sequence from 5 studio pigments.',
        clues: ['Use elimination to narrow down which 3 pigments belong in the vault.'],
        hint: 'Try 3 distinct colours first, then swap positions based on Misplaced counts.',
        secretCode: ['violet', 'leaf', 'sky'],
        paletteColors: [
          { id: 'red', name: 'Ruby', hex: '#EF4444' },
          { id: 'sky', name: 'Azure', hex: '#38BDF8' },
          { id: 'gold', name: 'Ochre', hex: '#FACC15' },
          { id: 'leaf', name: 'Emerald', hex: '#22C55E' },
          { id: 'violet', name: 'Amethyst', hex: '#A855F7' },
        ],
      },
    ],
  },
};
