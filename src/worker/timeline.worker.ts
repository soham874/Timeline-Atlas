/// <reference lib="webworker" />
import { strFromU8, unzipSync } from 'fflate';
import type { ParsedTimeline, ProcessedTimeline, SourceFormat, WorkerRequest, WorkerResponse } from '../types';
import { CityIndex } from './cityIndex';
import { detectFormat, parseTimeline } from './parsers';
import { buildTimeline, mergeParsed } from './pipeline';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);
const progress = (stage: string, value: number) => post({ type: 'progress', stage, progress: value });

let cityIndexPromise: Promise<CityIndex | null> | null = null;
function loadCityIndex(): Promise<CityIndex | null> {
  cityIndexPromise ??= fetch(new URL(`${import.meta.env.BASE_URL}cities.tsv`, self.location.origin))
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((tsv) => CityIndex.fromTsv(tsv))
    .catch((err) => {
      console.warn('City dataset unavailable, cities view disabled', err);
      return null;
    });
  return cityIndexPromise;
}

type Entry = { name: string; text: () => Promise<string> };

/** Expands zip archives (e.g. a Google Takeout download) into their JSON entries. */
async function expand(files: File[]): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const f of files) {
    const name = (f as File & { relativePath?: string }).relativePath || f.name;
    if (/\.zip$/i.test(f.name)) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const entries = unzipSync(bytes, { filter: (e) => /\.json$/i.test(e.name) && !e.name.includes('__MACOSX') });
      for (const [entryName, data] of Object.entries(entries)) {
        out.push({ name: `${f.name} › ${entryName}`, text: async () => strFromU8(data) });
      }
    } else if (/\.json$/i.test(f.name) || f.type === 'application/json' || f.type === '') {
      out.push({ name, text: () => f.text() });
    }
  }
  return out;
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  if (e.data.type !== 'process') return;
  const fileReport: ProcessedTimeline['stats']['files'] = [];
  try {
    const cityIndex = loadCityIndex();
    progress('Opening files', 0.01);
    const entries = await expand(e.data.files);
    if (entries.length === 0) {
      post({ type: 'error', message: 'No JSON files found. Drop the Timeline / Location History export (.json or .zip).' });
      return;
    }

    const parts: ParsedTimeline[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      progress(`Reading ${entry.name.split('/').pop()}`, 0.02 + 0.38 * (i / entries.length));
      let format: SourceFormat | null = null;
      try {
        const json = JSON.parse(await entry.text());
        format = detectFormat(json);
        if (!format) {
          fileReport.push({ name: entry.name, format: 'unknown' });
          continue;
        }
        parts.push(parseTimeline(json, format));
        fileReport.push({ name: entry.name, format });
      } catch (err) {
        fileReport.push({ name: entry.name, format: format ?? 'unknown', error: (err as Error).message });
      }
    }

    if (parts.length === 0) {
      post({
        type: 'error',
        message: "None of these files look like a Google Timeline export.",
        files: fileReport,
      });
      return;
    }

    const merged = mergeParsed(parts);
    parts.length = 0;
    progress('Loading city database', 0.4);
    const index = await cityIndex;
    const built = buildTimeline(merged, index, (stage, p) => progress(stage, 0.4 + 0.6 * p));
    const { counts, firstTime, lastTime, bounds, ...rest } = built;

    if (counts.paths === 0 && counts.visits === 0) {
      post({ type: 'error', message: 'The export was recognised but contains no usable locations.', files: fileReport });
      return;
    }

    const result: ProcessedTimeline = {
      ...rest,
      stats: {
        files: fileReport,
        pointCount: counts.points,
        segmentCount: counts.segments,
        visitCount: counts.visits,
        pathCount: counts.paths,
        firstTime,
        lastTime,
        bounds,
      },
    };
    post({ type: 'done', result }, [
      result.pathT0.buffer,
      result.pathT1.buffer,
      result.pathActivity.buffer,
      result.pathDistance.buffer,
      result.cdCity.buffer,
      result.cdDay.buffer,
      result.cdHours.buffer,
      result.cdVisits.buffer,
      result.visitPlace.buffer,
      result.visitStart.buffer,
      result.visitEnd.buffer,
    ]);
  } catch (err) {
    post({ type: 'error', message: (err as Error).message || String(err), files: fileReport });
  }
};
