/**
 * Category 15: Trivia, Party and General Knowledge (Games 281..300)
 * 20 bespoke party & trivia games across 5 rich interactive formats:
 *  - 'arena_quiz': timed rapid quiz / tower / ladder / true-false / higher-lower / capitals / myths / riddles / odd-one-out
 *  - 'flag_arena': bespoke geometric SVG national flags with zero external image URLs
 *  - 'sound_quiz': synthesized Web Audio cues ('clock', 'bell', 'train', 'bubbles', 'siren', 'laser', 'rain')
 *  - 'price_slider': interactive value estimation slider with closeness grading
 *  - 'progressive_clues': 3-clue reveal mystery (solve on Clue 1 for +350, Clue 2 for +250, Clue 3 for +180)
 *  - 'spot_diff': twin 3x3 voxel diorama click-the-changed-block duel
 */

export type TriviaMechanic =
  | 'arena_quiz'
  | 'flag_arena'
  | 'sound_quiz'
  | 'price_slider'
  | 'progressive_clues'
  | 'spot_diff';

export interface FlagVisual {
  orientation: 'vertical' | 'horizontal' | 'circle';
  colors: [string, string, string];
}

export interface TriviaRound {
  prompt: string;
  badge?: string;
  options?: string[];
  answerIndex?: number;
  fact?: string;
  // flag_arena
  flag?: FlagVisual;
  // sound_quiz
  soundCue?: 'rain' | 'bell' | 'train' | 'clock' | 'bubbles' | 'siren' | 'laser' | 'chime';
  // price_slider
  minVal?: number;
  maxVal?: number;
  targetVal?: number;
  unitPrefix?: string;
  // progressive_clues
  clues?: [string, string, string];
  // spot_diff (3x3 color arrays, exactly 1 cell differs)
  leftColors?: string[];
  rightColors?: string[];
  diffIdx?: number;
}

export interface TriviaGameSpec {
  id: string;
  mechanic: TriviaMechanic;
  stageName: string;
  rounds: TriviaRound[];
}

export const TRIVIA_GAME_SPECS: Record<string, TriviaGameSpec> = {
  quickfire_trivia_arena: {
    id: 'quickfire_trivia_arena',
    mechanic: 'arena_quiz',
    stageName: 'Voxel Quiz Stage',
    rounds: [
      { prompt: 'Which ocean is the largest and deepest on Earth?', badge: 'GEOGRAPHY', options: ['Pacific Ocean', 'Atlantic Ocean', 'Indian Ocean', 'Arctic Ocean'], answerIndex: 0, fact: 'The Pacific covers over 30% of Earth’s surface!' },
      { prompt: 'How many sides does a regular octagon have?', badge: 'GEOMETRY', options: ['8 sides', '6 sides', '7 sides', '10 sides'], answerIndex: 0, fact: 'Octa- means eight, like an octopus.' },
      { prompt: 'Which gas do plants absorb from the air during photosynthesis?', badge: 'SCIENCE', options: ['Carbon Dioxide (CO₂)', 'Helium', 'Neon', 'Argon'], answerIndex: 0, fact: 'Plants turn CO₂ + water + sunlight into glucose and oxygen.' },
      { prompt: 'Which instrument has 88 black and white keys?', badge: 'MUSIC', options: ['Grand Piano', 'Violin', 'Trumpet', 'Flute'], answerIndex: 0, fact: 'Standard pianos have 52 white keys and 36 black keys.' },
      { prompt: 'Which continent is home to the Sahara Desert and the Nile River?', badge: 'WORLD', options: ['Africa', 'Asia', 'South America', 'Europe'], answerIndex: 0, fact: 'Africa spans both hemispheres and 54 nations.' },
    ],
  },
  true_or_false_tower: {
    id: 'true_or_false_tower',
    mechanic: 'arena_quiz',
    stageName: 'Block-Stacking Verdict Tower',
    rounds: [
      { prompt: 'TRUE or FALSE: Octopuses have THREE hearts and blue blood.', badge: 'MARINE BIOLOGY', options: ['TRUE', 'FALSE'], answerIndex: 0, fact: 'Two hearts pump blood to the gills and one pumps to the body!' },
      { prompt: 'TRUE or FALSE: Venus is the closest planet to the Sun.', badge: 'ASTRONOMY', options: ['TRUE', 'FALSE'], answerIndex: 1, fact: 'FALSE — Mercury is closest, though Venus is hottest!' },
      { prompt: 'TRUE or FALSE: Sound travels faster through steel than through air.', badge: 'PHYSICS', options: ['TRUE', 'FALSE'], answerIndex: 0, fact: 'TRUE — tightly packed metal atoms pass vibrations rapidly.' },
      { prompt: 'TRUE or FALSE: Bananas grow on tall woody trees.', badge: 'BOTANY', options: ['TRUE', 'FALSE'], answerIndex: 1, fact: 'FALSE — banana "trees" are actually giant herbaceous plants!' },
      { prompt: 'TRUE or FALSE: Every square is also a rectangle.', badge: 'MATH', options: ['TRUE', 'FALSE'], answerIndex: 0, fact: 'TRUE — a square has 4 right angles and equal opposite sides.' },
    ],
  },
  higher_or_lower: {
    id: 'higher_or_lower',
    mechanic: 'arena_quiz',
    stageName: 'Higher or Lower Duel',
    rounds: [
      { prompt: 'Mount Kilimanjaro stands at 5,895 m. Is Mount Everest HIGHER or LOWER?', badge: 'ALTITUDE', options: ['HIGHER (8,849 m)', 'LOWER'], answerIndex: 0, fact: 'Everest rises almost 3,000 m taller than Kilimanjaro.' },
      { prompt: 'A cheetah sprints up to 110 km/h. Is a peregrine falcon’s dive HIGHER or LOWER?', badge: 'SPEED', options: ['HIGHER (~320 km/h)', 'LOWER'], answerIndex: 0, fact: 'The peregrine falcon is the fastest animal on Earth!' },
      { prompt: 'Water boils at 100°C. Is the melting point of pure gold HIGHER or LOWER than 500°C?', badge: 'CHEMISTRY', options: ['HIGHER (1,064°C)', 'LOWER'], answerIndex: 0, fact: 'Gold melts at a blazing 1,064°C.' },
      { prompt: 'Earth has 1 natural moon. Does Mars have HIGHER or LOWER than 5 moons?', badge: 'SPACE', options: ['HIGHER', 'LOWER (2 tiny moons: Phobos & Deimos)'], answerIndex: 1, fact: 'Mars has only 2 small asteroid-like moons.' },
    ],
  },
  fact_or_fiction: {
    id: 'fact_or_fiction',
    mechanic: 'arena_quiz',
    stageName: 'Real vs Invented Vault',
    rounds: [
      { prompt: 'Honey sealed in ancient pyramids can stay edible for thousands of years.', badge: 'HISTORY', options: ['REAL FACT', 'INVENTED FICTION'], answerIndex: 0, fact: 'Honey’s low moisture and natural acidity prevent spoilage.' },
      { prompt: 'A bolt of lightning is cooler than a cup of warm tea.', badge: 'WEATHER', options: ['REAL FACT', 'INVENTED FICTION'], answerIndex: 1, fact: 'FICTION — lightning heats air to ~30,000°C, hotter than the Sun’s surface!' },
      { prompt: 'Wombats naturally produce cube-shaped droppings.', badge: 'WILDLIFE', options: ['REAL FACT', 'INVENTED FICTION'], answerIndex: 0, fact: 'REAL — cubic shapes keep them from rolling off rocks!' },
      { prompt: 'Goldfish completely forget everything every 3 seconds.', badge: 'ANIMALS', options: ['REAL FACT', 'INVENTED FICTION'], answerIndex: 1, fact: 'FICTION — studies show goldfish remember routines for months!' },
    ],
  },
  guess_the_sound: {
    id: 'guess_the_sound',
    mechanic: 'sound_quiz',
    stageName: 'Foley Sound Booth',
    rounds: [
      { prompt: 'Play the audio cue! Which everyday sound did our synthesizer recreate?', soundCue: 'clock', options: ['Ticking Clock Pendulum', 'Ocean Waves', 'Train Whistle', 'Laser Beam'], answerIndex: 0, fact: 'Alternating crisp wooden clicks recreate a classic tick-tock!' },
      { prompt: 'Play Audio Cue #2! Identify the resonant chime:', soundCue: 'bell', options: ['Brass Door/Service Bell', 'Rainfall', 'Bubbles', 'Emergency Siren'], answerIndex: 0, fact: 'High harmonic sine tones create a ringing metallic bell.' },
      { prompt: 'Play Audio Cue #3! What sci-fi or real cue is this?', soundCue: 'laser', options: ['Retro Sci-Fi Laser Zap', 'Ticking Watch', 'Rain Shower', 'Train Horn'], answerIndex: 0, fact: 'A rapid downward pitch sweep produces the classic laser sound!' },
      { prompt: 'Play Audio Cue #4! What underwater sound is bubbling up?', soundCue: 'bubbles', options: ['Rising Water Bubbles', 'Steam Train', 'Siren', 'Bell Tower'], answerIndex: 0, fact: 'Quick upward sine pops imitate air bubbles rising through water!' },
    ],
  },
  emoji_riddle: {
    id: 'emoji_riddle',
    mechanic: 'arena_quiz',
    stageName: 'Voxel Pictogram Board',
    rounds: [
      { prompt: 'Decode the compound voxel sign:  [ SUN ]  +  [ FLOWER ]', badge: 'PICTOGRAM #1', options: ['SUNFLOWER', 'SUNBURN', 'MOONBEAM', 'RAINBOW'], answerIndex: 0, fact: 'Sun + Flower = Sunflower!' },
      { prompt: 'Decode the voxel sign:  [ LIGHT ]  +  [ HOUSE ]  +  [ SEA WAVE ]', badge: 'PICTOGRAM #2', options: ['LIGHTHOUSE', 'GREENHOUSE', 'TREEHOUSE', 'BOATHOUSE'], answerIndex: 0, fact: 'A coastal lighthouse guides ships safely past reefs.' },
      { prompt: 'Decode the voxel sign:  [ STAR ]  +  [ FISH ]', badge: 'PICTOGRAM #3', options: ['STARFISH', 'GOLDFISH', 'JELLYFISH', 'SUNFISH'], answerIndex: 0, fact: 'Starfish (sea stars) have five-fold radial symmetry!' },
      { prompt: 'Decode the voxel sign:  [ SNOW ]  +  [ BALL ]  +  [ WINTER ]', badge: 'PICTOGRAM #4', options: ['SNOWBALL', 'BASKETBALL', 'FIREBALL', 'CRYSTAL'], answerIndex: 0, fact: 'Snow + Ball = Snowball!' },
    ],
  },
  one_clue_mystery: {
    id: 'one_clue_mystery',
    mechanic: 'progressive_clues',
    stageName: 'One-Clue Mystery Stage',
    rounds: [
      {
        prompt: 'Guess the secret object using as FEW clues as possible!',
        clues: ['Clue 1: I have hands, yet I can never clap.', 'Clue 2: I have a face with twelve evenly spaced numbers.', 'Clue 3: You check me every morning so you aren’t late for school.'],
        options: ['A Clock', 'A Compass', 'A Mirror', 'A Drum'],
        answerIndex: 0,
      },
      {
        prompt: 'Mystery Object #2 — solve early for max points!',
        clues: ['Clue 1: I have cities without houses and rivers without water.', 'Clue 2: Explorers fold me in their pockets or view me on screens.', 'Clue 3: Cartographers draw me with a north arrow and scale bar.'],
        options: ['A Map', 'A Diary', 'A Lantern', 'A Telescope'],
        answerIndex: 0,
      },
      {
        prompt: 'Mystery Object #3 — final round!',
        clues: ['Clue 1: I am light as a feather, yet no one can hold me for long.', 'Clue 2: Swimmers take a deep gulp of me before diving underwater.', 'Clue 3: Your lungs fill with me every few seconds.'],
        options: ['Your Breath / Air', 'A Cloud', 'A Snowflake', 'A Soap Bubble'],
        answerIndex: 0,
      },
    ],
  },
  categories_countdown: {
    id: 'categories_countdown',
    mechanic: 'arena_quiz',
    stageName: 'Rapid Category Sprint',
    rounds: [
      { prompt: 'Category: STRING INSTRUMENTS starting with "V"', badge: 'SPRINT #1', options: ['Violin', 'Trumpet', 'Drums', 'Flute'], answerIndex: 0, fact: 'Violin and Viola are classic bowed strings.' },
      { prompt: 'Category: PLANETS starting with "M"', badge: 'SPRINT #2', options: ['Mercury & Mars', 'Moon & Meteor', 'Madrid & Milan', 'Mango & Melon'], answerIndex: 0, fact: 'Mercury (1st) and Mars (4th) are both rocky inner planets.' },
      { prompt: 'Category: CHEMICAL ELEMENTS starting with "C"', badge: 'SPRINT #3', options: ['Carbon & Copper', 'Crystal & Cloud', 'Cobalt & Carrot', 'Cedar & Clay'], answerIndex: 0, fact: 'Carbon (C) and Copper (Cu) are both periodic table elements!' },
      { prompt: 'Category: AFRICAN CAPITALS starting with "N"', badge: 'SPRINT #4', options: ['Nairobi (Kenya)', 'New York', 'Naples', 'Nagoya'], answerIndex: 0, fact: 'Nairobi is the vibrant capital of Kenya.' },
    ],
  },
  picture_association: {
    id: 'picture_association',
    mechanic: 'arena_quiz',
    stageName: 'Visual Link Studio',
    rounds: [
      { prompt: 'Link these 3 visual tiles:  [ TELESCOPE ] · [ RINGS ] · [ ASTRONAUT ]', badge: 'VISUAL LINK', options: ['Space Exploration', 'Deep Sea Fishing', 'Bakery Pastry', 'Medieval Knights'], answerIndex: 0, fact: 'All three tiles belong to astronomy & spaceflight.' },
      { prompt: 'Link these 3 visual tiles:  [ COMPASS ] · [ ANCHOR ] · [ LIGHTHOUSE ]', badge: 'VISUAL LINK', options: ['Maritime Navigation', 'Desert Farming', 'Alpine Skiing', 'Music Orchestra'], answerIndex: 0, fact: 'All three icons guide ships safely at sea.' },
      { prompt: 'Link these 3 visual tiles:  [ PALETTE ] · [ EASEL ] · [ BRUSH ]', badge: 'VISUAL LINK', options: ['Fine Art Painting', 'Electrical Wiring', 'Train Dispatch', 'Geology Dig'], answerIndex: 0, fact: 'Classic tools of an artist’s atelier.' },
      { prompt: 'Link these 3 visual tiles:  [ KEYBOARD ] · [ BRACES {} ] · [ ALGORITHM ]', badge: 'VISUAL LINK', options: ['Software Coding', 'Gardening', 'Origami', 'Pottery'], answerIndex: 0, fact: 'Core building blocks of computer programming!' },
    ],
  },
  odd_one_out: {
    id: 'odd_one_out',
    mechanic: 'arena_quiz',
    stageName: 'Outlier Hunt Arena',
    rounds: [
      { prompt: 'Spot the ODD ONE OUT:', badge: 'OUTLIER #1', options: ['Dolphin (Mammal)', 'Salmon (Fish)', 'Tuna (Fish)', 'Clownfish (Fish)'], answerIndex: 0, fact: 'Dolphins breathe air and nurse young—they are marine mammals!' },
      { prompt: 'Spot the ODD ONE OUT:', badge: 'OUTLIER #2', options: ['Pluto (Dwarf Planet)', 'Mars', 'Jupiter', 'Saturn'], answerIndex: 0, fact: 'Pluto was reclassified as a dwarf planet in 2006.' },
      { prompt: 'Spot the ODD ONE OUT:', badge: 'OUTLIER #3', options: ['Triangle (3 sides)', 'Square (4 sides)', 'Rectangle (4 sides)', 'Trapezoid (4 sides)'], answerIndex: 0, fact: 'The other three are all 4-sided quadrilaterals.' },
      { prompt: 'Spot the ODD ONE OUT:', badge: 'OUTLIER #4', options: ['Brass Trumpet', 'Acoustic Guitar', 'Cello', 'Harp'], answerIndex: 0, fact: 'Trumpet is a brass wind instrument; the others use strings.' },
    ],
  },
  sequence_showdown: {
    id: 'sequence_showdown',
    mechanic: 'arena_quiz',
    stageName: 'Pattern Continuation Arena',
    rounds: [
      { prompt: 'What comes next?  Monday, Wednesday, Friday, [ ? ]', badge: 'DAY SKIP', options: ['Sunday', 'Saturday', 'Tuesday', 'Thursday'], answerIndex: 0, fact: 'Skipping one day each time lands on Sunday!' },
      { prompt: 'What comes next?  O, T, T, F, F, S, S, [ ? ]', badge: 'CLASSIC PUZZLE', options: ['E (Eight)', 'N (Nine)', 'M (Monday)', 'A (April)'], answerIndex: 0, fact: 'First letters of One, Two, Three, Four, Five, Six, Seven, Eight!' },
      { prompt: 'What comes next?  Spring, Summer, Autumn, [ ? ]', badge: 'CYCLE', options: ['Winter', 'Monsoon', 'Equinox', 'Solstice'], answerIndex: 0, fact: 'Winter completes the four annual seasons.' },
      { prompt: 'What comes next?  A1, C3, E5, G7, [ ? ]', badge: 'ALPHA-NUM', options: ['I9', 'H8', 'J10', 'K9'], answerIndex: 0, fact: 'Odd-indexed letters of the alphabet: 1, 3, 5, 7, 9 → I9!' },
    ],
  },
  the_price_is_close: {
    id: 'the_price_is_close',
    mechanic: 'price_slider',
    stageName: 'Estimation Showcase Stage',
    rounds: [
      { prompt: 'How many DAYS does Earth take to orbit the Sun once?', minVal: 100, maxVal: 500, targetVal: 365, unitPrefix: '' },
      { prompt: 'At what temperature (°C) does pure water BOIL at sea level?', minVal: 20, maxVal: 200, targetVal: 100, unitPrefix: '' },
      { prompt: 'How many BONES are in an adult human skeleton?', minVal: 80, maxVal: 350, targetVal: 206, unitPrefix: '' },
    ],
  },
  spot_the_difference_duel: {
    id: 'spot_the_difference_duel',
    mechanic: 'spot_diff',
    stageName: 'Twin Voxel Diorama Duel',
    rounds: [
      {
        prompt: 'Round 1: Tap the SINGLE changed voxel tile on the RIGHT board!',
        leftColors: ['#38BDF8', '#22C55E', '#F59E0B', '#6366F1', '#EF4444', '#14B8A6', '#A855F7', '#FACC15', '#EC4899'],
        rightColors: ['#38BDF8', '#22C55E', '#F59E0B', '#6366F1', '#06B6D4', '#14B8A6', '#A855F7', '#FACC15', '#EC4899'],
        diffIdx: 4,
      },
      {
        prompt: 'Round 2: Spot the subtle swap on the RIGHT board!',
        leftColors: ['#16A34A', '#15803D', '#22C55E', '#0EA5E9', '#0284C7', '#38BDF8', '#D97706', '#F59E0B', '#FACC15'],
        rightColors: ['#16A34A', '#15803D', '#22C55E', '#0EA5E9', '#0284C7', '#38BDF8', '#D97706', '#EF4444', '#FACC15'],
        diffIdx: 7,
      },
      {
        prompt: 'Round 3: Eagle-eye finale — tap the altered corner block!',
        leftColors: ['#7C3AED', '#6366F1', '#4F46E5', '#EC4899', '#F43F5E', '#FB7185', '#14B8A6', '#0D9488', '#0F766E'],
        rightColors: ['#7C3AED', '#6366F1', '#F59E0B', '#EC4899', '#F43F5E', '#FB7185', '#14B8A6', '#0D9488', '#0F766E'],
        diffIdx: 2,
      },
    ],
  },
  riddle_roulette: {
    id: 'riddle_roulette',
    mechanic: 'arena_quiz',
    stageName: 'Lateral-Thinking Wheel',
    rounds: [
      { prompt: 'What gets WETTER the more it dries?', badge: 'RIDDLE #1', options: ['A Towel', 'A Sponge Cake', 'A Raincloud', 'A River'], answerIndex: 0, fact: 'A towel absorbs water as it dries you!' },
      { prompt: 'What has keys that open no locks, space without room, and lets you enter but never go inside?', badge: 'RIDDLE #2', options: ['A Computer Keyboard', 'A Treasure Chest', 'A Piano Bench', 'A House'], answerIndex: 0, fact: 'Spacebar, Enter key, and letter keys!' },
      { prompt: 'The more of them you take, the more you leave behind. What are they?', badge: 'RIDDLE #3', options: ['Footsteps', 'Photographs', 'Coins', 'Cookies'], answerIndex: 0, fact: 'Every step you take leaves a footprint behind!' },
      { prompt: 'What belongs to you, yet other people use it far more than you do?', badge: 'RIDDLE #4', options: ['Your Name', 'Your Backpack', 'Your Bicycle', 'Your Pencil'], answerIndex: 0, fact: 'Everyone calls you by your name all day!' },
    ],
  },
  general_knowledge_ladder: {
    id: 'general_knowledge_ladder',
    mechanic: 'arena_quiz',
    stageName: 'Prize Ladder Climb',
    rounds: [
      { prompt: 'Rung 1: Which currency is used in Nigeria?', badge: 'RUNG 1 · 100 PTS', options: ['Naira (₦)', 'Yen', 'Peso', 'Franc'], answerIndex: 0, fact: 'The Nigerian Naira (₦) is divided into 100 kobo.' },
      { prompt: 'Rung 2: Which scientist formulated the laws of motion & gravity?', badge: 'RUNG 2 · 250 PTS', options: ['Isaac Newton', 'Ludwig van Beethoven', 'Pablo Picasso', 'Marco Polo'], answerIndex: 0, fact: 'Sir Isaac Newton published Principia Mathematica in 1687.' },
      { prompt: 'Rung 3: Which chemical symbol stands for GOLD on the periodic table?', badge: 'RUNG 3 · 400 PTS', options: ['Au (Aurum)', 'Gd', 'Go', 'Ag'], answerIndex: 0, fact: 'Au comes from Latin "aurum" (shining dawn).' },
      { prompt: 'Rung 4 (SUMMIT): Which mountain range contains Mount Everest?', badge: 'SUMMIT · 600 PTS', options: ['The Himalayas', 'The Andes', 'The Alps', 'The Rockies'], answerIndex: 0, fact: 'The Himalayas stretch across five Asian nations.' },
    ],
  },
  world_capitals_challenge: {
    id: 'world_capitals_challenge',
    mechanic: 'arena_quiz',
    stageName: 'Global Atlas Desk',
    rounds: [
      { prompt: 'What is the capital city of NIGERIA?', badge: 'WEST AFRICA', options: ['Abuja', 'Lagos', 'Kano', 'Port Harcourt'], answerIndex: 0, fact: 'Abuja became Nigeria’s purpose-built capital in 1991.' },
      { prompt: 'What is the capital city of JAPAN?', badge: 'EAST ASIA', options: ['Tokyo', 'Kyoto', 'Osaka', 'Sapporo'], answerIndex: 0, fact: 'Tokyo is one of the world’s largest and most vibrant capitals.' },
      { prompt: 'What is the capital city of BRAZIL?', badge: 'SOUTH AMERICA', options: ['Brasília', 'Rio de Janeiro', 'São Paulo', 'Salvador'], answerIndex: 0, fact: 'Brasília is famous for its modernist airplane-shaped city plan!' },
      { prompt: 'What is the capital city of AUSTRALIA?', badge: 'OCEANIA', options: ['Canberra', 'Sydney', 'Melbourne', 'Perth'], answerIndex: 0, fact: 'Canberra was chosen as a compromise between Sydney and Melbourne.' },
      { prompt: 'What is the capital city of EGYPT?', badge: 'NORTH AFRICA', options: ['Cairo', 'Alexandria', 'Luxor', 'Giza'], answerIndex: 0, fact: 'Cairo sits right along the Nile Delta.' },
    ],
  },
  flag_guess_challenge: {
    id: 'flag_guess_challenge',
    mechanic: 'flag_arena',
    stageName: 'World Banner Arena',
    rounds: [
      { prompt: 'Which country flies this crisp Green · White · Green vertical flag?', flag: { orientation: 'vertical', colors: ['#008751', '#FFFFFF', '#008751'] }, options: ['Nigeria', 'Italy', 'Ireland', 'France'], answerIndex: 0, fact: 'Nigeria’s green bands represent rich natural wealth; white stands for peace!' },
      { prompt: 'Which country flies this White banner with a crimson sun disc?', flag: { orientation: 'circle', colors: ['#FFFFFF', '#BC002D', '#FFFFFF'] }, options: ['Japan', 'Switzerland', 'Canada', 'South Korea'], answerIndex: 0, fact: 'Japan’s Nisshōki symbolises the rising sun.' },
      { prompt: 'Which country flies this Blue · White · Red vertical tricolour?', flag: { orientation: 'vertical', colors: ['#0055A4', '#FFFFFF', '#EF4135'] }, options: ['France', 'Germany', 'Spain', 'Brazil'], answerIndex: 0, fact: 'The French Tricolore dates back to 1794.' },
      { prompt: 'Which country flies this Black · Red · Gold horizontal tricolour?', flag: { orientation: 'horizontal', colors: ['#111827', '#DD0000', '#FFCE00'] }, options: ['Germany', 'Belgium', 'Netherlands', 'Poland'], answerIndex: 0, fact: 'Germany’s Schwarz-Rot-Gold is arranged in horizontal bands.' },
    ],
  },
  science_myth_buster: {
    id: 'science_myth_buster',
    mechanic: 'arena_quiz',
    stageName: 'Myth-Busting Lab',
    rounds: [
      { prompt: 'MYTH or FACT: "Humans only ever use 10% of their brains."', badge: 'NEUROSCIENCE', options: ['MYTH — brain scans show we use virtually all regions!', 'FACT — 90% stays off'], answerIndex: 0, fact: 'Even while resting or dreaming, nearly every part of the brain is active!' },
      { prompt: 'MYTH or FACT: "Lightning never strikes the same place twice."', badge: 'METEOROLOGY', options: ['MYTH — tall towers get struck dozens of times a year!', 'FACT — once only'], answerIndex: 0, fact: 'Tall lightning rods actually invite repeated safe discharges.' },
      { prompt: 'MYTH or FACT: "Diamonds form from compressed everyday coal."', badge: 'GEOLOGY', options: ['MYTH — most natural diamonds formed before land plants even existed!', 'FACT — always from coal'], answerIndex: 0, fact: 'Natural diamonds crystallised deep in Earth’s mantle billions of years ago.' },
      { prompt: 'MYTH or FACT: "Hot water can sometimes freeze faster than cold water (Mpemba effect)."', badge: 'THERMODYNAMICS', options: ['TRUE PHENOMENON (under specific conditions)', 'IMPOSSIBLE ALWAYS'], answerIndex: 0, fact: 'Named after Tanzanian student Erasto Mpemba who noticed it making ice cream!' },
    ],
  },
  twenty_questions_detective: {
    id: 'twenty_questions_detective',
    mechanic: 'progressive_clues',
    stageName: 'Yes/No Deduction Desk',
    rounds: [
      {
        prompt: 'Inspect the Yes/No dossier answers and identify the secret animal!',
        clues: ['Q1: Is it a bird? → YES! (Can it fly? → NO!)', 'Q2: Does it swim expertly in freezing southern oceans? → YES!', 'Q3: Does it wear a black-and-white tuxedo feather coat? → YES!'],
        options: ['Penguin', 'Ostrich', 'Eagle', 'Polar Bear'],
        answerIndex: 0,
      },
      {
        prompt: 'Secret Invention — deduce from the Yes/No log!',
        clues: ['Q1: Does it use glass lenses or mirrors? → YES!', 'Q2: Do you look at tiny cells with it? → NO! You look at distant stars!', 'Q3: Galileo famously improved one in 1609! → YES!'],
        options: ['Telescope', 'Microscope', 'Binoculars', 'Camera'],
        answerIndex: 0,
      },
    ],
  },
  guess_the_connection: {
    id: 'guess_the_connection',
    mechanic: 'progressive_clues',
    stageName: 'Four-Clue Synthesis Arena',
    rounds: [
      {
        prompt: 'Find the hidden connection linking these clues!',
        clues: ['Clue 1: Mercury, Venus, Mars…', 'Clue 2: Each orbits our star in an ellipse…', 'Clue 3: Earth is the third one out!'],
        options: ['Planets of our Solar System', 'Types of Volcanoes', 'World Oceans', 'Musical Notes'],
        answerIndex: 0,
      },
      {
        prompt: 'Find the hidden connection #2!',
        clues: ['Clue 1: Python, TypeScript, Scratch…', 'Clue 2: Used to write games, apps, and robotics instructions…', 'Clue 3: Learned right inside Coding Lab!'],
        options: ['Programming Languages', 'Board Games', 'Ancient Cities', 'Constellations'],
        answerIndex: 0,
      },
      {
        prompt: 'Find the hidden connection #3!',
        clues: ['Clue 1: Nile, Amazon, Yangtze, Niger…', 'Clue 2: They carve valleys and flow toward seas…', 'Clue 3: Essential freshwater lifelines across continents!'],
        options: ['Great World Rivers', 'Mountain Peaks', 'Desert Plateaus', 'Island Chains'],
        answerIndex: 0,
      },
    ],
  },
};
