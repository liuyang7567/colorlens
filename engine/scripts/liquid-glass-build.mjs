import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

export async function buildGlass({entry, output, scripts = 'liquid-glass.js', styles = 'liquid-glass.css', application = false}) {
  await mkdir(output, {recursive:true});
  execFileSync(process.execPath, [
    path.join(root, 'node_modules/@tailwindcss/cli/dist/index.mjs'),
    '-i', path.join(root, 'web/liquid-spectral', application ? 'utilities.css' : 'playground-utilities.css'),
    '-o', path.join(output, styles), '--minify'
  ], {cwd:root, stdio:'inherit'});
  await build({
    absWorkingDir:root,
    entryPoints:[entry],
    outfile:path.join(output, scripts),
    alias:{'@':path.join(root,'web')},
    bundle:true,
    minify:true,
    jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'},
    platform:'browser',
    format:'iife',
    target:'es2022',
    legalComments:'inline'
  });
}
