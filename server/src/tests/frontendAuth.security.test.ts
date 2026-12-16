import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync('../client/src/context/AuthContext.tsx', 'utf8');

test('auth restoration is server-backed and profile data is not persisted', () => {
  assert.match(source, /fetch\('\/api\/auth\/me',\s*\{\s*credentials:\s*'include'/);
  assert.doesNotMatch(source, /localStorage\.getItem\('guild_user'\)/);
  assert.doesNotMatch(source, /localStorage\.setItem\('guild_user'/);
  assert.match(source, /localStorage\.removeItem\('guild_user'\)/);
});

test('login, signup and logout requests explicitly include cookies', () => {
  for (const endpoint of ['login', 'signup', 'logout']) {
    const start = source.indexOf(`fetch('/api/auth/${endpoint}'`);
    assert.notEqual(start, -1, `${endpoint} request exists`);
    const section = source.slice(start, start + 250);
    assert.match(section, /credentials:\s*'include'/, `${endpoint} sends cookies`);
  }
});
