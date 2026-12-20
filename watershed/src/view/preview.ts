import { horizon } from "./horizon.ts";
import { seededRandom } from "../random.ts";

import { eyeAt, overscan, type Course, type Frame, type Surface, type Valley } from "./approach.ts";

const border = 36;
type Canvas = HTMLCanvasElement | OffscreenCanvas;

// Submit the survey shaders after the cloud bake, while the simulation
// is still carving the valley. No seed-specific source or synchronous query.
export function prepareApproach(canvas: Canvas) {
  const context = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!context) return;
  const gl = context;
  gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram()!;
  function shader(type: number, source: string) {
    const stage = gl.createShader(type)!;
    gl.shaderSource(stage, "#version 300 es\n" + source);
    gl.compileShader(stage);
    gl.attachShader(program, stage);
    gl.deleteShader(stage);
  }
  shader(gl.VERTEX_SHADER, `
    uniform sampler2D terrain, ranges;
    uniform vec2 frame;
    uniform vec3 aim;
    uniform float lens;
    uniform vec3 eye;
    out vec3 world;
    void main() {
      // A single strip, doubling back on itself at the end of each row.
      int n = textureSize(terrain, 0).x + ${2 * border};
      vec3 f = normalize(aim - eye);
      vec3 right = normalize(cross(f, vec3(0.,1.,0.)));
      int corner = gl_VertexID - 2*n*(n-1);
      if (corner >= 0) {
        // A sky triangle at the far plane only shades gaps above the peaks.
        vec2 ndc = vec2(corner == 1 ? 3. : -1., corner == 2 ? 3. : -1.);
        world = eye + 5000.*(f+(right*ndc.x*frame.x+cross(right,f)*(ndc.y-frame.y))/lens);
        gl_Position=vec4(ndc,1.,1.);
        return;
      }
      int row = gl_VertexID / (2*n);
      int col = (gl_VertexID/2) % n;
      ivec2 p = ivec2(row%2 == 0 ? col : n-1-col, row + gl_VertexID%2);
      vec2 base=vec2(p)-float(n-1)*.5;
      float scale=256./float(n-${2 * border});
      vec2 rim=max(abs(base)*scale-127.5,0.);
      // Widen the mesh beyond the playable grid toward the same
      // headwaters as the live camera, preserving the near seam.
      vec2 xz=base*scale+sign(base)*rim*rim*max(.43,frame.x*.37);
      float edge=max(abs(xz.x),abs(xz.y))-127.5;
      float roll=smoothstep(0.,38.,edge);
      vec2 uv=base*scale/256.+.5-sign(base)*rim*.009;
      float altitude=textureLod(terrain,uv,0.).r*60.;
      float foot=textureLod(ranges,xz/1024.+.5,0.).r*170.;
      world=vec3(xz.x,mix(altitude,foot,roll),xz.y);
      vec3 d = world - eye;

      float z = dot(d, f);
      vec2 xy = vec2(dot(d,right) / frame.x, dot(d, cross(right,f)));
      gl_Position = vec4(xy * lens + vec2(0.,frame.y*z), z - 2., z);
    }`);
  shader(gl.FRAGMENT_SHADER, `
    precision highp float;
    uniform sampler2D terrain, ranges;
    uniform vec3 eye, sun;
    uniform float age, elevation;
    uniform bool basin;
    in vec3 world;
    out vec4 color;

    float grain(vec2 p) { return texture(terrain, p * (112. / float(textureSize(terrain, 0).x))).a - .5; }
    float bank(vec2 p) {
      vec2 q = mat2(.78,.62,-.62,.78)*p;
      return grain(p)*.54 + grain(q*2.13)*.26 + grain(p*5.7)*.13 + grain(q*15.3)*.07;
    }
    void main() {
      vec3 ray = normalize(world-eye);
      vec3 lowSun = normalize(vec3(sun.x,elevation,-1.));
      float toward = max(0.,dot(ray,lowSun));
      float glow = pow(toward,16.);
      vec3 horizon = basin ? vec3(.989,.8,.536) : vec3(.688,.795,.906);
      horizon += vec3(.21,.095,.004)*glow;
      if (distance(world,eye)>3000.) {
        vec3 zenith = basin ? vec3(.418,.445,.524) : vec3(.27,.49,.705);
        vec2 cloud = ray.xz / (.19+max(0.,ray.y)) * .051 + vec2(age*.00036,0.);
        float cloudLight = bank(cloud) + .35*bank(cloud*4.3);
        vec3 sky = mix(horizon,zenith,smoothstep(-.035,.38,ray.y));
        sky = mix(sky,vec3(.98,.871,.76),smoothstep(.015,.34,cloudLight)*smoothstep(.001,.16,ray.y)*.57);
        sky += vec3(.28,.208,.08)*pow(toward,155.) + vec3(.37,.34,.23)*pow(toward,2200.);
        color=vec4(sky,1.);
        return;
      }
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
      vec3 grass = basin ? vec3(.54,.392,.285) : vec3(.289,.421,.211);
      vec3 rock = basin ? vec3(.48,.26,.17) : vec3(.24,.33,.34);
      vec3 peaks = basin ? vec3(.84,.51,.28) : vec3(.52,.58,.62);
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
      // Cool the folds, leaving a warm ridge above each sunlit reach.
      ground *= mix(vec3(.73,.85,.97),vec3(1.16,1.09,.95),shine);
      ground += vec3(.085,.061,.027)*steep*shine*shine;
      vec3 water = basin ? vec3(.227,.398,.412) : vec3(.108,.286,.302);
      float shore = soil.g + .053*detail;
      float channel = smoothstep(.12,.58,shore)*(1.-smoothstep(0.,.09,margin));
      ground += vec3(.13,.09,.05)*smoothstep(.25,.59,shore)*shine;
      float riffle = smoothstep(.1,.47,detail + fleck) * smoothstep(.16,.5,shore);
      vec3 stream = water + shine*.105 + fleck*.075 + detail*.046 + riffle*shine*.21;
      vec3 sight=normalize(eye-world);
      float flash=pow(max(dot(sight,normalize(vec3(-sun.x,sun.y,-sun.z))),0.),24.);
      float glint=grain(vec2(p.x*4.,p.y*13.-.14*age));
      stream+=vec3(.92,.79,.56)*flash*smoothstep(.06,.33,glint+fleck*.5)*(.25+shine);
      stream+=vec3(.12,.14,.16)*smoothstep(.29,.72,1.-sight.y);
      ground = mix(ground,stream,channel*.94);

      // The lower haze stays in the folds of the relief. Nearer clouds
      // are independent composited layers above this one draw.
      vec2 shadow = (world.xz + sun.xz*((169.-world.y)/sun.y))*.00026;
      float veil = smoothstep(-.04,.33,bank(shadow+vec2(.00061,.00019)*age) - height*.18);
      ground *= mix(vec3(1.03,.98,.95),vec3(.58,.72,.86),veil);
      vec3 haze = basin ? vec3(.81,.537,.364) : vec3(.56,.665,.79);
      // Filter the distant normals over two samples to soften the
      // coarse survey mesh. Keep the live sun direction across the seam.
      vec2 q = world.xz/1024.+.5;
      float dx = textureOffset(ranges,q,ivec2(-1,0)).r-textureOffset(ranges,q,ivec2(1,0)).r;
      float dz = textureOffset(ranges,q,ivec2(0,-1)).r-textureOffset(ranges,q,ivec2(0,1)).r;
      vec3 normal = normalize(vec3(dx,12.8/170.,dz));
      float lit = smoothstep(-.06,.95,dot(normal,normalize(sun))+.35*fleck+.22*patchLight);
      vec3 farStone = mix(grass,rock,smoothstep(4.,47.,world.y+fleck*19.));
      farStone = mix(farStone,peaks,smoothstep(48.,98.,world.y+patchLight*32.));
      farStone *= vec3(.36,.49,.68) + lit*vec3(1.07,.81,.54) + fleck*.34 + detail*.11;
      farStone *= 1.-.23*veil;
      float surround = smoothstep(.015,.19,margin+.043*patchLight);
      ground = mix(ground,farStone,surround);
      float air = smoothstep(210.,640.,distance(world,eye));
      float mist = (.12+.23*veil+.16*patchLight)*surround;
      float fog = .027 + .08*veil + .32*air + mist;
      float distanceFog = smoothstep(.8,1.51,margin);
      haze = mix(haze,horizon,distanceFog);
      float opening = smoothstep(.16,.43,-ray.y);
      float breakLight = 1.-smoothstep(.02,.48,length(p*vec2(1.3,1.))+patchLight*.18);
      // Light a break in the cloud above the valley floor. Let the
      // low sun scatter across backlit ridges in the distance.
      float pool = breakLight * (.54 + .46*shine) * (1.-.72*veil);
      float light = mix(shine,lit,surround);
      ground *= mix(vec3(.79,.81,.94), vec3(1.01,.966,.9),light);
      ground *= 1.-.35*opening*(1.-pool)*(1.-smoothstep(3.,25.,world.y));
      ground += pool * vec3(.17,.131,.049) * (1.-channel);
      ground += glow * vec3(.28,.171,.072) * (.22 + .78*air);
      fog += (1.-opening)*(.14 + .14*glow) + .075*(1.-light);
      fog = min(fog,.88);
      color = vec4(mix(ground,haze,mix(fog,1.,distanceFog)),1.);
    }`);
  gl.linkProgram(program);
  gl.flush();
  return { gl, program };
}

export function approach(canvas: Canvas, frame: Frame, valley: Valley, { heights, depth }: Surface,
    prepared = prepareApproach(canvas)) {
  if (!prepared) return;
  const { gl, program } = prepared;
  const { key, basin, bearing, pitch } = valley;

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
  const { ridgeHeight } = horizon(valley, heights, n);
  const size = 160;
  const ridges = new Uint8ClampedArray(size * size);
  for (let i = 0; i < ridges.length; i++) {
    const x = (i % size + .5 - size / 2) * 1024 / size;
    const z = (Math.floor(i / size) + .5 - size / 2) * 1024 / size;
    const d = Math.max(Math.abs(x), Math.abs(z)) - 127.5;
    if (d > 0) ridges[i] = ridgeHeight(x, z, d) * 255 / 170;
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
  gl.depthFunc(gl.LEQUAL);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(ridges.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(uniform("ranges"), 1);
  gl.activeTexture(gl.TEXTURE0);
  const position = uniform("eye"), aim = uniform("aim"), clock = uniform("age");
  const side = n + 2 * border;
  let route: Course | undefined;
  const start = frame.start;
  function draw() {
    const age = route ? performance.timeOrigin + performance.now() - start : 0;
    const eye = eyeAt(age, route);
    gl.uniform1f(clock, age / 1000);
    gl.uniform3f(position, eye.x + eye.cx, eye.y, eye.z + eye.cz);
    gl.uniform3f(aim, eye.cx, eye.cy, eye.cz);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const count = 2 * side * (side - 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, count);
    if (route) gl.drawArrays(gl.TRIANGLES, count, 3);
  }
  gl.uniform1f(uniform("elevation"), valley.elevation ?? .06);
  gl.uniform1i(uniform("basin"), Number(basin));
  gl.uniform3f(uniform("sun"), bearing, pitch, -1);
  function resize({ width, height, inset }: Frame, course = route) {
    route = course;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniform("frame"), width / height, inset);
    gl.uniform1f(uniform("lens"), 1.9626 / (route ? 1 : overscan));
    draw();
  }
  // The river changes two channels only. Keep the grid, ridge shadows,
  // seed and projection from the early pass, even on a delayed download.
  function wet({ heights, depth, frame }: Surface & { frame: Frame }, course: Course) {
    route = course;
    if (!depth) return;
    for (let i = 0; i < heights.length; i++) {
      pixels[4 * i] = (heights[i] + depth[i]) * 255 / 60;
      pixels[4 * i + 1] = depth[i] * 530;
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
    resize(frame);
  }
  resize(frame);
  return { resize, wet, draw, stop: () => gl.getExtension("WEBGL_lose_context")?.loseContext() };
}
