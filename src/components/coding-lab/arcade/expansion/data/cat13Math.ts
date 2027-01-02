/**
 * Category 13: Math, Numbers and Logic (Games 241..260)
 * 20 bespoke math & logic games across 5 interactive mechanics:
 *  - 'sudoku_4x4': playable 4x4 Sudoku / Logic Grid / Cross-Math solver
 *  - 'binary_bits': interactive 5-bit binary toggle switches (16, 8, 4, 2, 1)
 *  - 'number_grid': 4x4 prime hunt / bingo / times-table mosaic reveal
 *  - 'pyramid': interactive additive stone pyramid (each stone = sum of 2 below)
 *  - 'math_lab': interactive visual equation, fraction, clock, chart, probability & estimation lab
 */

export type MathMechanic = 'sudoku_4x4' | 'binary_bits' | 'number_grid' | 'pyramid' | 'math_lab';

export interface SudokuBoard {
  title: string;
  givens: number[]; // 16 numbers, 0 = editable
  solution: number[];
}

export interface NumberGridStage {
  title: string;
  prompt: string;
  cells: Array<{ label: string; isTarget: boolean }>; // 12 or 16 cells
}

export interface PyramidStage {
  title: string;
  base: [number, number, number]; // bottom 3 numbers -> mid [a+b, b+c], top [a+2b+c]
}

export interface MathLabStage {
  prompt: string;
  visualBadge: string;
  bars?: Array<{ label: string; value: number }>; // optional bar chart visual
  options: string[];
  answerIndex: number;
  explanation: string;
}

export interface MathGameSpec {
  id: string;
  mechanic: MathMechanic;
  venue: string;
  sudokuBoards?: SudokuBoard[];
  binaryTargets?: number[];
  numberGrids?: NumberGridStage[];
  pyramids?: PyramidStage[];
  labStages?: MathLabStage[];
}

export const MATH_GAME_SPECS: Record<string, MathGameSpec> = {
  number_pyramid: {
    id: 'number_pyramid',
    mechanic: 'pyramid',
    venue: 'Additive Stone Pyramid',
    pyramids: [
      { title: 'Pyramid 1: Meadow Stones', base: [4, 7, 5] },
      { title: 'Pyramid 2: Sandstone Steps', base: [9, 6, 8] },
      { title: 'Pyramid 3: Golden Apex', base: [12, 15, 11] },
    ],
  },
  prime_detective: {
    id: 'prime_detective',
    mechanic: 'number_grid',
    venue: 'Prime Number Vault',
    numberGrids: [
      {
        title: 'Vault 1: Tap ALL 5 Prime Numbers!',
        prompt: 'A prime has exactly 2 factors (1 and itself). Avoid 1 and composite numbers!',
        cells: [
          { label: '2', isTarget: true }, { label: '4', isTarget: false }, { label: '7', isTarget: true }, { label: '9', isTarget: false },
          { label: '11', isTarget: true }, { label: '15', isTarget: false }, { label: '17', isTarget: true }, { label: '21', isTarget: false },
          { label: '1', isTarget: false }, { label: '19', isTarget: true }, { label: '25', isTarget: false }, { label: '27', isTarget: false },
        ],
      },
      {
        title: 'Vault 2: Higher Primes (Tap ALL 4)!',
        prompt: 'Spot the 4 prime stones hidden among composites:',
        cells: [
          { label: '23', isTarget: true }, { label: '28', isTarget: false }, { label: '29', isTarget: true }, { label: '33', isTarget: false },
          { label: '35', isTarget: false }, { label: '31', isTarget: true }, { label: '39', isTarget: false }, { label: '41', isTarget: true },
          { label: '42', isTarget: false }, { label: '45', isTarget: false }, { label: '49', isTarget: false }, { label: '51', isTarget: false },
        ],
      },
    ],
  },
  fraction_kitchen: {
    id: 'fraction_kitchen',
    mechanic: 'math_lab',
    venue: 'Voxel Measuring Kitchen',
    labStages: [
      { prompt: 'A pancake recipe needs 1 cup of milk. You already poured 1/4 cup. How much more do you need?', visualBadge: '1 − 1/4 = ?', options: ['3/4 cup', '1/2 cup', '1/4 cup', '2/3 cup'], answerIndex: 0, explanation: '1 whole = 4/4, and 4/4 − 1/4 = 3/4 cup.' },
      { prompt: 'Which fraction is EQUIVALENT to 2/3?', visualBadge: 'EQUIVALENT FRACTION', options: ['4/6', '3/5', '2/6', '5/8'], answerIndex: 0, explanation: 'Multiply numerator & denominator by 2: 2/3 = 4/6.' },
      { prompt: 'You combine 1/2 cup of oats and 1/4 cup of berries. Total volume in the bowl?', visualBadge: '1/2 + 1/4', options: ['3/4 cup', '2/6 cup', '1/8 cup', '1 cup'], answerIndex: 0, explanation: '1/2 = 2/4, so 2/4 + 1/4 = 3/4 cup.' },
      { prompt: 'A pizza cut into 8 equal slices has 6 slices left. Simplify 6/8:', visualBadge: 'SIMPLIFY 6/8', options: ['3/4', '2/3', '1/2', '5/6'], answerIndex: 0, explanation: 'Divide top and bottom by 2 → 3/4.' },
    ],
  },
  equation_balance: {
    id: 'equation_balance',
    mechanic: 'math_lab',
    venue: 'Algebraic Fulcrum Scale',
    labStages: [
      { prompt: 'Balance the scale:  x + 7 = 19.  What is x?', visualBadge: 'x + 7 = 19', options: ['x = 12', 'x = 11', 'x = 14', 'x = 26'], answerIndex: 0, explanation: 'Subtract 7 from both sides: x = 12.' },
      { prompt: 'Balance the scale:  3x = 27.  What is x?', visualBadge: '3x = 27', options: ['x = 9', 'x = 7', 'x = 8', 'x = 24'], answerIndex: 0, explanation: 'Divide both sides by 3: 27 ÷ 3 = 9.' },
      { prompt: 'Balance the scale:  2x + 5 = 17.  What is x?', visualBadge: '2x + 5 = 17', options: ['x = 6', 'x = 5', 'x = 7', 'x = 11'], answerIndex: 0, explanation: '2x = 12, so x = 6.' },
      { prompt: 'Balance the scale:  4x − 4 = 20.  What is x?', visualBadge: '4x − 4 = 20', options: ['x = 6', 'x = 4', 'x = 5', 'x = 8'], answerIndex: 0, explanation: '4x = 24, so x = 6.' },
    ],
  },
  math_bingo: {
    id: 'math_bingo',
    mechanic: 'number_grid',
    venue: 'Arithmetic Bingo Hall',
    numberGrids: [
      {
        title: 'Bingo Card 1: Tap ALL Multiples of 6!',
        prompt: 'Find every number on the card divisible cleanly by 6:',
        cells: [
          { label: '12', isTarget: true }, { label: '14', isTarget: false }, { label: '18', isTarget: true }, { label: '20', isTarget: false },
          { label: '24', isTarget: true }, { label: '27', isTarget: false }, { label: '30', isTarget: true }, { label: '32', isTarget: false },
          { label: '36', isTarget: true }, { label: '40', isTarget: false }, { label: '44', isTarget: false }, { label: '50', isTarget: false },
        ],
      },
      {
        title: 'Bingo Card 2: Tap ALL Squares (n × n)!',
        prompt: 'Find the 4 perfect square numbers:',
        cells: [
          { label: '9', isTarget: true }, { label: '12', isTarget: false }, { label: '16', isTarget: true }, { label: '18', isTarget: false },
          { label: '20', isTarget: false }, { label: '25', isTarget: true }, { label: '30', isTarget: false }, { label: '36', isTarget: true },
          { label: '40', isTarget: false }, { label: '42', isTarget: false }, { label: '45', isTarget: false }, { label: '50', isTarget: false },
        ],
      },
    ],
  },
  sequence_smith: {
    id: 'sequence_smith',
    mechanic: 'math_lab',
    venue: 'Numeric Sequence Forge',
    labStages: [
      { prompt: 'Find the next number in the sequence:  3, 7, 11, 15, [ ? ]', visualBadge: '+4 ARITHMETIC', options: ['19', '18', '20', '21'], answerIndex: 0, explanation: 'Each step adds 4: 15 + 4 = 19.' },
      { prompt: 'Find the next term:  2, 6, 18, 54, [ ? ]', visualBadge: '×3 GEOMETRIC', options: ['162', '108', '72', '120'], answerIndex: 0, explanation: 'Each term triples: 54 × 3 = 162.' },
      { prompt: 'Find the next Fibonacci term:  1, 1, 2, 3, 5, 8, 13, [ ? ]', visualBadge: 'FIBONACCI RULE', options: ['21', '18', '20', '24'], answerIndex: 0, explanation: 'Add the previous two terms: 8 + 13 = 21.' },
      { prompt: 'Find the next square:  1, 4, 9, 16, 25, [ ? ]', visualBadge: 'n² SEQUENCE', options: ['36', '30', '35', '49'], answerIndex: 0, explanation: '6 × 6 = 36.' },
    ],
  },
  factor_forest: {
    id: 'factor_forest',
    mechanic: 'math_lab',
    venue: 'Prime Factor Woodland',
    labStages: [
      { prompt: 'What is the complete PRIME FACTORISATION of 24?', visualBadge: 'FACTOR TREE: 24', options: ['2 × 2 × 2 × 3', '2 × 3 × 5', '4 × 6', '2 × 2 × 3 × 3'], answerIndex: 0, explanation: '2 × 2 × 2 × 3 = 8 × 3 = 24 (all primes!).' },
      { prompt: 'What is the Greatest Common Factor (GCF) of 18 and 24?', visualBadge: 'GCF(18, 24)', options: ['6', '3', '9', '12'], answerIndex: 0, explanation: '6 divides both 18 (3×6) and 24 (4×6).' },
      { prompt: 'What is the prime factorisation of 30?', visualBadge: 'FACTOR TREE: 30', options: ['2 × 3 × 5', '2 × 2 × 7', '3 × 3 × 5', '5 × 6'], answerIndex: 0, explanation: '2 × 3 × 5 = 30, using only primes.' },
      { prompt: 'What is the Least Common Multiple (LCM) of 4 and 6?', visualBadge: 'LCM(4, 6)', options: ['12', '8', '24', '10'], answerIndex: 0, explanation: 'Multiples of 4: 4, 8, 12; multiples of 6: 6, 12.' },
    ],
  },
  geometry_jigsaw: {
    id: 'geometry_jigsaw',
    mechanic: 'math_lab',
    venue: 'Polygon Geometry Studio',
    labStages: [
      { prompt: 'Two angles of a triangle measure 50° and 60°. What is the third angle?', visualBadge: 'TRIANGLE SUM = 180°', options: ['70°', '80°', '60°', '90°'], answerIndex: 0, explanation: '180° − (50° + 60°) = 70°.' },
      { prompt: 'A voxel garden rectangle is 8 blocks long and 5 blocks wide. What is its AREA?', visualBadge: 'AREA = L × W', options: ['40 sq blocks', '26 sq blocks', '13 sq blocks', '80 sq blocks'], answerIndex: 0, explanation: 'Area = 8 × 5 = 40 square blocks.' },
      { prompt: 'What is the PERIMETER of that same 8 × 5 rectangle?', visualBadge: 'PERIMETER = 2(L+W)', options: ['26 blocks', '40 blocks', '13 blocks', '20 blocks'], answerIndex: 0, explanation: '8 + 5 + 8 + 5 = 26 blocks around the edge.' },
      { prompt: 'How many degrees are in a complete full turn around a circle?', visualBadge: 'FULL ROTATION', options: ['360°', '180°', '270°', '90°'], answerIndex: 0, explanation: 'Four 90° right angles make 360°.' },
    ],
  },
  probability_carnival: {
    id: 'probability_carnival',
    mechanic: 'math_lab',
    venue: 'Fairground Odds Booth',
    labStages: [
      { prompt: 'A bag holds 3 Gold blocks and 7 Blue blocks. What is the probability of drawing a Gold block?', visualBadge: '3 GOLD / 10 TOTAL', options: ['3/10 (30%)', '3/7 (43%)', '1/2 (50%)', '7/10 (70%)'], answerIndex: 0, explanation: '3 favourable outcomes out of 10 total = 3/10.' },
      { prompt: 'Roll a fair 6-sided voxel die once. What is the chance of rolling an EVEN number (2, 4, or 6)?', visualBadge: 'FAIR DIE', options: ['1/2 (50%)', '1/6 (17%)', '1/3 (33%)', '2/3 (67%)'], answerIndex: 0, explanation: '3 out of 6 faces are even → 3/6 = 1/2.' },
      { prompt: 'Flip two fair coins. What is the probability BOTH land Heads?', visualBadge: 'HH · HT · TH · TT', options: ['1/4 (25%)', '1/2 (50%)', '3/4 (75%)', '1/3 (33%)'], answerIndex: 0, explanation: 'Only 1 of the 4 equally likely pairs is HH.' },
      { prompt: 'A spinner has 8 equal wedges: 2 Red, 6 Green. Which colour is 3 times more likely?', visualBadge: 'SPINNER ODDS', options: ['Green (6/8 vs 2/8)', 'Red', 'Both equal', 'Neither'], answerIndex: 0, explanation: '6 is exactly 3 times 2.' },
    ],
  },
  sudoku_garden: {
    id: 'sudoku_garden',
    mechanic: 'sudoku_4x4',
    venue: '4×4 Garden Sudoku',
    sudokuBoards: [
      {
        title: 'Garden Plot 1 (Each Row, Col & 2×2 Box has 1–4)',
        givens: [1, 0, 3, 4, 3, 4, 0, 2, 2, 1, 4, 0, 0, 3, 2, 1],
        solution: [1, 2, 3, 4, 3, 4, 1, 2, 2, 1, 4, 3, 4, 3, 2, 1],
      },
      {
        title: 'Garden Plot 2 (Blossom Logic)',
        givens: [0, 3, 2, 1, 2, 1, 0, 3, 1, 0, 3, 2, 3, 2, 1, 0],
        solution: [4, 3, 2, 1, 2, 1, 4, 3, 1, 4, 3, 2, 3, 2, 1, 4],
      },
    ],
  },
  number_crossings: {
    id: 'number_crossings',
    mechanic: 'sudoku_4x4',
    venue: 'Cross-Math Stone Grid',
    sudokuBoards: [
      {
        title: 'Cross Grid 1 (Sum Every Row & Col to 10!)',
        givens: [2, 0, 1, 4, 1, 4, 0, 3, 4, 1, 3, 0, 0, 2, 4, 1],
        solution: [2, 3, 1, 4, 1, 4, 2, 3, 4, 1, 3, 2, 3, 2, 4, 1],
      },
      {
        title: 'Cross Grid 2 (Unique 1–4 Matrix)',
        givens: [3, 1, 0, 2, 0, 2, 3, 1, 1, 0, 2, 4, 2, 4, 1, 0],
        solution: [3, 1, 4, 2, 4, 2, 3, 1, 1, 3, 2, 4, 2, 4, 1, 3],
      },
    ],
  },
  equation_tuner: {
    id: 'equation_tuner',
    mechanic: 'math_lab',
    venue: 'Expression Target Lab',
    labStages: [
      { prompt: 'Which expression equals EXACTLY 24?', visualBadge: 'TARGET = 24', options: ['(5 + 3) × 3', '4 × 5 + 2', '30 − 8', '2 × 9 + 4'], answerIndex: 0, explanation: '(5 + 3) = 8, and 8 × 3 = 24!' },
      { prompt: 'Use Order of Operations (PEMDAS/BODMAS):  6 + 4 × 3 = ?', visualBadge: '6 + 4 × 3', options: ['18', '30', '24', '13'], answerIndex: 0, explanation: 'Multiply first: 4 × 3 = 12, then 6 + 12 = 18.' },
      { prompt: 'Which expression hits TARGET 36?', visualBadge: 'TARGET = 36', options: ['9 × (2 + 2)', '6 × 5 + 4', '40 − 6', '8 × 4 + 2'], answerIndex: 0, explanation: '9 × 4 = 36 exact!' },
      { prompt: 'Evaluate:  (20 − 8) ÷ 3 + 5 = ?', visualBadge: 'BRACKETS FIRST', options: ['9', '7', '11', '6'], answerIndex: 0, explanation: '12 ÷ 3 = 4, then 4 + 5 = 9.' },
    ],
  },
  base_converter_arcade: {
    id: 'base_converter_arcade',
    mechanic: 'binary_bits',
    venue: 'Binary & Hex Switchboard',
    binaryTargets: [5, 13, 21, 27],
  },
  pattern_prediction: {
    id: 'pattern_prediction',
    mechanic: 'math_lab',
    venue: 'Rule Extrapolation Lab',
    labStages: [
      { prompt: 'Machine rule: Input → Output:  2→5,  4→9,  6→13.  What does 10 output?', visualBadge: 'RULE: 2n + 1', options: ['21', '19', '20', '25'], answerIndex: 0, explanation: 'Rule is 2n + 1 → 2(10) + 1 = 21.' },
      { prompt: 'Step 1 has 1 block, Step 2 has 3, Step 3 has 6, Step 4 has 10. How many in Step 5?', visualBadge: 'TRIANGULAR NUMBERS', options: ['15', '14', '16', '12'], answerIndex: 0, explanation: 'Add 5 to Step 4: 10 + 5 = 15.' },
      { prompt: 'Rule: Input → Output:  3→9,  5→25,  7→49.  What does 8 output?', visualBadge: 'RULE: n²', options: ['64', '56', '16', '72'], answerIndex: 0, explanation: 'Each input is squared: 8 × 8 = 64.' },
      { prompt: 'Powers of 2:  2, 4, 8, 16, 32, 64, [ ? ]', visualBadge: 'BINARY DOUBLING', options: ['128', '96', '100', '120'], answerIndex: 0, explanation: '64 × 2 = 128.' },
    ],
  },
  multiplication_mosaic: {
    id: 'multiplication_mosaic',
    mechanic: 'number_grid',
    venue: 'Times-Table Pixel Canvas',
    numberGrids: [
      {
        title: 'Mosaic 1: Tap ALL Tiles That Equal 36!',
        prompt: 'Reveal the hidden mosaic pattern by clicking every product equal to 36:',
        cells: [
          { label: '6×6', isTarget: true }, { label: '7×5', isTarget: false }, { label: '4×9', isTarget: true }, { label: '8×4', isTarget: false },
          { label: '3×12', isTarget: true }, { label: '5×8', isTarget: false }, { label: '2×18', isTarget: true }, { label: '9×3', isTarget: false },
          { label: '1×36', isTarget: true }, { label: '6×7', isTarget: false }, { label: '4×8', isTarget: false }, { label: '5×7', isTarget: false },
        ],
      },
      {
        title: 'Mosaic 2: Tap ALL Tiles That Equal 48!',
        prompt: 'Tap every multiplication block whose answer is 48:',
        cells: [
          { label: '6×8', isTarget: true }, { label: '7×7', isTarget: false }, { label: '4×12', isTarget: true }, { label: '9×5', isTarget: false },
          { label: '3×16', isTarget: true }, { label: '8×5', isTarget: false }, { label: '2×24', isTarget: true }, { label: '6×9', isTarget: false },
          { label: '7×6', isTarget: false }, { label: '9×6', isTarget: false }, { label: '5×10', isTarget: false }, { label: '4×11', isTarget: false },
        ],
      },
    ],
  },
  logic_grid_numbers: {
    id: 'logic_grid_numbers',
    mechanic: 'sudoku_4x4',
    venue: 'Constraint Logic Matrix',
    sudokuBoards: [
      {
        title: 'Matrix 1: Every Row, Col & Box = {1, 2, 3, 4}',
        givens: [4, 0, 1, 3, 1, 3, 4, 0, 0, 4, 2, 1, 2, 1, 0, 4],
        solution: [4, 2, 1, 3, 1, 3, 4, 2, 3, 4, 2, 1, 2, 1, 3, 4],
      },
    ],
  },
  timekeeper_challenge: {
    id: 'timekeeper_challenge',
    mechanic: 'math_lab',
    venue: 'Clocktower Duration Lab',
    labStages: [
      { prompt: 'A coding workshop starts at 2:35 PM and runs for 45 minutes. When does it end?', visualBadge: '2:35 PM + 45 MIN', options: ['3:20 PM', '3:15 PM', '3:30 PM', '3:10 PM'], answerIndex: 0, explanation: '25 mins reaches 3:00 PM, plus 20 mins = 3:20 PM.' },
      { prompt: 'A ferry departs at 09:40 and arrives at 11:15. How long was the crossing?', visualBadge: '09:40 → 11:15', options: ['1 hour 35 minutes', '1 hour 25 minutes', '2 hours 15 minutes', '55 minutes'], answerIndex: 0, explanation: '09:40 to 10:40 is 1 hr, plus 35 min = 1 hr 35 min.' },
      { prompt: 'How many minutes are in 2.5 hours?', visualBadge: '2.5 HOURS', options: ['150 minutes', '120 minutes', '125 minutes', '180 minutes'], answerIndex: 0, explanation: '2 × 60 + 30 = 150 minutes.' },
      { prompt: 'What angle separates the clock hands at exactly 3:00?', visualBadge: 'ANALOG CLOCK 3:00', options: ['90° (Right Angle)', '60°', '120°', '180°'], answerIndex: 0, explanation: '3 hours out of 12 is 1/4 of 360° = 90°.' },
    ],
  },
  budget_builder: {
    id: 'budget_builder',
    mechanic: 'math_lab',
    venue: 'Voxel Financial Planner',
    labStages: [
      { prompt: 'You have ₦5,000 for Robotics Club snacks. You buy 3 trays at ₦1,200 each. How much change remains?', visualBadge: '₦5,000 − (3 × ₦1,200)', options: ['₦1,400', '₦1,600', '₦2,400', '₦800'], answerIndex: 0, explanation: '3 × 1,200 = 3,600; 5,000 − 3,600 = ₦1,400.' },
      { prompt: 'A ₦8,000 maker kit has a 25% student discount. What is the sale price?', visualBadge: '25% OFF ₦8,000', options: ['₦6,000', '₦5,500', '₦7,000', '₦2,000'], answerIndex: 0, explanation: '25% of 8,000 is 2,000; 8,000 − 2,000 = ₦6,000.' },
      { prompt: 'Saving ₦750 every week for 8 weeks builds what total savings?', visualBadge: '8 WEEKS × ₦750', options: ['₦6,000', '₦5,250', '₦6,400', '₦5,600'], answerIndex: 0, explanation: '8 × 750 = ₦6,000.' },
      { prompt: 'Which is the better unit price per notebook?', visualBadge: 'UNIT PRICE COMPARE', options: ['Pack of 4 for ₦1,000 (₦250 each)', 'Single notebook at ₦300', 'Pack of 2 for ₦650', 'Pack of 3 for ₦960'], answerIndex: 0, explanation: '₦1,000 ÷ 4 = ₦250 each — lowest unit cost!' },
    ],
  },
  data_detective: {
    id: 'data_detective',
    mechanic: 'math_lab',
    venue: 'Voxel Analytics Chart Room',
    labStages: [
      {
        prompt: 'What is the MEAN (average) books read across these 4 students?',
        visualBadge: 'BAR CHART MEAN',
        bars: [
          { label: 'Ada', value: 4 },
          { label: 'Ben', value: 8 },
          { label: 'Chi', value: 6 },
          { label: 'Dan', value: 10 },
        ],
        options: ['7 books', '6 books', '8 books', '9 books'],
        answerIndex: 0,
        explanation: '(4 + 8 + 6 + 10) ÷ 4 = 28 ÷ 4 = 7 books.',
      },
      {
        prompt: 'What is the RANGE (Max − Min) of the solar wattage chart?',
        visualBadge: 'RANGE = MAX − MIN',
        bars: [
          { label: 'Mon', value: 12 },
          { label: 'Tue', value: 19 },
          { label: 'Wed', value: 25 },
          { label: 'Thu', value: 15 },
        ],
        options: ['13 W', '10 W', '19 W', '25 W'],
        answerIndex: 0,
        explanation: 'Highest 25 − Lowest 12 = 13 W.',
      },
      {
        prompt: 'Find the MEDIAN (middle value) of:  5, 12, 9, 20, 14',
        visualBadge: 'SORT FIRST!',
        options: ['12', '9', '14', '20'],
        answerIndex: 0,
        explanation: 'Sorted: 5, 9, [12], 14, 20 → middle is 12.',
      },
    ],
  },
  estimate_and_measure: {
    id: 'estimate_and_measure',
    mechanic: 'math_lab',
    venue: 'Spatial Measurement Lab',
    labStages: [
      { prompt: 'Estimate 49 × 21 quickly without a calculator — which is closest?', visualBadge: 'ROUND TO 50 × 20', options: ['About 1,000 (exact 1,029)', 'About 500', 'About 2,500', 'About 200'], answerIndex: 0, explanation: '50 × 20 = 1,000 gives a super tight estimate!' },
      { prompt: 'A standard classroom doorway is roughly how tall?', visualBadge: 'REAL-WORLD SCALE', options: ['About 2 metres', 'About 20 centimetres', 'About 15 metres', 'About 2 kilometres'], answerIndex: 0, explanation: 'Standard doorways measure around 2.0–2.1 metres tall.' },
      { prompt: 'Convert 3.5 kilometres into metres:', visualBadge: '1 KM = 1,000 M', options: ['3,500 metres', '350 metres', '35,000 metres', '35 metres'], answerIndex: 0, explanation: '3.5 × 1,000 = 3,500 metres.' },
      { prompt: 'A rectangular water tank holds 2,000 mL. How many LITRES is that?', visualBadge: '1 L = 1,000 mL', options: ['2 litres', '20 litres', '0.2 litres', '200 litres'], answerIndex: 0, explanation: '2,000 mL ÷ 1,000 = 2 litres.' },
    ],
  },
};
