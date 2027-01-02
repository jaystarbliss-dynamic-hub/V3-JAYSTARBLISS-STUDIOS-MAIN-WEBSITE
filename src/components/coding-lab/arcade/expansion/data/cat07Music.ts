/**
 * Category 7: Music, Rhythm and Sound (Games 121..140)
 * 20 bespoke audio & rhythm games using real Web Audio synthesis across 3 engines:
 *  - 'step_sequencer': 3-track × 8-step voxel beat/music-box sequencer with live playhead & groove goal
 *  - 'rhythm_timing': real-time beat pulse bar (including tempo switches, offbeats & silent-beat mute!)
 *  - 'ear_lab': real Web Audio pitch, melody echo, chord builder, frequency slider & stereo pan lab
 */

import type { DrumVoice } from '../../voxel/voxelSound';

export type MusicMechanic = 'step_sequencer' | 'rhythm_timing' | 'ear_lab';

export interface SequencerTrack {
  label: string;
  voice: DrumVoice;
  freq: number;
  color: string;
  targetSteps: number[]; // indices 0..7
}

export interface EarChallenge {
  prompt: string;
  playNotes: Array<{ voice: DrumVoice; freq: number; pan?: number; delayMs: number }>;
  options?: string[];
  answerIndex?: number;
  // For frequency slider mode
  targetHz?: number;
  // For chord builder keyboard mode
  targetChordNotes?: string[];
}

export interface MusicGameSpec {
  id: string;
  mechanic: MusicMechanic;
  venue: string;
  bpm: number;
  tracks?: SequencerTrack[];
  silentEveryFourth?: boolean;
  targetOffbeat?: boolean;
  tempoShift?: boolean;
  earSubMode?: 'choice' | 'frequency' | 'chord';
  earChallenges?: EarChallenge[];
}

export const MUSIC_GAME_SPECS: Record<string, MusicGameSpec> = {
  beat_weaver: {
    id: 'beat_weaver',
    mechanic: 'step_sequencer',
    venue: 'Voxel Groove Loom',
    bpm: 112,
    tracks: [
      { label: 'Kick', voice: 'kick', freq: 120, color: '#EF4444', targetSteps: [0, 4] },
      { label: 'Snare', voice: 'snare', freq: 200, color: '#F59E0B', targetSteps: [2, 6] },
      { label: 'Hi-Hat', voice: 'hihat', freq: 400, color: '#38BDF8', targetSteps: [1, 3, 5, 7] },
    ],
  },
  drum_pattern_duel: {
    id: 'drum_pattern_duel',
    mechanic: 'rhythm_timing',
    venue: 'Percussion Duel Arena',
    bpm: 105,
  },
  melody_memory: {
    id: 'melody_memory',
    mechanic: 'ear_lab',
    venue: 'Chime Echo Stage',
    bpm: 100,
    earSubMode: 'choice',
    earChallenges: [
      {
        prompt: 'Listen to the 3-note melody contour. How does the pitch move?',
        playNotes: [
          { voice: 'marimba', freq: 440, delayMs: 0 },
          { voice: 'marimba', freq: 523.25, delayMs: 260 },
          { voice: 'marimba', freq: 659.25, delayMs: 520 },
        ],
        options: ['Rising Up (Low → Mid → High)', 'Falling Down (High → Mid → Low)', 'Flat Same Note', 'Up then Back Down'],
        answerIndex: 0,
      },
      {
        prompt: 'Listen to Melody #2. Identify its shape:',
        playNotes: [
          { voice: 'marimba', freq: 659.25, delayMs: 0 },
          { voice: 'marimba', freq: 523.25, delayMs: 260 },
          { voice: 'marimba', freq: 392.0, delayMs: 520 },
        ],
        options: ['Rising Up', 'Falling Down (High → Mid → Low)', 'Up then Down', 'All Same Pitch'],
        answerIndex: 1,
      },
      {
        prompt: 'Listen to Melody #3. Identify the arch:',
        playNotes: [
          { voice: 'bell', freq: 440, delayMs: 0 },
          { voice: 'bell', freq: 659.25, delayMs: 260 },
          { voice: 'bell', freq: 440, delayMs: 520 },
        ],
        options: ['Arch (Low → High → Low)', 'Straight Down', 'Straight Up', 'Low → Low → High'],
        answerIndex: 0,
      },
      {
        prompt: 'Listen to Melody #4. Which final interval did you hear?',
        playNotes: [
          { voice: 'synth', freq: 523.25, delayMs: 0 },
          { voice: 'synth', freq: 523.25, delayMs: 240 },
          { voice: 'synth', freq: 783.99, delayMs: 480 },
        ],
        options: ['Two steady notes, then a bright leap UP', 'Three descending notes', 'All three identical', 'High then two lows'],
        answerIndex: 0,
      },
    ],
  },
  offbeat_finder: {
    id: 'offbeat_finder',
    mechanic: 'rhythm_timing',
    venue: 'Syncopation Club',
    bpm: 100,
    targetOffbeat: true,
  },
  soundscape_composer: {
    id: 'soundscape_composer',
    mechanic: 'step_sequencer',
    venue: 'Ambient Sound Studio',
    bpm: 96,
    tracks: [
      { label: 'Chime', voice: 'bell', freq: 587.33, color: '#38BDF8', targetSteps: [0, 3, 6] },
      { label: 'Marimba', voice: 'marimba', freq: 440.0, color: '#10B981', targetSteps: [2, 5] },
      { label: 'Bass', voice: 'bass', freq: 220.0, color: '#8B5CF6', targetSteps: [0, 4] },
    ],
  },
  tempo_switch: {
    id: 'tempo_switch',
    mechanic: 'rhythm_timing',
    venue: 'Metronome Switchyard',
    bpm: 108,
    tempoShift: true,
  },
  rhythm_conductor: {
    id: 'rhythm_conductor',
    mechanic: 'rhythm_timing',
    venue: 'Grand Orchestra Podium',
    bpm: 102,
  },
  echo_drummer: {
    id: 'echo_drummer',
    mechanic: 'ear_lab',
    venue: 'Canyon Drum Circle',
    bpm: 104,
    earSubMode: 'choice',
    earChallenges: [
      {
        prompt: 'Listen to the canyon drum call. Which pattern matches?',
        playNotes: [
          { voice: 'kick', freq: 120, delayMs: 0 },
          { voice: 'kick', freq: 120, delayMs: 240 },
          { voice: 'snare', freq: 220, delayMs: 480 },
        ],
        options: ['KICK – KICK – SNARE', 'SNARE – KICK – KICK', 'KICK – HI-HAT – HI-HAT', 'TOM – TOM – TOM'],
        answerIndex: 0,
      },
      {
        prompt: 'Echo Call #2 — listen carefully:',
        playNotes: [
          { voice: 'snare', freq: 220, delayMs: 0 },
          { voice: 'hihat', freq: 400, delayMs: 220 },
          { voice: 'kick', freq: 120, delayMs: 440 },
        ],
        options: ['KICK – SNARE – KICK', 'SNARE – HI-HAT – KICK', 'HI-HAT – HI-HAT – SNARE', 'KICK – KICK – KICK'],
        answerIndex: 1,
      },
      {
        prompt: 'Echo Call #3 — count the strikes:',
        playNotes: [
          { voice: 'tom', freq: 190, delayMs: 0 },
          { voice: 'tom', freq: 260, delayMs: 220 },
          { voice: 'kick', freq: 120, delayMs: 440 },
          { voice: 'snare', freq: 220, delayMs: 660 },
        ],
        options: ['TOM – TOM – KICK – SNARE', 'KICK – KICK – SNARE – SNARE', 'HI-HAT – TOM – KICK', 'SNARE – SNARE – KICK – TOM'],
        answerIndex: 0,
      },
    ],
  },
  note_detective: {
    id: 'note_detective',
    mechanic: 'ear_lab',
    venue: 'Pitch Conservatory',
    bpm: 100,
    earSubMode: 'choice',
    earChallenges: [
      {
        prompt: 'Compare the two notes played. Is the second note HIGHER or LOWER?',
        playNotes: [
          { voice: 'synth', freq: 392.0, delayMs: 0 },
          { voice: 'synth', freq: 587.33, delayMs: 360 },
        ],
        options: ['Second note is HIGHER', 'Second note is LOWER', 'Both notes are identical'],
        answerIndex: 0,
      },
      {
        prompt: 'Listen to Pair #2. How does the second note compare?',
        playNotes: [
          { voice: 'bell', freq: 783.99, delayMs: 0 },
          { voice: 'bell', freq: 440.0, delayMs: 360 },
        ],
        options: ['Second note is HIGHER', 'Second note is LOWER', 'Both notes are identical'],
        answerIndex: 1,
      },
      {
        prompt: 'Listen to Pair #3. Are they a match or different?',
        playNotes: [
          { voice: 'marimba', freq: 523.25, delayMs: 0 },
          { voice: 'marimba', freq: 523.25, delayMs: 360 },
        ],
        options: ['Second note is HIGHER', 'Second note is LOWER', 'Both notes are IDENTICAL'],
        answerIndex: 2,
      },
      {
        prompt: 'Listen to Pair #4. Spot the octave leap!',
        playNotes: [
          { voice: 'synth', freq: 329.63, delayMs: 0 },
          { voice: 'synth', freq: 659.25, delayMs: 360 },
        ],
        options: ['Second note leaps HIGHER (Octave Up)', 'Second note drops LOWER', 'Identical'],
        answerIndex: 0,
      },
    ],
  },
  instrument_match: {
    id: 'instrument_match',
    mechanic: 'ear_lab',
    venue: 'Backstage Instrument Vault',
    bpm: 100,
    earSubMode: 'choice',
    earChallenges: [
      {
        prompt: 'Hear the crisp metallic ring. Which instrument voice played?',
        playNotes: [
          { voice: 'bell', freq: 587.33, delayMs: 0 },
          { voice: 'bell', freq: 880.0, delayMs: 280 },
        ],
        options: ['Tubular Bell / Chimes', 'Deep Kick Drum', 'Crisp Snare', 'Low Bass Synth'],
        answerIndex: 0,
      },
      {
        prompt: 'Hear the deep punchy pulse. Which instrument voice played?',
        playNotes: [
          { voice: 'kick', freq: 120, delayMs: 0 },
          { voice: 'kick', freq: 120, delayMs: 280 },
        ],
        options: ['Bass Kick Drum', 'Bright Bell', 'Wooden Marimba', 'Hi-Hat Cymbal'],
        answerIndex: 0,
      },
      {
        prompt: 'Hear the warm resonant low buzz. Which instrument played?',
        playNotes: [
          { voice: 'bass', freq: 220, delayMs: 0 },
          { voice: 'bass', freq: 196, delayMs: 300 },
        ],
        options: ['Synth Bass', 'Hi-Hat', 'Snare Drum', 'Bell'],
        answerIndex: 0,
      },
      {
        prompt: 'Hear the light metallic shimmer. Which percussion voice played?',
        playNotes: [
          { voice: 'hihat', freq: 400, delayMs: 0 },
          { voice: 'hihat', freq: 400, delayMs: 180 },
          { voice: 'hihat', freq: 400, delayMs: 360 },
        ],
        options: ['Hi-Hat Cymbal', 'Kick Drum', 'Deep Bass', 'Tom Drum'],
        answerIndex: 0,
      },
    ],
  },
  pulse_painter: {
    id: 'pulse_painter',
    mechanic: 'step_sequencer',
    venue: 'Neon Pulse Canvas',
    bpm: 118,
    tracks: [
      { label: 'Synth Hi', voice: 'synth', freq: 659.25, color: '#EC4899', targetSteps: [0, 2, 4, 6] },
      { label: 'Synth Mid', voice: 'marimba', freq: 523.25, color: '#F59E0B', targetSteps: [1, 5] },
      { label: 'Kick', voice: 'kick', freq: 120, color: '#22C55E', targetSteps: [0, 4] },
    ],
  },
  frequency_finder: {
    id: 'frequency_finder',
    mechanic: 'ear_lab',
    venue: 'Acoustic Oscillator Lab',
    bpm: 100,
    earSubMode: 'frequency',
    earChallenges: [
      { prompt: 'Tune your oscillator slider to match the Target Pitch (440 Hz · Concert A4)!', playNotes: [{ voice: 'synth', freq: 440, delayMs: 0 }], targetHz: 440 },
      { prompt: 'Match the bright chime frequency (580 Hz)!', playNotes: [{ voice: 'synth', freq: 580, delayMs: 0 }], targetHz: 580 },
      { prompt: 'Match the warm lower tone (320 Hz)!', playNotes: [{ voice: 'synth', freq: 320, delayMs: 0 }], targetHz: 320 },
    ],
  },
  silent_beat: {
    id: 'silent_beat',
    mechanic: 'rhythm_timing',
    venue: 'Internal Pulse Hall',
    bpm: 98,
    silentEveryFourth: true,
  },
  chord_builder: {
    id: 'chord_builder',
    mechanic: 'ear_lab',
    venue: 'Harmonic Keyboard Studio',
    bpm: 100,
    earSubMode: 'chord',
    earChallenges: [
      { prompt: 'Build a C MAJOR Triad (select C, E, and G on the voxel keyboard)!', playNotes: [{ voice: 'synth', freq: 523.25, delayMs: 0 }, { voice: 'synth', freq: 659.25, delayMs: 60 }, { voice: 'synth', freq: 783.99, delayMs: 120 }], targetChordNotes: ['C', 'E', 'G'] },
      { prompt: 'Build an F MAJOR Triad (select F, A, and C)!', playNotes: [{ voice: 'synth', freq: 349.23, delayMs: 0 }, { voice: 'synth', freq: 440.0, delayMs: 60 }, { voice: 'synth', freq: 523.25, delayMs: 120 }], targetChordNotes: ['F', 'A', 'C'] },
      { prompt: 'Build a G MAJOR Triad (select G, B, and D)!', playNotes: [{ voice: 'synth', freq: 392.0, delayMs: 0 }, { voice: 'synth', freq: 493.88, delayMs: 60 }, { voice: 'synth', freq: 587.33, delayMs: 120 }], targetChordNotes: ['G', 'B', 'D'] },
    ],
  },
  rhythm_mosaic: {
    id: 'rhythm_mosaic',
    mechanic: 'step_sequencer',
    venue: 'Mosaic Beat Tiles',
    bpm: 114,
    tracks: [
      { label: 'Bell', voice: 'bell', freq: 783.99, color: '#A855F7', targetSteps: [0, 3, 6] },
      { label: 'Snare', voice: 'snare', freq: 220, color: '#F97316', targetSteps: [2, 6] },
      { label: 'Kick', voice: 'kick', freq: 120, color: '#14B8A6', targetSteps: [0, 4] },
    ],
  },
  sound_direction: {
    id: 'sound_direction',
    mechanic: 'ear_lab',
    venue: '3D Stereo Dome',
    bpm: 100,
    earSubMode: 'choice',
    earChallenges: [
      { prompt: 'Listen with stereo audio! Where did the bell chime originate?', playNotes: [{ voice: 'bell', freq: 659.25, pan: -0.95, delayMs: 0 }, { voice: 'bell', freq: 659.25, pan: -0.95, delayMs: 260 }], options: ['Far LEFT Channel', 'Dead CENTRE', 'Far RIGHT Channel'], answerIndex: 0 },
      { prompt: 'Track Stereo Beacon #2:', playNotes: [{ voice: 'bell', freq: 587.33, pan: 0.95, delayMs: 0 }, { voice: 'bell', freq: 587.33, pan: 0.95, delayMs: 260 }], options: ['Far LEFT Channel', 'Dead CENTRE', 'Far RIGHT Channel'], answerIndex: 2 },
      { prompt: 'Track Stereo Beacon #3:', playNotes: [{ voice: 'synth', freq: 523.25, pan: 0, delayMs: 0 }, { voice: 'synth', freq: 523.25, pan: 0, delayMs: 260 }], options: ['Far LEFT Channel', 'Dead CENTRE', 'Far RIGHT Channel'], answerIndex: 1 },
      { prompt: 'Track Stereo Beacon #4:', playNotes: [{ voice: 'marimba', freq: 783.99, pan: -0.9, delayMs: 0 }, { voice: 'marimba', freq: 783.99, pan: -0.9, delayMs: 240 }], options: ['Far LEFT Channel', 'Dead CENTRE', 'Far RIGHT Channel'], answerIndex: 0 },
    ],
  },
  beat_sequence_lab: {
    id: 'beat_sequence_lab',
    mechanic: 'step_sequencer',
    venue: '8-Step Beat Console',
    bpm: 116,
    tracks: [
      { label: 'Kick', voice: 'kick', freq: 120, color: '#EF4444', targetSteps: [0, 3, 4] },
      { label: 'Snare', voice: 'snare', freq: 220, color: '#FACC15', targetSteps: [2, 6] },
      { label: 'Tom', voice: 'tom', freq: 210, color: '#0EA5E9', targetSteps: [7] },
    ],
  },
  music_box_mechanic: {
    id: 'music_box_mechanic',
    mechanic: 'step_sequencer',
    venue: 'Brass Music Box Drum',
    bpm: 100,
    tracks: [
      { label: 'Pin High (G)', voice: 'bell', freq: 783.99, color: '#F59E0B', targetSteps: [0, 4, 7] },
      { label: 'Pin Mid (E)', voice: 'bell', freq: 659.25, color: '#38BDF8', targetSteps: [2, 6] },
      { label: 'Pin Low (C)', voice: 'marimba', freq: 523.25, color: '#10B981', targetSteps: [0, 5] },
    ],
  },
  tempo_train: {
    id: 'tempo_train',
    mechanic: 'rhythm_timing',
    venue: 'Railroad Rhythm Express',
    bpm: 110,
    tempoShift: true,
  },
  loop_composer: {
    id: 'loop_composer',
    mechanic: 'step_sequencer',
    venue: 'Multi-Track Loop Station',
    bpm: 115,
    tracks: [
      { label: 'Lead', voice: 'synth', freq: 659.25, color: '#6366F1', targetSteps: [0, 2, 5, 7] },
      { label: 'Bass', voice: 'bass', freq: 220, color: '#EC4899', targetSteps: [0, 4] },
      { label: 'Hat', voice: 'hihat', freq: 400, color: '#14B8A6', targetSteps: [1, 3, 5, 7] },
    ],
  },
};
