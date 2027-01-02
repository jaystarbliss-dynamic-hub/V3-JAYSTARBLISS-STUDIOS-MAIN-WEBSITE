/**
 * Category 14: Crafting, Sorting and Assembly (Games 261..280)
 * 20 bespoke hands-on crafting games across 4 tactile mechanics:
 *  - 'sokoban_crate': real playable 6x5 crate-pushing warehouse puzzle
 *  - 'tray_packer': interactive 4x4 grid compartment packer (bento, suitcase, toolbox, aquarium, scrapbook)
 *  - 'assembly_order': step-by-step precision workbench assembly
 *  - 'rule_sorter': multi-rule classification & diagnostic sorting bench
 */

export type CraftingMechanic = 'sokoban_crate' | 'tray_packer' | 'assembly_order' | 'rule_sorter';

export interface PackItem {
  id: string;
  label: string;
  color: string;
  w: number;
  h: number;
}

export interface AssemblyStage {
  title: string;
  steps: string[]; // exact correct order
}

export interface SortItem {
  name: string;
  detail: string;
  color: string;
  correctBin: number;
}

export interface CraftingGameSpec {
  id: string;
  mechanic: CraftingMechanic;
  benchName: string;
  // sokoban_crate
  sokobanMaps?: string[][];
  // tray_packer
  packRounds?: Array<{ title: string; items: PackItem[] }>;
  // assembly_order
  assemblyStages?: AssemblyStage[];
  // rule_sorter
  sortBins?: string[];
  sortItems?: SortItem[];
}

export const CRAFTING_GAME_SPECS: Record<string, CraftingGameSpec> = {
  gem_sorting_lab: {
    id: 'gem_sorting_lab',
    mechanic: 'rule_sorter',
    benchName: 'Gemstone Classification Tray',
    sortBins: ['Warm Gems (Red/Gold)', 'Cool Gems (Blue/Teal)', 'Earth Gems (Green/Violet)'],
    sortItems: [
      { name: 'Crimson Ruby', detail: 'Hardness 9 · Scarlet', color: '#EF4444', correctBin: 0 },
      { name: 'Azure Sapphire', detail: 'Hardness 9 · Ocean Blue', color: '#2563EB', correctBin: 1 },
      { name: 'Forest Emerald', detail: 'Hardness 8 · Leaf Green', color: '#16A34A', correctBin: 2 },
      { name: 'Sun Citrine', detail: 'Hardness 7 · Golden Amber', color: '#F59E0B', correctBin: 0 },
      { name: 'Ice Aquamarine', detail: 'Hardness 8 · Pale Teal', color: '#06B6D4', correctBin: 1 },
      { name: 'Royal Amethyst', detail: 'Hardness 7 · Deep Violet', color: '#9333EA', correctBin: 2 },
    ],
  },
  assembly_line_puzzle: {
    id: 'assembly_line_puzzle',
    mechanic: 'assembly_order',
    benchName: 'Voxel Automation Line',
    assemblyStages: [
      { title: 'Build 1: Solar Rover Chassis', steps: ['Bolt Aluminium Frame', 'Mount 4 Rubber Wheels', 'Wire Battery Pack', 'Snap Solar Roof Panel'] },
      { title: 'Build 2: Espresso Robot', steps: ['Install Boiler Tank', 'Connect Brass Pipe', 'Attach Steam Nozzle', 'Power-Test Brew Button'] },
    ],
  },
  shape_factory: {
    id: 'shape_factory',
    mechanic: 'assembly_order',
    benchName: 'Component Fusion Press',
    assemblyStages: [
      { title: 'Fuse 1: Golden Compass', steps: ['Stamp Brass Casing', 'Magnetise North Needle', 'Print Degree Dial', 'Seal Glass Cover'] },
      { title: 'Fuse 2: Prism Lantern', steps: ['Weld Copper Base', 'Insert LED Core', 'Fit 4 Glass Panes', 'Latch Carry Handle'] },
    ],
  },
  gem_polisher: {
    id: 'gem_polisher',
    mechanic: 'assembly_order',
    benchName: 'Lapidary Polishing Wheel',
    assemblyStages: [
      { title: 'Cut 1: Octagon Emerald', steps: ['Trim Rough Matrix', 'Grind Coarse Facets', 'Smooth Fine Grit', 'Buff Mirror Gloss'] },
      { title: 'Cut 2: Star Sapphire', steps: ['Inspect Crystal Axis', 'Shape Smooth Dome', 'Polish Silk Sheen', 'Set in Silver Prongs'] },
    ],
  },
  robot_workshop: {
    id: 'robot_workshop',
    mechanic: 'assembly_order',
    benchName: 'Modular Bot Bay',
    assemblyStages: [
      { title: 'Bot 1: Helper Drone', steps: ['Snap Carbon Core', 'Attach 4 Brushless Motors', 'Calibrate Gyro Sensor', 'Upload Flight Firmware'] },
      { title: 'Bot 2: Garden Bot', steps: ['Assemble Tread Base', 'Mount Moisture Probe', 'Attach Water Tank', 'Run Patrol Test'] },
    ],
  },
  toy_repair_shop: {
    id: 'toy_repair_shop',
    mechanic: 'assembly_order',
    benchName: 'Vintage Toy Workbench',
    assemblyStages: [
      { title: 'Restore 1: Wind-Up Train', steps: ['Clean Rusted Gears', 'Replace Broken Spring', 'Oil Brass Axles', 'Repaint Red Caboose'] },
      { title: 'Restore 2: Music Carousel', steps: ['Tighten Spindle Pin', 'Align 4 Wooden Horses', 'Tune Brass Comb', 'Test Melody Spin'] },
    ],
  },
  watchmakers_bench: {
    id: 'watchmakers_bench',
    mechanic: 'assembly_order',
    benchName: 'Micro-Horology Desk',
    assemblyStages: [
      { title: 'Calibre 1: Pocket Watch', steps: ['Seat Jewel Bearings', 'Wind Mainspring Barrel', 'Mesh Escapement Wheel', 'Set Minute & Hour Hands'] },
      { title: 'Calibre 2: Observatory Clock', steps: ['Anchor Brass Frame', 'Hang Pendulum Rod', 'Calibrate 60-BPM Tick', 'Close Crystal Bezel'] },
    ],
  },
  aquarium_decorator: {
    id: 'aquarium_decorator',
    mechanic: 'tray_packer',
    benchName: 'Reef Tank Layout Designer',
    packRounds: [
      {
        title: 'Tank 1: Fit Coral, Kelp & Caves into the 4×4 Tank',
        items: [
          { id: 'reef', label: 'Coral Arch (2×2)', color: '#F43F5E', w: 2, h: 2 },
          { id: 'kelp', label: 'Kelp Bed (2×1)', color: '#16A34A', w: 2, h: 1 },
          { id: 'cave', label: 'Rock Cave (2×1)', color: '#64748B', w: 2, h: 1 },
          { id: 'anem', label: 'Anemone (2×1)', color: '#F59E0B', w: 2, h: 1 },
        ],
      },
    ],
  },
  bento_box_architect: {
    id: 'bento_box_architect',
    mechanic: 'tray_packer',
    benchName: 'Artisan Bento Kitchen',
    packRounds: [
      {
        title: 'Lunchbox 1: Pack All 4 Delicious Dishes Neatly!',
        items: [
          { id: 'rice', label: 'Onigiri Rice (2×2)', color: '#E2E8F0', w: 2, h: 2 },
          { id: 'salmon', label: 'Glazed Salmon (2×1)', color: '#F97316', w: 2, h: 1 },
          { id: 'greens', label: 'Edamame Greens (2×1)', color: '#22C55E', w: 2, h: 1 },
          { id: 'fruit', label: 'Mango Slices (2×1)', color: '#FACC15', w: 2, h: 1 },
        ],
      },
    ],
  },
  potion_label_matcher: {
    id: 'potion_label_matcher',
    mechanic: 'rule_sorter',
    benchName: 'Alchemist Apothecary',
    sortBins: ['Healing & Vitality', 'Light & Vision', 'Speed & Wind'],
    sortItems: [
      { name: 'Honey Mint Elixir', detail: 'Restores +40 Health', color: '#22C55E', correctBin: 0 },
      { name: 'Firefly Glow Flask', detail: 'Illuminates Dark Caves', color: '#FACC15', correctBin: 1 },
      { name: 'Zephyr Breeze Tonic', detail: '+30% Sprint Boost', color: '#38BDF8', correctBin: 2 },
      { name: 'Ginger Berry Brew', detail: 'Cures Cold Fatigue', color: '#EF4444', correctBin: 0 },
      { name: 'Starlight Eye Drops', detail: 'Night Vision Clarity', color: '#A855F7', correctBin: 1 },
      { name: 'Cloud-Step Draught', detail: 'Featherlight Jump', color: '#06B6D4', correctBin: 2 },
    ],
  },
  suitcase_tetris: {
    id: 'suitcase_tetris',
    mechanic: 'tray_packer',
    benchName: 'Travel Luggage Packer',
    packRounds: [
      {
        title: 'Trip 1: Pack Every Travel Essential Inside the 4×4 Case!',
        items: [
          { id: 'coat', label: 'Folded Jacket (2×2)', color: '#2563EB', w: 2, h: 2 },
          { id: 'boots', label: 'Hiking Boots (2×1)', color: '#B45309', w: 2, h: 1 },
          { id: 'cam', label: 'Camera Kit (2×1)', color: '#475569', w: 2, h: 1 },
          { id: 'books', label: 'Field Guide (2×1)', color: '#10B981', w: 2, h: 1 },
        ],
      },
    ],
  },
  library_shelver: {
    id: 'library_shelver',
    mechanic: 'rule_sorter',
    benchName: 'Dewey Archive Cart',
    sortBins: ['500s · Science & Math', '700s · Art & Music', '900s · History & Maps'],
    sortItems: [
      { name: 'Atlas of Ocean Currents', detail: 'Cartography & Geography', color: '#0284C7', correctBin: 2 },
      { name: 'Introduction to Algebra', detail: 'Mathematics Textbook', color: '#6366F1', correctBin: 0 },
      { name: 'Watercolour Landscapes', detail: 'Fine Painting Guide', color: '#EC4899', correctBin: 1 },
      { name: 'Ancient Trade Empires', detail: 'World Chronology', color: '#D97706', correctBin: 2 },
      { name: 'Guide to Solar Planets', detail: 'Astronomy Science', color: '#14B8A6', correctBin: 0 },
      { name: 'Symphony Orchestration', detail: 'Music Composition', color: '#A855F7', correctBin: 1 },
    ],
  },
  wardrobe_organizer: {
    id: 'wardrobe_organizer',
    mechanic: 'rule_sorter',
    benchName: 'Seasonal Closet Rack',
    sortBins: ['Sunny Summer Wear', 'Rainy Day Gear', 'Cozy Winter Wear'],
    sortItems: [
      { name: 'Wool Cable Sweater', detail: 'Heavy Knit · Warm', color: '#DC2626', correctBin: 2 },
      { name: 'Yellow Waterproof Parka', detail: 'Sealed Raincoat', color: '#EAB308', correctBin: 1 },
      { name: 'Linen Sun Hat', detail: 'Breathable Shade', color: '#F97316', correctBin: 0 },
      { name: 'Rubber Wellies', detail: 'Puddle-Proof Boots', color: '#0EA5E9', correctBin: 1 },
      { name: 'Thermal Fleece Scarf', detail: 'Snow Insulation', color: '#6366F1', correctBin: 2 },
      { name: 'Cotton Sandals', detail: 'Warm Beach Walk', color: '#22C55E', correctBin: 0 },
    ],
  },
  toolbox_tidy: {
    id: 'toolbox_tidy',
    mechanic: 'tray_packer',
    benchName: 'Craftsman Foam Tray',
    packRounds: [
      {
        title: 'Tray 1: Fit Every Workshop Tool Cleanly!',
        items: [
          { id: 'drill', label: 'Cordless Drill (2×2)', color: '#EF4444', w: 2, h: 2 },
          { id: 'wrench', label: 'Socket Wrench (2×1)', color: '#64748B', w: 2, h: 1 },
          { id: 'level', label: 'Spirit Level (2×1)', color: '#FACC15', w: 2, h: 1 },
          { id: 'tape', label: 'Tape Measure (2×1)', color: '#F97316', w: 2, h: 1 },
        ],
      },
    ],
  },
  traffic_signal_scheduler: {
    id: 'traffic_signal_scheduler',
    mechanic: 'assembly_order',
    benchName: 'Smart Intersection Controller',
    assemblyStages: [
      { title: 'Cycle 1: Safe Pedestrian & Bus Phase', steps: ['Flash Amber Warning', 'Hold All Cars on Red', 'Open Green Crosswalk', 'Release North-South Bus Lane'] },
      { title: 'Cycle 2: Emergency Ambulance Pre-Empt', steps: ['Detect Siren Beacon', 'Clear Active Lane', 'Hold Cross Traffic Red', 'Grant Green Corridor'] },
    ],
  },
  warehouse_puzzle: {
    id: 'warehouse_puzzle',
    mechanic: 'sokoban_crate',
    benchName: 'Voxel Crate Depot',
    sokobanMaps: [
      // '#' wall, '.' floor, '@' player, '$' crate, 'O' goal
      [
        '######',
        '#....#',
        '#@$O.#',
        '#.$O.#',
        '######',
      ],
      [
        '######',
        '#O...#',
        '#.$@.#',
        '#..$O#',
        '######',
      ],
    ],
  },
  scrapbook_assembler: {
    id: 'scrapbook_assembler',
    mechanic: 'tray_packer',
    benchName: 'Memory Page Studio',
    packRounds: [
      {
        title: 'Spread 1: Arrange Photo Prints & Ticket Stubs!',
        items: [
          { id: 'hero', label: 'Hero Photo (2×2)', color: '#8B5CF6', w: 2, h: 2 },
          { id: 'ticket', label: 'Train Ticket (2×1)', color: '#F59E0B', w: 2, h: 1 },
          { id: 'quote', label: 'Caption Strip (2×1)', color: '#EC4899', w: 2, h: 1 },
          { id: 'stamp', label: 'Postage Row (2×1)', color: '#14B8A6', w: 2, h: 1 },
        ],
      },
    ],
  },
  model_railway_builder: {
    id: 'model_railway_builder',
    mechanic: 'assembly_order',
    benchName: 'Miniature Rail Table',
    assemblyStages: [
      { title: 'Layout 1: Alpine Loop', steps: ['Lay Cork Roadbed', 'Join Curved Brass Tracks', 'Wire Transformer Power', 'Place Steam Locomotive'] },
      { title: 'Layout 2: Harbour Switchyard', steps: ['Install Turnout Switch', 'Mount Signal Semaphore', 'Ballast Gravel Bed', 'Run Express Test'] },
    ],
  },
  kite_designer: {
    id: 'kite_designer',
    mechanic: 'assembly_order',
    benchName: 'Windcraft Kite Bench',
    assemblyStages: [
      { title: 'Kite 1: Diamond Flyer', steps: ['Cross Bamboo Spars', 'Stretch Ripstop Sail', 'Tie Balanced Bridle', 'Attach Ribbon Tail'] },
      { title: 'Kite 2: Box Aerofoil', steps: ['Build 4-Cell Frame', 'Wrap Two Wind Bands', 'Anchor Tow Line', 'Test Lift in Breeze'] },
    ],
  },
  machine_parts_match: {
    id: 'machine_parts_match',
    mechanic: 'rule_sorter',
    benchName: 'Diagnostic Parts Bin',
    sortBins: ['Power & Electrical', 'Mechanical Drive', 'Sensors & Optics'],
    sortItems: [
      { name: 'Lithium Battery Cell', detail: 'Stores 12V DC Energy', color: '#22C55E', correctBin: 0 },
      { name: 'Helical Brass Gear', detail: 'Transfers Shaft Torque', color: '#D97706', correctBin: 1 },
      { name: 'Ultrasonic Rangefinder', detail: 'Measures Distance', color: '#38BDF8', correctBin: 2 },
      { name: 'Copper Voltage Relay', detail: 'Switches High Current', color: '#EF4444', correctBin: 0 },
      { name: 'Steel Ball Bearing', detail: 'Reduces Axle Friction', color: '#64748B', correctBin: 1 },
      { name: 'Infrared Photodiode', detail: 'Detects Light Pulses', color: '#A855F7', correctBin: 2 },
    ],
  },
};
