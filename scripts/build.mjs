// BUILD: glues every src file into ONE installable userscript.
//   node scripts/build.mjs   →   dist/cleartube.user.js
// Any new file you drop into src/modules/ is picked up automatically.

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(root, 'src', p), 'utf8');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// On GitHub, GITHUB_REPOSITORY = "owner/repo" → phone auto-updates from GitHub Pages
const repo = process.env.GITHUB_REPOSITORY;
let updateLines = '';
if (repo) {
  const [owner, name] = repo.split('/');
  const url = `https://${owner.toLowerCase()}.github.io/${name}/cleartube.user.js`;
  updateLines = `// @updateURL    ${url}\n// @downloadURL  ${url}\n`;
}

const header = `// ==UserScript==
// @name         ClearTube
// @namespace    cleartube
// @version      ${pkg.version}
// @description  ${pkg.description}
// @match        *://*.youtube.com/*
// @run-at       document-start
// @inject-into  content
// @grant        none
${updateLines}// ==/UserScript==
`;

const moduleFiles = readdirSync(join(root, 'src', 'modules'))
  .filter((f) => f.endsWith('.js'))
  .sort();

const parts = [
  ['version', `const VERSION = '${pkg.version}';`],
  ['config.js', src('config.js')],
  ['core/ads.js', src('core/ads.js')],
  ['core/app.js', src('core/app.js')],
  ...moduleFiles.map((f) => [`modules/${f}`, src(`modules/${f}`)]),
  ['main.js', src('main.js')],
];

const body = parts.map(([name, code]) => `// ===== ${name} =====\n${code.trim()}\n`).join('\n');
const out = `${header}\n(function () {\n'use strict';\n\n${body}\n})();\n`;

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'cleartube.user.js'), out);
console.log(`Built dist/cleartube.user.js  v${pkg.version}  (${moduleFiles.length} modules: ${moduleFiles.join(', ')})`);
