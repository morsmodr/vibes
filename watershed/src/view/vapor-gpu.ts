// The opening runs before the Three renderer exists. Use asynchronous
// pipelines on a short-lived worker device so a first Metal draw cannot
// compile both cloud passes on the browser's presentation thread.
export async function gpuBanks(width: number, height: number, data: Uint8Array<ArrayBuffer>,
    light: number[], shade: number[], beam: number[], opening: number[]) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("webgpu");
  if (!ctx) return;
  const device = await adapter.requestDevice();
  const images: ImageBitmap[] = [];
  try {
    // Validation failures can otherwise yield three transparent bitmaps
    // without throwing. Fall back to the WebGL path in that case.
    device.pushErrorScope("validation");
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: "premultiplied" });
    const module = device.createShaderModule({ code });
    function pipeline(entryPoint: string, format: GPUTextureFormat) {
      return device.createRenderPipelineAsync({
        layout: "auto", vertex: { module, entryPoint: "triangle" },
        fragment: { module, entryPoint, targets: [{ format }] },
      });
    }
    const programs = Promise.all([pipeline("bake", "r8unorm"), pipeline("scatter", format)]);
    const noise = device.createTexture({ size: [256,256], format: "rg8unorm",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
    device.queue.writeTexture({ texture: noise }, data, { bytesPerRow: 512 }, [256,256]);
    const relief = device.createTexture({ size: [width,height], format: "r8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }).createView();
    const params = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const fields = [
      { binding: 0, resource: { buffer: params } },
      { binding: 1, resource: noise.createView() },
      { binding: 2, resource: device.createSampler({ magFilter: "linear", minFilter: "linear",
        addressModeU: "repeat", addressModeV: "repeat" }) },
    ];
    const [bake, scatter] = await programs;
    const heightGroup = device.createBindGroup({ layout: bake.getBindGroupLayout(0), entries: fields });
    const skyGroup = device.createBindGroup({ layout: scatter.getBindGroupLayout(0), entries: [
      ...fields, { binding: 3, resource: relief },
      { binding: 4, resource: device.createSampler({ magFilter: "linear", minFilter: "linear" }) },
    ] });
    for (let layer = 0; layer < 3; layer++) {
      device.queue.writeBuffer(params, 0, new Float32Array([width,height,layer,0,
        ...light,0,...shade,0,...beam,0,...opening,0]));
      const encoder = device.createCommandEncoder();
      function draw(view: GPUTextureView, pipeline: GPURenderPipeline, group: GPUBindGroup) {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
      }
      draw(relief, bake, heightGroup);
      draw(ctx.getCurrentTexture().createView(), scatter, skyGroup);
      device.queue.submit([encoder.finish()]);
      images.push(canvas.transferToImageBitmap());
    }
    const [error] = await Promise.all([device.popErrorScope(), device.queue.onSubmittedWorkDone()]);
    if (error) throw new Error(error.message);
    return images;
  } catch (error) {
    for (const image of images) image.close();
    throw error;
  } finally {
    ctx.unconfigure();
    device.destroy();
  }
}

// Match the WebGL relief and eight optical samples. The relief texture
// keeps its bottom-up coordinates. Flip only the final canvas.
const code = `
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
}`;
