import type { VisibilityResponse } from "../shared/types";
import {
  azimuthToCardinal,
  azimuthToCompass16,
  buildCrescentPath,
  computeSkyViewLayout,
  hasValidSkyEphemeris,
  normalizeAzimuth,
  shortestSignedAzDelta,
  SKY_FINDER_FOV_DEG,
  type SkyViewLayout
} from "./skyFinderMath";

const SVG_NS = "http://www.w3.org/2000/svg";
const VIEW_WIDTH = 360;
const VIEW_HEIGHT = 190;

// Deterministic faint background stars (azimuth, altitude, radius, opacity) for 360° sky depth.
const BACKGROUND_STARS: ReadonlyArray<readonly [number, number, number, number]> = [
  [12, 16, 0.9, 0.45],
  [28, 22, 0.7, 0.35],
  [44, 13, 0.8, 0.3],
  [63, 19, 1.0, 0.5],
  [81, 11, 0.7, 0.28],
  [97, 21, 0.85, 0.42],
  [118, 15, 0.75, 0.34],
  [136, 23, 0.95, 0.48],
  [154, 12, 0.7, 0.3],
  [173, 18, 0.85, 0.4],
  [192, 21, 0.9, 0.45],
  [211, 14, 0.75, 0.32],
  [229, 20, 1.0, 0.46],
  [246, 17, 0.8, 0.38],
  [262, 22, 0.9, 0.44],
  [279, 15, 0.75, 0.34],
  [296, 19, 0.95, 0.48],
  [314, 13, 0.7, 0.3],
  [333, 21, 0.85, 0.42],
  [351, 16, 0.9, 0.46]
];

let nextInstanceId = 0;

export interface SkyFinderElements {
  viewport: HTMLElement;
  svg: SVGSVGElement;
  guidance: HTMLElement;
  bestTimeBadge: HTMLElement;
  centerButton: HTMLButtonElement;
}

export class SkyFinder {
  private readonly elements: SkyFinderElements;
  private readonly idPrefix: string;
  private currentPoint: VisibilityResponse | null = null;
  private panOffsetDeg = 0;
  private placeholderMessage = "Checking sky position…";
  private dragging = false;
  private activePointerId: number | null = null;
  private dragStartX = 0;
  private dragStartPanDeg = 0;

  constructor(elements: SkyFinderElements) {
    this.elements = elements;
    this.idPrefix = `sky-${++nextInstanceId}`;
    this.bindEvents();
    this.render();
  }

  public update(response: VisibilityResponse): void {
    if (!hasValidSkyEphemeris(response)) {
      this.clear("Sky position unavailable for this date and location.");
      return;
    }
    this.resetDrag();
    this.currentPoint = response;
    this.panOffsetDeg = 0;
    this.render();
  }

  public clear(message = "No evening sky view available for this date and location."): void {
    this.resetDrag();
    this.currentPoint = null;
    this.panOffsetDeg = 0;
    this.placeholderMessage = message;
    this.render();
  }

  public recenter(): void {
    if (this.panOffsetDeg === 0) {
      return;
    }
    this.panOffsetDeg = 0;
    this.render();
  }

  private resetDrag(): void {
    const { viewport } = this.elements;
    const pointerId = this.activePointerId;
    this.dragging = false;
    this.activePointerId = null;
    delete viewport.dataset.dragging;
    if (pointerId !== null && typeof viewport.releasePointerCapture === "function") {
      try {
        if (typeof viewport.hasPointerCapture !== "function" || viewport.hasPointerCapture(pointerId)) {
          viewport.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore environments where pointer capture is unavailable or already released.
      }
    }
  }

  private bindEvents(): void {
    const { viewport, centerButton } = this.elements;

    centerButton.addEventListener("click", () => {
      this.recenter();
      viewport.focus();
    });

    viewport.addEventListener("pointerdown", (event) => {
      if (!this.currentPoint || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) {
        return;
      }
      this.dragging = true;
      this.activePointerId = event.pointerId;
      this.dragStartX = event.clientX;
      this.dragStartPanDeg = this.panOffsetDeg;
      viewport.dataset.dragging = "true";
      if (typeof viewport.setPointerCapture === "function") {
        try {
          viewport.setPointerCapture(event.pointerId);
        } catch {
          // Ignore environments where pointer capture cannot be acquired.
        }
      }
    });

    viewport.addEventListener("pointermove", (event) => {
      if (!this.dragging || event.pointerId !== this.activePointerId || !this.currentPoint) {
        return;
      }
      const rect = viewport.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }
      const dx = event.clientX - this.dragStartX;
      // Dragging the sky left rotates view rightward (increasing azimuth).
      const deltaDeg = -(dx / rect.width) * SKY_FINDER_FOV_DEG;
      this.panOffsetDeg = shortestSignedAzDelta(0, this.dragStartPanDeg + deltaDeg);
      this.render();
    });

    const endDrag = (event: PointerEvent) => {
      if (!this.dragging || event.pointerId !== this.activePointerId) {
        return;
      }
      this.resetDrag();
    };

    viewport.addEventListener("pointerup", endDrag);
    viewport.addEventListener("pointercancel", endDrag);
    viewport.addEventListener("lostpointercapture", (event) => {
      if (!this.dragging || (event.pointerId !== undefined && event.pointerId !== this.activePointerId)) {
        return;
      }
      this.resetDrag();
    });

    viewport.addEventListener("keydown", (event) => {
      if (!this.currentPoint) {
        return;
      }
      const step = event.shiftKey ? 15 : 5;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        this.panOffsetDeg = shortestSignedAzDelta(0, this.panOffsetDeg - step);
        this.render();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        this.panOffsetDeg = shortestSignedAzDelta(0, this.panOffsetDeg + step);
        this.render();
      } else if (event.key === "Home" || event.key === "0" || event.key === "Escape") {
        if (this.panOffsetDeg !== 0) {
          event.preventDefault();
          this.recenter();
        }
      }
    });
  }

  private render(): void {
    if (!this.currentPoint) {
      this.renderPlaceholder();
      return;
    }

    const layout = computeSkyViewLayout(this.currentPoint, this.panOffsetDeg);
    this.renderLayout(layout);
  }

  private renderPlaceholder(): void {
    const { svg, guidance, bestTimeBadge, centerButton } = this.elements;
    const centerAz = 270;
    const horizonY = VIEW_HEIGHT * 0.8;

    const defs = svgEl("defs");
    defs.append(createSkyGradient(`${this.idPrefix}-sky`, -5));
    defs.append(createGroundGradient(`${this.idPrefix}-ground`));

    const skyRect = svgEl("rect", {
      x: 0,
      y: 0,
      width: VIEW_WIDTH,
      height: horizonY,
      fill: `url(#${this.idPrefix}-sky)`
    });

    const groundRect = svgEl("rect", {
      x: 0,
      y: horizonY,
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT - horizonY,
      fill: `url(#${this.idPrefix}-ground)`
    });

    const ridge = createTerrainPath(centerAz, SKY_FINDER_FOV_DEG, horizonY);
    const horizonLine = svgEl("line", {
      x1: 0,
      y1: horizonY,
      x2: VIEW_WIDTH,
      y2: horizonY,
      stroke: "rgba(255, 255, 255, 0.24)",
      "stroke-width": 1
    });

    const ticksGroup = svgEl("g");
    for (let az = 0; az < 360; az += 15) {
      const delta = shortestSignedAzDelta(centerAz, az);
      if (Math.abs(delta) <= SKY_FINDER_FOV_DEG / 2 + 1) {
        const px = (0.5 + delta / SKY_FINDER_FOV_DEG) * VIEW_WIDTH;
        const major = az % 45 === 0;
        const cardinal = az % 90 === 0;
        ticksGroup.append(
          svgEl("line", {
            x1: px,
            y1: horizonY,
            x2: px,
            y2: horizonY + (major ? 6 : 3.5),
            stroke: major ? "rgba(255, 255, 255, 0.45)" : "rgba(255, 255, 255, 0.2)",
            "stroke-width": major ? 1.1 : 0.8
          })
        );
        if (major) {
          const text = svgEl("text", {
            x: px,
            y: horizonY + 18,
            "text-anchor": "middle",
            fill: cardinal ? "#e2e8f0" : "#93a4b1",
            "font-size": cardinal ? 10 : 9,
            "font-weight": cardinal ? 700 : 600
          });
          text.textContent = azimuthToCardinal(az);
          ticksGroup.append(text);
        }
      }
    }

    const captionLines = wrapSvgCaption(this.placeholderMessage, 38, 3);
    const lineHeight = 15;
    const startY = horizonY * 0.52 - ((captionLines.length - 1) * lineHeight) / 2;
    const msgText = svgEl("text", {
      x: VIEW_WIDTH / 2,
      y: round(startY),
      "text-anchor": "middle",
      fill: "#93a4b1",
      "font-size": 11
    });
    for (let i = 0; i < captionLines.length; i += 1) {
      const tspan = svgEl("tspan", {
        x: VIEW_WIDTH / 2,
        dy: i === 0 ? 0 : lineHeight
      });
      tspan.textContent = captionLines[i];
      msgText.append(tspan);
    }

    svg.replaceChildren(defs, skyRect, groundRect, ridge, horizonLine, ticksGroup, msgText);
    svg.setAttribute("aria-label", `Horizon sky finder unavailable: ${this.placeholderMessage}`);
    guidance.textContent = this.placeholderMessage;
    bestTimeBadge.textContent = "–";
    bestTimeBadge.title = "";
    centerButton.hidden = true;
    centerButton.disabled = true;
  }

  private renderLayout(layout: SkyViewLayout): void {
    const { svg, guidance, bestTimeBadge, centerButton } = this.elements;
    const horizonPxY = layout.horizonY * VIEW_HEIGHT;
    const sunPxX = layout.sun.x * VIEW_WIDTH;
    const sunPxY = layout.sun.y * VIEW_HEIGHT;
    const moonPxX = layout.moon.x * VIEW_WIDTH;
    const moonPxY = layout.moon.y * VIEW_HEIGHT;

    const defs = svgEl("defs");
    defs.append(createSkyGradient(`${this.idPrefix}-sky`, layout.sun.altitudeDeg));
    defs.append(createGroundGradient(`${this.idPrefix}-ground`));

    // Clip sunset radial glow strictly above the horizon line.
    const skyClip = svgEl("clipPath", { id: `${this.idPrefix}-sky-clip` });
    skyClip.append(
      svgEl("rect", {
        x: 0,
        y: 0,
        width: VIEW_WIDTH,
        height: horizonPxY
      })
    );
    defs.append(skyClip);

    const sunAzDist = Math.abs(shortestSignedAzDelta(layout.centerAzDeg, layout.sun.azimuthDeg));
    const glowStrength = computeSunsetGlowStrength(layout.sun.altitudeDeg, sunAzDist);
    const glowGrad = svgEl("radialGradient", {
      id: `${this.idPrefix}-sunset-glow`,
      gradientUnits: "userSpaceOnUse",
      cx: clamp(sunPxX, -120, VIEW_WIDTH + 120),
      cy: horizonPxY + 4,
      r: 175
    });
    glowGrad.append(
      svgEl("stop", { offset: "0%", "stop-color": "#fb923c", "stop-opacity": round(0.56 * glowStrength) }),
      svgEl("stop", { offset: "34%", "stop-color": "#f59e0b", "stop-opacity": round(0.32 * glowStrength) }),
      svgEl("stop", { offset: "68%", "stop-color": "#c2410c", "stop-opacity": round(0.11 * glowStrength) }),
      svgEl("stop", { offset: "100%", "stop-color": "#0f172a", "stop-opacity": 0 })
    );
    defs.append(glowGrad);

    const moonGlow = svgEl("radialGradient", {
      id: `${this.idPrefix}-moon-glow`,
      cx: "50%",
      cy: "50%",
      r: "50%"
    });
    moonGlow.append(
      svgEl("stop", { offset: "0%", "stop-color": "#fde68a", "stop-opacity": layout.moon.aboveHorizon ? 0.34 : 0.1 }),
      svgEl("stop", { offset: "60%", "stop-color": "#fde68a", "stop-opacity": layout.moon.aboveHorizon ? 0.1 : 0.02 }),
      svgEl("stop", { offset: "100%", "stop-color": "#fde68a", "stop-opacity": 0 })
    );
    defs.append(moonGlow);

    const nodes: SVGElement[] = [defs];

    // Sky backdrop + twilight sunset glow
    nodes.push(
      svgEl("rect", {
        x: 0,
        y: 0,
        width: VIEW_WIDTH,
        height: horizonPxY,
        fill: `url(#${this.idPrefix}-sky)`
      })
    );

    if (glowStrength > 0.02) {
      nodes.push(
        svgEl("rect", {
          x: 0,
          y: 0,
          width: VIEW_WIDTH,
          height: horizonPxY,
          fill: `url(#${this.idPrefix}-sunset-glow)`,
          "clip-path": `url(#${this.idPrefix}-sky-clip)`
        })
      );
    }

    // Subtle panning background stars in the upper sky
    const starsGroup = svgEl("g", { "clip-path": `url(#${this.idPrefix}-sky-clip)` });
    const starAlphaScale = clamp((-layout.sun.altitudeDeg - 1) / 8, 0.2, 0.95);
    for (const [starAz, starAlt, radius, opacity] of BACKGROUND_STARS) {
      const delta = shortestSignedAzDelta(layout.centerAzDeg, starAz);
      if (Math.abs(delta) > layout.fovDeg / 2) {
        continue;
      }
      const sy = ((layout.maxAltDeg - starAlt) / (layout.maxAltDeg - layout.minAltDeg)) * VIEW_HEIGHT;
      if (sy < 4 || sy > horizonPxY - 12) {
        continue;
      }
      const sx = (0.5 + delta / layout.fovDeg) * VIEW_WIDTH;
      starsGroup.append(
        svgEl("circle", {
          cx: round(sx),
          cy: round(sy),
          r: radius,
          fill: "#e2e8f0",
          opacity: round(opacity * starAlphaScale)
        })
      );
    }
    nodes.push(starsGroup);

    // Altitude gridlines & left-edge labels
    const gridGroup = svgEl("g");
    for (const line of layout.altitudeLines) {
      const py = line.y * VIEW_HEIGHT;
      if (py < 10) {
        continue;
      }
      gridGroup.append(
        svgEl("line", {
          x1: 0,
          y1: round(py),
          x2: VIEW_WIDTH,
          y2: round(py),
          stroke: "rgba(255, 255, 255, 0.11)",
          "stroke-width": 0.9,
          "stroke-dasharray": "3 4"
        })
      );
      const label = svgEl("text", {
        x: 7,
        y: round(py - 3),
        fill: "rgba(200, 211, 220, 0.72)",
        "font-size": 8.5,
        "font-weight": 600
      });
      label.textContent = line.label;
      gridGroup.append(label);
    }
    nodes.push(gridGroup);

    // Subtle geometric sightline from Sun to Moon when both are near the frame
    if (
      layout.moon.x >= -0.2 &&
      layout.moon.x <= 1.2 &&
      layout.sun.x >= -0.2 &&
      layout.sun.x <= 1.2 &&
      layout.moon.aboveHorizon
    ) {
      nodes.push(
        svgEl("line", {
          x1: round(sunPxX),
          y1: round(clamp(sunPxY, 0, VIEW_HEIGHT - 8)),
          x2: round(moonPxX),
          y2: round(moonPxY),
          stroke: "rgba(251, 191, 36, 0.18)",
          "stroke-width": 1,
          "stroke-dasharray": "2 4"
        })
      );
    }

    // Ground band + subtle panning terrain silhouette + crisp 0° horizon rule
    nodes.push(
      svgEl("rect", {
        x: 0,
        y: horizonPxY,
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT - horizonPxY,
        fill: `url(#${this.idPrefix}-ground)`
      }),
      createTerrainPath(layout.centerAzDeg, layout.fovDeg, horizonPxY),
      svgEl("line", {
        x1: 0,
        y1: round(horizonPxY),
        x2: VIEW_WIDTH,
        y2: round(horizonPxY),
        stroke: "rgba(255, 255, 255, 0.3)",
        "stroke-width": 1
      })
    );

    // Compass ticks & cardinal/intercardinal labels along the horizon
    const compassGroup = svgEl("g");
    for (const tick of layout.compassTicks) {
      const px = tick.x * VIEW_WIDTH;
      compassGroup.append(
        svgEl("line", {
          x1: round(px),
          y1: round(horizonPxY),
          x2: round(px),
          y2: round(horizonPxY + (tick.major ? 6 : 3.5)),
          stroke: tick.major ? "rgba(255, 255, 255, 0.5)" : "rgba(255, 255, 255, 0.22)",
          "stroke-width": tick.major ? 1.15 : 0.85
        })
      );
      if (tick.label) {
        const text = svgEl("text", {
          x: round(px),
          y: round(horizonPxY + 18),
          "text-anchor": "middle",
          fill: tick.cardinal ? "#f7f1e6" : "#a9b7c4",
          "font-size": tick.cardinal ? 10 : 8.8,
          "font-weight": tick.cardinal ? 750 : 650,
          "letter-spacing": "0.03em"
        });
        text.textContent = tick.label;
        compassGroup.append(text);
      }
    }
    nodes.push(compassGroup);

    // Sun marker (typically sub-horizon at best time)
    if (layout.sun.x >= -0.06 && layout.sun.x <= 1.06) {
      const sunGroup = svgEl("g");
      const belowViewport = sunPxY > VIEW_HEIGHT - 10;
      const drawY = belowViewport ? VIEW_HEIGHT - 12 : Math.max(12, sunPxY);

      if (belowViewport) {
        sunGroup.append(
          svgEl("path", {
            d: `M ${round(sunPxX - 4)} ${round(drawY - 3)} L ${round(sunPxX)} ${round(drawY + 3)} L ${round(sunPxX + 4)} ${round(drawY - 3)}`,
            fill: "none",
            stroke: "#fbbf24",
            "stroke-width": 1.3,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            opacity: 0.8
          })
        );
      } else {
        sunGroup.append(
          svgEl("circle", {
            cx: round(sunPxX),
            cy: round(drawY),
            r: 6,
            fill: "rgba(251, 191, 36, 0.16)",
            stroke: "#fbbf24",
            "stroke-width": 1.2,
            "stroke-dasharray": layout.sun.aboveHorizon ? "none" : "2.4 2"
          })
        );
      }

      const labelRight = layout.sun.x < 0.72;
      const sunLabel = svgEl("text", {
        x: round(sunPxX + (labelRight ? 10 : -10)),
        y: round(drawY + 3),
        "text-anchor": labelRight ? "start" : "end",
        fill: "#fcd34d",
        "font-size": 9,
        "font-weight": 650,
        opacity: 0.92
      });
      const sunAltRounded = Math.round(layout.sun.altitudeDeg) || 0;
      sunLabel.textContent = `Sun ${sunAltRounded}°`;
      sunGroup.append(sunLabel);
      nodes.push(sunGroup);
    }

    // Moon crescent marker
    if (layout.moon.x >= -0.06 && layout.moon.x <= 1.06) {
      const drawY = clamp(moonPxY, 14, VIEW_HEIGHT - 14);
      const moonGroup = svgEl("g", {
        transform: `translate(${round(moonPxX)} ${round(drawY)})`
      });

      if (layout.moon.aboveHorizon) {
        // Warm glow halo
        moonGroup.append(
          svgEl("circle", {
            cx: 0,
            cy: 0,
            r: 22,
            fill: `url(#${this.idPrefix}-moon-glow)`
          })
        );
        // Subtle targeting reticle ring + 4 cardinal ticks
        moonGroup.append(
          svgEl("circle", {
            cx: 0,
            cy: 0,
            r: 14.5,
            fill: "none",
            stroke: "rgba(253, 230, 138, 0.45)",
            "stroke-width": 0.95
          }),
          svgEl("line", { x1: 0, y1: -18, x2: 0, y2: -14.5, stroke: "rgba(253, 230, 138, 0.65)", "stroke-width": 1 }),
          svgEl("line", { x1: 0, y1: 14.5, x2: 0, y2: 18, stroke: "rgba(253, 230, 138, 0.65)", "stroke-width": 1 }),
          svgEl("line", { x1: -18, y1: 0, x2: -14.5, y2: 0, stroke: "rgba(253, 230, 138, 0.65)", "stroke-width": 1 }),
          svgEl("line", { x1: 14.5, y1: 0, x2: 18, y2: 0, stroke: "rgba(253, 230, 138, 0.65)", "stroke-width": 1 })
        );
      } else {
        // Dim dashed ring when below the horizon
        moonGroup.append(
          svgEl("circle", {
            cx: 0,
            cy: 0,
            r: 13,
            fill: "none",
            stroke: "rgba(148, 163, 184, 0.45)",
            "stroke-width": 1,
            "stroke-dasharray": "2.5 2.5"
          })
        );
      }

      // Unlit lunar disk (earthshine silhouette)
      moonGroup.append(
        svgEl("circle", {
          cx: 0,
          cy: 0,
          r: 8.5,
          fill: layout.moon.aboveHorizon ? "rgba(15, 23, 42, 0.72)" : "rgba(15, 23, 42, 0.48)",
          stroke: layout.moon.aboveHorizon ? "rgba(254, 243, 199, 0.25)" : "rgba(148, 163, 184, 0.3)",
          "stroke-width": 0.7
        })
      );

      // Illuminated crescent oriented accurately toward the Sun
      moonGroup.append(
        svgEl("path", {
          d: buildCrescentPath(8.5, layout.moon.illuminatedFraction),
          transform: `rotate(${round(layout.moon.crescentTiltDeg)})`,
          fill: layout.moon.aboveHorizon ? "#fef08a" : "#94a3b8",
          opacity: layout.moon.aboveHorizon ? 0.98 : 0.55
        })
      );

      // Moon label placed cleanly away from viewport edges
      const placeLabelRight = layout.moon.x < 0.68;
      const moonLabel = svgEl("text", {
        x: placeLabelRight ? 20 : -20,
        y: 3.5,
        "text-anchor": placeLabelRight ? "start" : "end",
        fill: layout.moon.aboveHorizon ? "#fef3c7" : "#94a3b8",
        "font-size": 10,
        "font-weight": 700
      });
      moonLabel.textContent = layout.moon.aboveHorizon
        ? `Moon ${layout.moon.altitudeDeg.toFixed(1)}°`
        : "Moon (below)";
      moonGroup.append(moonLabel);

      nodes.push(moonGroup);
    } else {
      // Off-screen Moon directional badge when user has panned away
      const moonDelta = shortestSignedAzDelta(layout.centerAzDeg, layout.moon.azimuthDeg);
      const onLeft = moonDelta < 0;
      const pillX = onLeft ? 8 : VIEW_WIDTH - 76;
      const pillY = 10;
      const indicator = svgEl("g", {
        role: "button",
        "aria-label": "Center view on Moon",
        style: "cursor: pointer;"
      });
      indicator.addEventListener("pointerdown", (event) => event.stopPropagation());
      indicator.addEventListener("click", () => this.recenter());
      indicator.append(
        svgEl("rect", {
          x: pillX,
          y: pillY,
          width: 68,
          height: 20,
          rx: 10,
          fill: "rgba(16, 19, 24, 0.84)",
          stroke: "rgba(253, 230, 138, 0.45)",
          "stroke-width": 1
        })
      );
      const pillText = svgEl("text", {
        x: pillX + 34,
        y: pillY + 13.5,
        "text-anchor": "middle",
        fill: "#fef3c7",
        "font-size": 9.5,
        "font-weight": 700
      });
      pillText.textContent = onLeft ? "◀ Moon" : "Moon ▶";
      indicator.append(pillText);
      nodes.push(indicator);
    }

    // Subtle facing heading indicator when panned away from Moon
    if (layout.isPanned) {
      const facingCompass = azimuthToCompass16(layout.centerAzDeg);
      const facingDeg = Math.round(layout.centerAzDeg) % 360;
      const headingPill = svgEl("g");
      headingPill.append(
        svgEl("rect", {
          x: VIEW_WIDTH / 2 - 46,
          y: 8,
          width: 92,
          height: 18,
          rx: 9,
          fill: "rgba(16, 19, 24, 0.78)",
          stroke: "rgba(255, 255, 255, 0.16)",
          "stroke-width": 0.9
        })
      );
      const headingText = svgEl("text", {
        x: VIEW_WIDTH / 2,
        y: 20,
        "text-anchor": "middle",
        fill: "#c8d3dc",
        "font-size": 9,
        "font-weight": 650
      });
      headingText.textContent = `Facing ${facingCompass} ${facingDeg}°`;
      headingPill.append(headingText);
      nodes.push(headingPill);
    }

    svg.replaceChildren(...nodes);
    svg.setAttribute("aria-label", layout.ariaLabel);
    guidance.textContent = layout.guidance;
    const bestDate = new Date(layout.bestTimeUtc);
    const hasValidBestTime = !Number.isNaN(bestDate.getTime());
    bestTimeBadge.textContent = hasValidBestTime ? formatCompactBestTime(bestDate) : "–";
    bestTimeBadge.title = hasValidBestTime
      ? `Best viewing time: ${bestDate.toLocaleString()} (${layout.bestTimeUtc})`
      : "";
    centerButton.hidden = !layout.isPanned;
    centerButton.disabled = !layout.isPanned;
  }
}

function createSkyGradient(id: string, sunAltDeg: number): SVGLinearGradientElement {
  // Brighter warm dusk near sunAlt ~ -1°..-5°, deeper night when sunAlt < -10°
  const twilight = clamp((sunAltDeg + 14) / 12, 0, 1);
  const topColor = twilight > 0.5 ? "#091020" : "#060911";
  const midColor = twilight > 0.5 ? "#13223b" : "#0d1626";
  const lowerColor = twilight > 0.5 ? "#24344d" : "#152133";
  const horizonColor = twilight > 0.5 ? "#4a3b42" : "#1f2a3a";

  const grad = svgEl("linearGradient", { id, x1: "0", y1: "0", x2: "0", y2: "1" });
  grad.append(
    svgEl("stop", { offset: "0%", "stop-color": topColor }),
    svgEl("stop", { offset: "46%", "stop-color": midColor }),
    svgEl("stop", { offset: "80%", "stop-color": lowerColor }),
    svgEl("stop", { offset: "100%", "stop-color": horizonColor })
  );
  return grad;
}

function createGroundGradient(id: string): SVGLinearGradientElement {
  const grad = svgEl("linearGradient", { id, x1: "0", y1: "0", x2: "0", y2: "1" });
  grad.append(
    svgEl("stop", { offset: "0%", "stop-color": "#0d1219" }),
    svgEl("stop", { offset: "100%", "stop-color": "#07090d" })
  );
  return grad;
}

function createTerrainPath(centerAzDeg: number, fovDeg: number, horizonY: number): SVGPathElement {
  const steps = 36;
  const points: string[] = [`M 0 ${round(horizonY)}`];
  for (let i = 0; i <= steps; i += 1) {
    const frac = i / steps;
    const az = normalizeAzimuth(centerAzDeg + (frac - 0.5) * fovDeg);
    const rad = (az * Math.PI) / 180;
    // Gentle continuous 360°-periodic low silhouette dipping slightly above/below horizon
    const ridge =
      2.2 * Math.sin(rad * 3 + 0.4) +
      1.3 * Math.sin(rad * 7 - 1.1) +
      0.7 * Math.cos(rad * 13 + 0.8);
    const y = horizonY - Math.max(0, ridge + 1.5);
    points.push(`L ${round(frac * VIEW_WIDTH)} ${round(y)}`);
  }
  points.push(`L ${VIEW_WIDTH} ${round(horizonY + 6)} L 0 ${round(horizonY + 6)} Z`);
  return svgEl("path", {
    d: points.join(" "),
    fill: "#0b0f15",
    opacity: 0.92
  });
}

function computeSunsetGlowStrength(sunAltDeg: number, sunAzDistDeg: number): number {
  const altFactor = clamp((sunAltDeg + 15) / 13, 0, 1);
  const azFactor = clamp(1 - sunAzDistDeg / 95, 0, 1);
  return altFactor * azFactor;
}

function formatCompactBestTime(date: Date): string {
  const local = date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit"
  });
  const utc = `${date.toISOString().slice(11, 16)} UTC`;
  return `${local} · ${utc}`;
}

function wrapSvgCaption(message: string, maxChars = 38, maxLines = 3): string[] {
  const normalized = message.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return ["Sky view unavailable"];
  }

  const words = normalized.split(" ");
  const lines: string[] = [];
  let current = "";
  let truncated = false;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!current) {
      current = word.length <= maxChars ? word : `${word.slice(0, Math.max(1, maxChars - 1))}…`;
      continue;
    }

    if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (lines.length === maxLines) {
        truncated = true;
        current = "";
        break;
      }
      current = word.length <= maxChars ? word : `${word.slice(0, Math.max(1, maxChars - 1))}…`;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  if (truncated && lines.length > 0) {
    const lastIdx = lines.length - 1;
    if (!lines[lastIdx].endsWith("…")) {
      const base = lines[lastIdx].slice(0, Math.max(1, maxChars - 1)).trimEnd();
      lines[lastIdx] = `${base}…`;
    }
  }

  return lines;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, String(value));
    }
  }
  return el;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
