import type { VisibilityResponse } from "../shared/types";

const COMPASS_16 = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW"
] as const;

const COMPASS_8 = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export const SKY_FINDER_FOV_DEG = 76;
export const SKY_FINDER_MIN_ALT_DEG = -6;

export interface ProjectedPoint {
  azimuthDeg: number;
  altitudeDeg: number;
  x: number;
  y: number;
  inView: boolean;
}

export interface AltitudeGridLine {
  altitudeDeg: number;
  y: number;
  label: string;
}

export interface CompassTick {
  azimuthDeg: number;
  x: number;
  major: boolean;
  cardinal: boolean;
  label: string | null;
}

export interface SkyViewLayout {
  centerAzDeg: number;
  baseCenterAzDeg: number;
  panOffsetDeg: number;
  isPanned: boolean;
  fovDeg: number;
  minAltDeg: number;
  maxAltDeg: number;
  horizonY: number;
  moon: ProjectedPoint & {
    aboveHorizon: boolean;
    compass16: string;
    handMeasure: string;
    crescentTiltDeg: number;
    illuminatedFraction: number;
    relativeToSunAzDeg: number;
  };
  sun: ProjectedPoint & {
    aboveHorizon: boolean;
    compass16: string;
  };
  altitudeLines: AltitudeGridLine[];
  compassTicks: CompassTick[];
  bestTimeUtc: string;
  guidance: string;
  ariaLabel: string;
}

export function normalizeAzimuth(azDeg: number): number {
  if (!Number.isFinite(azDeg)) {
    return 0;
  }
  const normalized = ((azDeg % 360) + 360) % 360;
  return normalized === 360 || normalized === 0 ? 0 : normalized;
}

export function azimuthToCompass16(azDeg: number): string {
  const normalized = normalizeAzimuth(azDeg);
  const index = Math.floor(((normalized + 11.25) % 360) / 22.5);
  return COMPASS_16[index];
}

export function azimuthToCardinal(azDeg: number): string {
  const normalized = normalizeAzimuth(azDeg);
  const index = Math.floor(((normalized + 22.5) % 360) / 45);
  return COMPASS_8[index];
}

/**
 * Signed angular difference from `fromAzDeg` to `toAzDeg` in [-180, +180].
 * Positive values are clockwise (rightward when facing the horizon).
 */
export function shortestSignedAzDelta(fromAzDeg: number, toAzDeg: number): number {
  if (!Number.isFinite(fromAzDeg) || !Number.isFinite(toAzDeg)) {
    return 0;
  }
  const raw = ((((toAzDeg - fromAzDeg) % 360) + 540) % 360) - 180;
  if (raw === -180) {
    return 180;
  }
  return raw === 0 ? 0 : raw;
}

/**
 * Human-scale angular height cue at arm's length.
 */
export function altitudeToHandMeasure(altDeg: number): string {
  if (!Number.isFinite(altDeg) || altDeg <= 0) {
    return "below horizon";
  }
  if (altDeg < 1.5) {
    return "just above horizon (~1 finger)";
  }
  if (altDeg < 3.5) {
    return "~2 fingers";
  }
  if (altDeg < 6) {
    return "~3 fingers";
  }
  if (altDeg < 8.5) {
    return "~4 fingers";
  }
  if (altDeg < 12) {
    return "~1 fist";
  }
  if (altDeg < 17) {
    return "~1.5 fists";
  }
  if (altDeg < 23) {
    return "~1 hand span";
  }
  return "high above horizon";
}

/**
 * Returns true when all numeric ephemeris fields needed by the sky finder are finite.
 */
export function hasValidSkyEphemeris(response: VisibilityResponse | null | undefined): boolean {
  const ephemeris = response?.ephemeris;
  const diagnostics = ephemeris?.diagnostics;
  return Boolean(
    ephemeris &&
      diagnostics &&
      Number.isFinite(ephemeris.moon?.azimuthDeg) &&
      Number.isFinite(ephemeris.sun?.azimuthDeg) &&
      Number.isFinite(diagnostics.moonApparentAltitudeDeg) &&
      Number.isFinite(diagnostics.sunApparentAltitudeDeg) &&
      Number.isFinite(ephemeris.moonPhaseDeg)
  );
}

/**
 * Returns the SVG clockwise rotation angle (degrees) for a canonical crescent whose
 * illuminated belly points straight down at 0°, so that the illuminated limb faces
 * the Sun in the local horizon tangent plane.
 *
 * - 0°: Moon directly above Sun (belly straight down)
 * - Negative angle: Sun is to the right of Moon (Northern Hemisphere evening tilt)
 * - Positive angle: Sun is to the left of Moon (Southern Hemisphere evening tilt)
 */
export function computeCrescentTiltDeg(
  sunAzDeg: number,
  sunAltDeg: number,
  moonAzDeg: number,
  moonAltDeg: number
): number {
  if (
    !Number.isFinite(sunAzDeg) ||
    !Number.isFinite(sunAltDeg) ||
    !Number.isFinite(moonAzDeg) ||
    !Number.isFinite(moonAltDeg)
  ) {
    return 0;
  }

  const dAzRad = degToRad(shortestSignedAzDelta(moonAzDeg, sunAzDeg));
  const sunAltRad = degToRad(sunAltDeg);
  const moonAltRad = degToRad(moonAltDeg);

  // Tangent-plane unit direction from Moon toward Sun on the celestial sphere:
  // dx > 0 is rightward (increasing azimuth); dy > 0 is upward (increasing altitude).
  const dx = Math.cos(sunAltRad) * Math.sin(dAzRad);
  const dy =
    Math.sin(sunAltRad) * Math.cos(moonAltRad) -
    Math.cos(sunAltRad) * Math.sin(moonAltRad) * Math.cos(dAzRad);

  if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) {
    return 0;
  }

  // Rotate downward vector (0, +1) clockwise in SVG coords (+x right, +y down) to (dx, -dy).
  const tiltDeg = radToDeg(Math.atan2(-dx, -dy));
  return tiltDeg === 0 ? 0 : tiltDeg;
}

/**
 * Builds an SVG crescent path centered at (0, 0) with illuminated belly facing down (+y).
 */
export function buildCrescentPath(radius: number, illuminatedFraction: number): string {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 1;
  const safeFraction = Number.isFinite(illuminatedFraction) ? illuminatedFraction : 0.14;
  const k = Math.min(0.98, Math.max(0.14, safeFraction));
  const r = roundTo(safeRadius, 2);
  const ry = roundTo(safeRadius * Math.abs(1 - 2 * k), 2);
  if (ry < 0.05) {
    return `M ${-r} 0 A ${r} ${r} 0 0 0 ${r} 0 L ${-r} 0 Z`;
  }
  const innerSweep = k <= 0.5 ? 1 : 0;
  return `M ${-r} 0 A ${r} ${r} 0 0 0 ${r} 0 A ${r} ${ry} 0 0 ${innerSweep} ${-r} 0 Z`;
}

export function computeSkyViewLayout(response: VisibilityResponse, panOffsetDeg = 0): SkyViewLayout {
  const fovDeg = SKY_FINDER_FOV_DEG;

  const moonAz = normalizeAzimuth(finiteOr(response.ephemeris?.moon?.azimuthDeg, 270));
  const sunAz = normalizeAzimuth(finiteOr(response.ephemeris?.sun?.azimuthDeg, 270));
  const moonAlt = clampFinite(response.ephemeris?.diagnostics?.moonApparentAltitudeDeg, -90, 90, -1);
  const sunAlt = clampFinite(response.ephemeris?.diagnostics?.sunApparentAltitudeDeg, -90, 90, -6);
  const moonPhaseDeg = finiteOr(response.ephemeris?.moonPhaseDeg, 0);

  const maxAltDeg = Math.min(90, Math.max(24, Math.ceil((moonAlt + 6) / 5) * 5));
  const minAltDeg = Math.min(SKY_FINDER_MIN_ALT_DEG, -maxAltDeg / 4);

  // Anchor near the Moon while gently framing the nearby sunset when within 34°.
  const moonToSunAz = shortestSignedAzDelta(moonAz, sunAz);
  const sunPull = Math.abs(moonToSunAz) <= 34 ? moonToSunAz * 0.28 : 0;
  const baseCenterAzDeg = normalizeAzimuth(moonAz + sunPull);

  const normalizedPanOffset = shortestSignedAzDelta(0, finiteOr(panOffsetDeg, 0));
  const centerAzDeg = normalizeAzimuth(baseCenterAzDeg + normalizedPanOffset);
  const isPanned = Math.abs(normalizedPanOffset) >= 0.5;

  const projectX = (azDeg: number): number => 0.5 + shortestSignedAzDelta(centerAzDeg, azDeg) / fovDeg;
  const projectY = (altDeg: number): number => (maxAltDeg - altDeg) / (maxAltDeg - minAltDeg);

  const horizonY = projectY(0);
  const moonX = projectX(moonAz);
  const moonY = projectY(moonAlt);
  const sunX = projectX(sunAz);
  const sunY = projectY(sunAlt);

  const moonAboveHorizon = moonAlt > 0;
  const sunAboveHorizon = sunAlt > 0;
  const moonCompass16 = azimuthToCompass16(moonAz);
  const sunCompass16 = azimuthToCompass16(sunAz);
  const handMeasure = altitudeToHandMeasure(moonAlt);
  const relativeToSunAzDeg = shortestSignedAzDelta(sunAz, moonAz);
  const crescentTiltDeg = computeCrescentTiltDeg(sunAz, sunAlt, moonAz, moonAlt);
  const illuminatedFraction = (1 - Math.cos(degToRad(moonPhaseDeg))) / 2;

  const moonAzRounded = Math.round(moonAz) % 360;
  const sunAzRounded = Math.round(sunAz) % 360;
  const viewCompass = azimuthToCompass16(centerAzDeg);
  const viewAzRounded = Math.round(centerAzDeg) % 360;

  let guidance: string;
  if (moonAboveHorizon) {
    const absRel = Math.abs(relativeToSunAzDeg);
    const sunsetOffset =
      absRel < 0.5
        ? "directly above sunset"
        : `${Math.round(absRel)}° ${relativeToSunAzDeg < 0 ? "left" : "right"} of sunset`;
    guidance = `Face ${moonCompass16} (${moonAzRounded}°) · ${moonAlt.toFixed(1)}° high (${handMeasure}) · ${sunsetOffset}`;
  } else {
    guidance = "Moon is below the horizon at best time";
  }

  const ariaLabel = moonAboveHorizon
    ? `First-person horizon view facing ${viewCompass} (${viewAzRounded}°). ${guidance}. Sun at ${sunCompass16} (${sunAzRounded}°), ${formatSignedOneDecimal(sunAlt)}° altitude.`
    : `First-person horizon view facing ${viewCompass} (${viewAzRounded}°). ${guidance}, at ${formatSignedOneDecimal(moonAlt)}° altitude toward ${moonCompass16} (${moonAzRounded}°).`;

  const altStep = maxAltDeg > 45 ? 10 : 5;
  const altitudeLines: AltitudeGridLine[] = [];
  for (let alt = altStep; alt < maxAltDeg; alt += altStep) {
    altitudeLines.push({
      altitudeDeg: alt,
      y: projectY(alt),
      label: `${alt}°`
    });
  }

  const compassTicks: CompassTick[] = [];
  for (let az = 0; az < 360; az += 15) {
    const delta = shortestSignedAzDelta(centerAzDeg, az);
    if (Math.abs(delta) <= fovDeg / 2 + 1) {
      const major = az % 45 === 0;
      compassTicks.push({
        azimuthDeg: az,
        x: 0.5 + delta / fovDeg,
        major,
        cardinal: az % 90 === 0,
        label: major ? azimuthToCardinal(az) : null
      });
    }
  }
  compassTicks.sort((a, b) => a.x - b.x);

  return {
    centerAzDeg,
    baseCenterAzDeg,
    panOffsetDeg: normalizedPanOffset,
    isPanned,
    fovDeg,
    minAltDeg,
    maxAltDeg,
    horizonY,
    moon: {
      azimuthDeg: moonAz,
      altitudeDeg: moonAlt,
      x: moonX,
      y: moonY,
      inView: moonX >= 0 && moonX <= 1 && moonY >= 0 && moonY <= 1,
      aboveHorizon: moonAboveHorizon,
      compass16: moonCompass16,
      handMeasure,
      crescentTiltDeg,
      illuminatedFraction,
      relativeToSunAzDeg
    },
    sun: {
      azimuthDeg: sunAz,
      altitudeDeg: sunAlt,
      x: sunX,
      y: sunY,
      inView: sunX >= 0 && sunX <= 1 && sunY >= 0 && sunY <= 1,
      aboveHorizon: sunAboveHorizon,
      compass16: sunCompass16
    },
    altitudeLines,
    compassTicks,
    bestTimeUtc: typeof response.times?.bestTimeUtc === "string" ? response.times.bestTimeUtc : "",
    guidance,
    ariaLabel
  };
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampFinite(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function degToRad(value: number): number {
  return (value * Math.PI) / 180;
}

function radToDeg(value: number): number {
  return (value * 180) / Math.PI;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatSignedOneDecimal(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0";
  }
  return Math.abs(value) < 0.05 ? "0.0" : value.toFixed(1);
}
