// SPDX-License-Identifier: MIT
// Test bots (cpubot.js): on a lobby on this PC, an opponent with a bot name is played by the game's own CPU.
import test from 'node:test';
import assert from 'node:assert/strict';
import { botCpu, cpuOpponent, cpuFile } from '../src/cpubot.js';
import { directSetting } from '../src/agent.js';

const LOCAL = 'ws://127.0.0.1:7460/ws';
const start = (name, side = 1) => ({ side, players: [{ side, username: 'Ember_Vale' }, { side: 3 - side, username: name }] });

test('a bot name says how strong it is and how it plays', () => {
  assert.deepEqual(botCpu('bot_Easy_1'), { level: 1, tendency: 0 });
  assert.deepEqual(botCpu('bot_Normal_2'), { level: 2, tendency: 1 });
  assert.deepEqual(botCpu('bot_Hard_3'), { level: 3, tendency: 2 });
  assert.deepEqual(botCpu('bot_VeryHard_4'), { level: 4, tendency: 3 });
  assert.deepEqual(botCpu('bot_Legendary_5'), { level: 5, tendency: 4 });
  assert.deepEqual(botCpu('bot_Hard_6'), { level: 3, tendency: 0 });
  for (const n of ['bot_mira', 'Hard_3', 'xbot_Hard_3', 'bot_Hard_', 'bot_Hard_0', 'bot_constructor_1', '', undefined]) assert.equal(botCpu(n), null, String(n));
});

test('the CPU takes the opponent side, only on a lobby on this PC', () => {
  assert.deepEqual(cpuOpponent(start('bot_Hard_3'), LOCAL), { side: 2, level: 3, tendency: 2 });
  assert.deepEqual(cpuOpponent(start('bot_Hard_3', 2), 'ws://localhost:7460/ws'), { side: 1, level: 3, tendency: 2 });
  for (const lobby of ['wss://lobby.example.com/ws', 'ws://127.0.0.1.example.com/ws', 'ws://192.168.1.5:7460/ws', 'nonsense', undefined])
    assert.equal(cpuOpponent(start('bot_Hard_3'), lobby), null, String(lobby));
  assert.equal(cpuOpponent(start('Someone'), LOCAL), null);
  assert.equal(cpuOpponent({ side: 1, players: [{ side: 1, username: 'bot_Hard_3' }, { side: 2, username: 'Someone' }] }, LOCAL), null, 'the bot itself keeps its scripted fighter');
});

test('the battle setting: one side CPU, everything else as in a match', () => {
  const plain = JSON.parse(directSetting({ stage: 'STG004' }));
  assert.equal(plain.BattleRule.VersusType, 'PvP');
  assert.equal(JSON.parse(directSetting({ stage: 'STG004' }, undefined, { side: 2, level: 3, tendency: 2 })).BattleRule.VersusType, 'PvC');
  const left = JSON.parse(directSetting({ stage: 'STG004' }, undefined, { side: 1, level: 3, tendency: 2 }));
  assert.equal(left.BattleRule.VersusType, 'CvP');
  left.BattleRule.VersusType = 'PvP';
  assert.deepEqual(left, plain);
});

test('the file for the mod', () => {
  assert.equal(cpuFile({ side: 2, level: 3, tendency: 2 }), 'side=2 level=3 tendency=2\n');
});
