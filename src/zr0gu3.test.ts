import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadEmbeddedEngine() {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  const match = html.match(/<script id="zr0gu3-engine">([\s\S]*?)<\/script>/);
  assert.ok(match, 'index.html must contain <script id="zr0gu3-engine">');
  // Verify zero external dependencies (no http/https script or link tags)
  assert.equal(/<(script|link)[^>]+(src|href)\s*=\s*["']https?:\/\//i.test(html), false, 'index.html must have zero external URL dependencies');
  const sandbox: Record<string, any> = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(match[1], sandbox);
  return sandbox.ZR0GU3_ENGINE;
}

const E = loadEmbeddedEngine();

test('PCG32 RNG is deterministic for identical seeds', () => {
  const a = new E.Rng(0xC0DE7731, 0x181BEEE63);
  const b = new E.Rng(0xC0DE7731, 0x181BEEE63);
  for (let i = 0; i < 64; i++) {
    assert.equal(a.next(), b.next());
  }
});

test('combat formulas match ZR0GU3 specification', () => {
  assert.equal(E.clampedToHit(-10), 1);
  assert.equal(E.clampedToHit(99), 19);
  assert.equal(E.toHit(1, 1, 0, 0, 2), 7);
  assert.equal(E.hits(7, 6), true);
  assert.equal(E.hits(7, 7), false);
  assert.equal(E.afterArmour(10, 4), 8);
  assert.equal(E.afterArmour(1, 20), 1);
  assert.equal(E.criticalDice(0, 20), 0);
  assert.ok(E.criticalDice(12, 10) >= 1);
});

test('economy bands, regeneration, XP curve, and carry limit', () => {
  assert.equal(E.bandOf(1000), 'FED');
  assert.equal(E.bandOf(799), 'HUN');
  assert.equal(E.bandOf(399), 'WEK');
  assert.equal(E.bandOf(149), 'FNT');
  assert.equal(E.bandOf(0), 'STR');
  assert.equal(E.canRegenerate(400, 8), true);
  assert.equal(E.canRegenerate(399, 8), false);
  assert.equal(E.canRegenerate(1000, 7), false);
  assert.equal(E.levelFor(0), 1);
  assert.equal(E.levelFor(10), 2);
  assert.equal(E.levelFor(1800), 16);
  assert.equal(E.maxHpFor(1), 12);
  assert.equal(E.maxHpFor(16), 72);
  assert.equal(E.canCarry(19, 1), true);
  assert.equal(E.canCarry(20, 1), false);
});

test('music section hysteresis prevents threshold flapping', () => {
  assert.equal(E.musicSection(2, 12, 12, false).section, 0);
  const hurt = E.musicSection(2, 10, 48, false);
  assert.equal(hurt.section, 2);
  assert.equal(hurt.tense, true);
  const still = E.musicSection(2, 15, 48, true);
  assert.equal(still.tense, true);
  const calm = E.musicSection(2, 21, 48, true);
  assert.equal(calm.tense, false);
});

test('all 16 generated depths have verified reachable stairs/vault/ZCORE/portal', () => {
  for (let depth = 1; depth <= 16; depth++) {
    const lvl = E.generateLevel(0xCAFEBABE, depth);
    const flow = E.computeFlowField(lvl.grid, lvl.start.x, lvl.start.y);
    assert.equal(flow[lvl.start.y * E.GRID_W + lvl.start.x], 0);
    if (depth < 16) {
      assert.ok(lvl.stairs, `depth ${depth} should have stairs`);
      assert.ok(flow[lvl.stairs.y * E.GRID_W + lvl.stairs.x] < 0xffff, `depth ${depth} stairs must be reachable`);
    } else {
      assert.ok(lvl.zcore && lvl.portal && lvl.guardian, 'depth 16 must have zcore, portal, and guardian');
      assert.ok(flow[lvl.zcore.y * E.GRID_W + lvl.zcore.x] < 0xffff, 'depth 16 ZCORE must be reachable');
      assert.ok(flow[lvl.portal.y * E.GRID_W + lvl.portal.x] < 0xffff, 'depth 16 portal must be reachable');
    }
  }
});

test('simulation determinism, starting kits, combat, perks, and ZCORE victory', () => {
  const s1 = E.newRun(0x12345678, 'mage', null);
  const s2 = E.newRun(0x12345678, 'mage', null);
  assert.equal(s1.player.x, s2.player.x);
  assert.equal(s1.player.y, s2.player.y);
  // Mage starts with a wand + base kit
  assert.ok(E.getCarriedItems(s1).some((it: any) => E.ITEM_KINDS[it.kind].id === 'wand'));

  // Stepping produces identical state
  E.step(s1, { type: 'wait' });
  E.step(s2, { type: 'wait' });
  assert.equal(s1.turn, 1);
  assert.equal(s1.player.nutrition, s2.player.nutrition);

  // Depth 16 ZCORE claim + portal escape triggers victory
  s1.depth = 16;
  s1.level = E.generateLevel(s1.seed, 16);
  s1.monsters = [];
  s1.player.x = s1.level.zcore.x - 1;
  s1.player.y = s1.level.zcore.y;
  s1.level.grid[s1.player.y * E.GRID_W + s1.player.x] = E.T.FLOOR;
  E.step(s1, { type: 'move', dx: 1, dy: 0 });
  assert.equal(s1.zcore, true);

  s1.player.x = s1.level.portal.x - 1;
  s1.player.y = s1.level.portal.y;
  s1.level.grid[s1.player.y * E.GRID_W + s1.player.x] = E.T.FLOOR;
  E.step(s1, { type: 'move', dx: 1, dy: 0 });
  assert.equal(s1.over, true);
  assert.equal(s1.won, true);
});

test('archive shard upgrades spend shards and respect caps', () => {
  const arc = E.createArchive();
  arc.shards = 25;
  assert.equal(E.buyArchiveBranch(arc, 0), true);
  assert.equal(arc.shards, 15);
  assert.equal(arc.ranks[0], 1);
  assert.equal(E.buyArchiveBranch(arc, 0), false); // rank 1 costs 20
  assert.equal(E.buyArchiveBranch(arc, 1), true);  // supplies rank 0 costs 10
  assert.equal(arc.shards, 5);
  assert.ok(E.archivePayout(16, 16, true) > E.archivePayout(16, 16, false) + 25);
});

test('BFS findPath avoids hazards and findExploreStep locates unexplored frontiers', () => {
  const s = E.newRun(0xC0DE7731, 'fighter', null);
  // Find a remembered walkable floor tile at distance >= 2
  let goal: { x: number; y: number } | null = null;
  for (let y = 0; y < E.GRID_H && !goal; y++) {
    for (let x = 0; x < E.GRID_W; x++) {
      const idx = y * E.GRID_W + x;
      if (s.remembered[idx] && s.level.grid[idx] === E.T.FLOOR && Math.abs(x - s.player.x) + Math.abs(y - s.player.y) >= 2) {
        goal = { x, y };
        break;
      }
    }
  }
  assert.ok(goal, 'should have a remembered floor tile near start');
  const path = E.findPath(s, goal.x, goal.y);
  assert.ok(path.length >= 2, 'findPath should return a valid multi-step path');
  assert.equal(path[path.length - 1].x, goal.x);
  assert.equal(path[path.length - 1].y, goal.y);

  // Auto-explore should return a valid cardinal step on a freshly entered floor
  const stepDir = E.findExploreStep(s);
  assert.ok(stepDir, 'findExploreStep should find a frontier step on fresh depth');
  assert.equal(Math.abs(stepDir.dx) + Math.abs(stepDir.dy), 1);

  // Altar tooltip reflects X / Enter binding (not A)
  s.level.grid[goal.y * E.GRID_W + goal.x] = E.T.ALTAR;
  const desc = E.describeCell(s, goal.x, goal.y);
  assert.ok(desc.includes('X') && !desc.includes('press A'), 'altar tooltip must reference X/Enter, not A');
});

test('6-slot equipment, class signature gear, ember mantle fire ward, and characterSummary', () => {
  const fighter = E.newRun(0xC0DE7731, 'fighter', null);
  const fSum = E.characterSummary(fighter);
  assert.equal(fSum.slots.length, 6, 'characterSummary must expose all 6 equipment slots');
  assert.ok(fSum.slots.find((sl: any) => sl.cls === 'offhand' && sl.item), 'fighter starts with buckler equipped in offhand');

  const baseArm = E.playerArmourRating(fighter);
  // Unequip offhand buckler via use command and confirm armour drops by 1
  const bucklerId = fighter.player.offhandIdx;
  E.step(fighter, { type: 'use', itemId: bucklerId });
  assert.equal(fighter.player.offhandIdx, -1);
  assert.equal(E.playerArmourRating(fighter), baseArm - 1);

  // Equip crown_of_sight (+1 ARM, +2 MP, +2 LGT) and ember_mantle (+1 ARM, fire ward)
  const crown = { id: 9001, kind: E.KIND_IDX.crown_of_sight, x: 0, y: 0, carried: true, bonus: 0, subtype: 0, charges: 0, cursed: false };
  const mantle = { id: 9002, kind: E.KIND_IDX.ember_mantle, x: 0, y: 0, carried: true, bonus: 0, subtype: 0, charges: 0, cursed: false };
  fighter.items.push(crown, mantle);
  const mpBefore = fighter.player.maxMp;
  const lightBefore = E.lightRadius(fighter);
  E.step(fighter, { type: 'use', itemId: crown.id });
  E.step(fighter, { type: 'use', itemId: mantle.id });
  assert.equal(fighter.player.headIdx, crown.id);
  assert.equal(fighter.player.cloakIdx, mantle.id);
  assert.equal(fighter.player.maxMp, mpBefore + 2);
  assert.equal(E.lightRadius(fighter), lightBefore + 2);

  // Ember mantle negates burning damage
  fighter.player.status.burning = 3;
  const hpBeforeBurn = fighter.player.hp;
  fighter.monsters = [];
  E.step(fighter, { type: 'wait' });
  assert.equal(fighter.player.hp, hpBeforeBurn, 'ember_mantle must protect player from burning damage');
  assert.equal(fighter.player.status.burning, 0);

  // Rogue starts with shadow_hood and Mage starts with runic_focus
  const rogue = E.newRun(0xC0DE7731, 'rogue', null);
  assert.ok(rogue.player.headIdx >= 0, 'rogue starts with shadow_hood equipped');
  const mage = E.newRun(0xC0DE7731, 'mage', null);
  assert.ok(mage.player.offhandIdx >= 0, 'mage starts with runic_focus equipped');
  assert.ok(E.spellPower(mage) >= 1, 'mage runic_focus grants spell power');
});

test('magic spells, mana regeneration, buffs, venom DoT, and learnable spell tomes', () => {
  const f = E.newRun(0xC0DE7731, 'fighter', null);
  f.monsters = [];
  const armBefore = E.playerArmourRating(f);
  const mpStart = f.player.mp;

  // Cast Iron Skin (4 MP -> grants WARD +3 ARM)
  const castRes = E.step(f, { type: 'cast_spell', spellId: 'iron_skin' });
  assert.equal(castRes.acted, true);
  assert.equal(f.player.mp, mpStart - 4);
  assert.ok(f.player.status.ward > 0);
  assert.equal(E.playerArmourRating(f), armBefore + 3);
  assert.ok(E.activeEffects(f.player.status).some((fx: any) => fx.id === 'ward'));

  // Insufficient MP rejects casting without advancing turn
  f.player.mp = 1;
  const turnBefore = f.turn;
  const failRes = E.step(f, { type: 'cast_spell', spellId: 'iron_skin' });
  assert.equal(failRes.acted, false);
  assert.equal(f.turn, turnBefore);

  // Waiting regenerates MP naturally (+1 every 4 turns)
  for (let i = 0; i < 4; i++) E.step(f, { type: 'wait' });
  assert.ok(f.player.mp >= 2, 'natural mana regeneration must restore MP over turns');

  // Mage Arcane Bolt hits a monster along a clear line
  const m = E.newRun(0xC0DE7731, 'mage', null);
  m.monsters = [];
  const px = m.player.x, py = m.player.y;
  m.level.grid[py * E.GRID_W + (px + 1)] = E.T.FLOOR;
  m.level.grid[py * E.GRID_W + (px + 2)] = E.T.FLOOR;
  m.monsters.push({ id: 777, kind: 4, x: px + 2, y: py, hp: 30, maxHp: 30, alertness: 0, fleeTurns: 0, sleepTurns: 0, poisonTurns: 0, energy: 0 });
  const boltRes = E.step(m, { type: 'cast_spell', spellId: 'arcane_bolt', dx: 1, dy: 0 });
  assert.equal(boltRes.acted, true);
  assert.ok(m.monsters[0].hp < 30, 'arcane_bolt must damage monster in line of fire');

  // Studying a Spell Tome teaches a new spell permanently
  const hasteIdx = E.SPELLS.findIndex((sp: any) => sp.id === 'haste');
  const tome = { id: 9100, kind: E.KIND_IDX.spellbook, x: 0, y: 0, carried: true, bonus: 0, subtype: hasteIdx, charges: 0, cursed: false };
  f.items.push(tome);
  assert.equal(f.player.spells.includes('haste'), false);
  E.step(f, { type: 'use', itemId: tome.id });
  assert.equal(f.player.spells.includes('haste'), true, 'studying spellbook tome must teach the spell');
});

test('retro relics, kill-streak combos, and upgraded findExploreStep', () => {
  const s = E.newRun(0xC0DE7731, 'fighter', null);
  s.monsters = [];

  // E-Tank restores full HP and full MP
  s.player.hp = 3;
  s.player.mp = 1;
  const etank = { id: 9201, kind: E.KIND_IDX.e_tank, x: 0, y: 0, carried: true, bonus: 0, subtype: 0, charges: 0, cursed: false };
  s.items.push(etank);
  const etRes = E.step(s, { type: 'use', itemId: etank.id });
  assert.equal(etRes.acted, true);
  assert.equal(s.player.hp, s.player.maxHp, 'e_tank must restore full HP');
  assert.equal(s.player.mp, s.player.maxMp, 'e_tank must restore full MP');
  assert.ok(etRes.events.some((ev: any) => ev.type === 'etank'), 'e_tank must emit etank event');

  // Wall Roast restores nutrition and +8 HP
  s.player.hp = Math.max(1, s.player.maxHp - 8);
  s.player.nutrition = 400;
  const roast = { id: 9202, kind: E.KIND_IDX.wall_roast, x: 0, y: 0, carried: true, bonus: 0, subtype: 0, charges: 0, cursed: false };
  s.items.push(roast);
  const hpBeforeRoast = s.player.hp;
  E.step(s, { type: 'use', itemId: roast.id });
  assert.ok(s.player.nutrition >= 840, 'wall_roast must restore +450 nutrition');
  assert.equal(s.player.hp, Math.min(s.player.maxHp, hpBeforeRoast + 8), 'wall_roast must heal +8 HP');

  // Chozo Visor auto-reveals adjacent secret doors and hidden traps on vision update
  const visor = { id: 9203, kind: E.KIND_IDX.chozo_visor, x: 0, y: 0, carried: true, bonus: 0, subtype: 0, charges: 0, cursed: false };
  s.items.push(visor);
  const px = s.player.x, py = s.player.y;
  s.level.grid[py * E.GRID_W + (px + 1)] = E.T.SECRET_DOOR;
  const trapIdx = py * E.GRID_W + (px - 1);
  s.level.grid[trapIdx] = E.T.TRAP;
  s.revealedTraps[trapIdx] = 0;
  E.step(s, { type: 'use', itemId: visor.id });
  E.step(s, { type: 'wait' });
  assert.equal(s.level.grid[py * E.GRID_W + (px + 1)], E.T.DOOR_CLOSED, 'chozo_visor must reveal nearby secret doors');
  assert.equal(s.revealedTraps[trapIdx], 1, 'chozo_visor must reveal nearby traps');

  // Master Blade (full HP golden beam +3 dmg) & Alucard Cape (+1 HP on kill) & Kill-Streak Combo
  const mblade = { id: 9204, kind: E.KIND_IDX.master_blade, x: 0, y: 0, carried: true, bonus: 3, subtype: 0, charges: 0, cursed: false };
  const acape = { id: 9205, kind: E.KIND_IDX.alucard_cape, x: 0, y: 0, carried: true, bonus: 0, subtype: 0, charges: 0, cursed: false };
  s.items.push(mblade, acape);
  E.step(s, { type: 'use', itemId: mblade.id });
  E.step(s, { type: 'use', itemId: acape.id });

  // Place two 1-HP monsters adjacent and slay both within 10 turns -> DOUBLE KILL!
  s.player.hp = s.player.maxHp;
  s.level.grid[py * E.GRID_W + (px + 1)] = E.T.FLOOR;
  s.level.grid[(py + 1) * E.GRID_W + px] = E.T.FLOOR;
  s.monsters = [
    { id: 801, kind: 0, x: px + 1, y: py, hp: 1, maxHp: 1, alertness: 1, fleeTurns: 0, sleepTurns: 0, poisonTurns: 0, energy: 0 },
    { id: 802, kind: 0, x: px, y: py + 1, hp: 1, maxHp: 1, alertness: 1, fleeTurns: 0, sleepTurns: 0, poisonTurns: 0, energy: 0 },
  ];
  s.player.status.bless = 10; // guarantee hit
  const k1 = E.step(s, { type: 'move', dx: 1, dy: 0 });
  assert.ok(k1.events.some((ev: any) => ev.type === 'beam'), 'master_blade at full HP should emit golden beam event');
  assert.equal(s.player.killStreak, 1);

  // Drop 2 HP so we can verify Alucard Cape +1 HP heal on second kill
  s.player.hp = s.player.maxHp - 2;
  const hpBeforeK2 = s.player.hp;
  const k2 = E.step(s, { type: 'move', dx: 0, dy: 1 });
  assert.equal(s.player.killStreak, 2, 'consecutive kills within 10 turns must increment killStreak');
  assert.ok(k2.events.some((ev: any) => ev.type === 'callout' && /DOUBLE KILL/i.test(ev.text)), '2nd kill in streak must emit DOUBLE KILL callout');
  assert.ok(s.player.hp >= hpBeforeK2 + 1, 'alucard_cape must heal +1 HP on kill');

  // Upgraded findExploreStep: when entire floor is remembered & no items left, guides toward stairs
  s.remembered.fill(1);
  s.items = s.items.filter((it: any) => it.carried);
  s.level.chests = [];
  if (s.level.stairs && (s.player.x !== s.level.stairs.x || s.player.y !== s.level.stairs.y)) {
    const dir = E.findExploreStep(s);
    assert.ok(dir, 'findExploreStep must guide toward stairs once map is fully explored');
  }
});

test('retro cheat codes and secret seeds 0451 / 1993', () => {
  const s = E.newRun(0x0451, 'fighter', null);
  assert.ok(
    E.getCarriedItems(s).some((it: any) => E.ITEM_KINDS[it.kind].id === 'spellbook'),
    'seed 0451 must grant bonus spellbook tome',
  );
  const sDoom = E.newRun(0x1993, 'fighter', null);
  assert.ok(sDoom.player.status.fury >= 10, 'seed 1993 must ignite starting FURY');

  // Konami code
  const hpCapBefore = s.player.maxHp;
  const kRes = E.applyCheat(s, 'konami');
  assert.equal(kRes.applied, true);
  assert.ok(kRes.events.length > 0);
  assert.equal(s.player.maxHp, hpCapBefore + 30);
  assert.ok(s.player.status.bless > 0 && s.player.status.haste > 0);

  // IDDQD
  const godRes = E.applyCheat(s, 'iddqd');
  assert.equal(godRes.applied, true);
  assert.ok(s.player.status.ward >= 40 && s.player.status.regen >= 40);

  // IDKFA unlocks all 12 spells
  E.applyCheat(s, 'idkfa');
  assert.equal(s.player.spells.length, E.SPELLS.length, 'IDKFA must unlock all spells');

  // ROSEBUD adds 1000 gold
  const goldBefore = s.player.gold;
  E.applyCheat(s, 'rosebud');
  assert.equal(s.player.gold, goldBefore + 1000);

  // XYZZY reveals secret doors and hidden traps
  const px = s.player.x, py = s.player.y;
  s.level.grid[py * E.GRID_W + (px + 1)] = E.T.SECRET_DOOR;
  const trapIdx = py * E.GRID_W + (px - 1);
  s.level.grid[trapIdx] = E.T.DART_TRAP;
  s.revealedTraps[trapIdx] = 0;
  E.applyCheat(s, 'xyzzy');
  assert.equal(s.level.grid[py * E.GRID_W + (px + 1)], E.T.DOOR_CLOSED);
  assert.equal(s.revealedTraps[trapIdx], 1);
});

test('splash screen has no shoutout scroller and attract AI + blueprint path work', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.equal(html.includes('SCROLLER_TEXT'), false, 'shoutout banner SCROLLER_TEXT must be removed');
  assert.equal(html.includes('GREETZ TO FUTURE CREW'), false, 'shoutout greetz text must be removed');

  const s = E.newRun(0xC0DE7731, 'mage', null);
  for (let i = 0; i < 12; i++) {
    const res = E.stepAttractAI(s);
    assert.ok(res && typeof res.acted === 'boolean');
  }
  assert.ok(s.turn >= 10, 'stepAttractAI must autonomously advance gameplay turns');

  const bpPath = E.findBlueprintPath(s.level);
  assert.ok(bpPath.length >= 2, 'findBlueprintPath must return a valid path from start to stairs');
  assert.equal(bpPath[0].x, s.level.start.x);
  assert.equal(bpPath[0].y, s.level.start.y);
  assert.equal(bpPath[bpPath.length - 1].x, s.level.stairs.x);
  assert.equal(bpPath[bpPath.length - 1].y, s.level.stairs.y);
});

test('architectural map generator places zero hallway doors, zero adjacent doors, and rich room styles', () => {
  const seeds = [0xC0DE7731, 0xCAFEBABE, 0x0451];
  const stylesSeen = new Set<string>();
  let totalDoors = 0;

  for (const seed of seeds) {
    for (let depth = 1; depth <= 16; depth++) {
      const lvl = E.generateLevel(seed, depth);
      const { grid, roomMask, rooms } = lvl;
      assert.ok(roomMask && roomMask.length === E.GRID_W * E.GRID_H, 'level must expose roomMask');
      for (const r of rooms) {
        if (r.style) stylesSeen.add(r.style);
      }

      for (let y = 1; y < E.GRID_H - 1; y++) {
        for (let x = 1; x < E.GRID_W - 1; x++) {
          const idx = y * E.GRID_W + x;
          const t = grid[idx];
          if (t !== E.T.DOOR_CLOSED && t !== E.T.DOOR_OPEN) continue;
          totalDoors++;

          // Must sit on a room threshold (not inside a room)
          assert.equal(roomMask[idx], -1, `door at (${x},${y}) depth ${depth} must sit on room threshold`);

          // Must have solid wall jambs on one axis and room-to-corridor transition on the other
          const n = (y - 1) * E.GRID_W + x;
          const s = (y + 1) * E.GRID_W + x;
          const w = y * E.GRID_W + (x - 1);
          const e = y * E.GRID_W + (x + 1);
          const horizJambs = grid[n] === E.T.WALL && grid[s] === E.T.WALL &&
            ((roomMask[w] >= 0 && roomMask[e] === -1) || (roomMask[e] >= 0 && roomMask[w] === -1));
          const vertJambs = grid[w] === E.T.WALL && grid[e] === E.T.WALL &&
            ((roomMask[n] >= 0 && roomMask[s] === -1) || (roomMask[s] >= 0 && roomMask[n] === -1));
          assert.ok(
            horizJambs || vertJambs,
            `door at (${x},${y}) seed 0x${seed.toString(16)} depth ${depth} must connect room to corridor with solid wall jambs`,
          );

          // Must have ZERO adjacent doors (Chebyshev distance 1)
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nt = grid[(y + dy) * E.GRID_W + (x + dx)];
              assert.ok(
                nt !== E.T.DOOR_CLOSED && nt !== E.T.DOOR_OPEN && nt !== E.T.SECRET_DOOR,
                `door at (${x},${y}) depth ${depth} has illegal adjacent door at (${x + dx},${y + dy})`,
              );
            }
          }
        }
      }
    }
  }

  assert.ok(totalDoors >= 30, `expected architectural doors across 48 floors, got ${totalDoors}`);
  assert.ok(stylesSeen.size >= 4, `expected diverse architectural room archetypes, got: ${[...stylesSeen].join(', ')}`);
});



