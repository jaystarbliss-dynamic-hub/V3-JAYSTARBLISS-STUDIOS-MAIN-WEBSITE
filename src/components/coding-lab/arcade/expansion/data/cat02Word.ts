/**
 * Category 2: Word and Language Games (Games 21..40)
 * 20 bespoke word & language games across 5 real interactive mechanics:
 *  - 'tile_build': unscramble, forge, spellbound, missing vowels, prefix/suffix, compound fusion
 *  - 'ladder': live 1-letter-change word morphing & rapid pivot
 *  - 'word_grid': interactive 6x6 clickable voxel word search & connected grid hunt
 *  - 'order_blocks': click-to-order story planks & grammar sentence blocks
 *  - 'semantic_match': rhyme chains, idioms, synonym switch, opposite day, caption clash, dictionary, syllable sorter, story endings
 */

export type WordMechanic =
  | 'tile_build'
  | 'ladder'
  | 'word_grid'
  | 'order_blocks'
  | 'semantic_match';

export interface WordRound {
  prompt: string;
  clue?: string;
  // tile_build
  targetWord?: string;
  tilePool?: string[];
  lockedPattern?: string; // e.g. 'P_R_M_D' for missing_vowels or '_A_K_'
  // ladder
  startWord?: string;
  goalWord?: string;
  validStepWords?: string[];
  maxSteps?: number;
  // word_grid (6x6)
  gridRows?: string[];
  hiddenWords?: string[];
  // order_blocks
  orderedParts?: string[];
  // semantic_match
  highlightSentence?: string;
  options?: string[];
  answerIndex?: number;
  explanation?: string;
}

export interface WordGameSpec {
  id: string;
  mechanic: WordMechanic;
  venue: string;
  badge: string;
  rounds: WordRound[];
}

export const WORD_GAME_SPECS: Record<string, WordGameSpec> = {
  anagram_market: {
    id: 'anagram_market',
    mechanic: 'tile_build',
    venue: 'Voxel Spice Market',
    badge: 'Unscramble Stall',
    rounds: [
      { prompt: 'Customer wants a sweet orchard fruit.', clue: 'Crisp red or green snack', targetWord: 'APPLE', tilePool: ['P', 'L', 'A', 'E', 'P'] },
      { prompt: 'Order #2: Warm morning bakery loaf.', clue: 'Sliced for sandwiches', targetWord: 'BREAD', tilePool: ['D', 'A', 'B', 'R', 'E'] },
      { prompt: 'Order #3: Golden beeswax jar.', clue: 'Sweet amber drizzle', targetWord: 'HONEY', tilePool: ['Y', 'O', 'N', 'H', 'E'] },
      { prompt: 'Order #4: Fragrant market spice.', clue: 'Goes great in cocoa or curry', targetWord: 'GINGER', tilePool: ['R', 'G', 'N', 'I', 'E', 'G'] },
      { prompt: 'Order #5: Hand-woven market carrier.', clue: 'Holds all your groceries', targetWord: 'BASKET', tilePool: ['T', 'K', 'B', 'S', 'E', 'A'] },
    ],
  },
  word_ladder_workshop: {
    id: 'word_ladder_workshop',
    mechanic: 'ladder',
    venue: 'Letter Joinery Bench',
    badge: '1-Letter Morph',
    rounds: [
      {
        prompt: 'Morph COLD into WARM by changing 1 letter at a time.',
        clue: 'Try COLD → CORD → WORD → WORM → WARM',
        startWord: 'COLD',
        goalWord: 'WARM',
        validStepWords: ['CORD', 'WORD', 'WORM', 'WARD', 'CARD', 'WARM', 'GOLD', 'BOLD', 'FOLD', 'HOLD', 'WOLD', 'WORE', 'WARE', 'CARE', 'CORE'],
        maxSteps: 5,
      },
      {
        prompt: 'Morph CAT into DOG in 3 steps.',
        clue: 'Try CAT → COT → DOT → DOG',
        startWord: 'CAT',
        goalWord: 'DOG',
        validStepWords: ['COT', 'DOT', 'DOG', 'COG', 'BAT', 'BAG', 'BOG', 'BOT', 'HOT', 'HOG', 'LOG', 'LOT', 'DIG', 'DAG', 'RAG'],
        maxSteps: 4,
      },
      {
        prompt: 'Morph HEAD into TAIL.',
        clue: 'Try HEAD → HEAL → TEAL → TELL → TALL → TAIL',
        startWord: 'HEAD',
        goalWord: 'TAIL',
        validStepWords: ['HEAL', 'TEAL', 'TELL', 'TALL', 'TAIL', 'HELD', 'HELL', 'HALL', 'HAIL', 'REAL', 'READ', 'LEAD', 'SEAL', 'SELL', 'SAIL', 'FAIL', 'FALL', 'MAIL', 'MALL', 'PAIL', 'PALL', 'TALE', 'BALE', 'BALL', 'BAIL'],
        maxSteps: 6,
      },
      {
        prompt: 'Morph STONE into SHINE.',
        clue: 'Try STONE → SHONE → SHINE',
        startWord: 'STONE',
        goalWord: 'SHINE',
        validStepWords: ['SHONE', 'SHINE', 'STORE', 'SHORE', 'SHIRE', 'STOVE', 'SHOVE', 'ALONE', 'CLONE', 'PHONE', 'SPINE', 'SWINE'],
        maxSteps: 4,
      },
    ],
  },
  rhyme_time: {
    id: 'rhyme_time',
    mechanic: 'semantic_match',
    venue: 'Verse Amphitheatre',
    badge: 'Rhyme Chain',
    rounds: [
      { prompt: 'Pick the perfect rhyme for "BRIGHT":', highlightSentence: 'The voxel lantern glows so BRIGHT…', options: ['KNIGHT', 'BRICK', 'BRIDGE', 'BRAID'], answerIndex: 0, explanation: 'BRIGHT and KNIGHT share the exact "-ight" vowel and ending sound.' },
      { prompt: 'Pick the true rhyme for "STREAM":', highlightSentence: 'Boats drift gently down the STREAM…', options: ['STORM', 'GLEAM', 'STONE', 'STRAP'], answerIndex: 1, explanation: 'STREAM and GLEAM both end with the "-eam" sound.' },
      { prompt: 'Pick the multi-syllable rhyme for "TREASURE":', highlightSentence: 'Every map reveals a TREASURE…', options: ['MEASURE', 'TEACHER', 'CREATURE', 'WEATHER'], answerIndex: 0, explanation: 'TREASURE and MEASURE match both stressed vowel and ending syllables.' },
      { prompt: 'Pick the rhyme for "MOUNTAIN":', highlightSentence: 'Snow falls softly on the MOUNTAIN…', options: ['CURTAIN', 'FOUNTAIN', 'CAPTAIN', 'LANTERN'], answerIndex: 1, explanation: 'MOUNTAIN and FOUNTAIN rhyme cleanly.' },
      { prompt: 'Pick the rhyme for "COMPASS":', highlightSentence: 'Wait—which word rhymes best with "GLOWING"?', options: ['FLOWING', 'GROWN', 'GLOVE', 'CLOWN'], answerIndex: 0, explanation: 'GLOWING and FLOWING share the "-owing" rhyme.' },
    ],
  },
  letter_forge: {
    id: 'letter_forge',
    mechanic: 'tile_build',
    venue: 'Ember Anvil Forge',
    badge: 'Word Smelting',
    rounds: [
      { prompt: 'Forge a 5-letter glowing metal tool from the anvil tiles.', clue: 'Creates bright light in caves', targetWord: 'TORCH', tilePool: ['T', 'O', 'R', 'C', 'H', 'S', 'A'] },
      { prompt: 'Forge a 5-letter blacksmith block.', clue: 'Heavy iron workbench', targetWord: 'ANVIL', tilePool: ['A', 'N', 'V', 'I', 'L', 'E', 'T'] },
      { prompt: 'Forge a 6-letter gleaming crystal.', clue: 'Clear mineral prism', targetWord: 'QUARTZ', tilePool: ['Q', 'U', 'A', 'R', 'T', 'Z', 'E'] },
      { prompt: 'Forge a 6-letter protective gear piece.', clue: 'Blocks arrows and sparks', targetWord: 'SHIELD', tilePool: ['S', 'H', 'I', 'E', 'L', 'D', 'O'] },
      { prompt: 'Forge a 6-letter fiery furnace glow.', clue: 'Glowing coal pieces', targetWord: 'EMBERS', tilePool: ['E', 'M', 'B', 'E', 'R', 'S', 'T'] },
    ],
  },
  word_grid_explorer: {
    id: 'word_grid_explorer',
    mechanic: 'word_grid',
    venue: 'Temple Letter Ruins',
    badge: '6×6 Grid Hunt',
    rounds: [
      {
        prompt: 'Find all 3 temple words hidden across rows or columns!',
        clue: 'Click the letters of each word in order.',
        gridRows: [
          'MAPQRT',
          'GOLDUV',
          'XKPWLE',
          'JADEKM',
          'ZBNQOP',
          'TRUVWX',
        ],
        hiddenWords: ['MAP', 'GOLD', 'JADE'],
      },
      {
        prompt: 'Uncover 3 expedition words in the stone slab!',
        clue: 'Check horizontal and vertical lines.',
        gridRows: [
          'CAVEQK',
          'RUXPTO',
          'UWMBRU',
          'IKEYCN',
          'NKLDHF',
          'ARCHSZ',
        ],
        hiddenWords: ['CAVE', 'KEY', 'ARCH'],
      },
      {
        prompt: 'Find the final 3 ancient relics!',
        clue: 'Scan rows 1, 3, and 5.',
        gridRows: [
          'RELICW',
          'QZXVBN',
          'KRUNEL',
          'MNBVCX',
          'CROWNQ',
          'PLKJHV',
        ],
        hiddenWords: ['RELIC', 'RUNE', 'CROWN'],
      },
    ],
  },
  spellbound_tiles: {
    id: 'spellbound_tiles',
    mechanic: 'tile_build',
    venue: 'Enchanted Scriptorium',
    badge: 'Precision Spelling',
    rounds: [
      { prompt: 'Spell the word for a regular musical beat.', clue: 'R-H-Y-T-H-M', targetWord: 'RHYTHM', tilePool: ['R', 'H', 'Y', 'T', 'H', 'M', 'E', 'I'] },
      { prompt: 'Spell the word for a towering stone archive.', clue: 'Where books live', targetWord: 'LIBRARY', tilePool: ['L', 'I', 'B', 'R', 'A', 'R', 'Y', 'E'] },
      { prompt: 'Spell the word meaning "definitely needed".', clue: 'One C, two S’s', targetWord: 'NECESSARY', tilePool: ['N', 'E', 'C', 'E', 'S', 'S', 'A', 'R', 'Y'] },
      { prompt: 'Spell the word for a sparkling sky rock.', clue: 'Shoots across night skies', targetWord: 'METEOR', tilePool: ['M', 'E', 'T', 'E', 'O', 'R', 'A', 'I'] },
      { prompt: 'Spell the word for a curved geometric rainbow.', clue: 'Seven-colour sky arc', targetWord: 'SPECTRUM', tilePool: ['S', 'P', 'E', 'C', 'T', 'R', 'U', 'M'] },
    ],
  },
  story_scrambler: {
    id: 'story_scrambler',
    mechanic: 'order_blocks',
    venue: 'Storybook Loft',
    badge: 'Plot Sequence',
    rounds: [
      {
        prompt: 'Order the 4 planks of "The Paper Lantern" from start to finish.',
        orderedParts: [
          'Mina folded golden bamboo strips into a tiny cube frame.',
          'She painted starry constellations across four rice-paper panels.',
          'At dusk, she placed a glowing LED tea-light safely inside.',
          'The whole courtyard applauded as her lantern floated above the pond.',
        ],
      },
      {
        prompt: 'Order the 4 planks of "The Robot Seed".',
        orderedParts: [
          'Tobi found a rusted pocket rover beneath the greenhouse bench.',
          'He replaced its flat battery and polished its solar visor.',
          'The rover whirred awake and rolled straight to a dry flowerbed.',
          'By morning, tiny green sprouts appeared wherever it watered.',
        ],
      },
      {
        prompt: 'Order the 4 planks of "The Harbour Foghorn".',
        orderedParts: [
          'A thick silver fog rolled across Driftvale Bay before sunset.',
          'Captain Noor noticed the ferry could no longer spot the pier.',
          'She climbed the lighthouse stairs and sounded three steady horn blasts.',
          'Guided by the rhythm, the ferry docked safely with cheering passengers.',
        ],
      },
    ],
  },
  idiom_illustrator: {
    id: 'idiom_illustrator',
    mechanic: 'semantic_match',
    venue: 'Proverb Atelier',
    badge: 'Idiom Decoder',
    rounds: [
      { prompt: 'What does "break the ice" really mean?', highlightSentence: 'Sam told a cheerful joke to break the ice at the new coding club.', options: ['Help everyone feel comfortable and start talking', 'Freeze water into voxel blocks', 'Cancel the meeting early', 'Drop something cold on the floor'], answerIndex: 0, explanation: '"Break the ice" means easing awkwardness in a new group.' },
      { prompt: 'What does "hit the nail on the head" mean?', highlightSentence: 'Your bug diagnosis hit the nail on the head!', options: ['Use a carpenter hammer', 'Identify the exact truth or solution', 'Make a loud noise', 'Start building a roof'], answerIndex: 1, explanation: 'It means getting something 100% accurate.' },
      { prompt: 'What does "once in a blue moon" mean?', highlightSentence: 'Comets this bright appear once in a blue moon.', options: ['Every single evening', 'Very rarely', 'Only when it rains', 'At noon sharp'], answerIndex: 1, explanation: '"Once in a blue moon" describes something extremely rare.' },
      { prompt: 'What does "spill the beans" mean?', highlightSentence: 'Don’t spill the beans about Grandma’s surprise party!', options: ['Cook soup for dinner', 'Accidentally reveal a secret', 'Plant seeds in rows', 'Count coins quickly'], answerIndex: 1, explanation: 'Spilling the beans means letting a secret slip out.' },
      { prompt: 'What does "burning the midnight oil" mean?', highlightSentence: 'The inventors were burning the midnight oil before Demo Day.', options: ['Cooking late breakfast', 'Working or studying late into the night', 'Turning off all lamps', 'Lighting a campfire outdoors'], answerIndex: 1, explanation: 'It refers to staying up late working hard.' },
    ],
  },
  synonym_switch: {
    id: 'synonym_switch',
    mechanic: 'semantic_match',
    venue: 'Lexicon Plaza',
    badge: 'Context Upgrade',
    rounds: [
      { prompt: 'Upgrade the word [BIG] with the sharpest synonym:', highlightSentence: 'The explorers stood beneath a [BIG] stone archway.', options: ['COLOSSAL', 'TINY', 'FRAGILE', 'HASTY'], answerIndex: 0, explanation: 'COLOSSAL conveys grand architectural scale.' },
      { prompt: 'Upgrade [FAST] in this sentence:', highlightSentence: 'The [FAST] messenger crossed three bridges before noon.', options: ['SWIFT', 'CLUMSY', 'QUIET', 'STEEP'], answerIndex: 0, explanation: 'SWIFT is an exact, vivid synonym for fast.' },
      { prompt: 'Upgrade [HAPPY] in this sentence:', highlightSentence: 'The team felt [HAPPY] when the rover landed safely.', options: ['ELATED', 'WEARY', 'DOUBTFUL', 'STERN'], answerIndex: 0, explanation: 'ELATED means thrilled and deeply happy.' },
      { prompt: 'Upgrade [BRAVE] in this sentence:', highlightSentence: 'A [BRAVE] diver repaired the deep reef sensor.', options: ['FEARLESS', 'TIMID', 'BORED', 'CURVED'], answerIndex: 0, explanation: 'FEARLESS matches courageous bravery.' },
      { prompt: 'Upgrade [CLEVER] in this sentence:', highlightSentence: 'She designed a [CLEVER] gear mechanism using only 3 wheels.', options: ['INGENIOUS', 'ORDINARY', 'LOUD', 'DAMP'], answerIndex: 0, explanation: 'INGENIOUS describes brilliant, inventive cleverness.' },
    ],
  },
  opposite_day: {
    id: 'opposite_day',
    mechanic: 'semantic_match',
    venue: 'Flip-Sign Arena',
    badge: 'Antonym Flip',
    rounds: [
      { prompt: 'Flip [ANCIENT] to its exact opposite:', highlightSentence: 'Gallery Sign: ANCIENT → ???', options: ['MODERN', 'DUSTY', 'TALL', 'CARVED'], answerIndex: 0, explanation: 'MODERN is the direct antonym of ANCIENT.' },
      { prompt: 'Flip [SCARCE] to its exact opposite:', highlightSentence: 'Market Sign: SCARCE → ???', options: ['ABUNDANT', 'RARE', 'EMPTY', 'COSTLY'], answerIndex: 0, explanation: 'ABUNDANT means plentiful—the opposite of SCARCE.' },
      { prompt: 'Flip [TRANSPARENT] to its exact opposite:', highlightSentence: 'Window Sign: TRANSPARENT → ???', options: ['OPAQUE', 'GLOSSY', 'BRIGHT', 'CLEAN'], answerIndex: 0, explanation: 'OPAQUE blocks light, opposite of TRANSPARENT.' },
      { prompt: 'Flip [CAUTIOUS] to its exact opposite:', highlightSentence: 'Trail Sign: CAUTIOUS → ???', options: ['RECKLESS', 'CAREFUL', 'CALM', 'POLITE'], answerIndex: 0, explanation: 'RECKLESS is the direct antonym of CAUTIOUS.' },
      { prompt: 'Flip [EXPAND] to its exact opposite:', highlightSentence: 'Lab Sign: EXPAND → ???', options: ['CONTRACT', 'STRETCH', 'INFLATE', 'CLIMB'], answerIndex: 0, explanation: 'CONTRACT means shrink or draw inward.' },
    ],
  },
  missing_vowels: {
    id: 'missing_vowels',
    mechanic: 'tile_build',
    venue: 'Botanical Vowel Garden',
    badge: 'Restore A-E-I-O-U',
    rounds: [
      { prompt: 'Restore the vowels in: G _ R D _ N', clue: 'Where flowers and vegetables grow', lockedPattern: 'G_RD_N', targetWord: 'GARDEN', tilePool: ['A', 'E', 'I', 'O', 'U', 'E'] },
      { prompt: 'Restore the vowels in: C _ M P _ S S', clue: 'Points toward magnetic north', lockedPattern: 'C_MP_SS', targetWord: 'COMPASS', tilePool: ['A', 'E', 'I', 'O', 'U', 'A'] },
      { prompt: 'Restore the vowels in: V _ L C _ N _', clue: 'Mountain with molten magma inside', lockedPattern: 'V_LC_N_', targetWord: 'VOLCANO', tilePool: ['A', 'E', 'I', 'O', 'O', 'U'] },
      { prompt: 'Restore the vowels in: L _ N T _ R N', clue: 'Portable glowing light source', lockedPattern: 'L_NT_RN', targetWord: 'LANTERN', tilePool: ['A', 'E', 'I', 'O', 'U', 'A'] },
      { prompt: 'Restore the vowels in: P _ R _ M _ D', clue: 'Triangular ancient monument', lockedPattern: 'P_R_M_D', targetWord: 'PYRAMID', tilePool: ['A', 'E', 'I', 'O', 'U', 'Y'] },
    ],
  },
  sentence_builder: {
    id: 'sentence_builder',
    mechanic: 'order_blocks',
    venue: 'Syntax Workshop',
    badge: 'Grammar Blocks',
    rounds: [
      {
        prompt: 'Assemble these voxel blocks into a crisp sentence.',
        orderedParts: ['The clever fox', 'leapt swiftly', 'over the mossy', 'garden wall.'],
      },
      {
        prompt: 'Build a smooth science sentence.',
        orderedParts: ['Every morning,', 'solar panels', 'capture bright sunlight', 'for the lab.'],
      },
      {
        prompt: 'Build a well-punctuated adventure sentence.',
        orderedParts: ['Before sunset,', 'our crew charted', 'three crystal islands', 'on the map.'],
      },
      {
        prompt: 'Build a clear coding sentence.',
        orderedParts: ['Clean functions', 'make complex games', 'much easier', 'to test and share.'],
      },
    ],
  },
  word_search_safari: {
    id: 'word_search_safari',
    mechanic: 'word_grid',
    venue: 'Savanna Canopy Grid',
    badge: 'Safari Search',
    rounds: [
      {
        prompt: 'Spot 3 savanna animals hidden in the voxel grass!',
        clue: 'Look horizontally across rows 1, 3, and 6.',
        gridRows: [
          'LIONQW',
          'PKMNBV',
          'ZEBRAT',
          'DFGHJK',
          'QWERTY',
          'PUMALP',
        ],
        hiddenWords: ['LION', 'ZEBRA', 'PUMA'],
      },
      {
        prompt: 'Spot 3 forest creatures in the canopy grid!',
        clue: 'Check rows and columns carefully.',
        gridRows: [
          'WOLFTR',
          'XCVBNM',
          'OWLQWE',
          'ASDFGH',
          'DEERZX',
          'UIOPLK',
        ],
        hiddenWords: ['WOLF', 'OWL', 'DEER'],
      },
      {
        prompt: 'Spot 3 marine explorers in the tide grid!',
        clue: 'Scan rows 1, 4, and 6.',
        gridRows: [
          'ORCAPL',
          'MNBVCX',
          'ZXCVBN',
          'SEALQW',
          'RTYUIO',
          'CRABDF',
        ],
        hiddenWords: ['ORCA', 'SEAL', 'CRAB'],
      },
    ],
  },
  caption_clash: {
    id: 'caption_clash',
    mechanic: 'semantic_match',
    venue: 'Diorama Press Gallery',
    badge: 'Headline Match',
    rounds: [
      { prompt: 'Diorama: A tiny voxel cat wearing a conductor hat beside a toy steam train.', highlightSentence: 'Choose the sharpest gallery caption:', options: ['All Aboard the Purr Express', 'Quiet Library Afternoon', 'Deep Sea Submarine Dive', 'Winter Skiing Championship'], answerIndex: 0, explanation: 'Captures both the cat and train conductor scene with wit.' },
      { prompt: 'Diorama: An astronaut planting a sunflower inside a glowing glass moon dome.', highlightSentence: 'Choose the sharpest gallery caption:', options: ['First Bloom on the Lunar Frontier', 'Busy Downtown Traffic Jam', 'Ancient Desert Pyramid Builders', 'Rainy Day Umbrella Repair'], answerIndex: 0, explanation: 'Matches the lunar greenhouse sunflower perfectly.' },
      { prompt: 'Diorama: Two robots carefully balancing a five-tier birthday cake on a skateboard.', highlightSentence: 'Choose the sharpest gallery caption:', options: ['High-Risk Bakery Delivery', 'Silent Mountain Meditation', 'Medieval Chess Tournament', 'Calm Harbour Fishing'], answerIndex: 0, explanation: 'Directly reflects the playful precarious cake transport.' },
      { prompt: 'Diorama: A fox with spectacles reading a glowing map under a mushroom lamp.', highlightSentence: 'Choose the sharpest gallery caption:', options: ['Midnight Trail Planning', 'Rocket Launch Countdown', 'Sandcastle Competition', 'Orchestra Rehearsal'], answerIndex: 0, explanation: 'Evokes the cozy woodland map study.' },
    ],
  },
  dictionary_detective: {
    id: 'dictionary_detective',
    mechanic: 'semantic_match',
    venue: 'Archive Reference Desk',
    badge: 'True Definition',
    rounds: [
      { prompt: 'Find the REAL definition of "CARTOGRAPHY":', highlightSentence: 'Headword: CARTOGRAPHY (noun)', options: ['The art and science of drawing maps', 'Collecting wooden toy carts', 'Writing music for piano', 'Measuring ocean temperatures'], answerIndex: 0, explanation: 'Cartography is map-making.' },
      { prompt: 'Find the REAL definition of "LUMINOUS":', highlightSentence: 'Headword: LUMINOUS (adjective)', options: ['Emitting or reflecting bright steady light', 'Extremely heavy and slow', 'Made from woven wool', 'Folded into eight equal parts'], answerIndex: 0, explanation: 'Luminous comes from Latin "lumen" (light).' },
      { prompt: 'Find the REAL definition of "RESILIENT":', highlightSentence: 'Headword: RESILIENT (adjective)', options: ['Able to recover quickly from challenges', 'Refusing to listen to music', 'Always shining blue', 'Living only in caves'], answerIndex: 0, explanation: 'Resilient describes bouncing back strong.' },
      { prompt: 'Find the REAL definition of "NOCTURNAL":', highlightSentence: 'Headword: NOCTURNAL (adjective)', options: ['Active mainly during the night', 'Growing near waterfalls', 'Built out of sandstone', 'Measured in kilometres'], answerIndex: 0, explanation: 'Nocturnal creatures like owls are active at night.' },
      { prompt: 'Find the REAL definition of "CHRONOLOGY":', highlightSentence: 'Headword: CHRONOLOGY (noun)', options: ['Arrangement of events in order of time', 'Study of metallic crystals', 'Painting with bright chalk', 'Sailing against strong winds'], answerIndex: 0, explanation: 'Chronology tracks timeline order.' },
    ],
  },
  syllable_sorter: {
    id: 'syllable_sorter',
    mechanic: 'semantic_match',
    venue: 'Phonics Conveyor',
    badge: 'Beat Counter',
    rounds: [
      { prompt: 'How many syllables are in "WATERFALL"?', highlightSentence: 'Clap it out: WA · TER · FALL', options: ['1 Syllable', '2 Syllables', '3 Syllables', '4 Syllables'], answerIndex: 2, explanation: 'WA-TER-FALL has 3 crisp syllables.' },
      { prompt: 'How many syllables are in "BRIDGE"?', highlightSentence: 'Word Crate: BRIDGE', options: ['1 Syllable', '2 Syllables', '3 Syllables', '4 Syllables'], answerIndex: 0, explanation: 'BRIDGE is a single-syllable word.' },
      { prompt: 'How many syllables are in "IMAGINATION"?', highlightSentence: 'Clap carefully: I · MA · GI · NA · TION? Wait—count "DISCOVERY"!', options: ['2 Syllables', '3 Syllables', '4 Syllables', '5 Syllables'], answerIndex: 2, explanation: 'DIS-COV-ER-Y has 4 syllables.' },
      { prompt: 'How many syllables are in "COMPASS"?', highlightSentence: 'Word Crate: COMPASS', options: ['1 Syllable', '2 Syllables', '3 Syllables', '4 Syllables'], answerIndex: 1, explanation: 'COM-PASS has 2 syllables.' },
      { prompt: 'How many syllables are in "ADVENTURE"?', highlightSentence: 'Word Crate: ADVENTURE', options: ['2 Syllables', '3 Syllables', '4 Syllables', '5 Syllables'], answerIndex: 1, explanation: 'AD-VEN-TURE has 3 syllables.' },
    ],
  },
  prefix_and_suffix_factory: {
    id: 'prefix_and_suffix_factory',
    mechanic: 'tile_build',
    venue: 'Morpheme Assembly Line',
    badge: 'Affix Builder',
    rounds: [
      { prompt: 'Combine blocks to mean "BUILD AGAIN":', clue: 'Prefix RE + root BUILD', targetWord: 'REBUILD', tilePool: ['RE', 'UN', 'PRE', 'BUILD', 'PLAY', 'FUL'] },
      { prompt: 'Combine blocks to mean "FULL OF HOPE":', clue: 'Root HOPE + suffix FUL', targetWord: 'HOPEFUL', tilePool: ['HOPE', 'CARE', 'LESS', 'FUL', 'UN', 'DIS'] },
      { prompt: 'Combine blocks to mean "NOT KNOWN":', clue: 'Prefix UN + root KNOWN', targetWord: 'UNKNOWN', tilePool: ['UN', 'RE', 'KNOWN', 'SEEN', 'ING', 'LY'] },
      { prompt: 'Combine blocks to mean "WITHOUT FEAR":', clue: 'Root FEAR + suffix LESS', targetWord: 'FEARLESS', tilePool: ['FEAR', 'BRAVE', 'LESS', 'FUL', 'PRE', 'MENT'] },
      { prompt: 'Combine blocks to mean "VIEW BEFOREHAND":', clue: 'Prefix PRE + root VIEW', targetWord: 'PREVIEW', tilePool: ['PRE', 'MIS', 'VIEW', 'READ', 'ABLE', 'ER'] },
    ],
  },
  compound_word_crafter: {
    id: 'compound_word_crafter',
    mechanic: 'tile_build',
    venue: 'Word Fusion Bench',
    badge: 'Compound Craft',
    rounds: [
      { prompt: 'Fuse two blocks to make a coastal tower with a beacon.', clue: 'LIGHT + HOUSE', targetWord: 'LIGHTHOUSE', tilePool: ['LIGHT', 'SUN', 'HOUSE', 'BOAT', 'STAR', 'BOOK'] },
      { prompt: 'Fuse two blocks to make a glowing nocturnal insect.', clue: 'FIRE + FLY', targetWord: 'FIREFLY', tilePool: ['FIRE', 'RAIN', 'FLY', 'FISH', 'DROP', 'WOOD'] },
      { prompt: 'Fuse two blocks to make a colorful arc after rain.', clue: 'RAIN + BOW', targetWord: 'RAINBOW', tilePool: ['RAIN', 'SNOW', 'BOW', 'STORM', 'CLOUD', 'FALL'] },
      { prompt: 'Fuse two blocks to make a pocket page-saver.', clue: 'BOOK + MARK', targetWord: 'BOOKMARK', tilePool: ['BOOK', 'NOTE', 'MARK', 'CASE', 'SHELF', 'PEN'] },
      { prompt: 'Fuse two blocks to make a tall yellow garden bloom.', clue: 'SUN + FLOWER', targetWord: 'SUNFLOWER', tilePool: ['SUN', 'MOON', 'FLOWER', 'LIGHT', 'BEAM', 'SEED'] },
    ],
  },
  one_letter_change: {
    id: 'one_letter_change',
    mechanic: 'ladder',
    venue: 'Rapid Word Pivot',
    badge: 'Single Swap',
    rounds: [
      {
        prompt: 'Change 1 letter in SHIP to make a place where you buy goods.',
        clue: 'Swap the vowel I → O',
        startWord: 'SHIP',
        goalWord: 'SHOP',
        validStepWords: ['SHOP', 'CHIP', 'SLIP', 'SKIP', 'SNAP'],
        maxSteps: 2,
      },
      {
        prompt: 'Change 1 letter in MAKE to get a body of water.',
        clue: 'Swap M → L',
        startWord: 'MAKE',
        goalWord: 'LAKE',
        validStepWords: ['LAKE', 'BAKE', 'CAKE', 'TAKE', 'WAKE', 'LATE'],
        maxSteps: 2,
      },
      {
        prompt: 'Morph DARK → PARK → PART in 2 rapid pivots.',
        clue: 'First change D → P, then K → T',
        startWord: 'DARK',
        goalWord: 'PART',
        validStepWords: ['PARK', 'PART', 'DART', 'BARK', 'MARK', 'CART'],
        maxSteps: 3,
      },
      {
        prompt: 'Morph GAME → FAME → FATE in 2 rapid pivots.',
        clue: 'Swap G → F, then M → T',
        startWord: 'GAME',
        goalWord: 'FATE',
        validStepWords: ['FAME', 'FATE', 'GATE', 'GALE', 'LAME', 'LATE', 'NAME', 'SAME'],
        maxSteps: 3,
      },
    ],
  },
  story_ending_studio: {
    id: 'story_ending_studio',
    mechanic: 'semantic_match',
    venue: 'Writer’s Loft',
    badge: 'Plot Resolution',
    rounds: [
      {
        prompt: 'Clue: Every morning, Leo’s garden tomatoes vanished—except the ones painted green with chalk. Who was the culprit?',
        highlightSentence: 'Choose the ending that fits every clue planted in the story:',
        options: [
          'A cheeky parrot that only picked bright red ripe fruit!',
          'A submarine visiting from the ocean.',
          'A blizzard that froze the whole summer.',
          'A dragon flying through the library.',
        ],
        answerIndex: 0,
        explanation: 'Only a visual fruit-eater would skip the green-chalked tomatoes.'
      },
      {
        prompt: 'Clue: The clocktower chime stopped at 3:00 PM sharp, and a tiny pine cone fell out when Priya opened the gear door.',
        highlightSentence: 'Choose the most logical story resolution:',
        options: [
          'A squirrel had stored winter snacks right between the brass gears.',
          'The sun forgot to move across the sky.',
          'The bell turned into solid chocolate.',
          'Gravity stopped working in the plaza.',
        ],
        answerIndex: 0,
        explanation: 'A squirrel’s pine cone stash naturally explains the jammed gear at 3 PM.'
      },
      {
        prompt: 'Clue: The harbour map showed "Follow the shadow of the twin pines at sunrise." At noon, the crew found nothing.',
        highlightSentence: 'Choose the clever resolution:',
        options: [
          'They returned at dawn when the long morning shadow pointed directly to the chest.',
          'They painted the map a brighter colour.',
          'They sailed to a completely different continent.',
          'They asked a cloud to stand still.',
        ],
        answerIndex: 0,
        explanation: 'Shadows shift with the sun—returning at sunrise aligns the clue!'
      },
      {
        prompt: 'Clue: Nadia’s voice-activated robot only responded when she hummed softly, never when she shouted.',
        highlightSentence: 'Choose the satisfying engineering ending:',
        options: [
          'Its microphone sensitivity dial was tuned for musical pitch rather than volume.',
          'The robot only spoke on Tuesdays.',
          'Its wheels were made of marshmallows.',
          'The room had no ceiling.',
        ],
        answerIndex: 0,
        explanation: 'Frequency-tuned sensors explain why humming triggered it cleanly.'
      },
    ],
  },
};
