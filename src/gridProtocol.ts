import type { VisibilityStateCode } from "../shared/types";

export interface GridComputeRequest {
  type: "compute";
  id: number;
  date: string;
  zoom: number;
  bounds: {
    south: number;
    north: number;
    west: number;
    east: number;
  };
}

/**
 * One map cell. `q` and `v` are present when the ephemeris computation
 * succeeded; cells that failed a horizon/search step carry only the state.
 */
export interface GridCell {
  south: number;
  west: number;
  north: number;
  east: number;
  state: VisibilityStateCode;
  q?: number;
  v?: number;
}

export interface GridResultMessage {
  type: "grid";
  id: number;
  cells: GridCell[];
  truncated: boolean;
}

export const MAX_GRID_CELLS = 6000;
const STEP_LADDER = [0.5, 1, 2, 3, 4, 6, 8, 12, 18, 36, 90, 180];

export interface GridPlan {
  step: number;
  south: number;
  north: number;
  segments: Array<{ west: number; east: number }>;
  estimatedCells: number;
}

export function stepForZoom(zoom: number): number {
  if (zoom <= 2) return 6;
  if (zoom <= 3) return 4;
  if (zoom <= 5) return 2;
  if (zoom <= 6) return 1;
  return 0.5;
}

export function resolveGridPlan(
  bounds: GridComputeRequest["bounds"],
  zoom: number,
  maxCells = MAX_GRID_CELLS
): GridPlan {
  const baseStep = stepForZoom(zoom);
  const candidates = STEP_LADDER.filter((candidate) => candidate >= baseStep);
  if (candidates.length === 0 || candidates[candidates.length - 1] !== 180) {
    candidates.push(180);
  }

  let fallback = buildGridPlan(bounds, candidates[candidates.length - 1]);
  for (const step of candidates) {
    const plan = buildGridPlan(bounds, step);
    fallback = plan;
    if (plan.estimatedCells <= maxCells) {
      return plan;
    }
  }
  return fallback;
}

function buildGridPlan(bounds: GridComputeRequest["bounds"], step: number): GridPlan {
  const south = clampLat(Math.floor(bounds.south / step) * step);
  const north = clampLat(Math.ceil(bounds.north / step) * step);
  const segments = longitudeSegments(bounds.west, bounds.east).map((segment) => ({
    west: Math.max(-180, Math.floor(segment.west / step) * step),
    east: Math.min(180, Math.ceil(segment.east / step) * step)
  }));

  const latRows = south < north ? Math.ceil((north - south) / step - 1e-9) : 0;
  let lngCols = 0;
  for (const segment of segments) {
    if (segment.west < segment.east) {
      lngCols += Math.ceil((segment.east - segment.west) / step - 1e-9);
    }
  }

  return {
    step,
    south,
    north,
    segments,
    estimatedCells: latRows * lngCols
  };
}

function clampLat(value: number): number {
  return Math.min(89, Math.max(-89, value));
}

/**
 * Normalize a raw Leaflet longitude range (which may extend beyond ±180 when
 * the viewport shows wrapped world copies) into one or two segments inside
 * [-180, 180] that cover the same real-world longitudes.
 */
export function longitudeSegments(west: number, east: number): Array<{ west: number; east: number }> {
  if (east - west >= 360) {
    return [{ west: -180, east: 180 }];
  }
  const wrappedWest = ((((west + 180) % 360) + 360) % 360) - 180;
  const wrappedEast = wrappedWest + (east - west);
  if (wrappedEast <= 180) {
    return [{ west: wrappedWest, east: wrappedEast }];
  }
  return [
    { west: wrappedWest, east: 180 },
    { west: -180, east: wrappedEast - 360 }
  ];
}
