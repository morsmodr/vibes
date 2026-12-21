import type { PerspectiveCamera } from "three/webgpu";
import { smooth, start, end } from "./timing.ts";

export const stages = [0,3,5.5,7.3,10,17,18,20.7,23.5,26,28.5,30,35];
type Point = [number, number, number];
type Track = [Point, Point, Point, Point];

// Independent cubic rails for the lens and the point of attention. The
// handles give each move its own entry and exit velocity in world space.
function along([a,b,c,d]: Track, u: number): Point {
  const v = 1-u;
  const axis = (i: number) => a[i]*v*v*v + 3*b[i]*v*v*u + 3*c[i]*v*u*u + d[i]*u*u*u;
  return [axis(0),axis(1),axis(2)];
}

export function direct(camera: PerspectiveCamera, t: number, basin: boolean) {
  const tall = camera.aspect < 1;
  function move(from: number, to: number, eye: Track, gaze: Track, wide: number, portrait: number, widen = 0, settle = 0) {
    const phase = Math.min(1, Math.max(0, (t-from)/(to-from)));
    const u = phase + settle * phase**2 * (1-phase);
    camera.position.set(...along(eye,u));
    camera.lookAt(...along(gaze,u));
    camera.fov = (tall ? portrait : wide) + widen*smooth(u);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  if (!basin && t < 3) {
    // The same descent runs on either side of zero, beginning in the dissolve.
    move(start(false),3,tall
      ? [[31,155,227],[39,141,217],[47,125,196],[49,112,181]]
      : [[50,139,246],[42,133,238],[28,112,223],[24,99,208]],
      tall ? [[26,14,29],[28,14,29],[34,12,33],[37,12,34]]
           : [[2,14,36],[3,14,37],[11,12,40],[17,11,43]],46,57,-1);
    return "Over the ridge";
  }
  if (t < 5.5) {
    // Stay on the open side of the bank. Keep the bend beyond the roof.
    move(3,5.5,[[9,20,60],[7,21,53],[9,25,42],[13,26,36]],
      [[36,5,45],[37,5,46],[38,4,49],[39,4,50]],40,58,5);
    return "A bank around one house";
  }
  if (t < 7.3) {
    // Crest the bank, then follow through into the window shot with
    // matching velocity and lens. Keep the path in the foreground.
    move(5.5,7.3,[[34,16,84],[21,22,74],[18,18,55],[19.2,16.8,52]],
      [[40,4,60],[36,4,54],[36.5,4.5,47],[36.5,4.5,46.6]],47,60,-4);
    return "Rain on both sides";
  }
  if (t < 10) {
    move(7.3,10,[[19.2,16.8,52],[21,15,47.5],[22,15,47.4],[22.1,15,47.4]],
      [[36.5,4.5,46.6],[36.5,4.5,46],[36.7,4.5,46],[36.7,4.5,46]],43,56,-1);
    return "The last dry step";
  }
  if (!basin) {
    move(10,end(false),[[23,28,75],[24,46,87],[54,63,154],[65,66,171]],
      [[37,4,46],[37,5,46],[40,8,47],[tall?41:46,9,45]],40,51,5);
    return "The valley fills";
  }
  if (t < 20.7) {
    move(start(true),20.7,tall
      ? [[-14,108,186],[-11,105,182],[8,87,155],[12,74,140]]
      : [[-33,104,187],[-28,102,184],[2,84,159],[15,70,141]],
      [[-11,16,12],[-11,16,12],[-10,15,18],[-6,12,22]],44,57,1);
    return "Beyond the rim";
  }
  const field: Point = tall ? [38,24,126] : [44,21,122];
  const rows: Point = [tall?27:25,2.5,96];
  if (t < 23.5) {
    // One travelling shot past the door, banking around the end of the rows.
    move(20.7,23.5,[[50,15,88],[50,16,97],[49,22,119],field],
      [[27,4,85],[26,4,86],[26,2,99],rows],42,58,2,.86);
    return t < 21.85 ? "Above the wash" : "Waiting for rain";
  }
  if (t < 28.5) {
    // Follow the channel upstream in one move, climbing to a plan view
    // as the sun breaks. Keep the confluence on axis during the lift.
    move(23.5,28.5,[[17,18,94],[10,12,69],[-4,58,44],[-5.5,60,41]],
      [[12,3,66],[8,4,47],[-10,5,20],[-10,5,19]],45,58,1,.45);
    return t < 26 ? "Up the wash" : "The meeting of currents";
  }
  if (t < 30) {
    // Drift laterally toward the light. Keep the crop and the house
    // at the same scale as their dry counterparts until the cut.
    const exit: Point = tall ? [35,23,125] : [39,21,123];
    move(28.5,30,[field,field,exit,exit],
      [rows,rows,[25,2.5,97],[24,2.5,97]],44,60);
    return "The rows turn green";
  }
  // One crane from the glint to the fork. The eye clears the near trees
  // while the gaze travels upstream. Coast over the Y into the Alpine dissolve.
  move(30,35.7,[[18,6.7,107],[14,9,79],[4,53,119],[1,57,125]],
    [[14,2.8,81],[12,3,62],[-10,10,9],[-11,12,6]],41,55,4,.35);
  return t < 31.5 ? "The river turns gold" : "The canyon opens";
}
