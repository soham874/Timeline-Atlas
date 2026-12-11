import { describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../types';
import type { ActivityTotals, CityStat } from './aggregate';
import { msToDay } from './format';
import {
  POSTER_FORMATS,
  buildPosterContent,
  citiesBounds,
  defaultPosterTitle,
  posterFilename,
  posterLayout,
  posterShareText,
  type PosterFormat,
} from './poster';

const day = (y: number, m: number, d: number) => msToDay(new Date(y, m - 1, d).getTime());

function totals(km: Partial<Record<(typeof ACTIVITIES)[number], number>>): ActivityTotals {
  return Object.fromEntries(ACTIVITIES.map((a) => [a, { distance: (km[a] ?? 0) * 1000, trips: km[a] ? 1 : 0 }])) as ActivityTotals;
}

function city(name: string, days: number, lng = 0, lat = 0): CityStat {
  return { idx: 0, name, country: 'NL', lat, lng, days, hours: days * 10, visits: 1, firstDay: 0, lastDay: 0, passing: false };
}

const input = {
  range: { from: day(2025, 1, 3), to: day(2025, 12, 30) },
  cities: [city('Amsterdam', 90), city('Paris', 12), city('Brussels', 4), city('Barcelona', 3), city('Utrecht', 2), city('Ghent', 1)],
  countries: [
    { code: 'NL', days: 92, cities: 2 },
    { code: 'FR', days: 12, cities: 1 },
  ],
  daysTracked: 110,
  totals: totals({ walking: 210, driving: 1400, flying: 2600 }),
  activities: ACTIVITIES,
};

describe('poster content', () => {
  it('titles the poster after the year or years in range', () => {
    expect(defaultPosterTitle(input.range)).toBe('My travels in 2025');
    expect(defaultPosterTitle({ from: day(2019, 6, 1), to: day(2025, 2, 1) })).toBe('My travels 2019–2025');
  });

  it('summarises the range the way the sidebar does', () => {
    const c = buildPosterContent(input, '  ');
    expect(c.title).toBe('My travels in 2025');
    expect(c.stats.map((s) => s.label)).toEqual(['cities', 'countries', 'days', 'km travelled']);
    expect(c.stats[0].value).toBe('6');
    expect(c.cities.map((x) => x.name)).toEqual(['Amsterdam', 'Paris', 'Brussels', 'Barcelona', 'Utrecht']);
    expect(c.modes.map((m) => m.activity)).toEqual(['flying', 'driving', 'walking']);
  });

  it('leaves out travel modes that are switched off', () => {
    const c = buildPosterContent({ ...input, activities: ['walking', 'driving'] }, 'Trip');
    expect(c.title).toBe('Trip');
    expect(c.modes.map((m) => m.activity)).toEqual(['driving', 'walking']);
    expect(c.stats[3].value).toBe(new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(1610));
  });

  it('uses singular labels and metres for tiny ranges', () => {
    const c = buildPosterContent(
      { ...input, cities: [city('Amsterdam', 1)], countries: [{ code: 'NL', days: 1, cities: 1 }], daysTracked: 1, totals: totals({ walking: 0.4 }) },
      'x',
    );
    expect(c.stats.map((s) => s.label)).toEqual(['city', 'country', 'day', 'metres travelled']);
    expect(c.stats[3].value).toBe('400');
  });

  it('writes share text and a safe file name', () => {
    const c = buildPosterContent(input, 'Summer in Zürich & Café trips!');
    expect(posterShareText(c)).toMatch(/^Summer in Zürich & Café trips! \(.+\): 6 cities · 2 countries · 110 days · .+ km travelled\. Made with Timeline Atlas\.$/);
    expect(posterFilename(c.title)).toBe('summer-in-zurich-cafe-trips.png');
    expect(posterFilename('🌍🌍')).toBe('timeline-atlas-poster.png');
  });
});

describe('poster geometry', () => {
  it('frames the visited cities', () => {
    expect(citiesBounds([])).toBeNull();
    expect(citiesBounds([city('a', 1, 4.9, 52.4), city('b', 1, 2.2, 41.4), city('c', 1, 2.35, 48.85)])).toEqual([2.2, 41.4, 4.9, 52.4]);
  });

  it('keeps every block inside the poster without overlaps', () => {
    for (const format of Object.keys(POSTER_FORMATS) as PosterFormat[]) {
      for (const content of [buildPosterContent(input, 't'), { cities: [], modes: [] }]) {
        const L = posterLayout(format, content);
        expect(L.map.h).toBeGreaterThan(250);
        expect(L.map.y + L.map.h).toBeLessThan(L.stats.y);
        expect(L.stats.y + L.stats.h).toBeLessThanOrEqual(L.lists.y);
        expect(L.lists.y + L.lists.h).toBeLessThan(L.footerY - 10);
        expect(L.footerY).toBeLessThan(L.height);
      }
    }
    expect(posterLayout('story', { cities: [], modes: [] }).map.h).toBeGreaterThan(posterLayout('post', { cities: [], modes: [] }).map.h);
  });
});
