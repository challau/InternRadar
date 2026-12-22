// Usage: node scripts/import-india-locations.mjs /path/to/indian-cities-data/data/generated
// Source revision and license are in the README.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const read = file => JSON.parse(readFileSync(path.join(process.argv[2], file + '.json'), 'utf8'));
const states = new Map(read('states').map(s => [s.code, { name:s.name, places:new Set() }]));
for (const file of ['districts', 'subdistricts', 'urban_local_bodies']) {
  for (const { stateCode, name } of read(file)) {
    states.get(stateCode).places.add(name.trim());
  }
}
const lines = [...states.values()].sort((a,b) => a.name.localeCompare(b.name,'en')).map(({name,places}) =>
  '  ' + JSON.stringify(name) + ': ' + JSON.stringify([...places].sort((a,b) => a.localeCompare(b,'en'))));
writeFileSync('data/india-locations.json', '{\n' + lines.join(',\n') + '\n}\n');
