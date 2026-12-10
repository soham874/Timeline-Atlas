// Generates public/sample-timeline.json: a fictional four months of Google Timeline data
// (Android on-device export format) for the "Try with sample data" button.
//
// Route geometry comes from the public OSRM instances at routing.openstreetmap.de so the
// sample paths follow real roads. Only the fixed landmark coordinates below are sent.
//
//   node scripts/make-sample.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const P = {
  home: [52.3752, 4.884],
  work: [52.3383, 4.8722],
  cafe: [52.3555, 4.892],
  park: [52.358, 4.8686],
  museum: [52.36, 4.8852],
  centraal: [52.3791, 4.9003],
  haarlemStation: [52.3876, 4.6383],
  haarlemMarkt: [52.3812, 4.6368],
  utrechtCentraal: [52.0894, 5.11],
  utrechtDom: [52.0907, 5.1214],
  rotterdam: [51.92, 4.4867],
  antwerp: [51.2213, 4.3997],
  bruHotel: [50.8503, 4.3517],
  grandPlace: [50.8467, 4.3525],
  mannekenPis: [50.845, 4.35],
  montDesArts: [50.8443, 4.3571],
  atomium: [50.8949, 4.3415],
  parHotel: [48.8606, 2.3376],
  notreDame: [48.853, 2.3499],
  eiffel: [48.8584, 2.2945],
  arc: [48.8738, 2.295],
  sacreCoeur: [48.8867, 2.3431],
  cdg: [49.0097, 2.5479],
  bcnAirport: [41.2974, 2.0833],
  bcnHotel: [41.3851, 2.1734],
  barceloneta: [41.3784, 2.1925],
  sagrada: [41.4036, 2.1744],
  guell: [41.4145, 2.1527],
  cathedral: [41.384, 2.1762],
  schiphol: [52.3105, 4.7683],
};
const SEMANTIC = { home: 'HOME', work: 'WORK' };

const OFFSET_MIN = 120; // CEST for the whole sample period
const MIN = 60000;

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

const iso = (ms) => new Date(ms + OFFSET_MIN * MIN).toISOString().replace('Z', '+02:00');
const fmt = ([lat, lng]) => `${lat.toFixed(7)}°, ${lng.toFixed(7)}°`;
const local = (y, m, d, hh, mm = 0) => Date.UTC(y, m - 1, d, hh, mm) - OFFSET_MIN * MIN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function haversine([lat1, lng1], [lat2, lng2]) {
  const R = 6371008.8, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const cache = new Map();
async function route(profile, keys) {
  const key = `${profile}:${keys.join('>')}`;
  if (cache.has(key)) return cache.get(key);
  const coords = keys.map((k) => `${P[k][1]},${P[k][0]}`).join(';');
  const url = `https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  await sleep(1100);
  const res = await fetch(url, { headers: { 'User-Agent': 'timeline-atlas-sample-generator' } });
  const json = await res.json();
  if (json.code !== 'Ok') throw new Error(`${key}: ${json.code}`);
  const r = json.routes[0];
  const out = { coords: r.geometry.coordinates.map(([lng, lat]) => [lat, lng]), distance: r.distance, duration: r.duration };
  cache.set(key, out);
  process.stdout.write('.');
  return out;
}

const segments = [];
let t = 0;
let here = 'home';

function stay(until) {
  if (until <= t) return;
  const cand = { placeId: `sample-${here}`, semanticType: SEMANTIC[here] ?? 'UNKNOWN', probability: 0.9, placeLocation: { latLng: fmt(P[here]) } };
  segments.push({
    startTime: iso(t),
    endTime: iso(until),
    startTimeTimezoneUtcOffsetMinutes: OFFSET_MIN,
    endTimeTimezoneUtcOffsetMinutes: OFFSET_MIN,
    visit: { hierarchyLevel: 0, probability: 0.85, topCandidate: cand },
  });
  t = until;
}

const PROFILE = { WALKING: 'foot', CYCLING: 'bike', IN_PASSENGER_VEHICLE: 'car', IN_TRAIN: 'car', IN_SUBWAY: 'car', IN_BUS: 'car' };
const SPEED = { IN_TRAIN: 0.55, IN_SUBWAY: 0.8, IN_BUS: 1.2 };

async function go(type, ...via) {
  const r = await route(PROFILE[type], [here, ...via]);
  const duration = r.duration * 1000 * (SPEED[type] ?? 1) * (0.9 + rnd() * 0.25);
  const path = [];
  let cum = 0;
  let last = null;
  for (let i = 0; i < r.coords.length; i++) {
    if (i) cum += haversine(r.coords[i - 1], r.coords[i]);
    const isLast = i === r.coords.length - 1;
    if (last && !isLast && haversine(last, r.coords[i]) < 35) continue;
    last = r.coords[i];
    const jitter = () => (rnd() - 0.5) * 0.00006;
    path.push({ point: fmt([r.coords[i][0] + jitter(), r.coords[i][1] + jitter()]), time: iso(t + duration * (cum / r.distance)) });
  }
  const to = via[via.length - 1];
  segments.push({
    startTime: iso(t),
    endTime: iso(t + duration),
    startTimeTimezoneUtcOffsetMinutes: OFFSET_MIN,
    endTimeTimezoneUtcOffsetMinutes: OFFSET_MIN,
    activity: {
      start: { latLng: fmt(P[here]) },
      end: { latLng: fmt(P[to]) },
      distanceMeters: Math.round(r.distance),
      probability: 0.95,
      topCandidate: { type, probability: 0.9 },
    },
  });
  segments.push({ startTime: iso(t), endTime: iso(t + duration), timelinePath: path });
  t += duration;
  here = to;
}

function fly(to, minutes) {
  const d = haversine(P[here], P[to]);
  segments.push({
    startTime: iso(t),
    endTime: iso(t + minutes * MIN),
    activity: {
      start: { latLng: fmt(P[here]) },
      end: { latLng: fmt(P[to]) },
      distanceMeters: Math.round(d),
      probability: 0.99,
      topCandidate: { type: 'FLYING', probability: 0.95 },
    },
  });
  t += minutes * MIN;
  here = to;
}

const at = (date, hh, mm = 0) => local(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hh, mm);
const jitterMin = (n) => Math.round(rnd() * n) * MIN;

async function roadTrip() {
  // Fri 10 May → Fri 17 May 2024
  t = local(2024, 5, 10, 8, 40);
  await go('IN_PASSENGER_VEHICLE', 'rotterdam');
  stay(t + 110 * MIN);
  await go('IN_PASSENGER_VEHICLE', 'antwerp');
  stay(t + 120 * MIN);
  await go('IN_PASSENGER_VEHICLE', 'bruHotel');
  stay(local(2024, 5, 10, 19, 30));
  await go('WALKING', 'grandPlace');
  stay(t + 100 * MIN);
  await go('WALKING', 'bruHotel');

  stay(local(2024, 5, 11, 10, 0));
  await go('WALKING', 'mannekenPis', 'montDesArts');
  stay(t + 60 * MIN);
  await go('WALKING', 'bruHotel');
  stay(local(2024, 5, 11, 14, 30));
  await go('IN_PASSENGER_VEHICLE', 'atomium');
  stay(t + 120 * MIN);
  await go('IN_PASSENGER_VEHICLE', 'bruHotel');

  stay(local(2024, 5, 12, 10, 0));
  await go('IN_PASSENGER_VEHICLE', 'parHotel');
  stay(local(2024, 5, 12, 19, 0));
  await go('WALKING', 'notreDame');
  stay(t + 75 * MIN);
  await go('WALKING', 'parHotel');

  stay(local(2024, 5, 13, 9, 30));
  await go('WALKING', 'eiffel');
  stay(t + 130 * MIN);
  await go('WALKING', 'arc');
  stay(t + 40 * MIN);
  await go('IN_SUBWAY', 'parHotel');

  stay(local(2024, 5, 14, 10, 0));
  await go('WALKING', 'sacreCoeur');
  stay(t + 140 * MIN);
  await go('WALKING', 'parHotel');

  stay(local(2024, 5, 15, 7, 45));
  await go('IN_PASSENGER_VEHICLE', 'cdg');
  stay(t + 110 * MIN);
  fly('bcnAirport', 105);
  stay(t + 35 * MIN);
  await go('IN_PASSENGER_VEHICLE', 'bcnHotel');
  stay(local(2024, 5, 15, 18, 30));
  await go('WALKING', 'barceloneta');
  stay(t + 120 * MIN);
  await go('WALKING', 'bcnHotel');

  stay(local(2024, 5, 16, 9, 30));
  await go('WALKING', 'sagrada');
  stay(t + 120 * MIN);
  await go('WALKING', 'guell');
  stay(t + 130 * MIN);
  await go('IN_BUS', 'bcnHotel');

  stay(local(2024, 5, 17, 10, 0));
  await go('WALKING', 'cathedral');
  stay(t + 60 * MIN);
  await go('WALKING', 'bcnHotel');
  stay(local(2024, 5, 17, 14, 30));
  await go('IN_PASSENGER_VEHICLE', 'bcnAirport');
  stay(t + 100 * MIN);
  fly('schiphol', 135);
  stay(t + 25 * MIN);
  await go('IN_TRAIN', 'centraal');
  await go('WALKING', 'home');
}

async function dayTrip(date, station, sight) {
  stay(at(date, 10, 0) + jitterMin(30));
  await go('WALKING', 'centraal');
  stay(t + (8 + rnd() * 6) * MIN);
  await go('IN_TRAIN', station);
  await go('WALKING', sight);
  stay(t + (150 + rnd() * 60) * MIN);
  await go('WALKING', station);
  stay(t + 10 * MIN);
  await go('IN_TRAIN', 'centraal');
  await go('WALKING', 'home');
}

async function main() {
  const start = new Date(Date.UTC(2024, 3, 1));
  const end = new Date(Date.UTC(2024, 6, 31));
  t = local(2024, 3, 31, 20, 0);
  here = 'home';
  let saturdays = 0;

  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86400000)) {
    const dow = d.getUTCDay();
    const day = d.getUTCDate();
    const month = d.getUTCMonth() + 1;
    if (month === 5 && day >= 10 && day <= 17) {
      if (day === 10) {
        stay(local(2024, 5, 10, 8, 40));
        await roadTrip();
      }
      continue;
    }

    if (dow >= 1 && dow <= 5) {
      stay(at(d, 8, 10) + jitterMin(35));
      if (day % 2) await go('CYCLING', 'work');
      else await go('CYCLING', 'park', 'work');
      stay(at(d, 17, 20) + jitterMin(70));
      if (day % 3 === 0) {
        await go('CYCLING', 'cafe');
        stay(t + (40 + rnd() * 40) * MIN);
        await go('CYCLING', 'home');
      } else {
        await go('CYCLING', 'home');
      }
      if (dow === 2) {
        stay(at(d, 19, 40) + jitterMin(20));
        await go('WALKING', 'park');
        stay(t + 25 * MIN);
        await go('WALKING', 'home');
      }
    } else if (dow === 6) {
      saturdays++;
      if (saturdays % 4 === 1) await dayTrip(d, 'haarlemStation', 'haarlemMarkt');
      else if (saturdays % 4 === 3) await dayTrip(d, 'utrechtCentraal', 'utrechtDom');
      else {
        stay(at(d, 11, 0) + jitterMin(40));
        await go('WALKING', 'museum');
        stay(t + (100 + rnd() * 40) * MIN);
        await go('WALKING', 'cafe');
        stay(t + (50 + rnd() * 30) * MIN);
        await go('WALKING', 'home');
      }
    } else {
      stay(at(d, 13, 0) + jitterMin(60));
      await go('WALKING', 'park');
      stay(t + (70 + rnd() * 50) * MIN);
      await go('WALKING', 'home');
    }
  }
  stay(local(2024, 8, 1, 8, 0));

  const out = fileURLToPath(new URL('../public/sample-timeline.json', import.meta.url));
  writeFileSync(out, JSON.stringify({ semanticSegments: segments, rawSignals: [], userLocationProfile: {} }));
  console.log(`\nWrote ${segments.length} segments (${cache.size} unique routes) to ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
