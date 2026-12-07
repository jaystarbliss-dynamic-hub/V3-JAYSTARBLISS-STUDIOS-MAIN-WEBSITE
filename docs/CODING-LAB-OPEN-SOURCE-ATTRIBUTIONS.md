# Jaystarbliss Studios Coding Lab — Open-Source Licensing & Attributions

This document records the open-source libraries, inspiration credits, original procedural assets, and legacy transition dependencies used by the Jaystarbliss Studios **Coding Lab** (`game-v2` and legacy `scratch-v1` archive).

## 1. Primary 3D Coding Lab Game Engine (`game-v2`)

All core components of the `game-v2` Coding Lab use permissive open-source licenses (Apache-2.0 / MIT) or original Jaystarbliss Studios code and procedural assets.

| Component | Package / Source | License | Usage in Jaystarbliss Studios |
| :--- | :--- | :--- | :--- |
| **Google Blockly** | `blockly` (`https://developers.google.com/blockly`) | **Apache-2.0** | Visual block-programming editor, drag-and-drop workspace, JSON serialization, and custom `jb_*` command block definitions. |
| **Blockly Games (Pedagogical Inspiration)** | `https://github.com/google/blockly-games` | **Apache-2.0** | Conceptual inspiration for progressive maze/logic puzzle pedagogy. All level maps, 3D graphics, deterministic AST interpreter, and curriculum copy are original Jaystarbliss Studios works. |
| **Three.js** | `three` (`https://threejs.org`) | **MIT** | Real-time WebGL 3D rendering engine, ACES Filmic tone mapping, PBR materials, procedural canvas textures, and `RoomEnvironment` IBL reflections. |
| **React Three Fiber** | `@react-three/fiber` (`https://github.com/pmndrs/react-three-fiber`) | **MIT** | Declarative React renderer for Three.js 3D world viewports. |
| **React Three Drei** | `@react-three/drei` (`https://github.com/pmndrs/drei`) | **MIT** | Camera controls (`OrbitControls`) and scene helpers. |
| **Lucide Icons** | `lucide-react` | **ISC** | Clean vector iconography for HUD controls and Studio tools. |

## 2. Original Procedural 3D Models, Textures & Audio

- **3D Playable Heroes**: *Explorer Bot*, *Autonomous Rover*, and *Hover Drone* are original multi-part procedural Three.js geometries authored in `/src/components/coding-lab/game/MazeScene3D.tsx`. No copyrighted third-party characters or ripped game assets are used.
- **World Surfaces & Props**: All 10 sunlit world palettes, procedural PBR canvas textures (grass, desert sand, ice, volcanic stone, circuit pads, neon grids), keys, vault doors, switches, raising bridges, gems, crates, and exit beacons are procedurally generated at runtime.
- **Audio Effects**: All sound effects (move, turn, jump, collect, switch, victory fanfare, bump/error) are synthesized cleanly via the browser Web Audio API in `/src/components/coding-lab/game/proceduralAudio.ts`. Zero external copyrighted audio files are bundled.
- **Curriculum & Deterministic Interpreter**: The 3,000-level architecture (10 Worlds × 300 slots), 40 launch missions, BFS solvability validator, and zero-`eval` deterministic AST interpreter in `/api/_lib/coding-lab-game/` are original works owned by Jaystarbliss Studios.

## 3. Legacy Scratch Engine (`scratch-v1`) Transition & Deprecation Status

- **Component**: Self-hosted Scratch / TurboWarp GUI (`vendor/turbowarp`, upstream `TurboWarp/scratch-gui` v15.3.0)
- **License**: **AGPL-3.0-only** (attribution preserved in `/src/config/codingLabConfig.ts` and legacy source metadata)
- **Transition Policy**:
  - New Coding Lab sessions, playground missions, assignments, and assessments exclusively use `game-v2`.
  - The legacy `scratch-v1` editor is retained strictly in read-only archive mode for historical `codingLabSubmissions` (with `.sb3` backup export) and to allow already-started `in_progress` legacy Scratch attempts to finish without breaking student exams.
  - Once all legacy in-progress Scratch attempts have concluded and `.sb3` archives have been exported as needed, the self-hosted `public/coding-lab/` bundle may be retired cleanly.

## 4. License Notice Summary

- **Apache License 2.0**: Required copyright and license notices for `blockly` are bundled in `node_modules/blockly/LICENSE` and surfaced in the Coding Lab Info / Attributions modal inside `/coding-lab`.
- **MIT License**: Required copyright notices for `three`, `@react-three/fiber`, and `@react-three/drei` are bundled in their respective package `LICENSE` files and surfaced in the Coding Lab Attributions modal.
