// Builds the ready-to-use copy: npm run build  ->  package/Logix Tidier/
import { mkdirSync, rmSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const here = fileURLToPath(new URL('.', import.meta.url)), out = here + 'package/Logix Tidier/';
rmSync(here + 'package', { recursive: true, force: true }); mkdirSync(out + 'app', { recursive: true });
await build({ entryPoints: [here + 'tidy.mts'], outfile: out + 'app/tidy.mjs', bundle: true, platform: 'node', format: 'esm', minify: true, legalComments: 'none',
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" } });
copyFileSync(process.execPath, out + 'app/node.exe');
writeFileSync(out + 'Tidy Logix.bat', '@echo off\r\ntitle Logix Tidier\r\n"%~dp0app\\node.exe" "%~dp0app\\tidy.mjs" %*\r\npause\r\n');
copyFileSync(here + 'README-share.txt', out + 'README.txt');
copyFileSync(here + 'LICENSE', out + 'LICENSE.txt');
copyFileSync(here + 'LICENSE-EXCEPTION.md', out + 'LICENSE-EXCEPTION.txt');
const part = (name, file) => `\n\n===== ${name} =====\n` + readFileSync(here + file, 'utf8');
writeFileSync(out + 'LICENCES.txt', 'Third-party software included with the Logix Tidier.'
  + part('ResoniteLink client', 'resolink/NOTICE.md') + '\n' + readFileSync(here + 'licences/mit.txt', 'utf8')
  + part('ws', 'node_modules/ws/LICENSE')
  + part('elkjs 0.10.2 (EPL-2.0), source: https://github.com/kieler/elkjs', 'node_modules/elkjs/LICENSE.md') + part('Node.js (app/node.exe)', 'licences/node.txt'));
