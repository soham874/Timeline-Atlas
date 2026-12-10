import { useRef, useState } from 'react';
import type { ProcessedTimeline } from '../types';

interface Props {
  status: 'idle' | 'loading' | 'error';
  stage: string;
  progress: number;
  error: string | null;
  errorFiles?: ProcessedTimeline['stats']['files'];
  onFiles: (files: File[]) => void;
  onSample: () => void;
  onRetry: () => void;
}

const HOW_TO = [
  {
    id: 'android',
    label: 'Android',
    steps: [
      'Open your phone’s Settings → Location → Location services → Timeline.',
      'Tap “Export Timeline data” and save the file.',
      'Copy Timeline.json to this computer and drop it here.',
    ],
  },
  {
    id: 'ios',
    label: 'iPhone',
    steps: [
      'In Google Maps, tap your profile picture → Your Timeline.',
      'Tap ⋯ → Location and privacy settings → Export Timeline data.',
      'Save location-history.json and drop it here.',
    ],
  },
  {
    id: 'takeout',
    label: 'Google Takeout',
    steps: [
      'Older exports from takeout.google.com (“Location History (Timeline)”) work too.',
      'Drop the .zip as-is, or the Records.json file, or the whole “Semantic Location History” folder.',
    ],
  },
];

export function Welcome({ status, stage, progress, error, errorFiles, onFiles, onSample, onRetry }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState(HOW_TO[0].id);
  const active = HOW_TO.find((h) => h.id === tab)!;

  const pick = (input: HTMLInputElement | null) => {
    if (!input?.files?.length) return;
    onFiles(Array.from(input.files));
    input.value = '';
  };

  return (
    <div className="welcome-wrap">
      <div className="welcome card">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <span>Timeline Atlas</span>
        </div>
        <h1>Everywhere you’ve been, on one map.</h1>
        <p className="lede">
          Load your Google Maps Timeline export. Zoomed out you’ll see the cities you’ve spent time in; zoom in and the
          map traces the actual roads you travelled.
        </p>

        {status === 'loading' ? (
          <div className="loading" role="status" aria-live="polite">
            <div className="loading-stage">{stage}…</div>
            <div className="bar">
              <div className="bar-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div className="hint">Large histories can take a little while. Everything stays on this device.</div>
          </div>
        ) : status === 'error' ? (
          <div className="error" role="alert">
            <strong>Couldn’t read that export.</strong>
            <p>{error}</p>
            {errorFiles && errorFiles.length > 0 && (
              <ul className="file-list">
                {errorFiles.slice(0, 8).map((f) => (
                  <li key={f.name}>
                    <span className="file-name">{f.name}</span>
                    <span className="file-format">{f.error ? 'unreadable' : f.format === 'unknown' ? 'not a timeline' : f.format}</span>
                  </li>
                ))}
              </ul>
            )}
            <button className="btn" onClick={onRetry}>
              Try another file
            </button>
          </div>
        ) : (
          <div
            className="dropzone"
            role="button"
            tabIndex={0}
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
          >
            <svg className="dz-icon" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 16V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
            </svg>
            <div className="dz-title">Drop your export here</div>
            <div className="dz-sub">Timeline.json, location-history.json, Records.json, folders or a Takeout .zip</div>
            <div className="dz-actions" onClick={(e) => e.stopPropagation()}>
              <button className="btn primary" onClick={() => fileInput.current?.click()}>
                Choose files
              </button>
              <button className="btn" onClick={() => folderInput.current?.click()}>
                Choose folder
              </button>
            </div>
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept=".json,.zip,application/json,application/zip"
          multiple
          hidden
          onChange={(e) => pick(e.currentTarget)}
        />
        <input
          ref={folderInput}
          type="file"
          hidden
          multiple
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={(e) => pick(e.currentTarget)}
        />

        {status !== 'loading' && (
          <>
            <div className="howto">
              <div className="howto-head">
                <span>Where do I get my export?</span>
                <div className="seg" role="tablist">
                  {HOW_TO.map((h) => (
                    <button key={h.id} role="tab" aria-selected={tab === h.id} className={tab === h.id ? 'on' : ''} onClick={() => setTab(h.id)}>
                      {h.label}
                    </button>
                  ))}
                </div>
              </div>
              <ol>
                {active.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <div className="welcome-foot">
              <span className="privacy">
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 3 5 6v5c0 4.5 3 8.3 7 9.9 4-1.6 7-5.4 7-9.9V6l-7-3Z" />
                </svg>
                Processed entirely in your browser — nothing is uploaded.
              </span>
              <button className="link" onClick={onSample}>
                Try with sample data
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
