import { readFileSync } from 'node:fs';
import { parseApartment } from '../src/apartment/validate.ts';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/validate-apartment.ts <file.json>');
  process.exit(1);
}

let json: unknown;
try {
  json = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  console.error(`could not read ${file}: ${(error as Error).message}`);
  process.exit(1);
}

const { apartment, errors, warnings } = parseApartment(json);
for (const e of errors) console.log(`error    ${e}`);
for (const w of warnings) console.log(`warning  ${w}`);
if (apartment) console.log(`${apartment.name}: ${apartment.walls.length} walls, ${apartment.rooms.length} rooms, ${apartment.fixtures.length} fixtures`);
console.log(`${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
