import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureCollection } from 'geojson';
import { MapView, type LayerToggles, type MapMode, type MapViewHandle } from './components/MapView';
import { PosterDialog } from './components/PosterDialog';
import { Sidebar } from './components/Sidebar';
import { Welcome } from './components/Welcome';
import type { Theme } from './lib/activities';
import {
  activityTotals,
  aggregateCities,
  aggregateCountries,
  aggregatePlaces,
  citiesGeoJson,
  countDays,
  placesGeoJson,
  type CityStat,
  type DayRange,
} from './lib/aggregate';
import { filesFromDataTransfer, isFileDrag } from './lib/dropFiles';
import { dayToMs, msToDay } from './lib/format';
import { ACTIVITIES, type Activity, type ProcessedTimeline, type WorkerResponse } from './types';

type Status = 'idle' | 'loading' | 'ready' | 'error';
type ThemePref = 'system' | Theme;

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Resolves a file in public/ against the page URL, so it works under any deploy sub-path. */
const publicUrl = (file: string) => new URL(`${import.meta.env.BASE_URL}${file}`, document.baseURI).href;
const THEME_KEY = 'timeline-atlas:theme';

function useSystemTheme(): Theme {
  const query = '(prefers-color-scheme: dark)';
  const [dark, setDark] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark ? 'dark' : 'light';
}

function useIsNarrow(): boolean {
  const query = '(max-width: 760px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

export default function App() {
  const [status, setStatus] = useState<Status>('idle');
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorFiles, setErrorFiles] = useState<ProcessedTimeline['stats']['files']>();
  const [data, setData] = useState<ProcessedTimeline | null>(null);
  const [pathsUrl, setPathsUrl] = useState<string | null>(null);
  const [range, setRange] = useState<DayRange | null>(null);
  const [activities, setActivities] = useState<Set<Activity>>(() => new Set(ACTIVITIES));
  const [layers, setLayers] = useState<LayerToggles>({ cities: true, places: true, paths: true, globe: true });
  const [mode, setMode] = useState<MapMode>('city');
  const [dragging, setDragging] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);

  const [themePref, setThemePref] = useState<ThemePref>(() => {
    try {
      const v = localStorage.getItem(THEME_KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch {
      return 'system';
    }
  });
  const systemTheme = useSystemTheme();
  const theme: Theme = themePref === 'system' ? systemTheme : themePref;
  const narrow = useIsNarrow();

  const mapRef = useRef<MapViewHandle>(null);
  const workerRef = useRef<Worker | null>(null);
  const filesRef = useRef<File[]>([]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const cycleTheme = () => {
    const next: ThemePref = themePref === 'system' ? (systemTheme === 'dark' ? 'light' : 'dark') : themePref === 'dark' ? 'light' : 'system';
    setThemePref(next);
    try {
      if (next === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage unavailable */
    }
  };

  const process = useCallback((files: File[]) => {
    workerRef.current?.terminate();
    const worker = new Worker(new URL('./worker/timeline.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    filesRef.current = files;
    setStatus('loading');
    setStage('Opening files');
    setProgress(0);
    setError(null);
    setErrorFiles(undefined);

    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === 'progress') {
        setStage(msg.stage);
        setProgress(msg.progress);
      } else if (msg.type === 'error') {
        setStatus('error');
        setError(msg.message);
        setErrorFiles(msg.files);
        worker.terminate();
      } else {
        const result = msg.result;
        const url = URL.createObjectURL(new Blob([result.pathsGeoJson], { type: 'application/json' }));
        result.pathsGeoJson = '';
        setPathsUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
        setData(result);
        setRange({ from: msToDay(result.stats.firstTime), to: msToDay(result.stats.lastTime) });
        setActivities(new Set(ACTIVITIES));
        setStatus('ready');
        worker.terminate();
        const b = result.stats.bounds;
        if (b) setTimeout(() => mapRef.current?.fitBounds(b), 50);
      }
    };
    worker.onerror = (e) => {
      setStatus('error');
      setError(e.message || 'The file could not be processed.');
      worker.terminate();
    };
    worker.postMessage({ type: 'process', files, citiesUrl: publicUrl('cities.tsv') });
  }, []);

  const addFiles = useCallback((files: File[]) => process([...filesRef.current, ...files]), [process]);

  const loadSample = useCallback(async () => {
    try {
      const res = await fetch(publicUrl('sample-timeline.json'));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      process([new File([blob], 'sample-timeline.json', { type: 'application/json' })]);
    } catch (err) {
      setStatus('error');
      setError(`Sample data unavailable (${(err as Error).message}).`);
    }
  }, [process]);

  const reset = () => {
    workerRef.current?.terminate();
    if (pathsUrl) URL.revokeObjectURL(pathsUrl);
    setPathsUrl(null);
    setData(null);
    setRange(null);
    filesRef.current = [];
    setPosterOpen(false);
    setStatus('idle');
  };

  // Accept drops anywhere on the page.
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = async (e: DragEvent) => {
      if (!isFileDrag(e) || !e.dataTransfer) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = await filesFromDataTransfer(e.dataTransfer);
      if (files.length) process(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [process]);

  const fullRange = useMemo<DayRange | null>(
    () => (data ? { from: msToDay(data.stats.firstTime), to: msToDay(data.stats.lastTime) } : null),
    [data],
  );

  const view = useMemo(() => {
    if (!data || !range || !fullRange) return null;
    const fromMs = dayToMs(range.from);
    const toMs = dayToMs(range.to + 1);
    const allCities = aggregateCities(data, range);
    const cities = allCities.filter((c) => !c.passing);
    const places = aggregatePlaces(data, fromMs, toMs);
    const isAll = range.from === fullRange.from && range.to === fullRange.to;
    return {
      cities,
      countries: aggregateCountries(data, range, cities),
      daysTracked: countDays(data, range),
      totals: activityTotals(data, fromMs, toMs),
      citiesFc: citiesGeoJson(allCities),
      placesFc: placesGeoJson(data, places),
      timeFilter: isAll ? null : ([fromMs, toMs] as [number, number]),
    };
  }, [data, range, fullRange]);

  const activityList = useMemo(() => ACTIVITIES.filter((a) => activities.has(a)), [activities]);

  const padding = useMemo(
    () => (narrow ? { top: 60, right: 30, bottom: Math.round(window.innerHeight * 0.56), left: 30 } : { top: 60, right: 60, bottom: 60, left: status === 'ready' ? 400 : 60 }),
    [narrow, status],
  );

  const toggleActivity = (a: Activity) =>
    setActivities((prev) => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a);
      else next.add(a);
      return next;
    });

  const flyToCity = (c: CityStat) => mapRef.current?.flyTo(c.lng, c.lat, 11.5);

  return (
    <div className="app">
      <MapView
        ref={mapRef}
        theme={theme}
        pathsUrl={pathsUrl}
        cities={view?.citiesFc ?? EMPTY_FC}
        places={view?.placesFc ?? EMPTY_FC}
        timeFilter={view?.timeFilter ?? null}
        activities={activityList}
        layers={layers}
        padding={padding}
        onModeChange={setMode}
      />

      {status !== 'ready' && (
        <Welcome
          status={status}
          stage={stage}
          progress={progress}
          error={error}
          errorFiles={errorFiles}
          onFiles={process}
          onSample={loadSample}
          onRetry={() => setStatus(data ? 'ready' : 'idle')}
        />
      )}

      {status === 'ready' && data && view && range && fullRange && (
        <>
          <Sidebar
            data={data}
            fullRange={fullRange}
            range={range}
            onRange={setRange}
            cities={view.cities}
            countries={view.countries}
            daysTracked={view.daysTracked}
            totals={view.totals}
            activities={activities}
            onToggleActivity={toggleActivity}
            layers={layers}
            onLayers={setLayers}
            onCity={flyToCity}
            onAddFiles={addFiles}
            onReset={reset}
            onPoster={() => setPosterOpen(true)}
            themePref={themePref}
            onTheme={cycleTheme}
          />
          {posterOpen && (
            <PosterDialog
              theme={theme}
              pathsUrl={pathsUrl}
              citiesFc={view.citiesFc}
              timeFilter={view.timeFilter}
              range={range}
              cities={view.cities}
              countries={view.countries}
              daysTracked={view.daysTracked}
              totals={view.totals}
              activities={activityList}
              showRoutes={layers.paths}
              onClose={() => setPosterOpen(false)}
            />
          )}
          <div className="mode-pill" aria-live="polite">
            <span className={`mode-dot ${mode}`} />
            {mode === 'city' ? (
              <>
                <strong>City view</strong> <span>· zoom in to see the roads you took</span>
              </>
            ) : (
              <>
                <strong>Street view</strong> <span>· click a route or place for details</span>
              </>
            )}
          </div>
        </>
      )}

      {status !== 'ready' && (
        <button className="icon-btn floating-theme" onClick={cycleTheme} aria-label="Toggle theme" title={`Theme: ${themePref}`}>
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" /></svg>
          ) : (
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
          )}
        </button>
      )}

      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">Drop to load your timeline</div>
        </div>
      )}
    </div>
  );
}
