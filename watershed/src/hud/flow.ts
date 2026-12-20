// The same projected lines work on the overview and the close-up. Water
// follows measured edges. The dashed line marks a possible brush stroke.
import * as THREE from "three/webgpu";
import type { Cell } from "./runoff.ts";
import type { Ground } from "./earthwork.ts";
import { SIZE } from "../view/stage.ts";

export function drawing(camera: THREE.PerspectiveCamera, ground: Ground) {
  const { n, height } = ground;
  const half = (n - 1) / 2, scale = SIZE / n;
  const world = ({ x, y }: Cell) => new THREE.Vector3((x - half) * scale, height(x, y) + .2, (y - half) * scale);
  function project(cell: Cell) {
    const p = world(cell).project(camera);
    return new THREE.Vector2((1 + p.x) * innerWidth / 2, (1 - p.y) * innerHeight / 2);
  }
  const xy = (p: THREE.Vector2) => p.x.toFixed(1) + " " + p.y.toFixed(1);

  function line(points: THREE.Vector2[]) {
    let path = "M" + xy(points[0]);
    for (let i = 1; i < points.length - 1; i++) {
      path += "Q" + xy(points[i]) + " " + xy(points[i].clone().lerp(points[i + 1], .5));
    }
    return path + "L" + xy(points[points.length - 1]);
  }

  return {
    focus(home: Cell, area: DOMRect) {
      const centre = world(home);
      camera.fov = 48;
      camera.setViewOffset(innerWidth, innerHeight, 0, (innerHeight - area.bottom - area.top) / 2, innerWidth, innerHeight);
      const distance = 58 * innerHeight / Math.max(140, Math.min(innerWidth, area.height));
      camera.position.copy(centre).addScaledVector(new THREE.Vector3(0, .93, .37), distance);
      camera.lookAt(centre);
      camera.updateMatrixWorld();
    },
    flow(path: Cell[], small = false) {
      if (path.length < 2) return "";
      // Round single-cell stair steps while preserving the measured endpoints.
      const cells = path.map(project);
      const pts = cells.map((p, i) => i && i < cells.length - 1
        ? p.clone().multiplyScalar(.5).addScaledVector(cells[i - 1], .25).addScaledVector(cells[i + 1], .25)
        : p);
      const d = line(pts);
      // Keep the arrowheads a finger-width apart, regardless of zoom.
      let arrows = "", gap = 0;
      for (let i = pts.length - 1; i >= 1; i--) {
        const here = pts[i], prev = pts[i - 1];
        gap += here.distanceTo(prev);
        // Preserve a direction cue on short paths in a low camera angle.
        const short = i === 2 && !arrows && gap >= 10;
        if (i <= 1 || (!short && gap < (small ? 19 : 40))) continue;
        const dir = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 2, 0)]);
        arrows += `<path transform="translate(${xy(prev)}) rotate(${dir.angle() * 180 / Math.PI})" d="M-4 -4L1 0L-4 4"/>`;
        gap = 0;
      }
      return `<g class="inflow${small ? " distant" : ""}"><path pathLength="1" d="${d}"/><path pathLength="1" d="${d}"/><g>${arrows}</g></g>`;
    },
    earthworks(home: Cell, before: Float32Array, after: Float32Array) {
      if (!before || !after || before === after) return "";
      // Outline actual changes to the ground within the same reach as the
      // inflow trace. A brush can overlap itself or undo a previous stroke.
      const changed = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= n || y >= n) return false;
        const i = y * n + x;
        return Math.abs(after[i] - before[i]) > .03;
      };
      let edges = "";
      for (let y = home.y - 24; y <= home.y + 24; y++) {
        for (let x = home.x - 24; x <= home.x + 24; x++) {
          const a = changed(x, y), b = changed(x + 1, y);
          const c = changed(x + 1, y + 1), d = changed(x, y + 1);
          if (a === b && b === c && c === d) continue;
          const ends: THREE.Vector2[] = [];
          if (a !== b) ends.push(project({ x: x + .5, y }));
          if (b !== c) ends.push(project({ x: x + 1, y: y + .5 }));
          if (c !== d) ends.push(project({ x: x + .5, y: y + 1 }));
          if (d !== a) ends.push(project({ x, y: y + .5 }));
          if (ends.length === 4 && a) ends.unshift(ends.pop()!);
          for (let i = 0; i < ends.length; i += 2) edges += `M${xy(ends[i])}L${xy(ends[i + 1])}`;
        }
      }
      return edges ? `<g class="works"><path d="${edges}"/><path d="${edges}"/></g>` : "";
    },
    stroke(path: Cell[]) {
      if (!path.length) return "";
      const pts = path.map(project);
      const d = line(pts);
      return `<g class="suggestion"><path d="${d}"/><path d="${d}"/><circle cx="${pts[0].x}" cy="${pts[0].y}" r="4"/></g>`;
    },
  };
}
