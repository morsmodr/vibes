(function(){var e=Object.defineProperty,t=(t,n)=>{let r=Object.setPrototypeOf({},null);for(var i in t)e(r,i,{get:t[i],enumerable:!0});return n&1||e(r,Symbol.toStringTag,{value:`Module`}),n&2?r:Object.preventExtensions(r)};function n(e){let t=e>>>0||1;return()=>(t^=t<<13,t^=t>>>17,((t^=t<<5)>>>0)/4294967296)}let r=4096;new Uint32Array(r),new Float64Array(r).fill(1),new Float64Array(r);function i(e,t){let n=new Float32Array(t*t),r=new Int32Array(t*t).fill(-1),i=new Uint8Array(t*t),a=new Int32Array(t*t),o=0,s=e=>{let t=o++;for(;t>0;){let r=t-1>>1;if(n[a[r]]<=n[e])break;a[t]=a[r],t=r}a[t]=e},c=()=>{let e=a[0],t=a[--o],r=0;for(;2*r+1<o;){let e=2*r+1,i=e+1,s=i<o&&n[a[i]]<n[a[e]]?i:e;if(n[a[s]]>=n[t])break;a[r]=a[s],r=s}return a[r]=t,e};for(let r=(t-1)*t;r<t*t;r++)n[r]=e[r],i[r]=1,s(r);let l=new Int32Array(t*t),u=0;for(;o;){let a=c();l[u++]=a;let o=a%t,d=a/t|0;for(let c=-1;c<=1;c++)for(let l=-1;l<=1;l++){let u=o+l,f=d+c;if(u<0||f<0||u>=t||f>=t)continue;let p=f*t+u;i[p]||(i[p]=1,n[p]=Math.max(e[p],n[a]+.001),r[p]=a,s(p))}}return{level:n,next:r,order:l}}function a(e,t){let{next:n,order:r}=i(e,t),a=new Uint32Array(t*t).fill(1),o=t/256,s=Math.round(6*o),c=0,l=Math.floor(t/2)*(t+1);for(let i=r.length-1;i>=0;i--){let u=r[i],d=u%t/o,f=Math.floor(u/t)/o;if(n[u]>=0&&(a[n[u]]+=a[u]),d<24||d>232||f<125||f>188)continue;let p=Math.min(e[u-s],e[u+s])-e[u],m=1+Math.max(0,Math.min(1.5,p)),h=a[u]*m/(1+((d-128)/84)**2+((f-159)/24)**2);h>c&&(c=h,l=u)}return{x:l%t,y:Math.floor(l/t)}}async function o(e,t,n,r,i,a,o){let c=await navigator.gpu?.requestAdapter();if(!c)return;let l=new OffscreenCanvas(e,t),u=l.getContext(`webgpu`);if(!u)return;let d=await c.requestDevice(),f=[];try{d.pushErrorScope(`validation`);let c=navigator.gpu.getPreferredCanvasFormat();u.configure({device:d,format:c,alphaMode:`premultiplied`});let h=d.createShaderModule({code:s});function p(e,t){return d.createRenderPipelineAsync({layout:`auto`,vertex:{module:h,entryPoint:`triangle`},fragment:{module:h,entryPoint:e,targets:[{format:t}]}})}let g=Promise.all([p(`bake`,`r8unorm`),p(`scatter`,c)]),_=d.createTexture({size:[256,256],format:`rg8unorm`,usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});d.queue.writeTexture({texture:_},n,{bytesPerRow:512},[256,256]);let v=d.createTexture({size:[e,t],format:`r8unorm`,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}).createView(),y=d.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),b=[{binding:0,resource:{buffer:y}},{binding:1,resource:_.createView()},{binding:2,resource:d.createSampler({magFilter:`linear`,minFilter:`linear`,addressModeU:`repeat`,addressModeV:`repeat`})}],[x,S]=await g,C=d.createBindGroup({layout:x.getBindGroupLayout(0),entries:b}),w=d.createBindGroup({layout:S.getBindGroupLayout(0),entries:[...b,{binding:3,resource:v},{binding:4,resource:d.createSampler({magFilter:`linear`,minFilter:`linear`})}]});for(let n=0;n<3;n++){d.queue.writeBuffer(y,0,new Float32Array([e,t,n,0,...r,0,...i,0,...a,0,...o,0]));let s=d.createCommandEncoder();function m(e,t,n){let r=s.beginRenderPass({colorAttachments:[{view:e,loadOp:`clear`,storeOp:`store`}]});r.setPipeline(t),r.setBindGroup(0,n),r.draw(3),r.end()}m(v,x,C),m(u.getCurrentTexture().createView(),S,w),d.queue.submit([s.finish()]),f.push(l.transferToImageBitmap())}let[T]=await Promise.all([d.popErrorScope(),d.queue.onSubmittedWorkDone()]);if(T)throw Error(T.message);return f}catch(e){for(let e of f)e.close();throw e}finally{u.unconfigure(),d.destroy()}}let s=`
struct Sky { size: vec2f, layer: f32, sun: vec3f, shade: vec3f, beam: vec3f, opening: vec3f }
@group(0) @binding(0) var<uniform> sky: Sky;
@group(0) @binding(1) var field: texture_2d<f32>;
@group(0) @binding(2) var wrap: sampler;
@group(0) @binding(3) var relief: texture_2d<f32>;
@group(0) @binding(4) var edge: sampler;

@vertex fn triangle(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-vec2f(1.),0.,1.);
}
fn sampleField(p: vec2f) -> vec2f {
  return textureSampleLevel(field,wrap,(p+vec2f(.5))/256.,0.).rg;
}
fn noise(p: vec3f) -> f32 {
  let i=floor(p);
  let f=smoothstep(vec3f(0.),vec3f(1.),fract(p));
  let v=sampleField(i.xy+f.xy+vec2f(37.,17.)*i.z);
  return mix(v.r,v.g,f.z)-.5;
}
fn n(p: vec2f) -> f32 { return noise(vec3f(p,0.)); }
fn billow(p: vec2f) -> f32 {
  var d=1.;
  for(var i=0;i<4;i++) {
    let corner=vec2f(f32(i&1),f32(i>>1u));
    let v=corner+(sampleField(floor(p)+corner)-vec2f(.5))*.69-fract(p);
    d=min(d,dot(v,v));
  }
  return sqrt(max(0.,1.-1.52*d))-.72;
}
@fragment fn bake(@builtin(position) pixel: vec4f) -> @location(0) f32 {
  let span=max(sky.size.x,sky.size.y);
  let turn=mat2x2f(.816,.578,-.578,.816);
  let pos=(pixel.xy-sky.size*.5)/span*4.28+sky.layer*vec2f(5.9,9.4)+vec2f(2.,1.);
  let p=(turn*pos)*vec2f(.83,1.);
  let curl=vec2f(n(p*2.03),n(turn*p*2.03+vec2f(43.)))*.19
          +vec2f(n(p*6.2),n(turn*p*6.2+vec2f(90.)))*.072
          +vec2f(n(p*17.),n(turn*p*17.+vec2f(81.)))*.029;
  let q=p+curl;
  let folds=billow(q*3.3)*.25+billow(turn*q*8.45)*.115;
  let h=.76*n(turn*q)+.38*n(q*2.12)+folds+.105*n(q*12.4)+.062*n(turn*q*27.)+.029*n(p*61.)+.016*n(turn*p*109.);
  return .485+.50*h;
}
fn altitude(uv: vec2f) -> f32 { return textureSampleLevel(relief,edge,uv,0.).r; }
@fragment fn scatter(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let xy=vec2f(pixel.x,sky.size.y-pixel.y);
  let uv=xy/sky.size;
  let span=max(sky.size.x,sky.size.y);
  let z=altitude(uv);
  let ray=sky.sun.xy*span/sky.size;
  let cover=smoothstep(.46,.82,altitude(uv+ray*.082))*.16;
  let under=vec4f(.058,.094,.17,1.)*cover;
  let d=z-.487-.027*sky.layer+.235*(abs(uv.x-.52)-.29)+.054*(uv.y-.48);
  let opacity=select(1.,mix(4./15.,1.,min(1.,abs(dot(sky.opening,vec3f(uv,1.))))),sky.layer==0.);
  if (d<-.072) {return under*opacity;}
  let column=vec4f(altitude(uv+ray*.003),altitude(uv+ray*.012),altitude(uv+ray*.037),altitude(uv+ray*.094))
    -vec4f(z)-vec4f(.003,.012,.037,.094)*sky.sun.z;
  let veil=altitude(uv+ray*.186)-z-.186*sky.sun.z;
  let facing=altitude(uv-ray*.012)-altitude(uv+ray*.012)+.45*(altitude(uv-ray*.033)-altitude(uv+ray*.033));
  let bounce=smoothstep(-.075,.096,facing);
  let glow=exp(-2.5*length(uv-vec2f(.5+sky.sun.x,.96)));
  let rim=exp(-max(d,0.)*21.);
  let q=vec3f(xy/span*62.,z*5.+sky.layer*14.);
  let slant=(uv-vec2f(.5,.17))*sky.size/span;
  var fog=vec4f(0.);
  for(var i=0;i<8;i++) {
    let t=f32(i)*.027-.063;
    let p=q+vec3f(slant*12.,-11.)*t;
    let f=noise(p)+.48*noise(p*2.31)+.24*noise(p*5.11);
    let density=smoothstep(-.038,.039,t+.046*f)*smoothstep(-.023,.027,d-t+.025*f);
    let extinction=1.-exp(-density*.73);
    let depth=smoothstep(vec4f(-.021),vec4f(.079),column+vec4f(t-.022*f));
    let optical=dot(depth,vec4f(.32,.64,1.34,1.68))+smoothstep(-.1,.1,veil+t);
    let light=.68*exp(-optical)+.365*exp(-.36*optical);
    let skylight=smoothstep(.29,.74,z-t);
    let rgb=sky.shade+vec3f(.125,.15,.178)*skylight+sky.beam*(light*(.49+.43*bounce)+.026)
      +(.32*rim+glow)*light*vec3f(.66,.34,.10);
    fog+=(1.-fog.a)*extinction*vec4f(rgb,1.);
  }
  return (vec4f(min(fog.rgb,vec3f(fog.a)),fog.a)+under*(1.-fog.a))*opacity;
}`;async function c(e,t,{key:r,basin:i,pitch:a,bearing:s},c){let u=Math.min(1.9,Math.max(.51,t.width/t.height)),d=Math.min(124e4,Math.max(72e4,t.width*t.height)),f=Math.round(Math.min(1440,Math.sqrt(d/u))),p=Math.round(f*u),m=n(r^1624733),h=/* @__PURE__ */ new Uint8Array(131072);for(let e=0;e<h.length;e+=2)h[e]=m()*256;for(let e=0;e<65536;e++){let t=e+37&255,n=(e>>8)+17&255;h[2*e+1]=h[2*(n*256+t)]}let{cssWidth:g,cssHeight:_}=t,v=Math.max(g/p,_/f),y=Math.cos(Math.PI/12),b=Math.sin(Math.PI/12),x=g*y+_*b,S=(g-p*v)*.36*y+((_-f*v)*.12+f*v)*b,C=[p*v*y/(x*.22),-f*v*b/(x*.22),(S/x-.49)/.22],w=[s,1,a],T=i?[.192,.168,.211]:[.125,.208,.291],E=i?[1.057,.836,.665]:[1.03,.91,.739];if(c&&navigator.gpu)try{let e=await o(p,f,h,w,T,E,C);if(e)return e}catch(e){console.warn(`Cloud pipelines unavailable, using WebGL2`,e)}e.width=p,e.height=f;let D=e.getContext(`webgl2`,{antialias:!1,alpha:!0});if(!D)return;let O=D,k=O.getExtension(`KHR_parallel_shader_compile`),A=`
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
  `,j=N(A+`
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
      }`),M=N(A+`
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
      }`);function N(e){let t=O.createProgram();for(let[n,r]of[[O.VERTEX_SHADER,`
      void main() {
        vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
        gl_Position = vec4(p, 0., 1.);
      }`],[O.FRAGMENT_SHADER,e]]){let e=O.createShader(n);O.shaderSource(e,`#version 300 es
`+r),O.compileShader(e),O.attachShader(t,e),O.deleteShader(e)}return O.linkProgram(t),t}O.flush();let P=O.createTexture();O.bindTexture(O.TEXTURE_2D,P),O.texImage2D(O.TEXTURE_2D,0,O.RG8,256,256,0,O.RG,O.UNSIGNED_BYTE,h),O.texParameteri(O.TEXTURE_2D,O.TEXTURE_MIN_FILTER,O.LINEAR);let F=O.createFramebuffer();O.activeTexture(O.TEXTURE1);let I=O.createTexture();if(O.bindTexture(O.TEXTURE_2D,I),O.texImage2D(O.TEXTURE_2D,0,O.R8,p,f,0,O.RED,O.UNSIGNED_BYTE,null),O.texParameteri(O.TEXTURE_2D,O.TEXTURE_MIN_FILTER,O.LINEAR),O.texParameteri(O.TEXTURE_2D,O.TEXTURE_WRAP_S,O.CLAMP_TO_EDGE),O.texParameteri(O.TEXTURE_2D,O.TEXTURE_WRAP_T,O.CLAMP_TO_EDGE),O.bindFramebuffer(O.FRAMEBUFFER,F),O.framebufferTexture2D(O.FRAMEBUFFER,O.COLOR_ATTACHMENT0,O.TEXTURE_2D,I,0),await Promise.all([j,M].map(e=>l(O,e,k))),!O.getProgramParameter(j,O.LINK_STATUS)||!O.getProgramParameter(M,O.LINK_STATUS)||O.checkFramebufferStatus(O.FRAMEBUFFER)!==O.FRAMEBUFFER_COMPLETE)return;O.useProgram(j),O.uniform1i(O.getUniformLocation(j,`samples`),4),O.uniform2f(O.getUniformLocation(j,`size`),p,f);let L=O.getUniformLocation(j,`layer`);O.useProgram(M);let R=e=>O.getUniformLocation(M,e),z=R(`layer`);O.uniform1i(R(`samples`),8),O.uniform2f(R(`size`),p,f),O.uniform3fv(R(`sun`),w),O.uniform3fv(R(`shade`),T),O.uniform3fv(R(`beam`),E),O.uniform3fv(R(`opening`),C),O.uniform1i(R(`relief`),1);let B=[];for(let t=0;t<3;t++){if(O.useProgram(j),O.uniform1f(L,t),O.bindTexture(O.TEXTURE_2D,null),O.bindFramebuffer(O.FRAMEBUFFER,F),O.drawArrays(O.TRIANGLES,0,3),!t){let e=O.fenceSync(O.SYNC_GPU_COMMANDS_COMPLETE,0);if(O.flush(),e){let t=performance.now();for(;O.clientWaitSync(e,0,0)===O.TIMEOUT_EXPIRED;)await new Promise(e=>setTimeout(e,2));O.deleteSync(e),performance.now()-t>10&&typeof requestAnimationFrame==`function`&&await new Promise(requestAnimationFrame)}}O.bindFramebuffer(O.FRAMEBUFFER,null),O.bindTexture(O.TEXTURE_2D,I),O.useProgram(M),O.uniform1f(z,t),O.drawArrays(O.TRIANGLES,0,3),B.push(e.transferToImageBitmap())}return O.activeTexture(O.TEXTURE0),O.deleteFramebuffer(F),O.deleteTexture(I),O.deleteTexture(P),O.deleteProgram(j),O.deleteProgram(M),B}async function l(e,t,n){if(n)for(;!e.isContextLost()&&!e.getProgramParameter(t,n.COMPLETION_STATUS_KHR);)await new Promise(e=>setTimeout(e,4))}function u({key:e,basin:t,pitch:r,bearing:i}){let a=1152,o=new ImageData(576,a),s=new Float32Array(576*a);d(s,576,a,7,n(e^4861465));let c=27648,l=new Float32Array(s.length+c);for(let e=0;e<a;e++){let t=576*(1151-Math.abs(1151-e-93)),n=576*(1151-Math.abs(1151-e-227)),r=e<768?.78:.42;for(let i=0;i<576;i++){let a=Math.max(0,Math.min(575,Math.round(i+33*s[t+i]))),o=Math.max(0,Math.min(1151,Math.round(e+31*s[n+i]))),u=e*576+i,d=o*576+a;l[c+u]=Math.max(0,(19+83*s[d]+22*s[u])*r)}}let u=o.data,[f,p,m,h]=[3,9,22,47].map(e=>Math.round(e*i)-576*e);for(let e=c;e<l.length;e++){let n=l[e];if(n===0)continue;let i=l[e+f]-n-r*3,a=l[e+p]-n-r*9,o=l[e+m]-n-r*22,s=l[e+h]-n-r*47,d=Math.max(0,i,a,o,s),g=.44*Math.max(0,a+12)+.36*Math.max(0,o+12)+.2*Math.max(0,s+12),_=.28/(1+d*.54)+.72/(1+g*.34),v=Math.min(1,_+Math.min(.19,Math.max(-.1,-i*.031))),y=Math.max(0,1-n/36)*_;u[4*(e-c)]=(t?76:46)+v*207+y*98,u[4*(e-c)+1]=(t?76:85)+v*159+y*41,u[4*(e-c)+2]=(t?106:140)+v*92+y*9,u[4*(e-c)+3]=255*n*n/(n*n+234)}return o}function d(e,t,n,r,i){for(let a=r,o=1;a>=0;a--,o*=.61){let r=1<<a,s=Math.ceil(t/r)+1,c=new Float32Array(s*(Math.ceil(n/r)+1));for(let e=0;e<c.length;e++)c[e]=i()-.5;let l=new Float32Array(r);for(let e=0;e<r;e++){let t=e/r;l[e]=t*t*(3-2*t)}let u=new Float32Array(s);for(let i=0;i<n;i++){let n=(i>>a)*s,d=l[i&r-1];for(let e=0;e<s;e++){let t=c[n+e];u[e]=o*(t+(c[n+e+s]-t)*d)}for(let n=0;n<t;n++){let o=n>>a;e[i*t+n]+=u[o]+(u[o+1]-u[o])*l[n&r-1]}}}}function f(e){let t=e[0];if(typeof t==`string`&&t.startsWith(`TSL:`)){let t=e[1];t&&t.isStackTrace?e[0]+=` `+t.getLocation():e[1]=`Stack trace not available. Enable "THREE.Node.captureStackTrace" to capture stack traces.`}return e}function p(...e){e=f(e);let t=`THREE.`+e.shift();{let n=e[0];n&&n.isStackTrace?console.warn(n.getError(t)):console.warn(t,...e)}}var m=/* @__PURE__ */ t({DEG2RAD:()=>_,MathUtils:()=>H,RAD2DEG:()=>v,ceilPowerOfTwo:()=>I,clamp:()=>b,damp:()=>T,degToRad:()=>N,denormalize:()=>B,euclideanModulo:()=>x,floorPowerOfTwo:()=>L,generateUUID:()=>y,getNormalizationScale:()=>z,inverseLerp:()=>C,isPowerOfTwo:()=>F,lerp:()=>w,mapLinear:()=>S,normalize:()=>V,pingpong:()=>E,radToDeg:()=>P,randFloat:()=>A,randFloatSpread:()=>j,randInt:()=>k,seededRandom:()=>M,setQuaternionFromProperEuler:()=>R,smootherstep:()=>O,smoothstep:()=>D});let h=/* @__PURE__ */ `00.01.02.03.04.05.06.07.08.09.0a.0b.0c.0d.0e.0f.10.11.12.13.14.15.16.17.18.19.1a.1b.1c.1d.1e.1f.20.21.22.23.24.25.26.27.28.29.2a.2b.2c.2d.2e.2f.30.31.32.33.34.35.36.37.38.39.3a.3b.3c.3d.3e.3f.40.41.42.43.44.45.46.47.48.49.4a.4b.4c.4d.4e.4f.50.51.52.53.54.55.56.57.58.59.5a.5b.5c.5d.5e.5f.60.61.62.63.64.65.66.67.68.69.6a.6b.6c.6d.6e.6f.70.71.72.73.74.75.76.77.78.79.7a.7b.7c.7d.7e.7f.80.81.82.83.84.85.86.87.88.89.8a.8b.8c.8d.8e.8f.90.91.92.93.94.95.96.97.98.99.9a.9b.9c.9d.9e.9f.a0.a1.a2.a3.a4.a5.a6.a7.a8.a9.aa.ab.ac.ad.ae.af.b0.b1.b2.b3.b4.b5.b6.b7.b8.b9.ba.bb.bc.bd.be.bf.c0.c1.c2.c3.c4.c5.c6.c7.c8.c9.ca.cb.cc.cd.ce.cf.d0.d1.d2.d3.d4.d5.d6.d7.d8.d9.da.db.dc.dd.de.df.e0.e1.e2.e3.e4.e5.e6.e7.e8.e9.ea.eb.ec.ed.ee.ef.f0.f1.f2.f3.f4.f5.f6.f7.f8.f9.fa.fb.fc.fd.fe.ff`.split(`.`),g=1234567,_=Math.PI/180,v=180/Math.PI;function y(){let e=Math.random()*0xffffffff|0,t=Math.random()*0xffffffff|0,n=Math.random()*0xffffffff|0,r=Math.random()*0xffffffff|0;return(h[e&255]+h[e>>8&255]+h[e>>16&255]+h[e>>24&255]+`-`+h[t&255]+h[t>>8&255]+`-`+h[t>>16&15|64]+h[t>>24&255]+`-`+h[n&63|128]+h[n>>8&255]+`-`+h[n>>16&255]+h[n>>24&255]+h[r&255]+h[r>>8&255]+h[r>>16&255]+h[r>>24&255]).toLowerCase()}function b(e,t,n){return Math.max(t,Math.min(n,e))}function x(e,t){return(e%t+t)%t}function S(e,t,n,r,i){return r+(e-t)*(i-r)/(n-t)}function C(e,t,n){return e===t?0:(n-e)/(t-e)}function w(e,t,n){return(1-n)*e+n*t}function T(e,t,n,r){return w(e,t,1-Math.exp(-n*r))}function E(e,t=1){return t-Math.abs(x(e,t*2)-t)}function D(e,t,n){return e<=t?0:e>=n?1:(e=(e-t)/(n-t))*e*(3-2*e)}function O(e,t,n){return e<=t?0:e>=n?1:(e=(e-t)/(n-t))*e*e*(e*(e*6-15)+10)}function k(e,t){return e+Math.floor(Math.random()*(t-e+1))}function A(e,t){return e+Math.random()*(t-e)}function j(e){return e*(.5-Math.random())}function M(e){e!==void 0&&(g=e);let t=g+=0x6d2b79f5;return t=Math.imul(t^t>>>15,t|1),(((t^=t+Math.imul(t^t>>>7,t|61))^t>>>14)>>>0)/4294967296}function N(e){return e*_}function P(e){return e*v}function F(e){return e>0&&Number.isInteger(e)&&2**Math.round(Math.log2(e))===e}function I(e){return 2**Math.ceil(Math.log(e)/Math.LN2)}function L(e){return 2**Math.floor(Math.log(e)/Math.LN2)}function R(e,t,n,r,i){let a=Math.cos,o=Math.sin,s=a(n/2),c=o(n/2),l=a((t+r)/2),u=o((t+r)/2),d=a((t-r)/2),f=o((t-r)/2),m=a((r-t)/2),h=o((r-t)/2);switch(i){case`XYX`:e.set(s*u,c*d,c*f,s*l);break;case`YZY`:e.set(c*f,s*u,c*d,s*l);break;case`ZXZ`:e.set(c*d,c*f,s*u,s*l);break;case`XZX`:e.set(s*u,c*h,c*m,s*l);break;case`YXY`:e.set(c*m,s*u,c*h,s*l);break;case`ZYZ`:e.set(c*h,c*m,s*u,s*l);break;default:p(`MathUtils: .setQuaternionFromProperEuler() encountered an unknown order: `+i)}}function z(e){switch(e.constructor){case Uint32Array:return 0xffffffff;case Uint16Array:return 65535;case Uint8Array:case Uint8ClampedArray:return 255;case Int32Array:return 0x7fffffff;case Int16Array:return 32767;case Int8Array:return 127}}function B(e,t){if(t.constructor===Float32Array)return e;let n=z(t);if(n===void 0)throw Error(`THREE.MathUtils: Invalid component type.`);return Math.max(e/n,-1)}function V(e,t){if(t.constructor===Float32Array)return e;let n=z(t);if(n===void 0)throw Error(`THREE.MathUtils: Invalid component type.`);return Math.round(e*n)}let H={DEG2RAD:_,RAD2DEG:v,generateUUID:y,clamp:b,euclideanModulo:x,mapLinear:S,inverseLerp:C,lerp:w,damp:T,pingpong:E,smoothstep:D,smootherstep:O,randInt:k,randFloat:A,randFloatSpread:j,seededRandom:M,degToRad:N,radToDeg:P,isPowerOfTwo:F,ceilPowerOfTwo:I,floorPowerOfTwo:L,setQuaternionFromProperEuler:R,normalize:V,denormalize:B};var U=class{constructor(e=0,t=0,n=0,r=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=r}static slerpFlat(e,t,n,r,i,a,o){let s=n[r+0],c=n[r+1],l=n[r+2],u=n[r+3],d=i[a+0],f=i[a+1],p=i[a+2],m=i[a+3];if(u!==m||s!==d||c!==f||l!==p){let e=s*d+c*f+l*p+u*m;e<0&&(d=-d,f=-f,p=-p,m=-m,e=-e);let t=1-o;if(e<.9995){let n=Math.acos(e),r=Math.sin(n);t=Math.sin(t*n)/r,o=Math.sin(o*n)/r,s=s*t+d*o,c=c*t+f*o,l=l*t+p*o,u=u*t+m*o}else{s=s*t+d*o,c=c*t+f*o,l=l*t+p*o,u=u*t+m*o;let e=1/Math.sqrt(s*s+c*c+l*l+u*u);s*=e,c*=e,l*=e,u*=e}}e[t]=s,e[t+1]=c,e[t+2]=l,e[t+3]=u}static multiplyQuaternionsFlat(e,t,n,r,i,a){let o=n[r],s=n[r+1],c=n[r+2],l=n[r+3],u=i[a],d=i[a+1],f=i[a+2],p=i[a+3];return e[t]=o*p+l*u+s*f-c*d,e[t+1]=s*p+l*d+c*u-o*f,e[t+2]=c*p+l*f+o*d-s*u,e[t+3]=l*p-o*u-s*d-c*f,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,r){return this._x=e,this._y=t,this._z=n,this._w=r,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(e,t=!0){let n=e._x,r=e._y,i=e._z,a=e._order,o=Math.cos,s=Math.sin,c=o(n/2),l=o(r/2),u=o(i/2),d=s(n/2),f=s(r/2),m=s(i/2);switch(a){case`XYZ`:this._x=d*l*u+c*f*m,this._y=c*f*u-d*l*m,this._z=c*l*m+d*f*u,this._w=c*l*u-d*f*m;break;case`YXZ`:this._x=d*l*u+c*f*m,this._y=c*f*u-d*l*m,this._z=c*l*m-d*f*u,this._w=c*l*u+d*f*m;break;case`ZXY`:this._x=d*l*u-c*f*m,this._y=c*f*u+d*l*m,this._z=c*l*m+d*f*u,this._w=c*l*u-d*f*m;break;case`ZYX`:this._x=d*l*u-c*f*m,this._y=c*f*u+d*l*m,this._z=c*l*m-d*f*u,this._w=c*l*u+d*f*m;break;case`YZX`:this._x=d*l*u+c*f*m,this._y=c*f*u+d*l*m,this._z=c*l*m-d*f*u,this._w=c*l*u-d*f*m;break;case`XZY`:this._x=d*l*u-c*f*m,this._y=c*f*u-d*l*m,this._z=c*l*m+d*f*u,this._w=c*l*u+d*f*m;break;default:p(`Quaternion: .setFromEuler() encountered an unknown order: `+a)}return t===!0&&this._onChangeCallback(),this}setFromAxisAngle(e,t){let n=t/2,r=Math.sin(n);return this._x=e.x*r,this._y=e.y*r,this._z=e.z*r,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],r=t[4],i=t[8],a=t[1],o=t[5],s=t[9],c=t[2],l=t[6],u=t[10],d=n+o+u;if(d>0){let e=.5/Math.sqrt(d+1);this._w=.25/e,this._x=(l-s)*e,this._y=(i-c)*e,this._z=(a-r)*e}else if(n>o&&n>u){let e=2*Math.sqrt(1+n-o-u);this._w=(l-s)/e,this._x=.25*e,this._y=(r+a)/e,this._z=(i+c)/e}else if(o>u){let e=2*Math.sqrt(1+o-n-u);this._w=(i-c)/e,this._x=(r+a)/e,this._y=.25*e,this._z=(s+l)/e}else{let e=2*Math.sqrt(1+u-n-o);this._w=(a-r)/e,this._x=(i+c)/e,this._y=(s+l)/e,this._z=.25*e}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;return n<1e-8?(n=0,Math.abs(e.x)>Math.abs(e.z)?(this._x=-e.y,this._y=e.x,this._z=0,this._w=n):(this._x=0,this._y=-e.z,this._z=e.y,this._w=n)):(this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n),this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(b(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let r=Math.min(1,t/n);return this.slerp(e,r),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();return e===0?(this._x=0,this._y=0,this._z=0,this._w=1):(e=1/e,this._x*=e,this._y*=e,this._z*=e,this._w*=e),this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let n=e._x,r=e._y,i=e._z,a=e._w,o=t._x,s=t._y,c=t._z,l=t._w;return this._x=n*l+a*o+r*c-i*s,this._y=r*l+a*s+i*o-n*c,this._z=i*l+a*c+n*s-r*o,this._w=a*l-n*o-r*s-i*c,this._onChangeCallback(),this}slerp(e,t){let n=e._x,r=e._y,i=e._z,a=e._w,o=this.dot(e);o<0&&(n=-n,r=-r,i=-i,a=-a,o=-o);let s=1-t;if(o<.9995){let e=Math.acos(o),c=Math.sin(e);s=Math.sin(s*e)/c,t=Math.sin(t*e)/c,this._x=this._x*s+n*t,this._y=this._y*s+r*t,this._z=this._z*s+i*t,this._w=this._w*s+a*t,this._onChangeCallback()}else this._x=this._x*s+n*t,this._y=this._y*s+r*t,this._z=this._z*s+i*t,this._w=this._w*s+a*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),r=Math.sqrt(1-n),i=Math.sqrt(n);return this.set(r*Math.sin(e),r*Math.cos(e),i*Math.sin(t),i*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}},W=class{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){return n===void 0&&(n=this.z),this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw Error(`THREE.Vector3: index is out of range: `+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw Error(`THREE.Vector3: index is out of range: `+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(K.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(K.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,r=this.z,i=e.elements;return this.x=i[0]*t+i[3]*n+i[6]*r,this.y=i[1]*t+i[4]*n+i[7]*r,this.z=i[2]*t+i[5]*n+i[8]*r,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,r=this.z,i=e.elements,a=1/(i[3]*t+i[7]*n+i[11]*r+i[15]);return this.x=(i[0]*t+i[4]*n+i[8]*r+i[12])*a,this.y=(i[1]*t+i[5]*n+i[9]*r+i[13])*a,this.z=(i[2]*t+i[6]*n+i[10]*r+i[14])*a,this}applyQuaternion(e){let t=this.x,n=this.y,r=this.z,i=e.x,a=e.y,o=e.z,s=e.w,c=2*(a*r-o*n),l=2*(o*t-i*r),u=2*(i*n-a*t);return this.x=t+s*c+a*u-o*l,this.y=n+s*l+o*c-i*u,this.z=r+s*u+i*l-a*c,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,r=this.z,i=e.elements;return this.x=i[0]*t+i[4]*n+i[8]*r,this.y=i[1]*t+i[5]*n+i[9]*r,this.z=i[2]*t+i[6]*n+i[10]*r,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,t){return this.x=b(this.x,e.x,t.x),this.y=b(this.y,e.y,t.y),this.z=b(this.z,e.z,t.z),this}clampScalar(e,t){return this.x=b(this.x,e,t),this.y=b(this.y,e,t),this.z=b(this.z,e,t),this}clampLength(e,t){let n=this.length();return this.divideScalar(n||1).multiplyScalar(b(n,e,t))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let n=e.x,r=e.y,i=e.z,a=t.x,o=t.y,s=t.z;return this.x=r*s-i*o,this.y=i*a-n*s,this.z=n*o-r*a,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return G.copy(this).projectOnVector(e),this.sub(G)}reflect(e){return this.sub(G.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let t=Math.sqrt(this.lengthSq()*e.lengthSq());if(t===0)return Math.PI/2;let n=this.dot(e)/t;return Math.acos(b(n,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,r=this.z-e.z;return t*t+n*n+r*r}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let r=Math.sin(t)*e;return this.x=r*Math.sin(n),this.y=Math.cos(t)*e,this.z=r*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),r=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=r,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}};let G=/*@__PURE__*/ new W,K=/*@__PURE__*/ new U;function q(e,t,n){let r=(e-1)/2,i=1/0,a=-1;for(let o=0;o<n.length;o++){let s=o%e,c=Math.floor(o/e);if(n[o]<.35||c<e*.48||c>e*.74)continue;let l=(s-r)**2+8*(c-.61*e)**2+.42*(s-t)**2;l<i&&(i=l,a=o)}return a}function J(e,t,n,r,i,a,o){let s=e.clone().add(e.clone().set(10,39,156)),c=e.clone();if(!t.length)return{eye:s,target:c};let l=t[0].clone(),u=t[0].clone();for(let e of t)l.min(e),u.max(e);let d=l.lerp(u,.5);d.y=e.y;let f=i*a/2,p=i*(1+o)/2,m=Math.max(1,r/2-29),h=Math.max(40,p-114),g=Math.max(40,p-42),_=1/0;function v(r,i,a){let o=e.clone().setFromSphericalCoords(1,Math.PI/2-a,i),l=e.clone().set(Math.cos(i),0,-Math.sin(i)),u=e.clone().crossVectors(o,l),d=161.1,p=t.map(e=>{let t=e.clone().sub(r),n=t.dot(l),i=t.dot(u),a=t.dot(o);return d=Math.max(d,a+f*Math.max(Math.abs(n)/m,i/h,-i/g)),t.set(n,i,a)}),v=d+33*Math.abs(i-.064)+85*(a-.245)+.28*e.distanceTo(r);if(v>=_)return;let y=r.clone().addScaledVector(o,d);for(let[e,r]of p.entries()){let i=t[e];r.multiplyScalar(f/(d-r.z)).setZ(0);for(let t=0;t<e;t++)v+=Math.max(0,36-r.distanceTo(p[t]))*9;let a=y.clone().sub(i).normalize();for(let e=1;e<d+256&&i.y+a.y*e<62;e++)if(n(i.x+e*a.x,i.z+e*a.z)>i.y+e*a.y-.5){v+=300;break}}v<_&&(_=v,s.copy(y),c.copy(r))}v(e,.064,.245);for(let e of[.245,.36,.5,.67])for(let t=-10;t<=10;t++)v(d,.064+t*.16,e);return{eye:s,target:c}}let Y={indexSquared:.563,shallow:.14,deep:1.58,hazeNear:151,hazeFar:1080,hazePower:.89};function X(e){let t=(t,n)=>e?t:n;return{shade:t([.143,.21,.49],[.094,.205,.389]),sun:t([2.13,1.138,.685],[1.87,1.49,1.04]),cliff:t([.26,.084,.037],[.022,.056,.047]),shoal:t([.184,.235,.123],[.046,.327,.252]),pool:t([.008,.067,.064],[.003,.054,.079]),foliage:t([.026,.037,.014],[.006,.026,.019]),extinction:e?1.52:1.26}}function Z(e){let t=e=>{function t(e){let t=(e&255)/255;return t<.04045?t*.0773993808:(t*.9478672986+.0521327014)**2.4}return{r:t(e>>16),g:t(e>>8),b:t(e)}},n=t(e?0xb0a18a:0x9ab16f),r=t(e?0xa88b76:6526815),i=t(e?8737098:2381894),a=t(e?8803154:6780791),o=t(e?0xbb7c63:9538946),s=t(e?0xd9a471:0xe1e7e1),c=(e,t,n)=>{let r=Math.max(0,Math.min(1,(e-t)/(n-t)));return r*r*(3-2*r)};function l(e,t,n){e.r+=(t.r-e.r)*n,e.g+=(t.g-e.g)*n,e.b+=(t.b-e.b)*n}return(t,u,d,f)=>{t.r=n.r,t.g=n.g,t.b=n.b,l(t,r,c(u,2,13)),l(t,i,c(u+d*4,9,23)),l(t,a,c(d,.59,1.4)),l(t,o,c(u,25,47)*.7),l(t,s,c(u-d*(e?2.6:5.2),29,48));let p=1-.26*Math.max(-.6,Math.min(1,f));t.r*=p,t.g*=p,t.b*=p}}function ee(){let e=[[0,.33,.14,.091],[9.4,.48,.195,.103],[13.8,.34,.12,.079],[16.4,.58,.342,.224],[17.8,.42,.16,.085],[22.9,.25,.092,.072],[24.5,.4,.15,.093],[26,.574,.312,.21],[28.3,.47,.19,.106],[33.5,.34,.107,.081],[35.2,.72,.46,.33],[38.4,.38,.127,.085],[41.3,.53,.21,.117],[45.6,.64,.42,.308],[51,.45,.208,.135]],t=1024,n=new Uint8Array(t*4);for(let r=0,i=1;r<t;r++){let a=(r+.5)*64/t;for(;i+1<e.length&&a>(e[i][0]+e[i+1][0])/2;)i++;let o=a-e[i][0],s=D(o,-.22,.32),c=Math.exp(-((o-.22)**2)/.09),l=Math.exp(-((o+.41)**2)/.17);for(let t=1;t<=3;t++){let a=w(e[i-1][t],e[i][t],s);n[r*4+t-1]=255*a*(1+.29*c-.38*l)}n[r*4+3]=128+108*c-91*l}return n}function te(e,t,n,r){let i=new Float32Array(e*e).fill(1/0),a=new Float32Array(e*e),o=[];for(let r=0;r<e*e;r++)n[r]>=.3&&(i[r]=0,a[r]=t[r]+n[r],o.push(r));for(let t=1;t<=r&&o.length;t++){let n=[];for(let r of o){let o=r%e,s=(r-o)/e;for(let c=-1;c<=1;c++)for(let l=-1;l<=1;l++){let u=o+l,d=s+c;if(u<0||d<0||u>=e||d>=e)continue;let f=d*e+u;i[f]===1/0&&(i[f]=t,a[f]=a[r],n.push(f))}}o=n}return{distance:i,surface:a}}let ne=e=>e?415:1340;function re(e,t,r,i,a,o,s,c,l){let u=n(e^5390024),d=(r-1)/2,f=ne(t),p=0,m=new Uint8Array(r*r);for(let e=0;e<800&&p<f;e++){let e=9+Math.floor(u()*(r-18)),n=9+Math.floor(u()*(r-18)),h=n*r+e;if(!Number.isFinite(s[h])||a[h]>(t?29:28))continue;let g=u();for(let h=0;h<27&&p<f;h++){let f=Math.sqrt(h)*(.58+.82*g),_=e+Math.round((2*u()-1)*f),v=n+Math.round((2*u()-1)*f),y=v*r+_,b=a[y],x=s[y];if(!Number.isFinite(x)||x<1.5||o[y]>.018||m[y]||b-c[y]>(t?2.8:8)||b>28+4*g)continue;let S=a[y-1]-a[y+1],C=a[y-r]-a[y+r],w=(S*S+C*C)/(4*i*i);if(w>.68||!t&&w<.085&&(x>5||u()<.79)||g<x*(t?.084:.026)||x<3&&u()<.5)continue;let T=(t?1.09:1.07)+(t?2.96:3.36)*g*u(),E=u()*.76-.38,D=u()*.76-.38,O=T*(.62+.57*u());l(y,(_-d+E)*i,b-.5*(E*S+D*C),(v-d+D)*i,O,T,O*(.75+g*.41),u()*.12,u()*Math.PI*2,u()*.12-.06,.08+u()*g*.76),p++,m[y]=1}}return u}function ie({key:e,basin:t,pitch:n,bearing:r},{heights:i,depth:a,homes:o=[]}){let s=Math.sqrt(i.length),c=(s-1)/2,l=256/s,{distance:u,surface:d}=te(s,i,a,t?18:21),f=new Uint8ClampedArray(4*i.length),p=[];for(let e=0;e<i.length;e++){let t=u[e],n=i[e]-d[e];Number.isFinite(t)&&(f[e*4+1]=255*Math.max(0,1-t/10)*Math.max(0,1-Math.max(0,n)/2),f[e*4+2]=255*Math.max(0,1-t/2)),f[e*4+3]=a[e]*153}function m(e,t,i){let a=i/n;for(let n=0;n<=a;n+=.75){let i=Math.round((e-r*n)/l+c),o=4*(Math.round((t+n)/l+c)*s+i);f[o]=Math.max(f[o],245-94*n/a)}}function h(e,t,n,r,i,a,o){p.push(e-r,t,n-a,o,e+r,t,n+a,o*.81,e,t+i,n,o*1.25)}re(e,t,s,l,i,a,u,d,(e,n,r,i,a,c,l,u,d,f,p)=>{if(o.some(t=>Math.hypot(e%s-t.x,Math.floor(e/s)-t.y)<5.5))return;let g=.36+p*.63,_=a*(t?.36:.24),v=_*Math.cos(d),y=_*Math.sin(d);h(n,r-.12,i,v,c,y,g),h(n,r-.12,i,-y,c,v,g*.83),t&&h(n,r+c*.77,i,-y,-c*.63,v,g),m(n,i,c)});for(let e of o){let t=(e.x-c)*l,n=(e.y-c)*l,r=i[e.y*s+e.x];function g(e,i,a,o,s,c,l){let u=[t+e,r+s,n+i,l],d=[t-e,r+s,n+i,l],f=[t+a,r+c,n+o,l],m=[t-a,r+c,n+o,l];p.push(...u,...d,...f,...d,...m,...f)}for(let e of[-1,1]){g(1.4,e,1.4,e,-.42,1.25,-.5),g(1.65,1.24*e,1.65,0,1.24,2.13,e>0?-1.3:-1.75);let i=t+1.4*e;p.push(i,r-.42,n-1,-.33,i,r-.42,n+1,-.33,i,r+1.24,n-1,-.33,i,r-.42,n+1,-.33,i,r+1.24,n+1,-.33,i,r+1.24,n-1,-.33,i,r+1.24,n-1,-.46,i,r+1.24,n+1,-.46,i,r+2.13,n,-.46),m(t+e*.68,n,2)}}return{cover:new Uint8Array(f.buffer),vertices:Float32Array.from(p)}}function ae({key:e,basin:t,bearing:r,balance:i,warmth:a},o,s){let c=r*585,l=Float32Array.from({length:65536},n(e^272300)),u=e=>o[Math.floor(s*.23)*s+Math.floor(s*e)],d=u(.24)*1.73+u(.72),f=Math.sin(d),p=c-162+44*f,h=c+176+33*Math.cos(d);function g(e,t){let n=Math.floor(e),r=Math.floor(t),i=n&255,a=n+1&255,o=(r&255)*256,s=(r+1&255)*256,{smoothstep:c,lerp:u}=m,d=c(e-n,0,1),f=c(t-r,0,1);return 2*u(u(l[o+i],l[o+a],d),u(l[s+i],l[s+a],d),f)-1}return{noise:g,ridgeHeight:function(e,n,r){let o=D(r,35,670),s=.5+.5*g(e*.0051,n*.0069),l=(t,r,i,a)=>{let o=b((e-t)/i,-1.5,1.5),s=(n-r+.29*(e-t))/157,c=Math.sqrt(o*o*(.94+.26*Math.sign(t)*o)+s*s*1.08),l=Math.max(0,1-c);return a*l*(1.14-.06*l)},u=(n<-190?Math.max(l(p,-426,153+28*f,92+42*i),l(p-83,-440,141,65+26*Math.cos(d)),l(h,-388,141-23*f,87-32*i),l(h+91,-442,141,63-20*f)):0)+D(r,115,250)*(1-D(r,300,495))*D(n,-370,-140)*D(Math.abs(e-c),32,180)*(t?81:66)*D(s,.24,.93),m=16*g(e*.009,n*.0068+37),_=e+d*2+56*s,v=n+m,y=0;for(let e=0,t=.5;e<5;e++,t*=.53){let n=1-D(r*(1<<e),760,2250);if(!n){y+=t*.61;continue}y+=t*(.61+n*(.39-Math.abs(g(_*.0102,v*.0117))));let i=_*1.63-v*1.17;v=v*1.63+_*1.17,_=i}let x=g(e*.0047+d,n*.0045)*.56,S=g(e*.0082+x,n*.0054+x),C=Math.max(0,.55-Math.sqrt(S*S+.006+.04*o)),w=D(r,36,186),T=(45+o*74)*Math.max(0,y-.23)*(.42+.58*s)+w*C*C*(t?62:98)*(.36+s)*(1-D(u,0,86));if(t){let t=i>0?h:p,o=(t,r,i)=>{let a=(e-t)/i,o=(n-r)/i,s=Math.max(Math.abs(a+.21*o),Math.abs(o-.17*a),(Math.abs(a)+Math.abs(o))*.72);if(s>=2)return 0;let c=s+.088*g(e*.09,n*.082)+.155*g(e*.04,n*.035),l=1-D(c,.42,.54);return .36*(1-D(c,.46,1.56))+.21*(1-D(c,.72,.82))+.43*l},s=n<-205?Math.max((81+a*31)*o(t,-339,67),(102-a*39)*o(t*.55,-292,35),(77+12*f)*o(t*1.48,-352,39)):0,c=D(r,17,96)*(1-D(u,0,38)),l=27*g(e*.007-23,n*.004+x),d=Math.abs(g(e*.042+x,n*.032)),_=D(n,-243,-125)*(1-c),v=u*.78+T+m+c*(14+l)+(.27-d)*(9-7*_)*(1-D(r,300,445)),y=1+16*_+7*c+29*D(r,290,605),b=(29-8*c)*D(v,45-y,55+y)+37*D(v,87-y,96+y),S=s*(.98+.024*g(e*.108,n*.064));return 4+T*(.28+.39*c)+Math.max(S,b)}if(!u)return 4+T;let E=e+.27*n+41*s,O=Math.abs(g(E*.031,n*.011)),k=Math.abs(g(E*.083+O*.68,n*.027)),A=Math.abs(g(E*.177+k*.52,n*.056)),j=4+T+u*(.73+1.01*y-O*.61-k*.34-A*.135),M=Math.max(0,j-127);return j-.8*M*M/(M+20)}}}function oe(e,t){let n=e.x-t.x,r=e.z-t.z,i=e.y-t.y;return{yaw:Math.atan2(n,r),tilt:Math.atan2(i,Math.hypot(n,r)),x:t.x,z:t.z,distance:Math.hypot(n,i,r)}}function se(e,t){let{yaw:n}=t,r=e/1e3,i=.24*Math.exp(-r/1.65)+.76*Math.exp(-r/5.65),a=t.tilt+(1.01-t.tilt)*i,o=.21*Math.exp(-r/.94)+.79*Math.exp(-r/10.8),s=t.distance+(Math.max(422,t.distance*1.12)-t.distance)*o,c=r/10,l=36*c*Math.exp(1-1.49*c)*Math.sin(3.18*c),u=1-.52*o,d=t.x*u+Math.cos(n)*l,f=29-17*i,p=t.z*u-Math.sin(n)*l-42*i,m=Math.cos(a)*s;return{x:Math.sin(n)*m,y:f+Math.sin(a)*s,z:Math.cos(n)*m,cx:d,cy:f,cz:p}}function Q({heights:e,homes:t,frame:n,landmarks:r},i,a){let o=Math.sqrt(e.length),s=256/o,c=(o-1)/2,l=e=>Math.max(0,Math.min(o-1,Math.round(e/s+c))),u=(t,n)=>e[l(n)*o+l(t)],d=q(o,a.x,i),f=d>=0?d%o:a.x,p=d>=0?Math.floor(d/o):a.y,m=new W((f-c)*s,29,(p-c)*s),h=(t??[]).map(t=>new W((t.x-c)*s,e[t.y*o+t.x]+1.8,(t.y-c)*s));for(let e of r??[])h.push(new W(e.x,e.y,e.z));let{eye:g,target:_}=J(m,h,u,n.cssWidth,n.cssHeight,1/Math.tan(27*Math.PI/180),-n.inset);return oe(g,_)}function $(e){let t=e.getContext(`webgl2`,{alpha:!1,antialias:!1});if(!t)return;let n=t;n.getExtension(`KHR_parallel_shader_compile`);let r=n.createProgram();function i(e,t){let i=n.createShader(e);n.shaderSource(i,`#version 300 es
`+t),n.compileShader(i),n.attachShader(r,i),n.deleteShader(i)}return i(n.VERTEX_SHADER,`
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
      int n = textureSize(terrain, 0).x + 72;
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
      float scale=256./float(n-72);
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
    }`),i(n.FRAGMENT_SHADER,`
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
        vec4 layer = texture(section,vec2(bed/64.0,.5));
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
      float shore = max(soil.g,edge.a*1.35) + .044*detail;
      float bankLine = edge.b * (1.-smoothstep(.08,.55,shore));
      ground = mix(ground,ground*vec3(.73,1.04,.88),edge.g*.53);
      ground = mix(ground,vec3(.55,.49,.39)*(.62+.48*shine+detail*.18),bankLine*.69);
      float channel = smoothstep(.05,.34,shore)*(1.-smoothstep(0.,.09,margin));
      ground += vec3(.13,.09,.05)*smoothstep(.25,.59,shore)*shine;
      // Use the live refracted path length and absorption curve. At
      // survey distance the reflected sky is one broad moving facet.
      vec2 ripples = vec2(p.x*3.+fleck*.04,p.y*11.-age*.12);
      float wave = grain(ripples) + .32*grain(ripples*2.1+age*.17);
      vec3 reflectedRay = reflect(ray,normalize(vec3(.09*wave,1.,.068*detail)));
      float cosine = clamp(-ray.y+.07*wave,0.,1.);
      float path = edge.a / (.6*sqrt(mix(1.,cosine*cosine,${Y.indexSquared})));
      float deep = smoothstep(${Y.shallow},${Y.deep},path+wave*.16);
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
      float fogDistance = length(world-eye)*(1.-.39*smoothstep(36.,145.,world.y))
        *(.55+.45*smoothstep(-.95,-.14,ray.y));
      float air = pow(smoothstep(${Y.hazeNear.toFixed(1)},${Y.hazeFar.toFixed(1)},fogDistance),${Y.hazePower});
      float mist = (.12+.23*veil+.16*patchLight)*surround;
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
        fog += .11*surround*(1.-lit);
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
      else haze = mix(haze,vec3(.236,.386,.575),.48*surround*(1.-distanceFog));
      vec3 litGround = mix(ground,haze,mix(fog,1.,distanceFog));
      float sand = edge.b*(1.-smoothstep(.12,.48,shore));
      litGround = mix(litGround,vec3(.56,.488,.371)*(.74+detail*.26),sand*.46);
      color = vec4(mix(litGround,stream,channel*.71),1.);
    }`),n.linkProgram(r),n.flush(),{gl:n,program:r}}function ce(e,t,r,{heights:i,depth:a},o=$(e)){if(!o)return;let{gl:s,program:c}=o,{key:l,basin:u,bearing:d,pitch:f}=r,p=Math.sqrt(i.length),m=new Uint8ClampedArray(4*p*p),h=n(l^274632);for(let e=0;e<i.length;e++){let t=e%p,n=t>=3&&t<p-3?(i[e-1]-i[e+1]+i[e-3]-i[e+3])*p/2048:0,r=e>=3*p&&e<i.length-3*p?(i[e-p]-i[e+p]+i[e-3*p]-i[e+3*p])*p/2048:0,o=(d*n+f-r)/Math.sqrt(1+n*n+r*r);for(let n=1;n*p<=e&&n<=24;n++){let r=t+Math.round(n*d);if(r<0||r>=p)break;if(i[e-t-n*p+r]>i[e]+f*256*n/p){o*=.12;break}}m[4*e]=(i[e]+(a?.[e]??0))*255/60,m[4*e+1]=(a?.[e]??0)*530,m[4*e+2]=48+o*201,m[4*e+3]=h()*255}let{ridgeHeight:g}=ae(r,i,p),_=/* @__PURE__ */ new Uint8ClampedArray(25600);for(let e=0;e<_.length;e++){let t=(e%160+.5-80)*1024/160,n=(Math.floor(e/160)+.5-80)*1024/160,r=Math.max(Math.abs(t),Math.abs(n))-127.5;r>0&&(_[e]=g(t,n,r)*255/170)}if(!s.getProgramParameter(c,s.LINK_STATUS)){console.warn(`Opening shader failed`,s.getProgramInfoLog(c));return}s.bindFramebuffer(s.FRAMEBUFFER,null),s.activeTexture(s.TEXTURE0),s.useProgram(c),s.enable(s.DEPTH_TEST),s.depthFunc(s.LEQUAL),s.bindTexture(s.TEXTURE_2D,s.createTexture()),s.texImage2D(s.TEXTURE_2D,0,s.RGBA,p,p,0,s.RGBA,s.UNSIGNED_BYTE,new Uint8Array(m.buffer)),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR);let v=e=>s.getUniformLocation(c,e);s.activeTexture(s.TEXTURE1),s.bindTexture(s.TEXTURE_2D,s.createTexture()),s.texImage2D(s.TEXTURE_2D,0,s.R8,160,160,0,s.RED,s.UNSIGNED_BYTE,new Uint8Array(_.buffer)),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_S,s.CLAMP_TO_EDGE),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_T,s.CLAMP_TO_EDGE),s.uniform1i(v(`ranges`),1),s.activeTexture(s.TEXTURE2),s.bindTexture(s.TEXTURE_2D,s.createTexture()),s.texImage2D(s.TEXTURE_2D,0,s.RGBA,p,p,0,s.RGBA,s.UNSIGNED_BYTE,null),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR),s.uniform1i(v(`banks`),2);let y=X(u);s.uniform3fv(v(`shadeLight`),y.shade),s.uniform3fv(v(`directLight`),y.sun),s.uniform3fv(v(`deepWater`),y.pool),s.uniform3fv(v(`shallows`),y.shoal),s.uniform3fv(v(`cliff`),y.cliff),s.uniform3fv(v(`foliage`),y.foliage),s.uniform1f(v(`extinction`),y.extinction);let b=Z(u),x=/* @__PURE__ */ new Uint8ClampedArray(8192),S={r:0,g:0,b:0};for(let e=0;e<32;e++)for(let t=0;t<64;t++){b(S,(t+.5)*60/64,(e+.5)*2/32,0);let n=(e*64+t)*4;x[n]=S.r*255,x[n+1]=S.g*255,x[n+2]=S.b*255}s.activeTexture(s.TEXTURE3),s.bindTexture(s.TEXTURE_2D,s.createTexture()),s.texImage2D(s.TEXTURE_2D,0,s.RGBA,64,32,0,s.RGBA,s.UNSIGNED_BYTE,new Uint8Array(x.buffer)),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_S,s.CLAMP_TO_EDGE),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_T,s.CLAMP_TO_EDGE),s.uniform1i(v(`soilTable`),3);let C=ee();s.activeTexture(s.TEXTURE6),s.bindTexture(s.TEXTURE_2D,s.createTexture()),s.texImage2D(s.TEXTURE_2D,0,s.RGBA,C.length/4,1,0,s.RGBA,s.UNSIGNED_BYTE,C),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR_MIPMAP_LINEAR),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_WRAP_S,s.CLAMP_TO_EDGE),s.generateMipmap(s.TEXTURE_2D),s.uniform1i(v(`section`),6);let w=v(`mappedAt`);s.uniform1f(w,1e6),s.uniform2f(v(`basinOffset`),l%97/97,l%31/31);let T=[`field`,`fractures`].map((e,t)=>{s.activeTexture(s.TEXTURE4+t);let n=s.createTexture();return s.bindTexture(s.TEXTURE_2D,n),s.texImage2D(s.TEXTURE_2D,0,s.RGBA,1,1,0,s.RGBA,s.UNSIGNED_BYTE,(/* @__PURE__ */ new Uint8Array(4)).fill(128)),s.uniform1i(v(e),4+t),n});s.activeTexture(s.TEXTURE0);let E=s.createVertexArray(),D=v(`drawingSites`),O=v(`detailAge`),k=0,A=0,j=v(`eye`),M=v(`aim`),N=v(`age`),P=p+72,F,I=t.start;function L(e){let t=performance.timeOrigin+performance.now()-I,n=e??se(t,F);s.uniform1f(N,t/1e3),s.uniform1f(O,(t-A)/1e3),s.uniform3f(j,n.x+n.cx,n.y,n.z+n.cz),s.uniform3f(M,n.cx,n.cy,n.cz),s.clear(s.COLOR_BUFFER_BIT|s.DEPTH_BUFFER_BIT);let r=2*P*(P-1);s.drawArrays(s.TRIANGLE_STRIP,0,r),s.drawArrays(s.TRIANGLES,r,3),k&&t>A+50&&(s.bindVertexArray(E),s.uniform1i(D,1),s.enable(s.BLEND),s.blendFuncSeparate(s.SRC_ALPHA,s.ONE_MINUS_SRC_ALPHA,s.ONE,s.ONE_MINUS_SRC_ALPHA),s.drawArrays(s.TRIANGLES,0,k),s.disable(s.BLEND),s.uniform1i(D,0),s.bindVertexArray(null))}s.uniform1f(v(`elevation`),r.elevation??.06),s.uniform1i(v(`basin`),Number(u)),s.uniform3f(v(`sun`),d,f,-1);function R({width:t,height:n,inset:r},i=F){F=i,e.width!==t&&(e.width=t),e.height!==n&&(e.height=n),s.viewport(0,0,t,n),s.uniform2f(v(`frame`),t/n,r),s.uniform1f(v(`lens`),1.9626),L()}return{resize:R,wet:function({heights:e,depth:t,homes:n,frame:i},a){if(F=a,!t)return;A=performance.timeOrigin+performance.now()-I;let{cover:o,vertices:c}=ie(r,{heights:e,depth:t,homes:n});s.activeTexture(s.TEXTURE2),s.texSubImage2D(s.TEXTURE_2D,0,0,0,p,p,s.RGBA,s.UNSIGNED_BYTE,o),s.activeTexture(s.TEXTURE0),s.bindVertexArray(E),s.bindBuffer(s.ARRAY_BUFFER,s.createBuffer()),s.bufferData(s.ARRAY_BUFFER,c,s.STATIC_DRAW),s.vertexAttribPointer(0,4,s.FLOAT,!1,0,0),s.enableVertexAttribArray(0),s.bindVertexArray(null),k=c.length/4;for(let n=0;n<e.length;n++)m[4*n]=(e[n]+t[n])*255/60,m[4*n+1]=t[n]*530;s.texSubImage2D(s.TEXTURE_2D,0,0,0,p,p,s.RGBA,s.UNSIGNED_BYTE,new Uint8Array(m.buffer)),R(i)},draw:L,detail:function({cloud:e,rock:t}){for(let[n,r]of[e,t].entries()){s.activeTexture(s.TEXTURE4+n),s.bindTexture(s.TEXTURE_2D,T[n]);let e=Math.sqrt(r.length/4);s.texImage2D(s.TEXTURE_2D,0,s.RGBA,e,e,0,s.RGBA,s.UNSIGNED_BYTE,r),s.texParameteri(s.TEXTURE_2D,s.TEXTURE_MIN_FILTER,s.LINEAR_MIPMAP_LINEAR),s.generateMipmap(s.TEXTURE_2D)}s.activeTexture(s.TEXTURE0),s.uniform1f(w,(performance.timeOrigin+performance.now()-I)/1e3)},stop:()=>s.getExtension(`WEBGL_lose_context`)?.loseContext()}}self.onmessage=async({data:{canvas:e,frame:t,valley:n,gpu:r}})=>{let i=[],o;self.onmessage=e=>{i.push(e)};try{o=await c(e,t,n,r)}catch{}if(o)self.postMessage(o,o);else{let e=u(n);self.postMessage(e,[e.data.buffer])}e.getContext(`webgl2`,{antialias:!1,alpha:!0})?.flush(),await new Promise(e=>setTimeout(e,0));let s=$(e);if(!s){self.onmessage=null;return}await l(s.gl,s.program,s.gl.getExtension(`KHR_parallel_shader_compile`));let d,f,p,m=0,h=!1;function g(e){h||(e-m>=14&&(m=e,_?.draw()),requestAnimationFrame(g))}let _,v=({data:t})=>{if(`maps`in t)p=t.maps,_?.detail(p);else if(`eye`in t)h=!0,d&&_?.draw(t.eye);else if(`heights`in t)_||(_=ce(e,t.frame,n,t,s),p&&_?.detail(p)),_&&(t.depth?(f??=a(t.heights,Math.sqrt(t.heights.length)),_.wet(t,Q(t,t.depth,f)),d={...t,depth:t.depth},typeof requestAnimationFrame==`function`&&requestAnimationFrame(g),self.postMessage(!0)):(self.postMessage({prepared:!0}),f=a(t.heights,Math.sqrt(t.heights.length)),self.postMessage({focus:f})));else{if(!_)return;if(d&&f){let e={...d,frame:t};_.resize(t,Q(e,d.depth,f))}}};self.onmessage=v;for(let e of i)v(e);i.length=0}})();