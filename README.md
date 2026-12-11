# Timeline Atlas

A pure-frontend React app that loads a Google Maps Timeline / Location History export and shows
your whole history on one map.

- **Zoomed out (city view):** a bubble for every city you spent time in, sized by the number of
  days, plus dashed great-circle arcs for flights. Towns you only drove through are shown as faint
  dots and left out of the counts.
- **Zoomed in (street view, zoom ≥ 10):** the city bubbles fade out and the exact routes you
  travelled fade in, following the roads, coloured by travel mode (walking, cycling, driving,
  transit, boat, flights). Places you stopped at appear as dots (home and work are highlighted).
- Click a city, place or route for details. Filter by date range or year, and toggle travel modes
  and layers. Light/dark theme, globe projection, works on mobile.
- **Share a poster:** the **Share** button turns the current date range and travel modes into an
  image: a 4:5 post (1080 × 1350) or a 9:16 story (1080 × 1920) with the map, totals, top cities
  and how you got around. It is drawn in the browser on a hidden map that stays zoomed out and
  leaves out the places you stopped at, so your home and work addresses aren't on it. On phones it
  opens the share sheet; elsewhere, download the PNG or copy it to the clipboard.

Everything is processed in a Web Worker in your browser — no backend, nothing is uploaded. The only
network requests are for the basemap tiles (OpenFreeMap) and the app's own static files.

## Supported exports

| Export | File(s) | Notes |
| --- | --- | --- |
| Android on-device (2024+) | `Timeline.json` | Settings → Location → Location services → Timeline → Export Timeline data |
| iPhone on-device (2024+) | `location-history.json` | Google Maps → Your Timeline → ⋯ → Location and privacy settings → Export Timeline data |
| Google Takeout (pre-2024) | `Records.json` | Raw GPS fixes — the most detailed road-level data |
| Google Takeout (pre-2024) | `Semantic Location History/YYYY/*.json` | Visits with place names, activity segments |

You can drop single files, several files, a whole folder, or the Takeout `.zip` as-is. Files from
different sources are merged: raw fixes provide road-level geometry, and Google's activity
segments label them with a travel mode.

## Running

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # parser + pipeline unit tests
npm run build      # static site in dist/ — host it anywhere
```

Click **Try with sample data** on the start screen to see a fictional four-month history
(Amsterdam commutes, a road trip to Brussels and Paris, flights to Barcelona).

## How it works

```
File(s) ──► Web Worker ─┬─ parsers.ts    detect format, normalise to points / segments / visits
                        ├─ pipeline.ts   build tracks, label travel mode, infer flights,
                        │                simplify, attribute time to cities per day
                        └─ cityIndex.ts  offline reverse geocoder (public/cities.tsv)
          ◄── GeoJSON routes + compact typed arrays
App ─► aggregate.ts (per date range) ─► MapView (MapLibre GL, zoom-driven layer crossfade)
```

- **Tracks:** fixes are sorted, de-duplicated, and split on long pauses, stays at places, or
  changes of activity segment. GPS jitter and impossible jumps are dropped, then each track is
  simplified (Douglas–Peucker, 4 m) to keep the map fast with millions of points.
- **Fallbacks:** if a trip has no GPS detail, Google's waypoint path is used, or a dashed straight
  line from start to end. Flights become great-circle arcs; unlabelled flights are inferred from
  long fast jumps between fixes.
- **Cities:** `public/cities.tsv` (~47k places with population ≥ 5,000, from GeoNames via the
  `all-the-cities` package) is used to attribute every stay and fix to a city without calling an
  online geocoder. Larger cities get a larger catchment, so suburbs count towards their metro.

## Maintenance scripts

```bash
npm run build:cities           # regenerate public/cities.tsv from all-the-cities
node scripts/make-sample.mjs   # regenerate public/sample-timeline.json (uses public OSRM routing)
```

## Limitations

- Very large `Records.json` files (≈ 1 GB+) may exceed the browser's memory, since the file is
  parsed as one JSON document.
- City attribution uses a nearest-city heuristic; at borders or in sparsely populated areas the
  chosen town can be off.
- The processed data isn't persisted; reload the page and drop the file again.
