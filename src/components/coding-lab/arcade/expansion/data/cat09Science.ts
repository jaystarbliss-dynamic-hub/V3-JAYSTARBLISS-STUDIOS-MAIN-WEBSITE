/**
 * Category 9: Science and Discovery (Games 161..180)
 * 20 bespoke interactive science lab games across 4 mechanics:
 *  - 'circuit_grid': rotatable voxel wire pipes with live BFS power-flow solver
 *  - 'dial_lab': interactive canvas wave / colour-reaction / climate / crystal / energy slider simulator
 *  - 'dna_helix': live A-T / C-G complementary base-pair helix builder
 *  - 'discovery_lab': interactive scientific ordering, anatomy, orbit, cycle & lab specimen challenges
 */

export type ScienceMechanic = 'circuit_grid' | 'dial_lab' | 'dna_helix' | 'discovery_lab';

export interface CircuitTile {
  r: number;
  c: number;
  kind: 'straight' | 'corner' | 'source' | 'bulb' | 'empty';
  rot: number; // 0, 1, 2, 3 (×90°)
}

export interface DialTrial {
  title: string;
  goalText: string;
  paramA: { label: string; min: number; max: number; target: number; tol: number; unit: string };
  paramB: { label: string; min: number; max: number; target: number; tol: number; unit: string };
  visualMode: 'wave' | 'color' | 'meter';
}

export interface DiscoveryStage {
  prompt: string;
  diagramTag: string;
  options: string[];
  answerIndex: number;
  fact: string;
}

export interface ScienceGameSpec {
  id: string;
  mechanic: ScienceMechanic;
  labName: string;
  circuitBoards?: Array<{ title: string; tiles: CircuitTile[] }>;
  dialTrials?: DialTrial[];
  dnaStrands?: string[]; // e.g. 'ATCGTA'
  discoveryStages?: DiscoveryStage[];
}

export const SCIENCE_GAME_SPECS: Record<string, ScienceGameSpec> = {
  cell_explorer: {
    id: 'cell_explorer',
    mechanic: 'discovery_lab',
    labName: 'Microbiology Cell Lab',
    discoveryStages: [
      { prompt: 'Which organelle is the "control centre" holding the cell’s DNA instructions?', diagramTag: 'CELL NUCLEUS SCAN', options: ['Nucleus', 'Cell Wall', 'Vacuole', 'Ribosome'], answerIndex: 0, fact: 'The Nucleus safeguards DNA and directs cell activity.' },
      { prompt: 'Which organelle converts nutrients into usable cellular energy (ATP)?', diagramTag: 'ENERGY ORGANELLE', options: ['Mitochondria', 'Golgi Body', 'Membrane', 'Cytoplasm'], answerIndex: 0, fact: 'Mitochondria are the cell’s powerhouses.' },
      { prompt: 'Which green organelle lets PLANT cells capture sunlight for photosynthesis?', diagramTag: 'PLANT CELL ONLY', options: ['Chloroplast', 'Lysosome', 'Flagellum', 'Centriole'], answerIndex: 0, fact: 'Chloroplasts contain green chlorophyll to turn sunlight into glucose.' },
      { prompt: 'Which thin boundary controls what enters and leaves every living cell?', diagramTag: 'OUTER BOUNDARY', options: ['Cell Membrane', 'Nucleolus', 'Mitochondrion', 'Starch Granule'], answerIndex: 0, fact: 'The semi-permeable cell membrane regulates transport.' },
    ],
  },
  planet_alignment: {
    id: 'planet_alignment',
    mechanic: 'discovery_lab',
    labName: 'Orbital Planetarium',
    discoveryStages: [
      { prompt: 'Starting from the Sun, which planet orbits THIRD in our solar system?', diagramTag: 'INNER ORBITS', options: ['Earth', 'Mars', 'Venus', 'Mercury'], answerIndex: 0, fact: 'Order: Mercury, Venus, Earth, Mars!' },
      { prompt: 'Which giant planet is famous for its wide, icy ring system?', diagramTag: 'OUTER GAS GIANTS', options: ['Saturn', 'Mercury', 'Mars', 'Venus'], answerIndex: 0, fact: 'Saturn’s rings are made of billions of ice and rock particles.' },
      { prompt: 'Which planet is the LARGEST in our solar system with the Great Red Spot?', diagramTag: 'MASSIVE STORM', options: ['Jupiter', 'Neptune', 'Uranus', 'Earth'], answerIndex: 0, fact: 'Jupiter is over 11 times wider than Earth.' },
      { prompt: 'Which icy blue planet orbits FARTHEST from the Sun among the 8 major planets?', diagramTag: 'DEEP SPACE ORBIT', options: ['Neptune', 'Saturn', 'Mars', 'Jupiter'], answerIndex: 0, fact: 'Neptune orbits around 4.5 billion km from the Sun.' },
    ],
  },
  fossil_sort: {
    id: 'fossil_sort',
    mechanic: 'discovery_lab',
    labName: 'Palaeontology Dig Trench',
    discoveryStages: [
      { prompt: 'In undisturbed rock layers (strata), where are the OLDEST fossils found?', diagramTag: 'STRATIGRAPHY', options: ['At the bottom layer', 'At the very top surface', 'Floating in clouds', 'Always in the middle'], answerIndex: 0, fact: 'Law of Superposition: deeper undisturbed strata are older.' },
      { prompt: 'An ammonite has a tight spiral shell and lived in ancient seas. Which group does it belong to?', diagramTag: 'SPIRAL SPECIMEN', options: ['Marine Invertebrate', 'Flying Reptile', 'Land Mammal', 'Conifer Tree'], answerIndex: 0, fact: 'Ammonites were ancient ocean cephalopods related to squids.' },
      { prompt: 'Fossilised dinosaur footprints are an example of what kind of fossil?', diagramTag: 'TRACKWAY', options: ['Trace Fossil', 'Amber Resin', 'Meteorite', 'Lava Tube'], answerIndex: 0, fact: 'Trace fossils record behaviour like footprints and burrows.' },
      { prompt: 'Which type of rock most commonly preserves delicate plant and shell fossils?', diagramTag: 'ROCK MATRIX', options: ['Sedimentary Rock', 'Molten Magma', 'Pure Diamond', 'Obsidian Glass'], answerIndex: 0, fact: 'Gentle sediment layers bury organisms without melting them.' },
    ],
  },
  weather_maker: {
    id: 'weather_maker',
    mechanic: 'dial_lab',
    labName: 'Atmospheric Weather Chamber',
    dialTrials: [
      {
        title: 'Forecast 1: Gentle Spring Rain',
        goalText: 'Dial Humidity to 80% (±10) and Temperature to 16°C (±4) to trigger soft rain clouds!',
        paramA: { label: 'Humidity', min: 10, max: 100, target: 80, tol: 10, unit: '%' },
        paramB: { label: 'Temperature', min: -10, max: 40, target: 16, tol: 4, unit: '°C' },
        visualMode: 'meter',
      },
      {
        title: 'Forecast 2: Crisp Winter Snowfall',
        goalText: 'Dial Humidity to 75% (±10) and Temperature to -2°C (±3) for snowflakes!',
        paramA: { label: 'Humidity', min: 10, max: 100, target: 75, tol: 10, unit: '%' },
        paramB: { label: 'Temperature', min: -10, max: 40, target: -2, tol: 3, unit: '°C' },
        visualMode: 'meter',
      },
      {
        title: 'Forecast 3: Dry Desert Sunshine',
        goalText: 'Dial Humidity to 20% (±10) and Temperature to 34°C (±4)!',
        paramA: { label: 'Humidity', min: 10, max: 100, target: 20, tol: 10, unit: '%' },
        paramB: { label: 'Temperature', min: -10, max: 40, target: 34, tol: 4, unit: '°C' },
        visualMode: 'meter',
      },
    ],
  },
  volcano_layers: {
    id: 'volcano_layers',
    mechanic: 'discovery_lab',
    labName: 'Geothermal Volcano Rig',
    discoveryStages: [
      { prompt: 'What do geologists call molten rock while it is STILL UNDERGROUND inside the chamber?', diagramTag: 'SUBSURFACE HEAT', options: ['Magma', 'Lava', 'Ash Cloud', 'Basalt'], answerIndex: 0, fact: 'It is called magma below ground and lava once it erupts onto the surface.' },
      { prompt: 'Which deep Earth layer lies directly beneath the thin outer Crust?', diagramTag: 'EARTH CROSS-SECTION', options: ['The Mantle', 'The Stratosphere', 'The Outer Core', 'The Ocean Floor'], answerIndex: 0, fact: 'Earth’s layers from outside in: Crust → Mantle → Outer Core → Inner Core.' },
      { prompt: 'What is the bowl-shaped opening at the very summit of a volcano called?', diagramTag: 'SUMMIT FEATURE', options: ['Crater', 'Trench', 'Delta', 'Glacier'], answerIndex: 0, fact: 'Eruptions blast rock outward to form the summit crater.' },
      { prompt: 'What type of rock forms when erupted lava cools and hardens quickly?', diagramTag: 'COOLING ROCK', options: ['Igneous Rock', 'Chalk Limestone', 'Sandstone', 'Peat Coal'], answerIndex: 0, fact: 'Igneous means "born of fire" — basalt and obsidian are igneous rocks.' },
    ],
  },
  crystal_growth_lab: {
    id: 'crystal_growth_lab',
    mechanic: 'dial_lab',
    labName: 'Mineral Crystallisation Chamber',
    dialTrials: [
      {
        title: 'Growth 1: Quartz Prism',
        goalText: 'Set Saturation to 85% (±8) and Cooling Rate to 25°C/hr (±6) for clear crystal facets!',
        paramA: { label: 'Saturation', min: 20, max: 100, target: 85, tol: 8, unit: '%' },
        paramB: { label: 'Cooling Rate', min: 5, max: 60, target: 25, tol: 6, unit: '°C/h' },
        visualMode: 'meter',
      },
      {
        title: 'Growth 2: Amethyst Geode',
        goalText: 'Set Saturation to 90% (±8) and Cooling Rate to 15°C/hr (±5) for slow large points!',
        paramA: { label: 'Saturation', min: 20, max: 100, target: 90, tol: 8, unit: '%' },
        paramB: { label: 'Cooling Rate', min: 5, max: 60, target: 15, tol: 5, unit: '°C/h' },
        visualMode: 'meter',
      },
      {
        title: 'Growth 3: Emerald Lattice',
        goalText: 'Set Saturation to 72% (±8) and Cooling Rate to 40°C/hr (±6)!',
        paramA: { label: 'Saturation', min: 20, max: 100, target: 72, tol: 8, unit: '%' },
        paramB: { label: 'Cooling Rate', min: 5, max: 60, target: 40, tol: 6, unit: '°C/h' },
        visualMode: 'meter',
      },
    ],
  },
  dna_matchmaker: {
    id: 'dna_matchmaker',
    mechanic: 'dna_helix',
    labName: 'Genetic Double-Helix Bench',
    dnaStrands: ['ATCGTA', 'GCTACG', 'TTAGCA', 'CGATCG'],
  },
  microscope_mystery: {
    id: 'microscope_mystery',
    mechanic: 'discovery_lab',
    labName: 'Optical Microscope Bench',
    discoveryStages: [
      { prompt: 'Under 400× zoom, you spot tiny green brick-like walls packed with round green discs. What specimen is on the slide?', diagramTag: '400× SLIDE A', options: ['Elodea Plant Leaf Cell', 'Table Salt Crystal', 'Butterfly Wing Scale', 'Red Blood Cell'], answerIndex: 0, fact: 'Rigid rectangular cell walls and green chloroplasts identify plant leaf tissue.' },
      { prompt: 'Under 100× zoom, you see sharp transparent cubes stacked neatly at 90° angles. What is it?', diagramTag: '100× SLIDE B', options: ['Salt (NaCl) Crystals', 'Onion Root', 'Pond Amoeba', 'Wool Fibre'], answerIndex: 0, fact: 'Sodium chloride naturally grows into crisp cubic crystals.' },
      { prompt: 'Under 400× zoom, disc-shaped red cells with dimpled centres carry oxygen through vessels. What are they?', diagramTag: '400× SLIDE C', options: ['Red Blood Cells', 'Pollen Grains', 'Yeast Spores', 'Sand Quartz'], answerIndex: 0, fact: 'Red blood cells use haemoglobin to transport oxygen.' },
      { prompt: 'Under 200× zoom, spiky golden spheres drift from a flower anther. What specimen did you find?', diagramTag: '200× SLIDE D', options: ['Flower Pollen Grains', 'Snowflakes', 'Iron Filings', 'Bacteria Rods'], answerIndex: 0, fact: 'Spiky textures help pollen cling to visiting bees and butterflies.' },
    ],
  },
  magnetic_field_mapper: {
    id: 'magnetic_field_mapper',
    mechanic: 'circuit_grid',
    labName: 'Electromagnetic Coil Table',
    circuitBoards: [
      {
        title: 'Flux 1: Direct Field Bridge',
        tiles: [
          { r: 1, c: 0, kind: 'source', rot: 0 },
          { r: 1, c: 1, kind: 'straight', rot: 1 },
          { r: 1, c: 2, kind: 'straight', rot: 1 },
          { r: 1, c: 3, kind: 'bulb', rot: 0 },
        ],
      },
      {
        title: 'Flux 2: Bent Dipole Loop',
        tiles: [
          { r: 0, c: 0, kind: 'source', rot: 0 },
          { r: 0, c: 1, kind: 'straight', rot: 1 },
          { r: 0, c: 2, kind: 'corner', rot: 0 }, // needs rot 2 (W+S)
          { r: 1, c: 2, kind: 'straight', rot: 0 }, // needs rot 1 (N+S)
          { r: 2, c: 2, kind: 'corner', rot: 2 }, // needs rot 0 (N+E)
          { r: 2, c: 3, kind: 'bulb', rot: 0 },
        ],
      },
    ],
  },
  moon_phase_puzzle: {
    id: 'moon_phase_puzzle',
    mechanic: 'discovery_lab',
    labName: 'Lunar Cycle Observatory',
    discoveryStages: [
      { prompt: 'When the Moon sits directly BETWEEN Earth and the Sun, its lit face points away from us. Which phase is this?', diagramTag: 'DAY 0 · DARK DISC', options: ['New Moon', 'Full Moon', 'First Quarter', 'Waxing Gibbous'], answerIndex: 0, fact: 'During New Moon, the sunlit hemisphere faces away from Earth.' },
      { prompt: 'What does "WAXING" mean in lunar phases?', diagramTag: 'GROWING LIGHT', options: ['The lit portion is growing larger each night', 'The lit portion is shrinking', 'The Moon disappears for a year', 'The Moon turns bright red'], answerIndex: 0, fact: 'Waxing = growing toward Full Moon; Waning = shrinking toward New Moon.' },
      { prompt: 'Roughly how many days does one complete Moon phase cycle take (New Moon to next New Moon)?', diagramTag: 'LUNAR MONTH', options: ['About 29.5 days', '7 days', '365 days', '12 hours'], answerIndex: 0, fact: 'A synodic lunar month averages 29.5 days.' },
      { prompt: 'When Earth sits between the Sun and the Moon so the entire near face glows bright, which phase do we see?', diagramTag: 'DAY 14 · FULL GLOW', options: ['Full Moon', 'New Moon', 'Waning Crescent', 'Third Quarter'], answerIndex: 0, fact: 'At Full Moon, sunlight illuminates the whole Earth-facing side.' },
    ],
  },
  solar_system_builder: {
    id: 'solar_system_builder',
    mechanic: 'discovery_lab',
    labName: 'Solar Orrery Workshop',
    discoveryStages: [
      { prompt: 'Which band of rocky remnants orbits mainly between Mars and Jupiter?', diagramTag: 'BELT REGION', options: ['The Asteroid Belt', 'The Ring of Saturn', 'The Moon Crater', 'The Ozone Layer'], answerIndex: 0, fact: 'Millions of rocky asteroids orbit between Mars and Jupiter.' },
      { prompt: 'Which small rocky planet is CLOSEST to the Sun and races around it in just 88 Earth days?', diagramTag: 'ORBIT #1', options: ['Mercury', 'Venus', 'Mars', 'Neptune'], answerIndex: 0, fact: 'Mercury is both the smallest and fastest-orbiting planet.' },
      { prompt: 'Why is Mars called the Red Planet?', diagramTag: 'ORBIT #4', options: ['Iron oxide (rust) dust covers its rocky surface', 'Its oceans are made of tomato juice', 'It glows like a star', 'It has red clouds of neon'], answerIndex: 0, fact: 'Iron-rich soil oxidises into rusty red dust.' },
      { prompt: 'Which planet spins practically on its side (a ~98° axial tilt)?', diagramTag: 'TILTED ICE GIANT', options: ['Uranus', 'Mercury', 'Earth', 'Jupiter'], answerIndex: 0, fact: 'Uranus rolls around the Sun on its side!' },
    ],
  },
  sound_wave_lab: {
    id: 'sound_wave_lab',
    mechanic: 'dial_lab',
    labName: 'Oscilloscope Acoustics Bench',
    dialTrials: [
      {
        title: 'Wave 1: Concert Tone',
        goalText: 'Match Frequency 4 Hz (±0.5) and Amplitude 70% (±10) to align the live cyan wave with the gold reference!',
        paramA: { label: 'Frequency', min: 1, max: 8, target: 4, tol: 1, unit: 'Hz' },
        paramB: { label: 'Amplitude', min: 20, max: 100, target: 70, tol: 10, unit: '%' },
        visualMode: 'wave',
      },
      {
        title: 'Wave 2: High Chirp',
        goalText: 'Match Frequency 7 Hz (±1) and Amplitude 50% (±10)!',
        paramA: { label: 'Frequency', min: 1, max: 8, target: 7, tol: 1, unit: 'Hz' },
        paramB: { label: 'Amplitude', min: 20, max: 100, target: 50, tol: 10, unit: '%' },
        visualMode: 'wave',
      },
      {
        title: 'Wave 3: Deep Bass Swell',
        goalText: 'Match Frequency 2 Hz (±1) and Amplitude 90% (±10)!',
        paramA: { label: 'Frequency', min: 1, max: 8, target: 2, tol: 1, unit: 'Hz' },
        paramB: { label: 'Amplitude', min: 20, max: 100, target: 90, tol: 10, unit: '%' },
        visualMode: 'wave',
      },
    ],
  },
  colour_reaction_lab: {
    id: 'colour_reaction_lab',
    mechanic: 'dial_lab',
    labName: 'Chromatics Chemistry Bench',
    dialTrials: [
      {
        title: 'Reaction 1: Emerald Indicator',
        goalText: 'Mix Hue 140° (±18) and Intensity 75% (±12) to match the emerald catalyst flask!',
        paramA: { label: 'Hue Angle', min: 0, max: 360, target: 140, tol: 18, unit: '°' },
        paramB: { label: 'Intensity', min: 20, max: 100, target: 75, tol: 12, unit: '%' },
        visualMode: 'color',
      },
      {
        title: 'Reaction 2: Violet Alkali',
        goalText: 'Mix Hue 275° (±18) and Intensity 80% (±12)!',
        paramA: { label: 'Hue Angle', min: 0, max: 360, target: 275, tol: 18, unit: '°' },
        paramB: { label: 'Intensity', min: 20, max: 100, target: 80, tol: 12, unit: '%' },
        visualMode: 'color',
      },
      {
        title: 'Reaction 3: Solar Amber',
        goalText: 'Mix Hue 40° (±18) and Intensity 90% (±12)!',
        paramA: { label: 'Hue Angle', min: 0, max: 360, target: 40, tol: 18, unit: '°' },
        paramB: { label: 'Intensity', min: 20, max: 100, target: 90, tol: 12, unit: '%' },
        visualMode: 'color',
      },
    ],
  },
  ecosystem_food_web: {
    id: 'ecosystem_food_web',
    mechanic: 'discovery_lab',
    labName: 'Ecological Trophic Lab',
    discoveryStages: [
      { prompt: 'Which organisms sit at the BASE of almost every land food web by turning sunlight into food?', diagramTag: 'TROPHIC LEVEL 1', options: ['Producers (Green Plants & Algae)', 'Apex Predators', 'Scavengers', 'Carnivores'], answerIndex: 0, fact: 'Producers capture solar energy for the entire food web.' },
      { prompt: 'What vital job do DECOMPOSERS (fungi, earthworms, bacteria) perform?', diagramTag: 'NUTRIENT CYCLE', options: ['Break down dead matter and return nutrients to soil', 'Chase away sunlight', 'Freeze rivers solid', 'Build stone bridges'], answerIndex: 0, fact: 'Decomposers recycle essential minerals back to plants.' },
      { prompt: 'In "Grass → Rabbit → Fox", which role does the Rabbit play?', diagramTag: 'ENERGY ARROW', options: ['Primary Consumer (Herbivore)', 'Producer', 'Decomposer', 'Top Carnivore'], answerIndex: 0, fact: 'Herbivores eat producers directly as primary consumers.' },
      { prompt: 'If a sudden blight wipes out the Meadow Grass, what happens to the Rabbit population next?', diagramTag: 'WEB CASCADE', options: ['Rabbit numbers decline due to scarce food', 'Rabbits double overnight', 'Grass grows on the Moon', 'Nothing changes at all'], answerIndex: 0, fact: 'Food webs are tightly linked—loss of producers ripples upward.' },
    ],
  },
  anatomy_jigsaw: {
    id: 'anatomy_jigsaw',
    mechanic: 'discovery_lab',
    labName: 'Human Biology Studio',
    discoveryStages: [
      { prompt: 'Which muscular organ pumps oxygen-rich blood throughout the entire human body?', diagramTag: 'CIRCULATORY', options: ['The Heart', 'The Stomach', 'The Kidney', 'The Elbow'], answerIndex: 0, fact: 'The heart beats roughly 100,000 times every day.' },
      { prompt: 'Which pair of spongy organs brings fresh oxygen into the blood and releases carbon dioxide?', diagramTag: 'RESPIRATORY', options: ['The Lungs', 'The Ribs', 'The Liver', 'The Knees'], answerIndex: 0, fact: 'Millions of tiny alveoli inside the lungs exchange gases rapidly.' },
      { prompt: 'Which protective bony cage shields both your heart and lungs?', diagramTag: 'SKELETAL', options: ['The Rib Cage', 'The Ankle', 'The Jawbone', 'The Collar'], answerIndex: 0, fact: 'Twelve pairs of curved ribs protect vital chest organs.' },
      { prompt: 'Which organ coordinates thoughts, memory, balance, and nerve signals?', diagramTag: 'NERVOUS SYSTEM', options: ['The Brain', 'The Spleen', 'The Pancreas', 'The Femur'], answerIndex: 0, fact: 'Your brain contains ~86 billion communicating neurons.' },
    ],
  },
  circuit_path_lab: {
    id: 'circuit_path_lab',
    mechanic: 'circuit_grid',
    labName: 'Voxel Electronics Bench',
    circuitBoards: [
      {
        title: 'Circuit 1: Series Power Line',
        tiles: [
          { r: 1, c: 0, kind: 'source', rot: 0 },
          { r: 1, c: 1, kind: 'straight', rot: 1 },
          { r: 1, c: 2, kind: 'straight', rot: 1 },
          { r: 1, c: 3, kind: 'bulb', rot: 0 },
        ],
      },
      {
        title: 'Circuit 2: Corner Relay',
        tiles: [
          { r: 0, c: 0, kind: 'source', rot: 0 },
          { r: 0, c: 1, kind: 'corner', rot: 1 }, // needs rot 2 (W+S)
          { r: 1, c: 1, kind: 'straight', rot: 0 }, // needs rot 1 (N+S)
          { r: 2, c: 1, kind: 'corner', rot: 2 }, // needs rot 0 (N+E)
          { r: 2, c: 2, kind: 'straight', rot: 1 }, // needs rot 0 (W+E)
          { r: 2, c: 3, kind: 'bulb', rot: 0 },
        ],
      },
    ],
  },
  energy_saver: {
    id: 'energy_saver',
    mechanic: 'dial_lab',
    labName: 'Smart Clean-Energy Home',
    dialTrials: [
      {
        title: 'Audit 1: Sunny Afternoon',
        goalText: 'Set Solar Input to 80% (±10) and Heating Load to 25% (±8) to hit Net-Zero Balance!',
        paramA: { label: 'Solar Input', min: 10, max: 100, target: 80, tol: 10, unit: '%' },
        paramB: { label: 'Heating Load', min: 10, max: 100, target: 25, tol: 8, unit: '%' },
        visualMode: 'meter',
      },
      {
        title: 'Audit 2: Evening Peak',
        goalText: 'Set Battery Release to 65% (±10) and Appliance Load to 45% (±8)!',
        paramA: { label: 'Battery Flow', min: 10, max: 100, target: 65, tol: 10, unit: '%' },
        paramB: { label: 'Appliances', min: 10, max: 100, target: 45, tol: 8, unit: '%' },
        visualMode: 'meter',
      },
    ],
  },
  rock_cycle_builder: {
    id: 'rock_cycle_builder',
    mechanic: 'discovery_lab',
    labName: 'Geology Rock Cycle Station',
    discoveryStages: [
      { prompt: 'Extreme HEAT and PRESSURE deep underground transform limestone into marble. What rock class is marble?', diagramTag: 'HEAT + PRESSURE', options: ['Metamorphic Rock', 'Sedimentary Rock', 'Igneous Rock', 'Ice Crystal'], answerIndex: 0, fact: 'Metamorphic means "changed in form" by heat and pressure.' },
      { prompt: 'Wind and rivers break boulders into tiny sand grains over centuries. What is this process called?', diagramTag: 'SURFACE CHANGE', options: ['Weathering & Erosion', 'Melting', 'Magnetism', 'Condensation'], answerIndex: 0, fact: 'Weathering breaks rock down; erosion carries sediments away.' },
      { prompt: 'When sand and mud layers get squeezed and cemented over millions of years, what rock forms?', diagramTag: 'COMPACTION', options: ['Sedimentary Rock', 'Volcanic Lava', 'Metamorphic Slate', 'Pure Iron'], answerIndex: 0, fact: 'Sandstone, shale, and limestone are classic sedimentary rocks.' },
      { prompt: 'When ANY rock melts completely into magma and later cools solid, what rock type is born?', diagramTag: 'FULL MELT', options: ['Igneous Rock', 'Sedimentary Rock', 'Soil Loam', 'Fossil Peat'], answerIndex: 0, fact: 'Cooling magma or lava always forms igneous rock.' },
    ],
  },
  cloud_classifier: {
    id: 'cloud_classifier',
    mechanic: 'discovery_lab',
    labName: 'Sky Meteorology Deck',
    discoveryStages: [
      { prompt: 'Puffy, flat-bottomed white "cotton ball" clouds on a bright sunny afternoon are:', diagramTag: 'FAIR WEATHER', options: ['Cumulus Clouds', 'Cirrus Wisps', 'Stratus Blanket', 'Fog'], answerIndex: 0, fact: 'Cumulus clouds usually signal calm, fair weather.' },
      { prompt: 'Towering anvil-shaped dark storm clouds that bring lightning and heavy rain are:', diagramTag: 'THUNDERHEAD', options: ['Cumulonimbus Clouds', 'Cirrus Clouds', 'Gentle Mist', 'Nacreous'], answerIndex: 0, fact: '"Nimbus" means rain-bearing; cumulonimbus builds towering storms.' },
      { prompt: 'High, feathery, wispy ice-crystal clouds streaking high in the blue sky are:', diagramTag: 'HIGH ALTITUDE', options: ['Cirrus Clouds', 'Stratus Clouds', 'Cumulus Clouds', 'Ground Fog'], answerIndex: 0, fact: 'Cirrus clouds form high up where air is freezing cold.' },
      { prompt: 'A flat, grey sheet-like cloud blanket covering the entire sky at low altitude is:', diagramTag: 'GREY BLANKET', options: ['Stratus Clouds', 'Cirrus Clouds', 'Cumulonimbus', 'Contrail'], answerIndex: 0, fact: 'Stratus means "layered" and often brings light drizzle.' },
    ],
  },
  lab_equipment_match: {
    id: 'lab_equipment_match',
    mechanic: 'discovery_lab',
    labName: 'Chemistry Apparatus Shelf',
    discoveryStages: [
      { prompt: 'Which tall, narrow cylinder with fine mL markings gives the MOST accurate liquid volume measurement?', diagramTag: 'PRECISION VOLUME', options: ['Graduated Cylinder', 'Wide Mixing Bowl', 'Thermometer', 'Bar Magnet'], answerIndex: 0, fact: 'Graduated cylinders measure liquid volume accurately to the meniscus.' },
      { prompt: 'Which instrument measures how hot or cold a reaction mixture is?', diagramTag: 'THERMAL SENSOR', options: ['Thermometer', 'Microscope', 'Compass', 'Pipette'], answerIndex: 0, fact: 'Thermometers measure temperature in °C or Kelvin.' },
      { prompt: 'Which tool transfers tiny drop-by-drop amounts of liquid safely between test tubes?', diagramTag: 'DROPPER TOOL', options: ['Pipette / Dropper', 'Hammer', 'Telescope', 'Ruler'], answerIndex: 0, fact: 'Pipettes deliver precise micro-volumes drop by drop.' },
      { prompt: 'Which essential gear MUST you wear over your eyes before pouring any lab solution?', diagramTag: 'LAB SAFETY #1', options: ['Safety Goggles', 'Sunglasses', 'Swim Fins', 'Headphones'], answerIndex: 0, fact: 'Safety goggles protect your eyes from unexpected splashes.' },
    ],
  },
};
