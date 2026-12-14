import { afterEach, describe, expect, it, vi } from "vitest";
import type { VisibilityResponse } from "../shared/types";
import { calculateVisibility } from "../shared/visibilityMath";
import { SkyFinder, type SkyFinderElements } from "../src/skyFinder";
import {
  altitudeToHandMeasure,
  azimuthToCardinal,
  azimuthToCompass16,
  buildCrescentPath,
  computeCrescentTiltDeg,
  computeSkyViewLayout,
  hasValidSkyEphemeris,
  normalizeAzimuth,
  shortestSignedAzDelta,
  SKY_FINDER_FOV_DEG,
  SKY_FINDER_MIN_ALT_DEG
} from "../src/skyFinderMath";

function makeResponse(overrides?: {
  moonAz?: number;
  moonAlt?: number;
  sunAz?: number;
  sunAlt?: number;
  moonPhaseDeg?: number;
  bestTimeUtc?: string;
}): VisibilityResponse {
  const moonAz = overrides?.moonAz ?? 254;
  const moonAlt = overrides?.moonAlt ?? 7.2;
  const sunAz = overrides?.sunAz ?? 260;
  const sunAlt = overrides?.sunAlt ?? -3.8;
  const moonPhaseDeg = overrides?.moonPhaseDeg ?? 18;
  const bestTimeUtc = overrides?.bestTimeUtc ?? "2026-03-20T01:42:00.000Z";

  return {
    input: {
      date: "2026-03-19",
      lat: 39.5807,
      lng: -104.8772,
      elevationMeters: 1777
    },
    times: {
      sunsetUtc: "2026-03-20T01:12:00.000Z",
      moonsetUtc: "2026-03-20T02:20:00.000Z",
      bestTimeUtc,
      lagMinutes: 68
    },
    ephemeris: {
      sun: {
        altitudeDeg: sunAlt,
        azimuthDeg: sunAz,
        rightAscensionHours: 0,
        declinationDeg: 0,
        distanceAu: 1
      },
      moon: {
        altitudeDeg: moonAlt,
        azimuthDeg: moonAz,
        rightAscensionHours: 1,
        declinationDeg: 5,
        distanceAu: 0.00257
      },
      arcvDeg: moonAlt - sunAlt,
      dazDeg: shortestSignedAzDelta(moonAz, sunAz),
      arclDeg: 14,
      crescentWidthArcMin: 0.45,
      moonPhaseDeg,
      diagnostics: {
        state: {
          code: "VISIBLE_MODEL",
          label: "Criterion applies",
          color: "#64748b",
          detail: "Inside domain."
        },
        moonApparentAltitudeDeg: moonAlt,
        sunApparentAltitudeDeg: sunAlt,
        moonAirmass: 7.4,
        waxingEveningCrescent: true,
        danjonLimited: false,
        modelApplicable: true,
        modelWarning: null
      }
    },
    criteria: {
      yallop: { q: 0.25, zone: "A", label: "Easily visible unaided", color: "#2dd4a4" },
      odeh: { v: 6.2, zone: "A", label: "Visible unaided", color: "#2dd4a4" }
    }
  };
}

describe("compass and azimuth math", () => {
  it("normalizes azimuth into [0, 360) without negative zero", () => {
    expect(normalizeAzimuth(0)).toBe(0);
    expect(normalizeAzimuth(-0)).toBe(0);
    expect(normalizeAzimuth(360)).toBe(0);
    expect(normalizeAzimuth(-10)).toBe(350);
    expect(normalizeAzimuth(725)).toBe(5);
  });

  it("maps azimuths to 16-point compass labels with wrap-around", () => {
    expect(azimuthToCompass16(0)).toBe("N");
    expect(azimuthToCompass16(359.9)).toBe("N");
    expect(azimuthToCompass16(348.75)).toBe("N");
    expect(azimuthToCompass16(-10)).toBe("N");
    expect(azimuthToCompass16(22.5)).toBe("NNE");
    expect(azimuthToCompass16(90)).toBe("E");
    expect(azimuthToCompass16(180)).toBe("S");
    expect(azimuthToCompass16(247.5)).toBe("WSW");
    expect(azimuthToCompass16(254)).toBe("WSW");
    expect(azimuthToCompass16(270)).toBe("W");
    expect(azimuthToCompass16(-90)).toBe("W");
    expect(azimuthToCompass16(337.5)).toBe("NNW");
  });

  it("maps azimuths to 8-point cardinal labels with wrap-around", () => {
    expect(azimuthToCardinal(0)).toBe("N");
    expect(azimuthToCardinal(359)).toBe("N");
    expect(azimuthToCardinal(45)).toBe("NE");
    expect(azimuthToCardinal(135)).toBe("SE");
    expect(azimuthToCardinal(225)).toBe("SW");
    expect(azimuthToCardinal(-45)).toBe("NW");
  });

  it("computes shortest signed azimuth delta across North", () => {
    expect(shortestSignedAzDelta(355, 5)).toBe(10);
    expect(shortestSignedAzDelta(5, 355)).toBe(-10);
    expect(shortestSignedAzDelta(359, 2)).toBe(3);
    expect(shortestSignedAzDelta(2, 359)).toBe(-3);
    expect(shortestSignedAzDelta(260, 254)).toBe(-6);
    expect(shortestSignedAzDelta(254, 260)).toBe(6);
    expect(shortestSignedAzDelta(10, 10)).toBe(0);
    expect(shortestSignedAzDelta(0, 180)).toBe(180);
    expect(shortestSignedAzDelta(0, 360)).toBe(0);
  });
});

describe("altitudeToHandMeasure", () => {
  it("maps altitude ranges to intuitive arm's-length hand cues", () => {
    expect(altitudeToHandMeasure(-1)).toBe("below horizon");
    expect(altitudeToHandMeasure(0)).toBe("below horizon");
    expect(altitudeToHandMeasure(0.8)).toBe("just above horizon (~1 finger)");
    expect(altitudeToHandMeasure(2.2)).toBe("~2 fingers");
    expect(altitudeToHandMeasure(4.5)).toBe("~3 fingers");
    expect(altitudeToHandMeasure(7.2)).toBe("~4 fingers");
    expect(altitudeToHandMeasure(10)).toBe("~1 fist");
    expect(altitudeToHandMeasure(15)).toBe("~1.5 fists");
    expect(altitudeToHandMeasure(20)).toBe("~1 hand span");
    expect(altitudeToHandMeasure(28)).toBe("high above horizon");
  });
});

describe("computeCrescentTiltDeg", () => {
  it("points belly straight down (0°) when Moon is directly above Sun", () => {
    expect(computeCrescentTiltDeg(260, -4, 260, 8)).toBeCloseTo(0, 6);
  });

  it("tilts belly down-right (negative SVG angle) when Sun is right of Moon", () => {
    const tilt = computeCrescentTiltDeg(270, -4, 260, 8);
    expect(tilt).toBeLessThan(-25);
    expect(tilt).toBeGreaterThan(-65);
  });

  it("flips cleanly for Southern Hemisphere when Sun is left of Moon", () => {
    const northTilt = computeCrescentTiltDeg(270, -4, 260, 8);
    const southTilt = computeCrescentTiltDeg(250, -4, 260, 8);
    expect(southTilt).toBeGreaterThan(25);
    expect(southTilt).toBeLessThan(65);
    expect(southTilt).toBeCloseTo(-northTilt, 6);
  });

  it("handles azimuth wrap-around across North identically", () => {
    const wrapped = computeCrescentTiltDeg(2, -4, 358, 8);
    const unwrapped = computeCrescentTiltDeg(102, -4, 98, 8);
    expect(wrapped).toBeCloseTo(unwrapped, 6);
  });

  it("produces opposite crescent tilt signs in Northern vs Southern mid-latitudes on a real sighting date", () => {
    const colorado = calculateVisibility({
      date: "2026-03-20",
      lat: 39.5807,
      lng: -104.8772,
      elevationMeters: 1777
    });
    const sydney = calculateVisibility({
      date: "2026-03-20",
      lat: -33.8688,
      lng: 151.2093,
      elevationMeters: 10
    });
    const northLayout = computeSkyViewLayout(colorado);
    const southLayout = computeSkyViewLayout(sydney);

    // Northern evening crescent tilts down-right (< 0); Southern evening crescent tilts down-left (> 0).
    expect(northLayout.moon.crescentTiltDeg).toBeLessThan(0);
    expect(southLayout.moon.crescentTiltDeg).toBeGreaterThan(0);
  });
});

describe("buildCrescentPath", () => {
  it("builds valid SVG path commands across thin crescent, quarter, and gibbous phases", () => {
    const thin = buildCrescentPath(8.5, 0.01);
    const quarter = buildCrescentPath(8.5, 0.5);
    const gibbous = buildCrescentPath(8.5, 0.85);

    expect(thin).toContain("A 8.5 8.5 0 0 0 8.5 0");
    expect(thin).toContain("0 0 1 -8.5 0 Z");
    expect(quarter).toContain("L -8.5 0 Z");
    expect(gibbous).toContain("0 0 0 -8.5 0 Z");
  });

  it("guards against non-finite or non-positive inputs without emitting NaN", () => {
    const badRadius = buildCrescentPath(Number.NaN, 0.3);
    const badFraction = buildCrescentPath(8.5, Number.NaN);
    const infInputs = buildCrescentPath(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);
    const nonPositiveRadius = buildCrescentPath(-5, 0.4);

    for (const path of [badRadius, badFraction, infInputs, nonPositiveRadius]) {
      expect(path).not.toContain("NaN");
      expect(path).not.toContain("Infinity");
      expect(path.startsWith("M ")).toBe(true);
      expect(path.endsWith(" Z")).toBe(true);
    }
  });
});

describe("hasValidSkyEphemeris", () => {
  it("accepts valid finite ephemeris and rejects non-finite required fields", () => {
    expect(hasValidSkyEphemeris(makeResponse())).toBe(true);
    expect(hasValidSkyEphemeris(makeResponse({ moonAz: Number.NaN }))).toBe(false);
    expect(hasValidSkyEphemeris(makeResponse({ sunAz: Number.POSITIVE_INFINITY }))).toBe(false);
    expect(hasValidSkyEphemeris(makeResponse({ moonAlt: Number.NaN }))).toBe(false);
    expect(hasValidSkyEphemeris(makeResponse({ sunAlt: Number.NEGATIVE_INFINITY }))).toBe(false);
    expect(hasValidSkyEphemeris(makeResponse({ moonPhaseDeg: Number.NaN }))).toBe(false);
  });
});

describe("computeSkyViewLayout", () => {
  it("projects a standard evening crescent with clear guidance and framing", () => {
    const response = makeResponse({ moonAz: 254, moonAlt: 7.2, sunAz: 260, sunAlt: -3.8 });
    const layout = computeSkyViewLayout(response);

    expect(layout.fovDeg).toBe(SKY_FINDER_FOV_DEG);
    expect(layout.minAltDeg).toBe(SKY_FINDER_MIN_ALT_DEG);
    expect(layout.maxAltDeg).toBe(24);
    expect(layout.horizonY).toBeCloseTo(24 / 30, 6);
    expect(layout.isPanned).toBe(false);
    expect(layout.moon.aboveHorizon).toBe(true);
    expect(layout.moon.inView).toBe(true);
    expect(layout.sun.inView).toBe(true);
    expect(layout.moon.x).toBeLessThan(layout.sun.x);
    expect(layout.moon.y).toBeLessThan(layout.horizonY);
    expect(layout.sun.y).toBeGreaterThan(layout.horizonY);
    expect(layout.guidance).toBe("Face WSW (254°) · 7.2° high (~4 fingers) · 6° left of sunset");
    expect(layout.altitudeLines.map((l) => l.altitudeDeg)).toEqual([5, 10, 15, 20]);
    expect(layout.compassTicks.some((t) => t.label === "W")).toBe(true);
    expect(layout.compassTicks.some((t) => t.label === "SW")).toBe(true);
    // Compass ticks must be ordered left to right.
    for (let i = 1; i < layout.compassTicks.length; i += 1) {
      expect(layout.compassTicks[i].x).toBeGreaterThan(layout.compassTicks[i - 1].x);
    }
  });

  it("auto-scales vertical altitude range for a high Moon above 24° while preserving ground band", () => {
    const response = makeResponse({ moonAz: 240, moonAlt: 31.4, sunAz: 265, sunAlt: -6 });
    const layout = computeSkyViewLayout(response);

    expect(layout.maxAltDeg).toBe(40);
    expect(layout.minAltDeg).toBe(-10);
    expect(layout.horizonY).toBeLessThanOrEqual(0.8);
    expect(layout.horizonY).toBeCloseTo(0.8, 6);
    expect(layout.moon.inView).toBe(true);
    expect(layout.moon.y).toBeGreaterThan(0);
    expect(layout.moon.y).toBeLessThan(layout.horizonY);
    expect(layout.altitudeLines.map((l) => l.altitudeDeg)).toEqual([5, 10, 15, 20, 25, 30, 35]);

    const veryHigh = computeSkyViewLayout(makeResponse({ moonAlt: 52 }));
    expect(veryHigh.maxAltDeg).toBe(60);
    expect(veryHigh.minAltDeg).toBe(-15);
    expect(veryHigh.horizonY).toBeLessThanOrEqual(0.8);
    expect(veryHigh.horizonY).toBeCloseTo(0.8, 6);
    expect(veryHigh.altitudeLines.map((l) => l.altitudeDeg)).toEqual([10, 20, 30, 40, 50]);

    const nearZenith = computeSkyViewLayout(makeResponse({ moonAlt: 80 }));
    expect(nearZenith.maxAltDeg).toBe(90);
    expect(nearZenith.minAltDeg).toBe(-22.5);
    expect(nearZenith.horizonY).toBeLessThanOrEqual(0.8);
    expect(nearZenith.horizonY).toBeCloseTo(0.8, 6);
    expect(nearZenith.moon.inView).toBe(true);
  });

  it("falls back safely without emitting NaN when given non-finite ephemeris values", () => {
    const broken = makeResponse({
      moonAz: Number.NaN,
      moonAlt: Number.NaN,
      sunAz: Number.POSITIVE_INFINITY,
      sunAlt: Number.NEGATIVE_INFINITY,
      moonPhaseDeg: Number.NaN
    });
    const layout = computeSkyViewLayout(broken, Number.NaN);

    expect(Number.isFinite(layout.centerAzDeg)).toBe(true);
    expect(Number.isFinite(layout.horizonY)).toBe(true);
    expect(Number.isFinite(layout.moon.x)).toBe(true);
    expect(Number.isFinite(layout.moon.y)).toBe(true);
    expect(Number.isFinite(layout.moon.crescentTiltDeg)).toBe(true);
    expect(Number.isFinite(layout.moon.illuminatedFraction)).toBe(true);
    expect(Number.isFinite(layout.sun.x)).toBe(true);
    expect(Number.isFinite(layout.sun.y)).toBe(true);
    expect(layout.guidance).not.toContain("NaN");
    expect(layout.ariaLabel).not.toContain("NaN");
  });

  it("handles a Moon below the horizon cleanly", () => {
    const response = makeResponse({ moonAz: 258, moonAlt: -1.6, sunAz: 262, sunAlt: -4.2 });
    const layout = computeSkyViewLayout(response);

    expect(layout.moon.aboveHorizon).toBe(false);
    expect(layout.moon.y).toBeGreaterThan(layout.horizonY);
    expect(layout.moon.handMeasure).toBe("below horizon");
    expect(layout.guidance).toBe("Moon is below the horizon at best time");
    expect(layout.ariaLabel).toContain("Moon is below the horizon at best time");

    // Near-zero negative altitude should not format as "-0.0°" or "360°".
    const grazing = computeSkyViewLayout(makeResponse({ moonAz: 359.7, moonAlt: -0.01, sunAlt: -0.01 }));
    expect(grazing.ariaLabel).not.toContain("-0.0°");
    expect(grazing.ariaLabel).not.toContain("360°");
  });

  it("handles North 0°/360° wrap-around seamlessly", () => {
    const response = makeResponse({ moonAz: 356, moonAlt: 5.5, sunAz: 4, sunAlt: -2.5 });
    const layout = computeSkyViewLayout(response);

    const northTick = layout.compassTicks.find((t) => t.azimuthDeg === 0);
    expect(northTick).toBeDefined();
    expect(northTick?.label).toBe("N");
    expect(layout.moon.x).toBeLessThan(northTick!.x);
    expect(layout.sun.x).toBeGreaterThan(northTick!.x);
    expect(layout.moon.relativeToSunAzDeg).toBe(-8);
    expect(layout.guidance).toContain("Face N (356°)");
    expect(layout.guidance).toContain("8° left of sunset");
  });

  it("reports directly above sunset when Sun and Moon azimuths align", () => {
    const response = makeResponse({ moonAz: 265.2, moonAlt: 9.0, sunAz: 265.0, sunAlt: -3.5 });
    const layout = computeSkyViewLayout(response);

    expect(layout.guidance).toContain("directly above sunset");
  });

  it("wraps pan offset cleanly into [-180, 180] and tracks off-screen Moon", () => {
    const response = makeResponse({ moonAz: 254, moonAlt: 7.2, sunAz: 260, sunAlt: -3.8 });
    const base = computeSkyViewLayout(response, 0);
    const pannedRight = computeSkyViewLayout(response, 90);
    const wrappedFullTurn = computeSkyViewLayout(response, 360);
    const wrappedPastHalf = computeSkyViewLayout(response, 200);

    expect(pannedRight.isPanned).toBe(true);
    expect(pannedRight.panOffsetDeg).toBe(90);
    expect(pannedRight.centerAzDeg).toBeCloseTo(normalizeAzimuth(base.baseCenterAzDeg + 90), 6);
    expect(pannedRight.moon.inView).toBe(false);

    expect(wrappedFullTurn.panOffsetDeg).toBe(0);
    expect(wrappedFullTurn.isPanned).toBe(false);
    expect(wrappedFullTurn.centerAzDeg).toBeCloseTo(base.centerAzDeg, 6);

    expect(wrappedPastHalf.panOffsetDeg).toBe(-160);
    expect(wrappedPastHalf.isPanned).toBe(true);
  });

  it("centers directly on Moon when Sun is far away in azimuth", () => {
    const response = makeResponse({ moonAz: 160, moonAlt: 22, sunAz: 260, sunAlt: -5 });
    const layout = computeSkyViewLayout(response);

    expect(layout.baseCenterAzDeg).toBe(160);
    expect(layout.moon.x).toBeCloseTo(0.5, 6);
    expect(layout.sun.inView).toBe(false);
  });
});

interface FakeNode {
  tagName: string;
  attributes: Map<string, string>;
  children: FakeNode[];
  listeners: Map<string, Array<(event: unknown) => void>>;
  dataset: Record<string, string | undefined>;
  textContent: string;
  title: string;
  hidden: boolean;
  disabled: boolean;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  append(...nodes: FakeNode[]): void;
  replaceChildren(...nodes: FakeNode[]): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  dispatch(type: string, event?: Record<string, unknown>): void;
  focus(): void;
  getBoundingClientRect(): { width: number; height: number };
  setPointerCapture?: (pointerId: number) => void;
  releasePointerCapture?: (pointerId: number) => void;
  hasPointerCapture?: (pointerId: number) => boolean;
}

function createFakeNode(tagName: string): FakeNode {
  const node: FakeNode = {
    tagName,
    attributes: new Map<string, string>(),
    children: [],
    listeners: new Map<string, Array<(event: unknown) => void>>(),
    dataset: {},
    textContent: "",
    title: "",
    hidden: false,
    disabled: false,
    setAttribute(name: string, value: string) {
      node.attributes.set(name, value);
    },
    getAttribute(name: string) {
      return node.attributes.get(name) ?? null;
    },
    append(...nodes: FakeNode[]) {
      node.children.push(...nodes);
    },
    replaceChildren(...nodes: FakeNode[]) {
      node.children = [...nodes];
    },
    addEventListener(type: string, listener: (event: unknown) => void) {
      const list = node.listeners.get(type) ?? [];
      list.push(listener);
      node.listeners.set(type, list);
    },
    dispatch(type: string, event: Record<string, unknown> = {}) {
      const listeners = node.listeners.get(type) ?? [];
      for (const listener of listeners) {
        listener(event);
      }
    },
    focus: vi.fn(),
    getBoundingClientRect: () => ({ width: 360, height: 190 })
  };
  return node;
}

function findNodes(root: FakeNode, predicate: (node: FakeNode) => boolean): FakeNode[] {
  const results: FakeNode[] = [];
  const visit = (node: FakeNode) => {
    if (predicate(node)) {
      results.push(node);
    }
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return results;
}

function createSkyFinderHarness(options?: {
  withPointerCapture?: boolean;
  throwOnPointerCapture?: boolean;
}) {
  const originalDocument = globalThis.document;
  (globalThis as { document?: unknown }).document = {
    createElementNS: (_ns: string, tag: string) => createFakeNode(tag)
  };

  const viewport = createFakeNode("div");
  const svg = createFakeNode("svg");
  const guidance = createFakeNode("p");
  const bestTimeBadge = createFakeNode("span");
  const centerButton = createFakeNode("button");

  const captured = new Set<number>();
  const setPointerCaptureSpy = vi.fn((id: number) => {
    if (options?.throwOnPointerCapture) {
      throw new Error("capture failed");
    }
    captured.add(id);
  });
  const releasePointerCaptureSpy = vi.fn((id: number) => {
    if (options?.throwOnPointerCapture) {
      throw new Error("release failed");
    }
    captured.delete(id);
  });
  const hasPointerCaptureSpy = vi.fn((id: number) => captured.has(id));

  if (options?.withPointerCapture !== false) {
    viewport.setPointerCapture = setPointerCaptureSpy;
    viewport.releasePointerCapture = releasePointerCaptureSpy;
    viewport.hasPointerCapture = hasPointerCaptureSpy;
  }

  const elements: SkyFinderElements = {
    viewport: viewport as unknown as HTMLElement,
    svg: svg as unknown as SVGSVGElement,
    guidance: guidance as unknown as HTMLElement,
    bestTimeBadge: bestTimeBadge as unknown as HTMLElement,
    centerButton: centerButton as unknown as HTMLButtonElement
  };

  const skyFinder = new SkyFinder(elements);

  return {
    skyFinder,
    viewport,
    svg,
    guidance,
    bestTimeBadge,
    centerButton,
    setPointerCaptureSpy,
    releasePointerCaptureSpy,
    hasPointerCaptureSpy,
    restore: () => {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  };
}

describe("SkyFinder component guards and interactions", () => {
  const restorers: Array<() => void> = [];

  afterEach(() => {
    while (restorers.length > 0) {
      restorers.pop()?.();
    }
  });

  it("clears to unavailable state when update receives non-finite ephemeris fields", () => {
    const harness = createSkyFinderHarness();
    restorers.push(harness.restore);

    harness.skyFinder.update(makeResponse({ moonAlt: Number.NaN }));

    expect(harness.guidance.textContent).toBe("Sky position unavailable for this date and location.");
    expect(harness.bestTimeBadge.textContent).toBe("–");
    expect(harness.bestTimeBadge.title).toBe("");
    expect(harness.centerButton.hidden).toBe(true);
    expect(harness.svg.getAttribute("aria-label")).toContain(
      "Sky position unavailable for this date and location."
    );
  });

  it("omits Invalid Date tooltip when bestTimeUtc is invalid or empty", () => {
    const harness = createSkyFinderHarness();
    restorers.push(harness.restore);

    harness.skyFinder.update(makeResponse({ bestTimeUtc: "not-a-valid-date" }));
    expect(harness.bestTimeBadge.textContent).toBe("–");
    expect(harness.bestTimeBadge.title).toBe("");
    expect(harness.bestTimeBadge.title).not.toContain("Invalid Date");

    harness.skyFinder.update(makeResponse({ bestTimeUtc: "" }));
    expect(harness.bestTimeBadge.textContent).toBe("–");
    expect(harness.bestTimeBadge.title).toBe("");

    const validIso = "2026-03-20T01:42:00.000Z";
    harness.skyFinder.update(makeResponse({ bestTimeUtc: validIso }));
    expect(harness.bestTimeBadge.textContent).toContain("01:42 UTC");
    expect(harness.bestTimeBadge.title).toContain(validIso);
    expect(harness.bestTimeBadge.title).not.toContain("Invalid Date");
  });

  it("wraps long placeholder messages cleanly in SVG tspans while keeping full guidance and aria-label", () => {
    const harness = createSkyFinderHarness();
    restorers.push(harness.restore);

    const longMessage =
      "No sunset occurred on this date at this high-latitude location, so an evening crescent sky view is unavailable.";
    harness.skyFinder.clear(longMessage);

    const tspans = findNodes(harness.svg, (n) => n.tagName === "tspan");
    expect(tspans.length).toBeGreaterThanOrEqual(2);
    expect(tspans.length).toBeLessThanOrEqual(3);
    for (const tspan of tspans) {
      expect(tspan.textContent.length).toBeLessThanOrEqual(38);
    }
    expect(harness.guidance.textContent).toBe(longMessage);
    expect(harness.svg.getAttribute("aria-label")).toBe(
      `Horizon sky finder unavailable: ${longMessage}`
    );
  });

  it("cleans up pointer drag state on lostpointercapture, clear(), and missing/throwing capture APIs", () => {
    const harness = createSkyFinderHarness();
    restorers.push(harness.restore);
    harness.skyFinder.update(makeResponse());

    // Start drag then lose pointer capture
    harness.viewport.dispatch("pointerdown", {
      isPrimary: true,
      pointerType: "mouse",
      button: 0,
      pointerId: 7,
      clientX: 180
    });
    expect(harness.viewport.dataset.dragging).toBe("true");
    expect(harness.setPointerCaptureSpy).toHaveBeenCalledWith(7);

    harness.viewport.dispatch("lostpointercapture", { pointerId: 7 });
    expect(harness.viewport.dataset.dragging).toBeUndefined();
    expect(harness.centerButton.hidden).toBe(true);

    // Subsequent pointermove must not pan once drag was reset
    harness.viewport.dispatch("pointermove", { pointerId: 7, clientX: 60 });
    expect(harness.centerButton.hidden).toBe(true);

    // Start drag then clear() mid-drag
    harness.viewport.dispatch("pointerdown", {
      isPrimary: true,
      pointerType: "mouse",
      button: 0,
      pointerId: 8,
      clientX: 180
    });
    expect(harness.viewport.dataset.dragging).toBe("true");
    harness.skyFinder.clear("Temporary error");
    expect(harness.viewport.dataset.dragging).toBeUndefined();
    expect(harness.releasePointerCaptureSpy).toHaveBeenCalledWith(8);

    // Works cleanly without pointer capture methods or when capture throws
    const noCapture = createSkyFinderHarness({ withPointerCapture: false });
    restorers.push(noCapture.restore);
    noCapture.skyFinder.update(makeResponse());
    expect(() => {
      noCapture.viewport.dispatch("pointerdown", {
        isPrimary: true,
        pointerType: "mouse",
        button: 0,
        pointerId: 1,
        clientX: 180
      });
      noCapture.viewport.dispatch("pointerup", { pointerId: 1 });
    }).not.toThrow();

    const throwingCapture = createSkyFinderHarness({ throwOnPointerCapture: true });
    restorers.push(throwingCapture.restore);
    throwingCapture.skyFinder.update(makeResponse());
    expect(() => {
      throwingCapture.viewport.dispatch("pointerdown", {
        isPrimary: true,
        pointerType: "mouse",
        button: 0,
        pointerId: 2,
        clientX: 180
      });
      throwingCapture.viewport.dispatch("pointerup", { pointerId: 2 });
    }).not.toThrow();
    expect(throwingCapture.viewport.dataset.dragging).toBeUndefined();
  });

  it("marks the clickable off-screen Moon indicator with role=button and aria-label and recenters on click", () => {
    const harness = createSkyFinderHarness();
    restorers.push(harness.restore);
    harness.skyFinder.update(makeResponse());

    // Pan 60° right via Shift+ArrowRight (4 * 15°), moving Moon off-screen to the left
    for (let i = 0; i < 4; i += 1) {
      harness.viewport.dispatch("keydown", {
        key: "ArrowRight",
        shiftKey: true,
        preventDefault: vi.fn()
      });
    }

    const indicator = findNodes(
      harness.svg,
      (n) => n.tagName === "g" && n.getAttribute("role") === "button"
    );
    expect(indicator).toHaveLength(1);
    expect(indicator[0].getAttribute("aria-label")).toBe("Center view on Moon");
    expect(harness.centerButton.hidden).toBe(false);

    // Clicking the off-screen indicator recenters the view
    indicator[0].dispatch("click");
    expect(harness.centerButton.hidden).toBe(true);
  });
});
