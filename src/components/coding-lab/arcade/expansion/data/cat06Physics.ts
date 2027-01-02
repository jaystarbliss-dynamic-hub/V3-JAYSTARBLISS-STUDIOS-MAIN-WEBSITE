/**
 * Category 6: Physics and Engineering (Games 101..120)
 * 20 bespoke physics & engineering labs across 4 interactive simulators:
 *  - 'trajectory_lab': live 60fps HTML5 canvas parabolic launch with gravity & wind
 *  - 'balance_torque': live tilting voxel beam equilibrium (Torque = Mass × Distance)
 *  - 'chain_flow': interactive 5x5 domino / marble / conveyor / magnet path builder + animated simulation
 *  - 'gear_machine': live spinning mechanical ratio & repair lab
 */

export type PhysicsMechanic = 'trajectory_lab' | 'balance_torque' | 'chain_flow' | 'gear_machine';

export interface TrajectoryTrial {
  title: string;
  targetX: number; // 0.35..0.88 normalized width
  targetWidth: number; // 0.08..0.14
  wind: number; // -12..+12
  gravity: number; // 280..420
  hint: string;
}

export interface TorqueTrial {
  title: string;
  fixedWeights: Array<{ pos: number; mass: number; label: string }>; // pos -4..-1 (left)
  availableMasses: number[];
  hint: string;
}

export interface ChainTrial {
  title: string;
  start: { r: number; c: number };
  goal: { r: number; c: number };
  blocked: Array<{ r: number; c: number }>;
  maxBlocks: number;
}

export interface GearTrial {
  title: string;
  prompt: string;
  driverTeeth: number;
  driverRpm: number;
  targetRpm: number;
  options: Array<{ label: string; drivenTeeth: number; note: string }>;
  answerIndex: number;
}

export interface PhysicsGameSpec {
  id: string;
  mechanic: PhysicsMechanic;
  venue: string;
  unitLabel: string;
  trajectoryTrials?: TrajectoryTrial[];
  torqueTrials?: TorqueTrial[];
  chainTrials?: ChainTrial[];
  gearTrials?: GearTrial[];
}

export const PHYSICS_GAME_SPECS: Record<string, PhysicsGameSpec> = {
  domino_architect: {
    id: 'domino_architect',
    mechanic: 'chain_flow',
    venue: 'Domino Hall',
    unitLabel: 'Dominoes',
    chainTrials: [
      { title: 'Trial 1: Bridge the Pillar', start: { r: 2, c: 0 }, goal: { r: 2, c: 4 }, blocked: [{ r: 2, c: 2 }], maxBlocks: 7 },
      { title: 'Trial 2: Twin Wall Slalom', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, blocked: [{ r: 1, c: 1 }, { r: 3, c: 3 }, { r: 2, c: 2 }], maxBlocks: 10 },
      { title: 'Trial 3: Grand Cascade', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, blocked: [{ r: 3, c: 1 }, { r: 2, c: 2 }, { r: 1, c: 3 }], maxBlocks: 10 },
    ],
  },
  pendulum_lab: {
    id: 'pendulum_lab',
    mechanic: 'trajectory_lab',
    venue: 'Pendulum Release Chamber',
    unitLabel: 'Release Arc',
    trajectoryTrials: [
      { title: 'Release 1: Calm Swing', targetX: 0.58, targetWidth: 0.13, wind: 0, gravity: 320, hint: 'Try Angle ~45° and Power ~58%.' },
      { title: 'Release 2: Distant Bell', targetX: 0.78, targetWidth: 0.12, wind: 0, gravity: 330, hint: 'Increase Power toward ~74% at 45°.' },
      { title: 'Release 3: High Draft Swing', targetX: 0.66, targetWidth: 0.12, wind: -15, gravity: 320, hint: 'Headwind slows flight—boost Power slightly!' },
    ],
  },
  magnet_maze: {
    id: 'magnet_maze',
    mechanic: 'chain_flow',
    venue: 'Magnetic Flux Foundry',
    unitLabel: 'Mag-Rails',
    chainTrials: [
      { title: 'Flux 1: Polarity Detour', start: { r: 0, c: 0 }, goal: { r: 0, c: 4 }, blocked: [{ r: 0, c: 2 }], maxBlocks: 7 },
      { title: 'Flux 2: Coil Weave', start: { r: 0, c: 2 }, goal: { r: 4, c: 2 }, blocked: [{ r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }], maxBlocks: 10 },
      { title: 'Flux 3: Core Circuit', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, blocked: [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 3 }], maxBlocks: 10 },
    ],
  },
  bridge_balancer: {
    id: 'bridge_balancer',
    mechanic: 'balance_torque',
    venue: 'Cantilever Bridge Span',
    unitLabel: 'Tonnes',
    torqueTrials: [
      { title: 'Span 1: Symmetric Pier', fixedWeights: [{ pos: -3, mass: 4, label: '4t Stone' }], availableMasses: [2, 3, 4, 6], hint: 'Left Torque = 4 × 3 = 12. Place 4t at +3 or 6t at +2!' },
      { title: 'Span 2: Heavy Freight', fixedWeights: [{ pos: -2, mass: 6, label: '6t Cargo' }, { pos: -4, mass: 2, label: '2t Crate' }], availableMasses: [2, 4, 5, 6], hint: 'Left Torque = (6×2)+(2×4) = 20. Try 5t at +4!' },
      { title: 'Span 3: Twin Deck', fixedWeights: [{ pos: -3, mass: 6, label: '6t Arch' }], availableMasses: [3, 6, 9], hint: 'Left Torque = 18. Place 9t at +2 or 6t at +3!' },
    ],
  },
  wind_tunnel: {
    id: 'wind_tunnel',
    mechanic: 'trajectory_lab',
    venue: 'Aerodynamic Wind Tunnel',
    unitLabel: 'Thrust',
    trajectoryTrials: [
      { title: 'Test 1: Tailwind Glide', targetX: 0.72, targetWidth: 0.13, wind: 22, gravity: 310, hint: 'Tailwind carries your glider farther—ease off Power!' },
      { title: 'Test 2: Headwind Punch', targetX: 0.62, targetWidth: 0.12, wind: -26, gravity: 320, hint: 'Strong headwind—use steeper Power around 72%!' },
      { title: 'Test 3: Precision Gust', targetX: 0.80, targetWidth: 0.11, wind: 14, gravity: 340, hint: '42° angle with ~70% thrust rides the breeze cleanly.' },
    ],
  },
  waterwheel_workshop: {
    id: 'waterwheel_workshop',
    mechanic: 'gear_machine',
    venue: 'Millstream Waterwheel',
    unitLabel: 'RPM',
    gearTrials: [
      { title: 'Mill 1: Flour Grindstone', prompt: 'The 24-tooth waterwheel spins at 30 RPM. Pick a driven gear to spin the millstone at 60 RPM (2× faster)!', driverTeeth: 24, driverRpm: 30, targetRpm: 60, options: [{ label: '12-Tooth Pinion', drivenTeeth: 12, note: '24/12 = 2× speed' }, { label: '24-Tooth Wheel', drivenTeeth: 24, note: '1× speed' }, { label: '48-Tooth Wheel', drivenTeeth: 48, note: '0.5× speed' }], answerIndex: 0 },
      { title: 'Mill 2: Slow Saw Lever', prompt: 'The 20-tooth paddle wheel turns at 40 RPM. Choose the gear that steps speed DOWN to 20 RPM (higher torque)!', driverTeeth: 20, driverRpm: 40, targetRpm: 20, options: [{ label: '10-Tooth Gear', drivenTeeth: 10, note: '80 RPM' }, { label: '40-Tooth Gear', drivenTeeth: 40, note: '20 RPM' }, { label: '20-Tooth Gear', drivenTeeth: 20, note: '40 RPM' }], answerIndex: 1 },
      { title: 'Mill 3: Dynamo Spin', prompt: 'The 30-tooth wheel turns at 20 RPM. Pick the gear that drives the lantern dynamo at 60 RPM (3× speed)!', driverTeeth: 30, driverRpm: 20, targetRpm: 60, options: [{ label: '15-Tooth Gear', drivenTeeth: 15, note: '40 RPM' }, { label: '10-Tooth Gear', drivenTeeth: 10, note: '60 RPM' }, { label: '60-Tooth Gear', drivenTeeth: 60, note: '10 RPM' }], answerIndex: 1 },
    ],
  },
  catapult_calibration: {
    id: 'catapult_calibration',
    mechanic: 'trajectory_lab',
    venue: 'Voxel Siege Range',
    unitLabel: 'Tension',
    trajectoryTrials: [
      { title: 'Range 1: Courtyard Target', targetX: 0.56, targetWidth: 0.13, wind: 0, gravity: 330, hint: 'Angle 45°, Power ~56% lands right on target.' },
      { title: 'Range 2: Far Watchtower', targetX: 0.82, targetWidth: 0.12, wind: 0, gravity: 330, hint: 'Power ~78% at 45° reaches the far tower!' },
      { title: 'Range 3: Crosswind Volley', targetX: 0.68, targetWidth: 0.11, wind: -18, gravity: 330, hint: 'Compensate for the -18 headwind with extra Power.' },
    ],
  },
  marble_run_designer: {
    id: 'marble_run_designer',
    mechanic: 'chain_flow',
    venue: 'Wooden Marble Track',
    unitLabel: 'Rails',
    chainTrials: [
      { title: 'Track 1: First Drop', start: { r: 0, c: 0 }, goal: { r: 4, c: 2 }, blocked: [{ r: 1, c: 0 }, { r: 2, c: 1 }], maxBlocks: 8 },
      { title: 'Track 2: Double Switchback', start: { r: 0, c: 4 }, goal: { r: 4, c: 0 }, blocked: [{ r: 1, c: 3 }, { r: 2, c: 2 }, { r: 3, c: 1 }], maxBlocks: 10 },
      { title: 'Track 3: Funnel Run', start: { r: 0, c: 1 }, goal: { r: 4, c: 4 }, blocked: [{ r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }], maxBlocks: 10 },
    ],
  },
  gearbox_genius: {
    id: 'gearbox_genius',
    mechanic: 'gear_machine',
    venue: 'Brass Gearbox Bench',
    unitLabel: 'Ratio',
    gearTrials: [
      { title: 'Gearbox 1: Overdrive', prompt: 'Input: 36 teeth at 25 RPM. Hit 75 RPM (3:1 ratio)!', driverTeeth: 36, driverRpm: 25, targetRpm: 75, options: [{ label: '12-Tooth Output', drivenTeeth: 12, note: '3× speed' }, { label: '18-Tooth Output', drivenTeeth: 18, note: '2× speed' }, { label: '72-Tooth Output', drivenTeeth: 72, note: '0.5× speed' }], answerIndex: 0 },
      { title: 'Gearbox 2: Crane Torque', prompt: 'Input: 16 teeth at 80 RPM. Step down to 20 RPM (1:4 ratio)!', driverTeeth: 16, driverRpm: 80, targetRpm: 20, options: [{ label: '32-Tooth Output', drivenTeeth: 32, note: '40 RPM' }, { label: '64-Tooth Output', drivenTeeth: 64, note: '20 RPM' }, { label: '8-Tooth Output', drivenTeeth: 8, note: '160 RPM' }], answerIndex: 1 },
      { title: 'Gearbox 3: Clockwork Sync', prompt: 'Input: 24 teeth at 45 RPM. Match 30 RPM smoothly!', driverTeeth: 24, driverRpm: 45, targetRpm: 30, options: [{ label: '36-Tooth Output', drivenTeeth: 36, note: '24/36 × 45 = 30 RPM' }, { label: '12-Tooth Output', drivenTeeth: 12, note: '90 RPM' }, { label: '48-Tooth Output', drivenTeeth: 48, note: '22.5 RPM' }], answerIndex: 0 },
    ],
  },
  pulley_puzzle: {
    id: 'pulley_puzzle',
    mechanic: 'gear_machine',
    venue: 'Dockside Pulley Hoist',
    unitLabel: 'Advantage',
    gearTrials: [
      { title: 'Hoist 1: 120 kg Crate', prompt: 'You can pull with 40 kg of force. Which pulley system gives 3× mechanical advantage to lift 120 kg?', driverTeeth: 30, driverRpm: 120, targetRpm: 40, options: [{ label: '3-Strand Block & Tackle', drivenTeeth: 90, note: '120 / 3 = 40 kg effort' }, { label: 'Single Fixed Pulley', drivenTeeth: 30, note: '1× (120 kg effort)' }, { label: '2-Strand Pulley', drivenTeeth: 60, note: '2× (60 kg effort)' }], answerIndex: 0 },
      { title: 'Hoist 2: 200 kg Bell', prompt: 'With 50 kg pull strength, select the pulley advantage needed for a 200 kg brass bell!', driverTeeth: 20, driverRpm: 200, targetRpm: 50, options: [{ label: '2-Strand Rig', drivenTeeth: 40, note: '100 kg effort' }, { label: '4-Strand Compound Rig', drivenTeeth: 80, note: '200 / 4 = 50 kg effort' }, { label: '1-Strand Rig', drivenTeeth: 20, note: '200 kg effort' }], answerIndex: 1 },
      { title: 'Hoist 3: 100 kg Sail', prompt: 'Effort limit is 50 kg. Pick the cleanest minimal pulley rig!', driverTeeth: 20, driverRpm: 100, targetRpm: 50, options: [{ label: '2-Strand Movable Pulley', drivenTeeth: 40, note: '100 / 2 = 50 kg' }, { label: 'Single Fixed Wheel', drivenTeeth: 20, note: '100 kg' }, { label: 'No Pulley', drivenTeeth: 10, note: 'Direct lift' }], answerIndex: 0 },
    ],
  },
  rube_goldberg_remix: {
    id: 'rube_goldberg_remix',
    mechanic: 'chain_flow',
    venue: 'Contraption Attic',
    unitLabel: 'Triggers',
    chainTrials: [
      { title: 'Contraption 1: Bell Ringer', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, blocked: [{ r: 1, c: 2 }, { r: 3, c: 2 }], maxBlocks: 10 },
      { title: 'Contraption 2: Toast Launcher', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, blocked: [{ r: 2, c: 1 }, { r: 2, c: 2 }, { r: 2, c: 3 }], maxBlocks: 11 },
      { title: 'Contraption 3: Grand Finale', start: { r: 2, c: 0 }, goal: { r: 2, c: 4 }, blocked: [{ r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }], maxBlocks: 11 },
    ],
  },
  pressure_lab: {
    id: 'pressure_lab',
    mechanic: 'balance_torque',
    venue: 'Pneumatic Pressure Bench',
    unitLabel: 'kPa',
    torqueTrials: [
      { title: 'Valve 1: Equalise Manifold', fixedWeights: [{ pos: -2, mass: 5, label: '5 bar' }], availableMasses: [2, 5, 10], hint: 'Match torque 10: place 5 bar at +2 or 10 bar at +1!' },
      { title: 'Valve 2: Dual Chamber', fixedWeights: [{ pos: -3, mass: 4, label: '4 bar' }, { pos: -1, mass: 4, label: '4 bar' }], availableMasses: [4, 8], hint: 'Left sum = 12 + 4 = 16. Try 4 bar at +4 or 8 bar at +2!' },
      { title: 'Valve 3: High Pressure Seal', fixedWeights: [{ pos: -4, mass: 6, label: '6 bar' }], availableMasses: [6, 8, 12], hint: 'Left sum = 24. Place 8 at +3 or 12 at +2!' },
    ],
  },
  seesaw_balance: {
    id: 'seesaw_balance',
    mechanic: 'balance_torque',
    venue: 'Fulcrum Playground Lab',
    unitLabel: 'kg',
    torqueTrials: [
      { title: 'Seesaw 1: First Balance', fixedWeights: [{ pos: -2, mass: 6, label: '6 kg' }], availableMasses: [3, 4, 6], hint: 'Torque = 6 × 2 = 12. Try 3 kg at +4 or 4 kg at +3!' },
      { title: 'Seesaw 2: Twin Blocks', fixedWeights: [{ pos: -3, mass: 3, label: '3 kg' }, { pos: -1, mass: 3, label: '3 kg' }], availableMasses: [3, 4, 6], hint: 'Left torque = 9 + 3 = 12. Place 6 kg at +2 or 4 kg at +3!' },
      { title: 'Seesaw 3: Master Fulcrum', fixedWeights: [{ pos: -4, mass: 5, label: '5 kg' }], availableMasses: [4, 5, 10], hint: 'Left torque = 20. Place 10 kg at +2 or 5 kg at +4!' },
    ],
  },
  optical_lens_lab: {
    id: 'optical_lens_lab',
    mechanic: 'trajectory_lab',
    venue: 'Refraction Optics Bench',
    unitLabel: 'Focal Power',
    trajectoryTrials: [
      { title: 'Focal Point 1: Near Prism', targetX: 0.54, targetWidth: 0.13, wind: 0, gravity: 320, hint: 'Focus Angle 45° and Power ~54%.' },
      { title: 'Focal Point 2: Long Lens', targetX: 0.76, targetWidth: 0.12, wind: 8, gravity: 320, hint: 'Aim 45° with ~70% power to focus on the far crystal.' },
      { title: 'Focal Point 3: Dense Medium', targetX: 0.65, targetWidth: 0.12, wind: -10, gravity: 350, hint: 'Higher refractive pull—use ~69% power!' },
    ],
  },
  conveyor_conundrum: {
    id: 'conveyor_conundrum',
    mechanic: 'chain_flow',
    venue: 'Factory Belt Hall',
    unitLabel: 'Belts',
    chainTrials: [
      { title: 'Belt 1: Around the Press', start: { r: 1, c: 0 }, goal: { r: 1, c: 4 }, blocked: [{ r: 1, c: 2 }], maxBlocks: 7 },
      { title: 'Belt 2: Packaging Zig-Zag', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, blocked: [{ r: 0, c: 2 }, { r: 2, c: 2 }, { r: 4, c: 2 }], maxBlocks: 11 },
      { title: 'Belt 3: Express Dock', start: { r: 4, c: 0 }, goal: { r: 0, c: 4 }, blocked: [{ r: 3, c: 2 }, { r: 2, c: 2 }, { r: 1, c: 1 }], maxBlocks: 10 },
    ],
  },
  hydraulic_puzzle: {
    id: 'hydraulic_puzzle',
    mechanic: 'balance_torque',
    venue: 'Hydraulic Piston Bay',
    unitLabel: 'N',
    torqueTrials: [
      { title: 'Piston 1: Pascal Balance', fixedWeights: [{ pos: -3, mass: 2, label: '2 N' }], availableMasses: [2, 3, 6], hint: 'Left torque = 6. Place 3 N at +2 or 6 N at +1!' },
      { title: 'Piston 2: Lift Platform', fixedWeights: [{ pos: -4, mass: 3, label: '3 N' }, { pos: -2, mass: 2, label: '2 N' }], availableMasses: [4, 8], hint: 'Left torque = 12 + 4 = 16. Place 4 N at +4 or 8 N at +2!' },
      { title: 'Piston 3: Heavy Press', fixedWeights: [{ pos: -3, mass: 8, label: '8 N' }], availableMasses: [6, 8, 12], hint: 'Left torque = 24. Place 6 N at +4 or 12 N at +2!' },
    ],
  },
  chain_reaction: {
    id: 'chain_reaction',
    mechanic: 'chain_flow',
    venue: 'Kinetic Spark Arena',
    unitLabel: 'Nodes',
    chainTrials: [
      { title: 'Spark 1: Direct Conduit', start: { r: 2, c: 0 }, goal: { r: 2, c: 4 }, blocked: [{ r: 2, c: 1 }, { r: 2, c: 3 }], maxBlocks: 8 },
      { title: 'Spark 2: Twin Arc', start: { r: 0, c: 0 }, goal: { r: 4, c: 4 }, blocked: [{ r: 1, c: 1 }, { r: 2, c: 2 }, { r: 3, c: 3 }], maxBlocks: 10 },
      { title: 'Spark 3: Reactor Core', start: { r: 0, c: 4 }, goal: { r: 4, c: 0 }, blocked: [{ r: 1, c: 2 }, { r: 2, c: 2 }, { r: 3, c: 2 }], maxBlocks: 11 },
    ],
  },
  tipping_point: {
    id: 'tipping_point',
    mechanic: 'balance_torque',
    venue: 'Centre-of-Mass Tower',
    unitLabel: 'Blocks',
    torqueTrials: [
      { title: 'Tower 1: Edge Equilibrium', fixedWeights: [{ pos: -2, mass: 4, label: '4 blk' }], availableMasses: [2, 4, 8], hint: 'Match torque 8 on the right side!' },
      { title: 'Tower 2: Asymmetric Arch', fixedWeights: [{ pos: -3, mass: 5, label: '5 blk' }], availableMasses: [3, 5], hint: 'Left torque = 15. Place 5 blk at +3!' },
      { title: 'Tower 3: Counterweight Spire', fixedWeights: [{ pos: -4, mass: 3, label: '3 blk' }, { pos: -2, mass: 3, label: '3 blk' }], availableMasses: [6, 9], hint: 'Left torque = 12 + 6 = 18. Place 9 blk at +2 or 6 blk at +3!' },
    ],
  },
  spring_mechanics: {
    id: 'spring_mechanics',
    mechanic: 'trajectory_lab',
    venue: 'Coil Spring Launcher',
    unitLabel: 'Compression',
    trajectoryTrials: [
      { title: 'Coil 1: Short Hop', targetX: 0.48, targetWidth: 0.13, wind: 0, gravity: 320, hint: 'Try Angle 50° and Power ~50%.' },
      { title: 'Coil 2: High Vault', targetX: 0.72, targetWidth: 0.12, wind: 0, gravity: 320, hint: 'Try Angle 45° and Power ~68%.' },
      { title: 'Coil 3: Boosted Leap', targetX: 0.84, targetWidth: 0.11, wind: 10, gravity: 330, hint: 'Angle 45° with ~77% compression hits the distant pad!' },
    ],
  },
  machine_repair: {
    id: 'machine_repair',
    mechanic: 'gear_machine',
    venue: 'Clockwork Repair Bay',
    unitLabel: 'Calibration',
    gearTrials: [
      { title: 'Repair 1: Stripped Pinion', prompt: 'Drive wheel has 24 teeth at 50 RPM. Install the replacement gear for 100 RPM output!', driverTeeth: 24, driverRpm: 50, targetRpm: 100, options: [{ label: '12-Tooth Brass Pinion', drivenTeeth: 12, note: '100 RPM exact' }, { label: '24-Tooth Gear', drivenTeeth: 24, note: '50 RPM' }, { label: '48-Tooth Gear', drivenTeeth: 48, note: '25 RPM' }], answerIndex: 0 },
      { title: 'Repair 2: Jammed Escapement', prompt: 'Drive wheel has 18 teeth at 60 RPM. Restore the escapement to 30 RPM!', driverTeeth: 18, driverRpm: 60, targetRpm: 30, options: [{ label: '9-Tooth Wheel', drivenTeeth: 9, note: '120 RPM' }, { label: '36-Tooth Wheel', drivenTeeth: 36, note: '30 RPM exact' }, { label: '18-Tooth Wheel', drivenTeeth: 18, note: '60 RPM' }], answerIndex: 1 },
      { title: 'Repair 3: Turbine Sync', prompt: 'Drive wheel has 40 teeth at 30 RPM. Match the 60 RPM generator shaft!', driverTeeth: 40, driverRpm: 30, targetRpm: 60, options: [{ label: '20-Tooth Steel Gear', drivenTeeth: 20, note: '60 RPM exact' }, { label: '80-Tooth Gear', drivenTeeth: 80, note: '15 RPM' }, { label: '10-Tooth Gear', drivenTeeth: 10, note: '120 RPM' }], answerIndex: 0 },
    ],
  },
};
