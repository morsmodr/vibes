import { carveRivers, relief } from "../terrain.ts";
import { seededRandom } from "../random.ts";

import { eyeAt, type Frame, type Valley } from "./approach.ts";

// The first descent uses a small mesh of the same catchment while Three and
// the worker load. One draw, no downloaded assets, no second simulation.
export function approach(canvas: HTMLCanvasElement | OffscreenCanvas, frame: Frame,
    { key, basin, bearing, pitch, wind }: Valley) {
  const context = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!context) return;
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

    float grain(vec2 p) { return texture(terrain, p * (112. / float(textureSize(terrain, 0).x))).a - .5; }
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
      float height = soil.r + fleck*.09;
      float detail = grain(uv*2.7 + fleck*.014) + .52*grain(uv*6.8);
      float ridge = abs(bank(p*.74+fleck*.08));
      float gullies = smoothstep(.14,.43,height) * (ridge - .16);
      vec3 grass = ${basin ? "vec3(.65,.49,.32)" : "vec3(.41,.51,.265)"};
      vec3 rock = ${basin ? "vec3(.48,.26,.17)" : "vec3(.24,.33,.34)"};
      vec3 peaks = ${basin ? "vec3(.96,.65,.38)" : "vec3(.92,.95,.97)"};
      vec3 stone = mix(grass, rock, smoothstep(.08,.39,height));
      stone = mix(stone, peaks, smoothstep(.45,.7,height));
      // Recover small breaks in the slope without enlarging the height mesh.
      float relief = soil.b - .5*(textureOffset(terrain,fine,ivec2(0,-1)).b
                               + textureOffset(terrain,fine,ivec2(0, 1)).b);
      float shine = smoothstep(.13,.97,soil.b + .55*relief + gullies*.46 + fleck*.11);
      vec3 ground = stone * (vec3(.3,.44,.62) + shine*vec3(1.1,.84,.52) + fleck*.29 + detail*.068);
      vec3 water = ${basin ? "vec3(.40,.47,.41)" : "vec3(.22,.43,.43)"};
      float shore = soil.g + .09*detail;
      float channel = smoothstep(.47,.7,shore)*(1.-smoothstep(0.,.09,margin));
      ground += vec3(.18,.12,.05)*smoothstep(.25,.59,shore)*shine;
      ground = mix(ground,water+shine*.16+fleck*.17+detail*.125,channel);

      // Look down through mist pooling in valleys, then through gaps in a
      // higher cloud bank. The nearer layer passes the camera more quickly.
      vec3 ray = (world-eye) / (eye.y-world.y);
      vec2 breeze = vec2(drift,-.19*drift);
      vec2 low = (eye.xz + ray.xz*(eye.y-82.))*.00019 + breeze*.41;
      vec2 cloud = (eye.xz + ray.xz*(eye.y-169.))*.00026 + breeze + vec2(0.,.18);
      float wisps = bank(low + .006*bank(low*2.1 - breeze*.14));
      vec2 curl = vec2(bank(cloud*1.8 - breeze*.16),bank(cloud*3.1 + breeze*.23));
      vec2 q = cloud + .0038*curl;
      float tuft = grain(q*33. + breeze*1.9);
      float density = bank(q) + .043*tuft;
      // Sample a short distance into the sun for relief on the cloud tops.
      float neighbour = bank(q + sun.xz*.0027);
      float rim = density - bank(q + sun.xz*.00072);
      // Project shadow from a fixed height along the sunlight, never from the eye.
      vec2 shadowUV = (world.xz + sun.xz*((169.-world.y)/sun.y))*.00026 + breeze + vec2(0.,.18);
      float front = bank(low*.73) + .24*(p.x-.43*p.y);
      float veil = smoothstep(.04,.44,front + .63*wisps);
      float lowBank = smoothstep(.18,.5,p.y - .22*p.x + wisps*.62 + .3*front);
      float mass = density + veil*.22 + lowBank*.47 - height*.13;
      float mist = smoothstep(.055,.38,mass);
      float edge = smoothstep(.08,.36,mass) * (1.-smoothstep(.36,.62,mass));
      vec3 shade = ${basin ? "vec3(.46,.39,.37)" : "vec3(.31,.43,.57)"};
      vec3 silver = mix(shade,vec3(1.,.96,.88),
        smoothstep(-.22,.47,(density-neighbour)*.88 + .64*rim + .125-ray.z*.22 + .1*curl.y));
      silver += vec3(.24,.19,.12)*edge*smoothstep(.03,.24,rim + density-neighbour);
      ground *= mix(vec3(1.14,1.03,.91),vec3(.57,.7,.82),smoothstep(-.1,.3,bank(shadowUV)+.05-height*.18));
      vec3 haze = mix(ground,shade,.075+.31*veil+.32*smoothstep(.05,.46,margin)+.24*lowBank);
      color = vec4(mix(haze,silver,mist),1.);
    }`);
  gl.linkProgram(program);

  // Pack height, approximate channels, sun visibility and a noise source.
  const n = 160;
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
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("Opening shader failed", gl.getProgramInfoLog(program));
    return;
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const eye = uniform("eye"), drift = uniform("drift");
  gl.uniform3f(uniform("sun"), bearing, pitch, -1);
  function resize({ width, height, inset }: Frame) {
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniform("frame"), width / height, inset);
  }
  resize(frame);
  const start = performance.now();
  let next: number;
  function fly() {
    const t = (performance.now() - start) / 1000;
    const pos = eyeAt(t);
    gl.uniform3f(eye, pos.x, pos.y, pos.z);
    gl.uniform1f(drift, t * 0.0038 * wind);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 2 * n * (n - 1));
    next = requestAnimationFrame(fly);
  }
  fly();
  return {
    started: performance.timeOrigin + start,
    resize,
    stop() {
      cancelAnimationFrame(next);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
