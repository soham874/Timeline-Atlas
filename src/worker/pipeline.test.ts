import { describe, expect, it } from 'vitest';
import { CityIndex } from './cityIndex';
import { detectFormat, fromE7, normalizeActivity, parseLatLngString, parseTimeline } from './parsers';
import { buildTimeline } from './pipeline';

const CITIES = [
  'Amsterdam\tNL\t52.3740\t4.8897\t741636',
  'Haarlem\tNL\t52.3808\t4.6368\t147590',
  'Paris\tFR\t48.8534\t2.3488\t2138551',
  'Barcelona\tES\t41.3888\t2.1590\t1620343',
].join('\n');

const t = (iso: string) => Date.parse(iso);

/** A walk east along a line, one fix every 30 s at ~1.4 m/s. */
function walk(lat: number, lng: number, startIso: string, n: number) {
  const start = t(startIso);
  return Array.from({ length: n }, (_, i) => ({ lat, lng: lng + i * 0.0006, t: start + i * 30000 }));
}

describe('helpers', () => {
  it('parses lat/lng strings in every export flavour', () => {
    expect(parseLatLngString('52.3740123°, 4.8897456°')).toEqual([52.3740123, 4.8897456]);
    expect(parseLatLngString('geo:52.374,4.889')).toEqual([52.374, 4.889]);
    expect(parseLatLngString('-33.86, 151.2')).toEqual([-33.86, 151.2]);
    expect(parseLatLngString('nope')).toBeUndefined();
  });

  it('fixes overflowed E7 values', () => {
    expect(fromE7(523740000)).toBeCloseTo(52.374);
    expect(fromE7(4294967296 - 338600000)).toBeCloseTo(-33.86);
  });

  it('maps activity names from all formats', () => {
    expect(normalizeActivity('IN_PASSENGER_VEHICLE')).toBe('driving');
    expect(normalizeActivity('in passenger vehicle')).toBe('driving');
    expect(normalizeActivity('MOTORCYCLING')).toBe('driving');
    expect(normalizeActivity('CYCLING')).toBe('cycling');
    expect(normalizeActivity('IN_SUBWAY')).toBe('transit');
    expect(normalizeActivity('IN_CABLECAR')).toBe('transit');
    expect(normalizeActivity('walking')).toBe('walking');
    expect(normalizeActivity('FLYING')).toBe('flying');
    expect(normalizeActivity('IN_FERRY')).toBe('boat');
    expect(normalizeActivity('UNKNOWN_ACTIVITY_TYPE')).toBe('other');
  });
});

describe('format detection + parsing', () => {
  it('Records.json', () => {
    const json = {
      locations: [
        { latitudeE7: 523740000, longitudeE7: 48897000, accuracy: 12, timestamp: '2019-05-01T10:00:00Z' },
        {
          latitudeE7: 523741000,
          longitudeE7: 48907000,
          accuracy: 12,
          timestampMs: String(t('2019-05-01T10:01:00Z')),
          activity: [{ activity: [{ type: 'ON_FOOT', confidence: 90 }, { type: 'STILL', confidence: 10 }] }],
        },
      ],
    };
    expect(detectFormat(json)).toBe('records');
    const parsed = parseTimeline(json, 'records');
    expect(parsed.points).toHaveLength(2);
    expect(parsed.points[1].act).toBe('walking');
  });

  it('Semantic Location History', () => {
    const json = {
      timelineObjects: [
        {
          placeVisit: {
            location: { latitudeE7: 523740000, longitudeE7: 48897000, name: 'Rijksmuseum', address: 'Museumstraat 1\nAmsterdam', placeId: 'abc' },
            duration: { startTimestamp: '2019-05-01T08:00:00Z', endTimestamp: '2019-05-01T10:00:00Z' },
          },
        },
        {
          activitySegment: {
            startLocation: { latitudeE7: 523740000, longitudeE7: 48897000 },
            endLocation: { latitudeE7: 488534000, longitudeE7: 23488000 },
            duration: { startTimestampMs: String(t('2019-05-01T10:00:00Z')), endTimestampMs: String(t('2019-05-01T15:00:00Z')) },
            distance: 430000,
            activityType: 'IN_PASSENGER_VEHICLE',
            waypointPath: { waypoints: [{ latE7: 520000000, lngE7: 45000000 }, { latE7: 500000000, lngE7: 30000000 }] },
          },
        },
      ],
    };
    expect(detectFormat(json)).toBe('semantic');
    const parsed = parseTimeline(json, 'semantic');
    expect(parsed.visits[0]).toMatchObject({ name: 'Rijksmuseum', address: 'Museumstraat 1, Amsterdam', placeId: 'abc' });
    expect(parsed.segments[0]).toMatchObject({ activity: 'driving', distance: 430000 });
    expect(parsed.segments[0].waypoints).toHaveLength(2);
  });

  it('Android on-device Timeline.json', () => {
    const json = {
      semanticSegments: [
        {
          startTime: '2024-03-01T09:00:00.000+01:00',
          endTime: '2024-03-01T11:00:00.000+01:00',
          timelinePath: [
            { point: '52.3740000°, 4.8897000°', time: '2024-03-01T09:10:00.000+01:00' },
            { point: '52.3750000°, 4.8997000°', time: '2024-03-01T09:20:00.000+01:00' },
          ],
        },
        {
          startTime: '2024-03-01T08:00:00.000+01:00',
          endTime: '2024-03-01T09:00:00.000+01:00',
          visit: { hierarchyLevel: 0, topCandidate: { placeId: 'p1', semanticType: 'HOME', placeLocation: { latLng: '52.374°, 4.8897°' } } },
        },
        {
          startTime: '2024-03-01T09:00:00.000+01:00',
          endTime: '2024-03-01T09:30:00.000+01:00',
          activity: { start: { latLng: '52.374°, 4.8897°' }, end: { latLng: '52.375°, 4.8997°' }, distanceMeters: 800, topCandidate: { type: 'WALKING' } },
        },
      ],
      rawSignals: [{ position: { LatLng: '52.3745°, 4.8947°', accuracyMeters: 10, timestamp: '2024-03-01T09:15:00.000+01:00' } }],
    };
    expect(detectFormat(json)).toBe('device-android');
    const parsed = parseTimeline(json, 'device-android');
    expect(parsed.points).toHaveLength(3);
    expect(parsed.visits[0]).toMatchObject({ placeId: 'p1', semanticType: 'HOME' });
    expect(parsed.segments[0]).toMatchObject({ activity: 'walking', distance: 800 });
  });

  it('iOS on-device location-history.json', () => {
    const json = [
      {
        startTime: '2024-03-01T08:00:00.000+01:00',
        endTime: '2024-03-01T09:00:00.000+01:00',
        visit: { hierarchyLevel: '0', topCandidate: { placeID: 'p1', semanticType: 'Home', placeLocation: 'geo:52.374,4.8897' } },
      },
      {
        startTime: '2024-03-01T09:00:00.000+01:00',
        endTime: '2024-03-01T09:30:00.000+01:00',
        activity: { start: 'geo:52.374,4.8897', end: 'geo:52.375,4.8997', distanceMeters: '800', topCandidate: { type: 'walking' } },
      },
      {
        startTime: '2024-03-01T09:00:00.000+01:00',
        endTime: '2024-03-01T11:00:00.000+01:00',
        timelinePath: [
          { point: 'geo:52.374,4.8897', durationMinutesOffsetFromStartTime: '0' },
          { point: 'geo:52.375,4.8997', durationMinutesOffsetFromStartTime: '20' },
        ],
      },
    ];
    expect(detectFormat(json)).toBe('device-ios');
    const parsed = parseTimeline(json, 'device-ios');
    expect(parsed.points.map((p) => p.t)).toEqual([t('2024-03-01T09:00:00+01:00'), t('2024-03-01T09:20:00+01:00')]);
    expect(parsed.visits[0].placeId).toBe('p1');
    expect(parsed.segments[0].activity).toBe('walking');
  });

  it('rejects unrelated JSON', () => {
    expect(detectFormat({ hello: 'world' })).toBeNull();
    expect(detectFormat([1, 2, 3])).toBeNull();
  });
});

describe('pipeline', () => {
  const index = CityIndex.fromTsv(CITIES);

  it('attributes nearby coordinates to cities', () => {
    expect(index.names[index.lookup(52.36, 4.9)]).toBe('Amsterdam');
    expect(index.names[index.lookup(52.381, 4.64)]).toBe('Haarlem');
    expect(index.lookup(0.5, -30)).toBe(-1);
  });

  it('builds labelled tracks, splits on gaps, and skips stays', () => {
    const points = [
      ...walk(52.374, 4.88, '2024-03-01T09:00:00Z', 20),
      // stationary jitter while at a visit — should be dropped
      { lat: 52.374, lng: 4.95, t: t('2024-03-01T12:00:00Z') },
      { lat: 52.37401, lng: 4.95001, t: t('2024-03-01T12:05:00Z') },
      ...walk(52.38, 4.9, '2024-03-01T15:00:00Z', 10),
    ];
    const result = buildTimeline(
      {
        points,
        segments: [{ start: t('2024-03-01T08:59:00Z'), end: t('2024-03-01T09:11:00Z'), activity: 'walking' }],
        visits: [{ lat: 52.374, lng: 4.95, start: t('2024-03-01T11:00:00Z'), end: t('2024-03-01T14:00:00Z'), name: 'Office' }],
      },
      index,
    );
    const fc = JSON.parse(result.pathsGeoJson);
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0].properties.a).toBe('walking');
    expect(fc.features[0].properties.d).toBeGreaterThan(700);
    expect(result.places).toHaveLength(1);
    expect(result.places[0].name).toBe('Office');
    expect(result.cities.map((c) => c.name)).toContain('Amsterdam');
    const amsterdam = result.cities.findIndex((c) => c.name === 'Amsterdam');
    let hours = 0;
    result.cdCity.forEach((c, i) => c === amsterdam && (hours += result.cdHours[i]));
    expect(hours).toBeGreaterThan(3); // 3 h visit + walking time
  });

  it('draws labelled flights as arcs and does not double-infer them', () => {
    const points = [
      ...walk(52.374, 4.88, '2024-03-01T07:00:00Z', 10),
      ...walk(41.389, 2.15, '2024-03-01T11:00:00Z', 10),
    ];
    const result = buildTimeline(
      {
        points,
        segments: [
          { start: t('2024-03-01T08:30:00Z'), end: t('2024-03-01T10:30:00Z'), activity: 'flying', from: [52.31, 4.76], to: [41.29, 2.08] },
        ],
        visits: [],
      },
      index,
    );
    const fc = JSON.parse(result.pathsGeoJson);
    const flights = fc.features.filter((f: { properties: { f?: number } }) => f.properties.f);
    expect(flights).toHaveLength(1);
    expect(flights[0].geometry.coordinates.length).toBeGreaterThan(10);
  });

  it('infers unlabelled flights from a long fast jump', () => {
    const points = [
      ...walk(52.374, 4.88, '2024-03-01T07:00:00Z', 10),
      ...walk(41.389, 2.15, '2024-03-01T11:00:00Z', 10),
    ];
    const result = buildTimeline({ points, segments: [], visits: [] }, index);
    const fc = JSON.parse(result.pathsGeoJson);
    expect(fc.features.map((f: { properties: { a: string } }) => f.properties.a)).toEqual(['walking', 'flying', 'walking']);
  });

  it('falls back to Google geometry when there are no raw fixes', () => {
    const result = buildTimeline(
      {
        points: [],
        segments: [
          { start: t('2024-03-01T10:00:00Z'), end: t('2024-03-01T15:00:00Z'), activity: 'driving', from: [52.374, 4.89], to: [48.85, 2.35], distance: 500000 },
        ],
        visits: [],
      },
      index,
    );
    const fc = JSON.parse(result.pathsGeoJson);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties).toMatchObject({ a: 'driving', x: 1, d: 500000 });
  });
});
