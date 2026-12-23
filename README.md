# Lunar Crescent Visibility Map

See where in the world the first thin crescent Moon after a new moon should be visible, and where to look for it from your own spot.

Live app: **[lunar-visibility.pages.dev](https://lunar-visibility.pages.dev)**

The forecast uses two published criteria, Yallop q and Odeh V. Real sightings still depend on haze, a clear horizon, eyesight, experience, and knowing exactly where to look.

## What It Does

- **Global visibility map:** Plots sea-level visibility zones across a Leaflet map using either **Yallop q** (zones A–F) or **Odeh V** (zones A–D), with non-applicable states flagged (no evening window, below visibility limit, out of model range, or unknown). Supports date stepping, jumping to the next new moon, switching criteria, and exporting the current viewport as a PNG.
- **Point ephemeris readout:** Click the map, use browser geolocation, or enter coordinates and elevation to query `/api/visibility`. Displays both Yallop q and Odeh V verdicts, Yallop's best viewing time (sunset + 4/9 of the sunset-to-moonset lag), approximate Moon age, sunset-to-moonset window, topocentric ARCV/DAZ angles, and crescent width in arcminutes.
- **First-Person Sky Finder:** Interactive 76°-FOV horizon view at the computed best viewing time. Draws the twilight gradient, sunset glow, 0° horizon with compass ticks, altitude gridlines, Sun azimuth/altitude marker (including a below-horizon indicator), and an oriented Moon crescent with arm's-length hand-measure guidance (fingers/fists high and degrees left or right of sunset). Drag horizontally or use `←`/`→` arrow keys (`Shift` for 15° steps) to scan 360°, and press `Home`, `0`, `Esc`, or the **Center** button to snap back to the Moon.

## Local Development

You need [Node.js](https://nodejs.org) 22.12 or later. Run the two servers in separate terminals.

```bash
npm install
npm run dev:worker   # point ephemeris API on http://127.0.0.1:8787
npm run dev          # Vite frontend on http://127.0.0.1:5173 (proxies /api)
```

Open `http://127.0.0.1:5173`. The map defaults to Centennial, Colorado (`1777 m`), and the date defaults to the first-sighting evening of the next astronomical new moon.

## Tests and Checks

```bash
npm run typecheck
npm test
```

## API

```bash
curl "http://127.0.0.1:8787/api/visibility?date=2026-03-19&lat=39.5807&lng=-104.8772&elevationMeters=1777"
```

The Worker is intentionally point-based so Cloudflare Free CPU limits are respected. The browser Web Worker generates map grids and applies Yallop/Odeh classification client-side; grid cells are cached per date so panning back over an area is instant.

Other routes: `/api/openapi.json` (full OpenAPI document) and `/api/schema` (the `VisibilityResponse` schema).

## Deployment

GitHub Actions deploy on pushes to `main` and expect two repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

`worker.yml` deploys the Worker when `worker/**`, `shared/**`, or `openapi.json` change. `pages.yml` builds `dist/` and deploys it as the `lunar-visibility` Pages project when `src/**` or `shared/**` change. Changes to the npm package files run both.

## License

[MIT](LICENSE)
