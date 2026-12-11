import { useMemo, useRef, useState } from 'react';
import { ACTIVITY_LABEL, type Theme } from '../lib/activities';
import type { ActivityTotals, CityStat, CountryStat, DayRange } from '../lib/aggregate';
import { countryName, dayToInput, dayToMs, flag, formatDistance, formatMonth, formatNumber, inputToDay, msToDay } from '../lib/format';
import { ACTIVITIES, type Activity, type ProcessedTimeline } from '../types';
import type { LayerToggles } from './MapView';

interface Props {
  data: ProcessedTimeline;
  fullRange: DayRange;
  range: DayRange;
  onRange: (r: DayRange) => void;
  cities: CityStat[];
  countries: CountryStat[];
  daysTracked: number;
  totals: ActivityTotals;
  activities: Set<Activity>;
  onToggleActivity: (a: Activity) => void;
  layers: LayerToggles;
  onLayers: (l: LayerToggles) => void;
  onCity: (c: CityStat) => void;
  onAddFiles: (files: File[]) => void;
  onReset: () => void;
  onPoster: () => void;
  themePref: 'system' | Theme;
  onTheme: () => void;
}

const FORMAT_LABEL: Record<string, string> = {
  records: 'Takeout · Records',
  semantic: 'Takeout · Semantic',
  'device-android': 'Android export',
  'device-ios': 'iPhone export',
  unknown: 'skipped',
};

export function Sidebar(p: Props) {
  const [showAllCities, setShowAllCities] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const addInput = useRef<HTMLInputElement>(null);

  const years = useMemo(() => {
    const first = new Date(dayToMs(p.fullRange.from)).getFullYear();
    const last = new Date(dayToMs(p.fullRange.to)).getFullYear();
    const out: number[] = [];
    for (let y = last; y >= first; y--) out.push(y);
    return out;
  }, [p.fullRange]);

  const isAll = p.range.from === p.fullRange.from && p.range.to === p.fullRange.to;
  const activeYear = years.find(
    (y) =>
      p.range.from === Math.max(p.fullRange.from, msToDay(new Date(y, 0, 1).getTime())) &&
      p.range.to === Math.min(p.fullRange.to, msToDay(new Date(y, 11, 31).getTime())),
  );

  const setYear = (y: number) =>
    p.onRange({
      from: Math.max(p.fullRange.from, msToDay(new Date(y, 0, 1).getTime())),
      to: Math.min(p.fullRange.to, msToDay(new Date(y, 11, 31).getTime())),
    });

  const totalDistance = ACTIVITIES.reduce((s, a) => s + p.totals[a].distance, 0);
  const maxDays = p.cities[0]?.days ?? 1;
  const cityList = showAllCities ? p.cities.slice(0, 200) : p.cities.slice(0, 10);
  const loadedFiles = p.data.stats.files.filter((f) => f.format !== 'unknown' && !f.error);

  return (
    <aside className={`sidebar card ${collapsed ? 'collapsed' : ''}`}>
      <header className="sb-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span>Timeline Atlas</span>
        </div>
        <div className="sb-head-actions">
          <button className="btn small" onClick={p.onPoster} title="Make a poster of this map to share">
            <svg viewBox="0 0 24 24"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" /></svg>
            Share
          </button>
          <button className="icon-btn" onClick={p.onTheme} title={`Theme: ${p.themePref}`} aria-label="Toggle theme">
            {p.themePref === 'dark' ? (
              <svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" /></svg>
            ) : p.themePref === 'light' ? (
              <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
            ) : (
              <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8m-4-4v4" /></svg>
            )}
          </button>
          <button className="icon-btn mobile-only" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Expand panel' : 'Collapse panel'}>
            <svg viewBox="0 0 24 24" style={{ transform: collapsed ? 'rotate(180deg)' : undefined }}><path d="m6 9 6 6 6-6" /></svg>
          </button>
        </div>
      </header>

      <div className="sb-range-label">
        {formatMonth(dayToMs(p.range.from))} – {formatMonth(dayToMs(p.range.to))}
      </div>

      <div className="stats">
        <div className="stat">
          <div className="stat-v">{formatNumber(p.cities.length)}</div>
          <div className="stat-k">cities</div>
        </div>
        <div className="stat">
          <div className="stat-v">{formatNumber(p.countries.length)}</div>
          <div className="stat-k">countries</div>
        </div>
        <div className="stat">
          <div className="stat-v">{formatNumber(p.daysTracked)}</div>
          <div className="stat-k">days</div>
        </div>
        <div className="stat">
          <div className="stat-v">{formatDistance(totalDistance).replace(' km', '')}</div>
          <div className="stat-k">{totalDistance < 1000 ? 'metres' : 'km travelled'}</div>
        </div>
      </div>

      <div className="sb-scroll">
        <section>
          <h2>Time range</h2>
          <div className="dates">
            <input
              type="date"
              aria-label="From"
              value={dayToInput(p.range.from)}
              min={dayToInput(p.fullRange.from)}
              max={dayToInput(p.range.to)}
              onChange={(e) => {
                const d = inputToDay(e.target.value);
                if (d != null) p.onRange({ from: Math.max(p.fullRange.from, Math.min(d, p.range.to)), to: p.range.to });
              }}
            />
            <span className="dates-sep">→</span>
            <input
              type="date"
              aria-label="To"
              value={dayToInput(p.range.to)}
              min={dayToInput(p.range.from)}
              max={dayToInput(p.fullRange.to)}
              onChange={(e) => {
                const d = inputToDay(e.target.value);
                if (d != null) p.onRange({ from: p.range.from, to: Math.min(p.fullRange.to, Math.max(d, p.range.from)) });
              }}
            />
          </div>
          <div className="chips">
            <button className={`chip ${isAll ? 'on' : ''}`} onClick={() => p.onRange(p.fullRange)}>
              All time
            </button>
            {years.map((y) => (
              <button key={y} className={`chip ${activeYear === y && !isAll ? 'on' : ''}`} onClick={() => setYear(y)}>
                {y}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2>Show on map</h2>
          <div className="toggles">
            {(
              [
                ['cities', 'Cities', 'zoomed out'],
                ['paths', 'Routes', 'roads & trips'],
                ['places', 'Places', 'zoomed in'],
                ['globe', 'Globe', 'projection'],
              ] as const
            ).map(([key, label, hint]) => (
              <label key={key} className="toggle">
                <input type="checkbox" checked={p.layers[key]} onChange={(e) => p.onLayers({ ...p.layers, [key]: e.target.checked })} />
                <span className="switch" aria-hidden />
                <span className="toggle-text">
                  {label}
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section>
          <h2>How you travelled</h2>
          <ul className="acts">
            {ACTIVITIES.filter((a) => p.totals[a].trips > 0).map((a) => {
              const on = p.activities.has(a);
              const share = totalDistance ? p.totals[a].distance / totalDistance : 0;
              return (
                <li key={a}>
                  <button className={`act ${on ? '' : 'off'}`} onClick={() => p.onToggleActivity(a)} aria-pressed={on}>
                    <span className={`swatch act-${a}`} aria-hidden />
                    <span className="act-name">{ACTIVITY_LABEL[a]}</span>
                    <span className="act-val">{formatDistance(p.totals[a].distance)}</span>
                    <span className="act-bar" aria-hidden>
                      <span className={`act-bar-fill act-${a}`} style={{ width: `${Math.max(2, share * 100)}%` }} />
                    </span>
                  </button>
                </li>
              );
            })}
            {ACTIVITIES.every((a) => p.totals[a].trips === 0) && <li className="empty">No trips in this range.</li>}
          </ul>
        </section>

        <section>
          <h2>
            Top cities <span className="count">{p.cities.length}</span>
          </h2>
          <ol className="cities">
            {cityList.map((c, i) => (
              <li key={c.idx}>
                <button onClick={() => p.onCity(c)} title={`${c.name}, ${countryName(c.country)}`}>
                  <span className="rank">{i + 1}</span>
                  <span className="city-name">
                    <span>
                      {flag(c.country)} {c.name}
                    </span>
                    <span className="city-bar" aria-hidden>
                      <span style={{ width: `${Math.max(3, (c.days / maxDays) * 100)}%` }} />
                    </span>
                  </span>
                  <span className="city-days">
                    {formatNumber(c.days)} <small>{c.days === 1 ? 'day' : 'days'}</small>
                  </span>
                </button>
              </li>
            ))}
            {p.cities.length === 0 && <li className="empty">No cities in this range.</li>}
          </ol>
          {p.cities.length > 10 && (
            <button className="link more" onClick={() => setShowAllCities((s) => !s)}>
              {showAllCities ? 'Show fewer' : `Show ${Math.min(200, p.cities.length) - 10} more`}
            </button>
          )}
        </section>

        {p.countries.length > 0 && (
          <section>
            <h2>
              Countries <span className="count">{p.countries.length}</span>
            </h2>
            <div className="countries">
              {p.countries.map((c) => (
                <span key={c.code} className="country" title={`${c.cities} ${c.cities === 1 ? 'city' : 'cities'}`}>
                  <span className="country-flag">{flag(c.code)}</span>
                  {countryName(c.code)}
                  <small>{formatNumber(c.days)}d</small>
                </span>
              ))}
            </div>
          </section>
        )}

        <section className="files">
          <h2>Data</h2>
          <ul className="file-list">
            {loadedFiles.slice(0, 6).map((f) => (
              <li key={f.name}>
                <span className="file-name" title={f.name}>
                  {f.name.split(/[/›]/).pop()?.trim()}
                </span>
                <span className="file-format">{FORMAT_LABEL[f.format]}</span>
              </li>
            ))}
            {loadedFiles.length > 6 && <li className="more-files">+ {loadedFiles.length - 6} more files</li>}
          </ul>
          <div className="file-meta">
            {formatNumber(p.data.stats.pointCount)} location fixes · {formatNumber(p.data.stats.visitCount)} visits ·{' '}
            {formatNumber(p.data.stats.pathCount)} routes
          </div>
          <div className="row-actions">
            <button className="btn" onClick={() => addInput.current?.click()}>
              Add more files
            </button>
            <button className="btn ghost" onClick={p.onReset}>
              Start over
            </button>
          </div>
          <input
            ref={addInput}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = '';
              if (files.length) p.onAddFiles(files);
            }}
          />
          <p className="privacy-note">Your data was processed in this browser and never uploaded. Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors.</p>
        </section>
      </div>
    </aside>
  );
}
