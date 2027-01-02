/**
 * Category 12: Everyday Life, Management and Simulation (Games 221..240)
 * 20 real-time shift-based voxel venue operations sims with live queue timers,
 * specialised matching stations, supply restocking, budget & guest satisfaction!
 */

export interface SimStation {
  key: string;
  label: string;
  color: string;
}

export interface SimTaskTemplate {
  title: string;
  stationKey: string;
  reward: number;
}

export interface SimulationGameSpec {
  id: string;
  venueName: string;
  roleTitle: string;
  currencyLabel: string;
  stations: [SimStation, SimStation, SimStation];
  tasks: SimTaskTemplate[];
}

export const SIMULATION_GAME_SPECS: Record<string, SimulationGameSpec> = {
  tiny_cafe_manager: {
    id: 'tiny_cafe_manager',
    venueName: 'Voxel Corner Café',
    roleTitle: 'Head Barista',
    currencyLabel: 'Coins',
    stations: [
      { key: 'coffee', label: 'Espresso Bar', color: '#B45309' },
      { key: 'pastry', label: 'Bakery Oven', color: '#F59E0B' },
      { key: 'tea', label: 'Matcha Counter', color: '#16A34A' },
    ],
    tasks: [
      { title: 'Oat Latte Order', stationKey: 'coffee', reward: 12 },
      { title: 'Warm Croissant', stationKey: 'pastry', reward: 10 },
      { title: 'Iced Mint Tea', stationKey: 'tea', reward: 11 },
      { title: 'Blueberry Muffin', stationKey: 'pastry', reward: 12 },
      { title: 'Double Cocoa Mocha', stationKey: 'coffee', reward: 14 },
    ],
  },
  bookshop_keeper: {
    id: 'bookshop_keeper',
    venueName: 'Oakleaf Bookshop',
    roleTitle: 'Shopkeeper',
    currencyLabel: 'Coins',
    stations: [
      { key: 'fiction', label: 'Story Shelves', color: '#7C3AED' },
      { key: 'science', label: 'Atlas & Science', color: '#0284C7' },
      { key: 'wrap', label: 'Gift Counter', color: '#EC4899' },
    ],
    tasks: [
      { title: 'Mystery Novel Search', stationKey: 'fiction', reward: 12 },
      { title: 'Star Atlas Edition', stationKey: 'science', reward: 14 },
      { title: 'Ribbon Gift Wrap', stationKey: 'wrap', reward: 11 },
      { title: 'Robotics Field Guide', stationKey: 'science', reward: 13 },
    ],
  },
  airport_ground_crew: {
    id: 'airport_ground_crew',
    venueName: 'Skyline Terminal 3',
    roleTitle: 'Ground Lead',
    currencyLabel: 'Score',
    stations: [
      { key: 'fuel', label: 'Fuel Tanker', color: '#F97316' },
      { key: 'baggage', label: 'Baggage Loader', color: '#0EA5E9' },
      { key: 'gate', label: 'Runway Pushback', color: '#22C55E' },
    ],
    tasks: [
      { title: 'Flight 204 Refuel', stationKey: 'fuel', reward: 14 },
      { title: 'Cargo Bay Unload', stationKey: 'baggage', reward: 12 },
      { title: 'Gate B2 Clear Taxi', stationKey: 'gate', reward: 15 },
      { title: 'Express Charter Fuel', stationKey: 'fuel', reward: 13 },
    ],
  },
  festival_planner: {
    id: 'festival_planner',
    venueName: 'Lantern Plaza Festival',
    roleTitle: 'Event Director',
    currencyLabel: 'Cheer',
    stations: [
      { key: 'stage', label: 'Main Stage Crew', color: '#A855F7' },
      { key: 'food', label: 'Snack Stalls', color: '#F59E0B' },
      { key: 'lights', label: 'Lantern Lighting', color: '#EC4899' },
    ],
    tasks: [
      { title: 'Band Soundcheck', stationKey: 'stage', reward: 14 },
      { title: 'Restock Pretzel Cart', stationKey: 'food', reward: 11 },
      { title: 'Glow Archway Dimmer', stationKey: 'lights', reward: 13 },
      { title: 'Opening Parade Cue', stationKey: 'stage', reward: 15 },
    ],
  },
  city_park_steward: {
    id: 'city_park_steward',
    venueName: 'Emerald Commons Park',
    roleTitle: 'Park Steward',
    currencyLabel: 'Eco',
    stations: [
      { key: 'garden', label: 'Flower Care', color: '#16A34A' },
      { key: 'pond', label: 'Duck Pond Dock', color: '#0EA5E9' },
      { key: 'trails', label: 'Trail Patrol', color: '#D97706' },
    ],
    tasks: [
      { title: 'Water Tulip Terrace', stationKey: 'garden', reward: 12 },
      { title: 'Clear Lily Pad Weir', stationKey: 'pond', reward: 13 },
      { title: 'Repair Cedar Bench', stationKey: 'trails', reward: 14 },
      { title: 'Prune Rose Arch', stationKey: 'garden', reward: 11 },
    ],
  },
  train_station_scheduler: {
    id: 'train_station_scheduler',
    venueName: 'Grand Central Voxel',
    roleTitle: 'Chief Dispatcher',
    currencyLabel: 'On-Time',
    stations: [
      { key: 'p1', label: 'Platform 1 · Local', color: '#2563EB' },
      { key: 'p2', label: 'Platform 2 · Express', color: '#EF4444' },
      { key: 'p3', label: 'Platform 3 · Cargo', color: '#D97706' },
    ],
    tasks: [
      { title: 'Commuter Shuttle #8', stationKey: 'p1', reward: 12 },
      { title: 'Silver Bullet Express', stationKey: 'p2', reward: 16 },
      { title: 'Timber Freight Line', stationKey: 'p3', reward: 13 },
      { title: 'Harbour Coastal Rail', stationKey: 'p1', reward: 12 },
    ],
  },
  pet_shelter_coordinator: {
    id: 'pet_shelter_coordinator',
    venueName: 'Paws & Whiskers Haven',
    roleTitle: 'Care Coordinator',
    currencyLabel: 'Hearts',
    stations: [
      { key: 'feed', label: 'Treat Kitchen', color: '#F97316' },
      { key: 'groom', label: 'Brush & Bath', color: '#38BDF8' },
      { key: 'play', label: 'Meadow Play Yard', color: '#22C55E' },
    ],
    tasks: [
      { title: 'Puppy Dinner Bowl', stationKey: 'feed', reward: 12 },
      { title: 'Fluffy Cat Brushing', stationKey: 'groom', reward: 13 },
      { title: 'Fetch Session', stationKey: 'play', reward: 14 },
      { title: 'Bunny Carrot Snack', stationKey: 'feed', reward: 11 },
    ],
  },
  food_truck_strategist: {
    id: 'food_truck_strategist',
    venueName: 'Rolling Taco & Bao Van',
    roleTitle: 'Head Chef',
    currencyLabel: 'Coins',
    stations: [
      { key: 'grill', label: 'Sizzle Grill', color: '#EF4444' },
      { key: 'steam', label: 'Bao Steamer', color: '#F59E0B' },
      { key: 'drinks', label: 'Citrus Cooler', color: '#14B8A6' },
    ],
    tasks: [
      { title: 'Veggie Grill Wrap', stationKey: 'grill', reward: 13 },
      { title: 'Sweet Ginger Bao', stationKey: 'steam', reward: 12 },
      { title: 'Mango Fizz Cup', stationKey: 'drinks', reward: 10 },
      { title: 'Spicy Taco Trio', stationKey: 'grill', reward: 15 },
    ],
  },
  hotel_front_desk: {
    id: 'hotel_front_desk',
    venueName: 'Grand Driftvale Inn',
    roleTitle: 'Concierge',
    currencyLabel: 'Stars',
    stations: [
      { key: 'checkin', label: 'Key Check-In', color: '#6366F1' },
      { key: 'bell', label: 'Luggage Cart', color: '#D97706' },
      { key: 'room', label: 'Room Service', color: '#10B981' },
    ],
    tasks: [
      { title: 'Suite 402 Arrival', stationKey: 'checkin', reward: 14 },
      { title: 'Deliver Three Trunks', stationKey: 'bell', reward: 12 },
      { title: 'Fresh Towels Floor 3', stationKey: 'room', reward: 13 },
      { title: 'Late Express Check-In', stationKey: 'checkin', reward: 15 },
    ],
  },
  community_garden_manager: {
    id: 'community_garden_manager',
    venueName: 'Sunbeam Shared Plots',
    roleTitle: 'Plot Planner',
    currencyLabel: 'Harvest',
    stations: [
      { key: 'water', label: 'Drip Irrigation', color: '#0EA5E9' },
      { key: 'soil', label: 'Compost Bin', color: '#92400E' },
      { key: 'pick', label: 'Harvest Basket', color: '#22C55E' },
    ],
    tasks: [
      { title: 'Thirsty Tomato Row', stationKey: 'water', reward: 12 },
      { title: 'Enrich Carrot Bed', stationKey: 'soil', reward: 13 },
      { title: 'Pick Ripe Strawberries', stationKey: 'pick', reward: 15 },
      { title: 'Mist Herb Spiral', stationKey: 'water', reward: 11 },
    ],
  },
  wildlife_sanctuary_manager: {
    id: 'wildlife_sanctuary_manager',
    venueName: 'Highland Animal Reserve',
    roleTitle: 'Ranger Chief',
    currencyLabel: 'Care',
    stations: [
      { key: 'vet', label: 'Wildlife Clinic', color: '#EC4899' },
      { key: 'forage', label: 'Feeding Station', color: '#16A34A' },
      { key: 'fence', label: 'Habitat Repair', color: '#D97706' },
    ],
    tasks: [
      { title: 'Owl Wing Checkup', stationKey: 'vet', reward: 15 },
      { title: 'Fill Deer Hay Rack', stationKey: 'forage', reward: 12 },
      { title: 'Patch Creek Bridge', stationKey: 'fence', reward: 13 },
      { title: 'Fox Cub Hydration', stationKey: 'vet', reward: 14 },
    ],
  },
  space_colony_administrator: {
    id: 'space_colony_administrator',
    venueName: 'Nova Orbital Dome',
    roleTitle: 'Base Commander',
    currencyLabel: 'Credits',
    stations: [
      { key: 'o2', label: 'Oxygen Scrubbers', color: '#38BDF8' },
      { key: 'solar', label: 'Solar Array', color: '#FACC15' },
      { key: 'hydro', label: 'Hydroponics Bay', color: '#22C55E' },
    ],
    tasks: [
      { title: 'Rebalance Dome O₂', stationKey: 'o2', reward: 15 },
      { title: 'Align Wing Panels', stationKey: 'solar', reward: 14 },
      { title: 'Harvest Space Lettuce', stationKey: 'hydro', reward: 13 },
      { title: 'Backup Battery Boost', stationKey: 'solar', reward: 14 },
    ],
  },
  recycling_centre_manager: {
    id: 'recycling_centre_manager',
    venueName: 'GreenCycle Sorting Plant',
    roleTitle: 'Plant Manager',
    currencyLabel: 'Tons',
    stations: [
      { key: 'metal', label: 'Magnet Metal Line', color: '#64748B' },
      { key: 'paper', label: 'Paper Baler', color: '#0EA5E9' },
      { key: 'glass', label: 'Glass Crusher', color: '#10B981' },
    ],
    tasks: [
      { title: 'Crate of Tin Cans', stationKey: 'metal', reward: 13 },
      { title: 'Bundle of Newspapers', stationKey: 'paper', reward: 12 },
      { title: 'Clear Glass Bottles', stationKey: 'glass', reward: 14 },
      { title: 'Cardboard Delivery', stationKey: 'paper', reward: 12 },
    ],
  },
  museum_curator: {
    id: 'museum_curator',
    venueName: 'Voxel Heritage Museum',
    roleTitle: 'Head Curator',
    currencyLabel: 'Prestige',
    stations: [
      { key: 'polish', label: 'Restoration Bench', color: '#D97706' },
      { key: 'tour', label: 'Docent Tour Desk', color: '#6366F1' },
      { key: 'light', label: 'Gallery Spotlights', color: '#F59E0B' },
    ],
    tasks: [
      { title: 'Clean Bronze Vase', stationKey: 'polish', reward: 14 },
      { title: 'Guide School Class', stationKey: 'tour', reward: 15 },
      { title: 'Dim Tapestry Lamp', stationKey: 'light', reward: 12 },
      { title: 'Mount Fossil Plaque', stationKey: 'polish', reward: 13 },
    ],
  },
  school_fair_planner: {
    id: 'school_fair_planner',
    venueName: 'Campus Spring Carnival',
    roleTitle: 'Fair Captain',
    currencyLabel: 'Tickets',
    stations: [
      { key: 'booth', label: 'Game Booths', color: '#EC4899' },
      { key: 'science', label: 'STEM Demo Tent', color: '#0EA5E9' },
      { key: 'prizes', label: 'Prize Counter', color: '#FACC15' },
    ],
    tasks: [
      { title: 'Refill Ring-Toss Pegs', stationKey: 'booth', reward: 12 },
      { title: 'Volcano Demo Ready', stationKey: 'science', reward: 15 },
      { title: 'Award Plush Trophy', stationKey: 'prizes', reward: 13 },
      { title: 'Robot Race Heat 2', stationKey: 'science', reward: 14 },
    ],
  },
  bee_farm_manager: {
    id: 'bee_farm_manager',
    venueName: 'Golden Comb Apiary',
    roleTitle: 'Master Beekeeper',
    currencyLabel: 'Jars',
    stations: [
      { key: 'frames', label: 'Honeycomb Frames', color: '#F59E0B' },
      { key: 'extract', label: 'Spin Extractor', color: '#D97706' },
      { key: 'jar', label: 'Jar & Label Desk', color: '#22C55E' },
    ],
    tasks: [
      { title: 'Inspect Cedar Hive #4', stationKey: 'frames', reward: 13 },
      { title: 'Spin Wildflower Comb', stationKey: 'extract', reward: 15 },
      { title: 'Seal Clover Honey Jar', stationKey: 'jar', reward: 12 },
      { title: 'Check Queen Frame', stationKey: 'frames', reward: 14 },
    ],
  },
  aquarium_keeper: {
    id: 'aquarium_keeper',
    venueName: 'Blue Reef Aquarium',
    roleTitle: 'Marine Keeper',
    currencyLabel: 'Health',
    stations: [
      { key: 'feed', label: 'Krill & Kelp Prep', color: '#14B8A6' },
      { key: 'filter', label: 'Salinity Filter', color: '#0284C7' },
      { key: 'coral', label: 'Reef Lamp Check', color: '#EC4899' },
    ],
    tasks: [
      { title: 'Feed Manta Ray Tank', stationKey: 'feed', reward: 14 },
      { title: 'Balance Reef pH', stationKey: 'filter', reward: 15 },
      { title: 'Tune UV Coral Glow', stationKey: 'coral', reward: 13 },
      { title: 'Sea Otter Snack Time', stationKey: 'feed', reward: 12 },
    ],
  },
  theatre_stage_manager: {
    id: 'theatre_stage_manager',
    venueName: 'Starlight Playhouse',
    roleTitle: 'Stage Manager',
    currencyLabel: 'Applause',
    stations: [
      { key: 'curtain', label: 'Curtain & Rigging', color: '#E11D48' },
      { key: 'spot', label: 'Follow Spotlight', color: '#FACC15' },
      { key: 'audio', label: 'Sound Cue Board', color: '#8B5CF6' },
    ],
    tasks: [
      { title: 'Raise Velvet Curtain', stationKey: 'curtain', reward: 13 },
      { title: 'Spot Lead Violinist', stationKey: 'spot', reward: 15 },
      { title: 'Cue Thunder Effect', stationKey: 'audio', reward: 14 },
      { title: 'Drop Star Backdrop', stationKey: 'curtain', reward: 13 },
    ],
  },
  parcel_dispatch_planner: {
    id: 'parcel_dispatch_planner',
    venueName: 'Voxel Express Hub',
    roleTitle: 'Logistics Lead',
    currencyLabel: 'Delivered',
    stations: [
      { key: 'van', label: 'City Van Bay', color: '#3B82F6' },
      { key: 'bike', label: 'Cargo Bike Lane', color: '#22C55E' },
      { key: 'air', label: 'Priority Air Box', color: '#F97316' },
    ],
    tasks: [
      { title: 'Downtown Book Crate', stationKey: 'van', reward: 13 },
      { title: 'Same-Hour Pharmacy', stationKey: 'bike', reward: 14 },
      { title: 'Overnight Island Post', stationKey: 'air', reward: 16 },
      { title: 'Bakery Morning Box', stationKey: 'bike', reward: 12 },
    ],
  },
  power_grid_manager: {
    id: 'power_grid_manager',
    venueName: 'CleanGrid Control Room',
    roleTitle: 'Grid Operator',
    currencyLabel: 'MW',
    stations: [
      { key: 'solar', label: 'Solar Farm Bus', color: '#FACC15' },
      { key: 'wind', label: 'Offshore Wind Bus', color: '#38BDF8' },
      { key: 'battery', label: 'Grid Battery Bank', color: '#22C55E' },
    ],
    tasks: [
      { title: 'Noon Cooling Peak', stationKey: 'solar', reward: 14 },
      { title: 'Coastal Evening Surge', stationKey: 'wind', reward: 15 },
      { title: 'Hospital Backup Sync', stationKey: 'battery', reward: 16 },
      { title: 'Transit Rail Charge', stationKey: 'wind', reward: 13 },
    ],
  },
};
