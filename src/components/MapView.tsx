import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import {
  LngLat,
  Map as MLMap,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
  type LngLatBoundsLike,
  type MapGeoJSONFeature,
} from 'maplibre-gl';
import type { ExpressionSpecification, FilterSpecification } from '@maplibre/maplibre-gl-style-spec';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 locates its worker relative to its own module, which breaks once Vite bundles it.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { FeatureCollection } from 'geojson';
import { ACCENT, ACTIVITY_COLOR, ACTIVITY_LABEL, HOME_COLOR, WORK_COLOR, type Theme } from '../lib/activities';
import { countryName, dayToMs, flag, formatDate, formatDateTime, formatDistance, formatDuration } from '../lib/format';
import { ACTIVITIES, type Activity } from '../types';

setWorkerUrl(maplibreWorkerUrl);

const STYLE_URL: Record<Theme, string> = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

/** Below this zoom the map is a "city view"; above it, a "street view". */
export const STREET_ZOOM = 10;

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

const PATH_LAYERS = ['paths', 'paths-approx', 'flights'] as const;

export type MapMode = 'city' | 'street';

export interface MapViewHandle {
  flyTo(lng: number, lat: number, zoom?: number): void;
  fitBounds(bounds: [number, number, number, number]): void;
}

export interface LayerToggles {
  cities: boolean;
  places: boolean;
  paths: boolean;
  globe: boolean;
}

interface Props {
  ref?: Ref<MapViewHandle>;
  theme: Theme;
  pathsUrl: string | null;
  cities: FeatureCollection;
  places: FeatureCollection;
  /** [from, to) in epoch ms; null shows everything. */
  timeFilter: [number, number] | null;
  activities: Activity[];
  layers: LayerToggles;
  padding: { top: number; right: number; bottom: number; left: number };
  onModeChange?: (mode: MapMode) => void;
}

const palette = (theme: Theme) => ({
  bg: theme === 'dark' ? '#0e1116' : '#ffffff',
  text: theme === 'dark' ? '#ede9fe' : '#3b0764',
  placeText: theme === 'dark' ? '#e2e8f0' : '#1e293b',
  accent: ACCENT[theme],
});

function activityColor(theme: Theme): ExpressionSpecification {
  const colors = ACTIVITY_COLOR[theme];
  return ['match', ['get', 'a'], ...ACTIVITIES.flatMap((a) => [a, colors[a]]), colors.other] as unknown as ExpressionSpecification;
}

const LINE_WIDTH: ExpressionSpecification = [
  'interpolate', ['exponential', 1.6], ['zoom'],
  3, 0.7, 9, 1.4, 12, 2.6, 15, 4.5, 18, 9,
];
const CASING_WIDTH: ExpressionSpecification = [
  'interpolate', ['exponential', 1.6], ['zoom'],
  11, 2.5, 12, 4.6, 15, 7.5, 18, 13,
];

function pathFilter(p: Props, kind: 'solid' | 'approx' | 'flight' | 'any'): FilterSpecification {
  const parts: ExpressionSpecification[] = [];
  if (kind === 'flight') parts.push(['==', ['get', 'f'], 1]);
  else if (kind === 'approx') parts.push(['all', ['==', ['get', 'x'], 1], ['!', ['has', 'f']]] as ExpressionSpecification);
  else if (kind === 'solid') parts.push(['!', ['has', 'x']]);
  if (p.timeFilter) {
    parts.push(['>=', ['get', 't1'], p.timeFilter[0]]);
    parts.push(['<', ['get', 't0'], p.timeFilter[1]]);
  }
  parts.push(['in', ['get', 'a'], ['literal', p.activities]]);
  return ['all', ...parts] as FilterSpecification;
}

function addOverlay(map: MLMap, p: Props) {
  const c = palette(p.theme);
  // Routes go above road names (whose halos would otherwise cut gaps into them) but below place labels.
  const firstSymbol = map
    .getStyle()
    .layers?.find((l) => l.type === 'symbol' && ['place', 'aerodrome_label', 'poi'].includes(String(l['source-layer'])))?.id;

  map.addSource('paths', { type: 'geojson', data: p.pathsUrl ?? EMPTY, tolerance: 0.3 });
  map.addSource('cities', { type: 'geojson', data: p.cities });
  map.addSource('places', { type: 'geojson', data: p.places });

  map.addLayer(
    {
      id: 'paths-casing',
      type: 'line',
      source: 'paths',
      minzoom: 11,
      filter: pathFilter(p, 'solid'),
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': c.bg,
        'line-width': CASING_WIDTH,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 13, 0.85],
      },
    },
    firstSymbol,
  );
  map.addLayer(
    {
      id: 'paths',
      type: 'line',
      source: 'paths',
      filter: pathFilter(p, 'solid'),
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': activityColor(p.theme),
        'line-width': LINE_WIDTH,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.3, 7, 0.5, STREET_ZOOM, 0.85, 13, 0.95],
      },
    },
    firstSymbol,
  );
  map.addLayer(
    {
      id: 'paths-approx',
      type: 'line',
      source: 'paths',
      filter: pathFilter(p, 'approx'),
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': activityColor(p.theme),
        'line-width': LINE_WIDTH,
        'line-dasharray': [1.5, 2],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.3, STREET_ZOOM, 0.6],
      },
    },
    firstSymbol,
  );
  map.addLayer({
    id: 'flights',
    type: 'line',
    source: 'paths',
    filter: pathFilter(p, 'flight'),
    paint: {
      'line-color': ACTIVITY_COLOR[p.theme].flying,
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1, 6, 1.6, 12, 2],
      'line-dasharray': [3, 2],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 1, 0.75, 8, 0.45, 12, 0.15],
    },
  });
  map.addLayer({
    id: 'paths-hover',
    type: 'line',
    source: 'paths',
    filter: ['==', ['get', 'i'], -1],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': activityColor(p.theme),
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 3, 3, 12, 5.5, 18, 13],
      'line-opacity': 1,
    },
  });

  map.addLayer({
    id: 'places-circle',
    type: 'circle',
    source: 'places',
    minzoom: 8.5,
    layout: { 'circle-sort-key': ['get', 'count'] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.55, ['get', 'r']], 14, ['get', 'r'], 18, ['*', 1.6, ['get', 'r']]],
      'circle-color': ['match', ['get', 'kind'], 'home', HOME_COLOR[p.theme], 'work', WORK_COLOR[p.theme], c.accent],
      'circle-stroke-color': c.bg,
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 14, 1.8],
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 0, 10.5, 0.95],
      'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 0, 10.5, 1],
    },
  });
  map.addLayer({
    id: 'places-label',
    type: 'symbol',
    source: 'places',
    minzoom: 13,
    filter: ['!=', ['get', 'name'], ''],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11.5,
      'text-anchor': 'top',
      'text-offset': [0, 0.8],
      'text-max-width': 9,
      'symbol-sort-key': ['-', 0, ['get', 'count']],
    },
    paint: {
      'text-color': c.placeText,
      'text-halo-color': c.bg,
      'text-halo-width': 1.5,
    },
  });

  const cityFade = (from: number | ExpressionSpecification): ExpressionSpecification =>
    ['interpolate', ['linear'], ['zoom'], STREET_ZOOM - 1.5, from, STREET_ZOOM + 0.5, 0] as ExpressionSpecification;
  map.addLayer({
    id: 'cities-circle',
    type: 'circle',
    source: 'cities',
    maxzoom: STREET_ZOOM + 0.5,
    layout: { 'circle-sort-key': ['-', 0, ['get', 'r']] },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, ['*', 0.6, ['get', 'r']], 6, ['get', 'r'], 10, ['*', 1.35, ['get', 'r']]],
      'circle-color': c.accent,
      'circle-opacity': cityFade(['case', ['==', ['get', 'passing'], 1], 0.08, 0.45]),
      'circle-stroke-color': c.accent,
      'circle-stroke-width': 1.4,
      'circle-stroke-opacity': cityFade(['case', ['==', ['get', 'passing'], 1], 0.55, 0.95]),
    },
  });
  map.addLayer({
    id: 'cities-label-minor',
    type: 'symbol',
    source: 'cities',
    minzoom: 6.5,
    maxzoom: STREET_ZOOM + 0.5,
    filter: ['==', ['get', 'passing'], 1],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Italic'],
      'text-size': 11,
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 0.6,
      'text-padding': 4,
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: {
      'text-color': c.text,
      'text-halo-color': c.bg,
      'text-halo-width': 1.4,
      'text-opacity': cityFade(0.6),
    },
  });
  map.addLayer({
    id: 'cities-label',
    type: 'symbol',
    source: 'cities',
    maxzoom: STREET_ZOOM + 0.5,
    filter: ['==', ['get', 'passing'], 0],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 2, ['case', ['<', ['get', 'rank'], 8], 12, 10.5], 9, 14],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': ['+', 0.45, ['/', ['get', 'r'], 13]],
      'text-justify': 'auto',
      'text-padding': 4,
      'text-max-width': 9,
      'symbol-sort-key': ['get', 'rank'],
    },
    paint: {
      'text-color': c.text,
      'text-halo-color': c.bg,
      'text-halo-width': 1.6,
      'text-opacity': cityFade(1),
    },
  });

  applyVisibility(map, p);
  map.setProjection({ type: p.layers.globe ? 'globe' : 'mercator' });
}

function applyFilters(map: MLMap, p: Props) {
  if (!map.getLayer('paths')) return;
  map.setFilter('paths', pathFilter(p, 'solid'));
  map.setFilter('paths-casing', pathFilter(p, 'solid'));
  map.setFilter('paths-approx', pathFilter(p, 'approx'));
  map.setFilter('flights', pathFilter(p, 'flight'));
}

function applyVisibility(map: MLMap, p: Props) {
  const set = (id: string, on: boolean) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  for (const id of ['paths-casing', 'paths', 'paths-approx', 'flights', 'paths-hover']) set(id, p.layers.paths);
  for (const id of ['cities-circle', 'cities-label', 'cities-label-minor']) set(id, p.layers.cities);
  for (const id of ['places-circle', 'places-label']) set(id, p.layers.places);
}

/* ---------------------------- popups ---------------------------- */

function el(tag: string, className?: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function row(parent: HTMLElement, label: string, value: string) {
  const r = el('div', 'pop-row');
  r.append(el('span', 'pop-k', label), el('span', 'pop-v', value));
  parent.append(r);
}

function cityPopup(f: MapGeoJSONFeature, onZoom: () => void): HTMLElement {
  const p = f.properties as Record<string, number | string>;
  const root = el('div', 'pop');
  root.append(el('div', 'pop-title', `${flag(String(p.country))} ${p.name}`));
  root.append(el('div', 'pop-sub', countryName(String(p.country))));
  row(root, 'Days here', String(p.days));
  row(root, 'Time spent', formatDuration(Number(p.hours)));
  if (Number(p.visits)) row(root, 'Places visited', String(p.visits));
  row(root, 'First seen', formatDate(dayToMs(Number(p.firstDay))));
  row(root, 'Last seen', formatDate(dayToMs(Number(p.lastDay))));
  const btn = el('button', 'pop-btn', 'Zoom to streets →') as HTMLButtonElement;
  btn.onclick = onZoom;
  root.append(btn);
  return root;
}

function placePopup(f: MapGeoJSONFeature): HTMLElement {
  const p = f.properties as Record<string, number | string>;
  const root = el('div', 'pop');
  const kind = String(p.kind);
  const title = String(p.name || '') || (kind === 'home' ? 'Home' : kind === 'work' ? 'Work' : 'Visited place');
  root.append(el('div', 'pop-title', title));
  const sub = [p.address, p.type && p.type !== 'UNKNOWN' ? String(p.type).replace(/^INFERRED_/, '').toLowerCase() : '', p.city]
    .filter(Boolean)
    .join(' · ');
  if (sub) root.append(el('div', 'pop-sub', sub));
  row(root, 'Visits', String(p.count));
  row(root, 'Time spent', formatDuration(Number(p.hours)));
  row(root, 'Last visit', formatDate(Number(p.last)));
  return root;
}

function pathPopup(f: MapGeoJSONFeature): HTMLElement {
  const p = f.properties as Record<string, number | string>;
  const a = String(p.a) as Activity;
  const root = el('div', 'pop');
  const title = el('div', 'pop-title');
  const dot = el('span', `pop-dot act-${a}`);
  title.append(dot, document.createTextNode(ACTIVITY_LABEL[a] ?? a));
  root.append(title);
  root.append(el('div', 'pop-sub', formatDateTime(Number(p.t0))));
  row(root, 'Distance', formatDistance(Number(p.d)));
  row(root, 'Duration', formatDuration((Number(p.t1) - Number(p.t0)) / 3.6e6));
  if (p.x) root.append(el('div', 'pop-note', p.f ? 'Drawn as a great-circle arc' : 'Approximate route (no GPS detail)'));
  return root;
}

/* ---------------------------- component ---------------------------- */

export function MapView(props: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const themeRef = useRef(props.theme);
  const modeRef = useRef<MapMode | null>(null);

  useImperativeHandle(props.ref, () => ({
    flyTo(lng, lat, zoom = 12) {
      mapRef.current?.flyTo({ center: [lng, lat], zoom, padding: propsRef.current.padding, speed: 1.4 });
    },
    fitBounds(b) {
      const map = mapRef.current;
      if (!map) return;
      const [w, s, e, n] = b;
      const pad = 0.05;
      const bounds: LngLatBoundsLike =
        w === e && s === n
          ? [[w - pad, s - pad], [e + pad, n + pad]]
          : [[w, s], [e, n]];
      map.fitBounds(bounds, { padding: propsRef.current.padding, maxZoom: 11, duration: 1200 });
    },
  }));

  // Create the map once.
  useEffect(() => {
    const map = new MLMap({
      container: containerRef.current!,
      style: STYLE_URL[themeRef.current],
      center: [10, 25],
      zoom: 1.6,
      attributionControl: { compact: true },
      maxPitch: 0,
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map: MLMap }).__map = map;
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new ScaleControl({ maxWidth: 110 }), 'bottom-right');

    map.on('style.load', () => addOverlay(map, propsRef.current));

    const reportMode = () => {
      const mode: MapMode = map.getZoom() >= STREET_ZOOM ? 'street' : 'city';
      if (mode !== modeRef.current) {
        modeRef.current = mode;
        propsRef.current.onModeChange?.(mode);
      }
    };
    map.on('zoom', reportMode);
    map.on('load', reportMode);

    // Hover highlight for paths.
    let hovered = -1;
    const setHover = (id: number) => {
      if (id === hovered || !map.getLayer('paths-hover')) return;
      hovered = id;
      map.setFilter('paths-hover', ['==', ['get', 'i'], id]);
    };
    const interactive = ['places-circle', 'cities-circle', ...PATH_LAYERS];
    map.on('mousemove', (e) => {
      const layers = interactive.filter((id) => map.getLayer(id));
      const box: [[number, number], [number, number]] = [
        [e.point.x - 4, e.point.y - 4],
        [e.point.x + 4, e.point.y + 4],
      ];
      const hits = map.queryRenderedFeatures(box, { layers });
      map.getCanvas().style.cursor = hits.length ? 'pointer' : '';
      const path = hits.find((h) => (PATH_LAYERS as readonly string[]).includes(h.layer.id));
      const onPoint = hits.some((h) => !(PATH_LAYERS as readonly string[]).includes(h.layer.id));
      setHover(path && !onPoint ? Number(path.properties.i) : -1);
    });
    map.on('mouseout', () => setHover(-1));

    let popup: Popup | null = null;
    map.on('click', (e) => {
      const layers = interactive.filter((id) => map.getLayer(id));
      const box: [[number, number], [number, number]] = [
        [e.point.x - 4, e.point.y - 4],
        [e.point.x + 4, e.point.y + 4],
      ];
      const hits = map.queryRenderedFeatures(box, { layers });
      const hit =
        hits.find((h) => h.layer.id === 'places-circle') ??
        hits.find((h) => h.layer.id === 'cities-circle') ??
        hits[0];
      popup?.remove();
      if (!hit) return;
      let content: HTMLElement;
      let at = e.lngLat;
      if (hit.layer.id === 'cities-circle') {
        const [lng, lat] = (hit.geometry as GeoJSON.Point).coordinates;
        at = new LngLat(lng, lat);
        content = cityPopup(hit, () => {
          popup?.remove();
          map.flyTo({ center: [lng, lat], zoom: 12.5, padding: propsRef.current.padding, speed: 1.4 });
        });
      } else if (hit.layer.id === 'places-circle') {
        const [lng, lat] = (hit.geometry as GeoJSON.Point).coordinates;
        at = new LngLat(lng, lat);
        content = placePopup(hit);
      } else {
        content = pathPopup(hit);
      }
      popup = new Popup({ closeButton: true, maxWidth: '280px', offset: 10, className: 'tl-popup' })
        .setLngLat(at)
        .setDOMContent(content)
        .addTo(map);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Theme: swap the basemap and rebuild our layers with the new palette.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || themeRef.current === props.theme) return;
    themeRef.current = props.theme;
    map.setStyle(STYLE_URL[props.theme], { diff: false });
  }, [props.theme]);

  useEffect(() => {
    (mapRef.current?.getSource('paths') as GeoJSONSource | undefined)?.setData(props.pathsUrl ?? EMPTY);
  }, [props.pathsUrl]);

  useEffect(() => {
    (mapRef.current?.getSource('cities') as GeoJSONSource | undefined)?.setData(props.cities);
  }, [props.cities]);

  useEffect(() => {
    (mapRef.current?.getSource('places') as GeoJSONSource | undefined)?.setData(props.places);
  }, [props.places]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) applyFilters(map, propsRef.current);
  }, [props.timeFilter, props.activities]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyVisibility(map, propsRef.current);
    if (map.style && map.isStyleLoaded()) map.setProjection({ type: props.layers.globe ? 'globe' : 'mercator' });
  }, [props.layers]);

  return <div ref={containerRef} className="map" />;
}
