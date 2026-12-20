import { carveRivers, relief } from "../terrain.ts";
import { seededRandom } from "../random.ts";
import { basin, key } from "./place.ts";
import { bearing, pitch, wind } from "./light.ts";

// The first descent uses a small mesh of the same catchment while Three and
// the worker load. One draw, no downloaded assets, no second simulation.
function approach(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!context) return false;
  const gl = context;
  const program = gl.createProgram()!;
  function shader(type: number, source: string) {
    const stage = gl.createShader(type)!;
    gl.shaderSource(stage, "#version 300 es\n" + source);
    gl.compileShader(stage);
    gl.attachShader(program, stage);
    gl.deleteShader(stage);
  }
  shader(gl.VERTEX_SHADER, `
    uniform sampler2D terrain;
    uniform vec2 frame;
    uniform vec3 eye;
    out vec3 world;
    void main() {
      // A single strip, doubling back on itself at the end of each row.
      int n = textureSize(terrain, 0).x;
      int row = gl_VertexID / (2*n);
      int col = (gl_VertexID/2) % n;
      ivec2 p = ivec2(row%2 == 0 ? col : n-1-col, row + gl_VertexID%2);
      vec2 xz = 256. * (vec2(p) / float(n-1) - 0.5);
      // Carry the edge out under the mist beyond the playable area.
      xz += sign(xz) * smoothstep(123., 128., abs(xz)) * max(460., frame.x * 430.);
      world = vec3(xz.x, texelFetch(terrain, p, 0).r * 60., xz.y);
      vec3 d = world - eye;
      vec3 f = normalize(vec3(0.,12.,0.) - eye);
      vec3 right = normalize(cross(f, vec3(0.,1.,0.)));
      float z = dot(d, f);
      vec2 xy = vec2(dot(d,right) / frame.x, dot(d, cross(right,f)));
      gl_Position = vec4(xy * 1.9626 + vec2(0.,frame.y*z), z - 2., z);
    }`);
  shader(gl.FRAGMENT_SHADER, `
    precision highp float;
    uniform sampler2D terrain;
    uniform vec3 eye, sun;
    uniform float drift;
    in vec3 world;
    out vec4 color;

    float grain(vec2 p) { return texture(terrain,p).a - .5; }
    float bank(vec2 p) {
      vec2 q = mat2(.78,.62,-.62,.78)*p;
      return grain(p)*.54 + grain(q*2.13)*.26 + grain(p*5.7)*.13 + grain(q*15.3)*.07;
    }
    void main() {
      vec2 p = world.xz / 256.;
      // Continue the foothills under the outer cloud banks. A warped
      // reflection of the boundary keeps long shelves from stretching.
      vec2 excess = max(abs(p)-.476,0.);
      float margin = max(excess.x,excess.y);
      vec2 uv = p+.5 - sign(p)*excess*(1.67 + .45*bank(p*.17));
      uv = clamp(uv, .012,.988);
      vec4 soil = texture(terrain, uv);
      float fleck = bank(p*.58+soil.r*.015+bank(p*.11)*.026);
      vec2 fine = uv + .006*vec2(fleck,bank(p*.94));
      soil = texture(terrain, fine);
      float height = soil.r + fleck*.11;
      float ridge = abs(bank(p*.74+fleck*.08));
      float gullies = smoothstep(.14,.43,height) * (ridge - .16);
      vec3 grass = ${basin ? "vec3(.65,.49,.32)" : "vec3(.42,.49,.28)"};
      vec3 rock = ${basin ? "vec3(.48,.26,.17)" : "vec3(.24,.33,.34)"};
      vec3 peaks = ${basin ? "vec3(.96,.65,.38)" : "vec3(.92,.95,.97)"};
      vec3 stone = mix(grass, rock, smoothstep(.08,.39,height));
      stone = mix(stone, peaks, smoothstep(.45,.7,height));
      float shine = smoothstep(.13,.97,soil.b + gullies*.46 + fleck*.095);
      vec3 ground = stone * (vec3(.3,.44,.62) + shine*vec3(1.1,.84,.52) + fleck*.29);
      vec3 water = ${basin ? "vec3(.40,.47,.41)" : "vec3(.27,.47,.51)"};
      ground = mix(ground,water+shine*.21+fleck*.25,smoothstep(.23,.98,soil.g)*(1.-smoothstep(0.,.09,margin)));

      // Look down through mist pooling in valleys, then through gaps in a
      // higher cloud bank. The nearer layer passes the camera more quickly.
      vec3 ray = (world-eye) / (eye.y-world.y);
      vec2 breeze = vec2(drift,-.19*drift);
      vec2 low = (eye.xz + ray.xz*(eye.y-82.))*.00018 + breeze*.67;
      vec2 cloud = (eye.xz + ray.xz*(eye.y-169.))*.00024 + breeze + vec2(0.,.18);
      float wisps = bank(low + .005*bank(low*2.1));
      float density = bank(cloud + .005*bank(cloud*1.8));
      float shadow = bank(cloud + sun.xz*.004 + ray.xz*.002);
      // Broken diagonal fronts and pockets of low vapour. The camera
      // crosses them at different speeds while the summit breaks through.
      float front = bank(p*.035 + breeze*.11) + .27*(p.x-.43*p.y);
      float driftBank = smoothstep(.01,.41,front + .57*wisps);
      float gap = smoothstep(-.1,.33,shadow+.085-height*.19);
      ground *= mix(vec3(1.14,1.03,.91),vec3(.62,.75,.87),gap);
      float lowBank = smoothstep(.21,.51,p.y - .22*p.x + wisps*.58 + .3*front);
      float mist = smoothstep(.06,.55,density + driftBank*.27 + lowBank*.56 - height*.13);
      vec3 silver = mix(${basin ? "vec3(.43,.39,.38)" : "vec3(.32,.45,.58)"},vec3(1.,.94,.82),
        smoothstep(-.28,.56,density-shadow+.09-ray.z*.23));
      vec3 haze = mix(ground,${basin ? "vec3(.42,.34,.33)" : "vec3(.32,.44,.55)"},.095+.35*driftBank+.27*smoothstep(.05,.46,margin)+.28*lowBank);
      color = vec4(mix(haze,silver,mist),1.);
    }`);
  gl.linkProgram(program);

  // Pack height, approximate channels, sun visibility and a noise source.
  const n = 112;
  const heights = relief(n, key), bed = heights.slice();
  carveRivers(bed, n, key);
  const pixels = new Uint8ClampedArray(4 * n * n);
  const random = seededRandom(key ^ 274632);
  for (let i = 0; i < heights.length; i++) {
    const x = i % n;
    const dx = x && x < n - 1 ? (heights[i - 1] - heights[i + 1]) * n / 512 : 0;
    const dz = i >= n && i < heights.length - n ? (heights[i - n] - heights[i + n]) * n / 512 : 0;
    let light = (bearing * dx + pitch - dz) / Math.sqrt(1 + dx * dx + dz * dz);
    // Trace the ridge shadow towards the same seeded sun as the live valley.
    for (let j = 1; j * n <= i && j <= 24; j++) {
      const u = x + Math.round(j * bearing);
      if (u < 0 || u >= n) break;
      const ridge = heights[i - x - j * n + u];
      if (ridge > heights[i] + pitch * 256 * j / n) { light *= 0.12; break; }
    }
    pixels[4 * i] = heights[i] * 255 / 60;
    pixels[4 * i + 1] = (heights[i] - bed[i]) * 176;
    pixels[4 * i + 2] = 48 + light * 201;
    pixels[4 * i + 3] = random() * 255;
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const eye = uniform("eye"), drift = uniform("drift");
  gl.uniform3f(uniform("sun"), bearing, pitch, -1);
  const bank = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bank")) || 0;
  gl.uniform2f(uniform("frame"), innerWidth / innerHeight, bank / innerHeight);
  const start = performance.now();
  function fly() {
    if (!layer) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return;
    }
    const t = (performance.now() - start) / 1000;
    const radius = Math.exp(-t * 1.55), arc = radius * 0.34;
    const d = 18 + 102 * radius;
    gl.uniform3f(eye, d * Math.sin(arc), 313 + 32 * radius, d * Math.cos(arc));
    gl.uniform1f(drift, t * 0.005 * wind);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 2 * n * (n - 1));
    requestAnimationFrame(fly);
  }
  fly();
  return true;
}

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const skip = new URLSearchParams(location.search).has("still") || reduce.matches;
let layer: HTMLCanvasElement | undefined;
let dismissed = skip;

export function firstPaint() {
  if (dismissed || layer) return;
  const canvas = document.createElement("canvas");
  layer = canvas;
  const scale = Math.min(devicePixelRatio, 1.9, 1600 / Math.max(innerWidth, innerHeight));
  canvas.width = Math.round(innerWidth * scale);
  canvas.height = Math.round(innerHeight * scale);
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:20;pointer-events:none";
  if (approach(canvas)) {
    document.body.append(canvas);
    // Keep a slight push in on the compositor while the main thread compiles
    // the live renderer. The camera and clouds move independently in 3D.
    canvas.animate([{ transform: "scale(1)" }, { transform: "scale(1.09)" }],
      { duration: 3400, easing: "ease-out", fill: "forwards" });
  }
  performance.mark("watershed-relief");
}

export function descent(land: (progress: number) => void) {
  let previous: number | undefined;
  let elapsed = 0;
  let landed = false;
  function finish() {
    if (landed) return;
    landed = true;
    dismissed = true;
    layer?.remove();
    layer = undefined;
    removeEventListener("pointerdown", finish, true);
    removeEventListener("wheel", finish, true);
    removeEventListener("keydown", finish, true);
    land(1);
    performance.mark("watershed-landed");
    document.documentElement.dataset.landed = "true";
    window.dispatchEvent(new Event("watershed-landed"));
  }
  return () => {
    if (dismissed) return finish();
    const now = performance.now();
    if (previous === undefined) {
      previous = now;
      performance.mark("watershed-flight");
      addEventListener("pointerdown", finish, true);
      addEventListener("wheel", finish, true);
      addEventListener("keydown", finish, true);
    }
    // Shader compilation must not skip the opening of the pass.
    elapsed += Math.min(67, now - previous);
    previous = now;
    const t = Math.min(1, elapsed / 2750);
    if (t === 1 || reduce.matches) return finish();
    if (layer) {
      layer.style.opacity = String(Math.max(0, 1 - t * 5.3));
      if (t >= 0.19) {
        layer.remove();
        layer = undefined;
      }
    }
    land(t * t * (3 - 2 * t));
  };
}
