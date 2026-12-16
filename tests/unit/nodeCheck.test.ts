import { describe, expect, it } from 'vitest';
import {
  isSupportedNodeVersion,
  parseNodeVersion,
  verifyRuntime,
} from '../../scripts/check-node.mjs';

describe('Node.js v22+ built-in SQLite runtime check', () => {
  it('parses semantic Node versions accurately', () => {
    expect(parseNodeVersion('v22.13.0')).toEqual({ major: 22, minor: 13, patch: 0 });
    expect(parseNodeVersion('20.18.1')).toEqual({ major: 20, minor: 18, patch: 1 });
  });

  it('requires Node >= 22.13.0 for unflagged node:sqlite', () => {
    expect(isSupportedNodeVersion('18.20.4')).toBe(false);
    expect(isSupportedNodeVersion('20.18.0')).toBe(false);
    expect(isSupportedNodeVersion('22.12.0')).toBe(false);
    expect(isSupportedNodeVersion('22.13.0')).toBe(true);
    expect(isSupportedNodeVersion('22.24.0')).toBe(true);
    expect(isSupportedNodeVersion('23.0.0')).toBe(true);
  });

  it('verifies built-in node:sqlite DatabaseSync in current runtime', async () => {
    const result = await verifyRuntime();
    expect(result.ok).toBe(true);
  });
});
