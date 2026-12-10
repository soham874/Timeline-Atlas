export const ACTIVITIES = [
  'walking',
  'running',
  'cycling',
  'driving',
  'transit',
  'boat',
  'flying',
  'other',
] as const;

export type Activity = (typeof ACTIVITIES)[number];

/** A single timestamped location fix. */
export interface RawPoint {
  lat: number;
  lng: number;
  /** Epoch milliseconds. */
  t: number;
  /** Horizontal accuracy in metres, when known. */
  acc?: number;
  /** Activity hint attached to the point itself (e.g. Records.json activity guesses). */
  act?: Activity;
}

/** A movement segment recognised by Google (activitySegment / activity). */
export interface Segment {
  start: number;
  end: number;
  activity: Activity;
  from?: LatLng;
  to?: LatLng;
  /** Metres, as reported by Google. */
  distance?: number;
  /** Ordered points without timestamps (waypointPath, transit stops). */
  waypoints?: LatLng[];
}

/** A stay at a place (placeVisit / visit). */
export interface Visit {
  lat: number;
  lng: number;
  start: number;
  end: number;
  name?: string;
  address?: string;
  placeId?: string;
  semanticType?: string;
}

export type LatLng = [lat: number, lng: number];

export type SourceFormat =
  | 'records'
  | 'semantic'
  | 'device-android'
  | 'device-ios';

export interface ParsedTimeline {
  points: RawPoint[];
  segments: Segment[];
  visits: Visit[];
}

export interface CityMeta {
  name: string;
  country: string;
  lat: number;
  lng: number;
}

export interface PlaceMeta {
  lat: number;
  lng: number;
  name?: string;
  address?: string;
  semanticType?: string;
  city: number;
}

/** Everything the UI needs, produced by the worker. Typed arrays keep the transfer cheap. */
export interface ProcessedTimeline {
  /** GeoJSON FeatureCollection (as a string) of travelled paths. */
  pathsGeoJson: string;
  /** Path summaries for date-range statistics. */
  pathT0: Float64Array;
  pathT1: Float64Array;
  pathActivity: Uint8Array;
  pathDistance: Float32Array;

  cities: CityMeta[];
  /** Flattened (city, day) records: time spent in a city on a given local day. */
  cdCity: Int32Array;
  cdDay: Int32Array;
  cdHours: Float32Array;
  cdVisits: Uint16Array;

  places: PlaceMeta[];
  visitPlace: Int32Array;
  visitStart: Float64Array;
  visitEnd: Float64Array;

  stats: {
    files: { name: string; format: SourceFormat | 'unknown'; error?: string }[];
    pointCount: number;
    segmentCount: number;
    visitCount: number;
    pathCount: number;
    firstTime: number;
    lastTime: number;
    bounds: [number, number, number, number] | null;
  };
}

export type WorkerRequest = { type: 'process'; files: File[]; citiesUrl: string };

export type WorkerResponse =
  | { type: 'progress'; stage: string; progress: number }
  | { type: 'done'; result: ProcessedTimeline }
  | { type: 'error'; message: string; files?: ProcessedTimeline['stats']['files'] };
