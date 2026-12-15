/**
 * Map scene drawing — split out of components/MapCanvas.tsx
 * in PS-16 P-06 by the 500-line rule (pure move + the
 * surface-line case, D-211). Executes the pure scene-command
 * list; makes no display decisions.
 */
import type { MapPanelSize, MapScene } from "../lib/map-types";
import type { Theme } from "../lib/theme";

/**
 * Canvas palettes per theme (batch6): canvas cannot read the
 * CSS variables, so the map declares both. Dark is the
 * pre-batch6 palette exactly; light is sunlight-readable —
 * near-white ground, dark ink labels/grid, saturated points.
 * Basemap tiles (PS-19) draw over the background either way;
 * point/label colours stay legible on imagery in both.
 */
const PALETTES: Record<Theme, Record<string, string>> = {
  dark: {
    background: "#0a0a0a",
    grid: "#262626",
    gridLabel: "#737373",
    active: "#38bdf8",
    archived: "#a3a3a3",
    label: "#d4d4d4",
    selected: "#fbbf24",
    scaleBar: "#d4d4d4",
    north: "#d4d4d4",
    contour: "#4ade80",
    contourMajor: "#f87171",
    triangle: "#525252",
  },
  light: {
    background: "#f4f6f9",
    grid: "#c9d4e2",
    gridLabel: "#526276",
    active: "#0369a1",
    archived: "#64768c",
    label: "#131e2c",
    selected: "#b45309",
    scaleBar: "#131e2c",
    north: "#131e2c",
    contour: "#15803d",
    contourMajor: "#b91c1c",
    triangle: "#aebccb",
  },
};


/**
 * Draw one scene onto a 2D context at CSS-pixel coordinates.
 * `underlay` (SURVEM-PS-19 basemap tiles) draws after the
 * background fill and before every scene command, so grid,
 * points, labels, and selection stay on top (D-257); absent
 * underlay is exactly the PS-08 grid map.
 */
export function drawMapScene(
  ctx: CanvasRenderingContext2D,
  scene: MapScene,
  size: MapPanelSize,
  underlay?: (ctx: CanvasRenderingContext2D) => void,
  theme: Theme = "dark",
): void {
  const PALETTE = PALETTES[theme];
  ctx.fillStyle = PALETTE.background;
  ctx.fillRect(0, 0, size.width, size.height);
  underlay?.(ctx);
  ctx.font = "11px system-ui, sans-serif";
  ctx.textBaseline = "middle";

  for (const command of scene.commands) {
    switch (command.type) {
      case "grid-line": {
        ctx.strokeStyle = PALETTE.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (command.axis === "easting") {
          ctx.moveTo(command.screen, 0);
          ctx.lineTo(command.screen, size.height);
        } else {
          ctx.moveTo(0, command.screen);
          ctx.lineTo(size.width, command.screen);
        }
        ctx.stroke();
        ctx.fillStyle = PALETTE.gridLabel;
        if (command.axis === "easting") {
          ctx.fillText(command.label, command.screen + 3, size.height - 10);
        } else {
          ctx.fillText(command.label, 4, command.screen - 8);
        }
        break;
      }
      case "points": {
        // One path per batch (§5.2) — never a draw call per point.
        ctx.beginPath();
        for (const point of command.points) {
          if (command.shape === "circle") {
            ctx.moveTo(point.x + command.radiusPx, point.y);
            ctx.arc(point.x, point.y, command.radiusPx, 0, Math.PI * 2);
          } else {
            const r = command.radiusPx;
            ctx.rect(point.x - r, point.y - r, r * 2, r * 2);
          }
        }
        if (command.shape === "circle") {
          ctx.fillStyle = PALETTE.active;
          ctx.fill();
        } else {
          ctx.strokeStyle = PALETTE.archived;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        break;
      }
      case "label": {
        ctx.fillStyle = PALETTE.label;
        // `text` is ellipsis-truncated at the cap (P-07 m7);
        // no fillText max-width condensing.
        ctx.fillText(command.text, command.x + 7, command.y);
        break;
      }
      case "selected": {
        ctx.strokeStyle = PALETTE.selected;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(command.x, command.y, command.radiusPx, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case "scale-bar": {
        const x = 12;
        const y = size.height - 18;
        ctx.strokeStyle = PALETTE.scaleBar;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + command.lengthPx, y);
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x, y + 4);
        ctx.moveTo(x + command.lengthPx, y - 4);
        ctx.lineTo(x + command.lengthPx, y + 4);
        ctx.stroke();
        ctx.fillStyle = PALETTE.scaleBar;
        ctx.fillText(command.label, x, y - 12);
        break;
      }
      case "surface-line": {
        ctx.strokeStyle =
          command.kind === "contour-major"
            ? PALETTE.contourMajor
            : command.kind === "contour"
              ? PALETTE.contour
              : PALETTE.triangle;
        ctx.lineWidth = command.kind === "contour-major" ? 1.8 : 1;
        ctx.beginPath();
        command.points.forEach((point, index) => {
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
        if (command.closed) ctx.closePath();
        ctx.stroke();
        break;
      }
      case "north-arrow": {
        const x = size.width - 20;
        const y = 24;
        ctx.strokeStyle = PALETTE.north;
        ctx.fillStyle = PALETTE.north;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y + 10);
        ctx.lineTo(x, y - 10);
        ctx.moveTo(x - 4, y - 4);
        ctx.lineTo(x, y - 11);
        ctx.lineTo(x + 4, y - 4);
        ctx.stroke();
        ctx.fillText("N", x - 4, y + 20);
        break;
      }
    }
  }
}

