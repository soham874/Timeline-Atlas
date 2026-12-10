import type { FeatureCollection, Point } from 'geojson';
import { ACTIVITIES, type Activity, type ProcessedTimeline } from '../types';

export interface DayRange {
  /** Inclusive local day numbers. */
  from: number;
  to: number;
}

export interface CityStat {
  idx: number;
  name: string;
  country: string;
  lat: number;
  lng: number;
  days: number;
  hours: number;
  visits: number;
  firstDay: number;
  lastDay: number;
  /** Only passed through (no stops, under an hour): drawn faintly and left out of counts. */
  passing: boolean;
}

export function aggregateCities(data: ProcessedTimeline, range: DayRange): CityStat[] {
  const n = data.cities.length;
  const days = new Uint32Array(n);
  const hours = new Float64Array(n);
  const visits = new Uint32Array(n);
  const first = new Int32Array(n).fill(2 ** 30);
  const last = new Int32Array(n).fill(-(2 ** 30));
  const { cdCity, cdDay, cdHours, cdVisits } = data;
  for (let i = 0; i < cdCity.length; i++) {
    const d = cdDay[i];
    if (d < range.from || d > range.to) continue;
    const c = cdCity[i];
    days[c]++;
    hours[c] += cdHours[i];
    visits[c] += cdVisits[i];
    if (d < first[c]) first[c] = d;
    if (d > last[c]) last[c] = d;
  }
  const out: CityStat[] = [];
  for (let c = 0; c < n; c++) {
    if (!days[c]) continue;
    // Ignore cities we only brushed past for a few minutes.
    if (visits[c] === 0 && hours[c] < 0.1) continue;
    const meta = data.cities[c];
    out.push({
      idx: c,
      name: meta.name,
      country: meta.country,
      lat: meta.lat,
      lng: meta.lng,
      days: days[c],
      hours: hours[c],
      visits: visits[c],
      firstDay: first[c],
      lastDay: last[c],
      passing: visits[c] === 0 && hours[c] < 1,
    });
  }
  out.sort((a, b) => b.days - a.days || b.hours - a.hours);
  return out;
}

export function citiesGeoJson(cities: CityStat[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: cities.map((c, rank) => ({
      type: 'Feature',
      id: c.idx,
      properties: {
        idx: c.idx,
        name: c.name,
        country: c.country,
        days: c.days,
        hours: c.hours,
        visits: c.visits,
        firstDay: c.firstDay,
        lastDay: c.lastDay,
        rank,
        r: c.passing ? 2.5 : Math.min(26, 3.5 + Math.sqrt(c.days) * 1.6),
        passing: c.passing ? 1 : 0,
      },
      geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
    })),
  };
}

export interface PlaceStat {
  idx: number;
  count: number;
  hours: number;
  last: number;
}

export function aggregatePlaces(data: ProcessedTimeline, fromMs: number, toMs: number): PlaceStat[] {
  const n = data.places.length;
  const count = new Uint32Array(n);
  const hours = new Float64Array(n);
  const last = new Float64Array(n);
  const { visitPlace, visitStart, visitEnd } = data;
  for (let i = 0; i < visitPlace.length; i++) {
    if (visitEnd[i] < fromMs || visitStart[i] >= toMs) continue;
    const p = visitPlace[i];
    count[p]++;
    hours[p] += (visitEnd[i] - visitStart[i]) / 3.6e6;
    if (visitStart[i] > last[p]) last[p] = visitStart[i];
  }
  const out: PlaceStat[] = [];
  for (let p = 0; p < n; p++) if (count[p]) out.push({ idx: p, count: count[p], hours: hours[p], last: last[p] });
  return out;
}

export function placesGeoJson(data: ProcessedTimeline, stats: PlaceStat[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: stats.map((s) => {
      const p = data.places[s.idx];
      const type = (p.semanticType ?? '').toUpperCase();
      const kind = type.includes('HOME') ? 'home' : type.includes('WORK') ? 'work' : 'place';
      return {
        type: 'Feature',
        id: s.idx,
        properties: {
          idx: s.idx,
          name: p.name ?? '',
          address: p.address ?? '',
          type: p.semanticType ?? '',
          city: p.city >= 0 ? data.cities[p.city].name : '',
          kind,
          count: s.count,
          hours: s.hours,
          last: s.last,
          r: Math.min(11, 3 + Math.sqrt(s.count) * 1.1),
        },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      };
    }),
  };
}

export type ActivityTotals = Record<Activity, { distance: number; trips: number }>;

export function activityTotals(data: ProcessedTimeline, fromMs: number, toMs: number): ActivityTotals {
  const totals = Object.fromEntries(ACTIVITIES.map((a) => [a, { distance: 0, trips: 0 }])) as ActivityTotals;
  const { pathT0, pathT1, pathActivity, pathDistance } = data;
  for (let i = 0; i < pathT0.length; i++) {
    if (pathT1[i] < fromMs || pathT0[i] >= toMs) continue;
    const a = ACTIVITIES[pathActivity[i]];
    totals[a].distance += pathDistance[i];
    totals[a].trips++;
  }
  return totals;
}

export interface CountryStat {
  code: string;
  days: number;
  cities: number;
}

/** Countries of the given (visited) cities, with the number of distinct days spent in each. */
export function aggregateCountries(data: ProcessedTimeline, range: DayRange, cities: CityStat[]): CountryStat[] {
  const included = new Set(cities.map((c) => c.idx));
  const days = new Map<string, Set<number>>();
  const { cdCity, cdDay } = data;
  for (let i = 0; i < cdCity.length; i++) {
    const d = cdDay[i];
    if (d < range.from || d > range.to || !included.has(cdCity[i])) continue;
    const code = data.cities[cdCity[i]].country;
    let set = days.get(code);
    if (!set) days.set(code, (set = new Set()));
    set.add(d);
  }
  const cityCount = new Map<string, number>();
  for (const c of cities) cityCount.set(c.country, (cityCount.get(c.country) ?? 0) + 1);
  return [...days]
    .map(([code, set]) => ({ code, days: set.size, cities: cityCount.get(code) ?? 0 }))
    .filter((c) => c.cities > 0)
    .sort((a, b) => b.days - a.days);
}

/** Number of distinct local days with any recorded presence in range. */
export function countDays(data: ProcessedTimeline, range: DayRange): number {
  const set = new Set<number>();
  for (let i = 0; i < data.cdDay.length; i++) {
    const d = data.cdDay[i];
    if (d >= range.from && d <= range.to) set.add(d);
  }
  return set.size;
}
