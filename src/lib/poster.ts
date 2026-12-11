import type { Activity } from '../types';
import { ACCENT, ACTIVITY_COLOR, ACTIVITY_LABEL, type Theme } from './activities';
import type { ActivityTotals, CityStat, CountryStat, DayRange } from './aggregate';
import { dayToMs, flag, formatDistance, formatMonth, formatNumber } from './format';

export type PosterFormat = 'post' | 'story';

/** Sizes in layout units; the PNG is POSTER_SCALE times larger (1080 × 1350 and 1080 × 1920). */
export const POSTER_FORMATS: Record<PosterFormat, { label: string; ratio: string; width: number; height: number }> = {
  post: { label: 'Post', ratio: '4:5', width: 540, height: 675 },
  story: { label: 'Story', ratio: '9:16', width: 540, height: 960 },
};

export const POSTER_SCALE = 2;

/**
 * The poster map never zooms in past this, so it shows where someone has been without showing
 * the streets around their home (visited places only appear from zoom 8.5 and are left out anyway).
 */
export const POSTER_MAX_ZOOM = 8;

export const POSTER_ATTRIBUTION = '© OpenStreetMap contributors · OpenFreeMap';

const LIST_ROWS = 5;

export interface PosterStat {
  value: string;
  label: string;
}

export interface PosterCity {
  name: string;
  country: string;
  days: number;
}

export interface PosterMode {
  activity: Activity;
  distance: number;
}

export interface PosterContent {
  title: string;
  subtitle: string;
  stats: PosterStat[];
  cities: PosterCity[];
  modes: PosterMode[];
}

/** The figures the sidebar shows for the current date range and filters. */
export interface PosterInput {
  range: DayRange;
  cities: CityStat[];
  countries: CountryStat[];
  daysTracked: number;
  totals: ActivityTotals;
  /** Travel modes switched on; the others are left off the map and the poster. */
  activities: readonly Activity[];
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const yearOf = (day: number) => new Date(dayToMs(day)).getFullYear();

export function defaultPosterTitle(range: DayRange): string {
  const from = yearOf(range.from);
  const to = yearOf(range.to);
  return from === to ? `My travels in ${from}` : `My travels ${from}–${to}`;
}

export function posterSubtitle(range: DayRange): string {
  const from = formatMonth(dayToMs(range.from));
  const to = formatMonth(dayToMs(range.to));
  return from === to ? from : `${from} – ${to}`;
}

export function buildPosterContent(input: PosterInput, title: string): PosterContent {
  const modes = input.activities
    .map((activity) => ({ activity, distance: input.totals[activity].distance }))
    .filter((m) => m.distance > 0)
    .sort((a, b) => b.distance - a.distance);
  const distance = modes.reduce((sum, m) => sum + m.distance, 0);
  const dist = formatDistance(distance);
  const split = dist.lastIndexOf(' ');

  return {
    title: title.trim() || defaultPosterTitle(input.range),
    subtitle: posterSubtitle(input.range),
    stats: [
      { value: formatNumber(input.cities.length), label: plural(input.cities.length, 'city', 'cities') },
      { value: formatNumber(input.countries.length), label: plural(input.countries.length, 'country', 'countries') },
      { value: formatNumber(input.daysTracked), label: plural(input.daysTracked, 'day', 'days') },
      { value: dist.slice(0, split), label: dist.endsWith(' km') ? 'km travelled' : 'metres travelled' },
    ],
    cities: input.cities.slice(0, LIST_ROWS).map((c) => ({ name: c.name, country: c.country, days: c.days })),
    modes: modes.slice(0, LIST_ROWS),
  };
}

/** Text that goes along with the image when it is shared. */
export function posterShareText(content: PosterContent): string {
  const stats = content.stats.map((s) => `${s.value} ${s.label}`).join(' · ');
  return `${content.title} (${content.subtitle}): ${stats}. Made with Timeline Atlas.`;
}

export function posterFilename(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'timeline-atlas-poster'}.png`;
}

/** [west, south, east, north] around the given cities, or null when there are none. */
export function citiesBounds(cities: readonly { lng: number; lat: number }[]): [number, number, number, number] | null {
  if (!cities.length) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const c of cities) {
    w = Math.min(w, c.lng);
    e = Math.max(e, c.lng);
    s = Math.min(s, c.lat);
    n = Math.max(n, c.lat);
  }
  return [w, s, e, n];
}

/* ------------------------------ layout ------------------------------ */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PosterLayout {
  width: number;
  height: number;
  margin: number;
  map: Rect;
  stats: Rect;
  /** Two columns, top cities and travel modes; zero height when both are empty. */
  lists: Rect;
  listRows: number;
  rowHeight: number;
  /** Baseline of the footer text. */
  footerY: number;
}

/** Positions are in layout units. Everything below the header is fixed and the map takes the rest. */
export function posterLayout(format: PosterFormat, content: Pick<PosterContent, 'cities' | 'modes'>): PosterLayout {
  const { width, height } = POSTER_FORMATS[format];
  const margin = 24;
  const inner = width - margin * 2;
  const rowHeight = 24;
  const listRows = Math.min(LIST_ROWS, Math.max(content.cities.length, content.modes.length));
  const footerY = height - 20;

  const listsH = listRows ? 20 + listRows * rowHeight : 0;
  const listsY = height - 42 - listsH;
  const statsH = 58;
  const statsY = listsY - (listRows ? 18 : 0) - statsH;
  const mapY = 102;
  const mapH = statsY - 14 - mapY;

  return {
    width,
    height,
    margin,
    map: { x: margin, y: mapY, w: inner, h: mapH },
    stats: { x: margin, y: statsY, w: inner, h: statsH },
    lists: { x: margin, y: listsY, w: inner, h: listsH },
    listRows,
    rowHeight,
    footerY,
  };
}

/* ------------------------------ drawing ------------------------------ */

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const COLORS: Record<Theme, Record<'bg' | 'text' | 'muted' | 'faint' | 'panel' | 'track' | 'border', string>> = {
  light: {
    bg: '#f7f7fb',
    text: '#0f172a',
    muted: '#64748b',
    faint: '#94a3b8',
    panel: 'rgba(15, 23, 42, 0.05)',
    track: 'rgba(15, 23, 42, 0.07)',
    border: 'rgba(15, 23, 42, 0.1)',
  },
  dark: {
    bg: '#0e1116',
    text: '#e5e7eb',
    muted: '#9ca3af',
    faint: '#6b7280',
    panel: 'rgba(255, 255, 255, 0.055)',
    track: 'rgba(255, 255, 255, 0.08)',
    border: 'rgba(255, 255, 255, 0.1)',
  },
};

type Ctx = CanvasRenderingContext2D;

function font(ctx: Ctx, weight: number, size: number, spacing = 0) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  // Not in every browser yet; where missing, the text is simply set without tracking.
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
}

/** Shortens `text` with an ellipsis until it fits in `max`. */
function fit(ctx: Ctx, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(chars.slice(0, mid).join('').trimEnd() + '…').width <= max) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join('').trimEnd() + '…';
}

function roundedRect(ctx: Ctx, r: Rect, radius: number) {
  const rad = Math.min(radius, r.w / 2, r.h / 2);
  ctx.beginPath();
  ctx.moveTo(r.x + rad, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad);
  ctx.closePath();
}

/** The app's map-pin mark, about 12 × 16 units, with its tip at (x, y + 8). */
function drawPin(ctx: Ctx, x: number, y: number, color: string, hole: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y - 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 4.7, y + 1.8);
  ctx.lineTo(x, y + 8);
  ctx.lineTo(x + 4.7, y + 1.8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = hole;
  ctx.beginPath();
  ctx.arc(x, y - 2, 2.4, 0, Math.PI * 2);
  ctx.fill();
}

function drawBar(ctx: Ctx, x: number, y: number, w: number, share: number, color: string, track: string, alpha = 1) {
  ctx.fillStyle = track;
  roundedRect(ctx, { x, y, w, h: 3 }, 1.5);
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  roundedRect(ctx, { x, y, w: Math.max(3, w * Math.min(1, share)), h: 3 }, 1.5);
  ctx.fill();
  ctx.globalAlpha = 1;
}

/**
 * Draws the poster into `canvas`, resizing it to the format. `map` is an image of exactly the
 * layout's map rectangle at POSTER_SCALE; while it is null a plain panel is drawn instead.
 */
export function drawPoster(
  canvas: HTMLCanvasElement,
  map: CanvasImageSource | null,
  content: PosterContent,
  format: PosterFormat,
  theme: Theme,
) {
  const L = posterLayout(format, content);
  const c = COLORS[theme];
  const accent = ACCENT[theme];
  canvas.width = L.width * POSTER_SCALE;
  canvas.height = L.height * POSTER_SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(POSTER_SCALE, 0, 0, POSTER_SCALE, 0, 0);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const inner = L.width - L.margin * 2;
  const right = L.width - L.margin;

  // Background, with a faint glow of the accent colour in the top corner.
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, L.width, L.height);
  const glow = ctx.createRadialGradient(L.width, 0, 0, L.width, 0, L.width * 0.95);
  glow.addColorStop(0, accent);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.globalAlpha = theme === 'dark' ? 0.16 : 0.1;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, L.width, L.height);
  ctx.globalAlpha = 1;

  // Header.
  drawPin(ctx, L.margin + 6, 28, accent, c.bg);
  font(ctx, 700, 10.5, 1.6);
  ctx.fillStyle = c.muted;
  ctx.fillText('TIMELINE ATLAS', L.margin + 18, 34);

  let size = 28;
  font(ctx, 800, size, -0.4);
  while (size > 20 && ctx.measureText(content.title).width > inner) font(ctx, 800, --size, -0.4);
  ctx.fillStyle = c.text;
  ctx.fillText(fit(ctx, content.title, inner), L.margin, 68);

  font(ctx, 500, 13);
  ctx.fillStyle = c.muted;
  ctx.fillText(fit(ctx, content.subtitle, inner), L.margin, 89);

  // Map.
  ctx.save();
  roundedRect(ctx, L.map, 16);
  ctx.clip();
  ctx.fillStyle = c.panel;
  ctx.fillRect(L.map.x, L.map.y, L.map.w, L.map.h);
  if (map) ctx.drawImage(map, L.map.x, L.map.y, L.map.w, L.map.h);
  ctx.restore();
  roundedRect(ctx, L.map, 16);
  ctx.strokeStyle = c.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Stats.
  const gap = 8;
  const boxW = (L.stats.w - gap * (content.stats.length - 1)) / content.stats.length;
  content.stats.forEach((s, i) => {
    const box = { x: L.stats.x + i * (boxW + gap), y: L.stats.y, w: boxW, h: L.stats.h };
    ctx.fillStyle = c.panel;
    roundedRect(ctx, box, 12);
    ctx.fill();
    font(ctx, 700, 22, -0.4);
    ctx.fillStyle = c.text;
    ctx.fillText(fit(ctx, s.value, box.w - 22), box.x + 11, box.y + 30);
    font(ctx, 500, 11);
    ctx.fillStyle = c.muted;
    ctx.fillText(fit(ctx, s.label, box.w - 22), box.x + 11, box.y + 47);
  });

  // Top cities and travel modes.
  if (L.listRows) {
    const colGap = 24;
    const colW = (inner - colGap) / 2;
    const leftX = L.lists.x;
    const rightX = L.lists.x + colW + colGap;
    const heading = (text: string, x: number) => {
      font(ctx, 700, 10, 1.3);
      ctx.fillStyle = c.muted;
      ctx.fillText(text, x, L.lists.y + 9);
    };
    const rowY = (i: number) => L.lists.y + 20 + i * L.rowHeight;

    if (content.cities.length) {
      heading('TOP CITIES', leftX);
      const maxDays = content.cities[0].days || 1;
      content.cities.forEach((city, i) => {
        const y = rowY(i);
        font(ctx, 500, 11);
        ctx.fillStyle = c.faint;
        ctx.textAlign = 'right';
        ctx.fillText(String(i + 1), leftX + 10, y + 13);
        const days = `${formatNumber(city.days)} ${plural(city.days, 'day', 'days')}`;
        font(ctx, 600, 12);
        ctx.fillStyle = c.muted;
        ctx.fillText(days, leftX + colW, y + 13);
        const daysW = ctx.measureText(days).width;
        ctx.textAlign = 'left';
        font(ctx, 600, 13);
        ctx.fillStyle = c.text;
        const name = `${flag(city.country)} ${city.name}`.trim();
        ctx.fillText(fit(ctx, name, colW - 20 - daysW - 8), leftX + 18, y + 13);
        drawBar(ctx, leftX + 18, y + 18, colW - 18, city.days / maxDays, accent, c.track, 0.75);
      });
    }

    if (content.modes.length) {
      heading('HOW I GOT AROUND', rightX);
      const total = content.modes.reduce((sum, m) => sum + m.distance, 0) || 1;
      const colors = ACTIVITY_COLOR[theme];
      content.modes.forEach((m, i) => {
        const y = rowY(i);
        ctx.fillStyle = colors[m.activity];
        roundedRect(ctx, { x: rightX, y: y + 4, w: 10, h: 10 }, 3);
        ctx.fill();
        const dist = formatDistance(m.distance);
        font(ctx, 600, 12);
        ctx.fillStyle = c.muted;
        ctx.textAlign = 'right';
        ctx.fillText(dist, rightX + colW, y + 13);
        const distW = ctx.measureText(dist).width;
        ctx.textAlign = 'left';
        font(ctx, 600, 13);
        ctx.fillStyle = c.text;
        ctx.fillText(fit(ctx, ACTIVITY_LABEL[m.activity], colW - 18 - distW - 8), rightX + 18, y + 13);
        drawBar(ctx, rightX + 18, y + 18, colW - 18, m.distance / total, colors[m.activity], c.track);
      });
    }
  }

  // Footer.
  font(ctx, 600, 10.5);
  ctx.fillStyle = c.muted;
  ctx.fillText('Made with Timeline Atlas', L.margin, L.footerY);
  font(ctx, 400, 9.5);
  ctx.fillStyle = c.faint;
  ctx.textAlign = 'right';
  ctx.fillText(POSTER_ATTRIBUTION, right, L.footerY);
  ctx.textAlign = 'left';
}
