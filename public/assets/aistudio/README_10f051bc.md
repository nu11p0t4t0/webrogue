# zr0gu3

## Overview
Deterministic 16-level roguelike (`ZR0GU3`) for the Cardputer-Adv built on `z1glet_sdk` with zero static BSS and integer-only simulation/rendering. Combines a fixed-order turn simulation, PCG32 RNG, 64x32 level generation, recursive-shadowcast FOV, octile Dijkstra movement/noise fields, RGB565 banded rendering with procedural demoscene effects, and a 3-file CRC-checked SD persistence protocol.

## Interface
- **Entry & App Shell**: `main.zig:z1gletEntry` (arena allocation, `abi.UiCallbacks`, SD `Store` bridge, screen/overlay state machine), `main.zig:musicFor`, `main.zig:moodFor`, `main.zig:musicSeed`, `main.zig:musicSection`.
- **Simulation**: `sim.zig:step`, `sim.zig:rest`, `sim.zig:newRun`, `sim.zig:newRunAs`, `sim.zig:newRunInto`, `sim.zig:newRunIntoAs`, `sim.zig:Command`, `sim.zig:StepResult`, `sim.zig:updateVision`, `sim.zig:lightRadius`, `sim.zig:stealthRange`, `sim.zig:playerTickCost`, `sim.zig:effectiveStrength`, `sim.zig:savingThrow`, `sim.zig:spillOil`, `sim.zig:emitNoise`, `sim.zig:throwItem`, `sim.zig:hurlCorpse`, `sim.zig:altarDeal`, `sim.zig:canAffordAltar`, `sim.zig:nthCarried`, `sim.zig:carriedCount`, `sim.zig:perkOffer`, `sim.zig:hasPerk`, `sim.zig:searchChance`.
- **State & RNG**: `state.zig:GameState`, `state.zig:Player`, `state.zig:Monster`, `state.zig:Item`, `state.zig:Status`, `state.zig:Dir`, `state.zig:Class`, `state.zig:Knowledge`, `state.zig:hash`; `rng.zig:Rng`, `rng.zig:fnv1a32`, `rng.zig:levelSeed`, `rng.zig:initFromString`.
- **World, FOV, Pathing & Generation**: `grid.zig:Grid`, `grid.zig:Terrain`; `fov.zig:Visibility`, `fov.zig:compute`; `flow.zig:Field`, `flow.zig:compute`, `flow.zig:computeInto`, `flow.zig:noiseInto`, `flow.zig:stepToward`, `flow.zig:stepCost`, `flow.zig:noiseCost`; `gen.zig:Level`, `gen.zig:Room`, `gen.zig:Condition`, `gen.zig:Seal`, `gen.zig:generate`, `gen.zig:generateInto`, `gen.zig:verify`, `gen.zig:verifyInto`, `gen.zig:isSealed`, `gen.zig:unsealDoor`.
- **Rules & Tables**: `combat.zig:Pattern`, `combat.zig:toHit`, `combat.zig:clamped`, `combat.zig:hits`, `combat.zig:margin`, `combat.zig:criticalDice`, `combat.zig:rollDamage`, `combat.zig:afterArmour`; `economy.zig:Band`, `economy.zig:bandOf`, `economy.zig:drain`, `economy.zig:canRegenerate`, `economy.zig:levelFor`, `economy.zig:maxHpFor`, `economy.zig:canCarry`; `items.zig:Kind`, `items.zig:Class`, `items.zig:WeaponProp`, `items.zig:Effect`, `items.zig:table`, `items.zig:types`, `items.zig:pick`, `items.zig:budget`; `monsters.zig:Species`, `monsters.zig:Behaviour`, `monsters.zig:species`, `monsters.zig:pick`, `monsters.zig:spawnCount`, `monsters.zig:noticeChance`, `monsters.zig:canPerceive`, `monsters.zig:applyAlertness`.
- **Persistence & Meta**: `save.zig:commit`, `save.zig:loadInto`, `save.zig:inspect`, `save.zig:recover`, `save.zig:serialize`, `save.zig:deserialize`, `save.zig:loadRecord`, `save.zig:saveRecord`, `save.zig:Tally`, `save.zig:Store`, `save.zig:paths`; `meta.zig:Archive`, `meta.zig:Branch`, `meta.zig:Bonus`, `meta.zig:costOf`, `meta.zig:path`.
- **Presentation & Effects**: `view.zig:Profile`, `view.zig:Camera`, `view.zig:Hud`, `view.zig:colour`, `view.zig:cellAppearance`, `view.zig:layeredCell`, `view.zig:updateCamera`, `view.zig:formatStatus`, `view.zig:drawTitle`, `view.zig:drawControls`, `view.zig:describeCell`; `floor_map.zig:Map`, `floor_map.zig:Memory`, `floor_map.zig:draw`; `fx.zig` (RGB565 band effects: `scanlines`, `vignette`, `ditherFade`, `plasma`, `stars`, `copper`, `warpStars`, `tunnel`, `moire`, `updateFire`, `drawFire`, `rotozoom`, `twister`, `kaleidoscope`, `glitch`); `textfx.zig` (`Canvas`, `matrixRain`, `asciiFire`, `charPlasma`, `sineScroller`, `frame`).
- **Test Harness**: `harness.zig:play`, `harness.zig:Report`, `harness.zig:Cause` (compiled into tests only).

## Invariants
- Zero static BSS: all mutable state (`State`, `GameState`, staging buffer, `path_field`, `noise_field`) lives in the `ModuleAllocator` arena; `state.zig:GameState` is compile-time asserted `<= hard_state_cap` (20,480 B) and serialised state `<= max_save_payload` (8,192 B).
- Turn resolution in `sim.zig:step` follows a fixed 5-phase order (statuses, player action, nutrition/starvation, creatures in ascending slot index, environment) so replays are deterministic.
- Visual effects (`fx.zig`, `textfx.zig`, `view.zig:moteAt`), music selection, and camera/UI state never draw from `GameState.stream`.
- `gen.zig:generateInto` guarantees every non-sealed floor cell, room centre, stairs, and portal is reachable from `start` via `gen.zig:verifyInto` (with `repair` fallback).
- `grid.zig:Terrain`, `items.zig:Kind`, `items.zig:types`, and `sim.zig:perk_names` indices are part of the `save.zig` v13 binary format and must not be reordered.
- `save.zig:commit` writes `BAK` -> `SAV` -> `DED` in order using explicit little-endian encoding and CRC-32 verification; `save.zig:recover` ensures a valid dead tombstone at or above the best alive sequence ends the run.
- `meta.zig:Archive` upgrades only modify starting `max_hp`, `rations`, and `nutrition` via `applyArchive` without touching `GameState.stream`.

## Side Effects
- Reads and writes `/sd/ZR0GU3.SAV`, `/sd/ZR0GU3.BAK`, `/sd/ZR0GU3.DED`, `/sd/ZR0GU3.SCO`, and `/sd/ZR0GU3.MTA` via `HostServices` VFS callbacks (`vfs_stat`, `vfs_read_at`, `vfs_write_file`).
- Submits RGB565 display bands (`band.submitRgb565`) and updates HUD status (`hud_set_status`) via `abi.HostServices`.
- Sends audio commands (`.track_seed`, `.track_section`, `.track_stop`) via `sdk.audioCmd`.
- Requests applet exit via `HostServices.request_exit(0)` on `Backspace` from the title screen.

## Verification
- Run: `./scripts/test.sh`
