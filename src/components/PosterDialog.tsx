import { useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureCollection } from 'geojson';
import type { Theme } from '../lib/activities';
import {
  POSTER_FORMATS,
  POSTER_MAX_ZOOM,
  POSTER_SCALE,
  buildPosterContent,
  citiesBounds,
  defaultPosterTitle,
  drawPoster,
  posterFilename,
  posterLayout,
  posterShareText,
  type PosterFormat,
  type PosterInput,
} from '../lib/poster';
import { renderMapSnapshot } from './MapView';

interface Props extends PosterInput {
  theme: Theme;
  pathsUrl: string | null;
  /** City bubbles as drawn on the main map. */
  citiesFc: FeatureCollection;
  timeFilter: [number, number] | null;
  /** Whether routes start switched on (follows the sidebar's layer toggle). */
  showRoutes: boolean;
  onClose: () => void;
}

interface Snapshot {
  key: string;
  image: HTMLCanvasElement;
}

function canShareFiles(): boolean {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'poster.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
}

const canCopyImage = () => typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';

export function PosterDialog(p: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [title, setTitle] = useState(() => defaultPosterTitle(p.range));
  const [format, setFormat] = useState<PosterFormat>('post');
  const [posterTheme, setPosterTheme] = useState<Theme>(p.theme);
  const [routes, setRoutes] = useState(p.showRoutes);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [share] = useState(canShareFiles);
  const [copy] = useState(canCopyImage);

  const { range, cities, countries, daysTracked, totals, activities } = p;
  const content = useMemo(
    () => buildPosterContent({ range, cities, countries, daysTracked, totals, activities }, title),
    [range, cities, countries, daysTracked, totals, activities, title],
  );
  const { w: mapW, h: mapH } = posterLayout(format, content).map;
  const key = `${format}|${posterTheme}|${routes}|${mapW}x${mapH}`;
  const ready = snapshot?.key === key && !error;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // The map is the slow part: draw it again only when its look or size changes.
  const { pathsUrl, citiesFc, timeFilter } = p;
  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    setBlob(null);
    renderMapSnapshot({
      theme: posterTheme,
      width: mapW,
      height: mapH,
      pixelRatio: POSTER_SCALE,
      pathsUrl,
      cities: citiesFc,
      timeFilter,
      activities: [...activities],
      showRoutes: routes,
      bounds: citiesBounds(cities),
      padding: 44,
      maxZoom: POSTER_MAX_ZOOM,
      signal: ctrl.signal,
    }).then(
      (image) => setSnapshot({ key, image }),
      (err: Error) => {
        if (!ctrl.signal.aborted) setError(err.message || 'The map could not be drawn.');
      },
    );
    return () => ctrl.abort();
  }, [key, posterTheme, mapW, mapH, routes, pathsUrl, citiesFc, timeFilter, activities, cities, attempt]);

  // Text is cheap: redraw the poster around the map whenever it changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot || snapshot.key !== key) return;
    drawPoster(canvas, snapshot.image, content, format, posterTheme);
    let current = true;
    canvas.toBlob((b) => current && setBlob(b), 'image/png');
    return () => {
      current = false;
    };
  }, [snapshot, key, content, format, posterTheme]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(t);
  }, [notice]);

  const close = () => dialogRef.current?.close();
  const filename = posterFilename(content.title);

  // Share and copy are called straight from the click, with the image already encoded:
  // Safari refuses both once the click's user activation has been spent on an await.
  const onShare = () => {
    if (!blob) return;
    navigator
      .share({ files: [new File([blob], filename, { type: 'image/png' })], title: content.title, text: posterShareText(content) })
      .catch((err: DOMException) => {
        if (err.name !== 'AbortError') setNotice("Couldn't open the share sheet. Try downloading instead.");
      });
  };

  const onDownload = () => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const onCopy = () => {
    if (!blob) return;
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
      () => setNotice('Poster copied to the clipboard.'),
      () => setNotice("Couldn't copy the image. Try downloading instead."),
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className="poster-dialog"
      aria-labelledby="poster-title"
      onClose={p.onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="poster-inner card">
        <header className="poster-head">
          <h2 id="poster-title">Share a poster</h2>
          <button className="icon-btn" onClick={close} aria-label="Close">
            <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className="poster-body">
          <div className={`poster-preview ${ready ? '' : 'busy'}`}>
            <canvas ref={canvasRef} className={snapshot ? '' : 'blank'} role="img" aria-label={`Poster preview: ${posterShareText(content)}`} />
            {!ready && !error && (
              <div className="poster-status" role="status">
                <span className="spinner" aria-hidden />
                Drawing your map…
              </div>
            )}
            {error && (
              <div className="poster-status error" role="alert">
                <span>{error}</span>
                <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
                  Try again
                </button>
              </div>
            )}
          </div>

          <div className="poster-controls">
            <label className="field">
              <span>Title</span>
              <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder={defaultPosterTitle(p.range)} />
            </label>

            <div className="field">
              <span id="poster-format">Format</span>
              <div className="seg" role="group" aria-labelledby="poster-format">
                {(Object.keys(POSTER_FORMATS) as PosterFormat[]).map((f) => (
                  <button key={f} className={format === f ? 'on' : ''} aria-pressed={format === f} onClick={() => setFormat(f)}>
                    {POSTER_FORMATS[f].label} <small>{POSTER_FORMATS[f].ratio}</small>
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span id="poster-style">Style</span>
              <div className="seg" role="group" aria-labelledby="poster-style">
                {(['light', 'dark'] as const).map((t) => (
                  <button key={t} className={posterTheme === t ? 'on' : ''} aria-pressed={posterTheme === t} onClick={() => setPosterTheme(t)}>
                    {t === 'light' ? 'Light' : 'Dark'}
                  </button>
                ))}
              </div>
            </div>

            <label className="toggle">
              <input type="checkbox" checked={routes} onChange={(e) => setRoutes(e.target.checked)} />
              <span className="switch" aria-hidden />
              <span className="toggle-text">
                Show routes
                <small>roads and flights, seen from afar</small>
              </span>
            </label>

            <p className="poster-note">
              Uses the dates and travel modes you picked. The map stays zoomed out and leaves out the places you stopped at, so
              your home and work addresses aren't on it. The image is made on this device.
            </p>

            <div className="poster-actions">
              {share && (
                <button className="btn primary" onClick={onShare} disabled={!blob}>
                  <svg viewBox="0 0 24 24"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" /></svg>
                  Share…
                </button>
              )}
              <button className={`btn ${share ? '' : 'primary'}`} onClick={onDownload} disabled={!blob}>
                <svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 20h16" /></svg>
                Download PNG
              </button>
              {copy && (
                <button className="btn ghost" onClick={onCopy} disabled={!blob}>
                  <svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></svg>
                  Copy image
                </button>
              )}
              <div className="poster-notice" aria-live="polite">
                {notice}
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
