import { seededRandom } from "../random.ts";

import { eyeAt, overscan, type Frame, type Surface, type Valley } from "./approach.ts";

// The first descent uses a small mesh of the same catchment while Three and
// the renderer load. One draw per stage, no downloaded assets or second simulation.
export function approach(canvas: HTMLCanvasElement | OffscreenCanvas, frame: Frame,
    { key, basin, bearing, pitch }: Valley, { heights, depth }: Surface) {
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
      gl_Position = vec4(xy * ${1.9626 / overscan} + vec2(0.,frame.y*z), z - 2., z);
    }`);
  shader(gl.FRAGMENT_SHADER, `
    precision highp float;
    uniform sampler2D terrain;
    uniform vec3 eye, sun;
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
      vec2 fine = uv + .002*vec2(fleck,bank(p*.94));
      soil = texture(terrain, fine);
      float height = soil.r + fleck*.09;
      float detail = grain(uv*2.7 + fleck*.014) + .52*grain(uv*6.8);
      float ridge = abs(bank(p*.74+fleck*.08));
      float gullies = smoothstep(.14,.43,height) * (ridge - .16);
      vec3 grass = ${basin ? "vec3(.54,.392,.285)" : "vec3(.346,.446,.228)"};
      vec3 rock = ${basin ? "vec3(.48,.26,.17)" : "vec3(.24,.33,.34)"};
      vec3 peaks = ${basin ? "vec3(.84,.51,.28)" : "vec3(.52,.58,.62)"};
      vec3 stone = mix(grass, rock, smoothstep(.08,.39,height));
      stone = mix(stone, peaks, smoothstep(.55,.87,height));
      // Recover small breaks in the slope without enlarging the height mesh.
      float relief = soil.b - .5*(textureOffset(terrain,fine,ivec2(0,-1)).b
                               + textureOffset(terrain,fine,ivec2(0, 1)).b);
      // The plain is much quieter than the headwall. Break up the
      // lighting of long rows of cells with patches of sand and meadow.
      float patchLight = bank(p*.063 + .019*fleck);
      float steep = smoothstep(.027,.19,height + patchLight*.077);
      float face = mix(.54 + patchLight*.45,soil.b + .44*relief,steep);
      float shine = smoothstep(.13,.97,face + gullies*.46 + fleck*.11);
      // Keep the alpine shoulders bright and shelter the river bends.
      float sunbreak = 1. - smoothstep(.08,.51,length(p*vec2(1.4,.8))+.18*fleck);
      vec3 ground = stone * (vec3(.3,.44,.62) + shine*vec3(1.1,.84,.52) + fleck*.29 + detail*.158);
      ground += shine*sunbreak*vec3(.19,.132,.046);
      vec3 water = ${basin ? "vec3(.227,.398,.412)" : "vec3(.12,.325,.345)"};
      float shore = soil.g + .053*detail;
      float channel = smoothstep(.12,.58,shore)*(1.-smoothstep(0.,.09,margin));
      ground += vec3(.13,.09,.05)*smoothstep(.25,.59,shore)*shine;
      float riffle = smoothstep(.1,.47,detail + fleck) * smoothstep(.16,.5,shore);
      vec3 stream = water + shine*.114 + fleck*.1 + detail*.084 + riffle*shine*.26;
      ground = mix(ground,stream,channel*.94);

      // The lower haze stays in the folds of the relief. Nearer clouds
      // are independent composited layers above this one draw.
      vec2 shadow = (world.xz + sun.xz*((169.-world.y)/sun.y))*.00026;
      float veil = smoothstep(-.04,.33,bank(shadow) - height*.18);
      ground *= mix(vec3(1.03,.98,.95),vec3(.58,.72,.86),veil);
      vec3 haze = ${basin ? "vec3(.65,.49,.43)" : "vec3(.57,.69,.79)"};
      // Let frayed cloud wrap the ends of the catchment when slow links
      // expose this view for longer. Hide the stretched perimeter.
      float surround = smoothstep(.0,.25,margin + .12*patchLight + .04*fleck);
      float density = smoothstep(-.25,.34,patchLight + fleck*.32 + .12*veil);
      vec3 vapour = mix(haze*vec3(.58,.68,.79),vec3(1.,.9,.76),density);
      ground = mix(ground,haze,.07+.16*veil);
      color = vec4(mix(ground,vapour,surround*(.54+.44*density)),1.);
    }`);
  gl.linkProgram(program);

  // The actual waterline and the terrain meet on the same grid as the game.
  const n = Math.sqrt(heights.length);
  const pixels = new Uint8ClampedArray(4 * n * n);
  const random = seededRandom(key ^ 274632);
  for (let i = 0; i < heights.length; i++) {
    const x = i % n;
    // Keep fine light at the bank but integrate the grade across a few
    // cells inland so a runoff channel cannot alias into stripes.
    const dx = x >= 3 && x < n - 3 ? (heights[i - 1] - heights[i + 1]
      + heights[i - 3] - heights[i + 3]) * n / 2048 : 0;
    const dz = i >= 3 * n && i < heights.length - 3 * n ? (heights[i - n] - heights[i + n]
      + heights[i - 3 * n] - heights[i + 3 * n]) * n / 2048 : 0;
    let light = (bearing * dx + pitch - dz) / Math.sqrt(1 + dx * dx + dz * dz);
    // Trace the ridge shadow towards the same seeded sun as the live valley.
    for (let j = 1; j * n <= i && j <= 24; j++) {
      const u = x + Math.round(j * bearing);
      if (u < 0 || u >= n) break;
      const ridge = heights[i - x - j * n + u];
      if (ridge > heights[i] + pitch * 256 * j / n) { light *= 0.12; break; }
    }
    pixels[4 * i] = (heights[i] + (depth?.[i] ?? 0)) * 255 / 60;
    pixels[4 * i + 1] = (depth?.[i] ?? 0) * 530;
    pixels[4 * i + 2] = 48 + light * 201;
    pixels[4 * i + 3] = random() * 255;
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("Opening shader failed", gl.getProgramInfoLog(program));
    return;
  }
  // The cloud bake used this same context. Reset its targets even if
  // texture allocation or image transfer failed halfway through.
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const eye = eyeAt(0);
  gl.uniform3f(uniform("eye"), eye.x, eye.y, eye.z);
  gl.uniform3f(uniform("sun"), bearing, pitch, -1);
  function resize({ width, height, inset }: Frame) {
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniform("frame"), width / height, inset);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 2 * n * (n - 1));
  }
  // The river changes two channels only. Keep the grid, ridge shadows,
  // seed and projection from the early pass, even on a delayed download.
  function wet({ heights, depth, frame }: Surface & { frame: Frame }) {
    if (!depth) return;
    for (let i = 0; i < heights.length; i++) {
      pixels[4 * i] = (heights[i] + depth[i]) * 255 / 60;
      pixels[4 * i + 1] = depth[i] * 530;
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
    resize(frame);
  }
  resize(frame);
  return { resize, wet, stop: () => gl.getExtension("WEBGL_lose_context")?.loseContext() };
}
