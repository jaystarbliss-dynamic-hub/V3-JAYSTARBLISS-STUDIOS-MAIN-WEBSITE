/**
 * Category 8: Art, Design and Creativity (Games 141..160)
 * 20 bespoke creative studio games across 2 genuinely interactive design tools:
 *  - 'pixel_studio': 8x8 voxel pixel / stained-glass / textile / shadow / animation studio with mirror symmetry & live brief grading
 *  - 'modular_composer': multi-layer visual composer (Backdrop, Subject, Palette, Accent) evaluated against client design briefs
 */

export type CreativeMechanic = 'pixel_studio' | 'modular_composer';

export interface PixelBrief {
  title: string;
  goalText: string;
  minCells: number;
  minColors: number;
  requireSymmetry?: boolean;
  isAnimation?: boolean;
}

export interface ComposerBrief {
  client: string;
  requirement: string;
  requiredTags: string[];
}

export interface ComposerSlot {
  slotLabel: string;
  choices: Array<{ label: string; tag: string; color: string; accent?: string }>;
}

export interface CreativeGameSpec {
  id: string;
  mechanic: CreativeMechanic;
  studioName: string;
  palette: string[];
  pixelBriefs?: PixelBrief[];
  slots?: ComposerSlot[];
  composerBriefs?: ComposerBrief[];
}

const STANDARD_PALETTE = ['#EF4444', '#F97316', '#FACC15', '#22C55E', '#0EA5E9', '#6366F1', '#EC4899', '#F8FAFC'];

export const CREATIVE_GAME_SPECS: Record<string, CreativeGameSpec> = {
  pixel_postcard: {
    id: 'pixel_postcard',
    mechanic: 'pixel_studio',
    studioName: 'Voxel Postcard Desk',
    palette: ['#38BDF8', '#FACC15', '#22C55E', '#F97316', '#A855F7', '#F8FAFC', '#1E293B', '#EF4444'],
    pixelBriefs: [
      { title: 'Postcard 1: Sunny Coastline', goalText: 'Paint a bright voxel postcard using at least 16 tiles and 3 different colours!', minCells: 16, minColors: 3 },
      { title: 'Postcard 2: Starry Mountain', goalText: 'Paint a balanced skyline with at least 20 tiles and 4 colours!', minCells: 20, minColors: 4 },
    ],
  },
  logo_lab: {
    id: 'logo_lab',
    mechanic: 'modular_composer',
    studioName: 'Brand Identity Atelier',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Emblem Shape', choices: [{ label: 'Shield Crest', tag: 'bold', color: '#2563EB' }, { label: 'Leaf Circle', tag: 'eco', color: '#16A34A' }, { label: 'Star Prism', tag: 'tech', color: '#7C3AED' }] },
      { slotLabel: 'Icon Motif', choices: [{ label: 'Lightning Bolt', tag: 'tech', color: '#FACC15' }, { label: 'Sprout Seed', tag: 'eco', color: '#4ADE80' }, { label: 'Golden Crown', tag: 'bold', color: '#F59E0B' }] },
      { slotLabel: 'Colour Theme', choices: [{ label: 'Forest Mint', tag: 'eco', color: '#10B981' }, { label: 'Cyber Indigo', tag: 'tech', color: '#6366F1' }, { label: 'Royal Crimson', tag: 'bold', color: '#E11D48' }] },
    ],
    composerBriefs: [
      { client: 'GreenSprout Farm', requirement: 'Craft a fresh ECO logo (choose at least 2 ECO elements)!', requiredTags: ['eco', 'eco'] },
      { client: 'NovaCode Robotics', requirement: 'Design a sleek TECH emblem (at least 2 TECH elements)!', requiredTags: ['tech', 'tech'] },
      { client: 'Apex Esports Club', requirement: 'Build a BOLD championship crest (at least 2 BOLD elements)!', requiredTags: ['bold', 'bold'] },
    ],
  },
  costume_colour_studio: {
    id: 'costume_colour_studio',
    mechanic: 'modular_composer',
    studioName: 'Stage Wardrobe Atelier',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Cloak Fabric', choices: [{ label: 'Midnight Velvet', tag: 'night', color: '#312E81' }, { label: 'Sunburst Silk', tag: 'solar', color: '#F59E0B' }, { label: 'Emerald Linen', tag: 'forest', color: '#15803D' }] },
      { slotLabel: 'Trim Accent', choices: [{ label: 'Starlight Silver', tag: 'night', color: '#CBD5E1' }, { label: 'Gold Filigree', tag: 'solar', color: '#FACC15' }, { label: 'Moss Braid', tag: 'forest', color: '#22C55E' }] },
      { slotLabel: 'Headpiece', choices: [{ label: 'Lunar Circlet', tag: 'night', color: '#6366F1' }, { label: 'Radiant Tiara', tag: 'solar', color: '#EA580C' }, { label: 'Leaf Wreath', tag: 'forest', color: '#10B981' }] },
    ],
    composerBriefs: [
      { client: 'Astronomer Play', requirement: 'Style a NIGHT-themed costume (at least 2 NIGHT pieces)!', requiredTags: ['night', 'night'] },
      { client: 'Solstice Parade', requirement: 'Style a radiant SOLAR costume (at least 2 SOLAR pieces)!', requiredTags: ['solar', 'solar'] },
      { client: 'Woodland Opera', requirement: 'Style a natural FOREST costume (at least 2 FOREST pieces)!', requiredTags: ['forest', 'forest'] },
    ],
  },
  sticker_story: {
    id: 'sticker_story',
    mechanic: 'modular_composer',
    studioName: 'Sticker Diorama Book',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Scene Backdrop', choices: [{ label: 'Coral Bay', tag: 'ocean', color: '#0284C7' }, { label: 'Pine Camp', tag: 'camp', color: '#166534' }, { label: 'Starship Deck', tag: 'space', color: '#1E1B4B' }] },
      { slotLabel: 'Hero Sticker', choices: [{ label: 'Diver Otter', tag: 'ocean', color: '#38BDF8' }, { label: 'Scout Fox', tag: 'camp', color: '#F97316' }, { label: 'Astro Cat', tag: 'space', color: '#A855F7' }] },
      { slotLabel: 'Story Prop', choices: [{ label: 'Sunken Chest', tag: 'ocean', color: '#F59E0B' }, { label: 'Campfire Tent', tag: 'camp', color: '#EF4444' }, { label: 'Laser Comet', tag: 'space', color: '#EC4899' }] },
    ],
    composerBriefs: [
      { client: 'Page 1: Reef Quest', requirement: 'Place at least 2 OCEAN stickers to tell an underwater story!', requiredTags: ['ocean', 'ocean'] },
      { client: 'Page 2: Starry Hike', requirement: 'Place at least 2 CAMP stickers for a woodland adventure!', requiredTags: ['camp', 'camp'] },
      { client: 'Page 3: Orbit Mission', requirement: 'Place at least 2 SPACE stickers for a galactic finale!', requiredTags: ['space', 'space'] },
    ],
  },
  pattern_textile_designer: {
    id: 'pattern_textile_designer',
    mechanic: 'pixel_studio',
    studioName: 'Loom & Textile Mill',
    palette: ['#D97706', '#0D9488', '#BE123C', '#1D4ED8', '#FACC15', '#F8FAFC', '#1E293B', '#16A34A'],
    pixelBriefs: [
      { title: 'Weave 1: Symmetric Tapestry', goalText: 'Toggle Mirror Mode and weave a symmetric motif with ≥16 voxels & 3 colours!', minCells: 16, minColors: 3, requireSymmetry: true },
      { title: 'Weave 2: Royal Carpet', goalText: 'Design a symmetric heirloom textile with ≥22 voxels & 4 colours!', minCells: 22, minColors: 4, requireSymmetry: true },
    ],
  },
  comic_panel_creator: {
    id: 'comic_panel_creator',
    mechanic: 'modular_composer',
    studioName: 'Voxel Comic Press',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Action Setting', choices: [{ label: 'Rooftop City', tag: 'hero', color: '#1E3A8A' }, { label: 'Secret Lab', tag: 'sci', color: '#0F766E' }, { label: 'Pastry Bakery', tag: 'comedy', color: '#B45309' }] },
      { slotLabel: 'Lead Character', choices: [{ label: 'Captain Block', tag: 'hero', color: '#EF4444' }, { label: 'Dr. Spark', tag: 'sci', color: '#38BDF8' }, { label: 'Chef Muffin', tag: 'comedy', color: '#F59E0B' }] },
      { slotLabel: 'Speech Burst', choices: [{ label: '"TO THE RESCUE!"', tag: 'hero', color: '#FACC15' }, { label: '"EUREKA!"', tag: 'sci', color: '#22C55E' }, { label: '"WHO ATE MY PIE?!"', tag: 'comedy', color: '#EC4899' }] },
    ],
    composerBriefs: [
      { client: 'Issue #1: Action', requirement: 'Compose a HERO panel with at least 2 HERO elements!', requiredTags: ['hero', 'hero'] },
      { client: 'Issue #2: Eureka', requirement: 'Compose a SCI-FI invention panel (2+ SCI elements)!', requiredTags: ['sci', 'sci'] },
      { client: 'Issue #3: Laughs', requirement: 'Compose a COMEDY strip panel (2+ COMEDY elements)!', requiredTags: ['comedy', 'comedy'] },
    ],
  },
  window_art: {
    id: 'window_art',
    mechanic: 'pixel_studio',
    studioName: 'Stained-Glass Cathedral',
    palette: ['#EF4444', '#F59E0B', '#38BDF8', '#22C55E', '#A855F7', '#EC4899', '#FDE047', '#1E1B4B'],
    pixelBriefs: [
      { title: 'Pane 1: Rose Window', goalText: 'Craft a symmetric stained-glass pane with ≥18 glowing voxels & 4 colours!', minCells: 18, minColors: 4, requireSymmetry: true },
      { title: 'Pane 2: Prism Arch', goalText: 'Craft a symmetric prism arch with ≥24 voxels & 4 colours!', minCells: 24, minColors: 4, requireSymmetry: true },
    ],
  },
  creature_colourist: {
    id: 'creature_colourist',
    mechanic: 'modular_composer',
    studioName: 'Voxel Creature Sanctuary',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Habitat Camo', choices: [{ label: 'Glacier Frost', tag: 'ice', color: '#38BDF8' }, { label: 'Jungle Moss', tag: 'jungle', color: '#16A34A' }, { label: 'Volcano Ember', tag: 'lava', color: '#EA580C' }] },
      { slotLabel: 'Scale Pattern', choices: [{ label: 'Crystal Stripes', tag: 'ice', color: '#93C5FD' }, { label: 'Leaf Spots', tag: 'jungle', color: '#4ADE80' }, { label: 'Magma Cracks', tag: 'lava', color: '#FACC15' }] },
      { slotLabel: 'Crest Glow', choices: [{ label: 'Aurora Halo', tag: 'ice', color: '#818CF8' }, { label: 'Firefly Crest', tag: 'jungle', color: '#22C55E' }, { label: 'Solar Plume', tag: 'lava', color: '#EF4444' }] },
    ],
    composerBriefs: [
      { client: 'Arctic Survey', requirement: 'Design an ICE-adapted creature (2+ ICE traits)!', requiredTags: ['ice', 'ice'] },
      { client: 'Canopy Study', requirement: 'Design a JUNGLE-adapted creature (2+ JUNGLE traits)!', requiredTags: ['jungle', 'jungle'] },
      { client: 'Caldera Watch', requirement: 'Design a LAVA-adapted creature (2+ LAVA traits)!', requiredTags: ['lava', 'lava'] },
    ],
  },
  album_cover_atelier: {
    id: 'album_cover_atelier',
    mechanic: 'modular_composer',
    studioName: 'Vinyl Cover Studio',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Sleeve Art', choices: [{ label: 'Neon Synth Grid', tag: 'synth', color: '#9333EA' }, { label: 'Autumn Acoustic', tag: 'folk', color: '#D97706' }, { label: 'Midnight Jazz', tag: 'jazz', color: '#1E3A8A' }] },
      { slotLabel: 'Centrepiece', choices: [{ label: 'Laser Cassette', tag: 'synth', color: '#EC4899' }, { label: 'Cedar Guitar', tag: 'folk', color: '#B45309' }, { label: 'Brass Trumpet', tag: 'jazz', color: '#FACC15' }] },
      { slotLabel: 'Typography', choices: [{ label: 'Chrome Pixel', tag: 'synth', color: '#38BDF8' }, { label: 'Handwritten Ink', tag: 'folk', color: '#16A34A' }, { label: 'Gold Deco', tag: 'jazz', color: '#F59E0B' }] },
    ],
    composerBriefs: [
      { client: 'Pixelwave LP', requirement: 'Design a SYNTH album cover (2+ SYNTH choices)!', requiredTags: ['synth', 'synth'] },
      { client: 'Campfire Echoes', requirement: 'Design a warm FOLK cover (2+ FOLK choices)!', requiredTags: ['folk', 'folk'] },
      { client: 'Blue Note Live', requirement: 'Design a classy JAZZ cover (2+ JAZZ choices)!', requiredTags: ['jazz', 'jazz'] },
    ],
  },
  poster_puzzle: {
    id: 'poster_puzzle',
    mechanic: 'modular_composer',
    studioName: 'Event Poster Press',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Poster Header', choices: [{ label: 'SCIENCE EXPO', tag: 'expo', color: '#0284C7' }, { label: 'ART FESTIVAL', tag: 'art', color: '#EC4899' }, { label: 'MUSIC NIGHT', tag: 'music', color: '#7C3AED' }] },
      { slotLabel: 'Hero Graphic', choices: [{ label: 'Atom & Rocket', tag: 'expo', color: '#38BDF8' }, { label: 'Paint Palette', tag: 'art', color: '#F59E0B' }, { label: 'Sound Waves', tag: 'music', color: '#A855F7' }] },
      { slotLabel: 'Footer Banner', choices: [{ label: 'Hall A · Free Lab', tag: 'expo', color: '#14B8A6' }, { label: 'Gallery Courtyard', tag: 'art', color: '#F43F5E' }, { label: 'Doors 7 PM', tag: 'music', color: '#6366F1' }] },
    ],
    composerBriefs: [
      { client: 'School Science Fair', requirement: 'Assemble an EXPO poster (2+ EXPO elements)!', requiredTags: ['expo', 'expo'] },
      { client: 'Open Gallery Day', requirement: 'Assemble an ART festival poster (2+ ART elements)!', requiredTags: ['art', 'art'] },
      { client: 'Friday Concert', requirement: 'Assemble a MUSIC night poster (2+ MUSIC elements)!', requiredTags: ['music', 'music'] },
    ],
  },
  shape_sculptor: {
    id: 'shape_sculptor',
    mechanic: 'pixel_studio',
    studioName: 'Block Carving Workshop',
    palette: ['#94A3B8', '#CBD5E1', '#D97706', '#F59E0B', '#14B8A6', '#0EA5E9', '#64748B', '#F8FAFC'],
    pixelBriefs: [
      { title: 'Sculpture 1: Stone Arch', goalText: 'Sculpt a symmetric monument with ≥16 blocks and 2+ stone tones!', minCells: 16, minColors: 2, requireSymmetry: true },
      { title: 'Sculpture 2: Crown Bust', goalText: 'Sculpt a symmetric royal bust with ≥20 blocks and 3+ tones!', minCells: 20, minColors: 3, requireSymmetry: true },
    ],
  },
  garden_layout_designer: {
    id: 'garden_layout_designer',
    mechanic: 'modular_composer',
    studioName: 'Botanical Terrace Studio',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Water Feature', choices: [{ label: 'Koi Lotus Pond', tag: 'zen', color: '#14B8A6' }, { label: 'Stone Fountain', tag: 'classic', color: '#64748B' }, { label: 'Rain Barrel', tag: 'harvest', color: '#0284C7' }] },
      { slotLabel: 'Planting Beds', choices: [{ label: 'Bamboo & Moss', tag: 'zen', color: '#16A34A' }, { label: 'Rose Hedges', tag: 'classic', color: '#E11D48' }, { label: 'Tomato & Herb Rows', tag: 'harvest', color: '#F97316' }] },
      { slotLabel: 'Garden Feature', choices: [{ label: 'Cedar Tea Bench', tag: 'zen', color: '#A16207' }, { label: 'Marble Sundial', tag: 'classic', color: '#CBD5E1' }, { label: 'Pollinator Hive', tag: 'harvest', color: '#FACC15' }] },
    ],
    composerBriefs: [
      { client: 'Quiet Courtyard', requirement: 'Design a peaceful ZEN garden (2+ ZEN items)!', requiredTags: ['zen', 'zen'] },
      { client: 'Palace Lawn', requirement: 'Design a CLASSIC formal garden (2+ CLASSIC items)!', requiredTags: ['classic', 'classic'] },
      { client: 'Community Kitchen', requirement: 'Design a productive HARVEST garden (2+ HARVEST items)!', requiredTags: ['harvest', 'harvest'] },
    ],
  },
  room_decor_remix: {
    id: 'room_decor_remix',
    mechanic: 'modular_composer',
    studioName: 'Interior Voxel Loft',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Wall Palette', choices: [{ label: 'Warm Oak & Cream', tag: 'cozy', color: '#D97706' }, { label: 'Crisp Slate & Mint', tag: 'modern', color: '#14B8A6' }, { label: 'Deep Indigo Star', tag: 'studio', color: '#4338CA' }] },
      { slotLabel: 'Key Furniture', choices: [{ label: 'Reading Armchair', tag: 'cozy', color: '#EA580C' }, { label: 'Minimalist Desk', tag: 'modern', color: '#38BDF8' }, { label: 'Dual-Monitor Rig', tag: 'studio', color: '#6366F1' }] },
      { slotLabel: 'Lighting', choices: [{ label: 'Amber Floor Lamp', tag: 'cozy', color: '#FACC15' }, { label: 'Linear Track Bar', tag: 'modern', color: '#E2E8F0' }, { label: 'RGB Accent Strip', tag: 'studio', color: '#EC4899' }] },
    ],
    composerBriefs: [
      { client: 'Book Lover Loft', requirement: 'Style a COZY reading room (2+ COZY choices)!', requiredTags: ['cozy', 'cozy'] },
      { client: 'Architect Flat', requirement: 'Style a MODERN workspace (2+ MODERN choices)!', requiredTags: ['modern', 'modern'] },
      { client: 'Game Dev Den', requirement: 'Style a creative STUDIO den (2+ STUDIO choices)!', requiredTags: ['studio', 'studio'] },
    ],
  },
  flag_designer: {
    id: 'flag_designer',
    mechanic: 'pixel_studio',
    studioName: 'Vexillology Banner Hall',
    palette: ['#EF4444', '#FACC15', '#22C55E', '#2563EB', '#F8FAFC', '#0F172A', '#F97316', '#7C3AED'],
    pixelBriefs: [
      { title: 'Banner 1: Tricolour Republic', goalText: 'Design a crisp flag using at least 24 voxels and exactly 3+ bold colours!', minCells: 24, minColors: 3 },
      { title: 'Banner 2: Symmetric Crest Flag', goalText: 'Design a symmetric heraldic flag using ≥20 voxels and 3+ colours!', minCells: 20, minColors: 3, requireSymmetry: true },
    ],
  },
  tiny_animation_studio: {
    id: 'tiny_animation_studio',
    mechanic: 'pixel_studio',
    studioName: 'Flipbook Sprite Lab',
    palette: ['#FACC15', '#38BDF8', '#22C55E', '#EF4444', '#A855F7', '#F97316', '#F8FAFC', '#1E293B'],
    pixelBriefs: [
      { title: 'Sprite Animation: 4-Frame Loop', goalText: 'Draw across the canvas (switch frames 1–4 & preview Play Loop) with ≥14 voxels & 2+ colours!', minCells: 14, minColors: 2, isAnimation: true },
      { title: 'Sprite 2: Hero Dance', goalText: 'Paint an expressive voxel sprite with ≥18 voxels & 3+ colours!', minCells: 18, minColors: 3, isAnimation: true },
    ],
  },
  lettering_atelier: {
    id: 'lettering_atelier',
    mechanic: 'pixel_studio',
    studioName: 'Pixel Type Foundry',
    palette: ['#F8FAFC', '#FACC15', '#38BDF8', '#EC4899', '#22C55E', '#F97316', '#A855F7', '#EF4444'],
    pixelBriefs: [
      { title: 'Monogram 1: Bold Initial', goalText: 'Sculpt a crisp pixel-art letter or monogram using ≥14 voxels & 2+ colours!', minCells: 14, minColors: 2 },
      { title: 'Monogram 2: Neon Sign', goalText: 'Design a glowing two-tone voxel badge using ≥18 voxels & 3+ colours!', minCells: 18, minColors: 3 },
    ],
  },
  palette_balance: {
    id: 'palette_balance',
    mechanic: 'pixel_studio',
    studioName: 'Colour Harmony Lab',
    palette: ['#EF4444', '#FB923C', '#FDE047', '#4ADE80', '#38BDF8', '#818CF8', '#E879F9', '#F8FAFC'],
    pixelBriefs: [
      { title: 'Harmony 1: Warm & Cool Balance', goalText: 'Fill ≥20 tiles using at least 4 harmonious colours!', minCells: 20, minColors: 4 },
      { title: 'Harmony 2: Symmetric Spectrum', goalText: 'Paint a symmetric rainbow composition with ≥24 tiles and 5+ colours!', minCells: 24, minColors: 5, requireSymmetry: true },
    ],
  },
  paper_collage: {
    id: 'paper_collage',
    mechanic: 'modular_composer',
    studioName: 'Cut-Paper Craft Table',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Paper Base', choices: [{ label: 'Kraft Autumn', tag: 'autumn', color: '#B45309' }, { label: 'Sky Origami', tag: 'sky', color: '#0EA5E9' }, { label: 'Meadow Pastel', tag: 'spring', color: '#22C55E' }] },
      { slotLabel: 'Cutout Layer', choices: [{ label: 'Maple Leaves', tag: 'autumn', color: '#EA580C' }, { label: 'Paper Clouds', tag: 'sky', color: '#E2E8F0' }, { label: 'Tulip Stems', tag: 'spring', color: '#EC4899' }] },
      { slotLabel: 'Top Stamp', choices: [{ label: 'Acorn Seal', tag: 'autumn', color: '#D97706' }, { label: 'Hot-Air Balloon', tag: 'sky', color: '#EF4444' }, { label: 'Honeybee Cutout', tag: 'spring', color: '#FACC15' }] },
    ],
    composerBriefs: [
      { client: 'Autumn Scrapbook', requirement: 'Craft an AUTUMN collage (2+ AUTUMN paper layers)!', requiredTags: ['autumn', 'autumn'] },
      { client: 'Cloud Mobile', requirement: 'Craft a SKY collage (2+ SKY layers)!', requiredTags: ['sky', 'sky'] },
      { client: 'Spring Card', requirement: 'Craft a SPRING collage (2+ SPRING layers)!', requiredTags: ['spring', 'spring'] },
    ],
  },
  fashion_studio: {
    id: 'fashion_studio',
    mechanic: 'modular_composer',
    studioName: 'Voxel Runway Atelier',
    palette: STANDARD_PALETTE,
    slots: [
      { slotLabel: 'Jacket', choices: [{ label: 'Tech Bomber', tag: 'street', color: '#334155' }, { label: 'Tailored Blazer', tag: 'gala', color: '#1E3A8A' }, { label: 'Rain Parka', tag: 'outdoor', color: '#F59E0B' }] },
      { slotLabel: 'Footwear', choices: [{ label: 'High-Top Sneakers', tag: 'street', color: '#EC4899' }, { label: 'Patent Loafers', tag: 'gala', color: '#6366F1' }, { label: 'Trail Boots', tag: 'outdoor', color: '#16A34A' }] },
      { slotLabel: 'Accessory', choices: [{ label: 'Pixel Cap', tag: 'street', color: '#38BDF8' }, { label: 'Silk Bowtie', tag: 'gala', color: '#E11D48' }, { label: 'Explorer Pack', tag: 'outdoor', color: '#D97706' }] },
    ],
    composerBriefs: [
      { client: 'City Skate Look', requirement: 'Style a STREETWEAR outfit (2+ STREET items)!', requiredTags: ['street', 'street'] },
      { client: 'Awards Evening', requirement: 'Style a sharp GALA look (2+ GALA items)!', requiredTags: ['gala', 'gala'] },
      { client: 'Alpine Trail', requirement: 'Style an OUTDOOR look (2+ OUTDOOR items)!', requiredTags: ['outdoor', 'outdoor'] },
    ],
  },
  light_and_shadow_painter: {
    id: 'light_and_shadow_painter',
    mechanic: 'pixel_studio',
    studioName: 'Chiaroscuro Voxel Studio',
    palette: ['#FEF08A', '#FACC15', '#F97316', '#94A3B8', '#475569', '#1E293B', '#0F172A', '#38BDF8'],
    pixelBriefs: [
      { title: 'Study 1: Sunlit Cube', goalText: 'Paint bright highlights AND deep shadows using ≥18 voxels & 3+ tones!', minCells: 18, minColors: 3 },
      { title: 'Study 2: Lantern Arch', goalText: 'Paint a symmetric glowing lantern scene using ≥22 voxels & 4+ tones!', minCells: 22, minColors: 4, requireSymmetry: true },
    ],
  },
};
