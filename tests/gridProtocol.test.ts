import { describe, expect, it } from "vitest";
import { MAX_GRID_CELLS, longitudeSegments, resolveGridPlan } from "../src/gridProtocol";

describe("longitudeSegments", () => {
  it("passes through a range already inside [-180, 180]", () => {
    expect(longitudeSegments(-104, -30)).toEqual([{ west: -104, east: -30 }]);
  });

  it("covers the full world when the viewport spans 360 degrees or more", () => {
    expect(longitudeSegments(-540, 540)).toEqual([{ west: -180, east: 180 }]);
  });

  it("normalizes a viewport that lives entirely in a wrapped copy", () => {
    expect(longitudeSegments(-400, -250)).toEqual([{ west: -40, east: 110 }]);
  });

  it("splits a viewport that straddles the antimeridian", () => {
    expect(longitudeSegments(150, 210)).toEqual([
      { west: 150, east: 180 },
      { west: -180, east: -150 }
    ]);
  });

  it("splits a wrapped viewport that straddles the antimeridian", () => {
    expect(longitudeSegments(-220, -150)).toEqual([
      { west: 140, east: 180 },
      { west: -180, east: -150 }
    ]);
  });
});

describe("resolveGridPlan", () => {
  it("dynamically increases step on wide/zoomed-out bounds instead of exceeding MAX_GRID_CELLS", () => {
    const globalBounds = { south: -89, north: 89, west: -180, east: 180 };
    for (const zoom of [2, 3, 4, 5, 6, 8]) {
      const plan = resolveGridPlan(globalBounds, zoom, MAX_GRID_CELLS);
      expect(plan.estimatedCells).toBeLessThanOrEqual(MAX_GRID_CELLS);
      expect(plan.south).toBe(-89);
      expect(plan.north).toBe(89);
      expect(plan.segments).toEqual([{ west: -180, east: 180 }]);
    }
    // Zoom 5 base step is 2 (16,020 cells worldwide), so it must coarsen to stay within 6,000
    const z5Plan = resolveGridPlan(globalBounds, 5, MAX_GRID_CELLS);
    expect(z5Plan.step).toBeGreaterThan(2);
  });

  it("keeps fine step when zoomed into a small viewport", () => {
    const localPlan = resolveGridPlan({ south: 35, north: 45, west: -110, east: -95 }, 7, MAX_GRID_CELLS);
    expect(localPlan.step).toBe(0.5);
    expect(localPlan.estimatedCells).toBeLessThanOrEqual(MAX_GRID_CELLS);
  });
});
