/**
 * Parsers for every Google Timeline / Location History export format we know of:
 *
 *  - `records`        Takeout "Records.json" (raw fixes, pre-2024)
 *  - `semantic`       Takeout "Semantic Location History/YYYY/YYYY_MONTH.json" (pre-2024)
 *  - `device-android` On-device export from Android (2024+): { semanticSegments, rawSignals }
 *  - `device-ios`     On-device export from iOS Google Maps (2024+): top-level array
 *
 * Every parser normalises into the same {@link ParsedTimeline} shape.
 */
import type { Activity, LatLng, ParsedTimeline, RawPoint, Segment, SourceFormat, Visit } from '../types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export function detectFormat(json: Json): SourceFormat | null {
  if (Array.isArray(json)) {
    const sample = json.find((x) => x && typeof x === 'object');
    if (sample && ('startTime' in sample || 'endTime' in sample)) return 'device-ios';
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  if (Array.isArray(json.locations)) return 'records';
  if (Array.isArray(json.timelineObjects)) return 'semantic';
  if (Array.isArray(json.semanticSegments) || Array.isArray(json.rawSignals)) return 'device-android';
  return null;
}

export function parseTimeline(json: Json, format: SourceFormat): ParsedTimeline {
  switch (format) {
    case 'records':
      return parseRecords(json);
    case 'semantic':
      return parseSemantic(json);
    case 'device-android':
      return parseAndroid(json);
    case 'device-ios':
      return parseIos(json);
  }
}

/* ------------------------------------------------------------------------ */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------ */

/** E7 integers occasionally overflow in old exports and must be wrapped back. */
export function fromE7(v: unknown, isLng = false): number {
  let n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  const limit = isLng ? 1800000000 : 900000000;
  if (n > limit) n -= 4294967296;
  return n / 1e7;
}

export function parseTime(v: unknown): number {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') return v;
  const s = String(v);
  if (/^\d{10,}$/.test(s)) return Number(s);
  return Date.parse(s);
}

const LATLNG_RE = /(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)/;

/** Parses "12.3456°, 77.123°", "geo:12.34,77.12" and "12.34, 77.12". */
export function parseLatLngString(v: unknown): LatLng | undefined {
  if (typeof v !== 'string') return undefined;
  const m = LATLNG_RE.exec(v);
  if (!m) return undefined;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return validLatLng(lat, lng) ? [lat, lng] : undefined;
}

export function validLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function e7Pair(o: Json, latKey: string, lngKey: string): LatLng | undefined {
  if (!o) return undefined;
  const lat = fromE7(o[latKey]);
  const lng = fromE7(o[lngKey], true);
  return validLatLng(lat, lng) ? [lat, lng] : undefined;
}

export function normalizeActivity(type: unknown): Activity {
  const t = String(type ?? '')
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (!t) return 'other';
  if (t === 'FLYING' || t.includes('PLANE') || t.includes('FLIGHT')) return 'flying';
  if (t.includes('RUNNING')) return 'running';
  if (t.includes('MOTORCYCL') || t.includes('MOTORBIKE')) return 'driving';
  if (t.includes('CYCLING') || t.includes('BICYCLE') || t.includes('BIKING')) return 'cycling';
  if (t.includes('WALK') || t === 'ON_FOOT' || t.includes('HIKING')) return 'walking';
  if (
    t.includes('BUS') ||
    t.includes('TRAIN') ||
    t.includes('SUBWAY') ||
    t.includes('TRAM') ||
    t.includes('RAIL') ||
    t.includes('CABLECAR') ||
    t.includes('FUNICULAR') ||
    t.includes('GONDOLA') ||
    t.includes('METRO')
  )
    return 'transit';
  if (t.includes('FERRY') || t.includes('BOAT') || t.includes('SAILING') || t.includes('KAYAK') || t.includes('ROWING'))
    return 'boat';
  if (t.includes('VEHICLE') || t.includes('CAR') || t.includes('DRIV') || t.includes('MOTORCYCL') || t.includes('TAXI'))
    return 'driving';
  return 'other';
}

/** Records.json attaches confidence-ranked activity guesses to some fixes. */
function recordsActivity(loc: Json): Activity | undefined {
  const groups = loc.activity;
  if (!Array.isArray(groups) || groups.length === 0) return undefined;
  const candidates = groups[0]?.activity;
  if (!Array.isArray(candidates)) return undefined;
  let best: Activity | undefined;
  let bestConf = 49;
  for (const c of candidates) {
    const type = String(c?.type ?? '');
    if (type === 'STILL' || type === 'TILTING' || type === 'UNKNOWN' || type === 'EXITING_VEHICLE') continue;
    const conf = Number(c?.confidence ?? 0);
    if (conf > bestConf) {
      bestConf = conf;
      best = normalizeActivity(type);
    }
  }
  return best === 'other' ? undefined : best;
}

/* ------------------------------------------------------------------------ */
/* Takeout Records.json                                                      */
/* ------------------------------------------------------------------------ */

function parseRecords(json: Json): ParsedTimeline {
  const points: RawPoint[] = [];
  for (const loc of json.locations as Json[]) {
    if (!loc) continue;
    const lat = fromE7(loc.latitudeE7);
    const lng = fromE7(loc.longitudeE7, true);
    if (!validLatLng(lat, lng)) continue;
    const t = parseTime(loc.timestamp ?? loc.timestampMs);
    if (!Number.isFinite(t)) continue;
    const p: RawPoint = { lat, lng, t };
    if (loc.accuracy != null) p.acc = Number(loc.accuracy);
    const act = recordsActivity(loc);
    if (act) p.act = act;
    points.push(p);
  }
  return { points, segments: [], visits: [] };
}

/* ------------------------------------------------------------------------ */
/* Takeout Semantic Location History                                         */
/* ------------------------------------------------------------------------ */

function parseSemantic(json: Json): ParsedTimeline {
  const points: RawPoint[] = [];
  const segments: Segment[] = [];
  const visits: Visit[] = [];

  for (const obj of json.timelineObjects as Json[]) {
    if (obj?.activitySegment) {
      const s = obj.activitySegment;
      const start = parseTime(s.duration?.startTimestamp ?? s.duration?.startTimestampMs);
      const end = parseTime(s.duration?.endTimestamp ?? s.duration?.endTimestampMs);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const activity = normalizeActivity(s.activityType ?? s.activities?.[0]?.activityType);
      const seg: Segment = { start, end, activity };
      seg.from = e7Pair(s.startLocation, 'latitudeE7', 'longitudeE7');
      seg.to = e7Pair(s.endLocation, 'latitudeE7', 'longitudeE7');
      if (s.distance != null) seg.distance = Number(s.distance);
      else if (s.waypointPath?.distanceMeters != null) seg.distance = Number(s.waypointPath.distanceMeters);

      const waypoints: LatLng[] = [];
      for (const w of s.waypointPath?.waypoints ?? []) {
        const ll = e7Pair(w, 'latE7', 'lngE7');
        if (ll) waypoints.push(ll);
      }
      if (waypoints.length < 2) {
        for (const stop of s.transitPath?.transitStops ?? []) {
          const ll = e7Pair(stop, 'latitudeE7', 'longitudeE7');
          if (ll) waypoints.push(ll);
        }
      }
      if (waypoints.length >= 2) seg.waypoints = waypoints;
      segments.push(seg);

      for (const p of s.simplifiedRawPath?.points ?? []) {
        const ll = e7Pair(p, 'latE7', 'lngE7');
        const t = parseTime(p.timestamp ?? p.timestampMs);
        if (!ll || !Number.isFinite(t)) continue;
        const rp: RawPoint = { lat: ll[0], lng: ll[1], t, act: activity };
        if (p.accuracyMeters != null) rp.acc = Number(p.accuracyMeters);
        points.push(rp);
      }
    } else if (obj?.placeVisit) {
      const v = obj.placeVisit;
      const start = parseTime(v.duration?.startTimestamp ?? v.duration?.startTimestampMs);
      const end = parseTime(v.duration?.endTimestamp ?? v.duration?.endTimestampMs);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const ll =
        e7Pair(v.location, 'latitudeE7', 'longitudeE7') ?? e7Pair(v, 'centerLatE7', 'centerLngE7');
      if (!ll) continue;
      const visit: Visit = { lat: ll[0], lng: ll[1], start, end };
      if (v.location?.name) visit.name = String(v.location.name);
      if (v.location?.address) visit.address = String(v.location.address).replace(/\n/g, ', ');
      if (v.location?.placeId) visit.placeId = String(v.location.placeId);
      if (v.location?.semanticType) visit.semanticType = String(v.location.semanticType);
      visits.push(visit);
    }
  }
  return { points, segments, visits };
}

/* ------------------------------------------------------------------------ */
/* On-device export, Android (Timeline.json)                                 */
/* ------------------------------------------------------------------------ */

function parseAndroid(json: Json): ParsedTimeline {
  const points: RawPoint[] = [];
  const segments: Segment[] = [];
  const visits: Visit[] = [];

  for (const seg of (json.semanticSegments ?? []) as Json[]) {
    if (!seg) continue;
    const start = parseTime(seg.startTime);
    const end = parseTime(seg.endTime);

    if (Array.isArray(seg.timelinePath)) {
      for (const p of seg.timelinePath) {
        const ll = parseLatLngString(p?.point);
        const t = parseTime(p?.time);
        if (ll && Number.isFinite(t)) points.push({ lat: ll[0], lng: ll[1], t });
      }
    }

    if (seg.visit && Number.isFinite(start) && Number.isFinite(end)) {
      const cand = seg.visit.topCandidate ?? {};
      const ll = parseLatLngString(cand.placeLocation?.latLng ?? cand.placeLocation);
      if (ll) {
        const visit: Visit = { lat: ll[0], lng: ll[1], start, end };
        if (cand.placeId) visit.placeId = String(cand.placeId);
        if (cand.semanticType) visit.semanticType = String(cand.semanticType);
        visits.push(visit);
      }
    }

    if (seg.activity && Number.isFinite(start) && Number.isFinite(end)) {
      const a = seg.activity;
      const s: Segment = { start, end, activity: normalizeActivity(a.topCandidate?.type) };
      s.from = parseLatLngString(a.start?.latLng ?? a.start);
      s.to = parseLatLngString(a.end?.latLng ?? a.end);
      if (a.distanceMeters != null) s.distance = Number(a.distanceMeters);
      segments.push(s);
    }
  }

  for (const sig of (json.rawSignals ?? []) as Json[]) {
    const pos = sig?.position;
    if (!pos) continue;
    const ll = parseLatLngString(pos.LatLng ?? pos.latLng);
    const t = parseTime(pos.timestamp);
    if (!ll || !Number.isFinite(t)) continue;
    const p: RawPoint = { lat: ll[0], lng: ll[1], t };
    if (pos.accuracyMeters != null) p.acc = Number(pos.accuracyMeters);
    points.push(p);
  }

  return { points, segments, visits };
}

/* ------------------------------------------------------------------------ */
/* On-device export, iOS (location-history.json)                             */
/* ------------------------------------------------------------------------ */

function parseIos(json: Json[]): ParsedTimeline {
  const points: RawPoint[] = [];
  const segments: Segment[] = [];
  const visits: Visit[] = [];

  for (const item of json) {
    if (!item || typeof item !== 'object') continue;
    const start = parseTime(item.startTime);
    const end = parseTime(item.endTime);
    if (!Number.isFinite(start)) continue;

    if (Array.isArray(item.timelinePath)) {
      for (const p of item.timelinePath) {
        const ll = parseLatLngString(p?.point);
        const offsetMin = Number(p?.durationMinutesOffsetFromStartTime ?? 0);
        if (ll) points.push({ lat: ll[0], lng: ll[1], t: start + (Number.isFinite(offsetMin) ? offsetMin : 0) * 60000 });
      }
    }

    if (item.visit && Number.isFinite(end)) {
      const cand = item.visit.topCandidate ?? {};
      const ll = parseLatLngString(cand.placeLocation);
      if (ll) {
        const visit: Visit = { lat: ll[0], lng: ll[1], start, end };
        if (cand.placeID ?? cand.placeId) visit.placeId = String(cand.placeID ?? cand.placeId);
        if (cand.semanticType && cand.semanticType !== 'Unknown') visit.semanticType = String(cand.semanticType);
        visits.push(visit);
      }
    }

    if (item.activity && Number.isFinite(end)) {
      const a = item.activity;
      const s: Segment = { start, end, activity: normalizeActivity(a.topCandidate?.type) };
      s.from = parseLatLngString(a.start);
      s.to = parseLatLngString(a.end);
      if (a.distanceMeters != null) s.distance = Number(a.distanceMeters);
      segments.push(s);
    }
  }

  return { points, segments, visits };
}
