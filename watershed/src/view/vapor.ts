import type { Frame, Valley } from "./approach.ts";
import { seededRandom } from "../random.ts";

// Bake the relief of each cloud bank, then integrate the light reaching
// its upper and lower layers. Only the finished images travel to the page.
export function vapor(canvas: OffscreenCanvas, frame: Frame, { key, basin, pitch, bearing }: Valley) {
  const aspect = Math.min(1.9, Math.max(.51, frame.width / frame.height));
  const pixels = Math.min(1_240_000, Math.max(720_000, frame.width * frame.height));
  const h = Math.round(Math.min(1440, Math.sqrt(pixels / aspect)));
  const w = Math.round(h * aspect);
  canvas.width = w;
  canvas.height = h;
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true });
  if (!gl) return;
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, `
      void main() {
        vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
        gl_Position = vec4(p, 0., 1.);
      }`],
    [gl.FRAGMENT_SHADER, `
      precision highp float;
      uniform sampler2D field, relief;
      uniform vec2 size;
      uniform vec3 sun, shade, beam;
      uniform float layer;
      uniform bool bake;
      out vec4 color;

      float noise3(vec3 p) {
        vec3 f=fract(p), i=floor(p);
        f=f*f*(3.-2.*f);
        vec2 v=texture(field,(i.xy+f.xy+vec2(37.,17.)*i.z+.5)/256.).rg;
        return mix(v.r,v.g,f.z)-.5;
      }
      float n(vec2 p) { return noise3(vec3(p,0.)); }
      const mat2 turn=mat2(.816,.578,-.578,.816);
      float heightAt(vec2 p) {
        // Shear an entire front. Finer curling eddies disturb the edges.
        p=turn*p;
        p.x*=.87;
        vec2 a=vec2(n(p*1.81),n(turn*p*1.81+43.))*.68;
        a+=vec2(n(p*4.1),n(turn*p*4.1+90.))*.33;
        a+=vec2(n(p*8.8),n(turn*p*8.8+81.))*.167;
        a+=vec2(n(p*19.),n(turn*p*19.+42.))*.073;
        a+=vec2(n(p*43.),n(turn*p*43.+19.))*.033;
        vec2 q=p+a*.443;
        float h=.74*n(turn*q)+.46*n(q*2.12)+.21*n(turn*q*4.33);
        h+=.13*n(q*10.7)+.077*n(turn*q*19.6)+.044*n(p*48.)+.025*n(turn*p*97.);
        return .468+.578*h;
      }
      void main() {
        vec2 uv=gl_FragCoord.xy/size;
        float span=max(size.x,size.y);
        if(bake) {
          vec2 p=(gl_FragCoord.xy-size*.5)/span*5.36 + layer*vec2(5.9,9.4)+vec2(2.,1.);
          color=vec4(heightAt(p),0.,0.,1.);
          return;
        }
        float z=texture(relief,uv).r;
        vec2 ray=sun.xy*span/size;
        float cover=smoothstep(.46,.82,texture(relief,uv+ray*.082).r)*.16;
        vec4 under=vec4(.058,.094,.17,1.)*cover;
        float d=z-.476-.036*layer;
        // One broken front shared across altitudes. The thickest towers
        // gather at the sides and thin out over the approaching river.
        d+=.196*(abs(uv.x-.52)-.29)+.035*(uv.y-.48);
        if(d<-.072){ color=under; return; }
        // Sample the path to the sun once. Each point on the camera ray
        // sees a different amount of that column above it.
        vec4 column;
        column.x=texture(relief,uv+ray*.003).r-z-.003*sun.z;
        column.y=texture(relief,uv+ray*.012).r-z-.012*sun.z;
        column.z=texture(relief,uv+ray*.037).r-z-.037*sun.z;
        column.w=texture(relief,uv+ray*.094).r-z-.094*sun.z;
        float veil=texture(relief,uv+ray*.186).r-z-.186*sun.z;
        float glow=exp(-2.*length(uv-vec2(.44+sun.x,1.04)));
        float rim=exp(-max(d,0.)*21.);
        vec3 q=vec3(gl_FragCoord.xy/span*102.,z*6.+layer*14.);
        vec4 fog=vec4(0.);
        for(int i=0;i<8;i++) {
          float t=float(i)*.025-.073;
          vec3 p=q-vec3(.42,.19,3.)*t;
          float f=noise3(p)+.48*noise3(p*2.31)+.24*noise3(p*5.11);
          float density=smoothstep(-.038,.039,t+.067*f)*smoothstep(-.023,.027,d-t);
          float extinction=1.-exp(-density*.73);
          vec4 depth=smoothstep(vec4(-.032),vec4(.073),column+t);
          float optical=dot(depth,vec4(.32,.64,1.34,1.68))+smoothstep(-.1,.1,veil+t);
          float light=.72*exp(-optical)+.34*exp(-.32*optical);
          vec3 rgb=shade+beam*(light*.83+.046)+(.37*rim+glow)*light*vec3(.61,.30,.081);
          fog+=(1.-fog.a)*extinction*vec4(rgb,1.);
        }
        color=vec4(min(fog.rgb,vec3(fog.a)),fog.a)+under*(1.-fog.a);
      }`],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, "#version 300 es\n" + source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const random = seededRandom(key ^ 0x18ca9d);
  // Adjacent slices of the same noise volume in R and G. The shader
  // interpolates vertically after the hardware filters in the other axes.
  const data = new Uint8Array(256 * 256 * 2);
  for (let i = 0; i < data.length; i += 2) data[i] = random() * 256;
  for (let i = 0; i < 65536; i++) {
    const x = (i + 37) & 255, y = ((i >> 8) + 17) & 255;
    data[2 * i + 1] = data[2 * (y * 256 + x)];
  }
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
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) ||
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return;
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform2f(uniform("size"), w, h);
  gl.uniform3f(uniform("sun"), bearing, 1, pitch);
  gl.uniform3fv(uniform("shade"), basin ? [.162,.133,.205] : [.071,.162,.281]);
  gl.uniform3fv(uniform("beam"), basin ? [1.057,.836,.665] : [1.03,.91,.739]);
  gl.uniform1i(uniform("relief"), 1);
  // A single-channel target stores height. Reuse it for all three banks.
  const banks: ImageBitmap[] = [];
  for (let i = 0; i < 3; i++) {
    gl.uniform1f(uniform("layer"), i);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.uniform1i(uniform("bake"), 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, relief);
    gl.uniform1i(uniform("bake"), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    banks.push(canvas.transferToImageBitmap());
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.deleteFramebuffer(target);
  gl.deleteTexture(relief);
  gl.deleteTexture(field);
  gl.deleteProgram(program);
  return banks;
}
