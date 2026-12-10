import { ACTIVITIES, type Activity, type CityMeta, type ParsedTimeline, type PlaceMeta, type ProcessedTimeline, type RawPoint, type Segment, type Visit } from '../types';
import type { CityIndex } from './cityIndex';
import { greatCircle, haversine, localDay, round5, simplifyIndices } from './geo';
import { validLatLng } from './parsers';

const MIN = 60_000;
const GAP_MS = 15 * MIN; // a pause longer than this splits a track
const CONTINUITY_MS = 5 * MIN; // join consecutive tracks if they are this close in time
const MAX_GEOM_ACCURACY = 100; // metres; fixes worse than this are not drawn
const MAX_ATTR_ACCURACY = 2000; // metres; fixes worse than this are not used at all
const MAX_GROUND_SPEED = 120; // m/s; faster jumps are treated as glitches
const SIMPLIFY_TOLERANCE = 4; // metres
const ATTRIBUTION_CAP_MS = 30 * MIN; // cap per-fix time attribution across gaps

export type ProgressFn = (stage: string, progress: number) => void;

type Track = {
  coords: [number, number][]; // [lng, lat]
  times: number[];
  act: Activity;
  seg: number; // segment index or -1
  votes?: Map<Activity, number>;
  approx?: boolean;
  flight?: boolean;
  distance?: number;
};

export function mergeParsed(parts: ParsedTimeline[]): ParsedTimeline {
  const out: ParsedTimeline = { points: [], segments: [], visits: [] };
  for (const p of parts) {
    for (const x of p.points) out.points.push(x);
    for (const x of p.segments) out.segments.push(x);
    for (const x of p.visits) out.visits.push(x);
  }
  return out;
}

/** Moving pointer over intervals sorted by start; queries must be in ascending time order. */
class IntervalCursor {
  private i = 0;
  constructor(private readonly items: { start: number; end: number }[]) {}
  /** Index of the interval containing t (start <= t <= end), or -1. */
  at(t: number, strict = false): number {
    const items = this.items;
    while (this.i < items.length && items[this.i].end < t) this.i++;
    for (let j = this.i; j < items.length && items[j].start <= t; j++) {
      const it = items[j];
      if (strict ? it.start < t && t < it.end : it.start <= t && t <= it.end) return j;
    }
    return -1;
  }
}

function cleanPoints(points: RawPoint[]): RawPoint[] {
  const valid = points.filter(
    (p) => validLatLng(p.lat, p.lng) && Number.isFinite(p.t) && (p.acc == null || p.acc <= MAX_ATTR_ACCURACY),
  );
  valid.sort((a, b) => a.t - b.t);
  const out: RawPoint[] = [];
  for (const p of valid) {
    const prev = out[out.length - 1];
    if (prev && p.t - prev.t < 1000 && haversine(prev.lat, prev.lng, p.lat, p.lng) < 5) {
      if (!prev.act && p.act) prev.act = p.act;
      continue;
    }
    out.push(p);
  }
  return out;
}

function cleanSegments(segments: Segment[]): Segment[] {
  const valid = segments.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end >= s.start);
  valid.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Segment[] = [];
  for (const s of valid) {
    const prev = out[out.length - 1];
    if (prev && prev.start === s.start && prev.end === s.end && prev.activity === s.activity) continue;
    out.push(s);
  }
  return out;
}

/** Drops duplicate and nested visits (child visits, overlapping files). */
function cleanVisits(visits: Visit[]): Visit[] {
  const valid = visits.filter(
    (v) => validLatLng(v.lat, v.lng) && Number.isFinite(v.start) && Number.isFinite(v.end) && v.end >= v.start,
  );
  valid.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Visit[] = [];
  let lastEnd = -Infinity;
  for (const v of valid) {
    if (v.end <= lastEnd) {
      // Nested inside the previous kept visit: keep its name if the parent had none.
      const parent = out[out.length - 1];
      if (parent && !parent.name && v.name && haversine(parent.lat, parent.lng, v.lat, v.lng) < 150) {
        parent.name = v.name;
        parent.address ??= v.address;
      }
      continue;
    }
    out.push(v);
    lastEnd = v.end;
  }
  return out;
}

function inferActivity(track: Track, dist: number): Activity {
  if (track.votes && track.votes.size) {
    let best: Activity | undefined;
    let bestW = 0;
    for (const [a, w] of track.votes) if (w > bestW) ((best = a), (bestW = w));
    if (best && bestW >= dist * 0.3) return best;
  }
  const dur = (track.times[track.times.length - 1] - track.times[0]) / 1000;
  if (dur <= 0) return 'other';
  const speed = dist / dur;
  if (speed <= 2.2) return 'walking';
  if (speed >= 7) return 'driving';
  return 'other';
}

function trackDistance(coords: [number, number][]): number {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
  return d;
}

export function buildTimeline(
  data: ParsedTimeline,
  cityIndex: CityIndex | null,
  onProgress: ProgressFn = () => {},
): Omit<ProcessedTimeline, 'stats'> & {
  counts: { points: number; segments: number; visits: number; paths: number };
  firstTime: number;
  lastTime: number;
  bounds: [number, number, number, number] | null;
} {
  onProgress('Sorting location fixes', 0.05);
  const points = cleanPoints(data.points);
  const segments = cleanSegments(data.segments);
  const visits = cleanVisits(data.visits);

  // Pass 1: for each movement segment, decide whether raw fixes are detailed enough to draw it.
  const rawPerSeg = new Uint32Array(segments.length);
  {
    const cur = new IntervalCursor(segments);
    for (const p of points) {
      if (p.acc != null && p.acc > MAX_GEOM_ACCURACY) continue;
      const si = cur.at(p.t);
      if (si >= 0) rawPerSeg[si]++;
    }
  }
  const segUsesRaw = segments.map((s, i) => {
    if (s.activity === 'flying') return false;
    const needed = Math.max(2, Math.floor((s.waypoints?.length ?? 0) / 2));
    return rawPerSeg[i] >= needed;
  });

  // Flights Google did label, so we don't infer them a second time.
  const flights = segments.filter((s) => s.activity === 'flying');
  const flightBetween = (t0: number, t1: number): boolean => {
    let lo = 0, hi = flights.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (flights[mid].end < t0) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < flights.length && flights[i].start <= t1; i++) if (flights[i].end >= t0) return true;
    return false;
  };

  // Pass 2: build drawable tracks from raw fixes.
  onProgress('Tracing roads', 0.2);
  const tracks: Track[] = [];
  const visitCur = new IntervalCursor(visits);
  const segCur = new IntervalCursor(segments);
  let cur: Track | null = null;
  let outliers = 0;
  let anchor: RawPoint | null = null; // last fix kept for geometry, across tracks

  const close = () => {
    if (cur && cur.coords.length >= 2) tracks.push(cur);
    cur = null;
    outliers = 0;
  };

  for (let k = 0; k < points.length; k++) {
    const p = points[k];
    if (k % 200000 === 0) onProgress('Tracing roads', 0.2 + 0.4 * (k / points.length));

    if (visitCur.at(p.t, true) >= 0) {
      close();
      anchor = p;
      continue;
    }
    const si = segCur.at(p.t);
    const seg = si >= 0 ? segments[si] : null;
    if (seg && !segUsesRaw[si]) {
      close();
      if (seg.activity !== 'flying') anchor = p;
      continue;
    }
    if (p.acc != null && p.acc > MAX_GEOM_ACCURACY) continue;

    // Detect flights that Google never labelled: a long, fast jump between fixes.
    if (!seg && anchor) {
      const dt = p.t - anchor.t;
      const d = haversine(anchor.lat, anchor.lng, p.lat, p.lng);
      if (d > 200_000 && dt > 0 && dt < 24 * 60 * MIN && d / (dt / 1000) > 55 && !flightBetween(anchor.t, p.t)) {
        const next = points[k + 1];
        const confirmed = !next || haversine(p.lat, p.lng, next.lat, next.lng) < 50_000;
        if (confirmed) {
          close();
          tracks.push({
            coords: greatCircle([anchor.lat, anchor.lng], [p.lat, p.lng]),
            times: [anchor.t, p.t],
            act: 'flying',
            seg: -1,
            flight: true,
            approx: true,
            distance: d,
          });
        }
      }
    }

    if (cur) {
      const track: Track = cur;
      const n = track.coords.length;
      const [lastLng, lastLat] = track.coords[n - 1];
      const lastT = track.times[n - 1];
      const dt = p.t - lastT;
      const d = haversine(lastLat, lastLng, p.lat, p.lng);

      if (dt > GAP_MS) {
        close();
      } else if (si !== track.seg) {
        close();
        if (dt <= CONTINUITY_MS && d < 2000) {
          cur = { coords: [[lastLng, lastLat]], times: [lastT], act: seg?.activity ?? 'other', seg: si };
        }
      } else {
        const minStep = Math.max(10, Math.min(p.acc ?? 10, 40));
        if (d < minStep) continue; // standing still / GPS jitter
        if (dt > 0 && d > 1000 && d / (dt / 1000) > MAX_GROUND_SPEED) {
          if (++outliers < 3) continue;
          close();
        } else {
          outliers = 0;
        }
      }
    }

    if (!cur) cur = { coords: [], times: [], act: seg?.activity ?? 'other', seg: si };
    const track: Track = cur;
    if (track.seg === -1 && p.act) {
      track.votes ??= new Map();
      const n = track.coords.length;
      const step = n ? haversine(track.coords[n - 1][1], track.coords[n - 1][0], p.lat, p.lng) : 0;
      track.votes.set(p.act, (track.votes.get(p.act) ?? 0) + step);
    }
    track.coords.push([p.lng, p.lat]);
    track.times.push(p.t);
    anchor = p;
  }
  close();

  // Segments without usable raw fixes: draw Google's own geometry.
  onProgress('Adding trips without GPS detail', 0.62);
  segments.forEach((s, i) => {
    if (segUsesRaw[i]) return;
    if (s.activity === 'flying') {
      if (s.from && s.to) {
        tracks.push({
          coords: greatCircle(s.from, s.to),
          times: [s.start, s.end],
          act: 'flying',
          seg: i,
          flight: true,
          approx: true,
          distance: s.distance ?? haversine(s.from[0], s.from[1], s.to[0], s.to[1]),
        });
      }
      return;
    }
    let line: [number, number][] = [];
    let approx = false;
    if (s.waypoints && s.waypoints.length >= 2) {
      line = s.waypoints.map(([lat, lng]) => [lng, lat]);
      if (s.from) line.unshift([s.from[1], s.from[0]]);
      if (s.to) line.push([s.to[1], s.to[0]]);
    } else if (s.from && s.to) {
      line = [
        [s.from[1], s.from[0]],
        [s.to[1], s.to[0]],
      ];
      approx = true;
    }
    if (line.length < 2) return;
    const geomDist = trackDistance(line);
    if (geomDist < 50) return;
    tracks.push({ coords: line, times: [s.start, s.end], act: s.activity, seg: i, approx, distance: s.distance ?? geomDist });
  });

  tracks.sort((a, b) => a.times[0] - b.times[0]);

  // Simplify + serialise.
  onProgress('Simplifying paths', 0.7);
  const features: string[] = [];
  const pathT0 = new Float64Array(tracks.length);
  const pathT1 = new Float64Array(tracks.length);
  const pathActivity = new Uint8Array(tracks.length);
  const pathDistance = new Float32Array(tracks.length);
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;

  tracks.forEach((t, i) => {
    const dist = t.distance ?? trackDistance(t.coords);
    if (t.seg === -1 && !t.flight) t.act = inferActivity(t, dist);
    const keep = t.flight || t.approx ? t.coords.map((_, j) => j) : simplifyIndices(t.coords, SIMPLIFY_TOLERANCE);
    const coords = keep.map((j) => [round5(t.coords[j][0]), round5(t.coords[j][1])]);
    if (!t.flight) {
      for (const [lng, lat] of coords) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    const t0 = t.times[0];
    const t1 = t.times[t.times.length - 1];
    pathT0[i] = t0;
    pathT1[i] = t1;
    pathActivity[i] = ACTIVITIES.indexOf(t.act);
    pathDistance[i] = dist;
    const props: Record<string, number | string> = { i, a: t.act, t0, t1, d: Math.round(dist) };
    if (t.approx) props.x = 1;
    if (t.flight) props.f = 1;
    features.push(
      `{"type":"Feature","properties":${JSON.stringify(props)},"geometry":{"type":"LineString","coordinates":${JSON.stringify(coords)}}}`,
    );
  });
  const pathsGeoJson = `{"type":"FeatureCollection","features":[${features.join(',')}]}`;

  // City attribution: how long you spent in which city on which day.
  onProgress('Working out which cities you were in', 0.8);
  const cityMap = new Map<number, number>(); // full index -> compact index
  const cities: CityMeta[] = [];
  const compactCity = (full: number): number => {
    if (full < 0 || !cityIndex) return -1;
    let c = cityMap.get(full);
    if (c === undefined) {
      c = cities.length;
      cityMap.set(full, c);
      cities.push({
        name: cityIndex.names[full],
        country: cityIndex.countries[full],
        lat: cityIndex.lat[full],
        lng: cityIndex.lng[full],
      });
    }
    return c;
  };
  const cityDay = new Map<number, { h: number; v: number }>();
  const addCityTime = (city: number, day: number, hours: number, visitsCount: number) => {
    if (city < 0) return;
    const key = city * 1e6 + (day + 500000);
    const e = cityDay.get(key);
    if (e) {
      e.h += hours;
      e.v += visitsCount;
    } else cityDay.set(key, { h: hours, v: visitsCount });
  };

  // Places from visits.
  const placeKey = new Map<string, number>();
  const places: PlaceMeta[] = [];
  const visitPlace = new Int32Array(visits.length);
  const visitStart = new Float64Array(visits.length);
  const visitEnd = new Float64Array(visits.length);

  visits.forEach((v, i) => {
    const city = cityIndex ? compactCity(cityIndex.lookup(v.lat, v.lng)) : -1;
    const key = v.placeId ?? `${v.lat.toFixed(4)},${v.lng.toFixed(4)}`;
    let pi = placeKey.get(key);
    if (pi === undefined) {
      pi = places.length;
      placeKey.set(key, pi);
      places.push({ lat: v.lat, lng: v.lng, city, name: v.name, address: v.address, semanticType: v.semanticType });
    } else {
      const pl = places[pi];
      pl.name ??= v.name;
      pl.address ??= v.address;
      pl.semanticType ??= v.semanticType;
    }
    visitPlace[i] = pi;
    visitStart[i] = v.start;
    visitEnd[i] = v.end;

    // Spread the stay over the local days it covers.
    let t = v.start;
    let first = true;
    while (t < v.end || first) {
      const day = localDay(t);
      const nextMidnight = (day + 1) * 86400000 + new Date((day + 1) * 86400000).getTimezoneOffset() * 60000;
      const chunkEnd = Math.min(v.end, nextMidnight);
      addCityTime(city, day, Math.max(0, chunkEnd - t) / 3.6e6, first ? 1 : 0);
      first = false;
      if (chunkEnd <= t) break;
      t = chunkEnd;
    }
  });

  if (cityIndex) {
    const visitCur2 = new IntervalCursor(visits);
    const segCur2 = new IntervalCursor(segments);
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      if (k % 200000 === 0) onProgress('Working out which cities you were in', 0.8 + 0.15 * (k / points.length));
      if (visitCur2.at(p.t, true) >= 0) continue;
      const si = segCur2.at(p.t);
      if (si >= 0 && segments[si].activity === 'flying') continue;
      const next = points[k + 1];
      const dt = next ? Math.min(next.t - p.t, ATTRIBUTION_CAP_MS) : 0;
      addCityTime(compactCity(cityIndex.lookup(p.lat, p.lng)), localDay(p.t), dt / 3.6e6, 0);
    }
  }

  const n = cityDay.size;
  const cdCity = new Int32Array(n);
  const cdDay = new Int32Array(n);
  const cdHours = new Float32Array(n);
  const cdVisits = new Uint16Array(n);
  let j = 0;
  for (const [key, e] of cityDay) {
    cdCity[j] = Math.floor(key / 1e6);
    cdDay[j] = (key % 1e6) - 500000;
    cdHours[j] = e.h;
    cdVisits[j] = Math.min(65535, e.v);
    j++;
  }

  let firstTime = Infinity;
  let lastTime = -Infinity;
  if (points.length) {
    firstTime = points[0].t;
    lastTime = points[points.length - 1].t;
  }
  for (const s of segments) {
    if (s.start < firstTime) firstTime = s.start;
    if (s.end > lastTime) lastTime = s.end;
  }
  for (const v of visits) {
    if (v.start < firstTime) firstTime = v.start;
    if (v.end > lastTime) lastTime = v.end;
  }

  let bounds: [number, number, number, number] | null = null;
  if (cities.length) {
    bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const c of cities) {
      bounds[0] = Math.min(bounds[0], c.lng);
      bounds[1] = Math.min(bounds[1], c.lat);
      bounds[2] = Math.max(bounds[2], c.lng);
      bounds[3] = Math.max(bounds[3], c.lat);
    }
  } else if (Number.isFinite(minLng)) {
    bounds = [minLng, minLat, maxLng, maxLat];
  } else if (visits.length) {
    bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const v of visits) {
      bounds[0] = Math.min(bounds[0], v.lng);
      bounds[1] = Math.min(bounds[1], v.lat);
      bounds[2] = Math.max(bounds[2], v.lng);
      bounds[3] = Math.max(bounds[3], v.lat);
    }
  }

  onProgress('Done', 1);
  return {
    pathsGeoJson,
    pathT0,
    pathT1,
    pathActivity,
    pathDistance,
    cities,
    cdCity,
    cdDay,
    cdHours,
    cdVisits,
    places,
    visitPlace,
    visitStart,
    visitEnd,
    counts: { points: points.length, segments: segments.length, visits: visits.length, paths: tracks.length },
    firstTime,
    lastTime,
    bounds,
  };
}
