import {build} from 'vite';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const result = await build({
  root:fileURLToPath(new URL('../../', import.meta.url)),
  logLevel:'error',
  build:{write:false,rollupOptions:{input:fileURLToPath(new URL('../../film-valley.html',import.meta.url))}},
});
const files = [result].flat().flatMap(b=>b.output.flatMap(o=>Object.keys(o.modules??{})));
const forbidden = /\/year\.ts$|spring\.worker\.ts|\/markers\.ts|film-live\/(?:valley|camera|player)\.ts|record\.mjs|\/action\.mjs/;
assert.ok(files.some(f=>f.endsWith('/scenery.ts')));
assert.ok(files.some(f=>f.endsWith('/game.ts')));
assert.deepEqual(files.filter(f=>forbidden.test(f)),[]);
console.log('Scenery build',files.length,'modules, no gameplay worker, actions or playback');
