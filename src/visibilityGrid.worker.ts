import { calculateVisibility, VisibilityError, visibilityStateForErrorCode } from "../shared/visibilityMath";
import { MAX_GRID_CELLS, resolveGridPlan } from "./gridProtocol";
import type { GridCell, GridComputeRequest, GridResultMessage } from "./gridProtocol";

const MAX_CELLS = MAX_GRID_CELLS;
const YIELD_INTERVAL_MS = 24;
const MAX_CACHE_ENTRIES = 120_000;

type CellResult = Pick<GridCell, "state" | "q" | "v">;

let activeRequestId = 0;
let cacheDate = "";
const cellCache = new Map<string, CellResult>();

self.addEventListener("message", (event: MessageEvent<GridComputeRequest>) => {
  const request = event.data;
  if (request.type !== "compute") {
    return;
  }
  activeRequestId = request.id;
  void computeGrid(request);
});

async function computeGrid(request: GridComputeRequest): Promise<void> {
  if (cacheDate !== request.date || cellCache.size > MAX_CACHE_ENTRIES) {
    cellCache.clear();
    cacheDate = request.date;
  }

  const plan = resolveGridPlan(request.bounds, request.zoom, MAX_CELLS);
  const { step, south, north, segments } = plan;

  const cells: GridCell[] = [];
  let truncated = false;
  let lastYield = performance.now();

  outer: for (let lat = south; lat < north - 1e-9; lat += step) {
    const cellNorth = Math.min(89, lat + step);
    const sampleLat = clamp((lat + cellNorth) / 2, -89.9, 89.9);
    for (const segment of segments) {
      for (let lng = segment.west; lng < segment.east - 1e-9; lng += step) {
        if (cells.length >= MAX_CELLS) {
          truncated = true;
          break outer;
        }

        const cellEast = Math.min(180, lng + step);
        const sampleLng = clamp((lng + cellEast) / 2, -180, 180);
        cells.push({
          south: lat,
          north: cellNorth,
          west: lng,
          east: cellEast,
          ...cellResult(request.date, sampleLat, sampleLng)
        });

        if (performance.now() - lastYield > YIELD_INTERVAL_MS) {
          await yieldToMessageQueue();
          if (request.id !== activeRequestId) {
            return;
          }
          lastYield = performance.now();
        }
      }
    }
  }

  if (request.id !== activeRequestId) {
    return;
  }

  const result: GridResultMessage = { type: "grid", id: request.id, cells, truncated };
  self.postMessage(result);
}

function cellResult(date: string, lat: number, lng: number): CellResult {
  const key = `${lat}|${lng}`;
  const cached = cellCache.get(key);
  if (cached) {
    return cached;
  }

  let result: CellResult;
  try {
    const visibility = calculateVisibility({ date, lat, lng, elevationMeters: 0 });
    result = {
      state: visibility.ephemeris.diagnostics.state.code,
      q: visibility.criteria.yallop.q,
      v: visibility.criteria.odeh.v
    };
  } catch (error) {
    result = {
      state: error instanceof VisibilityError ? visibilityStateForErrorCode(error.code).code : "UNKNOWN"
    };
  }

  cellCache.set(key, result);
  return result;
}

function yieldToMessageQueue(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
