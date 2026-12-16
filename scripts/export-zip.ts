import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const root = process.cwd();
const outZip = path.join(root, 'shopscan-pos-source.zip');

const IGNORE_DIRS = new Set([
  'node_modules',
  'dist',
  'dev-dist',
  'data',
  '.git',
  'playwright-report',
  'test-results',
  'coverage',
]);

const IGNORE_FILES = new Set(['shopscan-pos-source.zip']);

function walk(dir: string, zipFolder: JSZip) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      const sub = zipFolder.folder(entry.name);
      if (sub) walk(path.join(dir, entry.name), sub);
    } else if (entry.isFile()) {
      if (IGNORE_FILES.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      zipFolder.file(entry.name, fs.readFileSync(fullPath));
    }
  }
}

async function main() {
  const zip = new JSZip();
  walk(root, zip);
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  fs.writeFileSync(outZip, buf);
  console.log(`Exported repository archive to ${outZip} (${(buf.length / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
