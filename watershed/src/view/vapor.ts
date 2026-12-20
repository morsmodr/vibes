import { gpuBanks } from "./vapor-gpu.ts";
import type { Frame, Valley } from "./approach.ts";
import { seededRandom } from "../random.ts";

// Bake the relief of each cloud bank, then integrate the light reaching
// its upper and lower layers. Only the finished images travel to the page.
export async function vapor(canvas: OffscreenCanvas, frame: Frame, { key, basin, pitch, bearing }: Valley, gpu: boolean) {
  const aspect = Math.min(1.9, Math.max(.51, frame.width / frame.height));
  const pixels = Math.min(1_240_000, Math.max(720_000, frame.width * frame.height));
  const h = Math.round(Math.min(1440, Math.sqrt(pixels / aspect)));
  const w = Math.round(h * aspect);
  const random = seededRandom(key ^ 0x18ca9d);
  // Adjacent slices of the same noise volume in R and G. The shader
  // interpolates vertically after the hardware filters in the other axes.
  const data = new Uint8Array(256 * 256 * 2);
  for (let i = 0; i < data.length; i += 2) data[i] = random() * 256;
  for (let i = 0; i < 65536; i++) {
    const x = (i + 37) & 255, y = ((i >> 8) + 17) & 255;
    data[2 * i + 1] = data[2 * (y * 256 + x)];
  }
  // Match the low bank's object-fit crop and 105° gradient. WebGL
  // measures y from below. The corridor spans 27–71% across the layer.
  const { cssWidth: width, cssHeight: height } = frame;
  const scale = Math.max(width/w, height/h);
  const dx = Math.cos(Math.PI/12), dy = Math.sin(Math.PI/12);
  const span = width*dx + height*dy;
  const inset = (width-w*scale)*.36*dx + ((height-h*scale)*.12+h*scale)*dy;
  const opening = [w*scale*dx/(span*.22), -h*scale*dy/(span*.22), (inset/span-.49)/.22];
  const sun = [bearing, 1, pitch];
  const shade = basin ? [.192,.168,.211] : [.125,.208,.291];
  const beam = basin ? [1.057,.836,.665] : [1.03,.91,.739];
  if (gpu && navigator.gpu) {
    try {
      const banks = await gpuBanks(w, h, data, sun, shade, beam, opening);
      if (banks) return banks;
    } catch (error) {
      console.warn("Cloud pipelines unavailable, using WebGL2", error);
    }
  }
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("webgl2", { antialias: false, alpha: true });
  if (!context) return;
  const gl = context;
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const vertex = `
      void main() {
        vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
        gl_Position = vec4(p, 0., 1.);
      }`;
  const shared = `
      precision highp float;
      uniform sampler2D field, relief;
      uniform vec2 size;
      uniform vec3 sun, shade, beam, opening;
      uniform float layer;
      uniform int samples;
      out vec4 color;

      float noise3(vec3 p) {
        vec3 f=fract(p), i=floor(p);
        f=f*f*(3.-2.*f);
        vec2 v=texture(field,(i.xy+f.xy+vec2(37.,17.)*i.z+.5)/256.).rg;
        return mix(v.r,v.g,f.z)-.5;
      }
  `;
  const bake = link(shared + `
      float n(vec2 p) { return noise3(vec3(p,0.)); }
      const mat2 turn=mat2(.816,.578,-.578,.816);
      // Rounded lobes rise out of a shared, wind-sheared cloud body.
      // Break their silhouettes with smaller eddies only at the surface.
      float billow(vec2 p) {
        vec2 cell=floor(p), f=fract(p);
        float d=1.;
        for(int i=0;i<samples;i++) {
          vec2 corner=vec2(i&1,i>>1);
          vec2 offset=texture(field,(cell+corner+.5)/256.).rg-.5;
          vec2 v=corner+offset*.69-f;
          d=min(d,dot(v,v));
        }
        return sqrt(max(.0,1.-1.52*d))-.72;
      }
      float heightAt(vec2 p) {
        p=turn*p;
        p.x*=.83;
        vec2 curl=vec2(n(p*2.03),n(turn*p*2.03+43.))*.19
                 +vec2(n(p*6.2),n(turn*p*6.2+90.))*.072
                 +vec2(n(p*17.),n(turn*p*17.+81.))*.029;
        vec2 q=p+curl;
        float h=.76*n(turn*q)+.38*n(q*2.12);
        float folds=billow(q*3.3)*.25+billow(turn*q*8.45)*.115;
        h+=folds+.105*n(q*12.4)+.062*n(turn*q*27.)+.029*n(p*61.)+.016*n(turn*p*109.);
        return .485+.50*h;
      }
      void main() {
        float span=max(size.x,size.y);
        vec2 p=(gl_FragCoord.xy-size*.5)/span*4.28 + layer*vec2(5.9,9.4)+vec2(2.,1.);
        color=vec4(heightAt(p),0.,0.,1.);
      }`);
  const scatter = link(shared + `
      void main() {
        vec2 uv=gl_FragCoord.xy/size;
        float span=max(size.x,size.y);
        float z=texture(relief,uv).r;
        vec2 ray=sun.xy*span/size;
        float cover=smoothstep(.46,.82,texture(relief,uv+ray*.082).r)*.16;
        vec4 under=vec4(.058,.094,.17,1.)*cover;
        float d=z-.487-.027*layer;
        // One broken front shared across altitudes. The thickest towers
        // gather at the sides and thin out over the approaching river.
        d+=.235*(abs(uv.x-.52)-.29)+.054*(uv.y-.48);
        // Premultiply the clear corridor into the far bank once. CSS
        // masking the moving, magnified layer rerasterized the viewport.
        float opacity = layer==0. ? mix(4./15.,1.,min(1.,abs(dot(opening,vec3(uv,1.))))) : 1.;
        if(d<-.072){ color=under*opacity; return; }
        // Sample the path to the sun once. Each point on the camera ray
        // sees a different amount of that column above it.
        vec4 column;
        column.x=texture(relief,uv+ray*.003).r-z-.003*sun.z;
        column.y=texture(relief,uv+ray*.012).r-z-.012*sun.z;
        column.z=texture(relief,uv+ray*.037).r-z-.037*sun.z;
        column.w=texture(relief,uv+ray*.094).r-z-.094*sun.z;
        float veil=texture(relief,uv+ray*.186).r-z-.186*sun.z;
        // Compare the lit shoulder and the lee side at two scales.
        float facing=texture(relief,uv-ray*.012).r-texture(relief,uv+ray*.012).r;
        facing+=.45*(texture(relief,uv-ray*.033).r-texture(relief,uv+ray*.033).r);
        float bounce=smoothstep(-.075,.096,facing);
        float glow=exp(-2.5*length(uv-vec2(.5+sun.x,.96)));
        float rim=exp(-max(d,0.)*21.);
        vec3 q=vec3(gl_FragCoord.xy/span*62.,z*5.+layer*14.);
        vec2 slant=(uv-vec2(.5,.17))*vec2(size.x,size.y)/span;
        vec4 fog=vec4(0.);
        for(int i=0;i<samples;i++) {
          float t=float(i)*.027-.063;
          // Project the ray through the cloud instead of sampling
          // a fixed vertical column of detail at every altitude.
          vec3 p=q+vec3(slant*12.,-11.)*t;
          float f=noise3(p)+.48*noise3(p*2.31)+.24*noise3(p*5.11);
          float density=smoothstep(-.038,.039,t+.046*f)*smoothstep(-.023,.027,d-t+.025*f);
          float extinction=1.-exp(-density*.73);
          vec4 depth=smoothstep(vec4(-.021),vec4(.079),column+t-.022*f);
          float optical=dot(depth,vec4(.32,.64,1.34,1.68))+smoothstep(-.1,.1,veil+t);
          float light=.68*exp(-optical)+.365*exp(-.36*optical);
          float skylight=smoothstep(.29,.74,z-t);
          vec3 rgb=shade+vec3(.125,.15,.178)*skylight+beam*(light*(.49+.43*bounce)+.026)
                   +(.32*rim+glow)*light*vec3(.66,.34,.10);
          fog+=(1.-fog.a)*extinction*vec4(rgb,1.);
        }
        color=(vec4(min(fog.rgb,vec3(fog.a)),fog.a)+under*(1.-fog.a))*opacity;
      }`);

  // A driver may still specialize a linked pipeline on its first draw.
  // Give each target only the shader it actually runs.
  function link(fragment: string) {
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, "#version 300 es\n" + source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    return program;
  }
  gl.flush();
  const field = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, field);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  const target = gl.createFramebuffer();
  gl.activeTexture(gl.TEXTURE1);
  const relief = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, relief);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, relief, 0);
  // LINK_STATUS can force a synchronous compiler wait in the GPU process.
  await Promise.all([bake, scatter].map(p => linked(gl, p, parallel)));
  if (!gl.getProgramParameter(bake, gl.LINK_STATUS) || !gl.getProgramParameter(scatter, gl.LINK_STATUS) ||
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return;
  gl.useProgram(bake);
  // Keep the corner and ray loops bounded at draw time. Unrolling
  // them makes some drivers specialize a much larger first pipeline.
  gl.uniform1i(gl.getUniformLocation(bake, "samples"), 4);
  gl.uniform2f(gl.getUniformLocation(bake, "size"), w, h);
  const bank = gl.getUniformLocation(bake, "layer");
  gl.useProgram(scatter);
  const uniform = (name: string) => gl.getUniformLocation(scatter, name);
  const layer = uniform("layer");
  gl.uniform1i(uniform("samples"), 8);
  gl.uniform2f(uniform("size"), w, h);
  gl.uniform3fv(uniform("sun"), sun);
  gl.uniform3fv(uniform("shade"), shade);
  gl.uniform3fv(uniform("beam"), beam);
  gl.uniform3fv(uniform("opening"), opening);
  gl.uniform1i(uniform("relief"), 1);
  // A single-channel target stores height. Reuse it for all three banks.
  const banks: ImageBitmap[] = [];
  for (let i = 0; i < 3; i++) {
    gl.useProgram(bake);
    gl.uniform1f(bank, i);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!i) {
      // Don't queue the second specialization behind the first. Let
      // the browser present the initial sky between long driver jobs.
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (fence) {
        const start = performance.now();
        while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
          await new Promise(resolve => setTimeout(resolve, 2));
        }
        gl.deleteSync(fence);
        if (performance.now() - start > 10 && typeof requestAnimationFrame === "function")
          await new Promise(requestAnimationFrame);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, relief);
    gl.useProgram(scatter);
    gl.uniform1f(layer, i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    banks.push(canvas.transferToImageBitmap());
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.deleteFramebuffer(target);
  gl.deleteTexture(relief);
  gl.deleteTexture(field);
  gl.deleteProgram(bake);
  gl.deleteProgram(scatter);
  return banks;
}

export async function linked(gl: WebGL2RenderingContext, program: WebGLProgram,
    extension: KHR_parallel_shader_compile | null) {
  if (!extension) return;
  while (!gl.isContextLost() && !gl.getProgramParameter(program, extension.COMPLETION_STATUS_KHR)) {
    await new Promise(resolve => setTimeout(resolve, 4));
  }
}
