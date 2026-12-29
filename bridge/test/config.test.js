// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, VERSION } from '../src/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6cfg-'));

test('config.json lobby is used', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ lobby: 'wss://sc6.example.org/ws' }));
  assert.deepEqual(loadConfig(d, {}), { lobby: 'wss://sc6.example.org/ws', version: VERSION });
});

test('SC6_LOBBY overrides config.json', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ lobby: 'wss://sc6.example.org/ws' }));
  assert.equal(loadConfig(d, { SC6_LOBBY: 'ws://10.0.0.2:7460/ws' }).lobby, 'ws://10.0.0.2:7460/ws');
});

test('missing or broken config.json -> defaults', () => {
  const d = tmp();
  assert.equal(loadConfig(d, {}).lobby, 'wss://conventus-sc6.duckdns.org/ws');
  fs.writeFileSync(path.join(d, 'config.json'), '{not json');
  assert.equal(loadConfig(d, {}).lobby, 'wss://conventus-sc6.duckdns.org/ws');
  assert.equal(VERSION, '0.3.20-alpha');
});

test("the official lobby's old unencrypted address is read as the encrypted one", () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ lobby: 'ws://159.89.53.1:7460/ws' }));
  assert.equal(loadConfig(d, {}).lobby, 'wss://conventus-sc6.duckdns.org/ws');
  assert.equal(loadConfig(d, { SC6_LOBBY: 'ws://159.89.53.1:7460/ws' }).lobby, 'ws://159.89.53.1:7460/ws', 'a developer\'s own choice stands');
  const app = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(saved === 'ws:\/\/159\.89\.53\.1:7460\/ws'\) \{ saved = 'wss:\/\/conventus-sc6\.duckdns\.org\/ws'/, 'a server saved in the launcher too');
});

test('a config.json with a UTF-8 BOM (Windows PowerShell 5.1) still loads', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'config.json'), '\uFEFF' + JSON.stringify({ lobby: 'wss://bom.example.org/ws' }));
  assert.equal(loadConfig(d, {}).lobby, 'wss://bom.example.org/ws');
});
