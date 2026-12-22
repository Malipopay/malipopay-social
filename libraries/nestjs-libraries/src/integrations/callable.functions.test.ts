import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isCallableProviderFunction,
  isCallableThirdPartyFunction,
} from './callable.functions';

const frontend = join(__dirname, '../../../../apps/frontend/src/components');
const sources = (readdirSync(frontend, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => readFileSync(join(frontend, f), 'utf8'));

const names = (only: RegExp, ...patterns: RegExp[]) => [
  ...new Set(
    sources
      .filter((s) => only.test(s))
      .flatMap((s) => patterns.flatMap((p) => [...s.matchAll(p)].map((m) => m[1])))
  ),
];

describe('provider functions', () => {
  const used = names(
    /useCustomProviderFunction|withContinueProvider|integrations\/function/,
    /(?:func|customFunc)\s*\.get\(\s*'(\w+)'/g,
    /endpoint: '(\w+)'/g,
    /name: '(company)'/g
  );

  it('finds the names the frontend uses', () => {
    expect(used.length).toBeGreaterThanOrEqual(17);
  });
  it.each(used)('allows %s', (n) => expect(isCallableProviderFunction(n)).toBe(true));

  it.each([
    'fetch', 'runInConcurrent', 'handleErrors', 'authenticate', 'refreshToken', 'post', 'comment',
    'generateAuthUrl', 'externalUrl', 'uploadFile', 'constructor', '__proto__', 'toString', '', undefined, ['fetch'],
  ])('refuses %s', (n) => expect(isCallableProviderFunction(n)).toBe(false));
});

describe('third-party functions', () => {
  const used = names(
    /third-party/,
    /useThirdPartyFunctionSWR\('\w+', '(\w+)'/g,
    /\bload\('(\w+)'/g,
    /third-party\/function\/\$\{[^}]+\}\/(\w+)/g
  );

  it('finds the names the frontend uses', () => expect(used.sort()).toEqual(['avatars', 'generateVoice', 'listMedia', 'voices']));
  it.each(used)('allows %s', (n) => expect(isCallableThirdPartyFunction(n)).toBe(true));
  it.each(['sendData', 'checkConnection', 'constructor', 'toString'])('refuses %s', (n) =>
    expect(isCallableThirdPartyFunction(n)).toBe(false));
});
