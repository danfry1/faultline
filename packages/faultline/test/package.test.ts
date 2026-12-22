import { describe, expect, test } from 'bun:test';
import plugin from '../../eslint-plugin-faultline/package.json';
import library from '../package.json';

describe('package.json', () => {
  // npm refuses to install over an optional peer that conflicts, and typescript-eslint
  // users keep an older `typescript` next to `@typescript/native`.
  test.each([library, plugin])('$name has no typescript peer', (manifest) => {
    expect(Object.keys('peerDependencies' in manifest ? manifest.peerDependencies : {})).not.toContain('typescript');
  });
});
