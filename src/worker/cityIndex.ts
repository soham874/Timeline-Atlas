import { haversine } from './geo';

const CELL = 0.5; // degrees
const FALLBACK_RADIUS_M = 60000;

function cellKey(latCell: number, lngCell: number): number {
  return (latCell + 200) * 1000 + (lngCell + 400);
}

/**
 * Offline reverse geocoder: maps a coordinate to the city it "belongs" to.
 *
 * Bigger cities get a bigger catchment radius and win ties against small towns, so a
 * suburb is usually attributed to its metro area rather than to a tiny neighbouring town.
 */
export class CityIndex {
  readonly names: string[] = [];
  readonly countries: string[] = [];
  readonly lat: number[] = [];
  readonly lng: number[] = [];
  readonly pop: number[] = [];
  private readonly grid = new Map<number, number[]>();
  private readonly cache = new Map<number, number>();

  static fromTsv(tsv: string): CityIndex {
    const idx = new CityIndex();
    for (const line of tsv.split('\n')) {
      if (!line) continue;
      const [name, cc, la, ln, p] = line.split('\t');
      const lat = Number(la);
      const lng = Number(ln);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const i = idx.names.length;
      idx.names.push(name);
      idx.countries.push(cc);
      idx.lat.push(lat);
      idx.lng.push(lng);
      idx.pop.push(Math.max(1000, Number(p) || 0));
      const key = cellKey(Math.floor(lat / CELL), Math.floor(lng / CELL));
      let bucket = idx.grid.get(key);
      if (!bucket) idx.grid.set(key, (bucket = []));
      bucket.push(i);
    }
    return idx;
  }

  get size(): number {
    return this.names.length;
  }

  /** Index of the city for this coordinate, or -1 when nothing is close enough. */
  lookup(lat: number, lng: number): number {
    // ~1 km quantisation: neighbouring fixes share the answer.
    const ck = Math.round(lat * 100) * 100000 + Math.round(lng * 100);
    const cached = this.cache.get(ck);
    if (cached !== undefined) return cached;

    const latCell = Math.floor(lat / CELL);
    const lngCell = Math.floor(lng / CELL);
    const lngSpan = Math.min(6, Math.ceil(1 / Math.max(0.15, Math.cos((lat * Math.PI) / 180))));

    let best = -1;
    let bestScore = Infinity;
    let nearest = -1;
    let nearestD = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -lngSpan; dx <= lngSpan; dx++) {
        let c = lngCell + dx;
        // wrap around the antimeridian
        const maxCell = Math.floor(180 / CELL);
        if (c >= maxCell) c -= 2 * maxCell;
        if (c < -maxCell) c += 2 * maxCell;
        const bucket = this.grid.get(cellKey(latCell + dy, c));
        if (!bucket) continue;
        for (const i of bucket) {
          const d = haversine(lat, lng, this.lat[i], this.lng[i]);
          if (d < nearestD) {
            nearestD = d;
            nearest = i;
          }
          const pop = this.pop[i];
          const radius = Math.min(45000, Math.max(8000, 8000 * Math.pow(pop / 10000, 0.35)));
          if (d > radius) continue;
          const score = d / Math.pow(pop, 0.25);
          if (score < bestScore) {
            bestScore = score;
            best = i;
          }
        }
      }
    }
    const result = best !== -1 ? best : nearestD <= FALLBACK_RADIUS_M ? nearest : -1;
    this.cache.set(ck, result);
    return result;
  }
}
