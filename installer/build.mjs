// Builds release/Lele-Setup.exe: Lele, its web app and Node.js in one Windows installer.
//   npm run installer
// Needs NSIS (https://nsis.sourceforge.io, or: winget install NSIS.NSIS).
// On Windows the Node.js running this script is the one packed into Lele.exe. On Linux or macOS, set
// LELE_NODE_EXE to a Windows x64 node.exe of exactly the same version as the Node.js running this script.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const work = path.join(root, 'release', 'work');
const stage = path.join(work, 'app');
const setup = path.join(root, 'release', 'Lele-Setup.exe');
const webOut = path.join(root, 'apps', 'web', 'out');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const nodeExe = process.env.LELE_NODE_EXE ?? (process.platform === 'win32' ? process.execPath : null);
if (!nodeExe) throw new Error('Set LELE_NODE_EXE to a Windows x64 node.exe (same version as this Node.js).');
if (!process.env.LELE_NODE_EXE && process.arch !== 'x64') throw new Error('Build with the x64 version of Node.js.');
if (!fs.existsSync(path.join(webOut, 'index.html'))) throw new Error('Build the web app first: npm run build');

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

// 1. One self-contained script: launcher, server and every dependency.
const bundle = path.join(work, 'lele.cjs');
await build({
  entryPoints: [path.join(here, 'launcher.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  legalComments: 'none',
  // config.ts reads import.meta.url only when LELE_WEB_DIR is unset; the launcher always sets it.
  logOverride: { 'empty-import-meta': 'silent' },
});

// 2. Pack it into a Node.js "single executable application" blob.
const blob = path.join(work, 'lele.blob');
const seaConfig = path.join(work, 'sea.json');
fs.writeFileSync(seaConfig, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true }));
execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });

// 3. Turn node.exe into Lele.exe: icon, name, no console window, and the blob inside.
const exe = NtExecutable.from(fs.readFileSync(nodeExe), { ignoreCert: true });
const WINDOWS_GUI = 2;
exe.newHeader.optionalHeader.subsystem = WINDOWS_GUI;
const res = NtExecutableResource.from(exe);

const icon = Data.IconFile.from(fs.readFileSync(path.join(here, 'lele.ico')));
for (const group of Resource.IconGroupEntry.fromEntries(res.entries)) {
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
}
const [info] = Resource.VersionInfo.fromEntries(res.entries);
const [major, minor, patch] = version.split('.').map(Number);
info.setFileVersion(major, minor, patch, 0);
info.setProductVersion(major, minor, patch, 0);
for (const lang of info.getAllLanguagesForStringValues()) {
  info.setStringValues(lang, {
    FileDescription: 'Lele',
    ProductName: 'Lele',
    CompanyName: 'Lele',
    InternalName: 'Lele',
    OriginalFilename: 'Lele.exe',
    LegalCopyright: 'Includes Node.js, copyright Node.js contributors. MIT license.',
  });
}
info.outputToResourceEntries(res.entries);
const RT_RCDATA = 10;
const blobBytes = fs.readFileSync(blob);
res.entries.push({
  type: RT_RCDATA,
  id: 'NODE_SEA_BLOB',
  lang: 1033,
  codepage: 1252,
  bin: blobBytes.buffer.slice(blobBytes.byteOffset, blobBytes.byteOffset + blobBytes.byteLength),
});
res.outputResource(exe);

const out = Buffer.from(exe.generate());
const fuse = Buffer.from('NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:0');
const at = out.indexOf(fuse);
if (at === -1 || out.indexOf(fuse, at + 1) !== -1) throw new Error('Unexpected node.exe: single-executable marker not found.');
out[at + fuse.length - 1] = '1'.charCodeAt(0);
fs.writeFileSync(path.join(stage, 'Lele.exe'), out);

fs.cpSync(webOut, path.join(stage, 'web'), { recursive: true });

// 4. The installer.
const candidates = [process.env.MAKENSIS, 'makensis', 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe'];
const makensis = candidates.find((c) => c && !spawnSync(c, ['-VERSION']).error);
if (!makensis) throw new Error('NSIS not found. Install it with: winget install NSIS.NSIS');
execFileSync(
  makensis,
  ['-V2', '-INPUTCHARSET', 'UTF8', `-DVERSION=${version}`, `-DSTAGE=${stage}`, `-DICON=${path.join(here, 'lele.ico')}`, `-DSIDE=${path.join(here, 'side.bmp')}`, `-DOUT=${setup}`, path.join(here, 'lele.nsi')],
  { stdio: 'inherit' },
);
fs.rmSync(work, { recursive: true, force: true });
console.log(`\n  ${setup}  (${(fs.statSync(setup).size / 1024 / 1024).toFixed(1)} MB)\n`);
