const R = 6371008.8;
const RAD = Math.PI / 180;

/** Great-circle distance in metres. */
export function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLng = (lng2 - lng1) * RAD;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Douglas–Peucker simplification on [lng, lat] coordinates with a tolerance in metres.
 * Returns the indices of points to keep (always includes the first and last).
 */
export function simplifyIndices(coords: [number, number][], toleranceM: number): number[] {
  const n = coords.length;
  if (n <= 2) return coords.map((_, i) => i);

  // Project to a local equirectangular plane in metres; fine at track scale.
  const lat0 = coords[0][1] * RAD;
  const kx = Math.cos(lat0) * R * RAD;
  const ky = R * RAD;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = coords[i][0] * kx;
    ys[i] = coords[i][1] * ky;
  }

  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const tol2 = toleranceM * toleranceM;
  const stack: number[] = [0, n - 1];
  while (stack.length) {
    const last = stack.pop()!;
    const first = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    const ax = xs[first], ay = ys[first];
    const dx = xs[last] - ax, dy = ys[last] - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = first + 1; i < last; i++) {
      let px = xs[i] - ax, py = ys[i] - ay;
      if (len2 > 0) {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        px -= t * dx;
        py -= t * dy;
      }
      const d = px * px + py * py;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > tol2) {
      keep[idx] = 1;
      stack.push(first, idx, idx, last);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/**
 * Points along the great circle between two [lat, lng] positions, as [lng, lat].
 * Longitudes are unwrapped so the line crosses the antimeridian cleanly.
 */
export function greatCircle(
  from: [number, number],
  to: [number, number],
  segments = 48,
): [number, number][] {
  const [lat1, lng1] = [from[0] * RAD, from[1] * RAD];
  const [lat2, lng2] = [to[0] * RAD, to[1] * RAD];
  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2,
      ),
    );
  if (d === 0 || !Number.isFinite(d)) return [[from[1], from[0]], [to[1], to[0]]];
  const out: [number, number][] = [];
  let prevLng: number | null = null;
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) / RAD;
    let lng = Math.atan2(y, x) / RAD;
    if (prevLng !== null) {
      while (lng - prevLng > 180) lng -= 360;
      while (lng - prevLng < -180) lng += 360;
    }
    prevLng = lng;
    out.push([lng, lat]);
  }
  return out;
}

/** Local calendar day number (days since epoch in the browser's time zone). */
export function localDay(t: number): number {
  return Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
}

export function round5(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}
