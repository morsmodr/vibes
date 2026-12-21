import{a as e,n as t}from"./MathUtils-DghvYQF9.js";import{t as n}from"./framing-D59hC66C.js";import{t as r}from"./landing-BVbfQe3L.js";import{i,n as a,r as o,t as s}from"./materials-f6e3OUpa.js";import{n as c,t as l}from"./horizon-DuUbw9jQ.js";import{t as u}from"./random-Qezl3Jl3.js";import{n as d,t as f}from"./approach-C9q9eufu.js";var p=class{constructor(e=0,t=0,n=0,r=1){this.isQuaternion=!0,this._x=e,this._y=t,this._z=n,this._w=r}static slerpFlat(e,t,n,r,i,a,o){let s=n[r+0],c=n[r+1],l=n[r+2],u=n[r+3],d=i[a+0],f=i[a+1],p=i[a+2],m=i[a+3];if(u!==m||s!==d||c!==f||l!==p){let e=s*d+c*f+l*p+u*m;e<0&&(d=-d,f=-f,p=-p,m=-m,e=-e);let t=1-o;if(e<.9995){let n=Math.acos(e),r=Math.sin(n);t=Math.sin(t*n)/r,o=Math.sin(o*n)/r,s=s*t+d*o,c=c*t+f*o,l=l*t+p*o,u=u*t+m*o}else{s=s*t+d*o,c=c*t+f*o,l=l*t+p*o,u=u*t+m*o;let e=1/Math.sqrt(s*s+c*c+l*l+u*u);s*=e,c*=e,l*=e,u*=e}}e[t]=s,e[t+1]=c,e[t+2]=l,e[t+3]=u}static multiplyQuaternionsFlat(e,t,n,r,i,a){let o=n[r],s=n[r+1],c=n[r+2],l=n[r+3],u=i[a],d=i[a+1],f=i[a+2],p=i[a+3];return e[t]=o*p+l*u+s*f-c*d,e[t+1]=s*p+l*d+c*u-o*f,e[t+2]=c*p+l*f+o*d-s*u,e[t+3]=l*p-o*u-s*d-c*f,e}get x(){return this._x}set x(e){this._x=e,this._onChangeCallback()}get y(){return this._y}set y(e){this._y=e,this._onChangeCallback()}get z(){return this._z}set z(e){this._z=e,this._onChangeCallback()}get w(){return this._w}set w(e){this._w=e,this._onChangeCallback()}set(e,t,n,r){return this._x=e,this._y=t,this._z=n,this._w=r,this._onChangeCallback(),this}clone(){return new this.constructor(this._x,this._y,this._z,this._w)}copy(e){return this._x=e.x,this._y=e.y,this._z=e.z,this._w=e.w,this._onChangeCallback(),this}setFromEuler(t,n=!0){let r=t._x,i=t._y,a=t._z,o=t._order,s=Math.cos,c=Math.sin,l=s(r/2),u=s(i/2),d=s(a/2),f=c(r/2),p=c(i/2),m=c(a/2);switch(o){case`XYZ`:this._x=f*u*d+l*p*m,this._y=l*p*d-f*u*m,this._z=l*u*m+f*p*d,this._w=l*u*d-f*p*m;break;case`YXZ`:this._x=f*u*d+l*p*m,this._y=l*p*d-f*u*m,this._z=l*u*m-f*p*d,this._w=l*u*d+f*p*m;break;case`ZXY`:this._x=f*u*d-l*p*m,this._y=l*p*d+f*u*m,this._z=l*u*m+f*p*d,this._w=l*u*d-f*p*m;break;case`ZYX`:this._x=f*u*d-l*p*m,this._y=l*p*d+f*u*m,this._z=l*u*m-f*p*d,this._w=l*u*d+f*p*m;break;case`YZX`:this._x=f*u*d+l*p*m,this._y=l*p*d+f*u*m,this._z=l*u*m-f*p*d,this._w=l*u*d-f*p*m;break;case`XZY`:this._x=f*u*d-l*p*m,this._y=l*p*d-f*u*m,this._z=l*u*m+f*p*d,this._w=l*u*d+f*p*m;break;default:e(`Quaternion: .setFromEuler() encountered an unknown order: `+o)}return n===!0&&this._onChangeCallback(),this}setFromAxisAngle(e,t){let n=t/2,r=Math.sin(n);return this._x=e.x*r,this._y=e.y*r,this._z=e.z*r,this._w=Math.cos(n),this._onChangeCallback(),this}setFromRotationMatrix(e){let t=e.elements,n=t[0],r=t[4],i=t[8],a=t[1],o=t[5],s=t[9],c=t[2],l=t[6],u=t[10],d=n+o+u;if(d>0){let e=.5/Math.sqrt(d+1);this._w=.25/e,this._x=(l-s)*e,this._y=(i-c)*e,this._z=(a-r)*e}else if(n>o&&n>u){let e=2*Math.sqrt(1+n-o-u);this._w=(l-s)/e,this._x=.25*e,this._y=(r+a)/e,this._z=(i+c)/e}else if(o>u){let e=2*Math.sqrt(1+o-n-u);this._w=(i-c)/e,this._x=(r+a)/e,this._y=.25*e,this._z=(s+l)/e}else{let e=2*Math.sqrt(1+u-n-o);this._w=(a-r)/e,this._x=(i+c)/e,this._y=(s+l)/e,this._z=.25*e}return this._onChangeCallback(),this}setFromUnitVectors(e,t){let n=e.dot(t)+1;return n<1e-8?(n=0,Math.abs(e.x)>Math.abs(e.z)?(this._x=-e.y,this._y=e.x,this._z=0,this._w=n):(this._x=0,this._y=-e.z,this._z=e.y,this._w=n)):(this._x=e.y*t.z-e.z*t.y,this._y=e.z*t.x-e.x*t.z,this._z=e.x*t.y-e.y*t.x,this._w=n),this.normalize()}angleTo(e){return 2*Math.acos(Math.abs(t(this.dot(e),-1,1)))}rotateTowards(e,t){let n=this.angleTo(e);if(n===0)return this;let r=Math.min(1,t/n);return this.slerp(e,r),this}identity(){return this.set(0,0,0,1)}invert(){return this.conjugate()}conjugate(){return this._x*=-1,this._y*=-1,this._z*=-1,this._onChangeCallback(),this}dot(e){return this._x*e._x+this._y*e._y+this._z*e._z+this._w*e._w}lengthSq(){return this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w}length(){return Math.sqrt(this._x*this._x+this._y*this._y+this._z*this._z+this._w*this._w)}normalize(){let e=this.length();return e===0?(this._x=0,this._y=0,this._z=0,this._w=1):(e=1/e,this._x*=e,this._y*=e,this._z*=e,this._w*=e),this._onChangeCallback(),this}multiply(e){return this.multiplyQuaternions(this,e)}premultiply(e){return this.multiplyQuaternions(e,this)}multiplyQuaternions(e,t){let n=e._x,r=e._y,i=e._z,a=e._w,o=t._x,s=t._y,c=t._z,l=t._w;return this._x=n*l+a*o+r*c-i*s,this._y=r*l+a*s+i*o-n*c,this._z=i*l+a*c+n*s-r*o,this._w=a*l-n*o-r*s-i*c,this._onChangeCallback(),this}slerp(e,t){let n=e._x,r=e._y,i=e._z,a=e._w,o=this.dot(e);o<0&&(n=-n,r=-r,i=-i,a=-a,o=-o);let s=1-t;if(o<.9995){let e=Math.acos(o),c=Math.sin(e);s=Math.sin(s*e)/c,t=Math.sin(t*e)/c,this._x=this._x*s+n*t,this._y=this._y*s+r*t,this._z=this._z*s+i*t,this._w=this._w*s+a*t,this._onChangeCallback()}else this._x=this._x*s+n*t,this._y=this._y*s+r*t,this._z=this._z*s+i*t,this._w=this._w*s+a*t,this.normalize();return this}slerpQuaternions(e,t,n){return this.copy(e).slerp(t,n)}random(){let e=2*Math.PI*Math.random(),t=2*Math.PI*Math.random(),n=Math.random(),r=Math.sqrt(1-n),i=Math.sqrt(n);return this.set(r*Math.sin(e),r*Math.cos(e),i*Math.sin(t),i*Math.cos(t))}equals(e){return e._x===this._x&&e._y===this._y&&e._z===this._z&&e._w===this._w}fromArray(e,t=0){return this._x=e[t],this._y=e[t+1],this._z=e[t+2],this._w=e[t+3],this._onChangeCallback(),this}toArray(e=[],t=0){return e[t]=this._x,e[t+1]=this._y,e[t+2]=this._z,e[t+3]=this._w,e}fromBufferAttribute(e,t){return this._x=e.getX(t),this._y=e.getY(t),this._z=e.getZ(t),this._w=e.getW(t),this._onChangeCallback(),this}toJSON(){return this.toArray()}_onChange(e){return this._onChangeCallback=e,this}_onChangeCallback(){}*[Symbol.iterator](){yield this._x,yield this._y,yield this._z,yield this._w}},m=class{static{this.prototype.isVector3=!0}constructor(e=0,t=0,n=0){this.x=e,this.y=t,this.z=n}set(e,t,n){return n===void 0&&(n=this.z),this.x=e,this.y=t,this.z=n,this}setScalar(e){return this.x=e,this.y=e,this.z=e,this}setX(e){return this.x=e,this}setY(e){return this.y=e,this}setZ(e){return this.z=e,this}setComponent(e,t){switch(e){case 0:this.x=t;break;case 1:this.y=t;break;case 2:this.z=t;break;default:throw Error(`THREE.Vector3: index is out of range: `+e)}return this}getComponent(e){switch(e){case 0:return this.x;case 1:return this.y;case 2:return this.z;default:throw Error(`THREE.Vector3: index is out of range: `+e)}}clone(){return new this.constructor(this.x,this.y,this.z)}copy(e){return this.x=e.x,this.y=e.y,this.z=e.z,this}add(e){return this.x+=e.x,this.y+=e.y,this.z+=e.z,this}addScalar(e){return this.x+=e,this.y+=e,this.z+=e,this}addVectors(e,t){return this.x=e.x+t.x,this.y=e.y+t.y,this.z=e.z+t.z,this}addScaledVector(e,t){return this.x+=e.x*t,this.y+=e.y*t,this.z+=e.z*t,this}sub(e){return this.x-=e.x,this.y-=e.y,this.z-=e.z,this}subScalar(e){return this.x-=e,this.y-=e,this.z-=e,this}subVectors(e,t){return this.x=e.x-t.x,this.y=e.y-t.y,this.z=e.z-t.z,this}multiply(e){return this.x*=e.x,this.y*=e.y,this.z*=e.z,this}multiplyScalar(e){return this.x*=e,this.y*=e,this.z*=e,this}multiplyVectors(e,t){return this.x=e.x*t.x,this.y=e.y*t.y,this.z=e.z*t.z,this}applyEuler(e){return this.applyQuaternion(g.setFromEuler(e))}applyAxisAngle(e,t){return this.applyQuaternion(g.setFromAxisAngle(e,t))}applyMatrix3(e){let t=this.x,n=this.y,r=this.z,i=e.elements;return this.x=i[0]*t+i[3]*n+i[6]*r,this.y=i[1]*t+i[4]*n+i[7]*r,this.z=i[2]*t+i[5]*n+i[8]*r,this}applyNormalMatrix(e){return this.applyMatrix3(e).normalize()}applyMatrix4(e){let t=this.x,n=this.y,r=this.z,i=e.elements,a=1/(i[3]*t+i[7]*n+i[11]*r+i[15]);return this.x=(i[0]*t+i[4]*n+i[8]*r+i[12])*a,this.y=(i[1]*t+i[5]*n+i[9]*r+i[13])*a,this.z=(i[2]*t+i[6]*n+i[10]*r+i[14])*a,this}applyQuaternion(e){let t=this.x,n=this.y,r=this.z,i=e.x,a=e.y,o=e.z,s=e.w,c=2*(a*r-o*n),l=2*(o*t-i*r),u=2*(i*n-a*t);return this.x=t+s*c+a*u-o*l,this.y=n+s*l+o*c-i*u,this.z=r+s*u+i*l-a*c,this}project(e){return this.applyMatrix4(e.matrixWorldInverse).applyMatrix4(e.projectionMatrix)}unproject(e){return this.applyMatrix4(e.projectionMatrixInverse).applyMatrix4(e.matrixWorld)}transformDirection(e){let t=this.x,n=this.y,r=this.z,i=e.elements;return this.x=i[0]*t+i[4]*n+i[8]*r,this.y=i[1]*t+i[5]*n+i[9]*r,this.z=i[2]*t+i[6]*n+i[10]*r,this.normalize()}divide(e){return this.x/=e.x,this.y/=e.y,this.z/=e.z,this}divideScalar(e){return this.multiplyScalar(1/e)}min(e){return this.x=Math.min(this.x,e.x),this.y=Math.min(this.y,e.y),this.z=Math.min(this.z,e.z),this}max(e){return this.x=Math.max(this.x,e.x),this.y=Math.max(this.y,e.y),this.z=Math.max(this.z,e.z),this}clamp(e,n){return this.x=t(this.x,e.x,n.x),this.y=t(this.y,e.y,n.y),this.z=t(this.z,e.z,n.z),this}clampScalar(e,n){return this.x=t(this.x,e,n),this.y=t(this.y,e,n),this.z=t(this.z,e,n),this}clampLength(e,n){let r=this.length();return this.divideScalar(r||1).multiplyScalar(t(r,e,n))}floor(){return this.x=Math.floor(this.x),this.y=Math.floor(this.y),this.z=Math.floor(this.z),this}ceil(){return this.x=Math.ceil(this.x),this.y=Math.ceil(this.y),this.z=Math.ceil(this.z),this}round(){return this.x=Math.round(this.x),this.y=Math.round(this.y),this.z=Math.round(this.z),this}roundToZero(){return this.x=Math.trunc(this.x),this.y=Math.trunc(this.y),this.z=Math.trunc(this.z),this}negate(){return this.x=-this.x,this.y=-this.y,this.z=-this.z,this}dot(e){return this.x*e.x+this.y*e.y+this.z*e.z}lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z}length(){return Math.sqrt(this.x*this.x+this.y*this.y+this.z*this.z)}manhattanLength(){return Math.abs(this.x)+Math.abs(this.y)+Math.abs(this.z)}normalize(){return this.divideScalar(this.length()||1)}setLength(e){return this.normalize().multiplyScalar(e)}lerp(e,t){return this.x+=(e.x-this.x)*t,this.y+=(e.y-this.y)*t,this.z+=(e.z-this.z)*t,this}lerpVectors(e,t,n){return this.x=e.x+(t.x-e.x)*n,this.y=e.y+(t.y-e.y)*n,this.z=e.z+(t.z-e.z)*n,this}cross(e){return this.crossVectors(this,e)}crossVectors(e,t){let n=e.x,r=e.y,i=e.z,a=t.x,o=t.y,s=t.z;return this.x=r*s-i*o,this.y=i*a-n*s,this.z=n*o-r*a,this}projectOnVector(e){let t=e.lengthSq();if(t===0)return this.set(0,0,0);let n=e.dot(this)/t;return this.copy(e).multiplyScalar(n)}projectOnPlane(e){return h.copy(this).projectOnVector(e),this.sub(h)}reflect(e){return this.sub(h.copy(e).multiplyScalar(2*this.dot(e)))}angleTo(e){let n=Math.sqrt(this.lengthSq()*e.lengthSq());if(n===0)return Math.PI/2;let r=this.dot(e)/n;return Math.acos(t(r,-1,1))}distanceTo(e){return Math.sqrt(this.distanceToSquared(e))}distanceToSquared(e){let t=this.x-e.x,n=this.y-e.y,r=this.z-e.z;return t*t+n*n+r*r}manhattanDistanceTo(e){return Math.abs(this.x-e.x)+Math.abs(this.y-e.y)+Math.abs(this.z-e.z)}setFromSpherical(e){return this.setFromSphericalCoords(e.radius,e.phi,e.theta)}setFromSphericalCoords(e,t,n){let r=Math.sin(t)*e;return this.x=r*Math.sin(n),this.y=Math.cos(t)*e,this.z=r*Math.cos(n),this}setFromCylindrical(e){return this.setFromCylindricalCoords(e.radius,e.theta,e.y)}setFromCylindricalCoords(e,t,n){return this.x=e*Math.sin(t),this.y=n,this.z=e*Math.cos(t),this}setFromMatrixPosition(e){let t=e.elements;return this.x=t[12],this.y=t[13],this.z=t[14],this}setFromMatrixScale(e){let t=this.setFromMatrixColumn(e,0).length(),n=this.setFromMatrixColumn(e,1).length(),r=this.setFromMatrixColumn(e,2).length();return this.x=t,this.y=n,this.z=r,this}setFromMatrixColumn(e,t){return this.fromArray(e.elements,t*4)}setFromMatrix3Column(e,t){return this.fromArray(e.elements,t*3)}setFromEuler(e){return this.x=e._x,this.y=e._y,this.z=e._z,this}setFromColor(e){return this.x=e.r,this.y=e.g,this.z=e.b,this}equals(e){return e.x===this.x&&e.y===this.y&&e.z===this.z}fromArray(e,t=0){return this.x=e[t],this.y=e[t+1],this.z=e[t+2],this}toArray(e=[],t=0){return e[t]=this.x,e[t+1]=this.y,e[t+2]=this.z,e}fromBufferAttribute(e,t){return this.x=e.getX(t),this.y=e.getY(t),this.z=e.getZ(t),this}random(){return this.x=Math.random(),this.y=Math.random(),this.z=Math.random(),this}randomDirection(){let e=Math.random()*Math.PI*2,t=Math.random()*2-1,n=Math.sqrt(1-t*t);return this.x=n*Math.cos(e),this.y=t,this.z=n*Math.sin(e),this}*[Symbol.iterator](){yield this.x,yield this.y,yield this.z}},h=new m,g=new p;function _({heights:e,homes:t,frame:i,landmarks:a},o,s){let c=Math.sqrt(e.length),l=256/c,u=(c-1)/2,d=e=>Math.max(0,Math.min(c-1,Math.round(e/l+u))),p=(t,n)=>e[d(n)*c+d(t)],h=n(c,s.x,o),g=h>=0?h%c:s.x,_=h>=0?Math.floor(h/c):s.y,v=new m((g-u)*l,29,(_-u)*l),y=(t??[]).map(t=>new m((t.x-u)*l,e[t.y*c+t.x]+1.8,(t.y-u)*l));for(let e of a??[])y.push(new m(e.x,e.y,e.z));let{eye:b,target:x}=r(v,y,p,i.cssWidth,i.cssHeight,1/Math.tan(27*Math.PI/180),-i.inset);return f(b,x)}function v(e){let t=e.getContext(`webgl2`,{alpha:!1,antialias:!1});if(!t)return;let n=t;n.getExtension(`KHR_parallel_shader_compile`);let r=n.createProgram();function i(e,t){let i=n.createShader(e);n.shaderSource(i,`#version 300 es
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
      float path = edge.a / (.6*sqrt(mix(1.,cosine*cosine,${a.indexSquared})));
      float deep = smoothstep(${a.shallow},${a.deep},path+wave*.16);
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
      float air = pow(smoothstep(${a.hazeNear.toFixed(1)},${a.hazeFar.toFixed(1)},fogDistance),${a.hazePower});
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
    }`),n.linkProgram(r),n.flush(),{gl:n,program:r}}function y(e,t,n,{heights:r,depth:a},f=v(e)){if(!f)return;let{gl:p,program:m}=f,{key:h,basin:g,bearing:_,pitch:y}=n,b=Math.sqrt(r.length),x=new Uint8ClampedArray(4*b*b),S=u(h^274632);for(let e=0;e<r.length;e++){let t=e%b,n=t>=3&&t<b-3?(r[e-1]-r[e+1]+r[e-3]-r[e+3])*b/2048:0,i=e>=3*b&&e<r.length-3*b?(r[e-b]-r[e+b]+r[e-3*b]-r[e+3*b])*b/2048:0,o=(_*n+y-i)/Math.sqrt(1+n*n+i*i);for(let n=1;n*b<=e&&n<=24;n++){let i=t+Math.round(n*_);if(i<0||i>=b)break;if(r[e-t-n*b+i]>r[e]+y*256*n/b){o*=.12;break}}x[4*e]=(r[e]+(a?.[e]??0))*255/60,x[4*e+1]=(a?.[e]??0)*530,x[4*e+2]=48+o*201,x[4*e+3]=S()*255}let{ridgeHeight:C}=l(n,r,b),w=new Uint8ClampedArray(25600);for(let e=0;e<w.length;e++){let t=(e%160+.5-80)*1024/160,n=(Math.floor(e/160)+.5-80)*1024/160,r=Math.max(Math.abs(t),Math.abs(n))-127.5;r>0&&(w[e]=C(t,n,r)*255/170)}if(!p.getProgramParameter(m,p.LINK_STATUS)){console.warn(`Opening shader failed`,p.getProgramInfoLog(m));return}p.bindFramebuffer(p.FRAMEBUFFER,null),p.activeTexture(p.TEXTURE0),p.useProgram(m),p.enable(p.DEPTH_TEST),p.depthFunc(p.LEQUAL),p.bindTexture(p.TEXTURE_2D,p.createTexture()),p.texImage2D(p.TEXTURE_2D,0,p.RGBA,b,b,0,p.RGBA,p.UNSIGNED_BYTE,new Uint8Array(x.buffer)),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_MIN_FILTER,p.LINEAR);let T=e=>p.getUniformLocation(m,e);p.activeTexture(p.TEXTURE1),p.bindTexture(p.TEXTURE_2D,p.createTexture()),p.texImage2D(p.TEXTURE_2D,0,p.R8,160,160,0,p.RED,p.UNSIGNED_BYTE,new Uint8Array(w.buffer)),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_MIN_FILTER,p.LINEAR),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_WRAP_S,p.CLAMP_TO_EDGE),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_WRAP_T,p.CLAMP_TO_EDGE),p.uniform1i(T(`ranges`),1),p.activeTexture(p.TEXTURE2),p.bindTexture(p.TEXTURE_2D,p.createTexture()),p.texImage2D(p.TEXTURE_2D,0,p.RGBA,b,b,0,p.RGBA,p.UNSIGNED_BYTE,null),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_MIN_FILTER,p.LINEAR),p.uniform1i(T(`banks`),2);let E=s(g);p.uniform3fv(T(`shadeLight`),E.shade),p.uniform3fv(T(`directLight`),E.sun),p.uniform3fv(T(`deepWater`),E.pool),p.uniform3fv(T(`shallows`),E.shoal),p.uniform3fv(T(`cliff`),E.cliff),p.uniform3fv(T(`foliage`),E.foliage),p.uniform1f(T(`extinction`),E.extinction);let D=i(g),O=new Uint8ClampedArray(8192),k={r:0,g:0,b:0};for(let e=0;e<32;e++)for(let t=0;t<64;t++){D(k,(t+.5)*60/64,(e+.5)*2/32,0);let n=(e*64+t)*4;O[n]=k.r*255,O[n+1]=k.g*255,O[n+2]=k.b*255}p.activeTexture(p.TEXTURE3),p.bindTexture(p.TEXTURE_2D,p.createTexture()),p.texImage2D(p.TEXTURE_2D,0,p.RGBA,64,32,0,p.RGBA,p.UNSIGNED_BYTE,new Uint8Array(O.buffer)),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_MIN_FILTER,p.LINEAR),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_WRAP_S,p.CLAMP_TO_EDGE),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_WRAP_T,p.CLAMP_TO_EDGE),p.uniform1i(T(`soilTable`),3);let A=o();p.activeTexture(p.TEXTURE6),p.bindTexture(p.TEXTURE_2D,p.createTexture()),p.texImage2D(p.TEXTURE_2D,0,p.RGBA,A.length/4,1,0,p.RGBA,p.UNSIGNED_BYTE,A),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_MIN_FILTER,p.LINEAR_MIPMAP_LINEAR),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_WRAP_S,p.CLAMP_TO_EDGE),p.generateMipmap(p.TEXTURE_2D),p.uniform1i(T(`section`),6);let j=T(`mappedAt`);p.uniform1f(j,1e6),p.uniform2f(T(`basinOffset`),h%97/97,h%31/31);let M=[`field`,`fractures`].map((e,t)=>{p.activeTexture(p.TEXTURE4+t);let n=p.createTexture();return p.bindTexture(p.TEXTURE_2D,n),p.texImage2D(p.TEXTURE_2D,0,p.RGBA,1,1,0,p.RGBA,p.UNSIGNED_BYTE,new Uint8Array(4).fill(128)),p.uniform1i(T(e),4+t),n});p.activeTexture(p.TEXTURE0);let N=p.createVertexArray(),P=T(`drawingSites`),F=T(`detailAge`),I=0,L=0,R=T(`eye`),z=T(`aim`),B=T(`age`),V=b+72,H,U=t.start;function W(e){let t=performance.timeOrigin+performance.now()-U,n=e??d(t,H);p.uniform1f(B,t/1e3),p.uniform1f(F,(t-L)/1e3),p.uniform3f(R,n.x+n.cx,n.y,n.z+n.cz),p.uniform3f(z,n.cx,n.cy,n.cz),p.clear(p.COLOR_BUFFER_BIT|p.DEPTH_BUFFER_BIT);let r=2*V*(V-1);p.drawArrays(p.TRIANGLE_STRIP,0,r),p.drawArrays(p.TRIANGLES,r,3),I&&t>L+50&&(p.bindVertexArray(N),p.uniform1i(P,1),p.enable(p.BLEND),p.blendFuncSeparate(p.SRC_ALPHA,p.ONE_MINUS_SRC_ALPHA,p.ONE,p.ONE_MINUS_SRC_ALPHA),p.drawArrays(p.TRIANGLES,0,I),p.disable(p.BLEND),p.uniform1i(P,0),p.bindVertexArray(null))}p.uniform1f(T(`elevation`),n.elevation??.06),p.uniform1i(T(`basin`),Number(g)),p.uniform3f(T(`sun`),_,y,-1);function G({width:t,height:n,inset:r},i=H){H=i,e.width!==t&&(e.width=t),e.height!==n&&(e.height=n),p.viewport(0,0,t,n),p.uniform2f(T(`frame`),t/n,r),p.uniform1f(T(`lens`),1.9626),W()}return{resize:G,wet:function({heights:e,depth:t,homes:r,frame:i},a){if(H=a,!t)return;L=performance.timeOrigin+performance.now()-U;let{cover:o,vertices:s}=c(n,{heights:e,depth:t,homes:r});p.activeTexture(p.TEXTURE2),p.texSubImage2D(p.TEXTURE_2D,0,0,0,b,b,p.RGBA,p.UNSIGNED_BYTE,o),p.activeTexture(p.TEXTURE0),p.bindVertexArray(N),p.bindBuffer(p.ARRAY_BUFFER,p.createBuffer()),p.bufferData(p.ARRAY_BUFFER,s,p.STATIC_DRAW),p.vertexAttribPointer(0,4,p.FLOAT,!1,0,0),p.enableVertexAttribArray(0),p.bindVertexArray(null),I=s.length/4;for(let n=0;n<e.length;n++)x[4*n]=(e[n]+t[n])*255/60,x[4*n+1]=t[n]*530;p.texSubImage2D(p.TEXTURE_2D,0,0,0,b,b,p.RGBA,p.UNSIGNED_BYTE,new Uint8Array(x.buffer)),G(i)},draw:W,detail:function({cloud:e,rock:t}){for(let[n,r]of[e,t].entries()){p.activeTexture(p.TEXTURE4+n),p.bindTexture(p.TEXTURE_2D,M[n]);let e=Math.sqrt(r.length/4);p.texImage2D(p.TEXTURE_2D,0,p.RGBA,e,e,0,p.RGBA,p.UNSIGNED_BYTE,r),p.texParameteri(p.TEXTURE_2D,p.TEXTURE_MIN_FILTER,p.LINEAR_MIPMAP_LINEAR),p.generateMipmap(p.TEXTURE_2D)}p.activeTexture(p.TEXTURE0),p.uniform1f(j,(performance.timeOrigin+performance.now()-U)/1e3)},stop:()=>p.getExtension(`WEBGL_lose_context`)?.loseContext()}}export{y as approach,v as prepareApproach,_ as survey};