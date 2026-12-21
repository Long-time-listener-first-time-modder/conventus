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
  assert.equal(VERSION, '0.3.11-alpha');
});

test('a config.json with a UTF-8 BOM (Windows PowerShell 5.1) still loads', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'config.json'), '\uFEFF' + JSON.stringify({ lobby: 'wss://bom.example.org/ws' }));
  assert.equal(loadConfig(d, {}).lobby, 'wss://bom.example.org/ws');
});
