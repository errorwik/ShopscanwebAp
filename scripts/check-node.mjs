import { createRequire } from 'node:module';

const MIN_NODE_MAJOR = 22;
const MIN_NODE_MINOR = 13;

export function parseNodeVersion(versionString) {
  const cleaned = String(versionString || '').replace(/^v/, '');
  const [majorStr = '0', minorStr = '0', patchStr = '0'] = cleaned.split('.');
  return {
    major: Number.parseInt(majorStr, 10) || 0,
    minor: Number.parseInt(minorStr, 10) || 0,
    patch: Number.parseInt(patchStr, 10) || 0,
  };
}

export function isSupportedNodeVersion(versionString) {
  const { major, minor } = parseNodeVersion(versionString);
  return major > MIN_NODE_MAJOR || (major === MIN_NODE_MAJOR && minor >= MIN_NODE_MINOR);
}

export async function verifyRuntime() {
  if (!isSupportedNodeVersion(process.versions.node)) {
    return {
      ok: false,
      reason: `ShopScan POS requires Node.js >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 (for built-in node:sqlite). Current: v${process.versions.node}`,
    };
  }

  try {
    const sqlite = await import('node:sqlite');
    if (typeof sqlite.DatabaseSync !== 'function') {
      return {
        ok: false,
        reason: 'Node.js node:sqlite module is present but DatabaseSync is unavailable.',
      };
    }
  } catch (err) {
    return {
      ok: false,
      reason: `Built-in node:sqlite module could not be loaded (${err instanceof Error ? err.message : String(err)}).`,
    };
  }

  return { ok: true, version: process.versions.node };
}

// Run as CLI only when executed directly
const require = createRequire(import.meta.url);
if (process.argv[1] && require.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const result = await verifyRuntime();
  if (!result.ok) {
    console.error(
      [
        '',
        result.reason,
        'Fix: install Node.js 22 LTS (>= 22.13.0) from https://nodejs.org or run "nvm install 22 && nvm use 22".',
        '',
      ].join('\n')
    );
    process.exit(1);
  }
}
