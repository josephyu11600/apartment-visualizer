import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { Apartment } from '../src/apartment/schema.ts';

const out = new URL('../docs/apartment.schema.json', import.meta.url);
writeFileSync(out, `${JSON.stringify(z.toJSONSchema(Apartment, { io: 'input' }), null, 2)}\n`);
console.log(`wrote ${out.pathname}`);
