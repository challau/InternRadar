import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const [name, target = 'dist/edge'] = process.argv.slice(2);
if (!['internradar-api','internradar-worker'].includes(name)) throw new Error('Choose internradar-api or internradar-worker.');
const {packages} = JSON.parse(await readFile('package-lock.json','utf8'));
const imports = Object.fromEntries(['express','@supabase/supabase-js','saxes','http-parser-js'].map((item) => [item,`npm:${item}@${packages[`node_modules/${item}`].version}`]));
const output = resolve(target,name);
await mkdir(output,{recursive:true});
await build({entryPoints:[`supabase/functions/${name}/index.ts`],bundle:true,packages:'external',
  platform:'node',format:'esm',target:'es2022',outfile:resolve(output,'index.js')});
await writeFile(resolve(output,'deno.json'),JSON.stringify({imports},null,2));
console.log(output);
