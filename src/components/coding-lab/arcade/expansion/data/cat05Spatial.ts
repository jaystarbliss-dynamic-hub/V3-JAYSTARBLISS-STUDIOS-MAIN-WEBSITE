/**
 * Category 5: Spatial and Visual Puzzles (Games 81..100)
 * 20 bespoke spatial puzzle games across 5 interactive mechanics:
 *  - 'mirror_maze': live 5x5 laser raycaster — rotate '/' and '\' mirrors to strike the target crystal
 *  - 'sliding_tiles': solvable 3x3 sliding sculpture / mosaic / gradient repair
 *  - 'grid_blueprint': interactive 4x4 symmetry mirror, lights-out toggle, or silhouette block-fill
 *  - 'rotate_room': 5x5 gravity chamber — rotate CW/CCW so sliding relic lands on goal pad
 *  - 'spatial_3d': interactive 3D cube-net, unfold, silhouette shadow & perspective spatial challenges
 */

export type SpatialMechanic =
  | 'mirror_maze'
  | 'sliding_tiles'
  | 'grid_blueprint'
  | 'rotate_room'
  | 'spatial_3d';

export interface MirrorLevel {
  title: string;
  emitter: { r: number; c: number; dir: 'E' | 'S' | 'W' | 'N' };
  target: { r: number; c: number };
  walls: Array<{ r: number; c: number }>;
  mirrors: Array<{ r: number; c: number; kind: '/' | '\\' }>;
}

export interface BlueprintLevel {
  title: string;
  mode: 'match_target' | 'lights_out' | 'mirror_left';
  targetGrid: number[]; // 16 cells (4x4), 0 or 1
  initialGrid: number[]; // 16 cells
}

export interface RotateRoomLevel {
  title: string;
  walls: Array<{ r: number; c: number }>;
  start: { r: number; c: number };
  goal: { r: number; c: number };
}

export interface Spatial3DStage {
  prompt: string;
  diagramRows: string[]; // 4x4 or 4x3 visual glyph pattern
  clue: string;
  options: string[];
  answerIndex: number;
}

export interface SpatialGameSpec {
  id: string;
  mechanic: SpatialMechanic;
  venue: string;
  mirrorLevels?: MirrorLevel[];
  slidingThemes?: Array<{ title: string; colors: string[]; labels: string[]; shuffleMoves: number[] }>;
  blueprintLevels?: BlueprintLevel[];
  rotateLevels?: RotateRoomLevel[];
  stages3D?: Spatial3DStage[];
}

export const SPATIAL_GAME_SPECS: Record<string, SpatialGameSpec> = {
  tangram_studio: {
    id: 'tangram_studio',
    mechanic: 'grid_blueprint',
    venue: 'Geometric Tangram Loft',
    blueprintLevels: [
      { title: 'Build the Sailboat Silhouette', mode: 'match_target', targetGrid: [0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0], initialGrid: Array(16).fill(0) },
      { title: 'Build the Voxel Pine Silhouette', mode: 'match_target', targetGrid: [0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 0, 1, 1, 0], initialGrid: Array(16).fill(0) },
      { title: 'Build the Diamond Crest', mode: 'match_target', targetGrid: [0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0], initialGrid: Array(16).fill(0) },
    ],
  },
  mosaic_matcher: {
    id: 'mosaic_matcher',
    mechanic: 'sliding_tiles',
    venue: 'Temple Glazed Mosaic',
    slidingThemes: [
      { title: 'Sun Mural (3×3)', colors: ['#F59E0B', '#F97316', '#EA580C', '#0EA5E9', '#38BDF8', '#0284C7', '#10B981', '#14B8A6'], labels: ['1', '2', '3', '4', '5', '6', '7', '8'], shuffleMoves: [7, 6, 3, 4, 5, 8] },
      { title: 'Ocean Wave Tile (3×3)', colors: ['#1D4ED8', '#2563EB', '#3B82F6', '#0EA5E9', '#06B6D4', '#14B8A6', '#10B981', '#22C55E'], labels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], shuffleMoves: [5, 4, 7, 6, 3, 4, 5, 8] },
    ],
  },
  cube_net_challenge: {
    id: 'cube_net_challenge',
    mechanic: 'spatial_3d',
    venue: '3D Origami Folding Lab',
    stages3D: [
      {
        prompt: 'In this classic cross net (faces 1-2-3-4 down the centre, 5 left of 2, 6 right of 2), which face ends up OPPOSITE face 2?',
        diagramRows: ['.1..', '526.', '.3..', '.4..'],
        clue: 'Folding a strip of 4 squares skips one face between opposites.',
        options: ['Face 4', 'Face 3', 'Face 5', 'Face 6'],
        answerIndex: 0,
      },
      {
        prompt: 'Which face folds directly OPPOSITE face 5?',
        diagramRows: ['.1..', '526.', '.3..', '.4..'],
        clue: 'Left and right flaps fold up to face each other.',
        options: ['Face 1', 'Face 6', 'Face 3', 'Face 4'],
        answerIndex: 1,
      },
      {
        prompt: 'Can a straight 2×3 solid rectangle of 6 squares fold into a closed cube without overlapping?',
        diagramRows: ['123.', '456.', '....', '....'],
        clue: 'Imagine folding a 2×2 corner—two faces collide!',
        options: ['No — faces overlap and leave a side open', 'Yes — always forms a cube', 'Only if rotated 90°', 'Only if face 1 is red'],
        answerIndex: 0,
      },
      {
        prompt: 'In this Z-shaped net, which face is OPPOSITE face 1?',
        diagramRows: ['12..', '.34.', '..56', '....'],
        clue: 'Walk 2 steps along alternating directions: 1 → 2 → 3 → 4.',
        options: ['Face 4', 'Face 2', 'Face 3', 'Face 6'],
        answerIndex: 0,
      },
    ],
  },
  rotate_the_room: {
    id: 'rotate_the_room',
    mechanic: 'rotate_room',
    venue: 'Gravity Temple Chamber',
    rotateLevels: [
      { title: 'Chamber 1: Corner Drop', walls: [{ r: 1, c: 2 }, { r: 3, c: 1 }, { r: 2, c: 3 }], start: { r: 0, c: 0 }, goal: { r: 4, c: 4 } },
      { title: 'Chamber 2: Twin Pillars', walls: [{ r: 1, c: 1 }, { r: 2, c: 3 }, { r: 3, c: 2 }], start: { r: 0, c: 4 }, goal: { r: 4, c: 0 } },
      { title: 'Chamber 3: Sanctuary Lock', walls: [{ r: 0, c: 2 }, { r: 2, c: 1 }, { r: 3, c: 3 }, { r: 4, c: 2 }], start: { r: 4, c: 0 }, goal: { r: 0, c: 4 } },
    ],
  },
  sliding_sculpture: {
    id: 'sliding_sculpture',
    mechanic: 'sliding_tiles',
    venue: 'Carved Stone Studio',
    slidingThemes: [
      { title: 'Owl Carving', colors: ['#64748B', '#475569', '#94A3B8', '#D97706', '#F59E0B', '#B45309', '#334155', '#64748B'], labels: ['1', '2', '3', '4', '5', '6', '7', '8'], shuffleMoves: [7, 4, 5, 8, 7, 6] },
      { title: 'Jade Dragon Relief', colors: ['#065F46', '#047857', '#059669', '#10B981', '#34D399', '#14B8A6', '#0D9488', '#0F766E'], labels: ['1', '2', '3', '4', '5', '6', '7', '8'], shuffleMoves: [5, 2, 1, 4, 7, 8] },
    ],
  },
  mirror_maze: {
    id: 'mirror_maze',
    mechanic: 'mirror_maze',
    venue: 'Crystal Beam Cavern',
    mirrorLevels: [
      {
        title: 'Beam 1: Twin Bounce',
        emitter: { r: 0, c: 0, dir: 'E' },
        target: { r: 4, c: 4 },
        walls: [{ r: 2, c: 2 }],
        mirrors: [
          { r: 0, c: 3, kind: '/' },
          { r: 4, c: 3, kind: '/' },
        ],
      },
      {
        title: 'Beam 2: Pillar Detour',
        emitter: { r: 2, c: 0, dir: 'E' },
        target: { r: 0, c: 4 },
        walls: [{ r: 2, c: 3 }, { r: 1, c: 2 }],
        mirrors: [
          { r: 2, c: 1, kind: '\\' }, // needs '/' to go N
          { r: 0, c: 1, kind: '\\' }, // needs '/' to go E to (0,4)
        ],
      },
      {
        title: 'Beam 3: Zig-Zag Prism',
        emitter: { r: 0, c: 0, dir: 'S' },
        target: { r: 4, c: 4 },
        walls: [{ r: 1, c: 2 }, { r: 3, c: 1 }],
        mirrors: [
          { r: 3, c: 0, kind: '/' }, // needs '\' to go E
          { r: 3, c: 3, kind: '/' }, // needs '\' to go S
          { r: 4, c: 3, kind: '/' }, // needs '\' to go E into (4,4)
        ],
      },
    ],
  },
  origami_challenge: {
    id: 'origami_challenge',
    mechanic: 'grid_blueprint',
    venue: 'Paper Fold Pavilion',
    blueprintLevels: [
      { title: 'Fold Symmetrical Paper Crane', mode: 'mirror_left', targetGrid: [1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0, 0, 1, 1, 0], initialGrid: [1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0] },
      { title: 'Fold Origami Crown', mode: 'mirror_left', targetGrid: [1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0], initialGrid: [1, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0] },
      { title: 'Fold Twin Butterfly Wings', mode: 'mirror_left', targetGrid: [1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0], initialGrid: [1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0] },
    ],
  },
  tile_flip_tactics: {
    id: 'tile_flip_tactics',
    mechanic: 'grid_blueprint',
    venue: 'Lights-Out Sanctuary',
    blueprintLevels: [
      {
        title: 'Stage 1: Single Cross Extinguish',
        mode: 'lights_out',
        targetGrid: Array(16).fill(0),
        initialGrid: [0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0], // click (1,1) solves!
      },
      {
        title: 'Stage 2: Twin Lanterns',
        mode: 'lights_out',
        targetGrid: Array(16).fill(0),
        initialGrid: [1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1], // click (0,0) and (2,3)
      },
      {
        title: 'Stage 3: Corner Echo',
        mode: 'lights_out',
        targetGrid: Array(16).fill(0),
        initialGrid: [1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], // click (0,0) and (0,3)
      },
    ],
  },
  shadow_puzzle: {
    id: 'shadow_puzzle',
    mechanic: 'spatial_3d',
    venue: 'Lantern Shadow Stage',
    stages3D: [
      { prompt: 'A 3D voxel T-shape stands upright facing a spotlight from the FRONT. What shadow hits the back wall?', diagramRows: ['███.', '.█..', '.█..', '....'], clue: 'Front view preserves the exact flat silhouette.', options: ['A crisp T-shaped shadow', 'A solid 3×3 square', 'A thin single line', 'A hollow circle'], answerIndex: 0 },
      { prompt: 'Now shine the spotlight from DIRECTLY ABOVE the same T-shape (1 block thick). What shadow hits the floor?', diagramRows: ['███.', '....', '....', '....'], clue: 'From above, the vertical stem hides beneath the top bar!', options: ['A 1×3 horizontal bar', 'An L-shape', 'A 3×3 square', 'Two separate dots'], answerIndex: 0 },
      { prompt: 'A voxel L-pillar (3 tall, 2 wide at base) is lit from the RIGHT side. What shadow appears?', diagramRows: ['.█..', '.█..', '██..', '....'], clue: 'From the side, you only see the full height of 3 blocks (width 1).', options: ['A vertical 1×3 column', 'An upside-down T', 'A 2×2 square', 'A diagonal stairs'], answerIndex: 0 },
      { prompt: 'Two stacked cubes sit next to one single cube. Viewed from the TOP, how many squares do you see?', diagramRows: ['██..', '....', '....', '....'], clue: 'Top view flattens vertical stacks into single footprints.', options: ['2 adjacent squares', '3 squares in a row', '4 squares', '1 single square'], answerIndex: 0 },
    ],
  },
  perspective_shift: {
    id: 'perspective_shift',
    mechanic: 'spatial_3d',
    venue: 'Isometric View Tower',
    stages3D: [
      { prompt: 'A 2×2×2 voxel cube has RED on Top, BLUE on Front, GOLD on Right. Rotate it 90° clockwise (viewed from above). Which colour is now on FRONT?', diagramRows: ['.RR.', 'BBGG', 'BBGG', '....'], clue: 'Clockwise from above moves the Right face toward the Front!', options: ['GOLD', 'BLUE', 'RED', 'GREEN'], answerIndex: 0 },
      { prompt: 'You walk around a voxel tower from its SOUTH side to its NORTH side. What was on your LEFT is now on your…', diagramRows: ['..N.', 'W.█E', '..S.', '....'], clue: 'Facing the exact opposite direction flips left and right.', options: ['RIGHT side', 'LEFT side still', 'Directly above', 'Underground'], answerIndex: 0 },
      { prompt: 'A staircase rises 1, 2, 3 blocks from LEFT to RIGHT. Viewed from the BACK side, how does it rise?', diagramRows: ['..█.', '.██.', '███.', '....'], clue: 'Looking from behind reverses left and right!', options: ['From RIGHT to LEFT (3, 2, 1)', 'Still 1, 2, 3 left to right', 'Completely flat', 'Upside down'], answerIndex: 0 },
      { prompt: 'How many outer visible faces does a solid 2×2×2 cube have across all 6 sides combined?', diagramRows: ['██..', '██..', '....', '....'], clue: 'Each of the 6 sides shows 2×2 = 4 square tiles.', options: ['24 square tiles', '12 square tiles', '8 square tiles', '16 square tiles'], answerIndex: 0 },
    ],
  },
  blueprint_fit: {
    id: 'blueprint_fit',
    mechanic: 'grid_blueprint',
    venue: 'Architectural Blueprint Desk',
    blueprintLevels: [
      { title: 'Blueprint 1: Bridge Arch', mode: 'match_target', targetGrid: [1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0], initialGrid: Array(16).fill(0) },
      { title: 'Blueprint 2: Twin Courtyard', mode: 'match_target', targetGrid: [1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1], initialGrid: Array(16).fill(0) },
      { title: 'Blueprint 3: Spire Foundation', mode: 'match_target', targetGrid: [0, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1], initialGrid: Array(16).fill(0) },
    ],
  },
  fractal_garden: {
    id: 'fractal_garden',
    mechanic: 'grid_blueprint',
    venue: 'Recursive Botanical Terrace',
    blueprintLevels: [
      { title: 'Mirror the Fern Frond', mode: 'mirror_left', targetGrid: [1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0], initialGrid: [1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0] },
      { title: 'Recursive Corner Blossoms', mode: 'match_target', targetGrid: [1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1], initialGrid: Array(16).fill(0) },
      { title: 'Checkerboard Fractal Bloom', mode: 'match_target', targetGrid: [1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1], initialGrid: Array(16).fill(0) },
    ],
  },
  symmetry_studio: {
    id: 'symmetry_studio',
    mechanic: 'grid_blueprint',
    venue: 'Voxel Symmetry Workshop',
    blueprintLevels: [
      { title: 'Complete the Mirror Shield', mode: 'mirror_left', targetGrid: [1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0], initialGrid: [1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0] },
      { title: 'Complete the Mirror Temple', mode: 'mirror_left', targetGrid: [0, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1], initialGrid: [0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] },
      { title: 'Complete the Mirror Mask', mode: 'mirror_left', targetGrid: [1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1], initialGrid: [1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0] },
    ],
  },
  polyomino_workshop: {
    id: 'polyomino_workshop',
    mechanic: 'grid_blueprint',
    venue: 'Polyomino Joinery Bench',
    blueprintLevels: [
      { title: 'Fit Two L-Tetrominoes into a 2×4 Bar', mode: 'match_target', targetGrid: [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0], initialGrid: Array(16).fill(0) },
      { title: 'Assemble the Hollow Frame', mode: 'match_target', targetGrid: [1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1], initialGrid: Array(16).fill(0) },
      { title: 'Assemble the Cross Polyomino', mode: 'match_target', targetGrid: [0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 0], initialGrid: Array(16).fill(0) },
    ],
  },
  the_missing_piece: {
    id: 'the_missing_piece',
    mechanic: 'spatial_3d',
    venue: 'Curator’s Jigsaw Table',
    stages3D: [
      { prompt: 'A 3×3 solid square is missing a 3-block L-corner at bottom-right. Which piece completes it?', diagramRows: ['███.', '██..', '█...', '....'], clue: 'Count the empty slots: 1 in row 2, 2 in row 3.', options: ['A 3-block L-tromino', 'A 1×4 straight bar', 'A 2×2 square', 'A single 1×1 dot'], answerIndex: 0 },
      { prompt: 'This checkerboard row reads: Gold, Navy, Gold, [ ? ], Gold. Which tile belongs in the gap?', diagramRows: ['█░█.', '░█░█', '....', '....'], clue: 'Alternating colours never touch horizontally.', options: ['Navy', 'Gold', 'Crimson', 'Emerald'], answerIndex: 0 },
      { prompt: 'A 4×4 ring frame has 12 outer blocks and 4 empty inner blocks. What single piece fills the inner void?', diagramRows: ['████', '█..█', '█..█', '████'], clue: 'The empty centre is 2 wide by 2 tall.', options: ['A 2×2 square block', 'A 1×3 line', 'A 3×3 square', 'Two separate triangles'], answerIndex: 0 },
      { prompt: 'Two identical diagonal halves of a square are joined along their hypotenuse. What shape do they form?', diagramRows: ['█...', '██..', '███.', '████'], clue: 'Two right isosceles triangles form a complete square.', options: ['A complete square', 'A pentagon', 'A hexagon', 'A circle'], answerIndex: 0 },
    ],
  },
  '3d_unfold': {
    id: '3d_unfold',
    mechanic: 'spatial_3d',
    venue: 'Geometry Unfold Foundry',
    stages3D: [
      { prompt: 'Unfold a square-based PYRAMID flat onto the workbench. What shapes make up its net?', diagramRows: ['..▲.', '◄■►.', '..▼.', '....'], clue: 'One square base surrounded by triangles on every edge.', options: ['1 square and 4 triangles', '6 equal squares', '2 circles and 1 rectangle', '4 rectangles and 2 squares'], answerIndex: 0 },
      { prompt: 'Unfold a triangular PRISM (tent shape) flat. What shapes appear in its net?', diagramRows: ['▲...', '■■■.', '▼...', '....'], clue: 'Two triangular end-caps plus three rectangular sides.', options: ['2 triangles and 3 rectangles', '4 triangles only', '6 hexagons', '1 circle and 1 cone'], answerIndex: 0 },
      { prompt: 'Unfold a hollow CYLINDER (can without top/bottom) along a vertical seam. What flat shape do you get?', diagramRows: ['████', '████', '....', '....'], clue: 'Unrolling a soup-can label creates a simple 4-sided shape!', options: ['A flat rectangle', 'A triangle', 'A pentagon', 'A star'], answerIndex: 0 },
      { prompt: 'A closed octahedron has 8 identical triangular faces. How many edges meet at each vertex?', diagramRows: ['.▲▲.', '◄◆◆►', '.▼▼.', '....'], clue: 'Picture two square pyramids glued base-to-base.', options: ['4 edges per vertex', '2 edges per vertex', '6 edges per vertex', '1 edge per vertex'], answerIndex: 0 },
    ],
  },
  colour_grid_repair: {
    id: 'colour_grid_repair',
    mechanic: 'sliding_tiles',
    venue: 'Spectrum Tile Studio',
    slidingThemes: [
      { title: 'Sunset Spectrum Repair', colors: ['#EF4444', '#F97316', '#F59E0B', '#EAB308', '#84CC16', '#22C55E', '#14B8A6', '#06B6D4'], labels: ['1', '2', '3', '4', '5', '6', '7', '8'], shuffleMoves: [7, 4, 3, 6, 7, 8] },
      { title: 'Aurora Gradient Repair', colors: ['#38BDF8', '#0EA5E9', '#3B82F6', '#6366F1', '#8B5CF6', '#A855F7', '#D946EF', '#EC4899'], labels: ['1', '2', '3', '4', '5', '6', '7', '8'], shuffleMoves: [5, 4, 1, 2, 5, 8] },
    ],
  },
  shape_shadows: {
    id: 'shape_shadows',
    mechanic: 'spatial_3d',
    venue: 'Silhouette Light Box',
    stages3D: [
      { prompt: 'Which 3D solid casts BOTH a circular shadow (from above) AND a triangular shadow (from the side)?', diagramRows: ['..▲.', '.███', '..●.', '....'], clue: 'Think of an ice-cream party hat!', options: ['A Cone', 'A Cube', 'A Sphere', 'A Rectangular Brick'], answerIndex: 0 },
      { prompt: 'Which 3D solid casts a circular shadow from EVERY angle?', diagramRows: ['.●●.', '●●●●', '.●●.', '....'], clue: 'Complete rotational symmetry in all directions.', options: ['A Sphere', 'A Cylinder', 'A Pyramid', 'A Cube'], answerIndex: 0 },
      { prompt: 'Which 3D solid casts a circle from above and a rectangle from the side?', diagramRows: ['.██.', '.██.', '..●.', '....'], clue: 'Like a battery or rolled scroll.', options: ['A Cylinder', 'A Tetrahedron', 'A Cone', 'A Cube'], answerIndex: 0 },
      { prompt: 'A hollow cube frame is lit squarely from the front. What shadow does it cast?', diagramRows: ['████', '█..█', '█..█', '████'], clue: 'Light shines straight through the empty centre!', options: ['A hollow square frame', 'A solid filled square', 'A triangle', 'A straight line'], answerIndex: 0 },
    ],
  },
  room_reassembly: {
    id: 'room_reassembly',
    mechanic: 'sliding_tiles',
    venue: 'Diorama Floorplan Bench',
    slidingThemes: [
      { title: 'Cozy Study Floorplan', colors: ['#B45309', '#D97706', '#0284C7', '#16A34A', '#475569', '#9333EA', '#EA580C', '#0D9488'], labels: ['DESK', 'LAMP', 'WIND', 'PLNT', 'RUG', 'BOOK', 'SOFA', 'DOOR'], shuffleMoves: [7, 6, 3, 4, 7, 8] },
      { title: 'Lab Floorplan', colors: ['#0EA5E9', '#6366F1', '#14B8A6', '#F59E0B', '#EC4899', '#22C55E', '#64748B', '#8B5CF6'], labels: ['SCOP', 'COMP', 'SINK', 'PWR', 'GLAS', 'BOT', 'SAFE', 'EXIT'], shuffleMoves: [5, 4, 7, 6, 3, 4, 5, 8] },
    ],
  },
  optical_illusion_lab: {
    id: 'optical_illusion_lab',
    mechanic: 'mirror_maze',
    venue: 'Optical Prism Gallery',
    mirrorLevels: [
      {
        title: 'Illusion 1: Reflected Beacon',
        emitter: { r: 0, c: 0, dir: 'E' },
        target: { r: 4, c: 0 },
        walls: [{ r: 2, c: 0 }],
        mirrors: [
          { r: 0, c: 3, kind: '/' }, // needs '\' to go S
          { r: 4, c: 3, kind: '\\' }, // needs '/' to go W into (4,0)
        ],
      },
      {
        title: 'Illusion 2: Four-Corner Bounce',
        emitter: { r: 4, c: 0, dir: 'N' },
        target: { r: 4, c: 4 },
        walls: [{ r: 2, c: 2 }],
        mirrors: [
          { r: 0, c: 0, kind: '\\' }, // needs '/' to go E
          { r: 0, c: 4, kind: '/' }, // needs '\' to go S into (4,4)
        ],
      },
    ],
  },
};
