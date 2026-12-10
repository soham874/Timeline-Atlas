// Builds public/cities.tsv from the GeoNames-derived `all-the-cities` package.
// Output columns: name, country code, lat, lng, population. Sorted by population (desc).
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cities = require('all-the-cities');

const EXCLUDED = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']);
const MIN_POP = 5000;

const rows = cities
  .filter((c) => !EXCLUDED.has(c.featureCode))
  .filter((c) => c.population >= MIN_POP || c.featureCode === 'PPLC' || c.featureCode === 'PPLA')
  .sort((a, b) => b.population - a.population)
  .map((c) => {
    const [lng, lat] = c.loc.coordinates;
    const name = c.name.replace(/[\t\n]/g, ' ');
    return `${name}\t${c.country}\t${lat.toFixed(4)}\t${lng.toFixed(4)}\t${c.population}`;
  });

const out = fileURLToPath(new URL('../public/cities.tsv', import.meta.url));
writeFileSync(out, rows.join('\n') + '\n');
console.log(`Wrote ${rows.length} cities to ${out}`);
