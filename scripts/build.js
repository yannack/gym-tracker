/**
 * Gym Tracker Production Bundler (Zero Dependencies, Node 24 ESM)
 * - Inlines CSS & bundles ES modules into dist/index.html
 * - Syntax-checks bundled module code
 * - Copies catalog.json, manifest.webmanifest, CNAME, icons/, and img/exercises/*.webp
 * - Stamps content hash CACHE_NAME into dist/sw.js for deterministic offline PWA updates
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

const MODULE_ORDER = [
  'increments.js',
  'freshness.js',
  'state.js',
  'history.js',
  'routine.js',
  'timer.js',
  'backup.js',
  'sync.js',
  'wakelock.js',
  'feedback.js',
  'app.js'
];

function stripLocalEsmSyntax(source) {
  return source
    .replace(/^\s*import\s+[\s\S]*?from\s+['"]\.\/[^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+(async\s+function|function|class|const|let)\s+/gm, '$1 ');
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

console.log('Bundling Gym Tracker PWA into dist/...');

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(SRC, 'css', 'styles.css'), 'utf8');

let combinedJs = '';
for (const file of MODULE_ORDER) {
  const raw = fs.readFileSync(path.join(SRC, 'js', file), 'utf8');
  combinedJs += `\n/* === ${file} === */\n${stripLocalEsmSyntax(raw)}\n`;
}

// Syntax-check bundled JS via node --check before emitting HTML
const tmpCheckFile = path.join(DIST, '.__bundle_check.mjs');
fs.writeFileSync(tmpCheckFile, combinedJs, 'utf8');
execFileSync(process.execPath, ['--check', tmpCheckFile], { stdio: 'inherit' });
fs.unlinkSync(tmpCheckFile);

const buildIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const buildLabel = `build ${buildIso.slice(0, 16).replace('T', ' ')} UTC`;

html = html.replace('__BUILD_TIMESTAMP__', buildIso);
html = html.replace('__BUILD_LABEL__', buildLabel);
html = html.replace(
  '<link rel="stylesheet" href="css/styles.css">',
  () => `<style>\n${css}\n</style>`
);
html = html.replace(
  '<script type="module" src="js/app.js"></script>',
  () => `<script type="module">\n${combinedJs}\n</script>`
);

fs.writeFileSync(path.join(DIST, 'index.html'), html, 'utf8');

for (const asset of ['catalog.json', 'manifest.webmanifest', 'CNAME']) {
  const srcPath = path.join(SRC, asset);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, path.join(DIST, asset));
  }
}

copyDirRecursive(path.join(SRC, 'icons'), path.join(DIST, 'icons'));
copyDirRecursive(path.join(SRC, 'img'), path.join(DIST, 'img'));

// Compute deterministic build hash across HTML + catalog for Service Worker cache busting
const hash = crypto
  .createHash('sha256')
  .update(html)
  .update(fs.readFileSync(path.join(SRC, 'catalog.json')))
  .digest('hex')
  .slice(0, 12);

const swRaw = fs.readFileSync(path.join(SRC, 'sw.js'), 'utf8');
const swStamped = swRaw.replace('__BUILD_CACHE_VERSION__', `gym-tracker-${hash}`);
fs.writeFileSync(path.join(DIST, 'sw.js'), swStamped, 'utf8');

const htmlKb = (fs.statSync(path.join(DIST, 'index.html')).size / 1024).toFixed(1);
console.log(`Built dist/index.html (${htmlKb} KB) with Service Worker cache version gym-tracker-${hash}`);
