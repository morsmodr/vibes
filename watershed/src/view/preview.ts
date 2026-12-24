import { basinRim } from "./basinRim.ts";
import { riverbedMask, throat, valleyFloor } from "./downstreamFloor.ts";
import { pad } from "../reach/domain.ts";
import { riverCell } from "./framing.ts";
import { fitHomes, type Vec3 } from "./landing.ts";
import { lightPalette, optics, soilPalette, sandstonePixels, sectionHeight } from "./materials.ts";
import { adoptRivers, type Rivers } from "./threads.ts";
import { silhouettes } from "./woodland.ts";
import { horizon } from "./horizon.ts";
import { seededRandom } from "../random.ts";
import type { Outlet } from "../reach/outfalls.ts";

import { course, eyeAt, type Course, type Frame, type Surface, type Valley } from "./approach.ts";

const border = 36;
type Canvas = HTMLCanvasElement | OffscreenCanvas;

export function survey({ heights, homes, frame, landmarks }: Surface & { frame: Frame }, depth: Float32Array, focus: { x: number; y: number }) {
  const n = Math.sqrt(heights.length), cell = 256 / n, half = (n - 1) / 2;
  const index = (x: number) => Math.max(0, Math.min(n - 1, Math.round(x / cell + half)));
  const ground = (x: number, z: number) => heights[index(z) * n + index(x)];
  const at = riverCell(n, focus.x, depth);
  const x = at >= 0 ? at % n : focus.x, y = at >= 0 ? Math.floor(at / n) : focus.y;
  const river: Vec3 = { x: (x - half) * cell, y: 29, z: (y - half) * cell };
  const roofs: Vec3[] = (homes ?? []).map(h => ({ x: (h.x - half) * cell,
    y: heights[h.y * n + h.x] + 1.8, z: (h.y - half) * cell }));
  for (const p of landmarks ?? []) roofs.push({ x: p.x, y: p.y, z: p.z });
  const { eye, target } = fitHomes(river, roofs, ground, frame.cssWidth, frame.cssHeight,
    1 / Math.tan(27 * Math.PI / 180), -frame.inset);
  return course(eye, target);
}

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
    uniform bool drawingSites;
    layout(location=0) in vec4 site;
    out float finish;
    out vec3 world;
    void main() {
      // A single strip, doubling back on itself at the end of each row.
      int n = textureSize(terrain, 0).x + ${2 * border};
      vec3 f = normalize(aim - eye);
      vec3 right = normalize(cross(f, vec3(0.,1.,0.)));
      finish = 0.;
      if (drawingSites) {
        finish = site.w;
        world = site.xyz;
        vec3 d = world - eye;
        float z = dot(d,f);
        vec2 xy = vec2(dot(d,right)/frame.x,dot(d,cross(right,f)));
        gl_Position = vec4(xy*lens + vec2(0.,frame.y*z),z-2.,z);
        return;
      }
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
    uniform float age, elevation, detailAge;
    uniform sampler2D banks, soilTable, fractures, field, section;
    uniform float mappedAt;
    uniform vec2 basinOffset;
    uniform vec3 shadeLight, directLight, deepWater, shallows, cliff, foliage;
    uniform float extinction;
    in float finish;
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

      vec3 horizon = basin ? vec3(.993,.845,.626) : vec3(.688,.795,.906);
      horizon += vec3(.21,.095,.004)*glow;
      if (distance(world,eye)>3000.) {
        vec3 zenith = basin ? vec3(.418,.445,.524) : vec3(.27,.49,.705);
        vec2 cloud = ray.xz / (.19+max(0.,ray.y)) * .051 + vec2(age*.00036,0.);
        float cloudLight = bank(cloud) + .35*bank(cloud*4.3);
        vec2 high = ray.xz / (.1+max(0.,ray.y)) * .21 + basinOffset + vec2(age*.0005,0.);
        float density = texture(field,high).r + .21*(texture(field,high*2.9).r-.5);
        float cover = smoothstep(.44,.61,density)*smoothstep(.03,.23,ray.y)*smoothstep(0.,1.,age-mappedAt);
        vec3 sky = mix(horizon,zenith,smoothstep(-.035,.38,ray.y));
        sky = mix(sky,vec3(.98,.871,.76),smoothstep(.015,.34,cloudLight)*smoothstep(.001,.16,ray.y)*.57);
        sky += vec3(.35,.228,.086)*pow(toward,112.) + vec3(.42,.56,.31)*pow(toward,4800.);
        sky *= 1.-.24*smoothstep(.09,.24,ray.y)*smoothstep(.052,.24,cloudLight);
        if (basin) sky *= 1.-vec3(.18,.15,.10)*smoothstep(.044,.23,ray.y)*(.47+cloudLight);
        sky = mix(sky,basin ? vec3(.59,.44,.46) : vec3(.55,.64,.78),cover*.79);
        float wisps = smoothstep(.015,.27,cloudLight)*smoothstep(.053,.19,ray.y);
        sky = mix(sky,vec3(1.,.886,.754),wisps*.57);
        color=vec4(sky,1.);
        return;
      }
      vec2 p = world.xz / 256.;
      float grow = smoothstep(.05,1.45,detailAge);
      if (finish != 0.) {
        bool roof = finish < -1.;
        vec3 timber = finish < 0. ? (roof ? vec3(.61,.256,.103) : vec3(.71,.56,.35)) * abs(finish)
                                  : sqrt(foliage)*finish*1.32;
        float fog = smoothstep(130.,480.,length(world-eye));
        vec3 tint = basin ? vec3(.55,.36,.245) : vec3(.286,.43,.52);
        color = vec4(mix(timber,tint,.09+.72*fog),finish<0. ? smoothstep(.18,1.68,detailAge) : grow);
        return;
      }
      vec4 edge = texture(banks,clamp(p+.5,.002,.998))*(1.-smoothstep(.487,.515,max(abs(p.x),abs(p.y))));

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
      // A linear-light sample of the playable altitude and grade ramp.
      vec3 faceNormal = cross(dFdx(world),dFdy(world));
      float slope = length(faceNormal.xz)/max(.0001,abs(faceNormal.y));
      vec3 stone = texture(soilTable,vec2(height,slope*.5)).rgb;
      // Recover small breaks in the slope without enlarging the height mesh.
      float relief = soil.b - .5*(textureOffset(terrain,fine,ivec2(0,-1)).b
                               + textureOffset(terrain,fine,ivec2(0, 1)).b);
      // The plain is much quieter than the headwall. Break up the
      // lighting of long rows of cells with patches of sand and meadow.
      float patchLight = bank(p*.063 + .019*fleck);
      // Same world axes, seeded drift and fracture projections as ground.ts.
      // Resolve the vertical joints before the last cloud has passed.
      float mapped = smoothstep(.0,.78,age-mappedAt);
      vec2 axis = mat2(.8,.6,-.6,.8)*world.xz;
      vec2 valley = vec2(textureLod(field,axis*.0024+basinOffset,1.).r,
        textureLod(field,world.xz*.0031,1.).r)-.5;
      vec2 reach = world.xz + valley*17.;
      float noise = texture(field,reach*.0127+world.y*.009).r-.5;
      vec2 plane = reach+vec2(noise,-.71*noise)*2.42;
      float grit = texture(field,plane*.0161+world.y*.009).a-.5;
      float fold = world.y + dot(world.xz,vec2(.086,-.033)) + valley.x*3.4 + noise*.87 + grit*.22;
      vec2 cliffUV = world.xz + valley*5. + noise*.91 + world.y*(basin?.026:.41);
      float wall = fold*(basin?.0078:.005);
      vec3 weights = normalize(faceNormal);
      weights *= weights;
      vec4 slab = texture(fractures,plane*.034)*weights.y
        + texture(fractures,vec2(cliffUV.y*.013,wall))*weights.x
        + texture(fractures,vec2(cliffUV.x*.013,wall))*weights.z;
      float bare = smoothstep(.09,.63,slope)*mapped;
      float split = dot(slab.rg-.5,vec2(sun.x,-.87))+(slab.b-.56);
      float facet = clamp(1.+bare*(split*1.1+(slab.a-.5)*.53),.52,1.48);
      float steep = smoothstep(.027,.19,height + patchLight*.077);
      float face = mix(.54 + patchLight*.45,soil.b + .44*relief,steep);
      float shine = smoothstep(.13,.97,face + gullies*.46 + fleck*.11);
      // Keep the alpine shoulders bright and shelter the river bends.
      float sunbreak = 1. - smoothstep(.08,.51,length(p*vec2(1.4,.8))+.18*fleck);
      vec3 lightField = mix(shadeLight,directLight,shine);
      vec3 ground = sqrt(max(vec3(0.),stone*lightField))*(.78+.35*shine+.36*fleck+.25*detail);
      ground += shine*sunbreak*vec3(.16,.113,.04);
      // Bedding breaks along gullies and erodes into scree. Avoid
      // contour bands that repeat at equal intervals up every mesa.
      float exposure = smoothstep(7.,26.,world.y)*(1.-smoothstep(45.,115.,world.y));
      float seam = texture(field,vec2(axis.x*.0061+grit*.062,fold*.051+valley.y*.29)).r;
      float ledge = smoothstep(.57,.69,seam)*smoothstep(.01,.47,valley.x+.28);
      if (basin) {
        // Same geological contacts as the playable stone. Reuse the
        // warped elevation rather than painting stripes in screen space.
        float bed = world.y + dot(world.xz,vec2(.051,-.024)) + dot(valley,vec2(1.1,.8)) + noise*.93 + grit*.34;
        vec4 layer = texture(section,vec2(bed/${sectionHeight}.0,.5));
        // Deep joints interrupt the lip. In shade the contact is
        // mostly a colour change, with little direct grazing light.
        float crack = dot(valley,vec2(.69,.85)) + .49*(slab.a-.5) + noise*.31;
        float cut = smoothstep(.016,.157,abs(crack))*(.72+.45*grit);
        float ridgeLight = (layer.a-.502)*(.46+.96*shine);
        vec3 sandstone = sqrt(layer.rgb*lightField)*(.83+.22*shine+ridgeLight+.24*grit);
        ground = mix(ground,sandstone,bare*smoothstep(6.,13.,world.y)*(.26+.66*cut));
        ground *= 1.-bare*.24*(1.-cut);
        ground += vec3(.17,.09,.044)*exposure*(.35+shine)*(.34+ledge+detail);
      }
      vec2 q = world.xz/1024.+.5;
      float outerRiver = texture(ranges,q).g * smoothstep(0.,.025,margin);
      float shore = max(soil.g,edge.a*1.35) + .044*detail;
      float bankLine = edge.b * (1.-smoothstep(.08,.55,shore));
      ground = mix(ground,ground*vec3(.73,1.04,.88),edge.g*.53);
      ground = mix(ground,vec3(.55,.49,.39)*(.62+.48*shine+detail*.18),bankLine*.69);
      float channel = max(smoothstep(.05,.34,shore)*(1.-smoothstep(0.,.09,margin)), outerRiver);
      ground += vec3(.13,.09,.05)*smoothstep(.25,.59,shore)*shine;
      // Use the live refracted path length and absorption curve. At
      // survey distance the reflected sky is one broad moving facet.
      vec2 ripples = vec2(p.x*3.+fleck*.04,p.y*11.-age*.12);
      float wave = grain(ripples) + .32*grain(ripples*2.1+age*.17);
      vec3 reflectedRay = reflect(ray,normalize(vec3(.09*wave,1.,.068*detail)));
      float cosine = clamp(-ray.y+.07*wave,0.,1.);
      float path = max(edge.a, outerRiver * .7) / (.6*sqrt(mix(1.,cosine*cosine,${optics.indexSquared})));
      float deep = smoothstep(${optics.shallow},${optics.deep},path+wave*.16);
      vec3 body = mix(shallows,deepWater,deep)*(.66+.79*shine);
      // Even a sheltered reach reflects the cool sky above the warm horizon.
      vec3 skyWater = mix(horizon*horizon,vec3(.22,.38,.52),smoothstep(.0,.39,reflectedRay.y));
      vec3 reflected = mix(cliff,skyWater,smoothstep(.02,.36,reflectedRay.y));
      float fresnel = .02+.98*pow(1.-cosine,5.);
      float spec = max(dot(reflectedRay,lowSun),0.);
      float spark = pow(spec,182.)*1.9+pow(spec,14.)*(.1+.86*smoothstep(.19,.38,wave));
      vec3 gravel = mix(ground*ground,deepWater,.64);
      vec3 transmitted = mix(gravel,body,1.-exp(-path*extinction));
      vec3 stream = sqrt(max(vec3(.0),mix(transmitted,reflected,.035+.965*fresnel)
        + vec3(1.79,1.06,.365)*spark*(.24+.76*shine)));
      float rapid = smoothstep(.016,.107,abs(relief)+.07*fleck);
      stream += vec3(.62,.73,.79)*rapid*smoothstep(.15,.45,wave+fleck*.42)*.68;
      ground = mix(ground,stream,channel);

      // The lower haze stays in the folds of the relief. Nearer clouds
      // are independent composited layers above this one draw.
      vec2 shadow = (world.xz + sun.xz*((169.-world.y)/sun.y))*.00026;
      float veil = smoothstep(-.04,.33,bank(shadow+vec2(.0021,.00048)*age) - height*.18);
      vec2 cloudUV = (world.xz + lowSun.xz*((95.-world.y)/sun.y))/360.
        + vec2(.145-sun.x*.37,(95./sun.y-108.)/360.-.26);
      float shelter = smoothstep(.403,.538,texture(field,cloudUV).r);
      veil = mix(veil,shelter,.84*mapped);
      ground *= mix(vec3(1.11,1.02,.96),vec3(.49,.65,.83),veil);
      vec3 haze = basin ? vec3(.81,.537,.364) : vec3(.56,.665,.79);
      // Filter the distant normals over two samples to soften the
      // coarse survey mesh. Keep the live sun direction across the seam.
      float dx = textureOffset(ranges,q,ivec2(-1,0)).r-textureOffset(ranges,q,ivec2(1,0)).r;
      float dz = textureOffset(ranges,q,ivec2(0,-1)).r-textureOffset(ranges,q,ivec2(0,1)).r;
      vec3 normal = normalize(vec3(dx,12.8/170.,dz));
      float lit = smoothstep(-.06,.95,dot(normal,normalize(sun))+.35*fleck+.22*patchLight);
      vec3 farStone = mix(grass,rock,smoothstep(4.,47.,world.y+fleck*19.));
      farStone = mix(farStone,peaks,smoothstep(48.,98.,world.y+patchLight*32.));
      farStone *= vec3(.36,.49,.68) + lit*vec3(1.07,.81,.54) + fleck*.34 + detail*.11;
      farStone *= 1.-.23*veil;
      float surround = smoothstep(.02,.36,margin+.22*patchLight+.3*valley.x)*smoothstep(0.,.05,margin);
      // Mist gathers with an uneven, round distance from the valley. Measured
      // from the map's edge it draws the edge.
      float country = smoothstep(.4,1.1,length(p*vec2(1.,.9))+.34*patchLight+.3*valley.x);
      ground = mix(ground,farStone,surround);
      float fogDistance = length(world-eye)*(1.-.39*smoothstep(36.,145.,world.y))
        *(.55+.45*smoothstep(-.95,-.14,ray.y));
      float air = pow(smoothstep(${optics.hazeNear.toFixed(1)},${optics.hazeFar.toFixed(1)},fogDistance),${optics.hazePower});
      float mist = (.12+.23*veil+.16*patchLight)*country;
      float fog = .025 + .06*veil + .68*air + mist;
      float distanceFog = smoothstep(.8,1.51,margin);
      haze = mix(haze,horizon,distanceFog);
      float opening = smoothstep(.16,.43,-ray.y);
      float breakLight = 1.-smoothstep(.055,.53,length(p*vec2(1.18,.86))+patchLight*.18);
      // Light a break in the cloud above the valley floor. Let the
      // low sun scatter across backlit ridges in the distance.
      float slit = dot(ray.xz,vec2(-lowSun.z,lowSun.x)) + .006*age + .27*ray.y;
      float shaft = smoothstep(-.035,.24,bank(vec2(.058*slit,.0014*age)+.002));
      float pool = breakLight * (.54 + .46*shine) * (1.-.72*veil);
      float light = mix(shine,lit,surround);
      ground *= mix(vec3(.79,.81,.94), vec3(1.01,.966,.9),light);
      ground *= 1.-.35*opening*(1.-pool)*(1.-smoothstep(3.,25.,world.y));
      ground += pool * vec3(.17,.131,.049) * (1.-channel);
      ground += glow * vec3(.28,.171,.072) * (.22 + .78*air);
      fog += (1.-opening)*(.14 + .14*glow) + .075*(1.-light);
      float cap = smoothstep(52.,98.,world.y+11.*patchLight);
      if (basin) {
        ground *= 1.-.22*exposure;
        ground += vec3(.24,.097,.026)*exposure*(.15+ledge+.83*fleck);
        ground += vec3(.24,.16,.095)*bare*shine*(.4+grit)*smoothstep(12.,36.,world.y);
      } else {
        ground += vec3(.31,.32,.32)*cap*(.45+lit+fleck*.5);
      }
      ground *= facet;
      ground *= 1.-edge.r*grow*.52;
      float cold = smoothstep(.21,.51,-ray.y)*(1.-pool)*(1.-channel);
      // Keep the step from talus to cliff readable in shade.
      vec3 cool = ground*vec3(.43,.66,.94) + vec3(.022,.047,.073)*(.6+fleck+grit);
      ground = mix(ground,cool,cold*(basin?.82:.39));
      ground *= 1. + mapped*(.42*grit+.26*noise-.35*bare*cold);
      if (basin) {
        float slant = smoothstep(.3,.82,shine)*smoothstep(.07,.48,-ray.y);
        ground += vec3(.20,.086,.018)*slant*(1.-veil)*(1.-channel);
        fog += .11*country*(1.-lit);
      }
      // Carry the sun down the pass instead of brightening every summit.
      float breakInCloud = pow(toward,64.)*smoothstep(.59,.94,1.+ray.y);
      ground += vec3(.33,.195,.062)*breakInCloud*(.44+shaft);
      ground += vec3(.49,.31,.126)*glow*shaft*smoothstep(.52,1.09,1.+ray.y);
      ground += pool * vec3(.128,.107,.054)*(.55+shaft);
      ground += vec3(.28,.169,.052)*glow*(.14+shaft)*smoothstep(.64,.95,1.+ray.y);
      if (basin) ground += vec3(.26,.12,.036)*pool*(1.-cold)*(.48+.38*detail);
      float drifting = grain(p*.063 + vec2(.0018,-.00032)*age);
      fog += .11*smoothstep(.055,.315,drifting)*(1.-smoothstep(4.,39.,world.y));
      fog = min(fog,.88);
      if (basin) fog *= .63;
      else haze = mix(haze,vec3(.236,.386,.575),.48*country*(1.-distanceFog));
      vec3 litGround = mix(ground,haze,mix(fog,1.,distanceFog));
      float sand = edge.b*(1.-smoothstep(.12,.48,shore));
      litGround = mix(litGround,vec3(.56,.488,.371)*(.74+detail*.26),sand*.46);
      color = vec4(mix(litGround,stream,channel*.71),1.);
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
  const { ridgeHeight, noise } = horizon(valley, heights, n);
  const size = 160;
  // RG8 outer ranges texture: R = carved elevation, G = extended downstream river mask.
  const ridges = new Uint8ClampedArray(size * size * 2);
  const dummyBanks = new Uint8Array(1);
  const bedScratch = new Float32Array(1);
  function fillRidges(rim?: ReturnType<typeof basinRim>, outlets?: Outlet[], outer?: Float32Array, rivers?: Rivers) {
    const hasFlow = !!(outlets && outer && rivers);
    if (hasFlow) adoptRivers(outlets, outer, rivers);
    const margin = hasFlow ? throat(outlets, outer) : undefined;
    for (let i = 0; i < size * size; i++) {
      const x = (i % size + .5 - size / 2) * 1024 / size;
      const z = (Math.floor(i / size) + .5 - size / 2) * 1024 / size;
      const d = Math.max(Math.abs(x), Math.abs(z)) - 127.5;
      if (d <= 0) {
        ridges[2 * i] = 0;
        // Hold the rivers of the first cells outside just within the border,
        // so that filtering does not thin them where they cross it.
        const out = 128 / (d + 127.5);
        ridges[2 * i + 1] = margin && d > -7 ? 255 * margin(x * out, z * out, ridgeHeight(x * out, z * out, 0.5)).channel : 0;
        continue;
      }
      let h = ridgeHeight(x, z, d);
      if (rim) h = rim(x, z, h, 0);
      let waterMask = 0;
      if (margin && d <= pad) {
        const { height, channel } = margin(x, z, h);
        h = height;
        waterMask = channel;
      } else if (hasFlow) {
        bedScratch[0] = -1e9;
        h = valleyFloor(outlets, x, z, h, dummyBanks, 0, bedScratch);
        if (bedScratch[0] > -1e8) waterMask = riverbedMask(bedScratch[0], h);
      }
      ridges[2 * i] = h * 255 / 170;
      ridges[2 * i + 1] = waterMask * 255;
    }
  }
  // Populate dry Alpine ridges immediately so the pre-water flyover shows peaks; Basin awaits settled rim in wet().
  if (!basin) fillRidges();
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
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, size, size, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(ridges.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(uniform("ranges"), 1);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.uniform1i(uniform("banks"), 2);
  const palette = lightPalette(basin);
  gl.uniform3fv(uniform("shadeLight"), palette.shade);
  gl.uniform3fv(uniform("directLight"), palette.sun);
  gl.uniform3fv(uniform("deepWater"), palette.pool);
  gl.uniform3fv(uniform("shallows"), palette.shoal);
  gl.uniform3fv(uniform("cliff"), palette.cliff);
  gl.uniform3fv(uniform("foliage"), palette.foliage);
  gl.uniform1f(uniform("extinction"), palette.extinction);
  const soil = soilPalette(basin);
  const table = new Uint8ClampedArray(64*32*4);
  const tint = { r: 0, g: 0, b: 0 };
  for (let j = 0; j < 32; j++) for (let i = 0; i < 64; i++) {
    soil(tint, (i+.5)*60/64, (j+.5)*2/32, 0);
    const k = (j*64+i)*4;
    table[k] = tint.r*255;
    table[k+1] = tint.g*255;
    table[k+2] = tint.b*255;
  }
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(table.buffer));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(uniform("soilTable"), 3);
  const strata = sandstonePixels();
  gl.activeTexture(gl.TEXTURE6);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, strata.length/4, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, strata);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.uniform1i(uniform("section"), 6);
  const mappedAt = uniform("mappedAt");
  gl.uniform1f(mappedAt, 1e6);
  gl.uniform2f(uniform("basinOffset"), (key%97)/97, (key%31)/31);
  const maps = ["field", "fractures"].map((name, i) => {
    gl.activeTexture(gl.TEXTURE4+i);
    const map = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, map);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4).fill(128));
    gl.uniform1i(uniform(name), 4+i);
    return map;
  });
  function detail({ cloud, rock }: { cloud: Uint8Array; rock: Uint8Array }) {
    for (const [i, data] of [cloud, rock].entries()) {
      gl.activeTexture(gl.TEXTURE4+i);
      gl.bindTexture(gl.TEXTURE_2D, maps[i]);
      const size = Math.sqrt(data.length/4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(mappedAt, (performance.timeOrigin + performance.now() - start)/1000);
  }
  gl.activeTexture(gl.TEXTURE0);
  const sites = gl.createVertexArray();
  const populated = uniform("drawingSites"), elapsed = uniform("detailAge");
  let countSites = 0, wetAt = 0;
  const position = uniform("eye"), aim = uniform("aim"), clock = uniform("age");
  const side = n + 2 * border;
  let route: Course;
  const start = frame.start;
  function draw(camera?: ReturnType<typeof eyeAt>) {
    const age = performance.timeOrigin + performance.now() - start;
    const eye = camera ?? eyeAt(age, route);
    gl.uniform1f(clock, age / 1000);
    gl.uniform1f(elapsed, (age-wetAt) / 1000);
    gl.uniform3f(position, eye.x + eye.cx, eye.y, eye.z + eye.cz);
    gl.uniform3f(aim, eye.cx, eye.cy, eye.cz);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const count = 2 * side * (side - 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, count);
    gl.drawArrays(gl.TRIANGLES, count, 3);
    if (countSites && age > wetAt + 50) {
      gl.bindVertexArray(sites);
      gl.uniform1i(populated, 1);
      gl.enable(gl.BLEND);
      // Translucent fading trees and cottages must test depth against terrain
      // without writing depth that punches holes through overlapping canopies.
      gl.depthMask(false);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, countSites);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.uniform1i(populated, 0);
      gl.bindVertexArray(null);
    }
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
    gl.uniform1f(uniform("lens"), 1.9626);
    draw();
  }
  // The river changes two channels only. Keep the grid, ridge shadows,
  // seed and projection from the early pass, even on a delayed download.
  function wet({ heights, depth, homes, frame, rim, outlets, outer, rivers }: Surface & { frame: Frame }, course: Course) {
    route = course;
    if (!depth) return;
    if (basin || (outlets && outer && rivers)) {
      fillRidges(basin ? (rim && basinRim(127.5, noise, bearing, rim)) : undefined, outlets, outer, rivers);
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(ridges.buffer));
    }
    wetAt = performance.timeOrigin + performance.now() - start;
    const { cover, vertices } = silhouettes(valley, { heights, depth, homes });
    gl.activeTexture(gl.TEXTURE2);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, cover);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(sites);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);
    gl.enableVertexAttribArray(0);
    gl.bindVertexArray(null);
    countSites = vertices.length / 4;
    for (let i = 0; i < heights.length; i++) {
      pixels[4 * i] = (heights[i] + depth[i]) * 255 / 60;
      pixels[4 * i + 1] = depth[i] * 530;
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
    resize(frame);
  }

  return { resize, wet, draw, detail, stop: () => gl.getExtension("WEBGL_lose_context")?.loseContext() };
}
