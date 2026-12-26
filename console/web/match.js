// TOSS UP / QUALIA v1.0.0-MVP — match prototype: real-time WebGL2 Family Park, one player vs bots.
// Fixed 1/60 s simulation, 24 FPS presentation, 1920x1080 buffer. The v2.44 wasm engine runs a live
// authenticated session in a worker, stepped by this loop with per-tick parity checks (see EngineLive).
import { EngineLive, sha256hex } from "./engine/engine-live.js";

const W = 1920, H = 1080, FPS = 24, FRAME_MS = 1000 / FPS, DT = 1 / 60;
const qs = new URLSearchParams(location.search);
const gl3 = document.getElementById("gl"), hud = document.getElementById("hud");
const gl = gl3.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
const g = hud.getContext("2d");
function fit() { const s = Math.min(innerWidth / W, innerHeight / H); for (const c of [gl3, hud]) { c.style.width = Math.floor(W * s) + "px"; c.style.height = Math.floor(H * s) + "px"; } }
addEventListener("resize", fit); fit();

// ---------------------------------------------------------------- math
const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]), norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
function persp(fovy, asp, n, f) { const t = 1 / Math.tan(fovy / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; }
function ortho(l, r, b, t, n, f) { return [2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]; }
function lookAt(e, c, up) { const z = norm(sub(e, c)), x = norm(cross(up, z)), y = cross(z, x); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]; }
function mm(a, b) { const o = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; }
function inv4(m) { const a = m, o = new Array(16);
  const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4], b03 = a[1] * a[6] - a[2] * a[5], b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6];
  const b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12], b08 = a[8] * a[15] - a[11] * a[12], b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
  let d = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06; d = 1 / d;
  o[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * d; o[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * d; o[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * d; o[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * d;
  o[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * d; o[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * d; o[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * d; o[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * d;
  o[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * d; o[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * d; o[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * d; o[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * d;
  o[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * d; o[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * d; o[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * d; o[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * d; return o; }
let seed = 1234567; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const hexc = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

// ---------------------------------------------------------------- shaders
const SHADOW_SIZE = 2048;
function prog(vs, fs) { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); gl.attachShader(p, sh); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } return { p, u }; }
const COMMON = "#version 300 es\nprecision highp float;\n";
const PD = "const vec2 PD[12]=vec2[12](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),vec2(.962,-.195),vec2(.473,-.480),vec2(.519,.767),vec2(.185,-.893),vec2(.507,.064),vec2(.896,.412),vec2(-.322,-.933),vec2(-.792,-.598));\n";
const P_MAIN = prog(COMMON + `layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aCol;
uniform mat4 uVP, uM, uLVP, uLVPF; out vec3 vW, vN, vC; out vec2 vUv; out vec4 vL, vLF;
void main(){ vec4 w=uM*vec4(aPos,1.); vec3 n=normalize(mat3(uM)*aNor); vW=w.xyz; vN=n; vC=aCol; vUv=aUv; vL=uLVP*vec4(w.xyz+n*.035,1.); vLF=uLVPF*vec4(w.xyz+n*.12,1.); gl_Position=uVP*w; }`,
 COMMON + PD + `in vec3 vW, vN, vC; in vec2 vUv; in vec4 vL, vLF;
uniform sampler2D uTex; uniform highp sampler2DShadow uShadow, uShadowF;
uniform vec3 uSun, uSunCol, uSky, uGround, uFog, uEye, uEmit; uniform float uFogD, uSpec, uRough, uBump, uMacro, uAlpha, uExp; out vec4 o;
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float sN(float b, out float wgt){ vec3 p=vL.xyz/vL.w*.5+.5; vec2 e=abs(p.xy-.5)*2.; float m=max(e.x,e.y); wgt=1.-smoothstep(.82,.97,m); if(m>=1.||p.z>=1.) { wgt=0.; return 1.; }
  float a=h21(gl_FragCoord.xy)*6.2832, ca=cos(a), sa=sin(a); float s=0.; for(int i=0;i<12;i++){ vec2 d=vec2(ca*PD[i].x-sa*PD[i].y, sa*PD[i].x+ca*PD[i].y); s+=texture(uShadow, vec3(p.xy+d*(2.6/2048.), p.z-b)); } return s/12.; }
float sF(float b){ vec3 p=vLF.xyz/vLF.w*.5+.5; if(p.x<=0.||p.x>=1.||p.y<=0.||p.y>=1.||p.z>=1.) return 1.; float s=0.; for(int i=0;i<6;i++) s+=texture(uShadowF, vec3(p.xy+PD[i]*(1.7/2048.), p.z-b*1.6)); return s/6.; }
void main(){
  vec4 tx=texture(uTex,vUv); if(tx.a<uAlpha) discard;
  vec3 ng=normalize(vN); if(!gl_FrontFacing) ng=-ng; vec3 n=ng;
  if(uBump>0.){ float l=dot(tx.rgb,vec3(.299,.587,.114))*uBump; vec3 px=dFdx(vW), py=dFdy(vW); float dx=dFdx(l), dy=dFdy(l); vec3 r1=cross(py,n), r2=cross(n,px); float det=dot(px,r1); vec3 gr=sign(det)*(dx*r1+dy*r2); n=normalize(abs(det)*n-gr); }
  vec3 base=lin(tx.rgb)*lin(vC);
  float mac=vn(vW.xz*.11)*.55+vn(vW.xz*.037)*.45; base*=mix(1.,.74+.48*mac,uMacro);
  float lum=dot(base,vec3(.2126,.7152,.0722)); base=mix(vec3(lum),base,.97);
  float nl=dot(ng,uSun); float ndl=max(dot(n,uSun),0.);
  float b=.00022+.0010*(1.-clamp(nl,0.,1.)); float w; float shn=sN(b,w); float sh=mix(sF(b),shn,w); if(uExp<0.) sh=shn; sh*=smoothstep(-.02,.1,nl);
  float vert=1.-abs(ng.y); float ao=mix(1.,.42+.58*smoothstep(0.,1.1,vW.y),vert*.9); ao*=.78+.22*(ng.y*.5+.5);
  vec3 amb=mix(uGround,uSky,n.y*.5+.5)*ao;
  vec3 v=normalize(uEye-vW), hv=normalize(uSun+v); float r=max(uRough,.08), a2=r*r*r*r; float nh=max(dot(n,hv),0.); float dd=nh*nh*(a2-1.)+1.; float D=min(a2/(3.14159*dd*dd),30.); float F=.04+.96*pow(1.-max(dot(hv,v),0.),5.); float Fv=.04+.96*pow(1.-max(dot(n,v),0.),5.);
  vec3 c=base*(amb+uSunCol*ndl*sh) + uSunCol*D*F*.25*ndl*sh*uSpec + uSky*Fv*uSpec*.35*ao + lin(uEmit)*base*2.;
  c*=uExp; c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); c=pow(clamp(c,0.,1.),vec3(1./2.2));
  float d=length(uEye-vW); c=mix(c,uFog,(1.-exp(-d*uFogD))*.92);
  o=vec4(c, uAlpha>0.?tx.a:1.); }`);
const P_DEPTH = prog(COMMON + "layout(location=0) in vec3 aPos; uniform mat4 uLVP, uM; void main(){ gl_Position=uLVP*uM*vec4(aPos,1.); }", COMMON + "out vec4 o; void main(){ o=vec4(1.); }");
const P_SKY = prog(COMMON + "out vec2 vP; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2)*2.-1.; vP=p; gl_Position=vec4(p,.9999,1.); }",
 COMMON + `in vec2 vP; uniform mat4 uIVP; uniform vec3 uSun; out vec4 o;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);} float nz(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<6;i++){s+=a*nz(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return s;}
void main(){ vec4 a=uIVP*vec4(vP,1.,1.); vec3 d=normalize(a.xyz/a.w); float y=max(d.y,0.);
 vec3 zen=vec3(.17,.39,.78), hor=vec3(.72,.82,.92); vec3 c=mix(hor,zen,pow(y,.42));
 float s=max(dot(d,uSun),0.); c+=vec3(1.,.86,.62)*(pow(s,5.)*.10+pow(s,60.)*.22);
 vec2 cp=d.xz/(d.y+.09)*1.1; float n=fbm(cp*.7); float n2=fbm(cp*.7+uSun.xz*.08);
 float cov=smoothstep(.52,.78,n)*smoothstep(0.,.16,d.y); float shd=clamp(.62+(n-n2)*4.,.38,1.);
 vec3 cc=mix(vec3(.56,.61,.70),vec3(1.,.98,.95),shd); c=mix(c,cc,cov*.92);
 c+=vec3(1.,.96,.86)*pow(s,1400.)*5.; c=mix(c,hor*1.01,exp(-y*16.)*.6);
 if(d.y<0.) c=mix(hor,vec3(.40,.48,.36),clamp(-d.y*5.,0.,1.)); o=vec4(c,1.); }`);
const P_SPRITE = prog(COMMON + "layout(location=0) in vec3 aPos; layout(location=2) in vec2 aUv; uniform mat4 uVP, uLVP; uniform vec3 uC, uR, uU, uSunO; uniform vec2 uSize; uniform float uFlip; out vec2 vUv; out vec3 vW; out vec4 vL; out float vH;\nvoid main(){ vec3 w=uC+uR*(aPos.x*uSize.x)+uU*(aPos.y*uSize.y); vW=w; vH=aPos.y; vUv=vec2(uFlip>0.?1.-aUv.x:aUv.x,aUv.y); vL=uLVP*vec4(uC+vec3(0.,aPos.y*uSize.y,0.)+uSunO,1.); gl_Position=uVP*vec4(w,1.); }",
 COMMON + "in vec2 vUv; in vec3 vW; in vec4 vL; in float vH; uniform sampler2D uTex; uniform highp sampler2DShadow uShadow; uniform vec3 uFog, uEye, uTint; uniform vec4 uAnim; uniform float uFogD, uFlash, uAmbL; out vec4 o; void main(){ vec2 uv=vUv; if(uAnim.x>.001){ float leg=smoothstep(.68,.93,uv.y); if(uAnim.z>.5&&uAnim.z<1.5) uv.x+=sin(uAnim.y)*uAnim.w*uAnim.x*.11*leg; else { float s=sin(uAnim.y), sx=smoothstep(.46,.54,uv.x), lift=max(s,0.)*(1.-sx)+max(-s,0.)*sx; uv.y+=lift*uAnim.x*.075*leg; uv.x-=(sx*2.-1.)*lift*uAnim.x*.022*leg; } } vec4 t=texture(uTex,clamp(uv,vec2(.001),vec2(.999))); if(t.a<.45) discard; vec3 p=vL.xyz/vL.w*.5+.5; float sh=1.; if(p.x>0.&&p.x<1.&&p.y>0.&&p.y<1.){ sh=0.; for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++) sh+=texture(uShadow,vec3(p.xy+vec2(i,j)*(1.6/2048.),p.z-.0012)); sh/=9.; } vec3 c=t.rgb*uTint*mix(uAmbL,1.,sh); c*=mix(.74,1.,smoothstep(0.,.16,vH)); c=mix(c,vec3(1.,.35,.35),uFlash); float d=length(uEye-vW); c=mix(c,uFog,(1.-exp(-d*uFogD))*.92); o=vec4(c,1.); }");
const P_PUFF = prog(COMMON + "layout(location=0) in vec3 aPos; layout(location=2) in vec2 aUv; uniform mat4 uVP; uniform vec3 uC, uR, uU; uniform float uSize; out vec2 vUv; void main(){ vec2 p=vec2(aPos.x,aPos.y-.5); vec3 w=uC+uR*(p.x*uSize)+uU*(p.y*uSize); vUv=aUv; gl_Position=uVP*vec4(w,1.); }",
 COMMON + "in vec2 vUv; uniform vec4 uCol; out vec4 o; void main(){ float a=1.-smoothstep(.15,1.,length(vUv-.5)*2.); o=vec4(uCol.rgb,a*uCol.a); }");
const P_SDEPTH = prog(COMMON + "layout(location=0) in vec3 aPos; layout(location=2) in vec2 aUv; uniform mat4 uLVP; uniform vec3 uC, uR; uniform vec2 uSize; uniform float uFlip; out vec2 vUv; void main(){ vec3 w=uC+uR*(aPos.x*uSize.x)+vec3(0.,1.,0.)*(aPos.y*uSize.y); vUv=vec2(uFlip>0.?1.-aUv.x:aUv.x,aUv.y); gl_Position=uLVP*vec4(w,1.); }",
 COMMON + "in vec2 vUv; uniform sampler2D uTex; out vec4 o; void main(){ if(texture(uTex,vUv).a<.5) discard; o=vec4(1.); }");
const P_DECAL = prog(COMMON + "layout(location=0) in vec3 aPos; layout(location=2) in vec2 aUv; uniform mat4 uVP, uM; out vec2 vUv; void main(){ vUv=aUv; gl_Position=uVP*uM*vec4(aPos,1.); }",
 COMMON + "in vec2 vUv; uniform sampler2D uTex; uniform float uK; out vec4 o; void main(){ o=vec4(0.,0.,0.,texture(uTex,vUv).a*uK); }");

// ---------------------------------------------------------------- procedural textures (sRGB canvases)
function canvasTex(size, draw, repeat = true) { const c = new OffscreenCanvas(size, size), x = c.getContext("2d"); draw(x, size); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); const an = gl.getExtension("EXT_texture_filter_anisotropic"); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8); const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w); return t; }
function speckle(x, s, base, dots, n, r0 = 1, r1 = 2.5) { x.fillStyle = base; x.fillRect(0, 0, s, s); for (let i = 0; i < n; i++) { x.fillStyle = dots[i % dots.length]; x.globalAlpha = .35 + rnd() * .5; x.beginPath(); x.arc(rnd() * s, rnd() * s, r0 + rnd() * (r1 - r0), 0, 7); x.fill(); } x.globalAlpha = 1; }
const TEX = {
  white: canvasTex(4, (x, s) => { x.fillStyle = "#fff"; x.fillRect(0, 0, s, s); }),
  turf: canvasTex(512, (x, s) => { x.fillStyle = "#4b8f36"; x.fillRect(0, 0, s, s); for (let i = 0; i < 52000; i++) { const v = rnd(); x.fillStyle = v < .4 ? "rgba(32,84,26,.55)" : v < .8 ? "rgba(112,170,70,.5)" : "rgba(170,205,110,.45)"; x.fillRect(rnd() * s, rnd() * s, 1, 2 + rnd() * 4); } }),
  rubberO: canvasTex(512, (x, s) => speckle(x, s, "#b8693f", ["#d08458", "#8f4d2c", "#e2a27a", "#6e3a22"], 16000, .5, 1.3)),
  rubberP: canvasTex(512, (x, s) => speckle(x, s, "#6f5596", ["#8a70b0", "#56427a", "#a08cc2", "#41325c"], 16000, .5, 1.3)),
  rubberR: canvasTex(512, (x, s) => speckle(x, s, "#a65a4c", ["#bf7464", "#84433a", "#d39484"], 16000, .5, 1.3)),
  concrete: canvasTex(512, (x, s) => { speckle(x, s, "#b9b3aa", ["#a59e95", "#cfc9c1", "#8f887f", "#ddd8d0"], 22000, .4, 1.1); for (let i = 0; i < 14; i++) { x.fillStyle = "rgba(90,80,70," + (.03 + rnd() * .05) + ")"; x.beginPath(); x.ellipse(rnd() * s, rnd() * s, 20 + rnd() * 70, 10 + rnd() * 40, rnd() * 3, 0, 7); x.fill(); } x.strokeStyle = "rgba(60,55,50,.55)"; x.lineWidth = 3; for (let i = 0; i <= 2; i++) { x.beginPath(); x.moveTo(0, i * s / 2); x.lineTo(s, i * s / 2); x.moveTo(i * s / 2, 0); x.lineTo(i * s / 2, s); x.stroke(); } }),
  grass: canvasTex(512, (x, s) => { x.fillStyle = "#4a7d30"; x.fillRect(0, 0, s, s); for (let i = 0; i < 18; i++) { x.fillStyle = rnd() < .5 ? "rgba(120,110,60,.10)" : "rgba(30,70,20,.14)"; x.beginPath(); x.ellipse(rnd() * s, rnd() * s, 30 + rnd() * 80, 20 + rnd() * 60, rnd() * 3, 0, 7); x.fill(); } for (let i = 0; i < 46000; i++) { const v = rnd(); x.fillStyle = v < .45 ? "rgba(28,70,18,.5)" : v < .85 ? "rgba(110,160,70,.42)" : "rgba(160,170,90,.4)"; x.fillRect(rnd() * s, rnd() * s, 1, 2 + rnd() * 3); } }),
  wall: canvasTex(512, (x, s) => { x.fillStyle = "#ece8f2"; x.fillRect(0, 0, s, s); for (let k = 0; k < 2; k++) { const gr = x.createLinearGradient(k * s / 2, 0, (k + 1) * s / 2, 0); gr.addColorStop(0, "rgba(0,0,0,.20)"); gr.addColorStop(.1, "rgba(255,255,255,.06)"); gr.addColorStop(.5, "rgba(255,255,255,.12)"); gr.addColorStop(.9, "rgba(255,255,255,.03)"); gr.addColorStop(1, "rgba(0,0,0,.22)"); x.fillStyle = gr; x.fillRect(k * s / 2, 0, s / 2, s); } for (let i = 0; i < 9000; i++) { x.fillStyle = rnd() < .5 ? "rgba(255,255,255,.05)" : "rgba(0,0,0,.05)"; x.fillRect(rnd() * s, rnd() * s, 1.5, 1.5); } x.strokeStyle = "rgba(30,20,50,.55)"; x.lineWidth = 3; for (let k = 0; k <= 2; k++) { x.beginPath(); x.moveTo(k * s / 2, 0); x.lineTo(k * s / 2, s); x.stroke(); } x.setLineDash([6, 6]); x.strokeStyle = "rgba(255,255,255,.35)"; x.lineWidth = 1.5; for (let k = 0; k < 2; k++) for (const o of [9, s / 2 - 9]) { x.beginPath(); x.moveTo(k * s / 2 + o, 0); x.lineTo(k * s / 2 + o, s); x.stroke(); } x.setLineDash([]); }),
  crate: canvasTex(256, (x, s) => { x.fillStyle = "#e39a32"; x.fillRect(0, 0, s, s); for (let i = 0; i < 5; i++) { x.fillStyle = i % 2 ? "#d98a26" : "#eba646"; x.fillRect(0, i * s / 5, s, s / 5 - 3); } for (let i = 0; i < 1800; i++) { x.fillStyle = "rgba(120,60,10,.25)"; x.fillRect(rnd() * s, rnd() * s, 6 + rnd() * 18, 1); } x.strokeStyle = "#7a4a1e"; x.lineWidth = 18; x.strokeRect(9, 9, s - 18, s - 18); x.lineWidth = 14; x.beginPath(); x.moveTo(14, 14); x.lineTo(s - 14, s - 14); x.stroke(); x.fillStyle = "#c9ced6"; for (const [a, b] of [[16, 16], [s - 16, 16], [16, s - 16], [s - 16, s - 16]]) { x.beginPath(); x.arc(a, b, 7, 0, 7); x.fill(); } }),
  metal: canvasTex(128, (x, s) => { const gr = x.createLinearGradient(0, 0, s, 0); gr.addColorStop(0, "#9aa3b0"); gr.addColorStop(.5, "#e8edf3"); gr.addColorStop(1, "#8a93a0"); x.fillStyle = gr; x.fillRect(0, 0, s, s); }),
  leaf: canvasTex(256, (x, s) => { x.fillStyle = "#2d5f22"; x.fillRect(0, 0, s, s); for (let i = 0; i < 7000; i++) { const v = rnd(); x.fillStyle = v < .35 ? "#1d4416" : v < .7 ? "#3f7a2c" : v < .9 ? "#5b9a3a" : "#7fb552"; x.globalAlpha = .5 + rnd() * .5; x.beginPath(); x.ellipse(rnd() * s, rnd() * s, 1.5 + rnd() * 3, 1 + rnd() * 1.6, rnd() * 3, 0, 7); x.fill(); } x.globalAlpha = 1; }),
  bark: canvasTex(128, (x, s) => { x.fillStyle = "#6b4a2e"; x.fillRect(0, 0, s, s); for (let i = 0; i < 300; i++) { x.fillStyle = "rgba(40,25,10,.4)"; x.fillRect(rnd() * s, 0, 2, s); } }),
  pad: canvasTex(512, (x, s) => { x.fillStyle = "#ffffff"; x.fillRect(0, 0, s, s); x.strokeStyle = "#ffffff"; }, false),
};

TEX.pavers = canvasTex(1024, (x, s) => { x.fillStyle = "#4d4560"; x.fillRect(0, 0, s, s); let y = 0; const tones = ["#8d8299", "#857a93", "#968aa3", "#7f748e", "#9a8fa8", "#8a7e97"];
  while (y < s) { let h = 70 + Math.floor(rnd() * 60); if (s - y < 110) h = s - y; let xx = -rnd() * 120; while (xx < s) { const w = 90 + rnd() * 120;
      const draw = (X) => { x.fillStyle = tones[Math.floor(rnd() * tones.length)]; x.fillRect(X + 3, y + 3, w - 6, h - 6); const gr = x.createLinearGradient(X, y, X + w, y + h); gr.addColorStop(0, "rgba(255,255,255,.07)"); gr.addColorStop(1, "rgba(0,0,0,.09)"); x.fillStyle = gr; x.fillRect(X + 3, y + 3, w - 6, h - 6); };
      draw(xx); if (xx + w > s) draw(xx - s); if (xx < 0) draw(xx + s); xx += w; } y += h; }
  for (let i = 0; i < 60000; i++) { x.fillStyle = rnd() < .5 ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.09)"; x.fillRect(rnd() * s, rnd() * s, 1.6, 1.6); }
  for (let i = 0; i < 25; i++) { x.fillStyle = "rgba(40,30,50," + (.04 + rnd() * .05) + ")"; x.beginPath(); x.ellipse(rnd() * s, rnd() * s, 30 + rnd() * 90, 20 + rnd() * 60, rnd() * 3, 0, 7); x.fill(); } });
TEX.rubberBlue = canvasTex(512, (x, s) => speckle(x, s, "#3f86d6", ["#5aa0ea", "#2f6cb4", "#8cc4f4"], 16000, .5, 1.3));
TEX.rubberPink = canvasTex(512, (x, s) => speckle(x, s, "#d9659f", ["#ec86b8", "#b84d84", "#f4b0d0"], 16000, .5, 1.3));
TEX.fence = canvasTex(128, (x, s) => { x.clearRect(0, 0, s, s); x.strokeStyle = "rgba(168,174,180,1)"; x.lineWidth = 4; for (let k = -s; k <= 2 * s; k += 32) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k + s, s); x.stroke(); x.beginPath(); x.moveTo(k + s, 0); x.lineTo(k, s); x.stroke(); } });
TEX.aoLin = canvasTex(64, (x, s) => { x.clearRect(0, 0, s, s); for (let i = 0; i < s; i++) { const t = i / (s - 1); x.fillStyle = "rgba(0,0,0," + Math.pow(1 - t, 2.4).toFixed(4) + ")"; x.fillRect(0, i, s, 1); } }, false);
TEX.aoRad = canvasTex(128, (x, s) => { x.clearRect(0, 0, s, s); const gr = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(.35, "rgba(0,0,0,.7)"); gr.addColorStop(.7, "rgba(0,0,0,.22)"); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, s, s); }, false);
function ringTex(fg, bg) { return canvasTex(512, (x, s) => { x.fillStyle = bg; x.fillRect(0, 0, s, s); x.strokeStyle = fg; x.lineWidth = 22; for (const r of [.44, .30, .16]) { x.beginPath(); x.arc(s / 2, s / 2, r * s, 0, 7); x.stroke(); } x.lineWidth = 16; x.beginPath(); x.moveTo(s * .5, s * .02); x.lineTo(s * .5, s * .98); x.moveTo(s * .02, s * .5); x.lineTo(s * .98, s * .5); x.stroke(); }, false); }
TEX.spawnA = ringTex("#eaf6ff", "#2f7fd8"); TEX.spawnB = ringTex("#fff0f6", "#e0479a"); TEX.center = ringTex("#ffffff", "#4c9c38");
TEX.cross = canvasTex(256, (x, s) => { x.fillStyle = "#1b2a3a"; x.fillRect(0, 0, s, s); x.fillStyle = "#3dff7a"; x.fillRect(s * .38, s * .14, s * .24, s * .72); x.fillRect(s * .14, s * .38, s * .72, s * .24); }, false);
TEX.star = canvasTex(256, (x, s) => { x.fillStyle = "#3a1f7a"; x.fillRect(0, 0, s, s); x.fillStyle = "#ffd23a"; x.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? s * .18 : s * .42, a = -Math.PI / 2 + i * Math.PI / 5; x.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r); } x.closePath(); x.fill(); x.strokeStyle = "#fff"; x.lineWidth = 8; x.stroke(); }, false);

// ---------------------------------------------------------------- mesh building
class Batch { constructor(tex, opt = {}) { this.tex = tex; this.v = []; this.i = []; Object.assign(this, { spec: .15, emit: [0, 0, 0], rough: .6, bump: 0, macro: 0, alpha: 0 }, opt); }
  quad(p0, p1, p2, p3, n, uv, c) { const b = this.v.length / 11; for (const [p, t] of [[p0, uv[0]], [p1, uv[1]], [p2, uv[2]], [p3, uv[3]]]) this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], c[0], c[1], c[2]); this.i.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  tri(p0, p1, p2, n, uv, c) { const b = this.v.length / 11; for (const [p, t] of [[p0, uv[0]], [p1, uv[1]], [p2, uv[2]]]) this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], c[0], c[1], c[2]); this.i.push(b, b + 1, b + 2); }
  upload() { this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.v), gl.STATIC_DRAW); const S = 44; gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, S, 24); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, S, 32); const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(this.i), gl.STATIC_DRAW); this.count = this.i.length; gl.bindVertexArray(null); this.v = this.i = null; return this; } }
function box(B, cx, cy, cz, sx, sy, sz, c = [1, 1, 1], us = 1, faces = "xXyYzZ") { const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy, y1 = cy + sy, z0 = cz - sz / 2, z1 = cz + sz / 2;
  const U = (a, b) => [[0, 0], [a / us, 0], [a / us, b / us], [0, b / us]];
  if (faces.includes("Y")) B.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], U(sx, sz), c);
  if (faces.includes("y")) B.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], U(sx, sz), c);
  if (faces.includes("Z")) B.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], U(sx, sy), c);
  if (faces.includes("z")) B.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], U(sx, sy), c);
  if (faces.includes("X")) B.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], U(sz, sy), c);
  if (faces.includes("x")) B.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], U(sz, sy), c); }
function cyl(B, cx, cz, r, y0, y1, seg, c, cap = true, r1 = r) { for (let i = 0; i < seg; i++) { const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2; const p = (a, rr, y) => [cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr]; const n0 = [Math.cos(a0), (r - r1) / (y1 - y0), Math.sin(a0)];
  B.quad(p(a1, r, y0), p(a0, r, y0), p(a0, r1, y1), p(a1, r1, y1), norm([Math.cos((a0 + a1) / 2), (r - r1) / (y1 - y0), Math.sin((a0 + a1) / 2)]), [[(i + 1) / seg * 4, 0], [i / seg * 4, 0], [i / seg * 4, 1], [(i + 1) / seg * 4, 1]], c);
  if (cap && r1 > 0) B.tri([cx, y1, cz], p(a1, r1, y1), p(a0, r1, y1), [0, 1, 0], [[.5, .5], [.5 + Math.cos(a1) * .5, .5 + Math.sin(a1) * .5], [.5 + Math.cos(a0) * .5, .5 + Math.sin(a0) * .5]], c); } }
function disk(B, cx, cz, rx, rz, y, seg, c, uvMode = "unit", us = 4) { for (let i = 0; i < seg; i++) { const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2; const p = (a) => [cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz];
  const uv = uvMode === "unit" ? (a) => [.5 + Math.cos(a) * .5, .5 + Math.sin(a) * .5] : (a) => [(cx + Math.cos(a) * rx) / us, (cz + Math.sin(a) * rz) / us];
  B.tri([cx, y, cz], p(a1), p(a0), [0, 1, 0], [uvMode === "unit" ? [.5, .5] : [cx / us, cz / us], uv(a1), uv(a0)], c); } }
function sphere(B, cx, cy, cz, r, c, seg = 10, sy = 1) { for (let i = 0; i < seg; i++) for (let j = 0; j < seg; j++) { const t0 = i / seg * Math.PI, t1 = (i + 1) / seg * Math.PI, p0 = j / seg * Math.PI * 2, p1 = (j + 1) / seg * Math.PI * 2;
  const P = (t, p) => [cx + Math.sin(t) * Math.cos(p) * r, cy + Math.cos(t) * r * sy, cz + Math.sin(t) * Math.sin(p) * r], N = (t, p) => [Math.sin(t) * Math.cos(p), Math.cos(t), Math.sin(t) * Math.sin(p)];
  const b = B.v.length / 11; for (const [t, p] of [[t0, p0], [t0, p1], [t1, p1], [t1, p0]]) { const q = P(t, p), n = N(t, p); B.v.push(q[0], q[1], q[2], n[0], n[1], n[2], p / Math.PI, t / Math.PI * 2, c[0], c[1], c[2]); } B.i.push(b, b + 2, b + 1, b, b + 3, b + 2); } }

// ---------------------------------------------------------------- Family Park layout (meters; x east, z south; 120 x 80 m per the map overview)
const COL = []; // collision AABBs {x0,x1,z0,z1,h}
const B = { turf: new Batch(TEX.turf, { rough: .85, bump: .012, macro: 1, spec: .2 }), rubberO: new Batch(TEX.rubberO, { rough: .8, bump: .006, macro: 1, spec: .25 }), rubberP: new Batch(TEX.rubberP, { rough: .8, bump: .006, macro: 1, spec: .25 }), rubberR: new Batch(TEX.rubberR, { rough: .8, bump: .006, macro: 1, spec: .25 }),
  pavers: new Batch(TEX.pavers, { rough: .7, bump: .02, macro: 1, spec: .35 }), concrete: new Batch(TEX.concrete, { rough: .75, bump: .008, macro: 1, spec: .3 }), grass: new Batch(TEX.grass, { rough: .9, bump: .015, macro: 1, spec: .15 }),
  wall: new Batch(TEX.wall, { spec: .3, rough: .42, bump: .006 }), white: new Batch(TEX.white, { spec: .6, rough: .4 }), crate: new Batch(TEX.crate, { spec: .2, rough: .75, bump: .01 }), metal: new Batch(TEX.metal, { spec: 1, rough: .3 }), leaf: new Batch(TEX.leaf, { spec: .15, rough: .8, bump: .05 }), bark: new Batch(TEX.bark, { rough: .9, bump: .02 }),
  spawnA: new Batch(TEX.spawnA, { emit: [.04, .09, .18], rough: .5, spec: .4 }), spawnB: new Batch(TEX.spawnB, { emit: [.18, .04, .1], rough: .5, spec: .4 }), center: new Batch(TEX.center, { rough: .6, spec: .3 }), cross: new Batch(TEX.cross, { emit: [.0, .3, .08], rough: .3, spec: .6 }), star: new Batch(TEX.star, { emit: [.25, .2, 0], rough: .35, spec: .6 }),
  fence: new Batch(TEX.fence, { alpha: .35, spec: .8, rough: .35 }), neon: new Batch(TEX.white, { emit: [.15, .75, .95], spec: .8, rough: .2 }), neonP: new Batch(TEX.white, { emit: [.95, .25, .6], spec: .8, rough: .2 }), floorB: new Batch(TEX.rubberP, { rough: .8, bump: .006, macro: 1, spec: .25 }), floorBlue: new Batch(TEX.rubberBlue, { rough: .8, bump: .006, macro: 1, spec: .25 }), floorPink: new Batch(TEX.rubberPink, { rough: .8, bump: .006, macro: 1, spec: .25 }) };
TEX.glass = canvasTex(256, (x, s) => { x.fillStyle = "rgba(150,225,255,0.45)"; x.fillRect(0, 0, s, s); x.strokeStyle = "rgba(225,248,255,0.95)"; x.lineWidth = 12; x.strokeRect(6, 6, s - 12, s - 12); x.fillStyle = "rgba(255,255,255,0.55)"; x.beginPath(); x.moveTo(s * .15, s * .85); x.lineTo(s * .32, s * .85); x.lineTo(s * .78, s * .15); x.lineTo(s * .61, s * .15); x.fill(); }, false);
B.gate = new Batch(TEX.white, { emit: [.42, .42, .42], spec: .45, rough: .45 }); B.gold = new Batch(TEX.white, { emit: [.5, .42, .12], spec: 1, rough: .25 }); B.glass = new Batch(TEX.glass, { alpha: .12, spec: 1, rough: .1 }); B.padG = new Batch(TEX.white, { emit: [.15, .75, .3], spec: .6, rough: .3 });
const PINKP = hexc("#d9488f"), PINKL = hexc("#f27ab4"), SALMON = hexc("#ff7a58"), PURPLE = hexc("#6c3fc4"), TRIM = hexc("#ffc531"), CAP = hexc("#6e40cf"), CYAN = hexc("#3fd0e8"), PINK = hexc("#ff5fa8"), DARK = hexc("#4a3a6a");
function quadA(B, p0, p1, p2, p3, n, uv, c) { const f = cross(sub(p1, p0), sub(p2, p0)); if (dot(f, n) < 0) B.quad(p3, p2, p1, p0, n, [uv[3], uv[2], uv[1], uv[0]], c); else B.quad(p0, p1, p2, p3, n, uv, c); }
function triA(B, p0, p1, p2, n, uv, c) { const f = cross(sub(p1, p0), sub(p2, p0)); if (dot(f, n) < 0) B.tri(p2, p1, p0, n, [uv[2], uv[1], uv[0]], c); else B.tri(p0, p1, p2, n, uv, c); }
function hcap(B, cx, cz, y, sx, sz, c, ry = .26, seg = 10) { const alongX = sx >= sz, L = alongX ? sx : sz, R = (alongX ? sz : sx) / 2;
  const P = (a, e) => { const ac = Math.cos(a) * R, up = Math.sin(a) * ry, al = e * L / 2; return alongX ? [cx + al, y + up, cz + ac] : [cx + ac, y + up, cz + al]; };
  const N = (a) => { const v = norm([0, Math.sin(a) / ry, Math.cos(a) / R]); return alongX ? v : [v[2], v[1], v[0]]; };
  for (let i = 0; i < seg; i++) { const a0 = i / seg * Math.PI, a1 = (i + 1) / seg * Math.PI; quadA(B, P(a0, -1), P(a0, 1), P(a1, 1), P(a1, -1), N((a0 + a1) / 2), [[0, 0], [L, 0], [L, .3], [0, .3]], c);
    for (const e of [-1, 1]) triA(B, alongX ? [cx + e * L / 2, y, cz] : [cx, y, cz + e * L / 2], P(a0, e), P(a1, e), alongX ? [e, 0, 0] : [0, 0, e], [[.5, .5], [0, 0], [1, 0]], c); } }
function tube(B, p0, p1, r, seg, c) { const a = norm(sub(p1, p0)); const u = norm(cross(a, Math.abs(a[1]) < .9 ? [0, 1, 0] : [1, 0, 0])), v = cross(a, u);
  for (let i = 0; i < seg; i++) { const t0 = i / seg * Math.PI * 2, t1 = (i + 1) / seg * Math.PI * 2; const o = (t) => add(mul(u, Math.cos(t) * r), mul(v, Math.sin(t) * r));
    quadA(B, add(p0, o(t0)), add(p0, o(t1)), add(p1, o(t1)), add(p1, o(t0)), norm(o((t0 + t1) / 2)), [[0, 0], [1, 0], [1, 1], [0, 1]], c); } }
function arch(x, z, alongX, half, hgt, c) { hgt = Math.max(hgt, 3.6); c = SALMON; const dir = alongX ? [1, 0] : [0, 1];
  for (const e of [-1, 1]) { const p = alongX ? [x + e * half, z] : [x, z + e * half]; obox(B.gate, p, dir, 0, hgt, .8, .8, c); obox(B.white, p, dir, 0, .22, .92, .92, DARK); COL.push({ x0: p[0] - .4, x1: p[0] + .4, z0: p[1] - .4, z1: p[1] + .4, h: hgt }); }
  obox(B.gate, [x, z], dir, hgt - .02, hgt + .78, half * 2 + .8, .8, c); obox(B.gate, [x, z], dir, hgt + .78, hgt + .84, half * 2 + .9, .9, hexc("#f7a184"));
  for (const sg of [-1, 1]) { const o = alongX ? [x, z + sg * .41] : [x + sg * .41, z]; obox(B.gate, o, dir, hgt + .2, hgt + .3, half * 2 - .2, .02, hexc("#ffd3b8")); } }
function fenceRun(x0, z0, x1, z1, h = 3.2) { const L = Math.hypot(x1 - x0, z1 - z0), d = [(x1 - x0) / L, 0, (z1 - z0) / L], n = [-d[2], 0, d[0]];
  const uv = [[0, 0], [L / .5, 0], [L / .5, h / .5], [0, h / .5]]; for (const sgn of [1, -1]) quadA(B.fence, [x0, 0, z0], [x1, 0, z1], [x1, h, z1], [x0, h, z0], mul(n, sgn), uv, [1, 1, 1]);
  const k = Math.ceil(L / 3.5); for (let i = 0; i <= k; i++) { const t = i / k; cyl(B.metal, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, .05, 0, h + .05, 8, [.75, .78, .8]); } tube(B.metal, [x0, h, z0], [x1, h, z1], .035, 6, [.75, .78, .8]); }
const TREES = [];
function wall(x0, z0, x1, z1, h = 1.3, t = .9, kind = "low") { // axis-aligned segment
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, sx = Math.max(Math.abs(x1 - x0), t), sz = Math.max(Math.abs(z1 - z0), t);
  box(B.wall, cx, 0, cz, sx, h, sz, [1, 1, 1], 2);
  hcap(B.white, cx, cz, h, sx + .08, sz + .08, CAP);                       // rounded-cap stand-in
  box(B.white, cx, h * .55, cz, sx + .06, .16, sz + .06, TRIM, 1, "xXzZ");       // yellow trim band
  box(B.white, cx, 0, cz, sx + .1, .12, sz + .1, DARK, 1, "xXzZY");             // kick plate
  COL.push({ x0: cx - sx / 2, x1: cx + sx / 2, z0: cz - sz / 2, z1: cz + sz / 2, h });
}
function crate(x, z, s = 1.2, stack = 1, rot = 0) { for (let k = 0; k < stack; k++) box(B.crate, x + (k ? .06 : 0), k * s, z, s, s, s, [1, 1, 1], s); COL.push({ x0: x - s / 2, x1: x + s / 2, z0: z - s / 2, z1: z + s / 2, h: s * stack }); }
function barrel(x, z, c = CYAN) { cyl(B.white, x, z, .45, 0, 1.1, 18, c); cyl(B.metal, x, z, .47, .3, .38, 18, [1, 1, 1], false); cyl(B.metal, x, z, .47, .78, .86, 18, [1, 1, 1], false); COL.push({ x0: x - .45, x1: x + .45, z0: z - .45, z1: z + .45, h: 1.1 }); }
function pillar(x, z, c = CYAN) { cyl(B.white, x, z, .5, 0, 2.6, 20, c); cyl(B.white, x, z, .62, 2.6, 2.85, 20, TRIM); cyl(B.white, x, z, .62, 0, .25, 20, DARK); COL.push({ x0: x - .5, x1: x + .5, z0: z - .5, z1: z + .5, h: 2.85 }); }
function tree(x, z, s = 1) { TREES.push([x, z, s]); cyl(B.bark, x, z, .3 * s, 0, 3.4 * s, 9, [1, 1, 1], false, .17 * s); const k = 11 + Math.floor(rnd() * 5); for (let i = 0; i < k; i++) { const a = rnd() * 6.283, rr = rnd() * 1.8 * s, yy = 3 + rnd() * 2.8, sh = .62 + .45 * (yy - 3) / 2.8; const gc = [(.78 + rnd() * .3) * sh, (.82 + rnd() * .25) * sh, (.7 + rnd() * .3) * sh]; sphere(B.leaf, x + Math.cos(a) * rr, yy * s, z + Math.sin(a) * rr, (1.05 + rnd() * .75) * s, gc, 8, .82); } }
function bush(x, z, s = 1) { for (let k = 0; k < 3; k++) sphere(B.leaf, x + (rnd() - .5) * s, .5 * s, z + (rnd() - .5) * s, .7 * s, [1, 1, 1], 8, .75); }
function planter(x, z, w, d) { const t = .45, h = .62; for (const [cx, cz, sx, sz] of [[x, z - d / 2 + t / 2, w, t], [x, z + d / 2 - t / 2, w, t], [x - w / 2 + t / 2, z, t, d - 2 * t], [x + w / 2 - t / 2, z, t, d - 2 * t]]) { box(B.wall, cx, 0, cz, sx, h, sz, PURPLE, 2); box(B.white, cx, h, cz, sx + .06, .1, sz + .06, TRIM); }
  box(B.bark, x, 0, z, w - 2 * t, .5, d - 2 * t, [.55, .42, .32], 2); const n = Math.max(3, Math.round(w * d / 2.2)); for (let i = 0; i < n; i++) { const bx = x + (rnd() - .5) * (w - 1.6), bz = z + (rnd() - .5) * (d - 1.6), bs = .9 + rnd() * .5; for (let k = 0; k < 3; k++) sphere(B.leaf, bx + (rnd() - .5) * .8, .5 + .45 * bs, bz + (rnd() - .5) * .8, .62 * bs, [.85 + rnd() * .2, .95 + rnd() * .15, .8 + rnd() * .2], 9, .85); }
  COL.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h: 1.4 }); }
function lamp(x, z) { cyl(B.metal, x, z, .16, 0, 9.5, 10, [.42, .45, .5], true, .09); box(B.white, x, 9.5, z, 1.6, .3, .8, [.22, .24, .28]); box(B.white, x, 9.42, z, 1.4, .08, .6, [1, 1, 1]); TREES.push([x, z, .25]); }


// ---------------- organic padded walls (swept rounded profile along Catmull-Rom paths), floors as rounded shapes
const WALLDEC = [];
function smoothPath(pts, closed, step = .7) { const out = [], n = pts.length, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) { const p0 = pts[closed ? (i - 1 + n) % n : Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[closed ? (i + 2) % n : Math.min(i + 2, n - 1)];
    const k = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let j = 0; j < k; j++) { const t = j / k, t2 = t * t, t3 = t2 * t; out.push([0, 1].map(c => .5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3))); } }
  if (closed) out.push(out[0]); else out.push(pts[n - 1]); return out; }
function padWall(pts, { closed = false, H = 1.45, T = 2.8, col = PURPLE, cap = CAP, stripe = TRIM, neon = "neon", lights = false, posts = true, post = PINKP, panels = true } = {}) {
  const P = smoothPath(pts, closed), N = P.length, R = T / 2;
  const nrm = (i) => { const a = P[Math.max(i - 1, 0)], b = P[Math.min(i + 1, N - 1)]; const d = norm([b[0] - a[0], 0, b[1] - a[1]]); return [-d[2], d[0]]; };
  const lip = Math.min(.1, T * .05), rr = Math.min(.24, H * .17), Rl = R + lip; const segL = [[-R, 0, -R, .16, [-1, 0], DARK], [-R, .16, -R, H * .66, [-1, 0], col], [-R, H * .66, -R, H * .8, [-1, 0], stripe], [-R, H * .8, -Rl, H * .85, [-.5, -.86], col], [-Rl, H * .85, -Rl, H - rr, [-1, 0], cap]];
  for (let k = 0; k < 4; k++) { const a0 = Math.PI - k / 4 * Math.PI / 2, a1 = Math.PI - (k + 1) / 4 * Math.PI / 2, am = (a0 + a1) / 2; segL.push([-Rl + rr + Math.cos(a0) * rr, H - rr + Math.sin(a0) * rr, -Rl + rr + Math.cos(a1) * rr, H - rr + Math.sin(a1) * rr, [Math.cos(am), Math.sin(am)], cap]); }
  const segsP = [...segL, [-Rl + rr, H, Rl - rr, H, [0, 1], cap], ...segL.slice().reverse().map(([o0, y0, o1, y1, n, c]) => [-o1, y1, -o0, y0, [-n[0], n[1]], c])];
  let dist = 0; const nn = []; for (let i = 0; i < N; i++) nn.push(nrm(i));
  for (let i = 0; i < N - 1; i++) { const a = P[i], b = P[i + 1], na = nn[i], nb = nn[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-4) continue; const nm = norm([na[0] + nb[0], 0, na[1] + nb[1]]);
    for (const [o0, y0, o1, y1, pn, c] of segsP) { const n3 = norm([nm[0] * pn[0], pn[1], nm[2] * pn[0]]);
      quadA(B.wall, [a[0] + na[0] * o0, y0, a[1] + na[1] * o0], [b[0] + nb[0] * o0, y0, b[1] + nb[1] * o0], [b[0] + nb[0] * o1, y1, b[1] + nb[1] * o1], [a[0] + na[0] * o1, y1, a[1] + na[1] * o1], n3, [[dist / 2, y0 / 2], [(dist + L) / 2, y0 / 2], [(dist + L) / 2, y1 / 2], [dist / 2, y1 / 2]], c); }
    if (lights && i % 9 < 2) for (const sg of [-1, 1]) { const o = sg * (R + .012), y0 = H * .66, y1 = H * .72; quadA(B[neon], [a[0] + na[0] * o, y0, a[1] + na[1] * o], [b[0] + nb[0] * o, y0, b[1] + nb[1] * o], [b[0] + nb[0] * o, y1, b[1] + nb[1] * o], [a[0] + na[0] * o, y1, a[1] + na[1] * o], [nm[0] * sg, 0, nm[2] * sg], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); }
    for (const sg of [-1, 1]) { const w = .95, Y = .085, o0 = sg * R, o1 = sg * (R + w); WALLDEC.push([[a[0] + na[0] * o0, Y, a[1] + na[1] * o0], [b[0] + nb[0] * o0, Y, b[1] + nb[1] * o0], [b[0] + nb[0] * o1, Y, b[1] + nb[1] * o1], [a[0] + na[0] * o1, Y, a[1] + na[1] * o1], [0, 1, 0], [[.5, 0], [.5, 0], [.5, 1], [.5, 1]], [1, 1, 1]]); }
    dist += L; }
  if (!closed) for (const [e, ne] of [[P[0], nn[0]], [P[N - 1], nn[N - 1]]]) { const ctr = [e[0], H * .5, e[1]], d = [ne[1], 0, -ne[0]], sgn = e === P[0] ? -1 : 1; for (const [o0, y0, o1, y1] of segsP) triA(B.wall, ctr, [e[0] + ne[0] * o0, y0, e[1] + ne[1] * o0], [e[0] + ne[0] * o1, y1, e[1] + ne[1] * o1], mul(d, -sgn), [[.5, .5], [0, 0], [1, 0]], col); }
  const cum = [0]; for (let i = 1; i < N; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); const TL = cum[N - 1];
  const at = (d) => { let i = 1; while (i < N - 1 && cum[i] < d) i++; const t = Math.min(1, Math.max(0, (d - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]))); const a = P[i - 1], b = P[i]; const dir = norm([b[0] - a[0], 0, b[1] - a[1]]); return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], [dir[0], dir[2]]]; };
  const SP = 4.2, np = Math.max(1, Math.round(TL / SP)), sp = TL / np, pd = []; for (let k = closed ? 0 : (TL > 2.5 ? 0 : 1); k <= (closed ? np - 1 : np); k++) pd.push(k * sp);
  if (posts) for (const d of pd) { const [p, dir] = at(d); obox(B.white, p, dir, 0, H + .08, .5, T + .3, post); obox(B.white, p, dir, H + .08, H + .14, .58, T + .36, PINKL);
    obox(B.white, p, dir, H * .4, H * .62, .3, T + .38, hexc("#5d6470")); obox(B.white, p, dir, H * .47, H * .55, .12, T + .41, hexc("#c9d2de")); COL.push({ x0: p[0] - R - .15, x1: p[0] + R + .15, z0: p[1] - R - .15, z1: p[1] + R + .15, h: H, nodec: true , perim: closed}); }
  if (panels && TL > 2) for (let k = 0; k < pd.length - 1 || (closed && k < pd.length); k++) { const d0 = pd[k] + .7, d1 = (k + 1 < pd.length ? pd[k + 1] : TL) - .7; if (d1 - d0 < .8) continue;
    for (const sg of [-1, 1]) { const off = sg * (R + .014), Y0 = H * .2, Y1 = H * .56, w = .07;
      const hl = (y0, y1) => { const n = Math.max(2, Math.ceil((d1 - d0) / .7)); for (let j = 0; j < n; j++) { const [pa, da] = at(d0 + (d1 - d0) * j / n), [pb, db] = at(d0 + (d1 - d0) * (j + 1) / n); const na = [-da[1], da[0]], nb = [-db[1], db[0]];
        quadA(B.white, [pa[0] + na[0] * off, y0, pa[1] + na[1] * off], [pb[0] + nb[0] * off, y0, pb[1] + nb[1] * off], [pb[0] + nb[0] * off, y1, pb[1] + nb[1] * off], [pa[0] + na[0] * off, y1, pa[1] + na[1] * off], [na[0] * sg, 0, na[1] * sg], [[0, 0], [1, 0], [1, 1], [0, 1]], TRIM); } };
      hl(Y0, Y0 + w); hl(Y1 - w, Y1);
      for (const d of [d0, d1]) { const [p, dd] = at(d), nn2 = [-dd[1], dd[0]]; const a = [p[0] - dd[0] * .035 + nn2[0] * off, p[1] - dd[1] * .035 + nn2[1] * off], b = [p[0] + dd[0] * .035 + nn2[0] * off, p[1] + dd[1] * .035 + nn2[1] * off];
        quadA(B.white, [a[0], Y0, a[1]], [b[0], Y0, b[1]], [b[0], Y1, b[1]], [a[0], Y1, a[1]], [nn2[0] * sg, 0, nn2[1] * sg], [[0, 0], [1, 0], [1, 1], [0, 1]], TRIM); } } }
  for (let i = 0; i < N; i += 1) COL.push({ x0: P[i][0] - R, x1: P[i][0] + R, z0: P[i][1] - R, z1: P[i][1] + R, h: H, nodec: true, perim: closed, wall: true }); }
function obox(Bt, p, dir, y0, y1, la, lc, c) { const a = [dir[0] * la / 2, dir[1] * la / 2], n = [-dir[1] * lc / 2, dir[0] * lc / 2];
  const V = (sa, sn, y) => [p[0] + a[0] * sa + n[0] * sn, y, p[1] + a[1] * sa + n[1] * sn];
  for (const [sa, sn, nv] of [[1, 0, [dir[0], 0, dir[1]]], [-1, 0, [-dir[0], 0, -dir[1]]], [0, 1, [-dir[1], 0, dir[0]]], [0, -1, [dir[1], 0, -dir[0]]]]) {
    const q = sa ? [V(sa, -1, y0), V(sa, 1, y0), V(sa, 1, y1), V(sa, -1, y1)] : [V(-1, sn, y0), V(1, sn, y0), V(1, sn, y1), V(-1, sn, y1)];
    quadA(Bt, q[0], q[1], q[2], q[3], nv, [[0, 0], [1, 0], [1, 1], [0, 1]], c); }
  quadA(Bt, V(-1, -1, y1), V(1, -1, y1), V(1, 1, y1), V(-1, 1, y1), [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], c); }
function arc(cx, cz, rx, rz, a0, a1, n = 8) { const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]); } return o; }
function rrPoly(x0, z0, x1, z1, r, n = 6) { const o = []; for (const [cx, cz, a] of [[x1 - r, z0 + r, -Math.PI / 2], [x1 - r, z1 - r, 0], [x0 + r, z1 - r, Math.PI / 2], [x0 + r, z0 + r, Math.PI]]) for (let i = 0; i <= n; i++) { const t = a + i / n * Math.PI / 2; o.push([cx + Math.cos(t) * r, cz + Math.sin(t) * r]); } return o; }
function floorPoly(Bt, poly, y, us = 4, c = [1, 1, 1]) { let cx = 0, cz = 0; for (const p of poly) { cx += p[0]; cz += p[1]; } cx /= poly.length; cz /= poly.length;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; triA(Bt, [cx, y, cz], [a[0], y, a[1]], [b[0], y, b[1]], [0, 1, 0], [[cx / us, cz / us], [a[0] / us, a[1] / us], [b[0] / us, b[1] / us]], c); } }
function curb(poly, y, c) { for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const d = norm([b[0] - a[0], 0, b[1] - a[1]]); quadA(B.white, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], y, b[1]], [a[0], y, a[1]], [d[2], 0, -d[0]], [[0, 0], [1, 0], [1, 1], [0, 1]], c); } }
function pedestal(x, z) { cyl(B.white, x, z, 3.1, 0, .45, 40, hexc("#5b4bb0")); cyl(B.white, x, z, 2.5, .45, .6, 40, hexc("#3fb6e8")); cyl(B.white, x, z, 1.4, .6, 1.25, 28, hexc("#7a62d0")); disk(B.star, x, z, 1.2, 1.2, 1.26, 28, [1, 1, 1]); COL.push({ x0: x - 2.6, x1: x + 2.6, z0: z - 2.6, z1: z + 2.6, h: .6 }); }
function chevron(x, z, dir, c) { for (const sg of [-1, 1]) quadA(B.white, [x, .08, z], [x - dir * .55, .08, z], [x - dir * .55 - dir * 1.1, .08, z + sg * 1.4], [x - dir * 1.1, .08, z + sg * 1.4], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], c); }
function glassPanel(x0, z0, x1, z1, h) { const L = Math.hypot(x1 - x0, z1 - z0), d = [(x1 - x0) / L, (z1 - z0) / L], n = [-d[1], 0, d[0]], FR = hexc("#2f86d8");
  quadA(B.glass, [x0, .25, z0], [x1, .25, z1], [x1, h, z1], [x0, h, z0], n, [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
  for (const [px, pz] of [[x0, z0], [x1, z1]]) obox(B.white, [px, pz], d, 0, h + .08, .22, .34, FR);
  obox(B.white, [(x0 + x1) / 2, (z0 + z1) / 2], d, 0, .25, L, .3, FR); obox(B.white, [(x0 + x1) / 2, (z0 + z1) / 2], d, h, h + .1, L + .1, .3, hexc("#62b8f2"));
  COL.push({ x0: Math.min(x0, x1) - .2, x1: Math.max(x0, x1) + .2, z0: Math.min(z0, z1) - .2, z1: Math.max(z0, z1) + .2, h }); }
function starPed(x, z) { cyl(B.white, x, z, 1.0, 0, .3, 24, hexc("#3b2a74")); cyl(B.gold, x, z, .72, .3, .42, 20, TRIM); cyl(B.white, x, z, .62, .42, 1.6, 20, hexc("#7a4fd0"), true, .5); cyl(B.gold, x, z, .66, 1.6, 1.74, 20, TRIM);
  obox(B.neon, [x, z + .52], [1, 0], .8, 1.2, .5, .06, [1, 1, 1]);
  const cy = 2.45, P = []; for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .34 : .8; P.push([x + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  for (const zz of [z - .12, z + .12]) for (let i = 0; i < 10; i++) { const a = P[i], b = P[(i + 1) % 10]; triA(B.gold, [x, cy, zz], [a[0], a[1], zz], [b[0], b[1], zz], [0, 0, zz > z ? 1 : -1], [[.5, .5], [0, 0], [1, 0]], TRIM); }
  for (let i = 0; i < 10; i++) { const a = P[i], b = P[(i + 1) % 10]; const nn = norm([b[1] - a[1], -(b[0] - a[0]), 0]); quadA(B.gold, [a[0], a[1], z - .12], [b[0], b[1], z - .12], [b[0], b[1], z + .12], [a[0], a[1], z + .12], [-nn[0], -nn[1], 0].map((v, k) => k < 2 ? (dot([a[0] - x, a[1] - cy, 0], nn) < 0 ? -nn[k] : nn[k]) : 0), [[0, 0], [1, 0], [1, 1], [0, 1]], TRIM); }
  COL.push({ x0: x - .75, x1: x + .75, z0: z - .75, z1: z + .75, h: 1.75 }); }
function powerPad(x, z) { obox(B.white, [x, z], [1, 0], 0, .2, 2.7, 2.7, hexc("#1d7a45")); obox(B.padG, [x, z], [1, 0], .2, .24, 2.3, 2.3, [1, 1, 1]); disk(B.cross, x, z, 1.0, 1.0, .245, 28, [1, 1, 1]); }
function buildFamilyPark() {
  const WP = { col: PURPLE, cap: CAP }, WB = { col: hexc("#2f86d8"), cap: hexc("#3f9be6"), post: hexc("#d9488f") }, WK = { col: hexc("#d9488f"), cap: hexc("#e0609e"), post: hexc("#a03aa8") };
  const LOW = { H: 1.0, T: 1.6, col: hexc("#3fa9e6"), cap: hexc("#6cc8f0"), post: hexc("#2b78c8") };
  // ground: lawn outside, a concrete promenade, purple-grey stamped pavers inside the arena
  box(B.grass, 0, -.05, 0, 400, .05, 400, [1, 1, 1], 6, "Y");
  floorPoly(B.concrete, rrPoly(-71.5, -51.5, 71.5, 51.5, 12), .02, 3);
  floorPoly(B.pavers, rrPoly(-61, -42, 61, 42, 9), .04, 5);
  // zone floors from Toss_Up_Map_01.png: green turf round the centre, tan/orange W/E combat zones, purple N/S zones, team-coloured spawn patches
  floorPoly(B.turf, rrPoly(-29, -21.5, 29, 21, 9), .055, 6);
  floorPoly(B.rubberO, rrPoly(-58, -5, -31, 16.5, 5), .06, 4); floorPoly(B.rubberO, rrPoly(31, -5, 58, 16.5, 5), .06, 4);
  floorPoly(B.rubberP, rrPoly(-26, -40, 26, -25.5, 5), .06, 4); floorPoly(B.rubberP, rrPoly(-26, 25, 26, 40, 5), .06, 4);
  floorPoly(B.floorBlue, rrPoly(-55, -34, -42, -21, 6), .062, 4); floorPoly(B.floorPink, rrPoly(42, -34, 55, -21, 6), .062, 4);
  floorPoly(B.turf, arc(0, 0, 23, 17.5, 0, Math.PI * 2, 72).slice(0, 72), .065, 6);
  disk(B.spawnA, -47.5, -27.5, 3.6, 3.6, .072, 56, [1, 1, 1]); disk(B.spawnB, 47.5, -27.5, 3.6, 3.6, .072, 56, [1, 1, 1]);
  disk(B.center, 0, -2, 4.2, 4.2, .07, 48, [1, 1, 1]);
  // perimeter: one continuous thick padded wall with the outward lobes of the map
  padWall([[-50, -41], [-26, -41.5], [-12, -40.6], [0, -41.6], [12, -40.6], [26, -41.5], [50, -41], [58, -38.5], [60.6, -30], [60, -14], [61.6, 0], [60, 14], [60.6, 30], [58, 38.5], [50, 41], [26, 41.5], [12, 40.6], [0, 41.6], [-12, 40.6], [-26, 41.5], [-50, 41], [-58, 38.5], [-60.6, 30], [-60, 14], [-61.6, 0], [-60, -14], [-60.6, -30], [-58, -38.5]], { closed: true, H: 1.7, T: 3.6, ...WP });
  for (const s of [-1, 1]) {
    const M = (p) => p.map(([x, z]) => [s * x, z]), SPW = s > 0 ? WP : WB, nz = s > 0 ? "neonP" : "neon";
    // ---- spawn pocket (traced, Team B side; Team A mirrored with blue walls)
    padWall(M([[28.8, -38.6], [28.8, -32.6], [30.6, -31.4], [36, -31.4], [39, -32.4], [40.5, -35.4], [41.5, -39]]), SPW);
    arch(s * 31.5, -26, false, 3.4, 3.6);
    padWall(M([[31.5, -21.8], [31.5, -14], [33, -12], [38.6, -12], [40, -13.6], [40, -15.6], [42, -16.6], [45.4, -16.6]]), SPW);
    padWall(M([[33.6, -19.8], [38.6, -19.8], [40, -17.8]]), { ...SPW, H: 1.2, T: 1.4 });
    padWall(M([[48.6, -12.6], [50, -11.4], [50.3, -6.6], [52, -5.3], [58.8, -5.3]]), WP);
    glassPanel(s * 45.8, -15.4, s * 45.8, -10.4, 1.5);
    planter(s * 34.2, -36, 8.4, 5); planter(s * 36.2, -15.9, 4.6, 5.4); planter(s * 55, -9.1, 6.6, 5.4);
    for (let k = 0; k < 3; k++) chevron(s * (38.5 - k * 1.25), -26, -s, s > 0 ? [1, .82, .9] : [.82, .93, 1]);
    // ---- combat zone (tan floor)
    padWall(M([[29.8, -8], [30.6, -2], [30.2, 5.4]]), WP);
    padWall(M([[30.2, 8.4], [32.5, 10], [33, 15], [35, 16.8], [41.6, 16.8]]), WP);
    padWall(M([[46.5, 11.2], [45, 13], [45, 21], [43, 25], [40.4, 26]]), WB);
    padWall(M([[47.6, 11.5], [56, 11.5], [57.8, 14], [58.2, 18.4]]), WP);
    padWall(M([[30, 23.6], [40, 23.6]]), WP); arch(s * 30.3, 27.2, false, 2.6, 3.4);
    padWall(M([[30.6, 30.8], [41, 30.8], [43.5, 32.5], [44.5, 35.4], [47, 36.6], [55, 36.6], [58.4, 33.4]]), WP);
    planter(s * 53.6, 30, 7.4, 7.4);
    for (let k = 0; k < 3; k++) chevron(s * (35 + k * 1.25), 27.2, s, [1, .9, .7]);
    // ---- north zone side (traced)
    padWall(M([[9.5, -39.6], [9.5, -35], [11, -33.5], [13.6, -33]]), LOW);
    glassPanel(s * 13.2, -31.2, s * 16, -31.2, 1.3); glassPanel(s * 13.2, -32.8, s * 16, -32.8, 1.3);
    padWall(M([[28.6, -24], [18, -24], [16.4, -25.5], [12, -25.5], [10.3, -23.5], [10, -19.6]]), WP);
    // ---- south zone side (traced)
    padWall(M([[28.6, 19.6], [19, 19.6]]), WP);
    padWall(M([[18, 18.4], [18, 22.4], [16, 24], [10.6, 24], [9, 22.4], [9, 17.6]]), WB);
    padWall(M([[12, 33.2], [10, 33.6], [9.5, 35], [9.5, 39.6]]), LOW);
    glassPanel(s * 12.2, 35.6, s * 14.6, 35.6, 1.3);
    padWall(M([[30.6, 26.2], [27.4, 31], [24, 35.6], [20, 37.4], [12.6, 37.6]]), WP);
    // ---- centre blocks (low purple cover inside the ring)
    padWall(M([[17.5, -8.5], [17.5, -4.5]]), { H: 1.2, T: 1.5, ...WP }); padWall(M([[13, 5], [15.5, 8]]), { H: 1.2, T: 1.5, ...WP });
    padWall(M([[7, -13.5], [10, -12.5]]), { H: 1.1, T: 1.4, ...WB });
    for (const [x, z, a] of [[8.5, -5.5, 0], [19.5, 3.5, 1], [11, 12.5, 0], [4.5, 4.5, 1]]) padWall(M(a ? [[x, z - 1.4], [x, z + 1.4]] : [[x - 1.4, z], [x + 1.4, z]]), { H: 1.25, T: 1.6, ...WP });
    planter(s * 20.5, -30.5, 3.4, 3.4); planter(s * 26.5, -21.2, 3.2, 3); planter(s * 26.5, 21.6, 3.2, 3);
  }
  // central arena ring: four curved arcs with gates N/S, open E/W, plus inner low cover
  for (const [a0, a1] of [[-Math.PI + .2, -Math.PI / 2 - .2], [-Math.PI / 2 + .2, -.2], [.2, Math.PI / 2 - .2], [Math.PI / 2 + .2, Math.PI - .2]]) padWall(arc(0, 0, 24.5, 19, a0, a1, 10), WP);
  for (const [a0, a1] of [[-2.55, -2.05], [-1.1, -.6], [.6, 1.1], [2.05, 2.55]]) padWall(arc(0, 0, 15.5, 11.5, a0, a1, 4), LOW);
  arch(0, -19.2, true, 3.9, 3.6); arch(0, 19.2, true, 3.9, 3.6); arch(-24.5, 0, false, 3.3, 3.4); arch(24.5, 0, false, 3.3, 3.4);
  pedestal(0, 9);
  // props (per side, not mirrored one-for-one)
  const CR = [[24, -35.2, 1], [24, -32.8, 2], [24, -30.4, 1], [-24, -35, 2], [-24, -32.6, 1], [-24, -30.2, 1], [39.9, -7.6, 1], [41.6, -7.6, 2], [39.9, -5.8, 1], [41.6, -5.8, 1], [-40.2, -7.4, 2], [-41.9, -7.4, 1], [-40.2, -5.6, 1], [49.5, 3, 1], [51.2, 4.6, 2], [-50, 3.5, 2], [-48.4, 2.2, 1], [24, 24.6, 1], [24, 27, 2], [24, 29.4, 1], [-24, 24.6, 2], [-24, 27, 1], [-24, 29.4, 1],
    [49.6, 21.8, 2], [51.4, 23.4, 1], [-49.8, 22, 1], [-51.4, 23.6, 1], [-52.8, 22.2, 2], [13.5, -6.5, 1], [-12, 12, 1], [36.5, -36.8, 1]];
  for (const [x, z, n] of CR) crate(x, z, 1.5, n);
  crate(47, 28.6, 1.1, 1); crate(-46.4, 28, 1.1, 1);
  for (const [x, z, c] of [[16.4, 33.4, "#3f7fe0"], [-16.4, 33.4, "#3f7fe0"], [17.4, 34.4, "#e0559a"], [-15.4, 34.6, "#3fd0e8"], [22, 34.5, "#e2553c"], [-21.6, 34.6, "#e2553c"], [17, -26.6, "#3f7fe0"], [-17, -26.6, "#3f7fe0"], [11.5, -18.4, "#3fd0e8"], [-11.5, -18.4, "#3fd0e8"], [-38.5, -33, "#3fd0e8"], [36.6, 12.6, "#e0559a"], [-36.4, 12.4, "#3fd0e8"]]) barrel(x, z, hexc(c));
  for (const [x, z] of [[-5, -37.6], [5, 37], [-44.5, 13.2], [44.5, 13.2]]) starPed(x, z);
  // pads: green power-up stations and Toss Up orb (star) pads
  for (const [x, z] of [[0, -15.6], [-29, 12.6], [29, 12.6], [-44, -36.4], [44, -36.4]]) powerPad(x, z);
  for (const [x, z] of ORB_PADS) { cyl(B.white, x, z, 1.75, 0, .2, 32, [.27, .18, .55]); cyl(B.gold, x, z, 1.9, 0, .14, 32, TRIM); disk(B.star, x, z, 1.4, 1.4, .205, 32, [1, 1, 1]); }
  // outside: garden beds, trees, lamps, fence, castle
  for (const [x, z, w, d] of [[-30, -45, 14, 2.5], [30, -45, 14, 2.5], [-30, 45, 14, 2.5], [30, 45, 14, 2.5], [-64, -20, 2.5, 12], [64, -20, 2.5, 12], [-64, 20, 2.5, 12], [64, 20, 2.5, 12]]) { floorPoly(B.grass, rrPoly(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 1), .05, 4); curb(rrPoly(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 1), .12, [.75, .73, .7]); for (let i = 0; i < Math.round(w * d / 4); i++) bush(x + (rnd() - .5) * (w - 1), z + (rnd() - .5) * (d - 1), .8); }
  for (let i = 0; i < 64; i++) { const a = i / 64 * Math.PI * 2 + rnd() * .05, r = 1 + rnd() * .12; tree(Math.cos(a) * 80 * r, Math.sin(a) * 60 * r, 1 + rnd() * .5); }
  for (const s of [-1, 1]) for (const z of [-30, 0, 30]) lamp(s * 64.5, z);
  for (const x of [-40, -20, 0, 20, 40]) { lamp(x, -46.5); lamp(x, 46.5); }
  // hard glass boundary ~6.1 m (20 ft) beyond the outer face of the climbable perimeter wall: 4.8 m tall, framed, cannot be climbed or jumped
  { const G = rrPoly(-69.6, -49.6, 69.6, 49.6, 11, 5), n0 = COL.length; for (let i = 0; i < G.length; i++) { const a = G[i], b = G[(i + 1) % G.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.round(L / 4.2)); for (let j = 0; j < k; j++) glassPanel(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k, a[0] + (b[0] - a[0]) * (j + 1) / k, a[1] + (b[1] - a[1]) * (j + 1) / k, 4.8); }
    for (let i = n0; i < COL.length; i++) { COL[i].hard = true; COL[i].nodec = true; COL[i].h = Math.max(COL[i].h, 4.8); } }
  fenceRun(-70, -50, 70, -50); fenceRun(70, -50, 70, 50); fenceRun(70, 50, -70, 50); fenceRun(-70, 50, -70, -50);
  // castle (north-east, beyond the wall), as in the reference views
  const CX = 38, CZ = -78; box(B.wall, CX, 0, CZ, 22, 9, 10, [1, .9, .95], 3); cyl(B.wall, CX - 11, CZ, 3.2, 0, 16, 20, [1, .85, .95]); cyl(B.white, CX - 11, CZ, 3.6, 16, 22, 20, hexc("#6a4bb8"), true, 0);
  cyl(B.wall, CX + 11, CZ, 2.6, 0, 13, 20, [1, .9, .9]); cyl(B.white, CX + 11, CZ, 3, 13, 18, 20, hexc("#e0479a"), true, 0); cyl(B.wall, CX, CZ - 3, 4, 0, 24, 24, [.95, .9, 1]); cyl(B.white, CX, CZ - 3, 4.6, 24, 33, 24, hexc("#4d3a9a"), true, 0);
  for (let i = 0; i < 9; i++) box(B.white, CX - 10 + i * 2.5, 9, CZ + 5, 1.2, 1, .6, TRIM);
  for (const k in B) B[k].upload();
}
// ---------------------------------------------------------------- Two-Level Fortress (map02) — 120 x 90 m per Toss_Up_Map_02.png; main level 0 m, upper decks/towers 6 m
function solidCol(poly, h, y0 = 0) { let xmin = Infinity, xmax = -Infinity; for (const p of poly) { xmin = Math.min(xmin, p[0]); xmax = Math.max(xmax, p[0]); } const st = .8;
  for (let x = xmin; x < xmax - 1e-6; x += st) { const x1 = Math.min(x + st, xmax), xc = (x + x1) / 2; let zmin = Infinity, zmax = -Infinity;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((a[0] - xc) * (b[0] - xc) <= 0 && a[0] !== b[0]) { const t = (xc - a[0]) / (b[0] - a[0]), z = a[1] + t * (b[1] - a[1]); zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); } }
    if (zmin < zmax) COL.push({ x0: x, x1, z0: zmin, z1: zmax, h, y0, nodec: true }); } }
function railSeg(a, b, h, gaps = []) { const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]); if (L < .05) return; const u = [d[0] / L, d[1] / L], k = Math.max(1, Math.round(L / 2)), l = L / k;
  for (let j = 0; j < k; j++) { const p0 = [a[0] + d[0] * j / k, a[1] + d[1] * j / k], p1 = [a[0] + d[0] * (j + 1) / k, a[1] + d[1] * (j + 1) / k], pm = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
    if (gaps.some(g => Math.hypot(pm[0] - g[0], pm[1] - g[1]) < g[2])) continue;
    obox(B.white, p0, u, h, h + .98, .3, .3, FYEL); obox(B.white, p0, u, h + .86, h + .98, .36, .36, BPINK); obox(B.gold, p0, u, h + .98, h + 1.1, .38, .38, TRIM); obox(B.gold, pm, u, h + .92, h + 1.03, l, .17, TRIM); obox(B.white, pm, u, h, h + .15, l, .22, BPINK);
    for (let t = .3; t < l - .15; t += .3) { const q = [p0[0] + u[0] * t, p0[1] + u[1] * t]; cyl(B.white, q[0], q[1], .04, h + .15, h + .5, 6, BLAV, false, .085); cyl(B.white, q[0], q[1], .085, h + .5, h + .92, 6, BLAV, false, .04); }
    COL.push({ x0: Math.min(p0[0], p1[0]) - .12, x1: Math.max(p0[0], p1[0]) + .12, z0: Math.min(p0[1], p1[1]) - .12, z1: Math.max(p0[1], p1[1]) + .12, h: h + 1.1, y0: h - .3, nodec: true }); } }
const BLAV = hexc("#c7aef6"), BPINK = hexc("#ee86c6"), FLAV = hexc("#8d68d8"), FDOOR = hexc("#4a2f7a"), FDECK = hexc("#9b7fdc"), FYEL = hexc("#f2b632"), FYEL2 = hexc("#e39d22");
function fDeck(poly, h, gaps = []) { floorPoly(B.f5deck, poly, h, 3.5, [1, 1, 1]); let cx = 0, cz = 0; for (const p of poly) { cx += p[0]; cz += p[1]; } cx /= poly.length; cz /= poly.length;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]); let n = [d[1] / L, -d[0] / L]; const m = [(a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cz]; if (n[0] * m[0] + n[1] * m[1] < 0) n = [-n[0], -n[1]];
    quadA(B.wall, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h - .55, b[1]], [a[0], h - .55, a[1]], [n[0], 0, n[1]], [[0, 0], [L / 2, 0], [L / 2, h / 2], [0, h / 2]], FLAV);
    quadA(B.white, [a[0] + n[0] * .04, h - .6, a[1] + n[1] * .04], [b[0] + n[0] * .04, h - .6, b[1] + n[1] * .04], [b[0] + n[0] * .04, h + .02, b[1] + n[1] * .04], [a[0] + n[0] * .04, h + .02, a[1] + n[1] * .04], [n[0], 0, n[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], TRIM);
    for (let s = 2.5; s < 0; s += 5) { const p = [a[0] + d[0] / L * s + n[0] * .16, a[1] + d[1] / L * s + n[1] * .16]; obox(B.white, p, [d[0] / L, d[1] / L], 0, h - .6, .55, .32, hexc("#d77fc0")); obox(B.white, [p[0] + n[0] * .05, p[1] + n[1] * .05], [d[0] / L, d[1] / L], h * .55, h * .62, .6, .34, TRIM); }
    for (let s = 5; s < 0; s += 5) { const p = [a[0] + d[0] / L * s + n[0] * .06, a[1] + d[1] / L * s + n[1] * .06], u = [d[0] / L, d[1] / L]; obox(B.white, p, u, 0, 2.7, 1.7, .1, FDOOR); for (let i = 0; i < 6; i++) { const t0 = i / 6 * Math.PI, t1 = (i + 1) / 6 * Math.PI, q = (t) => [p[0] - u[0] * Math.cos(t) * .85 + n[0] * .02, 2.7 + Math.sin(t) * .85, p[1] - u[1] * Math.cos(t) * .85 + n[1] * .02]; triA(B.white, [p[0] + n[0] * .02, 2.7, p[1] + n[1] * .02], q(t0), q(t1), [n[0], 0, n[1]], [[0, 0], [1, 0], [1, 1]], FDOOR); } obox(B.white, [p[0] + n[0] * .04, p[1] + n[1] * .04], u, 3.55, 3.75, 2.1, .12, TRIM); }
    railSeg(a, b, h, gaps); }
  gFacade([...poly, poly[0]], 1, h, [cx, cz], 3.3); solidCol(poly, h); }
function fStairs(x, z, dir, w, h, run = .55, col = FYEL) { const n = Math.ceil(h / .3), dh = h / n, side = [-dir[1], dir[0]];
  for (let k = 1; k <= n; k++) { const c = [x + dir[0] * (k - .5) * run, z + dir[1] * (k - .5) * run], sx = dir[0] ? run : w, sz = dir[0] ? w : run;
    box(B.wall, c[0], 0, c[1], sx, k * dh - .08, sz, FLAV, 1); box(B.white, c[0], k * dh - .08, c[1], sx + .02, .08, sz + .02, k % 2 ? col : FYEL2); COL.push({ x0: c[0] - sx / 2, x1: c[0] + sx / 2, z0: c[1] - sz / 2, z1: c[1] + sz / 2, h: k * dh, nodec: true }); }
  const L = n * run; for (const sg of [-1, 1]) { const o = [side[0] * sg * (w / 2 - .1), side[1] * sg * (w / 2 - .1)]; tube(B.gold, [x + o[0], 1.0, z + o[1]], [x + o[0] + dir[0] * L, h + 1.0, z + o[1] + dir[1] * L], .07, 6, TRIM);
    for (let s = 0; s <= L; s += 2.2) obox(B.gold, [x + o[0] + dir[0] * s, z + o[1] + dir[1] * s], [dir[0], dir[1]], 0, h * s / L + 1.0, .1, .1, TRIM); } }
function fRamp(x, z, dir, w, h, len) { const n = Math.ceil(h / .22), run = len / n, dh = h / n, side = [-dir[1], dir[0]];
  for (let k = 1; k <= n; k++) { const c = [x + dir[0] * (k - .5) * run, z + dir[1] * (k - .5) * run], sx = dir[0] ? run : w, sz = dir[0] ? w : run; COL.push({ x0: c[0] - sx / 2, x1: c[0] + sx / 2, z0: c[1] - sz / 2, z1: c[1] + sz / 2, h: k * dh, nodec: true }); }
  const e = [x + dir[0] * len, z + dir[1] * len], hw = [side[0] * w / 2, side[1] * w / 2], up = norm([-dir[0] * h / len, 1, -dir[1] * h / len]);
  quadA(B.gold, [x - hw[0], .05, z - hw[1]], [x + hw[0], .05, z + hw[1]], [e[0] + hw[0], h + .02, e[1] + hw[1]], [e[0] - hw[0], h + .02, e[1] - hw[1]], up, [[0, 0], [w / 2, 0], [w / 2, len / 2], [0, len / 2]], FYEL);
  for (const sg of [-1, 1]) { const o = [side[0] * sg * w / 2, side[1] * sg * w / 2]; triA(B.wall, [x + o[0], 0, z + o[1]], [e[0] + o[0], 0, e[1] + o[1]], [e[0] + o[0], h, e[1] + o[1]], [side[0] * sg, 0, side[1] * sg], [[0, 0], [len / 2, 0], [len / 2, h / 2]], FDECK);
    quadA(B.white, [x + o[0] * 1.02, .05, z + o[1] * 1.02], [e[0] + o[0] * 1.02, h, e[1] + o[1] * 1.02], [e[0] + o[0] * 1.02, h + .35, e[1] + o[1] * 1.02], [x + o[0] * 1.02, .4, z + o[1] * 1.02], [side[0] * sg, 0, side[1] * sg], [[0, 0], [1, 0], [1, 1], [0, 1]], PINKP);
    tube(B.gold, [x + o[0], 1.0, z + o[1]], [e[0] + o[0], h + 1.0, e[1] + o[1]], .07, 6, TRIM); for (let s = 0; s <= len; s += 2.5) obox(B.gold, [x + o[0] + dir[0] * s, z + o[1] + dir[1] * s], [dir[0], dir[1]], 0, h * s / len + 1.0, .1, .1, TRIM);
    COL.push({ x0: Math.min(x, e[0]) + o[0] - .15, x1: Math.max(x, e[0]) + o[0] + .15, z0: Math.min(z, e[1]) + o[1] - .15, z1: Math.max(z, e[1]) + o[1] + .15, h: h + 1.1, y0: .9, nodec: true }); }
  for (let k = 0; k < 4; k++) { const c = [x + dir[0] * len * (k + .5) / 4, z + dir[1] * len * (k + .5) / 4]; chevronAt(c[0], h * (k + .5) / 4 + .06, c[1], dir); } }
function chevronAt(x, y, z, dir) { const side = [-dir[1], dir[0]]; for (const sg of [-1, 1]) { const tip = [x + dir[0] * .5, z + dir[1] * .5], wing = [x - dir[0] * .3 + side[0] * sg * 1.0, z - dir[1] * .3 + side[1] * sg * 1.0];
    quadA(B.white, [tip[0], y, tip[1]], [tip[0] - dir[0] * .45, y, tip[1] - dir[1] * .45], [wing[0] - dir[0] * .45, y, wing[1] - dir[1] * .45], [wing[0], y, wing[1]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); } }
function fBridge(a, b, w, h) { const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]), u = [d[0] / L, d[1] / L], n = [-u[1], u[0]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  obox(B.white, m, u, h - .5, h - .02, L, w, FDECK); obox(B.white, m, u, h - .03, h + .01, L, w - .2, hexc("#dcd6ea")); obox(B.white, m, u, h - .62, h - .5, L, w + .1, TRIM);
  for (const sg of [-1, 1]) { const o = [n[0] * sg * w / 2, n[1] * sg * w / 2];
    quadA(B.glass, [a[0] + o[0], h, a[1] + o[1]], [b[0] + o[0], h, b[1] + o[1]], [b[0] + o[0], h + 1.7, b[1] + o[1]], [a[0] + o[0], h + 1.7, a[1] + o[1]], [n[0] * sg, 0, n[1] * sg], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
    obox(B.white, [m[0] + o[0], m[1] + o[1]], u, h + 1.65, h + 1.8, L, .16, CYAN); obox(B.white, [m[0] + o[0], m[1] + o[1]], u, h, h + .14, L, .18, CYAN);
    COL.push({ x0: Math.min(a[0], b[0]) + o[0] - .15, x1: Math.max(a[0], b[0]) + o[0] + .15, z0: Math.min(a[1], b[1]) + o[1] - .15, z1: Math.max(a[1], b[1]) + o[1] + .15, h: h + 1.8, y0: h - .3, nodec: true }); }
  for (let s = 0; s <= L + .01; s += L / Math.round(L / 2.4)) { const p = [a[0] + u[0] * s, a[1] + u[1] * s]; for (let i = 0; i < 8; i++) { const q = (t) => [p[0] + n[0] * Math.cos(t) * w / 2, h + 1.7 + Math.sin(t) * w * .42, p[1] + n[1] * Math.cos(t) * w / 2]; tube(B.white, q(i / 8 * Math.PI), q((i + 1) / 8 * Math.PI), .09, 6, CYAN); }
    for (const sg of [-1, 1]) obox(B.white, [p[0] + n[0] * sg * w / 2, p[1] + n[1] * sg * w / 2], u, h, h + 1.75, .16, .16, CYAN); }
  const hw = [n[0] * w / 2, n[1] * w / 2]; solidCol([[a[0] - hw[0], a[1] - hw[1]], [b[0] - hw[0], b[1] - hw[1]], [b[0] + hw[0], b[1] + hw[1]], [a[0] + hw[0], a[1] + hw[1]]], h, h - .62); }
function fTower(x, z, r, h, gaps) { const poly = arc(x, z, r, r, 0, Math.PI * 2, 28).slice(0, 28); cyl(B.wall, x, z, r, 0, h - .55, 36, FLAV, false); cyl(B.white, x, z, r + .05, h - .6, h + .02, 36, TRIM, false); floorPoly(B.rubberP, poly, h, 4);
  for (let i = 0; i < 14; i++) { const t = i / 14 * Math.PI * 2, p = [x + Math.cos(t) * (r + .14), z + Math.sin(t) * (r + .14)]; obox(B.white, p, [-Math.sin(t), Math.cos(t)], 0, h - .6, .7, .32, PINKP); obox(B.white, [x + Math.cos(t) * (r + .2), z + Math.sin(t) * (r + .2)], [-Math.sin(t), Math.cos(t)], h * .35, h * .45, .74, .34, TRIM); }
  for (let i = 0; i < 28; i++) railSeg(poly[i], poly[(i + 1) % 28], h, gaps); solidCol(poly, h); }
function fRotunda(x, z, R, y, doors) { const n = 20;
  for (let i = 0; i < n; i++) { const t0 = i / n * Math.PI * 2, t1 = (i + 1) / n * Math.PI * 2, tm = (t0 + t1) / 2, p0 = [x + Math.cos(t0) * R, z + Math.sin(t0) * R], p1 = [x + Math.cos(t1) * R, z + Math.sin(t1) * R];
    obox(B.white, p0, [1, 0], y, y + 3.5, .2, .2, CYAN); if (doors.some(dt => Math.abs(Math.atan2(Math.sin(tm - dt), Math.cos(tm - dt))) < .36)) continue;
    quadA(B.glass, [p0[0], y, p0[1]], [p1[0], y, p1[1]], [p1[0], y + 3.4, p1[1]], [p0[0], y + 3.4, p0[1]], [Math.cos(tm), 0, Math.sin(tm)], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
    COL.push({ x0: Math.min(p0[0], p1[0]) - .12, x1: Math.max(p0[0], p1[0]) + .12, z0: Math.min(p0[1], p1[1]) - .12, z1: Math.max(p0[1], p1[1]) + .12, h: y + 3.5, y0: y - .3, nodec: true }); }
  cyl(B.white, x, z, R + .6, y + 3.45, y + 4.05, 32, hexc("#c9ccd6")); cyl(B.white, x, z, R + .65, y + 3.45, y + 3.7, 32, TRIM, false); cyl(B.white, x, z, R * .55, y + 4.05, y + 4.5, 24, hexc("#aeb3c0"), true, R * .4); }
function fDome(x, z, y, r, ph = 3, pillars = 8) { for (let i = 0; i < pillars; i++) { const t = i / pillars * Math.PI * 2 + .2, px = x + Math.cos(t) * r * .86, pz = z + Math.sin(t) * r * .86; cyl(B.white, px, pz, .26, y, y + ph, 10, hexc("#f4eefc")); cyl(B.gold, px, pz, .34, y + ph - .3, y + ph, 10, TRIM); COL.push({ x0: px - .3, x1: px + .3, z0: pz - .3, z1: pz + .3, h: y + ph, y0: y - .3, nodec: true }); }
  cyl(B.white, x, z, r, y + ph, y + ph + .6, 32, hexc("#7d4fd0")); cyl(B.white, x, z, r + .08, y + ph + .42, y + ph + .62, 32, TRIM, false);
  cyl(B.white, x, z, r + .32, y + ph + .5, y + ph + .66, 32, BPINK, false, r + .05); const LA = 9, LO = 24, y1 = y + ph + .6; for (let i = 0; i < LA; i++) for (let j = 0; j < LO; j++) { const a0 = i / LA * Math.PI / 2, a1 = (i + 1) / LA * Math.PI / 2, b0 = j / LO * Math.PI * 2, b1 = (j + 1) / LO * Math.PI * 2;
    const P = (a, b) => [x + Math.cos(a) * Math.cos(b) * r, y1 + Math.sin(a) * r * .85, z + Math.cos(a) * Math.sin(b) * r], am = (a0 + a1) / 2, bm = (b0 + b1) / 2;
    quadA(B.white, P(a0, b0), P(a0, b1), P(a1, b1), P(a1, b0), norm([Math.cos(am) * Math.cos(bm), Math.sin(am) * 1.1, Math.cos(am) * Math.sin(bm)]), [[0, 0], [1, 0], [1, 1], [0, 1]], j % 2 ? FYEL : hexc("#7d4fd0")); }
  for (let j = 0; j < LO; j += 2) { const b = j / LO * Math.PI * 2; for (let i = 0; i < LA - 1; i++) { const P = (a) => [x + Math.cos(a) * Math.cos(b) * (r + .04), y1 + Math.sin(a) * (r + .04) * .85, z + Math.cos(a) * Math.sin(b) * (r + .04)]; tube(B.gold, P(i / LA * Math.PI / 2), P((i + 1) / LA * Math.PI / 2), .05, 4, TRIM); } }
  const yt = y1 + r * .85; cyl(B.white, x, z, r * .2, yt - .1, yt + r * .22, 12, hexc("#f4eefc")); cyl(B.gold, x, z, r * .24, yt + r * .22, yt + r * .27, 12, TRIM); cyl(B.white, x, z, r * .24, yt + r * .27, yt + r * .42, 12, hexc("#7d4fd0"), true, .05);
  for (let i = 0; i < 8; i++) { const t = i / 8 * Math.PI * 2; obox(B.white, [x + Math.cos(t) * (r * .99 + .02), z + Math.sin(t) * (r * .99 + .02)], [-Math.sin(t), Math.cos(t)], y + ph + .1, y + ph + .38, r * .22, .04, CYAN); }
  cyl(B.gold, x, z, .07, yt + r * .4, yt + r * .4 + .8, 6, TRIM); sphere(B.gold, x, yt + r * .4 + .85, z, .26, TRIM, 8); }
function fTurret(x, z, r, h, body = hexc("#d98cc6")) { cyl(B.wall, x, z, r, 0, h, 24, body); cyl(B.white, x, z, r + .08, h * .45, h * .5, 24, TRIM, false); cyl(B.white, x, z, r + .1, h - .3, h + .1, 24, TRIM, false);
  for (let i = 0; i < 6; i++) { const t = i / 6 * Math.PI * 2 + .3, p = [x + Math.cos(t) * (r + .02), z + Math.sin(t) * (r + .02)]; obox(B.white, p, [-Math.sin(t), Math.cos(t)], h * .62, h * .62 + 1.1, .5, .06, FDOOR); }
  fDome(x, z, h + .1, r * 1.12, .01, 0); COL.push({ x0: x - r, x1: x + r, z0: z - r, z1: z + r, h: h + .1, nodec: true }); }
function fCourt(x0, z0, x1, z1, col, tx, tz) { floorPoly(B.white, rrPoly(x0, z0, x1, z1, 1.6), .055, 4, [.95, .95, .97]); floorPoly(B.white, rrPoly(x0 + .55, z0 + .55, x1 - .55, z1 - .55, 1.2), .06, 4, col);
  disk(B.white, tx, tz, 3.4, 3.4, .066, 44, [1, 1, 1]); disk(B.white, tx, tz, 2.85, 2.85, .07, 44, col); disk(B.white, tx, tz, 2.1, 2.1, .074, 40, [1, 1, 1]); disk(B.white, tx, tz, 1.55, 1.55, .078, 36, col); disk(B.white, tx, tz, .75, .75, .082, 28, [1, 1, 1]);
  for (const [a, b] of [[[tx - 4.2, tz], [tx + 4.2, tz]], [[tx, tz - 4.2], [tx, tz + 4.2]]]) { const d = norm([b[0] - a[0], 0, b[1] - a[1]]), n = [-d[2] * .09, d[0] * .09]; quadA(B.white, [a[0] - n[0], .086, a[1] - n[1]], [b[0] - n[0], .086, b[1] - n[1]], [b[0] + n[0], .086, b[1] + n[1]], [a[0] + n[0], .086, a[1] + n[1]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); } }
function fBed(x0, z0, x1, z1) { const p = rrPoly(x0, z0, x1, z1, 1.1); floorPoly(B.grass, p, .07, 4); curb(p, .55, PURPLE); for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; obox(B.white, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], norm2([b[0] - a[0], b[1] - a[1]]), .55, .66, Math.hypot(b[0] - a[0], b[1] - a[1]) + .05, .28, TRIM); }
  const n = Math.max(2, Math.round((x1 - x0) * (z1 - z0) / 6)); for (let i = 0; i < n; i++) bush(x0 + 1 + rnd() * (x1 - x0 - 2), z0 + 1 + rnd() * (z1 - z0 - 2), .95 + rnd() * .5);
  COL.push({ x0, x1, z0, z1, h: .66 }); }
function norm2(v) { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }
function gDoor(p, u, n, hd = 2.5, wd = 1.6, col = FDOOR) { obox(B.white, p, u, 0, hd, wd, .1, col); obox(B.white, [p[0] + n[0] * .02, p[1] + n[1] * .02], u, 0, hd + wd * .5 + .12, wd + .36, .08, hexc("#e48ac8"));
  for (let i = 0; i < 6; i++) { const t0 = i / 6 * Math.PI, t1 = (i + 1) / 6 * Math.PI, q = (t, r, o) => [p[0] - u[0] * Math.cos(t) * r + n[0] * o, hd + Math.sin(t) * r, p[1] - u[1] * Math.cos(t) * r + n[1] * o];
    triA(B.white, [p[0] + n[0] * .06, hd, p[1] + n[1] * .06], q(t0, wd / 2, .06), q(t1, wd / 2, .06), [n[0], 0, n[1]], [[0, 0], [1, 0], [1, 1]], col); } }
function fillet(P, r, n = 8) { if (P.length < 3 || r <= 0) return P; const o = [P[0]];
  for (let i = 1; i < P.length - 1; i++) { const a = P[i - 1], b = P[i], c = P[i + 1], L1 = Math.hypot(b[0] - a[0], b[1] - a[1]), L2 = Math.hypot(c[0] - b[0], c[1] - b[1]), d1 = [(b[0] - a[0]) / L1, (b[1] - a[1]) / L1], d2 = [(c[0] - b[0]) / L2, (c[1] - b[1]) / L2], ang = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
    if (ang < .05 || ang > 2.9) { o.push(b); continue; } const t = Math.min(r * Math.tan(ang / 2), L1 * (i === 1 ? .9 : .5), L2 * (i === P.length - 2 ? .9 : .5)), p1 = [b[0] - d1[0] * t, b[1] - d1[1] * t], p2 = [b[0] + d2[0] * t, b[1] + d2[1] * t];
    for (let k = 0; k <= n; k++) { const u = k / n; o.push([(1 - u) * (1 - u) * p1[0] + 2 * u * (1 - u) * b[0] + u * u * p2[0], (1 - u) * (1 - u) * p1[1] + 2 * u * (1 - u) * b[1] + u * u * p2[1]]); } }
  o.push(P[P.length - 1]); return o; }
function gOffset(pts, w) { const n = pts.length, L = [], R = []; for (let i = 0; i < n; i++) { const p = pts[i], d1 = i > 0 ? norm2([p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]]) : norm2([pts[1][0] - p[0], pts[1][1] - p[1]]), d2 = i < n - 1 ? norm2([pts[i + 1][0] - p[0], pts[i + 1][1] - p[1]]) : d1;
    const n1 = [-d1[1], d1[0]], n2 = [-d2[1], d2[0]], m = norm2([n1[0] + n2[0], n1[1] + n2[1]]), k = (w / 2) / Math.max(.4, m[0] * n1[0] + m[1] * n1[1]); L.push([p[0] + m[0] * k, p[1] + m[1] * k]); R.push([p[0] - m[0] * k, p[1] - m[1] * k]); } return [L, R]; }
function gArch(p, u, n, hd, wd) { gDoor(p, u, n, hd, wd); for (const sg of [-1, 1]) { const q = [p[0] + u[0] * sg * (wd / 2 + .34) + n[0] * .1, p[1] + u[1] * sg * (wd / 2 + .34) + n[1] * .1]; obox(B.white, q, u, 0, hd + wd * .5 + .25, .34, .26, BLAV); obox(B.gold, q, u, hd + wd * .5 + .25, hd + wd * .5 + .38, .44, .32, TRIM); }
  obox(B.gold, [p[0] + n[0] * .12, p[1] + n[1] * .12], u, hd + wd * .5 + .02, hd + wd * .5 + .3, .26, .1, TRIM);
  { const R0 = wd / 2 + .14; for (let i = 0; i < 8; i++) { const t0 = i / 8 * Math.PI, t1 = (i + 1) / 8 * Math.PI, q = (t, r, o) => [p[0] - u[0] * Math.cos(t) * r + n[0] * o, hd + Math.sin(t) * r, p[1] - u[1] * Math.cos(t) * r + n[1] * o];
    tube(B.white, q(t0, R0, .12), q(t1, R0, .12), .1, 5, BPINK); tube(B.gold, q(t0, R0 + .2, .1), q(t1, R0 + .2, .1), .045, 4, TRIM); } }
  for (const sg of [-1, 1]) obox(B.gold, [p[0] + u[0] * sg * (wd / 2 + .34) + n[0] * .14, p[1] + u[1] * sg * (wd / 2 + .34) + n[1] * .14], u, hd - .05, hd + .12, .46, .34, TRIM);
  obox(B.white, [p[0] + n[0] * .22, p[1] + n[1] * .22], u, 0, .1, wd + .5, .44, BLAV); }
function gWindow(p, u, n, y0, y1, wd) { obox(B.white, [p[0] + n[0] * .02, p[1] + n[1] * .02], u, y0 - .1, y1 + wd * .5 + .1, wd + .24, .06, BPINK); obox(B.white, [p[0] + n[0] * .05, p[1] + n[1] * .05], u, y0, y1, wd, .05, CYAN);
  for (let i = 0; i < 5; i++) { const t0 = i / 5 * Math.PI, t1 = (i + 1) / 5 * Math.PI, q = (t) => [p[0] - u[0] * Math.cos(t) * wd / 2 + n[0] * .08, y1 + Math.sin(t) * wd / 2, p[1] - u[1] * Math.cos(t) * wd / 2 + n[1] * .08]; triA(B.white, [p[0] + n[0] * .08, y1, p[1] + n[1] * .08], q(t0), q(t1), [n[0], 0, n[1]], [[0, 0], [1, 0], [1, 1]], CYAN); } }
function gFacade(S, sg, h, ctr = null, step = 3.1) { const cum = [0]; for (let i = 1; i < S.length; i++) cum.push(cum[i - 1] + Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1])); const T = cum[cum.length - 1]; let k = 0;
  for (let d = step / 2 + .4; d < T - .8; d += step, k++) { let i = 1; while (i < S.length - 1 && cum[i] < d) i++; const a = S[i - 1], b = S[i], Lg = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / Lg, u = [(b[0] - a[0]) / Lg, (b[1] - a[1]) / Lg]; let n = [-u[1] * sg, u[0] * sg];
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; if (ctr && (p[0] - ctr[0]) * n[0] + (p[1] - ctr[1]) * n[1] < 0) n = [-n[0], -n[1]]; const pp = [p[0] + n[0] * .06, p[1] + n[1] * .06], kind = k % 3;
    if (kind === 0) gArch(pp, u, n, Math.min(2.3, h - 1.7), 1.45); else if (kind === 1) { gWindow(pp, u, n, h * .48, h * .66, .8); const q = [p[0] + n[0] * .38, p[1] + n[1] * .38]; obox(B.white, q, u, 0, .6, 1.5, .62, hexc("#7a56c8")); obox(B.white, q, u, .6, .68, 1.6, .7, BLAV);
      for (let j = 0; j < 3; j++) { const o = (j - 1) * .5, g = .8 + rnd() * .4; sphere(B.leaf, q[0] + u[0] * o, .9, q[1] + u[1] * o, .42 + rnd() * .12, [g * 1.1, g * 1.4, g * .7], 7, .85); } if (rnd() < .7) sphere(B.white, q[0], 1.25, q[1], .13, [1.5, .5, .85], 5); }
    else { gWindow(pp, u, n, h * .3, h * .55, .9); for (let j = 0; j < 4; j++) sphere(B.leaf, p[0] + n[0] * .25 + u[0] * (rnd() - .5) * 1.4, h - .55 - j * .32, p[1] + n[1] * .25 + u[1] * (rnd() - .5) * 1.4, .34 - j * .05, [1.0, 1.35, .7], 6, .7); }
    obox(B.white, [p[0] + n[0] * .1, p[1] + n[1] * .1], u, h - .9, h - .62, step * .98, .14, hexc("#b48ef0"));
    if (d + step / 2 < T - .8) { const e = [p[0] + u[0] * step / 2 + n[0] * .1, p[1] + u[1] * step / 2 + n[1] * .1]; obox(B.white, e, u, .2, h - .9, .36, .2, hexc("#a184e6")); obox(B.gold, e, u, h - 1.02, h - .9, .48, .28, TRIM); obox(B.white, e, u, 0, .45, .48, .3, FDOOR); } } }
// raised walkway (upper level): lavender sides with arched doors and pilasters, pink coping, purple deck, gold balustrade
function gWalk(pts, w, h, gaps = [], endGaps = [true, true], fr = 4.2) { pts = fillet(pts, fr); const [L, R] = gOffset(pts, w), n = pts.length;
  for (let i = 0; i < n - 1; i++) { const q = [L[i], L[i + 1], R[i + 1], R[i]]; floorPoly(B.rubberP, q, h, 4, [1, 1, 1]); solidCol(q, h); }
  for (const [S, sg] of [[L, 1], [R, -1]]) for (let i = 0; i < n - 1; i++) { const a = S[i], b = S[i + 1], d = [b[0] - a[0], b[1] - a[1]], Lg = Math.hypot(d[0], d[1]); if (Lg < .1) continue; const u = [d[0] / Lg, d[1] / Lg], nn = [-u[1] * sg, u[0] * sg];
    quadA(B.wall, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h - .5, b[1]], [a[0], h - .5, a[1]], [nn[0], 0, nn[1]], [[0, 0], [Lg / 2, 0], [Lg / 2, h / 2], [0, h / 2]], FLAV);
    quadA(B.white, [a[0] + nn[0] * .05, h - .55, a[1] + nn[1] * .05], [b[0] + nn[0] * .05, h - .55, b[1] + nn[1] * .05], [b[0] + nn[0] * .05, h + .02, b[1] + nn[1] * .05], [a[0] + nn[0] * .05, h + .02, a[1] + nn[1] * .05], [nn[0], 0, nn[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], hexc("#e06cb4"));
    quadA(B.white, [a[0] + nn[0] * .03, .0, a[1] + nn[1] * .03], [b[0] + nn[0] * .03, 0, b[1] + nn[1] * .03], [b[0] + nn[0] * .03, .22, b[1] + nn[1] * .03], [a[0] + nn[0] * .03, .22, a[1] + nn[1] * .03], [nn[0], 0, nn[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], hexc("#5a3d8f"));
    tube(B.white, [a[0] + nn[0] * .08, h + .02, a[1] + nn[1] * .08], [b[0] + nn[0] * .08, h + .02, b[1] + nn[1] * .08], .13, 8, hexc("#ec7cc0"));
    railSeg(a, b, h, gaps); }
  gFacade(L, 1, h); gFacade(R, -1, h);
  for (const [k, e] of [[0, 0], [n - 1, 1]]) { if (!endGaps[e]) railSeg(L[k], R[k], h); const a = L[k], b = R[k], d = norm2([pts[k][0] - pts[e ? k - 1 : 1][0], pts[k][1] - pts[e ? k - 1 : 1][1]]); const nn = e ? d : [-d[0], -d[1]];
    quadA(B.wall, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h, b[1]], [a[0], h, a[1]], [e ? nn[0] : nn[0], 0, nn[1]], [[0, 0], [w / 2, 0], [w / 2, h / 2], [0, h / 2]], FLAV); } }
function gStairsCurve(pts, w, h) { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const T = cum[cum.length - 1], n = Math.ceil(h / .3), dh = h / n;
  const at = (d) => { let i = 1; while (i < pts.length - 1 && cum[i] < d) i++; const a = pts[i - 1], b = pts[i], L = cum[i] - cum[i - 1] || 1, t = Math.min(1, Math.max(0, (d - cum[i - 1]) / L)), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u]; };
  for (let k = 0; k < n; k++) { const [p0, u0] = at(T * k / n), [p1, u1] = at(T * (k + 1) / n), n0 = [-u0[1], u0[0]], n1 = [-u1[1], u1[0]], y = h * (n - k) / n, hw = w / 2;
    const q = [[p0[0] + n0[0] * hw, p0[1] + n0[1] * hw], [p1[0] + n1[0] * hw, p1[1] + n1[1] * hw], [p1[0] - n1[0] * hw, p1[1] - n1[1] * hw], [p0[0] - n0[0] * hw, p0[1] - n0[1] * hw]];
    floorPoly(B.f5stone, q, y, 1.6, k % 2 ? [1.18, 1.06, .55] : [1.12, .99, .5]); obox(B.white, [(q[1][0] + q[2][0]) / 2, (q[1][1] + q[2][1]) / 2], n1, y - .05, y + .02, w + .02, .07, hexc("#c77d14")); solidCol(q, y);
    quadA(B.white, [q[1][0], y - dh, q[1][1]], [q[2][0], y - dh, q[2][1]], [q[2][0], y, q[2][1]], [q[1][0], y, q[1][1]], [u1[0], 0, u1[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], hexc("#d98a1c"));
    for (const [A, Bq, nn] of [[q[0], q[1], n0], [q[3], q[2], [-n0[0], -n0[1]]]]) { quadA(B.wall, [A[0], 0, A[1]], [Bq[0], 0, Bq[1]], [Bq[0], y, Bq[1]], [A[0], y, A[1]], [nn[0], 0, nn[1]], [[0, 0], [.3, 0], [.3, y / 2], [0, y / 2]], FLAV);
      quadA(B.white, [A[0] + nn[0] * .03, y - .25, A[1] + nn[1] * .03], [Bq[0] + nn[0] * .03, y - .25, Bq[1] + nn[1] * .03], [Bq[0] + nn[0] * .03, y + .05, Bq[1] + nn[1] * .03], [A[0] + nn[0] * .03, y + .05, A[1] + nn[1] * .03], [nn[0], 0, nn[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], BPINK);
      const ym = y - dh * .5, M2 = [(A[0] + Bq[0]) / 2, (A[1] + Bq[1]) / 2]; obox(B.white, M2, u0, ym, ym + .95, .07, .07, BPINK); if (k % 3 === 0) { obox(B.white, M2, u0, ym, ym + 1.0, .2, .2, BLAV); obox(B.gold, M2, u0, ym + 1.0, ym + 1.1, .26, .26, TRIM); }
      COL.push({ x0: M2[0] - .15, x1: M2[0] + .15, z0: M2[1] - .15, z1: M2[1] + .15, h: y + 1.1, y0: y - .25, nodec: true }); }
    if (k < n - 1) { const [p2, u2] = at(T * (k + 2) / n), n2 = [-u2[1], u2[0]]; for (const sgn of [1, -1]) tube(B.gold, [p0[0] + n0[0] * hw * sgn, y + .95 - dh * .5, p0[1] + n0[1] * hw * sgn], [p1[0] + n1[0] * hw * sgn, y + .95 - dh * 1.5, p1[1] + n1[1] * hw * sgn], .06, 6, TRIM); } } }
// ramp along a polyline rising linearly by distance from h0 to h1: golden deck with chevrons, lavender sides, gold rails
function gRamp(pts, h0, h1, w) { pts = fillet(pts, 4, 6); const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const T = cum[cum.length - 1], H = (s) => h0 + (h1 - h0) * s / T;
  const [L, R] = gOffset(pts, w);
  for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], Lg = cum[i + 1] - cum[i], u = norm2([b[0] - a[0], b[1] - a[1]]), nrm = [-u[1], u[0]], ya = H(cum[i]), yb = H(cum[i + 1]);
    quadA(B.f5stone, [L[i][0], ya + .03, L[i][1]], [L[i + 1][0], yb + .03, L[i + 1][1]], [R[i + 1][0], yb + .03, R[i + 1][1]], [R[i][0], ya + .03, R[i][1]], norm([-u[0] * (yb - ya) / Lg, 1, -u[1] * (yb - ya) / Lg]), [[0, cum[i] / 2.2], [0, cum[i + 1] / 2.2], [w / 2.2, cum[i + 1] / 2.2], [w / 2.2, cum[i] / 2.2]], [1.18, 1.08, .6]);
    for (const [S, sg] of [[L, 1], [R, -1]]) { const p0 = S[i], p1 = S[i + 1], nn = [nrm[0] * sg, nrm[1] * sg];
      quadA(B.wall, [p0[0], 0, p0[1]], [p1[0], 0, p1[1]], [p1[0], yb, p1[1]], [p0[0], ya, p0[1]], [nn[0], 0, nn[1]], [[0, 0], [Lg / 2, 0], [Lg / 2, Math.max(ya, yb) / 2], [0, Math.max(ya, yb) / 2]], FLAV);
      quadA(B.white, [p0[0] + nn[0] * .04, ya - .3, p0[1] + nn[1] * .04], [p1[0] + nn[0] * .04, yb - .3, p1[1] + nn[1] * .04], [p1[0] + nn[0] * .04, yb + .06, p1[1] + nn[1] * .04], [p0[0] + nn[0] * .04, ya + .06, p0[1] + nn[1] * .04], [nn[0], 0, nn[1]], [[0, 0], [1, 0], [1, 1], [0, 1]], hexc("#e06cb4"));
      tube(B.gold, [p0[0], ya + 1.0, p0[1]], [p1[0], yb + 1.0, p1[1]], .07, 6, TRIM); tube(B.gold, [p0[0], ya + .5, p0[1]], [p1[0], yb + .5, p1[1]], .04, 5, TRIM);
      for (let s = 0; s <= Lg; s += 1.0) { const t = s / Lg, p = [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t], y = ya + (yb - ya) * t; obox(B.gold, p, u, y, y + 1.02, .09, .09, TRIM);
        COL.push({ x0: p[0] - .16, x1: p[0] + .16, z0: p[1] - .16, z1: p[1] + .16, h: y + 1.1, y0: y - .2, nodec: true }); } }
    const st = Math.max(2, Math.ceil(Math.abs(yb - ya) / .2)); for (let k = 0; k < st; k++) { const s0 = k / st, s1 = (k + 1) / st, c0 = [a[0] + (b[0] - a[0]) * s0, a[1] + (b[1] - a[1]) * s0], c1 = [a[0] + (b[0] - a[0]) * s1, a[1] + (b[1] - a[1]) * s1], hw = w / 2 - .1;
      solidCol([[c0[0] + nrm[0] * hw, c0[1] + nrm[1] * hw], [c1[0] + nrm[0] * hw, c1[1] + nrm[1] * hw], [c1[0] - nrm[0] * hw, c1[1] - nrm[1] * hw], [c0[0] - nrm[0] * hw, c0[1] - nrm[1] * hw]], ya + (yb - ya) * s1); }
    if (Lg > 1.6) for (let k = 0; k < Math.max(1, Math.round(Lg / 3)); k++) { const t = (k + .5) / Math.max(1, Math.round(Lg / 3)); chevronAt(a[0] + (b[0] - a[0]) * t, ya + (yb - ya) * t + .07, a[1] + (b[1] - a[1]) * t, yb >= ya ? u : [-u[0], -u[1]]); } } }
// open catwalk: cyan deck, glass railing panels with cyan frame and gold handrail (no roof hoops)
function gCatwalk(a, b, w, h) { const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]), u = [d[0] / L, d[1] / L], n = [-u[1], u[0]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  obox(B.white, m, u, h - .55, h - .02, L, w, hexc("#5a7fd0")); obox(B.glass, m, u, h - .02, h + .02, L, w - .3, [1, 1, 1]); for (let s = 0; s <= L + .01; s += L / Math.round(L / 1.6)) tube(B.white, [a[0] + u[0] * s + n[0] * w / 2, h - 1.5, a[1] + u[1] * s + n[1] * w / 2], [a[0] + u[0] * s - n[0] * w / 2, h - 1.5, a[1] + u[1] * s - n[1] * w / 2], .05, 4, hexc("#6c4bc0")); obox(B.white, m, u, h - .7, h - .55, L, w + .1, CYAN);
  for (let s = 0; s <= L + .01; s += L / Math.round(L / 1.6)) obox(B.white, [a[0] + u[0] * s, a[1] + u[1] * s], [n[0], n[1]], h - .02, h + .02, w - .3, .1, hexc("#e8f6ff"));
  for (const sg of [-1, 1]) { const o = [n[0] * sg * w / 2, n[1] * sg * w / 2];
    { const K = Math.round(L / .8); for (let j = 0; j < K; j++) { const s0 = L * j / K, s1 = L * (j + 1) / K, P0 = [a[0] + u[0] * s0 + o[0], a[1] + u[1] * s0 + o[1]], P1 = [a[0] + u[0] * s1 + o[0], a[1] + u[1] * s1 + o[1]];
      obox(B.white, P0, u, h + .1, h + 1.02, .07, .07, BLAV); tube(B.white, [P0[0], j % 2 ? h + .12 : h + .98, P0[1]], [P1[0], j % 2 ? h + .98 : h + .12, P1[1]], .028, 4, BLAV);
      const Q0 = [P0[0] - o[0] * .02, P0[1] - o[1] * .02], Q1 = [P1[0] - o[0] * .02, P1[1] - o[1] * .02]; tube(B.white, [Q0[0], j % 2 ? h - .62 : h - 1.5, Q0[1]], [Q1[0], j % 2 ? h - 1.5 : h - .62, Q1[1]], .06, 5, hexc("#6c4bc0")); }
      tube(B.white, [a[0] + o[0], h + .55, a[1] + o[1]], [b[0] + o[0], h + .55, b[1] + o[1]], .03, 4, BPINK); tube(B.white, [a[0] + o[0] * .98, h - 1.5, a[1] + o[1] * .98], [b[0] + o[0] * .98, h - 1.5, b[1] + o[1] * .98], .08, 6, hexc("#6c4bc0")); }
    obox(B.white, [m[0] + o[0], m[1] + o[1]], u, h + 1.02, h + 1.14, L, .14, CYAN); obox(B.gold, [m[0] + o[0] * .97, m[1] + o[1] * .97], u, h + 1.14, h + 1.2, L, .1, TRIM); obox(B.white, [m[0] + o[0], m[1] + o[1]], u, h, h + .1, L, .16, CYAN);
    for (let s = 0; s <= L + .01; s += L / Math.round(L / 1.6)) obox(B.white, [a[0] + u[0] * s + o[0], a[1] + u[1] * s + o[1]], u, h, h + 1.14, .1, .1, CYAN);
    for (let s = 0; s < L - .2; s += 1.6) { const sc = Math.min(s + .8, L - .95), p = [a[0] + u[0] * sc + o[0], a[1] + u[1] * sc + o[1]]; COL.push({ x0: p[0] - .9 * Math.abs(u[0]) - .15, x1: p[0] + .9 * Math.abs(u[0]) + .15, z0: p[1] - .9 * Math.abs(u[1]) - .15, z1: p[1] + .9 * Math.abs(u[1]) + .15, h: h + 1.2, y0: h - .3, nodec: true }); } }
  for (const sg of [-1, 1]) for (const t of [.33, .66]) { const p = [a[0] + d[0] * t + n[0] * sg * (w / 2 - .3), a[1] + d[1] * t + n[1] * sg * (w / 2 - .3)]; cyl(B.white, p[0], p[1], .22, 0, h - .6, 10, CYAN); COL.push({ x0: p[0] - .22, x1: p[0] + .22, z0: p[1] - .22, z1: p[1] + .22, h: h - .6, nodec: true }); }
  solidCol([[a[0] + n[0] * w / 2, a[1] + n[1] * w / 2], [b[0] + n[0] * w / 2, b[1] + n[1] * w / 2], [b[0] - n[0] * w / 2, b[1] - n[1] * w / 2], [a[0] - n[0] * w / 2, a[1] - n[1] * w / 2]], h, h - .6); }
// curved planter wall around a bed, filled with shrubs, flowers and small trees
const PLW = { H: 1.0, T: .85, col: hexc("#9a76d6"), cap: hexc("#c9b4f2"), stripe: hexc("#8a63c6"), posts: false, panels: false };
function gShrubs(poly, dens = 1, trees = 0) { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  const inside = (x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const FL = [hexc("#f26fb0"), hexc("#ffd23a"), hexc("#ff8a3a"), hexc("#b77cf0"), hexc("#ffffff")]; const n = Math.round((x1 - x0) * (z1 - z0) * .75 * dens);
  for (let i = 0, t = 0; i < n * 3 && t < n; i++) { const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0); if (!inside(x, z)) continue; t++; const s = .55 + rnd() * .55, g = .75 + rnd() * .5;
    sphere(B.leaf, x, .55 + s * .35, z, s, [g * 1.15, g * (1.35 + rnd() * .25), g * .75], 7, .8); if (rnd() < .45) sphere(B.white, x + (rnd() - .5) * s, .62 + s * .9, z + (rnd() - .5) * s, .16 + rnd() * .1, FL[Math.floor(rnd() * FL.length)], 5); }
  for (let k = 0, i = 0; k < trees && i < 40; i++) { const x = x0 + 1.2 + rnd() * (x1 - x0 - 2.4), z = z0 + 1.2 + rnd() * (z1 - z0 - 2.4); if (!inside(x, z)) continue; k++; if (rnd() < .5) tree(x, z, .55 + rnd() * .2); else { cyl(B.bark, x, z, .16, 0, 1.6, 8, [1, 1, 1], false, .1); sphere(B.leaf, x, 2.6, z, 1.35, rnd() < .5 ? [1.25, .9, .45] : [1.05, 1.2, .55], 9, .95); } } }
function gBed(poly, dens = 1, trees = 0) { floorPoly(B.grass, poly, .06, 4, [.8, 1.0, .7]); const n0 = COL.length; padWall(poly, { ...PLW, closed: true }); for (let i = n0; i < COL.length; i++) COL[i].perim = false; gShrubs(poly.map(p => p), dens, trees);
  { let cx = 0, cz = 0; for (const p of poly) { cx += p[0]; cz += p[1]; } cx /= poly.length; cz /= poly.length; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = .4; t < L; t += 1.2) { const p = [a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L], dn = norm2([p[0] - cx, p[1] - cz]), g = .8 + rnd() * .35;
    sphere(B.leaf, p[0] + dn[0] * .5, .78, p[1] + dn[1] * .5, .34 + rnd() * .1, [g, g * 1.4, g * .6], 6, 1.3); if (rnd() < .55) sphere(B.white, p[0] + dn[0] * .7, .6 + rnd() * .3, p[1] + dn[1] * .7, .1, [1.5, .55, .9], 4); } } }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } solidCol(poly, .9); }
function gTower(x, z, r, h, gaps, east) { fTower(x, z, r, h, gaps); const N = 12;
  for (let i = 0; i < N; i++) { const t = (i + .5) / N * Math.PI * 2, p = [x + Math.cos(t) * (r + .05), z + Math.sin(t) * (r + .05)], u = [-Math.sin(t), Math.cos(t)], nn = [Math.cos(t), Math.sin(t)];
    if (i % 3 === 1) gArch(p, u, nn, 2.0, 1.3); else { gWindow(p, u, nn, 1.0, 1.8, .85); } }
  cyl(B.white, x, z, r + .12, 2.9, 3.1, 40, BPINK, false); cyl(B.white, x, z, r + .1, .3, .55, 40, hexc("#7a52c4"), false);
  cyl(B.white, x, z, r + .28, h - .75, h - .6, 40, FYEL, false); cyl(B.white, x, z, r + .32, .0, .3, 40, hexc("#5a3d8f"), false);
  if (east) { const c = [x + r * .38, z], rr = r * .42; cyl(B.wall, c[0], c[1], rr, h, h + 3.2, 28, hexc("#e2a6d8")); cyl(B.white, c[0], c[1], rr + .1, h + 1.0, h + 1.15, 28, FYEL, false); cyl(B.white, c[0], c[1], rr + .14, h + 3.0, h + 3.35, 28, TRIM, false);
    for (let i = 0; i < 8; i++) { const t = i / 8 * Math.PI * 2, p = [c[0] + Math.cos(t) * (rr + .03), c[1] + Math.sin(t) * (rr + .03)], u = [-Math.sin(t), Math.cos(t)]; gDoor(p, u, [Math.cos(t), Math.sin(t)], h + 1.3 > 0 ? 1.0 : 1, .7, CYAN); }
    for (let i = 0; i < 8; i++) { const t = i / 8 * Math.PI * 2, p = [c[0] + Math.cos(t) * (rr + .05), c[1] + Math.sin(t) * (rr + .05)]; obox(B.white, p, [-Math.sin(t), Math.cos(t)], h + 1.4, h + 2.6, .55, .08, CYAN); }
    fDome(c[0], c[1], h + 3.3, rr * 1.12, .01, 0); COL.push({ x0: c[0] - rr, x1: c[0] + rr, z0: c[1] - rr, z1: c[1] + rr, h: h + 3.3, y0: h - .2, nodec: true }); } }

// ---- pass 5: Fortress-only material textures (built only when map02 loads; Family Park keeps its own)
function f5Tex() { const T5 = {}, pick = (a) => a[Math.floor(rnd() * a.length)];
  const widths = (s, opts, min) => { const o = []; let rem = s; while (rem > 0) { let w = pick(opts); if (rem - w < min) w = rem; o.push(w); rem -= w; } return o; };
  const grain = (x, s, n, a) => { for (let i = 0; i < n; i++) { x.fillStyle = rnd() < .5 ? "rgba(255,255,255," + a + ")" : "rgba(0,0,0," + (a * 1.3) + ")"; const r = .6 + rnd() * 1.4; x.fillRect(rnd() * s, rnd() * s, r, r); } };
  const R = (x, s, X, Y, w, h, f) => { x.fillStyle = f; for (const ox of [-s, 0, s]) x.fillRect(X + ox, Y, w, h); };
  // warm tan flagstone: staggered ashlar slabs, dark grout, lit top/left and shaded bottom/right edges
  T5.stone = canvasTex(512, (x, s) => { x.fillStyle = "#4e3c2b"; x.fillRect(0, 0, s, s); let y = 0;
    for (const h of [96, 128, 64, 96, 128]) { let X = Math.floor(rnd() * 90); for (const w of widths(s, [64, 96, 128, 160], 64)) { const v = rnd(), c = "rgb(" + (196 + v * 38 | 0) + "," + (176 + v * 34 | 0) + "," + (146 + v * 30 | 0) + ")";
      R(x, s, X + 3, y + 3, w - 6, h - 6, c); R(x, s, X + 3, y + 3, w - 6, 4, "rgba(255,244,222,.42)"); R(x, s, X + 3, y + 3, 4, h - 6, "rgba(255,244,222,.25)"); R(x, s, X + 3, y + h - 7, w - 6, 4, "rgba(45,28,10,.38)"); R(x, s, X + w - 7, y + 3, 4, h - 6, "rgba(45,28,10,.28)");
      for (let k = 0; k < 3; k++) R(x, s, X + 8 + rnd() * (w - 30), y + 8 + rnd() * (h - 24), 6 + rnd() * 16, 3 + rnd() * 8, "rgba(" + (rnd() < .5 ? "110,80,40" : "255,236,200") + "," + (.08 + rnd() * .08) + ")"); X += w; } y += h; }
    grain(x, s, 30000, .08); });
  // cobbles: rows of domed, rounded stones in grey-tan with a few lavender ones, deep dark joints
  T5.cobble = canvasTex(512, (x, s) => { x.fillStyle = "#4a4440"; x.fillRect(0, 0, s, s);
    for (let r = 0; r < 16; r++) { const y = r * 32; let X = Math.floor(rnd() * 30); for (const w of widths(s, [24, 28, 32, 36, 40], 24)) { const v = rnd(), lav = rnd() < .22, b = lav ? [176, 164, 192] : [198, 186, 168], c = b.map(k => k - 26 + v * 46 | 0);
      for (const ox of [-s, 0, s]) { const g = x.createRadialGradient(X + ox + w * .38, y + 10, 1, X + ox + w / 2, y + 16, w * .72); g.addColorStop(0, "rgb(" + (c[0] + 30) + "," + (c[1] + 30) + "," + (c[2] + 28) + ")"); g.addColorStop(1, "rgb(" + (c[0] - 40) + "," + (c[1] - 40) + "," + (c[2] - 38) + ")"); x.fillStyle = g; x.beginPath(); x.roundRect(X + ox + 2.5, y + 2.5, w - 5, 27, 8); x.fill(); } X += w; } }
    grain(x, s, 22000, .06); });
  // deck: pale rose-lavender square stone tiles with bevels and a darker inset diamond every other tile
  T5.deck = canvasTex(512, (x, s) => { x.fillStyle = "#7d6082"; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const v = rnd(), X = i * 128, Y = j * 128; x.fillStyle = "rgb(" + (222 + v * 22 | 0) + "," + (192 + v * 22 | 0) + "," + (210 + v * 20 | 0) + ")"; x.fillRect(X + 3, Y + 3, 122, 122);
      x.fillStyle = "rgba(255,255,255,.4)"; x.fillRect(X + 3, Y + 3, 122, 4); x.fillRect(X + 3, Y + 3, 4, 122); x.fillStyle = "rgba(60,30,60,.3)"; x.fillRect(X + 3, Y + 121, 122, 4); x.fillRect(X + 121, Y + 3, 4, 122);
      if ((i + j) % 2 === 0) { x.fillStyle = "rgba(150,100,170,.22)"; x.beginPath(); x.moveTo(X + 64, Y + 26); x.lineTo(X + 102, Y + 64); x.lineTo(X + 64, Y + 102); x.lineTo(X + 26, Y + 64); x.fill(); } }
    grain(x, s, 24000, .06); });
  // walkway top: saturated lavender-purple 1 m tiles with dark seams
  T5.walk = canvasTex(512, (x, s) => { x.fillStyle = "#3e2866"; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const v = rnd(), X = i * 128, Y = j * 128; x.fillStyle = "rgb(" + (120 + v * 20 | 0) + "," + (80 + v * 16 | 0) + "," + (196 + v * 22 | 0) + ")"; x.fillRect(X + 3, Y + 3, 122, 122);
      x.fillStyle = "rgba(255,255,255,.28)"; x.fillRect(X + 3, Y + 3, 122, 3); x.fillStyle = "rgba(20,0,40,.3)"; x.fillRect(X + 3, Y + 122, 122, 3); }
    grain(x, s, 26000, .07); });
  // walls: smooth stucco blocks in courses (tinted per surface), mortar lines, fine grain
  T5.wall = canvasTex(512, (x, s) => { x.fillStyle = "#b9b0c4"; x.fillRect(0, 0, s, s); const ch = s / 6;
    for (let r = 0; r < 6; r++) { const y = r * ch; let X = r % 2 ? 0 : 96; for (const w of widths(s, [128, 160, 192, 224], 128)) { const v = rnd(); R(x, s, X + 2, y + 2, w - 4, ch - 4, "rgb(" + (234 + v * 18 | 0) + "," + (230 + v * 18 | 0) + "," + (238 + v * 14 | 0) + ")"); R(x, s, X + 2, y + 2, w - 4, 3, "rgba(255,255,255,.5)"); R(x, s, X + 2, y + ch - 5, w - 4, 3, "rgba(40,20,60,.16)"); X += w; } }
    grain(x, s, 16000, .045); });
  // paint: fine grain and a soft bevel at each face's edge, so trim, domes and posts read as solid pieces
  T5.paint = canvasTex(256, (x, s) => { x.fillStyle = "#fff"; x.fillRect(0, 0, s, s); grain(x, s, 6000, .03); for (let i = 0; i < 9; i++) { x.strokeStyle = "rgba(30,15,45," + (.26 * (1 - i / 9)) + ")"; x.lineWidth = 1; x.strokeRect(i + .5, i + .5, s - 2 * i - 1, s - 2 * i - 1); } });
  B.pavers.tex = T5.cobble; Object.assign(B.pavers, { bump: .045, macro: .5, rough: .75 });
  B.rubberP.tex = T5.walk; Object.assign(B.rubberP, { bump: .02, macro: .45, rough: .6, spec: .3 });
  B.wall.tex = T5.wall; Object.assign(B.wall, { bump: .012, rough: .55, spec: .25 });
  B.white.tex = T5.paint;
  B.f5stone = new Batch(T5.stone, { rough: .7, bump: .04, macro: .5, spec: .3 }); B.f5deck = new Batch(T5.deck, { rough: .55, bump: .025, macro: .35, spec: .4 }); }

function fBldg(x0, z0, x1, z1, h, col) { const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2; box(B.wall, cx, 0, cz, x1 - x0, h, z1 - z0, col, 2); box(B.white, cx, h, cz, x1 - x0 + .5, .4, z1 - z0 + .5, hexc("#7f58c4")); box(B.white, cx, h - .25, cz, x1 - x0 + .6, .3, z1 - z0 + .6, TRIM); box(B.white, cx, h * .5, cz, x1 - x0 + .2, .35, z1 - z0 + .2, FDECK); box(B.white, cx, 0, cz, x1 - x0 + .2, .5, z1 - z0 + .2, FDOOR);
  for (const [ax, f, a0, a1, nr] of [[0, z0, x0, x1, [0, -1]], [0, z1, x0, x1, [0, 1]], [1, x0, z0, z1, [-1, 0]], [1, x1, z0, z1, [1, 0]]]) { const L = a1 - a0, k = Math.max(1, Math.floor(L / 3.2)); for (let i = 0; i < k; i++) { const t = a0 + (i + .5) * L / k, p = ax ? [f + nr[0] * .05, t] : [t, f + nr[1] * .05], u = ax ? [0, 1] : [1, 0];
    gWindow(p, u, nr, h * .2, h * .36, .95); gWindow(p, u, nr, h * .62, h * .78, .95); }
    const k2 = Math.max(2, Math.floor(L / 1.6)); for (let i = 0; i <= k2; i += 2) { const t = a0 + i * L / k2, p = ax ? [f, t] : [t, f]; obox(B.white, p, ax ? [0, 1] : [1, 0], h + .4, h + 1.1, .7, .7, col); } } }
function fSkyline() { const out = []; for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const X = (v) => sx * v, Z = (v) => sz * v, A = [Math.min(X(70), X(84)), Math.min(Z(26), Z(50)), Math.max(X(70), X(84)), Math.max(Z(26), Z(50))];
    fBldg(A[0], A[1], A[2], A[3], sz < 0 ? 11 : 9.5, hexc(sx > 0 ? "#e8a2d6" : "#d98ccf")); fTurret(X(70.5), Z(26.5), 2.8, sz < 0 ? 16 : 14, hexc("#e28fd0")); fTurret(X(83.5), Z(49.5), 2.2, 13, hexc("#c99ae6")); out.push([A[0] - 3, A[1] - 3, A[2] + 3, A[3] + 3]);
    const B2 = [Math.min(X(36), X(52)), Math.min(Z(64), Z(72)), Math.max(X(36), X(52)), Math.max(Z(64), Z(72))]; if (!(sx > 0 && sz < 0)) { fBldg(B2[0], B2[1], B2[2], B2[3], 8, hexc("#e9a6cf")); fTurret(X(36.5), Z(64.5), 2.2, 12, hexc("#d98cc6")); out.push([B2[0] - 3, B2[1] - 3, B2[2] + 3, B2[3] + 3]); } }
  fBldg(-79, -9, -70, 9, 7.5, hexc("#d4473d")); box(B.white, -74.5, 7.5, 0, 9.4, 2.2, 6, hexc("#e9e2d4")); fDome(-74.5, 0, 9.7, 2.4, .01, 0); out.push([-82, -12, -67, 12]); return out; }
function buildFortress() { f5Tex(); const SKY = fSkyline();
  const PER = { closed: true, H: 2.0, T: 3.2, col: PURPLE, cap: hexc("#e0609e") }, UP = 4.5;
  const T = ([x, z]) => [x * .905, (z + 1.5) * .92], TP = (pts) => pts.map(T), MX = (pts) => pts.map(([x, z]) => [-x, z]), MZ = (pts) => pts.map(([x, z]) => [x, -z]);
  // ground: lawn, concrete promenade to the glass, grey-lavender cobbles inside the walls, canal to the west
  box(B.grass, 0, -.05, 0, 400, .05, 400, [1, 1, 1], 6, "Y");
  floorPoly(B.concrete, rrPoly(-68, -61, 68, 61, 12), .02, 3, [1.0, .97, .92]);
  floorPoly(B.pavers, rrPoly(-56.5, -43.5, 56.5, 43.5, 7), .04, 2.6, [1.0, .97, .95]); for (const s of [-1, 1]) floorPoly(B.pavers, rrPoly(-26, s > 0 ? 42 : -49.5, 26, s > 0 ? 49.5 : -42, 2), .041, 2.6, [1.0, .97, .95]);
  floorPoly(B.white, rrPoly(-104, -80, -80, 80, 6), .03, 4, hexc("#2b7d96"));
  // central combat zone: tan stone ellipse, dashed ring, star pedestal, four curved planters, side planters, west force field, east cyan post
  floorPoly(B.f5stone, arc(0, 0, 24.5, 20.5, 0, Math.PI * 2, 72).slice(0, 72), .05, 3.0, [1.04, .97, .9]); for (let i = 0; i < 72; i++) { const a0 = i / 72 * Math.PI * 2, a1 = (i + 1) / 72 * Math.PI * 2, P = (a, k) => [Math.cos(a) * 24.5 * k, .066, Math.sin(a) * 20.5 * k]; quadA(B.white, P(a0, .985), P(a1, .985), P(a1, 1.0), P(a0, 1.0), [0, 1, 0], [[.5, .5], [.5, .5], [.5, .5], [.5, .5]], hexc("#8d6a46")); }
  for (let i = 0; i < 80; i += 2) { const a0 = i / 80 * Math.PI * 2, a1 = (i + 1) / 80 * Math.PI * 2, P = (a, k) => [Math.cos(a) * 21.6 * k, .062, Math.sin(a) * 17.8 * k]; quadA(B.white, P(a0, 1), P(a1, 1), P(a1, 1.018), P(a0, 1.018), [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); }
  cyl(B.white, 0, 0, 3.4, 0, .3, 40, hexc("#5b3fb0")); cyl(B.white, 0, 0, 2.8, .3, .55, 40, hexc("#38c6e8")); cyl(B.gold, 0, 0, 2.95, .26, .34, 40, TRIM, false); disk(B.star, 0, 0, 2.1, 2.1, .56, 32, [1, 1, 1]); COL.push({ x0: -2.9, x1: 2.9, z0: -2.9, z1: 2.9, h: .55 });
  for (let k = 0; k < 4; k++) { const c = Math.PI / 4 + k * Math.PI / 2, P = arc(0, 0, 14.2, 12.2, c - .36, c + .36, 6); padWall(P, { ...PLW, H: .95, T: 2.1 }); for (let i = 0; i < 14; i++) { const t = c - .33 + .66 * i / 13, x = Math.cos(t) * 14.2, z = Math.sin(t) * 12.2, s = .5 + rnd() * .3; sphere(B.leaf, x + (rnd() - .5) * .5, 1.05 + s * .3, z + (rnd() - .5) * .5, s, [1.1 + rnd() * .3, 1.4, .75], 7, .8); if (rnd() < .5) sphere(B.white, x, 1.2 + s * .8, z, .15, [1.4, .55, .9], 5); } }
  for (const s of [-1, 1]) { const P = rrPoly(s * 10.8 - 1.2, 1.2, s * 10.8 + 1.2, 6.4, .9, 3); gBed(P, 1.4); }
  for (const z of [-4.6, 4.6]) { cyl(B.white, -21.5, z, .32, 0, 2.5, 14, PURPLE); cyl(B.gold, -21.5, z, .4, 2.5, 2.65, 14, TRIM); COL.push({ x0: -21.8, x1: -21.2, z0: z - .3, z1: z + .3, h: 2.65 }); } glassPanel(-21.5, -4.3, -21.5, 4.3, 2.4);
  pillar(19.5, -.5, CYAN);
  // perimeter (climbable) with the north/south deck bays
  padWall([[-53, -44], [-28, -44], [-25, -50], [25, -50], [28, -44], [53, -44], [57, -40], [57, 40], [53, 44], [28, 44], [25, 50], [-25, 50], [-28, 44], [-53, 44], [-57, 40], [-57, -40]], PER);
  // north and south upper decks: pale stone floor, arched lavender walls, gold balustrades, narrow yellow stairs, domes and gazebos
  for (const s of [-1, 1]) { const Z = (p) => s < 0 ? p : MZ(p), Zs = (z) => s < 0 ? z : -z;
    const DX = 16.3, zb = -39.1, zs = -28.8, zf = -24.4, rc = 3.6, hh = zs - zf, RR = (DX * DX + hh * hh) / (2 * Math.abs(hh)), czf = zf - RR, dp = [];
    for (let k = 0; k <= 4; k++) { const a = Math.PI + k / 4 * Math.PI / 2; dp.push([-DX + rc + Math.cos(a) * rc, zb + rc + Math.sin(a) * rc]); }
    for (let k = 0; k <= 4; k++) { const a = 1.5 * Math.PI + k / 4 * Math.PI / 2; dp.push([DX - rc + Math.cos(a) * rc, zb + rc + Math.sin(a) * rc]); }
    dp.push([DX, -33]); { const a0 = Math.atan2(zs - czf, DX), a1 = Math.atan2(zs - czf, -DX); for (let k = 0; k <= 10; k++) { const a = a0 + (a1 - a0) * k / 10; dp.push([Math.cos(a) * RR, czf + Math.sin(a) * RR]); } } dp.push([-DX, -33]);
    const poly = Z(dp), fr = Zs(zf);
    fDeck(s < 0 ? poly : poly.slice().reverse(), UP, [[0, fr, 2.2], [-16.3, Zs(T([0, -39])[1]), 1.9], [16.3, Zs(T([0, -39])[1]), 1.9], ...[-1, 1].map(k => s < 0 ? [k * 16.2, Zs(-32), 2.6] : [k * 15, Zs(-26.6), 2.6])]);
    { const SR = 7, sp = []; for (let i = 0; i <= 16; i++) { const t = i / 16 * 70 * Math.PI / 180, q = [SR - SR * Math.cos(t), zf + SR * Math.sin(t)]; sp.push(s < 0 ? q : [-q[0], -q[1]]); } gStairsCurve(sp, 3.2, UP); }
    const dz = Zs(-37.5); floorPoly(B.white, arc(0, dz, 4.6, 4.6, 0, Math.PI * 2, 32).slice(0, 32), UP + .03, 4, hexc("#6a46c4")); fDome(0, dz, UP, 4.2, 3.2, 8);
    for (const k of [-1, 1]) { fDome(k * 11.5, Zs(-36.2), UP, 2.0, 2.6, 6); pillar(k * 10.3, Zs(-26.5), FYEL); } }
  // corner and bay turrets with golden domes
  for (const [x, z, r, h] of [[-56, -42.5, 2.4, 6.5], [56, -42.5, 2.4, 6.5], [-56, 42.5, 2.4, 6.5], [56, 42.5, 2.4, 6.5], [-57.5, -20, 2, 5.5], [57.5, 20, 2, 5.5]]) fTurret(x, z, r, h);
  // east/west wings (mirror pair): round tower, open catwalk, maze of raised walkways, golden ramps, planter beds
  for (const sx of [-1, 1]) { const M = (p) => sx < 0 ? TP(p) : MX(TP(p)), m = (p) => M([p])[0];
    const tw = m([-50, -6]); gTower(tw[0], tw[1], 7.2, UP, [[m([-43, -6])[0], tw[1], 2.0], [m([-47, 1])[0], m([-47, 1])[1] + 1, 2.0], [m([-45, -10])[0], m([-45, -10])[1], 2.0]], sx > 0);
    gCatwalk(m([-42.6, -6]), m([-31.7, -6]), 3.0, UP);
    gRamp(M([[-47, 13.5], [-47, 1]]), 0, UP, 3.0);
    const WA = M([[-44.5, -9.5], [-41, -11], [-41, -17], [-26, -17]]), WB = M([[-30, -15.5], [-30, 6], [-40, 6], [-40, 17], [-27, 17]]);
    gWalk(WA, 3.9, UP, [[m([-30, -17])[0], m([-30, -17])[1], 2.3], [m([-32, -17])[0], m([-32, -17])[1], 2.6], [WA[0][0], WA[0][1], 2.2]], [true, false]);
    gWalk(WB, 3.6, UP, [[m([-30, -6])[0], m([-30, -6])[1], 1.9], [m([-30, -16])[0], m([-30, -16])[1], 2.2], [m([-32, 17])[0], m([-32, 17])[1], 2.6]], [true, false]);
    gRamp(M([[-27, -27], [-17.4, -35.6]]), 0, UP, 3.4);
    const J = (a, r = 2.6) => { const q = m(a); return [q[0], q[1], r]; };
    gWalk(M([[-18.6, -39], [-22, -39], [-24.5, -37.6], [-32, -37.6], [-32, -17]]), 3.2, UP, [J([-32, -17]), J([-30.5, -40], 2.2), J([-33, -32], 2.3)], [true, true]); gWalk(M([[-18.6, 36], [-22, 36], [-24.5, 34.6], [-32, 34.6], [-32, 17]]), 3.2, UP, [J([-32, 17]), J([-30.5, 37], 2.2)], [true, true]);
    gRamp(M([[-38.5, -19.8], [-38.5, -29], [-32.6, -32]]), 0, UP, 3.2);
    for (const zs of [-1, 1]) { const Q = (p) => zs < 0 ? p : [p[0], -3 - p[1]], w0 = Q([-30.5, -37.2]), w1 = Q([-29.8, -47.2]), tc = m(Q([-29.8, -47.8])), te = m(w1);
      gWalk(M([w0, w1]), 3.0, UP, [[m(w0)[0], m(w0)[1], 3.6]], [true, true]); const wo = m(Q([-30.5, -40])), dd = Math.hypot(wo[0] - tc[0], wo[1] - tc[1]); fTower(tc[0], tc[1], 3.3, UP, [[tc[0] + (wo[0] - tc[0]) / dd * 3.3, tc[1] + (wo[1] - tc[1]) / dd * 3.3, 1.9]]); fDome(tc[0], tc[1], UP, 2.9, 2.7, 6); }
    gRamp(M([[-22, 10.5], [-22, 20.5], [-15.6, 27.6]]), 0, UP, 3.4);
    for (const b of [[[-30, -36.6], [-25.5, -32], 1, 1], [[-29.5, -24.5], [-19, -20.6], 1, 0], [[-42, -45], [-35, -40.2], 1.2, 1], [[-37.4, 9.2], [-31.8, 14.4], 1, 0], [[-19.5, 12.5], [-14.5, 19.5], 1, 1], [[-41.5, 26.5], [-35, 39], 1, 2], [[-61, -18], [-57.5, -11], 1.2, 0], [[-61, 12], [-57.5, 22], 1.2, 0], [[-25, 39.5], [-19, 43.5], 1, 0], [[-25, -46], [-19.5, -42.6], 1, 0]]) {
      const [p0, p1, dens, tr] = b, a = m(p0), c = m(p1); gBed(rrPoly(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), 1.2, 3), dens, tr); }
    for (const [x, z] of [[-45, -22], [-45, 18]]) { const p = m([x, z]); padWall(arc(p[0], p[1], 3.2, 3.2, sx < 0 ? -2.3 : -.84, sx < 0 ? 2.3 : 3.98, 8), { ...PLW }); gShrubs(arc(p[0], p[1], 3.9, 3.9, 0, 6.28, 12).slice(0, 12).filter((q, i) => sx < 0 ? q[0] < p[0] - 1 : q[0] > p[0] + 1).concat([[p[0] - sx * 3.9, p[1]]]), .6); } }
  // four corner spawn courts (blue NW, green NE, red SW, yellow SE) on cobbles
  fCourt(-54, -42, -41, -31, hexc("#3f8fe8"), -48, -36.5); fCourt(41, -42, 54, -31, hexc("#45c060"), 48, -36.5); fCourt(-54, 31, -41, 42, hexc("#e8453c"), -48, 36.5); fCourt(41, 31, 54, 42, hexc("#f2c230"), 48, 36.5);
  for (const [x, z, d] of [[-41, -36.5, 1], [41, -36.5, -1], [-41, 36.5, 1], [41, 36.5, -1]]) for (let k = 0; k < 3; k++) chevronAt(x + 2.5 + d * k * 1.2 - (d < 0 ? 5 : 0), .09, z, [d, 0]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { padWall([[sx * 55.5, sz * 29.2], [sx * 46, sz * 29.2], [sx * 44, sz * 28.2]], PLW); gShrubs([[sx * 55.4, sz * 27.4], [sx * 46, sz * 27.4], [sx * 46, sz * 28.6], [sx * 55.4, sz * 28.6]], 1.2); }
  // props
  const free = (x, z, r) => !COL.some(c => c.h > .3 && x + r > c.x0 && x - r < c.x1 && z + r > c.z0 && z - r < c.z1);
  for (const [x, z, n] of [[-30.5, 40.5, 2], [30, -40.5, 1], [-48, 14.6, 1], [48, -14.6, 2], [14, -19.5, 1], [-14, 19.5, 2], [-24, 2, 1], [24, -2, 2], [-34.5, -28, 1], [34.5, 28, 2]]) if (free(x, z, .8)) crate(x, z, 1.4, n);
  for (const [x, z, c] of [[-33, 14, "#3f7fe0"], [33, -14, "#e0559a"], [-10, -22, "#3fd0e8"], [10, 22, "#3fd0e8"], [-40, -27, "#e2553c"], [40, 27, "#3f7fe0"]]) if (free(x, z, .5)) barrel(x, z, hexc(c));
  for (const [x, z] of [[-6.5, -6.5], [6.5, 6.5]]) powerPad(x, z);
  for (const [x, z] of ORB_PADS) { if (!x && !z) continue; starPed(x + (x < 0 ? -2.2 : 2.2), z); cyl(B.white, x, z, 1.75, 0, .2, 32, [.27, .18, .55]); cyl(B.gold, x, z, 1.9, 0, .14, 32, TRIM); disk(B.star, x, z, 1.4, 1.4, .205, 32, [1, 1, 1]); }
  // outside: trees, lamps, fence and the hard glass boundary ~6.1 m (20 ft) beyond the perimeter's outer face
  for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2 + rnd() * .05, r = 1 + rnd() * .14, x = Math.cos(a) * 82 * r, z = Math.sin(a) * 72 * r; if (x < -78 || SKY.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3])) continue; tree(x, z, 1 + rnd() * .5); }
  for (const s of [-1, 1]) for (const z of [-30, 0, 30]) lamp(s * 61.5, z); for (const x of [-40, 0, 40]) { lamp(x, -54); lamp(x, 54); }
  { const PP = [[-53, -44], [-28, -44], [-25, -50], [25, -50], [28, -44], [53, -44], [57, -40], [57, 40], [53, 44], [28, 44], [25, 50], [-25, 50], [-28, 44], [-53, 44], [-57, 40], [-57, -40]], OFF = 1.6 + 6.1, G = PP.map((p, i) => { const a = PP[(i + PP.length - 1) % PP.length], b = PP[(i + 1) % PP.length], n1 = norm2([p[1] - a[1], a[0] - p[0]]), n2 = norm2([b[1] - p[1], p[0] - b[0]]), m = norm2([n1[0] + n2[0], n1[1] + n2[1]]), k = OFF / Math.max(.5, m[0] * n1[0] + m[1] * n1[1]); return [p[0] + m[0] * k, p[1] + m[1] * k]; }), n0 = COL.length; for (let i = 0; i < G.length; i++) { const a = G[i], b = G[(i + 1) % G.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.round(L / 4.2)); for (let j = 0; j < k; j++) glassPanel(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k, a[0] + (b[0] - a[0]) * (j + 1) / k, a[1] + (b[1] - a[1]) * (j + 1) / k, 4.8); }
    for (let i = n0; i < COL.length; i++) { COL[i].hard = true; COL[i].nodec = true; COL[i].h = Math.max(COL[i].h, 4.8); } }
  fenceRun(-66, -59.5, 66, -59.5); fenceRun(66, -59.5, 66, 59.5); fenceRun(66, 59.5, -66, 59.5); fenceRun(-66, 59.5, -66, -59.5);
  for (const k in B) B[k].upload();
}
// ---------------------------------------------------------------- Compact Cyber Ring (map03): indoor laser-tag hall; 80 x 45 m arena traced from Toss_Up_Map_03.png (x east, z south)
const GLOW = { L: null, R: null, H: null };
const CYP = hexc("#7d6aa6"), CYCAP = hexc("#9a8ab8"), CYDK = hexc("#1f1a28"), CYMET = hexc("#8e88a2"), CYTRIM = hexc("#8d86a0"); const GL3K = 1.2;
const CYN = { P: [1.0, .22, .72], C: [.15, .8, 1.0], Y: [1.0, .7, .12], B: [.2, .42, 1.0], V: [.72, .28, 1.0], O: [1.0, .5, .08] };
function c3NB(k) { return { P: B.c3nP, C: B.c3nC, Y: B.c3nY, B: B.c3nB, V: B.c3nV, O: B.c3nO }[k]; }
function c3Tex() { const T = {}, R = (a, b) => a + rnd() * (b - a);
  const grain = (x, s, n, a) => { for (let i = 0; i < n; i++) { x.fillStyle = rnd() < .5 ? "rgba(255,255,255," + a + ")" : "rgba(0,0,0," + (a * 1.4) + ")"; const r = .6 + rnd() * 1.4; x.fillRect(rnd() * s, rnd() * s, r, r); } };
  // painted steel wall panel (canvas row 0 = bottom of a face): bevelled frame, inset border, mid seam, rivets, scuffs
  T.panel = canvasTex(256, (x, s) => { x.fillStyle = "#e4e0ec"; x.fillRect(0, 0, s, s); grain(x, s, 6000, .035);
    x.fillStyle = "rgba(255,255,255,.55)"; x.fillRect(0, s - 6, s, 6); x.fillRect(0, 0, 5, s); x.fillStyle = "rgba(20,10,35,.6)"; x.fillRect(0, 0, s, 7); x.fillRect(s - 6, 0, 6, s);
    x.strokeStyle = "rgba(25,12,40,.5)"; x.lineWidth = 3; x.strokeRect(20, 20, s - 40, s - 40); x.strokeStyle = "rgba(255,255,255,.32)"; x.lineWidth = 2; x.strokeRect(23, 23, s - 46, s - 46);
    x.fillStyle = "rgba(25,12,40,.5)"; x.fillRect(20, s * .42, s - 40, 3); x.fillStyle = "rgba(255,255,255,.28)"; x.fillRect(20, s * .42 - 2, s - 40, 2);
    for (const [px, py] of [[11, 11], [s - 11, 11], [11, s - 11], [s - 11, s - 11]]) { x.fillStyle = "rgba(30,20,40,.65)"; x.beginPath(); x.arc(px, py, 3.2, 0, 7); x.fill(); x.fillStyle = "rgba(255,255,255,.6)"; x.beginPath(); x.arc(px - .8, py + .8, 1.4, 0, 7); x.fill(); }
    for (let i = 0; i < 7; i++) { x.fillStyle = "rgba(40,30,50," + R(.05, .13) + ")"; x.fillRect(R(28, s - 80), R(28, s - 60), R(10, 60), R(2, 6)); } });
  // brushed steel trim
  T.metal = canvasTex(256, (x, s) => { x.fillStyle = "#d6d4dc"; x.fillRect(0, 0, s, s); for (let i = 0; i < 2600; i++) { x.fillStyle = rnd() < .5 ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.08)"; x.fillRect(rnd() * s, rnd() * s, 10 + rnd() * 60, 1); }
    x.fillStyle = "rgba(255,255,255,.5)"; x.fillRect(0, s - 5, s, 5); x.fillStyle = "rgba(10,5,20,.5)"; x.fillRect(0, 0, s, 6); x.fillRect(s - 5, 0, 5, s); grain(x, s, 3000, .03); });
  // polished dark slate floor, 1 m tiles (2 per 512 px at us = 2)
  T.floor = canvasTex(512, (x, s) => { x.fillStyle = "#0b0c14"; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const v = rnd(), X = i * 256, Y = j * 256, g = x.createLinearGradient(X, Y, X + 256, Y + 256); g.addColorStop(0, "rgb(" + (24 + v * 6 | 0) + "," + (24 + v * 6 | 0) + "," + (40 + v * 8 | 0) + ")"); g.addColorStop(1, "rgb(" + (17 + v * 5 | 0) + "," + (17 + v * 5 | 0) + "," + (31 + v * 6 | 0) + ")"); x.fillStyle = g; x.fillRect(X + 2, Y + 2, 252, 252);
      x.fillStyle = "rgba(120,120,160,.10)"; x.fillRect(X + 2, Y + 2, 252, 1.5); x.fillStyle = "rgba(0,0,0,.55)"; x.fillRect(X, Y, s, 2); x.fillRect(X, Y, 2, s); }
    for (let k = 0; k < 9000; k++) { const c = rnd(); x.fillStyle = c < .5 ? "rgba(150,150,190,.10)" : c < .8 ? "rgba(70,60,110,.16)" : "rgba(190,190,220,.08)"; x.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2); }
    for (let i = 0; i < 14; i++) { x.strokeStyle = "rgba(190,190,215," + R(.02, .05) + ")"; x.lineWidth = 1; x.beginPath(); const a = R(0, s), b = R(0, s); x.moveTo(a, b); x.lineTo(a + R(-70, 70), b + R(-25, 25)); x.stroke(); } grain(x, s, 20000, .035); });
  T.conc = canvasTex(512, (x, s) => { x.fillStyle = "#2a2a2f"; x.fillRect(0, 0, s, s); for (let k = 0; k < 30; k++) { x.fillStyle = "rgba(" + (rnd() < .5 ? "0,0,0" : "90,90,100") + "," + R(.05, .12) + ")"; x.beginPath(); x.ellipse(R(0, s), R(0, s), R(20, 90), R(10, 60), R(0, 3), 0, 7); x.fill(); } x.fillStyle = "rgba(0,0,0,.5)"; x.fillRect(0, 0, s, 2); x.fillRect(0, 0, 2, s); grain(x, s, 22000, .05); });
  // corrugated dark warehouse cladding
  T.hall = canvasTex(256, (x, s) => { x.fillStyle = "#34343b"; x.fillRect(0, 0, s, s); for (let i = 0; i < 16; i++) { const g = x.createLinearGradient(i * 16, 0, i * 16 + 16, 0); g.addColorStop(0, "rgba(0,0,0,.35)"); g.addColorStop(.5, "rgba(255,255,255,.10)"); g.addColorStop(1, "rgba(0,0,0,.35)"); x.fillStyle = g; x.fillRect(i * 16, 0, 16, s); } grain(x, s, 5000, .04); });
  T.haz = canvasTex(256, (x, s) => { x.fillStyle = "#f0bf16"; x.fillRect(0, 0, s, s); x.fillStyle = "#15131a"; for (let i = -4; i < 8; i++) { x.beginPath(); x.moveTo(i * 64, 0); x.lineTo(i * 64 + 32, 0); x.lineTo(i * 64 + 32 + s, s); x.lineTo(i * 64 + s, s); x.fill(); } grain(x, s, 4000, .06); x.fillStyle = "rgba(0,0,0,.4)"; x.fillRect(0, 0, s, 6); x.fillRect(0, s - 6, s, 6); });
  // moulded plastic crate with X bracing (tinted yellow or blue)
  T.crate = canvasTex(256, (x, s) => { x.fillStyle = "#d8d8d8"; x.fillRect(0, 0, s, s); x.fillStyle = "#b0b0b0"; x.fillRect(24, 24, s - 48, s - 48); x.lineCap = "square";
    for (const [a, b, c, d] of [[24, 24, s - 24, s - 24], [s - 24, 24, 24, s - 24]]) { x.strokeStyle = "rgba(40,30,10,.55)"; x.lineWidth = 30; x.beginPath(); x.moveTo(a, b); x.lineTo(c, d); x.stroke(); x.strokeStyle = "#e6e6e6"; x.lineWidth = 22; x.beginPath(); x.moveTo(a, b); x.lineTo(c, d); x.stroke(); }
    x.strokeStyle = "rgba(40,30,10,.6)"; x.lineWidth = 4; x.strokeRect(22, 22, s - 44, s - 44); x.strokeStyle = "rgba(255,255,255,.7)"; x.lineWidth = 3; x.strokeRect(3, 3, s - 6, s - 6); grain(x, s, 4000, .05); });
  // tile grid that glows (spawn floors)
  T.spawn = canvasTex(256, (x, s) => { x.fillStyle = "#2a2e3c"; x.fillRect(0, 0, s, s); x.fillStyle = "#4d5672"; for (let k = 0; k < 4; k++) { x.fillRect(k * 64, 0, 3, s); x.fillRect(0, k * 64, s, 3); } grain(x, s, 3000, .05); });
  // TOSS UP neon sign (drawn upside down so v = 0 is the bottom of the quad)
  // pass 4: fabricated LED channel-letter sign on a dark aluminium backing panel with a raceway; professional layout, drawn in real-aspect
  // coordinates (the quad is 16.4 x 7.4 m, so x is pre-compressed by 7.4/16.4 and the geometry restores the proportions)
  const cy4Sign = (x, s, logo) => { const A = 16.4 / 7.4, VW = s * A, VH = s;
    if (logo) x.clearRect(0, 0, s, s); else { const bg = x.createLinearGradient(0, 0, 0, s); bg.addColorStop(0, "#1d1e24"); bg.addColorStop(.5, "#15161b"); bg.addColorStop(1, "#0e0f13"); x.fillStyle = bg; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 2600; i++) { x.fillStyle = rnd() < .5 ? "rgba(255,255,255,.025)" : "rgba(0,0,0,.06)"; x.fillRect(rnd() * s, rnd() * s, 20 + rnd() * 90, 1.2); } }
    x.translate(0, s); x.scale(1 / A, -1); x.textBaseline = "alphabetic"; x.lineJoin = "round";
    const FB = '"Archivo Black", "Arial Black", sans-serif', FM = '700 78px "Montserrat", "Archivo", Arial, sans-serif';
    // outer aluminium frame / border
    if (!logo) { x.strokeStyle = "#3a3c46"; x.lineWidth = 26; x.strokeRect(13, 13, VW - 26, VH - 26); x.strokeStyle = "#5a5d6a"; x.lineWidth = 4; x.strokeRect(28, 28, VW - 56, VH - 56);
      x.strokeStyle = "rgba(0,0,0,.6)"; x.lineWidth = 3; x.strokeRect(44, 44, VW - 88, VH - 88);
      for (const [bx, by] of [[40, 40], [VW - 40, 40], [40, VH - 40], [VW - 40, VH - 40]]) { x.fillStyle = "#6a6d7a"; x.beginPath(); x.arc(bx, by, 9, 0, 7); x.fill(); x.fillStyle = "#2a2b32"; x.beginPath(); x.arc(bx, by, 4, 0, 7); x.fill(); } }
    // main line: TOSS UP, per-letter placement with even tracking, centred as a group
    const FS = 470, TR = 26, WG = 120; x.font = FS + 'px ' + FB;
    const lw = t => [...t].map(ch => x.measureText(ch).width), sum = a => a.reduce((p, q) => p + q, 0);
    const wT = lw("TOSS"), wU = lw("UP"), tot = sum(wT) + TR * 3 + WG + sum(wU) + TR * 1, x0 = VW / 2 - tot / 2, BASE = 930;
    const letters = []; let cx = x0; [..."TOSS"].forEach((ch, i) => { letters.push([ch, cx, "T"]); cx += wT[i] + TR; }); cx += WG - TR; [..."UP"].forEach((ch, i) => { letters.push([ch, cx, "U"]); cx += wU[i] + TR; });
    for (const [ch, lx, kind] of letters) {
      // channel-letter return (dark side wall, offset down-right = fabricated depth), then the lit acrylic face
      x.fillStyle = kind === "T" ? "#5a3d05" : "#4a0d3a"; for (let d = 16; d >= 1; d -= 2) x.fillText(ch, lx + d * .55, BASE + d);
      x.lineWidth = 16; x.strokeStyle = kind === "T" ? "#7a5608" : "#6a1450"; x.strokeText(ch, lx, BASE);
      const g = x.createLinearGradient(0, BASE - FS * .74, 0, BASE); if (kind === "T") { g.addColorStop(0, "#fff3a0"); g.addColorStop(.45, "#ffd21f"); g.addColorStop(1, "#f0a000"); } else { g.addColorStop(0, "#ffc2f2"); g.addColorStop(.45, "#ff4fd6"); g.addColorStop(1, "#d4168f"); }
      x.fillStyle = g; x.fillText(ch, lx, BASE);
      // LED highlight strip along the top of the face
      x.save(); x.beginPath(); x.rect(lx - 20, BASE - FS * .74, FS * 1.2, FS * .2); x.clip(); x.fillStyle = "rgba(255,255,255,.38)"; x.fillText(ch, lx, BASE); x.restore(); }
    // raceway / subline bar: LASER TAG ARENA, letter-spaced, smaller
    const RX = 330, RY = 1030, RW = VW - 660, RH = 190; x.fillStyle = logo ? "rgba(10,10,14,.92)" : "#101116"; x.beginPath(); x.roundRect(RX, RY, RW, RH, 18); x.fill();
    x.strokeStyle = "#3fd8ff"; x.lineWidth = 7; x.shadowColor = "#3fd8ff"; x.shadowBlur = 26; x.beginPath(); x.roundRect(RX, RY, RW, RH, 18); x.stroke(); x.shadowBlur = 0;
    x.strokeStyle = "#4b4e5a"; x.lineWidth = 3; x.beginPath(); x.roundRect(RX - 8, RY - 8, RW + 16, RH + 16, 24); x.stroke();
    x.font = FM; const sub = [..."LASER TAG ARENA"], SP = 30, sw = sub.map(ch => x.measureText(ch).width), st = sum(sw) + SP * (sub.length - 1); let sx = VW / 2 - st / 2;
    const sbase = RY + RH / 2 + 27; sub.forEach((ch, i) => { x.fillStyle = ch === " " ? "#000" : "#eafcff"; x.shadowColor = "#7fe8ff"; x.shadowBlur = 18; if (ch !== " ") { x.fillText(ch, sx, sbase); x.fillText(ch, sx, sbase); } x.shadowBlur = 0; sx += sw[i] + SP; });
  };
  T.sign = canvasTex(2048, (x, s) => cy4Sign(x, s, false));
  T.logo = canvasTex(2048, (x, s) => cy4Sign(x, s, true));
  T.star = canvasTex(512, (x, s) => { const g = x.createRadialGradient(s / 2, s / 2, 10, s / 2, s / 2, s / 2); g.addColorStop(0, "#2a2733"); g.addColorStop(1, "#15131b"); x.fillStyle = g; x.fillRect(0, 0, s, s);
    const st = (r1, r2) => { x.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? r2 : r1, a = -Math.PI / 2 + i * Math.PI / 5; x.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r); } x.closePath(); };
    x.shadowColor = "#ffb020"; x.shadowBlur = 22; st(s * .44, s * .19); x.fillStyle = "#8a5206"; x.fill(); x.shadowBlur = 0; st(s * .41, s * .175); const gg = x.createLinearGradient(0, s * .1, 0, s * .9); gg.addColorStop(0, "#ffe04a"); gg.addColorStop(.45, "#f7b512"); gg.addColorStop(1, "#d9820a"); x.fillStyle = gg; x.fill();
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * Math.PI * 2 / 5; x.strokeStyle = "rgba(255,255,255,.45)"; x.lineWidth = 3; x.beginPath(); x.moveTo(s / 2, s / 2); x.lineTo(s / 2 + Math.cos(a) * s * .4, s / 2 + Math.sin(a) * s * .4); x.stroke(); } });
  T.tgt = canvasTex(256, (x, s) => { x.fillStyle = "#120d18"; x.fillRect(0, 0, s, s); x.strokeStyle = "#ffffff"; x.shadowColor = "#ffffff"; x.shadowBlur = 14; x.lineWidth = 9; for (const r of [96, 56]) { x.beginPath(); x.arc(s / 2, s / 2, r, 0, 7); x.stroke(); } x.beginPath(); x.arc(s / 2, s / 2, 12, 0, 7); x.fillStyle = "#fff"; x.fill();
    for (const [a, b, c, d] of [[s / 2, 8, s / 2, 70], [s / 2, s - 8, s / 2, s - 70], [8, s / 2, 70, s / 2], [s - 8, s / 2, s - 70, s / 2]]) { x.beginPath(); x.moveTo(a, b); x.lineTo(c, d); x.stroke(); } });
  B.c3panel = new Batch(T.panel, { spec: .35, rough: .42, bump: .012 }); B.c3metal = new Batch(T.metal, { spec: .75, rough: .32, bump: .006 });
  B.c3floor = new Batch(T.floor, { spec: 1.0, rough: .14, bump: .004, macro: .25 }); B.c3conc = new Batch(T.conc, { spec: .4, rough: .45, macro: .5 });
  B.c3hall = new Batch(T.hall, { spec: .12, rough: .75 }); B.c3haz = new Batch(T.haz, { spec: .3, rough: .5, emit: [.12, .09, 0] }); B.c3crate = new Batch(T.crate, { spec: .25, rough: .6, bump: .014 });
  B.c3sign = new Batch(T.sign, { emit: [.62, .62, .62], spec: .2, rough: .6 }); B.c3logo = new Batch(T.logo, { emit: [.62, .62, .62], spec: 0, rough: 1, alpha: .02 }); B.c3lamp = new Batch(TEX.white, { emit: [1, 1, 1], spec: 0, rough: 1 });
  B.c3nY = new Batch(TEX.white, { emit: [.95, .6, .04], spec: .6, rough: .2 }); B.c3nB = new Batch(TEX.white, { emit: [.08, .26, .98], spec: .6, rough: .2 }); B.c3nV = new Batch(TEX.white, { emit: [.62, .12, .98], spec: .6, rough: .2 }); B.c3nO = new Batch(TEX.white, { emit: [.98, .36, .02], spec: .6, rough: .2 }); B.c3nP = new Batch(TEX.white, { emit: [.98, .07, .52], spec: .6, rough: .2 }); B.c3nC = new Batch(TEX.white, { emit: [.03, .62, .98], spec: .6, rough: .2 }); B.c3tgt = new Batch(T.tgt, { emit: [1, 1, 1], spec: 0, rough: 1 }); B.c3star = new Batch(T.star, { emit: [.2, .13, .01], spec: .35, rough: .45 }); B.c3dY = new Batch(TEX.white, { emit: [.62, .34, .02], spec: .6, rough: .2 });
  B.c3spB = new Batch(T.spawn, { spec: .8, rough: .18 }); B.c3spP = new Batch(T.spawn, { spec: .8, rough: .18 });
  B.c3roof = new Batch(T.metal, { spec: .5, rough: .4 }); GLOW.L = new Batch(TEX.white); GLOW.R = new Batch(TEX.white); GLOW.H = new Batch(TEX.white); }
// additive light: L = spill fading away from a wall (v), R = round pool, H = soft rectangle halo
function gl3Spill(a, b, n, col, reach = 1.8, y = .03) { col = col.map(v => v * GL3K); GLOW.L.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0] + n[0] * reach, y, b[1] + n[1] * reach], [a[0] + n[0] * reach, y, a[1] + n[1] * reach], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], col); }
function gl3Pool(x, z, r, col, y = .03) { col = col.map(v => v * GL3K); GLOW.R.quad([x - r, y, z - r], [x + r, y, z - r], [x + r, y, z + r], [x - r, y, z + r], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], col); }
function gl3Rect(c, ax, ay, col) { col = col.map(v => v * GL3K); GLOW.H.quad(sub(sub(c, ax), ay), sub(add(c, ax), ay), add(add(c, ax), ay), add(sub(c, ax), ay), [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], col); }
// a lit neon bar on a wall face: steel bezel, emissive tube, halo, coloured spill on the floor
function c3Neon(p, u, n, off, y, len, k) { const c = CYN[k], q = [p[0] + n[0] * (off + .025), p[1] + n[1] * (off + .025)];
  obox(B.c3metal, [q[0] - n[0] * .015, q[1] - n[1] * .015], u, y - .1, y + .1, len + .16, .05, CYTRIM); obox(c3NB(k), q, u, y - .05, y + .05, len, .06, [1, 1, 1]);
  gl3Rect([q[0] + n[0] * .07, y, q[1] + n[1] * .07], [u[0] * (len / 2 + .4), 0, u[1] * (len / 2 + .4)], [0, .34, 0], c.map(v => v * .5));
  const e = [p[0] + n[0] * (off + .05), p[1] + n[1] * (off + .05)]; gl3Spill([e[0] - u[0] * len * .8, e[1] - u[1] * len * .8], [e[0] + u[0] * len * .8, e[1] + u[1] * len * .8], n, c.map(v => v * .3), 2.0);
  gl3Rect([e[0] + n[0] * (.25 + y * .35), .022, e[1] + n[1] * (.25 + y * .35)], [u[0] * len * .5, 0, u[1] * len * .5], [n[0] * (.12 + y * .32), 0, n[1] * (.12 + y * .32)], c.map(v => v * .55)); }
function c3Fern(x, y, z, s, col) { const n = 7 + (rnd() * 3 | 0), a0 = rnd() * 6.28;
  for (let i = 0; i < n; i++) { const t = a0 + i / n * 6.28 + (rnd() - .5) * .5, d = [Math.cos(t), Math.sin(t)], w = [-d[1], d[0]], L = s * (.75 + rnd() * .5), up = .35 + rnd() * .3, g = .8 + rnd() * .35, c = [col[0] * g, col[1] * g, col[2] * g];
    const b = [x, y, z], m = [x + d[0] * L * .5, y + L * up, z + d[1] * L * .5], e = [x + d[0] * L, y + L * up * .35, z + d[1] * L], hw = L * .17;
    const segs = [[b, .02, m, hw], [m, hw, e, .01]]; for (const [p, wa, q, wb] of segs) { const A = [p[0] - w[0] * wa, p[1], p[2] - w[1] * wa], Bq = [p[0] + w[0] * wa, p[1], p[2] + w[1] * wa], C = [q[0] + w[0] * wb, q[1], q[2] + w[1] * wb], D = [q[0] - w[0] * wb, q[1], q[2] - w[1] * wb];
      quadA(B.leaf, A, Bq, C, D, [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], c); quadA(B.leaf, D, C, Bq, A, [0, 1, 0], [[0, 1], [1, 1], [1, 0], [0, 0]], c); } } }
// portal frame across a lane (ref 04): two climbable posts, chamfered lintel overhead (collides only above head height), neon on posts and soffit
function c3Portal(a, b, k) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1], u[0]], D = 1.0, PW = .9, Y0 = 2.3, Y1 = 3.1;
  for (const p of [a, b]) { c3Mod(p, u, PW, D, Y0, CYP, false); for (const sg of [-1, 1]) { const f = [p[0] + n[0] * sg * (D / 2 + .02), p[1] + n[1] * sg * (D / 2 + .02)]; obox(c3NB(k), f, u, .35, Y0 - .45, .13, .03, [1, 1, 1]); gl3Rect([f[0] + n[0] * sg * .05, (Y0 - .1) / 2, f[1] + n[1] * sg * .05], [u[0] * .35, 0, u[1] * .35], [0, Y0 / 2 - .2, 0], CYN[k].map(v => v * .55)); } }
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], LL = L + PW; obox(B.c3panel, m, u, Y0, Y1 - .12, LL, D, CYP); obox(B.c3metal, m, u, Y1 - .12, Y1, LL + .06, D + .1, CYCAP); obox(B.c3metal, m, u, Y0 - .02, Y0 + .06, L - PW - .9, D + .04, CYTRIM);
  obox(c3NB(k), m, u, Y0 - .06, Y0 - .02, L - PW - 1.1, .12, [1, 1, 1]); gl3Pool(m[0], m[1], 2.2, CYN[k].map(v => v * .35));
  const ic = .55; for (const [p, sg] of [[a, 1], [b, -1]]) { const o = [p[0] + u[0] * sg * PW / 2, p[1] + u[1] * sg * PW / 2]; for (const s2 of [-1, 1]) { const f = (du, y) => [o[0] + u[0] * sg * du + n[0] * s2 * D / 2, y, o[1] + u[1] * sg * du + n[1] * s2 * D / 2], N = [n[0] * s2, 0, n[1] * s2];
      if (s2 > 0) quadA(B.c3panel, f(0, Y0 - ic), f(0, Y0), f(ic, Y0), f(ic, Y0), N, [[0, 0], [0, 1], [1, 1], [1, 1]], CYP); else quadA(B.c3panel, f(ic, Y0), f(0, Y0), f(0, Y0 - ic), f(0, Y0 - ic), N, [[1, 1], [0, 1], [0, 0], [0, 0]], CYP); }
    const g = (du, y, s2) => [o[0] + u[0] * sg * du + n[0] * s2 * D / 2, y, o[1] + u[1] * sg * du + n[1] * s2 * D / 2], sn = norm([u[0] * sg, -1, u[1] * sg]);
    if (sg > 0) quadA(B.c3metal, g(0, Y0 - ic, -1), g(0, Y0 - ic, 1), g(ic, Y0, 1), g(ic, Y0, -1), sn, [[0, 0], [1, 0], [1, 1], [0, 1]], CYCAP); else quadA(B.c3metal, g(0, Y0 - ic, 1), g(0, Y0 - ic, -1), g(ic, Y0, -1), g(ic, Y0, 1), sn, [[0, 0], [1, 0], [1, 1], [0, 1]], CYCAP); }
  const hx = Math.abs(u[0]) * LL / 2 + Math.abs(n[0]) * D / 2, hz = Math.abs(u[1]) * LL / 2 + Math.abs(n[1]) * D / 2; COL.push({ x0: m[0] - hx, x1: m[0] + hx, z0: m[1] - hz, z1: m[1] + hz, y0: Y0, h: Y1, nodec: true }); }
// one wall module: panelled body, steel cap with spine, dark plinth, contact shadow, collision; optional planter top
function c3Mod(p, u, len, T, H, col, plant) { const n = [-u[1], u[0]], hl = len / 2, ht = T / 2;
  obox(B.c3panel, p, u, .14, H - .16, len, T, col); obox(B.c3metal, p, u, H - .16, H, len + .04, T + .12, CYCAP); obox(B.white, p, u, 0, .14, len + .04, T + .1, CYDK);
  // pass 3: fat rounded bevel between body and lavender cap (visual only; collision unchanged)
  { const ya = H - .34, yb = H - .15, bi = .13, bo = .08, V = (sa, sn, ea, en, y) => [p[0] + u[0] * sa * (hl + ea) + n[0] * sn * (ht + en), y, p[1] + u[1] * sa * (hl + ea) + n[1] * sn * (ht + en)];
    for (const sn of [-1, 1]) { const N = [n[0] * sn, .8, n[1] * sn]; quadA(B.c3metal, V(-1, sn, -bi, -bi, ya), V(1, sn, -bi, -bi, ya), V(1, sn, bo, bo, yb), V(-1, sn, bo, bo, yb), N, [[0, 0], [1, 0], [1, 1], [0, 1]], CYCAP); }
    for (const sa of [-1, 1]) { const N = [u[0] * sa, .8, u[1] * sa]; quadA(B.c3metal, V(sa, -1, -bi, -bi, ya), V(sa, 1, -bi, -bi, ya), V(sa, 1, bo, bo, yb), V(sa, -1, bo, bo, yb), N, [[0, 0], [1, 0], [1, 1], [0, 1]], CYCAP); }
    obox(B.c3metal, p, u, ya, yb, len - 2 * bi, T - 2 * bi, CYP); }
  if (!plant) obox(B.c3metal, p, u, H, H + .05, len - .24, T * .45, CYTRIM);
  for (const e of [-1, 1]) obox(B.c3metal, [p[0] + u[0] * e * (hl - .07), p[1] + u[1] * e * (hl - .07)], u, .14, H - .16, .14, T + .07, CYTRIM); obox(B.white, p, u, H * .2, H * .2 + .07, len - .3, T + .03, hexc("#2b2638"));
  const Q = [[p[0] - u[0] * hl - n[0] * ht, p[1] - u[1] * hl - n[1] * ht], [p[0] + u[0] * hl - n[0] * ht, p[1] + u[1] * hl - n[1] * ht], [p[0] + u[0] * hl + n[0] * ht, p[1] + u[1] * hl + n[1] * ht], [p[0] - u[0] * hl + n[0] * ht, p[1] - u[1] * hl + n[1] * ht]]; solidCol(Q, H + .05);
  for (const sg of [-1, 1]) { const o0 = sg * (ht + .06), o1 = sg * (ht + 1.0), a = [p[0] - u[0] * hl, p[1] - u[1] * hl], b = [p[0] + u[0] * hl, p[1] + u[1] * hl]; WALLDEC.push([[a[0] + n[0] * o0, .085, a[1] + n[1] * o0], [b[0] + n[0] * o0, .085, b[1] + n[1] * o0], [b[0] + n[0] * o1, .085, b[1] + n[1] * o1], [a[0] + n[0] * o1, .085, a[1] + n[1] * o1], [0, 1, 0], [[.5, 0], [.5, 0], [.5, 1], [.5, 1]], [1, 1, 1]]); }
  if (plant) { obox(B.white, p, u, H, H + .02, len - .1, T - .1, hexc("#2b2119")); for (let t = -hl + .35; t < hl; t += .62) { const g = .75 + rnd() * .4, q = [p[0] + u[0] * t + n[0] * (rnd() - .5) * T * .4, p[1] + u[1] * t + n[1] * (rnd() - .5) * T * .4];
    c3Fern(q[0], H + .02, q[1], .6 + rnd() * .25, [g * .42, g * .9, g * .3]); } } }
function c3Cap(p, q, T, H, k) { const u = norm2([p[0] - q[0], p[1] - q[1]]), n = [-u[1], u[0]], c = [p[0] - u[0] * .1, p[1] - u[1] * .1], w = Math.max(.5, T * .55);
  obox(B.c3metal, c, u, 0, H + .3, .7, T + .16, CYMET); obox(B.c3metal, c, u, H + .3, H + .38, .56, T, CYTRIM);
  const f = [c[0] + u[0] * .36, c[1] + u[1] * .36]; obox(B.white, [f[0] - u[0] * .01, f[1] - u[1] * .01], n, H * .25, H * .9, T * .6, .03, CYDK); obox(c3NB(k), f, n, H * .3, H * .85, T * .42, .04, [1, 1, 1]);
  gl3Rect([f[0] + u[0] * .06, H * .575, f[1] + u[1] * .06], [n[0] * T * .5, 0, n[1] * T * .5], [0, H * .45, 0], CYN[k].map(v => v * .6)); gl3Pool(f[0] + u[0] * .9, f[1] + u[1] * .9, 1.5, CYN[k].map(v => v * .22));
  COL.push({ x0: c[0] - w, x1: c[0] + w, z0: c[1] - w, z1: c[1] + w, h: H + .38, nodec: true }); }
// thick modular wall along a polyline; neon[i] = colour letter per segment ("-" none); plant[i] = "1" for a planted top
function c3Wall(pts, o = {}) { const { H = 1.75, T = 1.5, col = CYP, neon = "", closed = false, plant = "", ends = "", side = 0, posts = true } = o, P = closed ? [...pts, pts[0]] : pts;
  for (let i = 0; i < P.length - 1; i++) { const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .05) continue; const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1], u[0]], k = Math.max(1, Math.round(L / 1.9)), ml = L / k, pl = plant === "all" || plant[i] === "1";
    for (let j = 0; j < k; j++) c3Mod([a[0] + u[0] * ml * (j + .5), a[1] + u[1] * ml * (j + .5)], u, ml + .02, T, H, col, pl);
    const nk = neon[i]; if (nk && nk !== "-") { const len = Math.min(2.6, L * .55), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; for (const sg of side ? [side] : [-1, 1]) c3Neon(m, u, [n[0] * sg, n[1] * sg], T / 2, H * .52, len, nk); } }
  if (posts && !closed) for (let i = 1; i < P.length - 1; i++) { const p = P[i]; cyl(B.c3metal, p[0], p[1], T * .6, 0, H + .07, 8, hexc("#8d86a0")); cyl(B.white, p[0], p[1], T * .62, 0, .14, 8, CYDK, false); COL.push({ x0: p[0] - T * .48, x1: p[0] + T * .48, z0: p[1] - T * .48, z1: p[1] + T * .48, h: H + .07, nodec: true }); }
  if (!closed) for (const e of [0, 1]) if (ends[e] && ends[e] !== "-") c3Cap(e ? P[P.length - 1] : P[0], e ? P[P.length - 2] : P[1], T, H, ends[e]); }
// planter block: thin modular shell, soil, dense ferns and shrubs, solid top you can stand on
function c3Planter(poly, H = 1.25, neon = "", dens = 1) { c3Wall(poly, { H, T: .7, closed: true, neon, posts: true }); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of poly) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  floorPoly(B.white, poly, H - .06, 4, hexc("#2a2018"));
  const inside = (x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  for (let x = x0 + .5; x < x1 - .3; x += .62 / dens) for (let z = z0 + .5; z < z1 - .3; z += .62 / dens) { if (!inside(x, z)) continue; const g = .7 + rnd() * .45, s = .42 + rnd() * .2;
    const fx = x + (rnd() - .5) * .3, fz = z + (rnd() - .5) * .3, gc = rnd() < .35 ? [g * .55, g * 1.15, g * .32] : [g * .7, g * 1.05, g * .42]; c3Fern(fx, H - .04, fz, .7 + s * .6, gc.map(v => v * .72)); if (rnd() < .3) sphere(B.leaf, fx, H + .12, fz, .22, gc.map(v => v * .5), 5, .6); }
  solidCol(poly, H); }
function c3Crate(x, z, s, col) { box(B.c3crate, x, 0, z, s, s, s, col, s); box(B.c3metal, x, s, z, s * .9, .04, s * .9, col.map(v => v * .8)); COL.push({ x0: x - s / 2, x1: x + s / 2, z0: z - s / 2, z1: z + s / 2, h: s }); }
function c3Barrel(x, z) { cyl(B.white, x, z, .62, 0, 1.25, 18, hexc("#16bfe0")); for (const y of [.28, .9]) cyl(B.c3metal, x, z, .64, y, y + .08, 18, hexc("#9fb0d0"), false); cyl(B.c3nC, x, z, .648, .5, .62, 18, [1, 1, 1], false); cyl(B.c3nC, x, z, .648, 1.08, 1.14, 18, [1, 1, 1], false); cyl(B.white, x, z, .5, 1.25, 1.27, 18, hexc("#1d4fa8")); c3Ring(x, z, .38, .5, 1.275, B.c3nC, 0, Math.PI * 2, 18);
  gl3Pool(x, z, 2.0, [.05, .3, .45]); gl3Rect([x, .85, z], [.95, 0, .0], [0, .7, 0], [.03, .14, .2]); gl3Rect([x, .85, z], [0, 0, .95], [0, .7, 0], [.03, .14, .2]); COL.push({ x0: x - .6, x1: x + .6, z0: z - .6, z1: z + .6, h: 1.27 }); }
function c3Ring(x, z, r0, r1, y, Bt, a0 = 0, a1 = Math.PI * 2, seg = 48, col = [1, 1, 1]) { for (let i = 0; i < seg; i++) { const t0 = a0 + (a1 - a0) * i / seg, t1 = a0 + (a1 - a0) * (i + 1) / seg, P = (t, r) => [x + Math.cos(t) * r, y, z + Math.sin(t) * r];
  quadA(Bt, P(t0, r0), P(t1, r0), P(t1, r1), P(t0, r1), [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], col); } }
function c3Strip(a, b, w, y, Bt, col = [1, 1, 1], glow = null) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1] * w / 2, u[0] * w / 2];
  quadA(Bt, [a[0] - n[0], y, a[1] - n[1]], [b[0] - n[0], y, b[1] - n[1]], [b[0] + n[0], y, b[1] + n[1]], [a[0] + n[0], y, a[1] + n[1]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], col);
  if (glow) gl3Rect([(a[0] + b[0]) / 2, y + .005, (a[1] + b[1]) / 2], [u[0] * (L / 2 + .45), 0, u[1] * (L / 2 + .45)], [-u[1] * (w / 2 + .45), 0, u[0] * (w / 2 + .45)], glow); }
function c3Dashes(pts, k, w = .2) { pts = fillet(pts, 3.2, 10); const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const Tt = cum[cum.length - 1];
  const at = (d) => { let i = 1; while (i < pts.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };
  for (let d = .2; d < Tt - .5; d += 1.15) c3Strip(at(d), at(d + .7), w, .025, k === "Y" ? B.c3dY : c3NB(k), k === "Y" ? hexc("#ffb21c") : [1, 1, 1], CYN[k].map(v => v * .28)); }
function c3Chev(x, z, dir, k, n = 2) { const s = [-dir[1], dir[0]]; for (let j = 0; j < n; j++) { const o = j * .75, tip = [x + dir[0] * (o + .45), z + dir[1] * (o + .45)];
  for (const sg of [-1, 1]) c3Strip([tip[0] - dir[0] * .55 + s[0] * sg * .7, tip[1] - dir[1] * .55 + s[1] * sg * .7], tip, .2, .026, k === "Y" ? B.c3dY : c3NB(k), k === "Y" ? hexc("#ffb21c") : [1, 1, 1], CYN[k].map(v => v * .25)); } }
function c3Frame(x, za, zb, H, k) { for (const z of [za, zb]) { obox(B.c3panel, [x, z], [0, 1], 0, H, .8, .8, CYP); obox(B.c3metal, [x, z], [0, 1], H - .25, H, .9, .9, CYCAP); obox(B.c3metal, [x, z], [0, 1], 0, .2, .9, .9, CYDK);
    for (const sx of [-1, 1]) { obox(c3NB(k), [x + sx * .41, z], [0, 1], .5, H - .6, .14, .03, [1, 1, 1]); gl3Rect([x + sx * .47, H / 2, z], [0, 0, .3], [0, H / 2 - .3, 0], CYN[k].map(v => v * .5)); } COL.push({ x0: x - .45, x1: x + .45, z0: z - .45, z1: z + .45, h: H, nodec: true }); }
  obox(B.c3haz, [x, (za + zb) / 2], [0, 1], H - .1, H + .5, Math.abs(zb - za) + .9, .7, [1, 1, 1]); obox(B.c3metal, [x, (za + zb) / 2], [0, 1], H + .5, H + .62, Math.abs(zb - za) + 1.0, .8, CYCAP); }
function buildCyber() { c3Tex();
  const HX = 52, HZ = 34, HH = 12, PH = 2.3, PT = 1.4;
  const PER = [[-33.5, -21.8], [33.5, -21.8], [39.2, -16.1], [39.2, 16.1], [33.5, 21.8], [-33.5, 21.8], [-39.2, 16.1], [-39.2, -16.1]];
  const MQ = (fn) => { for (const sx of [-1, 1]) for (const sz of [-1, 1]) fn((p) => [p[0] * sx, p[1] * sz], sx, sz); };
  const mp = (m, a) => a.map(m), rv = (m, a) => mp(m, a);
  // hall: concrete floor, corrugated walls, black ceiling, trusses, lights, ducts, neon band, TOSS UP sign
  floorPoly(B.c3conc, [[-HX, -HZ], [HX, -HZ], [HX, HZ], [-HX, HZ]], 0, 4);
  for (const [a, b, n] of [[[-HX, -HZ], [HX, -HZ], [0, 1]], [[HX, -HZ], [HX, HZ], [-1, 0]], [[HX, HZ], [-HX, HZ], [0, -1]], [[-HX, HZ], [-HX, -HZ], [1, 0]]]) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    quadA(B.c3hall, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], HH, b[1]], [a[0], HH, a[1]], [n[0], 0, n[1]], [[0, 0], [L / 4, 0], [L / 4, HH / 4], [0, HH / 4]], [.55, .55, .62]);
    const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; for (let s = 2; s < L - 2; s += 8) { const p = [a[0] + d[0] * s + n[0] * .05, a[1] + d[1] * s + n[1] * .05]; obox(B.c3nV, p, d, 3.0, 3.08, 5.4, .04, [1, 1, 1]); gl3Rect([p[0] + n[0] * .05, 3.04, p[1] + n[1] * .05], [d[0] * 3.2, 0, d[1] * 3.2], [0, .5, 0], [.16, .05, .24]); } }
  quadA(B.c3hall, [-HX, HH, -HZ], [HX, HH, -HZ], [HX, HH, HZ], [-HX, HH, HZ], [0, -1, 0], [[0, 0], [26, 0], [26, 17], [0, 17]], [.22, .22, .26]);
  for (let x = -48; x <= 48; x += 8) { const K = hexc("#26262c"); tube(B.c3roof, [x, 11.4, -HZ], [x, 11.4, HZ], .14, 4, K); tube(B.c3roof, [x, 9.8, -HZ], [x, 9.8, HZ], .12, 4, K);
    for (let z = -HZ, j = 0; z < HZ - 1; z += 2.6, j++) { tube(B.c3roof, [x, 9.8, z], [x, 11.4, z + 2.6], .05, 4, K); tube(B.c3roof, [x, 9.8, z], [x, 11.4, z], .05, 4, K); }
    for (const z of [-24, -12, 0, 12, 24]) { tube(B.c3roof, [x, 9.8, z], [x, 8.9, z], .03, 4, K); cyl(B.c3roof, x, z, .38, 8.45, 8.95, 10, hexc("#1c1c22"), true, .2); cyl(B.c3lamp, x, z, .3, 8.4, 8.45, 10, [1, 1, 1]); gl3Pool(x, z, 4.5, [.035, .035, .04], .015); } }
  for (const z of [-30, -18, -6, 6, 18, 30]) tube(B.c3roof, [-HX, 11.6, z], [HX, 11.6, z], .1, 4, hexc("#26262c"));
  for (const z of [-15, 15]) { tube(B.c3roof, [-HX, 10.6, z], [HX, 10.6, z], .65, 10, hexc("#6e7078")); for (let x = -44; x <= 44; x += 22) obox(B.c3roof, [x, z], [1, 0], 9.4, 10.2, 1.6, 1.2, hexc("#7c7e88")); }
  { const y0 = 2.9, y1 = 10.3, x0 = -8.2, x1 = 8.2, z = -26.2; obox(B.white, [0, z - .25], [1, 0], y0 - .35, y1 + .35, 17.4, .4, hexc("#120e1c")); obox(B.c3nV, [0, z], [1, 0], y1 + .2, y1 + .32, 17.0, .04, [1, 1, 1]); obox(B.c3nV, [0, z], [1, 0], y0 - .32, y0 - .2, 17.0, .04, [1, 1, 1]);
    for (const sx of [-1, 1]) obox(B.c3nC, [sx * 8.55, z], [1, 0], y0 - .2, y1 + .2, .1, .04, [1, 1, 1]);
    quadA(B.c3sign, [x0, y0, z + .02], [x1, y0, z + .02], [x1, y1, z + .02], [x0, y1, z + .02], [0, 0, 1], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
    for (const x of [-6, 6]) tube(B.c3roof, [x, y1 + .35, z - .25], [x, 11.9, z - .25], .03, 4, hexc("#222"));
    gl3Rect([0, (y0 + y1) / 2, z + .06], [10.5, 0, 0], [0, 4.8, 0], [.06, .05, .03]); gl3Rect([0, (y0 + y1) / 2, z + .05], [12, 0, 0], [0, 6, 0], [.03, .012, .05]); gl3Pool(0, -22.4, 7, [.08, .05, .02]);
    // flat logo decal (map-art position: top centre, behind the north perimeter) so the top-down camera reads the logo
    { const lz0 = -18.1, lz1 = -11.9, lx = 6.87, ly = 3.02; quadA(B.c3logo, [-lx, ly, lz1], [lx, ly, lz1], [lx, ly, lz0], [-lx, ly, lz0], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); gl3Pool(0, (lz0 + lz1) / 2, 7, [.05, .03, .08]); }
    for (const sx of [-1, 1]) { const X = sx * 11.5; for (const zz of [-27.5, -19]) obox(B.c3roof, [X, zz], [1, 0], 0, 8.9, .45, .45, hexc("#2a2a30")); obox(B.c3roof, [X, -23.25], [0, 1], 8.6, 9.1, 9, .5, hexc("#2a2a30"));
      for (let zz = -27; zz <= -19.5; zz += 1.1) tube(B.c3roof, [X, 8.6, zz], [X, 9.1, zz + .55], .03, 3, hexc("#3a3a40"));
      for (const zz of [-25.5, -23, -20.5]) { const L0 = [X - sx * .1, 8.1, zz], T0 = [sx * 3.0, (y0 + y1) / 2 + (zz + 23) * .3, z + .15], dv = sub(T0, L0); cyl(B.c3roof, L0[0], L0[2], .26, 8.15, 8.6, 10, hexc("#1d1d22")); cyl(B.c3lamp, L0[0], L0[2], .22, 8.1, 8.15, 10, [1, 1, 1]);
        const ax = norm(dv), r1 = norm(cross(ax, [0, 1, 0])), r2 = norm(cross(ax, r1)), N = 14;
        for (let q = 0; q < N; q++) { const t0 = q / N * Math.PI * 2, t1 = (q + 1) / N * Math.PI * 2, rr = t => [r1[0] * Math.cos(t) + r2[0] * Math.sin(t), r1[1] * Math.cos(t) + r2[1] * Math.sin(t), r1[2] * Math.cos(t) + r2[2] * Math.sin(t)];
          const A = add(L0, rr(t0).map(v => v * .2)), Bq = add(L0, rr(t1).map(v => v * .2)), C = add(T0, rr(t1).map(v => v * 1.7)), D = add(T0, rr(t0).map(v => v * 1.7)), nn = rr((t0 + t1) / 2);
          GLOW.H.quad(A, Bq, C, D, nn, [[0, .02], [1, .02], [1, .98], [0, .98]], [.045, .042, .034]); GLOW.H.quad(D, C, Bq, A, nn.map(v => -v), [[0, .98], [1, .98], [1, .02], [0, .02]], [.045, .042, .034]); } } } }
  // arena floor: polished dark slate, darker strip under the perimeter, outer concrete apron
  floorPoly(B.c3floor, [[-34, -22.4], [34, -22.4], [39.8, -16.4], [39.8, 16.4], [34, 22.4], [-34, 22.4], [-39.8, 16.4], [-39.8, -16.4]], .01, 2.0, [1, 1, 1]);
  // perimeter: tall climbable modular wall, planted corner chamfers, neon bays, raised blocks, perimeter planters, pink doors
  { const n0 = COL.length; c3Wall(PER, { H: PH, T: PT, col: hexc("#8467c0"), closed: true, plant: "-1-1-1-1" }); for (let i = n0; i < COL.length; i++) COL[i].perim = true; }
  for (const [x, z, n, k] of [[-29, -21.8, [0, 1], "C"], [-22, -21.8, [0, 1], "P"], [-11.5, -21.8, [0, 1], "B"], [11.5, -21.8, [0, 1], "B"], [22, -21.8, [0, 1], "P"], [29, -21.8, [0, 1], "C"],
    [-29, 21.8, [0, -1], "C"], [-22, 21.8, [0, -1], "P"], [-11.5, 21.8, [0, -1], "B"], [11.5, 21.8, [0, -1], "B"], [22, 21.8, [0, -1], "P"], [29, 21.8, [0, -1], "C"],
    [-39.2, -13.8, [1, 0], "C"], [-39.2, -9.5, [1, 0], "Y"], [-39.2, 9.5, [1, 0], "Y"], [-39.2, 13.8, [1, 0], "C"], [-39.2, -3, [1, 0], "B"], [-39.2, 3, [1, 0], "B"],
    [39.2, -13.8, [-1, 0], "C"], [39.2, -9.5, [-1, 0], "Y"], [39.2, 9.5, [-1, 0], "Y"], [39.2, 13.8, [-1, 0], "C"], [39.2, -3, [-1, 0], "P"], [39.2, 3, [-1, 0], "P"]]) c3Neon([x, z], [-n[1], n[0]], n, PT / 2, 1.35, 2.4, k);
  MQ((m, sx, sz) => { const blk = m([-25.5, -21.05]); c3Mod(blk, [1, 0], 3.0, .9, 2.4, hexc("#8a66d6"), false); c3Neon(blk, [1, 0], [0, sz], .45, 1.7, 1.6, "V");
    c3Planter(rv(m, [[-19.8, -21.1], [-13.8, -21.1], [-13.8, -17.0], [-19.8, -17.0]]), 1.25, "--Y-");
    c3Planter(rv(m, [[-7.0, -21.1], [-2.6, -21.1], [-2.6, -17.6], [-7.0, -17.6]]), 1.2, ""); });
  for (const sz of [-1, 1]) { const z = sz * 21.05; obox(B.white, [0, z], [1, 0], 0, 2.5, 2.0, .2, hexc("#2a1438")); for (const sx of [-1, 1]) { obox(B.c3metal, [sx * 1.15, z], [1, 0], 0, 2.8, .32, .5, CYMET); obox(B.neonP, [sx * 1.15, z - sz * .26], [1, 0], .2, 2.6, .12, .03, [1, 1, 1]); gl3Rect([sx * 1.15, 1.4, z - sz * .32], [.3, 0, 0], [0, 1.4, 0], [.4, .06, .26]); }
    obox(B.neonP, [0, z - sz * .26], [1, 0], 2.62, 2.74, 2.4, .03, [1, 1, 1]); obox(B.c3metal, [0, z], [1, 0], 2.8, 2.95, 2.8, .55, CYCAP); gl3Pool(0, z - sz * 1.4, 2.2, [.3, .04, .2]); }
  // spawn chambers (blue west, pink east): tall walls, glowing tile floor, target reticle, hazard sill, gate frame, lit corridor
  for (const sx of [-1, 1]) { const k = sx < 0 ? "B" : "P", kc = sx < 0 ? "C" : "P", SP = sx < 0 ? B.c3spB : B.c3spP, X = (x) => x * -sx;
    for (const sz of [-1, 1]) { const w = [[-38.5, -6.4], [-32.6, -6.4], [-29.9, -3.7], [-29.4, -1.75]].map(p => [X(p[0]), p[1] * sz]); c3Wall(w, { H: PH, T: PT, col: hexc("#8467c0"), neon: k + k + "-", ends: "-O" });
      const lp = [X(-35.4), -6.4 * sz]; obox(B.c3nY, [lp[0], lp[1]], [1, 0], PH + .05, PH + .6, .5, .5, [1, 1, 1]); obox(B.c3metal, [lp[0], lp[1]], [1, 0], PH + .6, PH + .7, .62, .62, CYCAP); gl3Pool(lp[0], lp[1] - sz * 1.2, 2.2, [.28, .18, .02]); }
    const oct = [[-38.5, -5.7], [-32.9, -5.7], [-30.5, -3.3], [-30.1, -1.6], [-30.1, 1.6], [-30.5, 3.3], [-32.9, 5.7], [-38.5, 5.7]].map(p => [X(p[0]), p[1]]); floorPoly(SP, sx < 0 ? oct : oct.slice().reverse(), .02, 1.0, [.45, .5, .62]);
    const cx = X(-34.6), RC = CYN[kc].map(v => v * .7); c3Ring(cx, 0, 2.25, 2.42, .035, c3NB(kc), 0, Math.PI * 2, 48, RC); c3Ring(cx, 0, 1.0, 1.12, .035, c3NB(kc), 0, Math.PI * 2, 48, RC); c3Ring(cx, 0, 0, .22, .035, c3NB(kc), 0, Math.PI * 2, 16, RC);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c3Strip([cx + dx * .55, dz * .55], [cx + dx * 3.0, dz * 3.0], .1, .036, c3NB(kc), RC); gl3Pool(cx, 0, 4.6, CYN[kc].map(v => v * .12));
    { const hx = X(-29.25); quadA(B.c3haz, [hx - .35, .03, -1.75], [hx + .35, .03, -1.75], [hx + .35, .03, 1.75], [hx - .35, .03, 1.75], [0, 1, 0], [[0, 0], [1, 0], [1, 3], [0, 3]], [1, 1, 1]); c3Frame(hx, -1.95, 1.95, 3.2, kc); }
    c3Strip([X(-28.6), 0], [X(-23.4), 0], .55, .03, B.neon, [1, 1, 1], [.05, .25, .32]); for (let x = 0; x < 4; x++) c3Strip([X(-28.4 + x * 1.3), -.9], [X(-27.8 + x * 1.3), -.9], .12, .03, B.neon); }
  // interior maze, traced per quadrant then mirrored (east/west and north/south)
  MQ((m, sx, sz) => { const W = (pts, o) => c3Wall(mp(m, pts), o);
    c3Planter(rv(m, [[-32.7, -14.6], [-26.2, -14.6], [-26.2, -11.4], [-29.8, -11.4], [-29.8, -8.0], [-32.7, -8.0]]), 1.25, "--Y---");
    W([[-30.3, -8.0], [-30.3, -7.0]], { H: 1.6, T: .65, neon: "C" });
    W([[-22.8, -15.0], [-19.2, -15.0], [-16.7, -11.6]], { neon: "BP" });
    c3Planter(rv(m, [[-17.6, -11.2], [-12.4, -11.2], [-12.4, -7.0], [-17.6, -7.0]]), 1.2, "--C-");
    W([[-12.6, -8.2], [-9.6, -5.1], [-9.6, -4.4]], { neon: "P-", ends: "-Y" });
    W([[-10.6, -21.1], [-9.2, -18.4], [-7.6, -15.6], [-7.0, -14.6], [-3.6, -14.6]], { neon: "-C-P" });
    W([[-3.05, -15.4], [-3.05, -10.3]], { H: 1.8, T: .9, neon: "C", ends: "-Y" });
    W([[-7.7, -11.2], [-6.1, -9.6]], { H: 1.25, T: 1.0, neon: "Y" }); W([[-5.2, -10.6], [-5.2, -5.9]], { H: 1.6, T: 1.1, neon: "P" });
    W([[-27.2, -7.7], [-25.0, -7.7], [-22.4, -4.8], [-22.4, -3.8]], { neon: "-P-", ends: "-Y" });
    W([[-18.4, -4.8], [-18.4, -2.4]], { H: 1.6, T: 1.2, neon: "P" });
    for (const p of [[-23.75, -9.5], [-21.8, -9.5]]) { const q = m(p); c3Crate(q[0], q[1], 1.9, hexc("#f2b628")); }
    for (const p of [[-13.6, -14.8], [-12.2, -13.4]]) { const q = m(p); c3Barrel(q[0], q[1]); }
    // central star ring quarter arc with lit end posts
    { const a0 = sx > 0 ? (sz > 0 ? 204 : 107) : (sz > 0 ? 287 : 24), arc3 = []; for (let i = 0; i <= 6; i++) { const t = (a0 + 49 * i / 6) * Math.PI / 180; arc3.push([Math.cos(t) * 6.8, Math.sin(t) * 6.8]); } c3Wall(arc3, { H: 1.05, T: .95, neon: "CCCCCC", ends: "YY" }); }
    // golden corner loop: dashed floor path with chevrons
    c3Dashes(mp(m, [[-35, -9.8], [-35, -13.0], [-33.2, -16.4], [-30.4, -17.7], [-27.0, -17.7]]), "Y"); { const a = m([-35, -9.6]), b = m([-26.4, -17.7]); c3Chev(a[0], a[1], [0, sz], "Y"); c3Chev(b[0], b[1], [sx, 0], "Y"); }
    { const h = m([0, -13.9]); if (sx < 0) { quadA(B.c3haz, [-2.6, .03, h[1] - .35], [2.6, .03, h[1] - .35], [2.6, .03, h[1] + .35], [-2.6, .03, h[1] + .35], [0, 1, 0], [[0, 0], [5, 0], [5, 1], [0, 1]], [1, 1, 1]); c3Chev(0, m([0, -11.6])[1], [0, sz], "C"); } } });
  for (const sx of [-1, 1]) { c3Planter(sx < 0 ? [[-21.6, -1.6], [-18.6, -1.6], [-18.6, 1.6], [-21.6, 1.6]] : [[18.6, -1.6], [21.6, -1.6], [21.6, 1.6], [18.6, 1.6]], 1.2, "");
    c3Crate(sx * 13.7, 0, 2.0, hexc("#2f7fe0")); c3Crate(sx * 11.65, 0, 2.0, hexc("#2f7fe0")); c3Crate(sx * 13.6, -3.4, 1.9, hexc("#f2b628")); }
  // centre: dark medallion, steel rim, violet neon ring, gold star, cyan floor dashes
  cyl(B.c3metal, 0, 0, 3.9, 0, .2, 48, hexc("#4a4656")); cyl(B.white, 0, 0, 3.98, 0, .06, 48, CYDK, false); disk(B.white, 0, 0, 3.62, 3.62, .205, 48, [.06, .055, .08]); c3Ring(0, 0, 3.66, 3.86, .207, B.c3nV, 0, Math.PI * 2, 64); c3Ring(0, 0, 2.55, 2.72, .21, B.c3nV, 0, Math.PI * 2, 64); gl3Pool(0, 0, 5.2, [.13, .03, .22], .22); COL.push({ x0: -3.3, x1: 3.3, z0: -3.3, z1: 3.3, h: .2, nodec: true });
  disk(B.c3star, 0, 0, 2.45, 2.45, .215, 40, [1, 1, 1]); for (let i = 0; i < 16; i++) { if (i % 4 === 0) continue; const t = i / 16 * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); c3Strip([c * 4.2 - s * .5, s * 4.2 + c * .5], [c * 4.2 + s * .5, s * 4.2 - c * .5], .14, .03, B.neon, [1, 1, 1], [.04, .2, .26]); }
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c3Strip([dx * 4.4, dz * 4.4], [dx * 8.6, dz * 8.6], .16, .03, B.neon, [1, 1, 1], [.05, .25, .32]);
  for (const sx of [-1, 1]) { const kc = sx > 0 ? "P" : "B", x = sx * 8.9; c3Frame(x, -1.75, 1.75, 2.35, kc); c3Frame(sx * 10.25, -1.75, 1.75, 2.35, kc);
    for (const zz of [-1.75, 1.75]) { obox(B.c3panel, [sx * 9.575, zz], [1, 0], 0, 2.35, 1.35, .5, CYP); obox(c3NB(kc), [sx * 9.575, zz - Math.sign(zz) * .27], [1, 0], .3, 2.0, 1.1, .03, [1, 1, 1]); }
    const fx = sx * 10.63; quadA(B.c3tgt, [fx, .15, sx * 1.45], [fx, .15, -sx * 1.45], [fx, 2.25, -sx * 1.45], [fx, 2.25, sx * 1.45], [-sx, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], CYN[kc].map(v => Math.min(1, v + .15)));
    gl3Rect([fx - sx * .08, 1.2, 0], [0, 0, 1.8], [0, 1.3, 0], CYN[kc].map(v => v * .6)); gl3Pool(sx * 9.4, 0, 2.6, CYN[kc].map(v => v * .35)); c3Strip([sx * 7.3, 0], [sx * 10.5, 0], .3, .03, c3NB(kc), [1, 1, 1], CYN[kc].map(v => v * .3)); }
  // ref 04 / ref 07 portal frames across the golden corner-loop lanes, mirrored to all four corners
  MQ((m, sx, sz) => { c3Portal(m([-38.05, -12.3]), m([-33.2, -12.3]), sx < 0 ? "C" : "P"); c3Portal(m([-31.3, -20.65]), m([-31.3, -15.5]), "B");
    const b3 = m([-14.9, -13.9]); c3Barrel(b3[0], b3[1]); const c4 = m([-20.4, -9.7]); c3Crate(c4[0], c4[1], 1.1, hexc("#f28a1c")); });
  // hard glass barrier ~6.1 m (20 ft) beyond the perimeter's outer face
  { const OFF = PT / 2 + 6.1, G = PER.map((p, i) => { const a = PER[(i + PER.length - 1) % PER.length], b = PER[(i + 1) % PER.length], n1 = norm2([p[1] - a[1], a[0] - p[0]]), n2 = norm2([b[1] - p[1], p[0] - b[0]]), mm2 = norm2([n1[0] + n2[0], n1[1] + n2[1]]), k = OFF / Math.max(.5, mm2[0] * n1[0] + mm2[1] * n1[1]); return [p[0] + mm2[0] * k, p[1] + mm2[1] * k]; }), n0 = COL.length;
    for (let i = 0; i < G.length; i++) { const a = G[i], b = G[(i + 1) % G.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.round(L / 4.2)); for (let j = 0; j < k; j++) glassPanel(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k, a[0] + (b[0] - a[0]) * (j + 1) / k, a[1] + (b[1] - a[1]) * (j + 1) / k, 4.8); }
    for (let i = n0; i < COL.length; i++) { COL[i].hard = true; COL[i].nodec = true; COL[i].h = Math.max(COL[i].h, 4.8); } window.__cyGlass = G; }
  for (const k in B) B[k].upload(); for (const k in GLOW) GLOW[k].upload(); }
const MAP = qs.get("map") === "map02" ? "map02" : qs.get("map") === "map03" ? "map03" : "map01", MAPNAME = MAP === "map02" ? "TWO-LEVEL FORTRESS" : MAP === "map03" ? "CYBER RING" : "FAMILY PARK";
const ORB_PADS = MAP === "map03" ? [[0, 0], [-35, -12.5], [35, -12.5], [-35, 12.5], [35, 12.5]] : MAP === "map02" ? [[0, 0], [-40.7, -18.9], [40.7, -18.9], [-40.7, 17.9], [40.7, 17.9]] : [[0, -36.5], [-41, 11], [41, 11], [0, 35.5], [0, -10]];
const LIM = MAP === "map03" ? [47, 30] : MAP === "map02" ? [64.2, 57.2] : [69, 49], LVPLIM = MAP === "map03" ? [40, 24] : MAP === "map02" ? [68, 60] : [70, 50];
// pass 4: map03-only photoreal material program (the shared P_MAIN above is untouched)
const P_CY4 = prog(COMMON + `layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aCol;
uniform mat4 uVP, uM, uLVP, uLVPF; out vec3 vW, vN, vC; out vec2 vUv; out vec4 vL, vLF;
void main(){ vec4 w=uM*vec4(aPos,1.); vec3 n=normalize(mat3(uM)*aNor); vW=w.xyz; vN=n; vC=aCol; vUv=aUv; vL=uLVP*vec4(w.xyz+n*.035,1.); vLF=uLVPF*vec4(w.xyz+n*.12,1.); gl_Position=uVP*w; }`,
 COMMON + PD + `in vec3 vW, vN, vC; in vec2 vUv; in vec4 vL, vLF;
uniform sampler2D uTex; uniform highp sampler2DShadow uShadow, uShadowF;
uniform vec3 uSun, uSunCol, uSky, uGround, uFog, uEye, uEmit; uniform float uFogD, uSpec, uRough, uBump, uMacro, uAlpha, uExp; out vec4 o;
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float sN(float b, out float wgt){ vec3 p=vL.xyz/vL.w*.5+.5; vec2 e=abs(p.xy-.5)*2.; float m=max(e.x,e.y); wgt=1.-smoothstep(.82,.97,m); if(m>=1.||p.z>=1.) { wgt=0.; return 1.; }
  float a=h21(gl_FragCoord.xy)*6.2832, ca=cos(a), sa=sin(a); float s=0.; for(int i=0;i<12;i++){ vec2 d=vec2(ca*PD[i].x-sa*PD[i].y, sa*PD[i].x+ca*PD[i].y); s+=texture(uShadow, vec3(p.xy+d*(2.6/2048.), p.z-b)); } return s/12.; }
float sF(float b){ vec3 p=vLF.xyz/vLF.w*.5+.5; if(p.x<=0.||p.x>=1.||p.y<=0.||p.y>=1.||p.z>=1.) return 1.; float s=0.; for(int i=0;i<6;i++) s+=texture(uShadowF, vec3(p.xy+PD[i]*(1.7/2048.), p.z-b*1.6)); return s/6.; }
void main(){
  vec4 tx=texture(uTex,vUv); if(tx.a<uAlpha) discard;
  vec3 ng=normalize(vN); if(!gl_FrontFacing) ng=-ng; vec3 n=ng;
  if(uBump>0.){ float l=dot(tx.rgb,vec3(.299,.587,.114))*uBump; vec3 px=dFdx(vW), py=dFdy(vW); float dx=dFdx(l), dy=dFdy(l); vec3 r1=cross(py,n), r2=cross(n,px); float det=dot(px,r1); vec3 gr=sign(det)*(dx*r1+dy*r2); n=normalize(abs(det)*n-gr); }
  vec3 base=lin(tx.rgb)*lin(vC);
  float mac=vn(vW.xz*.11)*.55+vn(vW.xz*.037)*.45; base*=mix(1.,.74+.48*mac,uMacro);
  float lum=dot(base,vec3(.2126,.7152,.0722)); base=mix(vec3(lum),base,.97);
  float nl=dot(ng,uSun); float ndl=max(dot(n,uSun),0.);
  float b=.00022+.0010*(1.-clamp(nl,0.,1.)); float w; float shn=sN(b,w); float sh=mix(sF(b),shn,w); if(uExp<0.) sh=shn; sh*=smoothstep(-.02,.1,nl);
  float vert=1.-abs(ng.y); float ao=mix(1.,.42+.58*smoothstep(0.,1.1,vW.y),vert*.9); ao*=.78+.22*(ng.y*.5+.5);
  vec3 amb=mix(uGround,uSky,n.y*.5+.5)*ao;
  vec3 v=normalize(uEye-vW), hv=normalize(uSun+v); float r=max(uRough,.08), a2=r*r*r*r; float nh=max(dot(n,hv),0.); float dd=nh*nh*(a2-1.)+1.; float D=min(a2/(3.14159*dd*dd),30.); float F=.04+.96*pow(1.-max(dot(hv,v),0.),5.); float Fv=.04+.96*pow(1.-max(dot(n,v),0.),5.);
  // pass 4 photoreal (map03 only): GGX dielectrics, sky/ground environment reflection on glossy surfaces (polished floor), ACES tonemap kept below
  float up=clamp(reflect(-v,n).y*.5+.5,0.,1.); vec3 env=mix(uGround*1.6,uSky*1.35,pow(up,.7));
  float gloss=1.-r; vec3 Fr=vec3(.04)+.96*pow(1.-max(dot(hv,v),0.),5.);
  vec3 kd=base*(1.-Fr);
  vec3 c=kd*(amb*.9+uSunCol*ndl*sh)*.62 + uSunCol*D*Fr*.48*ndl*sh*uSpec;
  c+=env*(vec3(.04)+.96*pow(1.-max(dot(n,v),0.),5.))*uSpec*(.25+.75*gloss*gloss)*ao*1.6;
  c+=lin(uEmit)*base*2.2;
  c*=uExp; c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); c=pow(clamp(c,0.,1.),vec3(1./2.2));
  float d=length(uEye-vW); c=mix(c,uFog,(1.-exp(-d*uFogD))*.92);
  o=vec4(c, uAlpha>0.?tx.a:1.); }`);
const P_MAIN_USE = MAP === "map03" ? P_CY4 : P_MAIN;
if (MAP === "map02") buildFortress(); else if (MAP === "map03") buildCyber(); else buildFamilyPark();
const P_GLOW = MAP === "map03" ? prog(COMMON + "layout(location=0) in vec3 aPos; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aCol; uniform mat4 uVP; out vec2 vUv; out vec3 vC; void main(){ vUv=aUv; vC=aCol; gl_Position=uVP*vec4(aPos,1.); }", COMMON + "in vec2 vUv; in vec3 vC; uniform float uMode; out vec4 o; void main(){ float a; if(uMode<.5) a=pow(1.-clamp(vUv.y,0.,1.),2.2)*smoothstep(0.,.3,vUv.x)*smoothstep(1.,.7,vUv.x); else if(uMode<1.5){ float r=length(vUv*2.-1.); a=pow(max(0.,1.-r),2.); } else { vec2 q=abs(vUv*2.-1.); a=pow(max(0.,1.-q.x),1.3)*pow(max(0.,1.-q.y),1.3); } o=vec4(vC*a,1.); }") : null;
const SPAWN_A = MAP === "map03" ? [-34.5, -3] : MAP === "map02" ? [-48, -39.5] : [-47.5, -30], SPAWN_B = MAP === "map03" ? [34.5, -3] : MAP === "map02" ? [48, -39.5] : [47.5, -30];

// dynamic meshes
const ballMesh = (() => { const b = new Batch(TEX.white, { spec: .9 }); sphere(b, 0, 0, 0, 1, [1, 1, 1], 16); return b.upload(); })();
const orbMesh = (() => { const b = new Batch(TEX.white, { spec: 1 }); sphere(b, 0, 0, 0, 1, [1, 1, 1], 14); return b.upload(); })();
const quadVao = (() => { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-.5, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, .5, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, .5, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -.5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 44, 0); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 44, 24); const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW); gl.bindVertexArray(null); return vao; })();
const blobMesh = (() => { const b = new Batch(TEX.white); disk(b, 0, 0, 1, 1, 0, 24, [0, 0, 0]); return b.upload(); })();

// shadow map
const shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
const shadowFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
const SUN = MAP === "map03" ? norm([-.24, 1, .18]) : norm([-.5, .6, .44]);
const SH_HALF = 34, LV = lookAt(mul(SUN, 110), [0, 0, 0], [0, 1, 0]); let LVP = mm(ortho(-SH_HALF, SH_HALF, -SH_HALF, SH_HALF, 1, 230), LV);
const LVPF = mm(ortho(-100, 100, -100, 100, 1, 260), lookAt(mul(SUN, 130), [0, 0, 0], [0, 1, 0]));
const shadowTexF = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTexF); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
const shadowFboF = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFboF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTexF, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
function updateLVP() { const p = player || { x: 0, z: 0 }; const cx = clamp(p.x + Math.sin(cam.yaw) * 20, -LVPLIM[0], LVPLIM[0]), cz = clamp(p.z - Math.cos(cam.yaw) * 20, -LVPLIM[1], LVPLIM[1]);
  const lx = LV[0] * cx + LV[8] * cz + LV[12], ly = LV[1] * cx + LV[9] * cz + LV[13], t = 2 * SH_HALF / SHADOW_SIZE; const sx = Math.round(lx / t) * t, sy = Math.round(ly / t) * t;
  LVP = mm(ortho(sx - SH_HALF, sx + SH_HALF, sy - SH_HALF, sy + SH_HALF, 1, 230), LV); }
const DEC = { lin: new Batch(TEX.aoLin), rad: new Batch(TEX.aoRad) };
(() => { const Y = .085; for (const q of WALLDEC) DEC.lin.quad(...q); for (const c of COL) { if (c.h < .25 || c.nodec) continue; const w = Math.min(1.0, .35 + c.h * .28), k = [1, 1, 1], U = [[.5, 0], [.5, 0], [.5, 1], [.5, 1]];
    DEC.lin.quad([c.x0, Y, c.z0 - w], [c.x0, Y, c.z1 + w], [c.x0 - w, Y, c.z1 + w], [c.x0 - w, Y, c.z0 - w], [0, 1, 0], U, k);
    DEC.lin.quad([c.x1, Y, c.z0 - w], [c.x1, Y, c.z1 + w], [c.x1 + w, Y, c.z1 + w], [c.x1 + w, Y, c.z0 - w], [0, 1, 0], U, k);
    DEC.lin.quad([c.x0, Y, c.z0], [c.x1, Y, c.z0], [c.x1, Y, c.z0 - w], [c.x0, Y, c.z0 - w], [0, 1, 0], U, k);
    DEC.lin.quad([c.x0, Y, c.z1], [c.x1, Y, c.z1], [c.x1, Y, c.z1 + w], [c.x0, Y, c.z1 + w], [0, 1, 0], U, k); }
  for (const [x, z, s] of TREES) { const r = 2.6 * s; DEC.rad.quad([x - r, .01, z - r], [x + r, .01, z - r], [x + r, .01, z + r], [x - r, .01, z + r], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); }
  DEC.lin.upload(); DEC.rad.upload(); })();
const decalQuad = (() => { const b = new Batch(TEX.aoRad); b.quad([-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]); return b.upload(); })();
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const FOG = qs.get("map") === "map03" ? hexc("#0c0a13") : hexc("#c2d2e2");

// ---------------------------------------------------------------- characters (camera-facing sprites from the v0.25.0 roster)
let CAST = []; const spriteTex = new Map(), portraits = new Map();
async function loadImg(src, opt) { const r = await fetch(src); return opt ? createImageBitmap(await r.blob(), opt) : createImageBitmap(await r.blob()); }
async function charTex(id) { if (spriteTex.has(id)) return spriteTex.get(id); const c = CAST[id - 1]; const views = await Promise.all(c.views.map(v => loadImg("assets/characters/" + v.file, MODE29 && id !== S.sel + 1 ? { resizeHeight: 360, resizeQuality: "high" } : undefined)));
  const t = views.map(im => { const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return { tex: tx, asp: im.width / im.height }; });
  spriteTex.set(id, t); return t; }

// ---------------------------------------------------------------- game state
const S = { scene: "loading", sel: 0, t: 0, timeLeft: 180, score: [0, 0], countdown: 0, feed: [], stats: { throws: 0, hits: 0, orbs: 0, tagged: 0 }, diag: qs.has("diag"), msg: "", over: null };
const MODE29 = qs.get("mode") === "29v29", SPECT = qs.has("spectate"), AIV = ["legacy", "v1"].includes(qs.get("ai")) ? qs.get("ai") : "v2", AIVB = ["legacy", "v1", "v2"].includes(qs.get("aiB")) ? qs.get("aiB") : AIV, AIUSE2 = AIV === "v2" || AIVB === "v2";
import { createModes, resolveMode, modeKey, TEAM_COLORS, MODES } from "./modes.js";
const MODER = resolveMode(qs);
let GM = null; const gmMake = () => createModes({ S, actors, balls, orbs, MAP, rnd, makeActor, throwBall, sfx: (k) => sfx(k), aiGrid: () => aiGrid(), SPAWN_A, SPAWN_B, LIM, DT, CAST: () => CAST, ORB_PADS: () => ORB_PADS,
  player0: (id) => { player = makeActor(id, 0, 0, 0); actors.push(player); cam.yaw = Math.atan2(player.x, player.z) + Math.PI; player.auto = SPECT; return player; } });
const MATCH_SECONDS = 180, WIN_SCORE = MODE29 ? 150 : 15;
const actors = [], balls = [], orbs = ORB_PADS.map(([x, z]) => ({ x, z, alive: true, t: 0 }));
GM = MODER && !MODER.builtin ? gmMake() : null; if (GM) GM.setRules(MODER);
let player = null; const cam = { yaw: 0.6, pitch: -0.18, pos: [0, 5, 10], dir: [0, 0, -1] };
function makeActor(charId, team, x, z) { return { charId, team, x, z, y: 0, vx: 0, vz: 0, face: team ? Math.PI * .75 : -Math.PI / 4, shields: 3, down: 0, flash: 0, cool: 1 + rnd() * 2, throwPose: 0, vy: 0, climbing: 0, walk: 0, target: null, wander: null, m: aiNewMetrics() }; }
function resetMatch() { actors.length = 0; balls.length = 0; S.score = [0, 0]; S.timeLeft = MATCH_SECONDS; S.feed = []; S.stats = { throws: 0, hits: 0, orbs: 0, tagged: 0 }; S.over = null;
  player = makeActor(S.sel + 1, 0, SPAWN_A[0] + 2, SPAWN_A[1] + 3); actors.push(player); cam.yaw = Math.atan2(-(0 - player.x), (0 - player.z)) + Math.PI; 
  if (MODE29) { // 29 v 29 full-roster clash: all 58 characters, the selected one leads team A (AI-driven with ?spectate)
    const ids = [S.sel + 1, ...Array.from({ length: 58 }, (_, i) => i + 1).filter(i => i !== S.sel + 1)], sl = aiGrid().slots; player.x = sl[0][0][0]; player.z = sl[0][0][1]; player.auto = SPECT;
    for (let k = 1; k < 58; k++) { const t = k < 29 ? 0 : 1, j = t ? k - 29 : k, p = sl[t][j % sl[t].length]; actors.push(makeActor(ids[k], t, p[0], p[1])); }
    AI.t0 = S.t; AI.samples.length = 0; AI.cal = [null, null]; }
  else { AI.t0 = S.t; AI.samples.length = 0; AI.cal = [null, null]; player.auto = SPECT;
  const pool = [2, 3, 4, 11].filter(i => i !== S.sel + 1).slice(0, 3); pool.forEach((id, k) => actors.push(makeActor(id, 1, SPAWN_B[0] - 3 + k * 3, SPAWN_B[1] + 4))); }
  for (const o of orbs) { o.alive = true; o.t = 0; }
  if (MODER && !MODER.builtin) GM.setupSolo(S.sel); }

// collision helpers
// climbing: interior colliders up to CLIMB_MAX are climbable by walking into them; perimeter (hard) colliders always block at any height
const STEP = .4, CLIMB_V = 4.2, GRAV = 22, CLIMB_MAX = 2.4, JUMP_V = 6.5;
// collision broadphase (29 v 29 needs it: 58 actors x ~1500 colliders): 4 m buckets of collider indices, colliders registered with a
// 0.5 m margin; queries return indices in COL order, so pushOut / supportAt / ball bounces visit the same colliders in the same order
const CG = { n: -1, cs: 2, X0: 0, Z0: 0, NX: 0, NZ: 0, b: null, st: null, sn: 0, out: [] };
function cgBuild() { CG.n = COL.length; let a = Infinity, b = Infinity, c2 = -Infinity, d = -Infinity; for (const c of COL) { a = Math.min(a, c.x0); b = Math.min(b, c.z0); c2 = Math.max(c2, c.x1); d = Math.max(d, c.z1); }
  if (!COL.length) { a = b = -1; c2 = d = 1; } CG.X0 = a - 2; CG.Z0 = b - 2; CG.NX = Math.ceil((c2 - a + 4) / CG.cs) + 1; CG.NZ = Math.ceil((d - b + 4) / CG.cs) + 1; CG.b = Array.from({ length: CG.NX * CG.NZ }, () => []); CG.st = new Uint32Array(COL.length);
  COL.forEach((c, n) => { const i0 = cgI(c.x0 - .5), i1 = cgI(c.x1 + .5), k0 = cgK(c.z0 - .5), k1 = cgK(c.z1 + .5); for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) CG.b[i * CG.NZ + k].push(n); }); }
const cgI = (x) => Math.max(0, Math.min(CG.NX - 1, Math.floor((x - CG.X0) / CG.cs))), cgK = (z) => Math.max(0, Math.min(CG.NZ - 1, Math.floor((z - CG.Z0) / CG.cs)));
function colBox(x0, z0, x1, z1) { if (CG.n !== COL.length) cgBuild(); const o = CG.out; o.length = 0; const sn = ++CG.sn; let multi = false; const i0 = cgI(x0), i1 = cgI(x1), k0 = cgK(z0), k1 = cgK(z1); multi = i1 > i0 || k1 > k0;
  for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) for (const n of CG.b[i * CG.NZ + k]) if (CG.st[n] !== sn) { CG.st[n] = sn; o.push(n); } if (multi) o.sort((p, q) => p - q); return o; }
function colSeg(x0, z0, x1, z1) { if (CG.n !== COL.length) cgBuild(); const o = CG.out; o.length = 0; const sn = ++CG.sn, L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L)); let pc = -1;
  for (let s = 0; s <= n; s++) { const t = s / n, ci = cgI(x0 + (x1 - x0) * t) * CG.NZ + cgK(z0 + (z1 - z0) * t); if (ci === pc) continue; pc = ci; for (const m of CG.b[ci]) if (CG.st[m] !== sn) { CG.st[m] = sn; o.push(m); } } return o; }
// broadphase pushOut is exact: a collider outside the query box can only matter once the actor has been pushed > 0.8 m on an axis; if that
// ever happens the state is restored and the original full scan runs instead
function pushOut(a, r = .45) { const sx = a.x, sz = a.z, st = a.touch, stn = a.tn, sh = a.hitHard; if (pushOutL(a, r, colBox(a.x - r - .8, a.z - r - .8, a.x + r + .8, a.z + r + .8), sx, sz)) return; a.x = sx; a.z = sz; a.touch = st; a.tn = stn; a.hitHard = sh; pushOutL(a, r, null, sx, sz); }
function pushOutL(a, r, list, sx, sz) { const ay = a.y || 0, nn = list ? list.length : COL.length; for (let qi = 0; qi < nn; qi++) { if (list && (Math.abs(a.x - sx) > .8 || Math.abs(a.z - sz) > .8)) return false; const c = COL[list ? list[qi] : qi]; if ((!c.hard && c.h <= ay + STEP) || (c.y0 || 0) >= ay + 1.9) continue; const nx = clamp(a.x, c.x0, c.x1), nz = clamp(a.z, c.z0, c.z1), dx = a.x - nx, dz = a.z - nz, d2 = dx * dx + dz * dz; if (d2 < r * r) { let ux = 0, uz = 0; if (d2 > 1e-9) { const d = Math.sqrt(d2); ux = dx / d; uz = dz / d; a.x = nx + ux * r; a.z = nz + uz * r; } else { const l = a.x - c.x0, rr = c.x1 - a.x, t = a.z - c.z0, b = c.z1 - a.z, m = Math.min(l, rr, t, b); if (m === l) { a.x = c.x0 - r; ux = -1; } else if (m === rr) { a.x = c.x1 + r; ux = 1; } else if (m === t) { a.z = c.z0 - r; uz = -1; } else { a.z = c.z1 + r; uz = 1; } }
      if (c.hard) a.hitHard = 1; else if (c.h <= CLIMB_MAX && c.h > (a.touch || 0)) { a.touch = c.h; a.tn = [ux, uz]; } } } a.x = clamp(a.x, -LIM[0], LIM[0]); a.z = clamp(a.z, -LIM[1], LIM[1]); return true; }
function supportAt(a) { let g = 0; const ay = a.y || 0; for (const ci of colBox(a.x - .3, a.z - .3, a.x + .3, a.z + .3)) { const c = COL[ci]; if (c.hard || c.h > ay + STEP || c.h <= g) continue; if (a.x > c.x0 - .2 && a.x < c.x1 + .2 && a.z > c.z0 - .2 && a.z < c.z1 + .2) g = c.h; } return g; }
function vert(a, ix, iz, jump) { const t = a.touch || 0, n = a.tn; a.touch = 0;
  if (!a.climbing && t > a.y + STEP && n) { const im = Math.hypot(ix, iz); if (im > .5 && (-(ix * n[0] + iz * n[1]) / im) > .45) { a.climbing = t; a.cn = n; if (a.m) a.m.climbs++; } }
  if (a.climbing) { a.y = Math.min(a.climbing, a.y + CLIMB_V * DT); a.vy = 0; a.climbPose = 1; if (a.y >= a.climbing) { a.x -= a.cn[0] * .75; a.z -= a.cn[1] * .75; a.climbing = 0; pushOut(a); } return; }
  a.climbPose = 0; const g = supportAt(a); if (jump && a.y <= g + .01) a.vy = JUMP_V;
  if (a.y > g + .001 || a.vy > 0) { a.vy -= GRAV * DT; a.y += a.vy * DT; if (a.y <= g) { a.y = g; a.vy = 0; } } else { a.y = g; a.vy = 0; } }
function segBlocked(x0, z0, x1, z1, y = 1.2) { for (const ci of colSeg(x0, z0, x1, z1)) { const c = COL[ci]; if (c.h < y || (c.y0 || 0) > y) continue; let t0 = 0, t1 = 1; const dx = x1 - x0, dz = z1 - z0; for (const [p, d, lo, hi] of [[x0, dx, c.x0, c.x1], [z0, dz, c.z0, c.z1]]) { if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) { t0 = 2; break; } } else { let a = (lo - p) / d, b = (hi - p) / d; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) break; } } if (t0 <= t1 && t0 <= 1) return true; } return false; }
function throwBall(a, dir, speed = 21, loft = 4.2) { const hx = a.x + dir[0] * .7, hz = a.z + dir[2] * .7; balls.push({ x: hx, y: 1.45, z: hz, vx: dir[0] * speed, vy: dir[1] * speed + loft, vz: dir[2] * speed, team: a.team, owner: a, life: 3.2, bounces: 0, live: true }); a.throwPose = .35; if (a.m) a.m.throws++; if (a === player) S.stats.throws++; sfx("throw"); }
function tag(victim, by) { if (GM) { GM.noteHit(victim, by); GM.onTag(victim, by); return; } if (by.m) by.m.hits++; victim.shields--; victim.flash = .25; sfx("hit"); if (by === player) S.stats.hits++;
  if (victim.shields <= 0) { victim.down = 2.5; victim.shields = 3; S.score[by.team] += 1; if (victim.m) victim.m.deaths++; if (by.m) by.m.tags++; if (S.feed.length > 12) S.feed.length = 12; const vn = CAST[victim.charId - 1].name, bn = CAST[by.charId - 1].name; S.feed.unshift({ t: S.t, txt: bn + "  tagged  " + vn, team: by.team }); if (victim === player) S.stats.tagged++; sfx("tag"); } }
function respawn(a) { if (GM) return GM.respawn(a); if (MODE29) { const sl = aiGrid().slots[a.team], p = sl[Math.floor(rnd() * Math.min(sl.length, 30))]; a.x = p[0]; a.z = p[1]; a.vx = a.vz = 0; a.y = 0; a.vy = 0; a.climbing = 0; a.goal = null; a.mode = "herd"; a.mem = null; a.tgt = null; return; } const [sx, sz] = a.team ? SPAWN_B : SPAWN_A; a.x = sx + (rnd() - .5) * 5; a.z = sz + 3 + rnd() * 3; a.vx = a.vz = 0; a.y = 0; a.vy = 0; a.climbing = 0; }

// ---------------------------------------------------------------- input
const keys = new Set(); let mouseDX = 0, mouseDY = 0, fireReq = false, mouseLX = null, mouseLY = null, quitting = false;
function hudPoint(e) { const r = hud.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; }
function mouseHud() { if (mouseLX === null || mouseLY === null) return null; const r = hud.getBoundingClientRect(); if (!r.width || !r.height) return null; return { x: (mouseLX - r.left) * W / r.width, y: (mouseLY - r.top) * H / r.height }; }
function inRect(r, p) { return !!p && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h; }
function quitGame() {
  if (quitting) return; quitting = true;
  let hosted = false;
  try { hosted = !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function"); } catch (e) {}
  const hostQuit = () => { try { window.chrome.webview.postMessage("quit"); } catch (e) {} };
  if (hosted) { hostQuit(); setTimeout(hostQuit, 120); setTimeout(hostQuit, 400); }
  try { window.close(); } catch (e) {}
  setTimeout(() => { try { document.body.style.cssText = "margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0728;color:#fff;font:700 32px sans-serif;text-align:center"; document.body.innerHTML = "TOSS UP / QUALIA stopped.<br><span style='font-size:20px;opacity:.7'>" + (hosted ? "Press Alt+F4 if this window is still open." : "You can close this tab.") + "</span>"; } catch (e) {} }, hosted ? 900 : 300);
}
addEventListener("keydown", (e) => { keys.add(e.code); if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault(); onKey(e.code); });
addEventListener("keyup", (e) => keys.delete(e.code));
hud.addEventListener("mousedown", (e) => {
  if (S.scene === "play") { if (document.pointerLockElement !== hud) { const pl = hud.requestPointerLock?.(); if (pl && pl.catch) pl.catch(() => {}); } fireReq = true; return; }
  const p = hudPoint(e);
  if (S.scene === "paused") { if (inRect(PAUSE_BTNS.quit, p)) { quitGame(); return; } if (inRect(PAUSE_BTNS.resume, p)) { S.scene = "play"; return; } }
  if (S.scene === "lobby" && inRect(LOBBY_QUIT, p)) { quitGame(); return; }
  onKey("Enter");
});
addEventListener("mousemove", (e) => {
  if (S.scene === "play") {
    const locked = document.pointerLockElement === hud;
    let dx = e.movementX || 0, dy = e.movementY || 0;
    if (!locked) { // unlocked fallback: mouse aiming works immediately with a visible reticle, even if pointer lock is unavailable
      if (mouseLX !== null) { if (!dx) dx = e.clientX - mouseLX; if (!dy) dy = e.clientY - mouseLY; }
      if (Math.abs(dx) > 300 || Math.abs(dy) > 300) dx = dy = 0; // ignore jumps from re-entering the window
    }
    if (dx || dy) { mouseDX += dx; mouseDY += dy; }
  }
  mouseLX = e.clientX; mouseLY = e.clientY;
});
addEventListener("mouseout", (e) => { if (!e.relatedTarget) { mouseLX = null; mouseLY = null; } });
addEventListener("contextmenu", (e) => { if (S.scene === "play") e.preventDefault(); });
function onKey(code) {
  if (code === "F11") { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}); return; }
  if (code === "KeyI") { S.diag = !S.diag; return; }
  if (S.scene === "lobby") { const n = CAST.length, cols = 12;
    if (code === "ArrowRight") S.sel = (S.sel + 1) % n; else if (code === "ArrowLeft") S.sel = (S.sel + n - 1) % n; else if (code === "ArrowDown") S.sel = Math.min(n - 1, S.sel + cols); else if (code === "ArrowUp") S.sel = Math.max(0, S.sel - cols);
    else if (code === "Enter" || code === "Space") startMatch(); else if (code === "Escape") location.href = "game.html"; }
  else if (S.scene === "play") { if (code === "Space") fireReq = true; if (code === "Escape" && !NETG) { S.scene = "paused"; document.exitPointerLock?.(); } }
  else if (S.scene === "paused") { if (code === "Escape" || code === "Enter") S.scene = "play"; if (code === "KeyQ") location.href = "game.html"; }
  else if (S.scene === "results") { if (code === "Enter" && !NETG) { S.scene = "lobby"; } if (code === "Escape") location.href = "game.html"; }
}
async function startMatch() { await charTex(S.sel + 1); resetMatch(); for (const a of actors) await charTex(a.charId); S.scene = "count"; S.countdown = 3.2; sfx("count"); }
const padPrev = [];
function pollPad() { const p = navigator.getGamepads?.()[0]; if (!p) return null; const b = p.buttons.map(x => x.pressed), ed = (i) => b[i] && !padPrev[i]; if (ed(9)) onKey(S.scene === "play" ? "Escape" : "Enter"); if (ed(0)) onKey(S.scene === "play" ? "Space" : "Enter"); if (S.scene === "lobby") { if (ed(15)) onKey("ArrowRight"); if (ed(14)) onKey("ArrowLeft"); if (ed(13)) onKey("ArrowDown"); if (ed(12)) onKey("ArrowUp"); } if (S.scene === "play" && (ed(7) || ed(5))) fireReq = true; padPrev.length = 0; padPrev.push(...b); return p; }

// ---------------------------------------------------------------- audio (WebAudio synthesis, no external files)
let AC = null; function sfx(kind) { if (NETG && NETG.resim) return; try { AC = AC || new AudioContext(); const t = AC.currentTime, o = AC.createOscillator(), gn = AC.createGain(); o.connect(gn); gn.connect(AC.destination);
  const P = { throw: [520, 260, .12, "triangle", .12], hit: [880, 440, .1, "square", .07], tag: [660, 1320, .25, "sawtooth", .08], orb: [784, 1568, .3, "sine", .14], count: [440, 440, .15, "sine", .1], go: [880, 880, .35, "sine", .12], end: [523, 262, .8, "triangle", .14] }[kind] || [440, 440, .1, "sine", .05];
  o.type = P[3]; o.frequency.setValueAtTime(P[0], t); o.frequency.exponentialRampToValueAtTime(P[1], t + P[2]); gn.gain.setValueAtTime(P[4], t); gn.gain.exponentialRampToValueAtTime(.0001, t + P[2] + .05); o.start(t); o.stop(t + P[2] + .08); } catch (e) {} }

// ---------------------------------------------------------------- AI: 29 v 29 full-roster mode and equation-driven bots
// Equations cited from Russell's PDFs: "Equations for sentient computing on the four rails" (E1..E21) and
// "KerJEPA: A Logical Atlas of Kernel Discrepancies" (Plate 4 MMD identity, T4 IMQ kernel). ?ai=legacy keeps the original bots,
// ?ai=v1 is the original bot logic generalised to "nearest enemy" (the before-baseline for 29 v 29), default ai=v2 is the upgrade.
const AI = { stuckPts: [], grid: null, fields: new Map(), budget: 0, cal: [null, null], n: 0, teams: [[], []], herd: [null, null], herdT: -9, samples: [], simMs: [], t0: 0, balls: [0, 0] };
function aiNewMetrics() { return { throws: 0, hits: 0, tags: 0, deaths: 0, eng: -1, stuck: 0, idle: 0, climbs: 0, top: 0, pathFail: 0, dodges: 0, orbs: 0, held: 0 }; }
// nav grid: 1 m cells; kind 0 floor, 1 climbable (wall <= CLIMB_MAX; walk on top), 2 blocked (hard glass / taller than CLIMB_MAX)
function aiGrid() { if (AI.grid) return AI.grid; const X0 = -LIM[0], Z0 = -LIM[1], NX = Math.floor(2 * LIM[0]) + 1, NZ = Math.floor(2 * LIM[1]) + 1, N = NX * NZ, R = .25;
  // 2.5-D nav grid, 1 m cells: top[j] = highest walkable surface over the cell (colliders that start above 1.9 m are overhead and ignored), blocked = hard glass
  const top = new Float32Array(N), blk = new Uint8Array(N), q = new Float32Array(N), inside = new Uint8Array(N);
  for (let i = 0; i < NX; i++) for (let k = 0; k < NZ; k++) { const x = X0 + i, z = Z0 + k, j = i * NZ + k; let h = 0; const cs = colBox(x - R, z - R, x + R, z + R).slice(); for (const ci of cs) { const c = COL[ci]; if ((c.y0 || 0) >= 1.9) continue; if (x + R <= c.x0 || x - R >= c.x1 || z + R <= c.z0 || z - R >= c.z1) continue; if (c.hard) { blk[j] = 1; break; } if (c.h > h) h = c.h; } top[j] = h;
    // raised colliders that start at or below this surface (deck railings, parapets) block walking on it
    if (!blk[j] && h > 1.9) for (const ci of cs) { const c = COL[ci]; if ((c.y0 || 0) < 1.9 || (c.y0 || 0) > h + .3 || c.h <= h + STEP) continue; if (x + R <= c.x0 || x - R >= c.x1 || z + R <= c.z0 || z - R >= c.z1) continue; blk[j] = 1; break; } }
  // movement rule of the sim: walk up small rises (stairs), climb any interior collider whose top is <= CLIMB_MAX, drop down anywhere
  const canGo = (a, b) => !blk[b] && (top[b] <= top[a] + .75 || top[b] <= CLIMB_MAX + .01), walkGo = (a, b) => !blk[b] && top[b] <= top[a] + .75;
  const nb = []; for (let di = -1; di <= 1; di++) for (let dk = -1; dk <= 1; dk++) if (di || dk) nb.push([di, dk]);
  const cell = (x, z) => clamp(Math.round(x - X0), 0, NX - 1) * NZ + clamp(Math.round(z - Z0), 0, NZ - 1);
  const near = (j0) => { if (!blk[j0] && top[j0] <= STEP) return j0; let best = j0, bd = 1e9; const i0 = Math.floor(j0 / NZ), k0 = j0 % NZ; for (let di = -6; di <= 6; di++) for (let dk = -6; dk <= 6; dk++) { const i = i0 + di, k = k0 + dk; if (i < 0 || k < 0 || i >= NX || k >= NZ) continue; const j = i * NZ + k; if (!blk[j] && top[j] <= STEP && di * di + dk * dk < bd) { bd = di * di + dk * dk; best = j; } } return best; };
  const flood = (st, go) => { const seen = new Uint8Array(N), Q = [st], ord = []; seen[st] = 1; let h = 0; while (h < Q.length) { const j = Q[h++]; ord.push(j); const i = Math.floor(j / NZ), k = j % NZ; for (const [di, dk] of nb) { const ii = i + di, kk = k + dk; if (ii < 0 || kk < 0 || ii >= NX || kk >= NZ) continue; const jj = ii * NZ + kk; if (!seen[jj] && go(j, jj)) { seen[jj] = 1; Q.push(jj); } } } return { seen, ord }; };
  // play area = walkable (no climbing) from either spawn, plus wall tops touching it
  const fa = flood(near(cell(SPAWN_A[0], SPAWN_A[1])), walkGo), fb = flood(near(cell(SPAWN_B[0], SPAWN_B[1])), walkGo);
  for (let j = 0; j < N; j++) if (fa.seen[j] || fb.seen[j]) inside[j] = 1;
  for (let j = 0; j < N; j++) if (!inside[j] && !blk[j] && top[j] > STEP && top[j] <= CLIMB_MAX + .01) { const i = Math.floor(j / NZ), k = j % NZ; for (const [di, dk] of [[2, 0], [-2, 0], [0, 2], [0, -2], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, kk = k + dk; if (ii >= 0 && kk >= 0 && ii < NX && kk < NZ && inside[ii * NZ + kk] === 1) { inside[j] = 2; break; } } }
  // E14 state cost q(s): .05 per floor cell, .45 for a wall top (reached by climbing, about one wall-height of climb time), 1.0 outside the play area
  for (let j = 0; j < N; j++) q[j] = blk[j] ? Infinity : (inside[j] === 1 ? .05 : inside[j] === 2 ? .45 : 1.0);
  AI.grid = { X0, Z0, NX, NZ, N, top, blk, q, inside, cell, near, nb, canGo };
  const QP = []; for (let i = 2; i < NX; i += 4) for (let k = 2; k < NZ; k += 4) { const j = i * NZ + k; if (inside[j] === 1 && top[j] <= STEP) QP.push([X0 + i, Z0 + k]); } AI.grid.QP = QP;
  // spawn slots: ground cells in BFS order from each spawn, at least 1.5 m apart
  AI.grid.slots = [fa, fb].map(f => { const out = []; for (const j of f.ord) { if (top[j] > STEP) continue; const x = X0 + Math.floor(j / NZ), z = Z0 + j % NZ; if (out.every(p => Math.hypot(p[0] - x, p[1] - z) >= 1.5)) out.push([x, z]); if (out.length >= 40) break; } return out; });
  AI.job = { gj: -1, sw: 99, z: null }; aiFieldWork(0); AI.job = null; // builds the neighbour table up front
  return AI.grid; }
// E14 (KL-regularised control, Todorov): desirability z = exp(-v) solves the LINEAR recursion z = diag(e^-q) P0 z with z(goal) = 1;
// P0 = uniform passive random walk over passable 8-neighbours. Solved by alternating Gauss-Seidel sweeps; stored as v = -ln z.
function aiField(gj) { const G = aiGrid(); let f = AI.fields.get(gj); if (f) { f.u = S.t; return f.v; } if (!AI.queue) AI.queue = []; if (!AI.queue.includes(gj) && AI.queue.length < 64) AI.queue.push(gj); return null; }
// fields are solved incrementally, a few sweeps per sim step, so no single step pays for a whole solve
function aiFieldWork(sweeps) { const G = aiGrid(); if (!AI.job) { if (!AI.queue || !AI.queue.length) return; const gj = AI.queue.shift(); if (AI.fields.has(gj)) return; AI.job = { gj, sw: 0, z: null }; } const J = AI.job, gj = J.gj;
  const { NX, NZ, N, q } = G; if (!J.z) J.z = new Float64Array(N); const z = J.z; if (!G.nbi) { // flat 8-neighbour table of passable cells and e^-q
    const nbi = new Int32Array(N * 8).fill(-1), nbn = new Uint8Array(N), eq = new Float64Array(N); for (let j = 0; j < N; j++) eq[j] = q[j] === Infinity ? 0 : Math.exp(-q[j]);
    for (let i = 0; i < NX; i++) for (let k = 0; k < NZ; k++) { const j = i * NZ + k; if (!eq[j]) continue; let n = 0; for (const [di, dk] of G.nb) { const ii = i + di, kk = k + dk; if (ii < 0 || kk < 0 || ii >= NX || kk >= NZ) continue; const jj = ii * NZ + kk; if (eq[jj] && G.canGo(j, jj)) nbi[j * 8 + n++] = jj; } nbn[j] = n; } G.nbi = nbi; G.nbn = nbn; G.eq = eq; }
  if (gj < 0) { AI.job = null; return; } const { nbi, nbn, eq } = G; z[gj] = 1;
  const upd = (j) => { const n = nbn[j]; if (j === gj || !n) return; let s = 0; const o = j * 8; for (let m = 0; m < n; m++) s += z[nbi[o + m]]; z[j] = eq[j] * s / n; };
  for (let n = 0; n < sweeps && J.sw < 24; n++) { const sw = J.sw++, o = sw % 4; if (o === 0) { for (let j = 0; j < N; j++) upd(j); } else if (o === 1) { for (let j = N - 1; j >= 0; j--) upd(j); } else if (o === 2) { for (let k = 0; k < NZ; k++) for (let i = NX - 1; i >= 0; i--) upd(i * NZ + k); } else { for (let k = NZ - 1; k >= 0; k--) for (let i = 0; i < NX; i++) upd(i * NZ + k); } }
  if (J.sw < 24) return; AI.job = null; const v = new Float32Array(N); for (let j = 0; j < N; j++) v[j] = z[j] > 0 ? -Math.log(z[j]) : Infinity;
  if (AI.fields.size > 260) { let ok = null, ou = 1e9; for (const [k2, e] of AI.fields) if (e.u < ou) { ou = e.u; ok = k2; } AI.fields.delete(ok); }
  AI.fields.set(gj, { v, u: S.t }); }
function aiGoalCell(x, z) { const G = aiGrid(); const i = clamp(Math.round((x - G.X0) / 3) * 3, 0, G.NX - 1), k = clamp(Math.round((z - G.Z0) / 3) * 3, 0, G.NZ - 1); return G.near(i * G.NZ + k); }
// follow the optimal LMDP policy: step to the neighbour with the highest desirability (lowest v); look ahead 3 cells and cut corners when the line is clear
function aiSteer(a, gx, gz) { const G = aiGrid(), d = Math.hypot(gx - a.x, gz - a.z); if (d < 3.5) return [gx, gz];
  const v = aiField(aiGoalCell(gx, gz)); if (!v) return [gx, gz]; let j = G.cell(a.x, a.z), out = null;
  for (let s = 0; s < 3; s++) { const i = Math.floor(j / G.NZ), k = j % G.NZ; let bj = -1, bv = v[j]; for (const [di, dk] of G.nb) { const ii = i + di, kk = k + dk; if (ii < 0 || kk < 0 || ii >= G.NX || kk >= G.NZ) continue; const jj = ii * G.NZ + kk; if (v[jj] < bv && G.canGo(j, jj)) { bv = v[jj]; bj = jj; } } if (bj < 0) break; j = bj; const p = [G.X0 + Math.floor(j / G.NZ), G.Z0 + j % G.NZ]; if (!out || !segBlocked(a.x, a.z, p[0], p[1], (a.y || 0) + .6)) out = p; else break; }
  if (!out) { a.nopath = 1; return [gx, gz]; } return out; }
// IMQ kernel (KerJEPA T4: kappa_d -> (1 + 2 gamma |delta|^2 / d)^(-1/2)); here k(r) = (1 + r^2 / l^2)^(-1/2)
const G_SWEEPS = () => { const G = aiGrid(); return G.N > 9000 ? 3 : 4; };
const IMQ_L = 2.6, imq = (r2) => 1 / Math.sqrt(1 + r2 / (IMQ_L * IMQ_L));
// MMD^2(P,Q) = E k(X,X') + E k(Y,Y') - 2 E k(X,Y) (KerJEPA Plate 4 master identity). Kernel herding picks the next goal y to
// lower MMD^2 between the team's positions P and the coverage law Q: maximise mu_Q(y) - (1/n) sum_j k(y, x_j).
function aiHerdUpdate() { const G = aiGrid(), QP = G.QP; const cx = [0, 0], n = [0, 0]; for (const a of actors) if (a.down <= 0) { cx[a.team] += a.x; n[a.team]++; } const front = ((cx[0] / Math.max(1, n[0])) + (cx[1] / Math.max(1, n[1]))) / 2;
  for (const t of [0, 1]) { const own = t ? SPAWN_B[0] : SPAWN_A[0], w = QP.map(([x]) => Math.exp(-((x - front) ** 2) / (2 * 15 * 15)) * (1 + .4 * Math.exp(-((x - own) ** 2) / (2 * 25 * 25)))); const sw = w.reduce((p, c) => p + c, 0);
    const L2 = 64, st = Math.max(1, Math.ceil(QP.length / 120)), mu = QP.map(([x, z]) => { let s = 0; for (let i = 0; i < QP.length; i += st) { const dx = x - QP[i][0], dz = z - QP[i][1]; s += w[i] / Math.sqrt(1 + (dx * dx + dz * dz) / L2); } return s / sw; }); AI.herd[t] = mu; } AI.herdT = S.t; }
function aiHerdGoal(a) { const G = aiGrid(), QP = G.QP, mu = AI.herd[a.team]; if (!mu) return [a.x, a.z]; const mates = AI.teams[a.team]; let best = 0, bs = -1e9; const L2 = 64;
  const NC = Math.min(QP.length, 48); for (let c = 0; c < NC; c++) { const i = NC === QP.length ? c : Math.floor(rnd() * QP.length), [x, z] = QP[i]; let s = 0; for (const m of mates) { if (m === a) continue; const gx = m.goal ? m.goal[0] : m.x, gz = m.goal ? m.goal[1] : m.z, dx = x - gx, dz = z - gz; s += 1 / Math.sqrt(1 + (dx * dx + dz * dz) / L2); } const dd = Math.hypot(x - a.x, z - a.z); const sc = mu[i] - s / Math.max(1, mates.length) - dd * .0015; if (sc > bs) { bs = sc; best = i; } } return QP[best].slice(); }
// E9 calibration: team-shared confidence table, c_hat(b) = mean outcome of bin b (with a Beta(1,3) prior); 5 distance bins x 2 target-speed bins
function aiCal(t) { if (!AI.cal[t]) AI.cal[t] = { n: new Float32Array(10), y: new Float32Array(10), bs: 0, bn: 0 }; return AI.cal[t]; }
const aiBin = (d, sp) => Math.min(4, Math.floor(d / 6.5)) * 2 + (sp > 2.2 ? 1 : 0);
function aiBallDone(b) { if (b.bin === undefined) return; const C = aiCal(b.team), y = b.hit ? 1 : 0; C.n[b.bin]++; C.y[b.bin] += y; C.bs += (b.c - y) ** 2; C.bn++; }
function aiPerceive(a) { // E1 top-K admission + E2 softmax with incumbent hysteresis; E3 decaying memory; E6 Gaussian velocity belief
  const foes = AI.teams[1 - a.team], K = 3, th = .02, cand = [];
  for (const e of foes) { const d = Math.hypot(e.x - a.x, e.z - a.z); if (d > 34) continue; const s = 1 - d / 34 + .25 * (3 - e.shields) / 3 + (a.tgt === e ? .15 : 0); if (s >= th) cand.push([s, e, d]); }
  cand.sort((p, q2) => q2[0] - p[0]); const adm = cand.slice(0, K), vis = [];
  for (const [s, e, d] of adm) { if (!segBlocked(a.x, a.z, e.x, e.z, ((a.y || 0) + (e.y || 0)) / 2 + 1.25)) vis.push([s + .5, e, d]); }
  if (vis.length) { const tau = .12, b = .3; let Z = 0; const ws = vis.map(([s, e]) => { const w = Math.exp((s + (e === a.tgt ? b : 0)) / tau); Z += w; return w; }); let r = rnd() * Z, pick = vis[0][1]; for (let i = 0; i < vis.length; i++) { r -= ws[i]; if (r <= 0) { pick = vis[i][1]; break; } }
    if (pick !== a.tgt) { a.tgt = pick; a.vb = { L: 0, ex: 0, ez: 0, px: pick.x, pz: pick.z, t: S.t }; }
    const vb = a.vb, dt = S.t - vb.t; if (dt > .02) { const ox = (pick.x - vb.px) / dt, oz = (pick.z - vb.pz) / dt, del = .55, pr = 1 / 1.2; vb.L = del * vb.L + pr; vb.ex = del * vb.ex + pr * ox; vb.ez = del * vb.ez + pr * oz; vb.px = pick.x; vb.pz = pick.z; vb.t = S.t; }
    a.see = pick; a.mem = { e: pick, x: pick.x, z: pick.z, t: S.t }; if (a.m && a.m.eng < 0 && !a.engT) a.engT = S.t; }
  else { a.see = null; if (a.tgt && (a.tgt.down > 0)) a.tgt = null; } }
function aiDodge(a) { // E21 path integration of each incoming ball x(t) = x0 + v t; sidestep if the closest approach in the next 0.8 s is under 0.9 m
  for (const b of balls) { if (!b.live || b.team === a.team || b.bounces) continue; const rx = a.x - b.x, rz = a.z - b.z; if (rx * rx + rz * rz > 144) continue; const v2 = b.vx * b.vx + b.vz * b.vz; if (v2 < 1) continue; const t = clamp((rx * b.vx + rz * b.vz) / v2, 0, .8); if (t <= 0) continue; const mx = rx - b.vx * t, mz = rz - b.vz * t, miss = Math.hypot(mx, mz), by = b.y + b.vy * t - 4.905 * t * t;
    if (miss < .9 && by > (a.y || 0) - .1 && by < (a.y || 0) + 2.3) { const vl = Math.sqrt(v2); let px = -b.vz / vl, pz = b.vx / vl; if (px * mx + pz * mz < 0) { px = -px; pz = -pz; } a.dodge = [px, pz, .35]; if (a.m) a.m.dodges++; return; } } }
function aiThrow(a) { // E6 velocity belief + E21 intercept + E9 calibrated decision
  const e = a.see; if (!e || a.cool > 0) return; const d = Math.hypot(e.x - a.x, e.z - a.z); if (d > 30) return; const vb = a.vb, vx = vb && vb.L ? vb.ex / vb.L : 0, vz = vb && vb.L ? vb.ez / vb.L : 0, SP = 19;
  let t = Math.max(.05, (d - .7) / SP), px = e.x, pz = e.z; for (let it = 0; it < 4; it++) { px = e.x + vx * t; pz = e.z + vz * t; t = Math.max(.05, (Math.hypot(px - a.x, pz - a.z) - .7) / SP); }
  const C = aiCal(a.team), bin = aiBin(d, Math.hypot(vx, vz)), c = (C.y[bin] + 1) / (C.n[bin] + 4);
  a.wait = (a.wait || 0) + .1; if (c < .14 && a.wait < 1.6) { if (a.m) a.m.held++; return; }
  const ex = px - a.x, ez = pz - a.z, ed = Math.hypot(ex, ez) || 1, err = (rnd() - .5) * .16, dir = [ex / ed * Math.cos(err) - ez / ed * Math.sin(err), 0, ez / ed * Math.cos(err) + ex / ed * Math.sin(err)];
  const loft = ((e.y || 0) + 1.0 - 1.45 - (a.y || 0) + 4.905 * t * t) / t; throwBall(a, dir, SP, clamp(loft, -2, 9)); const b = balls[balls.length - 1]; b.y += a.y || 0; b.bin = bin; b.c = c; a.cool = 2.2 + rnd() * 1.6; a.wait = 0; if (a.m && a.m.eng < 0) a.m.eng = S.t - AI.t0; }
function aiDecide(a) { // E15 linear utilities over features, argmax with a switching margin (hysteresis)
  const memW = a.mem ? Math.pow(2, -(S.t - a.mem.t) / 1.2) : 0; let orbD = 1e9, orb = null; if (MAP !== "map03") for (const o of orbs) if (o.alive) { const d = Math.hypot(o.x - a.x, o.z - a.z); if (d < orbD) { orbD = d; orb = o; } }
  let near = 0; for (const e of AI.teams[1 - a.team]) if (Math.abs(e.x - a.x) < 10 && Math.abs(e.z - a.z) < 10) near++; let mates = 0; for (const m of AI.teams[a.team]) if (m !== a && Math.abs(m.x - a.x) < 10 && Math.abs(m.z - a.z) < 10) mates++;
  const low = a.shields <= 1 ? 1 : 0, outn = near > mates + 1 ? 1 : 0, vis = a.see ? 1 : 0, orbF = orb ? Math.max(0, 1 - orbD / 28) : 0;
  const U = { engage: 1.0 * vis - .7 * low * outn, chase: .75 * memW * (1 - vis), orb: 1.1 * orbF, retreat: .9 * low * outn, herd: .3 };
  const inc = a.mode in U ? a.mode : "herd"; let best = inc; for (const k in U) if (U[k] > U[best]) best = k; if (best !== inc && U[best] - U[inc] < .08) best = inc; a.mode = best; a.orbT = orb; }
function aiBot(a, perceive) { if (perceive) { aiPerceive(a); aiDodge(a); aiDecide(a); aiThrow(a); }
  let tx = a.x, tz = a.z, sp = a.mode === "retreat" ? 5.6 : 5;
  if (!perceive && a.st && (AI.n + a.charId) % 3 !== 0) [tx, tz] = a.st;
  else if (a.mode === "engage" && a.see) { const e = a.see, dx = e.x - a.x, dz = e.z - a.z, d = Math.hypot(dx, dz) || 1, want = 13, k = d > want + 3 ? 1 : d < want - 4 ? -1 : 0, s = Math.sin(S.t * .9 + a.charId * 1.7);
    if (d > 20) [tx, tz] = aiSteer(a, e.x, e.z); else { tx = a.x + dx / d * k * 4 - dz / d * s * 3; tz = a.z + dz / d * k * 4 + dx / d * s * 3; } }
  else if (a.mode === "chase" && a.mem) [tx, tz] = aiSteer(a, a.mem.x, a.mem.z);
  else if (a.mode === "orb" && a.orbT) [tx, tz] = aiSteer(a, a.orbT.x, a.orbT.z);
  else if (a.mode === "retreat") { const sl = aiGrid().slots[a.team][0]; [tx, tz] = aiSteer(a, sl[0], sl[1]); }
  else { if (!a.goal || Math.hypot(a.goal[0] - a.x, a.goal[1] - a.z) < 2.5 || S.t - (a.goalT || 0) > 9) { a.goal = aiHerdGoal(a); a.goalT = S.t; } [tx, tz] = aiSteer(a, a.goal[0], a.goal[1]); }
  a.st = [tx, tz];
  let ddx = tx - a.x, ddz = tz - a.z; const dd = Math.hypot(ddx, ddz); let ux = dd > .05 ? ddx / dd : 0, uz = dd > .05 ? ddz / dd : 0;
  // local MMD gradient: the E k(X,X') term repels teammates, d/dx k = -(1 + r^2/l^2)^(-3/2) (x - x_j) / l^2
  let rx = 0, rz = 0; if (perceive || !a.rep) { for (const m of AI.teams[a.team]) { if (m === a) continue; const dx = a.x - m.x, dz = a.z - m.z; if (Math.abs(dx) > 6 || Math.abs(dz) > 6) continue; const r2 = dx * dx + dz * dz, kk = Math.pow(1 + r2 / (IMQ_L * IMQ_L), -1.5) / (IMQ_L * IMQ_L); rx += dx * kk; rz += dz * kk; } a.rep = [rx, rz]; } else [rx, rz] = a.rep;
  ux += rx * 3.2; uz += rz * 3.2; if (a.dodge && a.dodge[2] > 0) { ux += a.dodge[0] * 1.6; uz += a.dodge[1] * 1.6; a.dodge[2] -= DT; }
  const ul = Math.hypot(ux, uz); if (ul > 1) { ux /= ul; uz /= ul; }
  a.vx = lerp(a.vx, ux * sp, .12); a.vz = lerp(a.vz, uz * sp, .12); a.x += a.vx * DT; a.z += a.vz * DT; pushOut(a);
  // stuck: little progress for ~0.8 s -> new goal and a hop (counted as a path failure)
  if (perceive) { if (a.nopath) { a.nopath = 0; if (++a.npf >= 3) { a.npf = 0; a.goal = null; if (a.m) a.m.pathFail++; } } else a.npf = 0; const mv = Math.hypot(a.x - (a.lx ?? a.x), a.z - (a.lz ?? a.z)); a.lx = a.x; a.lz = a.z; if (ul > .5 && mv < .12 && !a.climbing) { a.stk = (a.stk || 0) + .1; if (a.stk > .8) { a.stk = 0; a.goal = null; if (a.m) a.m.pathFail++; a.hop = 1; } } else a.stk = 0; }
  vert(a, a.vx, a.vz, !!a.hop); a.hop = 0; a.walk += Math.hypot(a.vx, a.vz) * DT; a.face = a.see ? Math.atan2(a.see.x - a.x, -(a.see.z - a.z)) : Math.atan2(a.vx, -a.vz); a.cool -= DT; }
function aiLegacy(a, v1) { // the original bot, verbatim apart from the target choice (v1: nearest enemy instead of the human player)
  let T = NETG ? actors[0] : player; if (v1 || T === a) { let bd = 1e9; T = null; for (const e of AI.teams[1 - a.team]) { const d = Math.hypot(e.x - a.x, e.z - a.z); if (d < bd) { bd = d; T = e; } } if (!T) T = { x: a.x, z: a.z, vx: 0, vz: 0, down: 1 }; }
  const dx = T.x - a.x, dz = T.z - a.z, d = Math.hypot(dx, dz), see = T.down <= 0 && d < 34 && !segBlocked(a.x, a.z, T.x, T.z);
  let tx, tz; if (see) { const want = 13; const k = d > want + 3 ? 1 : d < want - 3 ? -1 : 0; tx = a.x + dx / d * k * 4 + (-dz / d) * Math.sin(S.t * .8 + a.charId) * 3; tz = a.z + dz / d * k * 4 + (dx / d) * Math.sin(S.t * .8 + a.charId) * 3; }
  else { if (!a.wander || Math.hypot(a.wander[0] - a.x, a.wander[1] - a.z) < 2 || rnd() < .003) a.wander = [(rnd() - .5) * 100, (rnd() - .5) * 64]; [tx, tz] = a.wander; }
  const ddx = tx - a.x, ddz = tz - a.z, dd = Math.hypot(ddx, ddz) || 1; a.vx = lerp(a.vx, ddx / dd * 5, .1); a.vz = lerp(a.vz, ddz / dd * 5, .1); const ox = a.x, oz = a.z; a.x += a.vx * DT; a.z += a.vz * DT; pushOut(a); vert(a, a.vx, a.vz, false);
  if (Math.hypot(a.x - ox, a.z - oz) < .02 * 5 * DT * 60 * .3) { if (a.wander && a.m) a.m.pathFail++; a.wander = null; } a.walk += Math.hypot(a.vx, a.vz) * DT; a.face = see ? Math.atan2(dx, -dz) : Math.atan2(a.vx, -a.vz);
  a.cool -= DT; if (see && a.cool <= 0 && d < 30 && T.team !== a.team) { const tt = d / 19; const px = T.x + T.vx * tt * .7, pz = T.z + T.vz * tt * .7; const ex = px - a.x, ez = pz - a.z, ed = Math.hypot(ex, ez) || 1; const err = (rnd() - .5) * .16; const dir = [ex / ed * Math.cos(err) - ez / ed * Math.sin(err), 0, ez / ed * Math.cos(err) + ex / ed * Math.sin(err)]; const loft = 9.81 * tt / 2 - .25 / Math.max(.3, tt); throwBall(a, dir, 19, clamp(loft, 1.5, 9)); a.cool = 2.2 + rnd() * 1.6; if (a.m && a.m.eng < 0) a.m.eng = S.t - AI.t0; } }
// ---- mode AI (modes.js): used when the mode is not a plain 2-team score match.
const GM_SIMPLE = !!GM && !(MODER.pillars.split.kind !== "ffa" && MODER.pillars.split.teams === 2 && MODER.pillars.tag.kind !== "freeze");
function gmBot(a, think) { const T = GM.aiTarget(a); let gx = a.x, gz = a.z, sp = 5.4, e = null, d = 0;
  if (T) { e = T.e; const dx = e.x - a.x, dz = e.z - a.z; d = Math.hypot(dx, dz) || 1;
    if (T.thaw || T.zone) { gx = e.x; gz = e.z; if (T.thaw) sp = 4.5; }
    else { const want = MODER.pillars.tag.kind === "infect" && a.team === 0 ? 16 : 11, sw = Math.sin(S.t * .9 + a.charId * 1.7);
      if (d > want + 3) { gx = e.x; gz = e.z; } else { const k = d < want - 4 ? -1 : 0; gx = a.x + dx / d * k * 4 - dz / d * sw * 3; gz = a.z + dz / d * k * 4 + dx / d * sw * 3; }
      if (think && a.cool <= 0 && d < 28 && !segBlocked(a.x, a.z, e.x, e.z, (a.y || 0) + 1.25)) { const tt = d / 19, px = e.x + (e.vx || 0) * tt * .7, pz = e.z + (e.vz || 0) * tt * .7, ex = px - a.x, ez = pz - a.z, ed = Math.hypot(ex, ez) || 1, err = (rnd() - .5) * .16;
        throwBall(a, [ex / ed * Math.cos(err) - ez / ed * Math.sin(err), 0, ez / ed * Math.cos(err) + ex / ed * Math.sin(err)], 19, 2.2); a.cool = 1.6 + rnd() * 1.2; } }
    a.face = Math.atan2(dx, -dz); }
  const far = Math.hypot(gx - a.x, gz - a.z) > 3.5 || (e && segBlocked(a.x, a.z, gx, gz, (a.y || 0) + .6)); const [tx, tz] = far ? aiSteer(a, gx, gz) : [gx, gz];
  let ux = tx - a.x, uz = tz - a.z; const ul = Math.hypot(ux, uz); if (ul > 1) { ux /= ul; uz /= ul; } else if (ul < .3) { ux = 0; uz = 0; }
  a.vx = lerp(a.vx, ux * sp, .12); a.vz = lerp(a.vz, uz * sp, .12); a.x += a.vx * DT; a.z += a.vz * DT; pushOut(a); vert(a, a.vx, a.vz, false); a.walk += Math.hypot(a.vx, a.vz) * DT; a.cool -= DT; }
function aiStepAll() { if (GM_SIMPLE) { AI.n++; AI.pf = AI.pf || 0; aiFieldWork(G_SWEEPS()); for (let i = 0; i < actors.length; i++) { const a = actors[i]; if ((a === player && !player.auto) || (a.net !== undefined && !a.aiCtl)) continue; if (a.gone) continue;
    if (a.down > 0) { if (a.frozen) continue; a.down -= DT; if (a.down <= 0) respawn(a); continue; } gmBot(a, (AI.n + i) % 4 === 0); } return; }
  AI.n++; const p0 = performance.now(); if (AIUSE2) aiFieldWork(G_SWEEPS()); const p1 = performance.now(); AI.pf = (AI.pf || 0) + p1 - p0; AI.teams[0].length = 0; AI.teams[1].length = 0; for (const a of actors) if (a.down <= 0) AI.teams[a.team].push(a);
  if (AIUSE2 && S.t - AI.herdT > 2) aiHerdUpdate();
  for (let i = 0; i < actors.length; i++) { const a = actors[i]; if ((a === player && !player.auto) || (a.net !== undefined && !a.aiCtl)) continue; if (a.down > 0) { a.down -= DT; if (a.down <= 0) respawn(a); continue; }
    const ver = a.team ? AIVB : AIV; if (ver === "legacy") aiLegacy(a, false); else if (ver === "v1") aiLegacy(a, true); else aiBot(a, (AI.n + i) % 6 === 0); }
  AI.pb = (AI.pb || 0) + performance.now() - p1; AI.pn = (AI.pn || 0) + 1;
  // shared metrics (same for every AI version): stuck/idle/on-top time at 10 Hz, team clustering at 1 Hz
  if (AI.n % 6 === 0) for (const a of actors) { if (!a.m || a.down > 0) continue; const mv = Math.hypot(a.x - (a.mx ?? a.x), a.z - (a.mz ?? a.z)), want = Math.hypot(a.vx, a.vz) * .1; a.mx = a.x; a.mz = a.z; if (want > .3 && mv < .3 * want && !a.climbing) { a.m.stuck += .1; if (AI.stuckPts.length < 600 && AI.n % 60 === 0) AI.stuckPts.push([+a.x.toFixed(1), +a.z.toFixed(1), +(a.y || 0).toFixed(2), a.mode || "-"]); } if (mv < .03) a.m.idle += .1; if ((a.y || 0) > .5) a.m.top += .1; }
  if (AI.n % 60 === 0) { const rec = { t: +(S.t - AI.t0).toFixed(1) }; for (const t of [0, 1]) { const L = AI.teams[t]; let nn = 0, cl = 0; for (const a of L) { let b1 = 1e9, c3 = 0; for (const m of L) { if (m === a) continue; const d = Math.hypot(m.x - a.x, m.z - a.z); if (d < b1) b1 = d; if (d < 2.5) c3++; } nn += Math.min(b1, 50); if (c3 >= 3) cl++; } rec["nn" + t] = +(nn / Math.max(1, L.length)).toFixed(2); rec["clump" + t] = +(cl / Math.max(1, L.length)).toFixed(3); } AI.samples.push(rec); } }
function aiMetrics() { const per = actors.map(a => ({ id: a.charId, name: CAST[a.charId - 1] ? CAST[a.charId - 1].name : "", team: a.team, human: a === player && !player.auto, ...a.m }));
  const team = [0, 1].map(t => { const L = per.filter(p => p.team === t), s = k => L.reduce((p, c) => p + (c[k] || 0), 0), n = L.length || 1; const eng = L.filter(p => p.eng >= 0).map(p => p.eng).sort((x, y) => x - y);
    const C = AI.cal[t]; return { n: L.length, throws: s("throws"), hits: s("hits"), accuracy: +(s("hits") / Math.max(1, s("throws"))).toFixed(3), tags: s("tags"), deaths: s("deaths"), orbs: s("orbs"), engaged: eng.length, medianFirstEngage: eng.length ? +eng[eng.length >> 1].toFixed(1) : null, stuckSecPerBot: +(s("stuck") / n).toFixed(1), idleSecPerBot: +(s("idle") / n).toFixed(1), climbs: s("climbs"), onTopSecPerBot: +(s("top") / n).toFixed(1), pathFail: s("pathFail"), dodges: s("dodges"), heldThrows: s("held"), brier: C && C.bn ? +(C.bs / C.bn).toFixed(3) : null, calTable: C ? { n: Array.from(C.n), y: Array.from(C.y) } : null }; });
  const smp = AI.samples, avg = k => smp.length ? +(smp.reduce((p, c) => p + c[k], 0) / smp.length).toFixed(3) : null;
  const ms = AI.simMs.slice().sort((x, y) => x - y), pc = f => ms.length ? +ms[Math.min(ms.length - 1, Math.floor(f * ms.length))].toFixed(3) : null;
  return { map: MAP, mode: MODE29 ? "29v29" : "classic", ai: AIV, aiB: AIVB, spectate: SPECT, seconds: +(S.t - AI.t0).toFixed(1), score: S.score.slice(), result: S.over ? (S.over.win === 0 ? "A" : S.over.win === 1 ? "B" : "draw") : "running", team, cluster: { meanNearestMateA: avg("nn0"), meanNearestMateB: avg("nn1"), clumpedFracA: avg("clump0"), clumpedFracB: avg("clump1") }, simMsPerStep: { mean: ms.length ? +(ms.reduce((p, c) => p + c, 0) / ms.length).toFixed(3) : null, p50: pc(.5), p95: pc(.95), p99: pc(.99), max: pc(1) }, navFields: AI.fields.size, stuckPts: AI.stuckPts.slice(0, 200), profMsPerStep: { navFieldSolve: +((AI.pf || 0) / Math.max(1, AI.pn || 0)).toFixed(3), bots: +((AI.pb || 0) / Math.max(1, AI.pn || 0)).toFixed(3) }, per }; }

// ---------------------------------------------------------------- simulation (fixed 1/60 s)
function step(pad) {
  S.t += DT;
  if (S.scene === "count") { S.countdown -= DT; if (S.countdown <= 0) { S.scene = "play"; sfx("go"); } }
  if (S.scene !== "play" || window.__simFreeze) return;
  if (GM && !GM.beforeActors()) return;
  S.timeLeft -= DT;
  if (NETG) netHumans(); else { // camera control (netplay: every human actor is driven by exchanged input records, see netHuman)
  const look = (keys.has("ArrowLeft") ? -1 : 0) + (keys.has("ArrowRight") ? 1 : 0), lookV = (keys.has("ArrowUp") ? 1 : 0) - (keys.has("ArrowDown") ? 1 : 0);
  cam.yaw += look * 2.2 * DT + mouseDX * .0025 + (pad ? (Math.abs(pad.axes[2]) > .15 ? pad.axes[2] * 2.6 * DT : 0) : 0);
  cam.pitch = clamp(cam.pitch + lookV * 1.2 * DT - mouseDY * .002 - (pad && Math.abs(pad.axes[3]) > .15 ? pad.axes[3] * 1.5 * DT : 0), -.6, .35); mouseDX = mouseDY = 0;
  const fwd = [Math.sin(cam.yaw), 0, -Math.cos(cam.yaw)], right = [Math.cos(cam.yaw), 0, Math.sin(cam.yaw)];
  // player
  if (player.auto) { cam.yaw = player.face; }
  else if (player.down > 0) { player.down -= DT; if (player.down <= 0) respawn(player); }
  else { let mx = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0), mz = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0); if (pad) { if (Math.abs(pad.axes[0]) > .15) mx += pad.axes[0]; if (Math.abs(pad.axes[1]) > .15) mz -= pad.axes[1]; }
    const sp = (keys.has("ShiftLeft") ? 9 : 6.2), m = Math.hypot(mx, mz); let tvx = 0, tvz = 0; if (m > .05) { const k = sp / Math.max(1, m); tvx = (right[0] * mx + fwd[0] * mz) * k; tvz = (right[2] * mx + fwd[2] * mz) * k; }
    player.vx = lerp(player.vx, tvx, .2); player.vz = lerp(player.vz, tvz, .2); player.x += player.vx * DT; player.z += player.vz * DT; pushOut(player); vert(player, tvx, tvz, keys.has("KeyE") || !!(pad && pad.buttons[1] && pad.buttons[1].pressed));
    player.face = cam.yaw; player.walk += Math.hypot(player.vx, player.vz) * DT;
    player.cool -= DT; if (fireReq && player.cool <= 0) { const aim = norm([fwd[0] * Math.cos(cam.pitch + .08), Math.sin(cam.pitch + .08), fwd[2] * Math.cos(cam.pitch + .08)]); throwBall(player, aim, 22, 1.9); player.cool = .45; } }
  fireReq = false; }
  // bots (AI module below: ?ai=legacy | v1 | v2)
  aiStepAll();
  // balls
  for (const b of balls) { if (!b.live) continue; b.vy -= 9.81 * DT; b.x += b.vx * DT; b.y += b.vy * DT; b.z += b.vz * DT; b.life -= DT;
    if (b.y < .22) { b.y = .22; b.vy = -b.vy * .45; b.vx *= .7; b.vz *= .7; b.bounces++; if (b.bounces > 2) b.live = false; }
    for (const ci of colBox(b.x - .3, b.z - .3, b.x + .3, b.z + .3)) { const c = COL[ci]; if (b.y < c.h + .2 && b.y > (c.y0 || 0) - .2 && b.x > c.x0 - .2 && b.x < c.x1 + .2 && b.z > c.z0 - .2 && b.z < c.z1 + .2) { if (b.y > c.h) { b.vy = Math.abs(b.vy) * .4; b.y = c.h + .2; } else { const px = Math.min(Math.abs(b.x - c.x0), Math.abs(b.x - c.x1)), pz = Math.min(Math.abs(b.z - c.z0), Math.abs(b.z - c.z1)); if (px < pz) b.vx = -b.vx * .4; else b.vz = -b.vz * .4; b.bounces++; } } }
    if (b.bounces === 0) for (const a of actors) { if ((GM ? !GM.hostile(b.owner || { team: b.team }, a) : a.team === b.team) || a.down > 0 || a.gone) continue; if (Math.hypot(a.x - b.x, a.z - b.z) < .7 && b.y > a.y - .1 && b.y < a.y + 2.3) { b.live = false; b.hit = 1; tag(a, b.owner); break; } }
    if (b.life <= 0) b.live = false; }
  for (let i = balls.length - 1; i >= 0; i--) if (!balls[i].live) { aiBallDone(balls[i]); balls.splice(i, 1); }
  // orbs
  for (const o of orbs) { if (MAP === "map03") { o.alive = false; continue; } if (!o.alive) { if (GM && o.off) continue; o.t -= DT; if (o.t <= 0) o.alive = true; continue; } for (const a of actors) if (a.down <= 0 && Math.hypot(a.x - o.x, a.z - o.z) < 1.6) { o.alive = false; o.t = 15; if (GM) { GM.addScore(a.team, 3); } else S.score[a.team] += 3; if (a.m) a.m.orbs++; if (a === player) S.stats.orbs++; S.feed.unshift({ t: S.t, txt: CAST[a.charId - 1].name + "  grabbed a TOSS UP ORB  +3", team: a.team }); sfx("orb"); break; } }
  // health pads restore shields
  for (const a of actors) { for (const [x, z] of [[-18, -10], [18, -10], [-30, 20], [30, 20], [0, -21.5]]) if (Math.hypot(a.x - x, a.z - z) < 1.2) a.shields = 3; a.flash = Math.max(0, a.flash - DT); a.throwPose = Math.max(0, a.throwPose - DT); }
  if (GM) { GM.afterStep(); return; }
  if (S.timeLeft <= 0 || S.score[0] >= WIN_SCORE || S.score[1] >= WIN_SCORE) { S.scene = "results"; S.over = { win: S.score[0] > S.score[1] ? 0 : S.score[1] > S.score[0] ? 1 : -1 }; sfx("end"); document.exitPointerLock?.(); }
}

// ---------------------------------------------------------------- rendering
function camera() { if (window.__camOverride) { const o = window.__camOverride; cam.pos = o.eye; return lookAt(o.eye, o.tgt, [0, 1, 0]); } const p = player || { x: 0, z: 0, y: 0 }; const back = S.scene === "lobby" || S.scene === "loading" ? null : 1;
  if (!back) { const t = performance.now() / 1000 * .06; const eye = [Math.sin(t) * 70, 26, Math.cos(t) * 55]; cam.pos = eye; return lookAt(eye, [0, 0, 0], [0, 1, 0]); }
  const dist = 6.2, cp = Math.cos(cam.pitch), f = [Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), -Math.cos(cam.yaw) * cp], r = [Math.cos(cam.yaw), 0, Math.sin(cam.yaw)];
  const tgt = [p.x + r[0] * .9, 1.9 + (p.y || 0), p.z + r[2] * .9]; let eye = [tgt[0] - f[0] * dist, Math.max(.6, tgt[1] - f[1] * dist + .8), tgt[2] - f[2] * dist];
  for (let k = 1; k <= 10; k++) { const t = k / 10, q = [lerp(tgt[0], eye[0], t), lerp(tgt[1], eye[1], t), lerp(tgt[2], eye[2], t)]; if (COL.some(c => q[1] < c.h && q[1] > (c.y0 || 0) && q[0] > c.x0 - .2 && q[0] < c.x1 + .2 && q[2] > c.z0 - .2 && q[2] < c.z1 + .2)) { eye = [lerp(tgt[0], eye[0], (k - 1) / 10), lerp(tgt[1], eye[1], (k - 1) / 10) + .3, lerp(tgt[2], eye[2], (k - 1) / 10)]; break; } }
  cam.pos = eye; cam.dir = f; return lookAt(eye, add(eye, f), [0, 1, 0]); }
function setMain(P, vp, eye) { gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.uVP, false, vp); gl.uniformMatrix4fv(P.u.uLVP, false, LVP); gl.uniformMatrix4fv(P.u.uLVPF, false, LVPF); gl.uniform3fv(P.u.uSun, SUN); gl.uniform3fv(P.u.uSunCol, MAP === "map03" ? [1.55, 1.52, 1.62] : MAP === "map02" ? [3.3, 3.0, 2.5] : [3.0, 2.78, 2.42]); gl.uniform3fv(P.u.uSky, MAP === "map03" ? [.30, .29, .44] : MAP === "map02" ? [.27, .33, .52] : [.40, .52, .74]); gl.uniform3fv(P.u.uGround, MAP === "map03" ? [.12, .10, .16] : [.20, .18, .15]); gl.uniform3fv(P.u.uFog, FOG); gl.uniform3fv(P.u.uEye, eye); gl.uniform1f(P.u.uFogD, MAP === "map03" ? .006 : MAP === "map02" ? .0007 : .0021); if (P.u.uCy !== undefined) gl.uniform1f(P.u.uCy, MAP === "map03" ? 1 : 0); gl.uniform1f(P.u.uExp, MAP === "map03" ? 1.25 : MAP === "map02" ? .68 : .66);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.uniform1i(P.u.uShadow, 1); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, shadowTexF); gl.uniform1i(P.u.uShadowF, 2); gl.uniform1i(P.u.uTex, 0); }
function drawBatch(P, b, m = IDENT, tint = null, emit = null) { gl.uniformMatrix4fv(P.u.uM, false, m); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform1f(P.u.uSpec, b.spec); gl.uniform1f(P.u.uRough, b.rough ?? .6); gl.uniform1f(P.u.uBump, b.bump || 0); gl.uniform1f(P.u.uMacro, b.macro || 0); gl.uniform1f(P.u.uAlpha, b.alpha || 0); gl.uniform3fv(P.u.uEmit, emit || b.emit); gl.bindVertexArray(b.vao); gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); }
const sm = (x, y, z, s) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
const NOSHADOW = new Set(["c3floor", "c3conc", "c3hall", "c3roof", "c3lamp", "c3sign", "c3logo", "c3spB", "c3spP", "c3haz", "f5stone", "f5deck", "glass", "floorB", "floorBlue", "floorPink", "grass", "turf", "rubberO", "rubberP", "rubberR", "pavers", "concrete", "fence", "center", "spawnA", "spawnB"]);
function shadowPass(fbo, lvp) { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.1, 2);
  gl.useProgram(P_DEPTH.p); gl.uniformMatrix4fv(P_DEPTH.u.uLVP, false, lvp); gl.uniformMatrix4fv(P_DEPTH.u.uM, false, IDENT);
  for (const k in B) { if (NOSHADOW.has(k)) continue; gl.bindVertexArray(B[k].vao); gl.drawElements(gl.TRIANGLES, B[k].count, gl.UNSIGNED_INT, 0); } }
let animNow = 0;
let HUDVP = null;
const DUST = [], dustSteps = new WeakMap();
function spriteView(a, ang) { const T = spriteTex.get(a.charId); if (!T) return null; const rel = ((ang - a.face) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
  let vi = Math.abs(rel) < Math.PI / 4 ? 0 : Math.abs(rel) > Math.PI * .75 ? 2 : 1; if (a.throwPose > 0 && vi === 0) vi = 3;
  const flip = vi === 1 && rel > 0 ? 1 : 0, sp = Math.hypot(a.vx || 0, a.vz || 0), idl = animNow * 2.1 + a.charId * 1.7;
  let amp = S.scene === "play" && !a.climbing && !a.frozen && !a.gone && a.down <= 0 ? clamp((sp - .45) / 4.6, 0, 1) : 0;
  if (a.vy && Math.abs(a.vy) > 1.2) amp *= clamp(1 - (Math.abs(a.vy) - 1.2) / 5.5, .2, 1);
  const stride = (a.walk || 0) * 2.35, step = Math.abs(Math.sin(stride)), th = a.throwPose > 0 ? Math.sin((a.throwPose / .35) * Math.PI) : 0;
  const bob = .008 + Math.sin(idl) * .007 + step * .145 * amp + th * .03;
  const sy = 1 + (step - .5) * .11 * amp + Math.sin(idl) * .006 + th * .035;
  const sx = 1 - (step - .5) * .07 * amp - th * .015;
  return { v: T[vi], flip, hgt: 1.75, bob, sx, sy, stride, amp, runView: vi === 1 ? 1 : vi === 2 ? 2 : 0, dir: flip ? -1 : 1 }; }
function emitDust(a, sv) {
  if (sv.amp < .4 || Math.abs(a.vy || 0) > 1.5) return;
  const ps = Math.floor(sv.stride / Math.PI), prev = dustSteps.get(a);
  if (prev === undefined) { dustSteps.set(a, ps); return; }
  if (ps === prev) return; dustSteps.set(a, ps);
  if (DUST.length > 150) return;
  const spd = Math.hypot(a.vx || 0, a.vz || 0) || 1, ux = (a.vx || 0) / spd, uz = (a.vz || 0) / spd;
  const col = MAP === "map03" ? [.72, .90, 1.0] : MAP === "map02" ? [1.0, .93, .82] : [.97, .96, .90];
  for (let k = 0; k < 2; k++) { const q = Math.abs(Math.sin(ps * 2.13 + a.charId * 1.7 + k * 2.4)) - .5;
    DUST.push({ x: a.x - ux * .12 + uz * q * .55, y: (a.y || 0) + .14 + k * .07, z: a.z - uz * .12 - ux * q * .55,
      vx: -ux * (.5 + k * .35) + uz * q * .8, vy: .5 + k * .35, vz: -uz * (.5 + k * .35) - ux * q * .8,
      age: 0, life: .36 + k * .16, size: .32 + k * .20, col }); }
}
let farShadowDone = false;
const P_SHDBG = prog(COMMON + "out vec2 vP; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); vP=p; gl_Position=vec4(p*.45-.98,0.,1.); }", COMMON + "in vec2 vP; uniform highp sampler2D uD; out vec4 o; void main(){ float d=texture(uD,vP).r; o=vec4(vec3(pow(d,8.)),1.); }");
function shadowDebug() { gl.useProgram(P_SHDBG.p); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.uniform1i(P_SHDBG.u.uD, 3); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.DEPTH_TEST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0); }
window.__dbg = { gl, P_SDEPTH, P_DEPTH, P_PUFF, spriteTex, actors, dust: DUST, get LVP() { return LVP; }, LVPF, SUN, nofar: qs.has("nofar") };
const CYPP = (() => { if (MAP !== "map03") return null; const bloomOn = qs.get("bloom") !== "0", outOn = qs.get("outline") === "1"; if (!bloomOn && !outOn) return null;
  const mk = (w, h, depth) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); let d = null;
    if (depth) { d = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, d); gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, d, 0); }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; gl.bindFramebuffer(gl.FRAMEBUFFER, null); return ok ? { f, t, d, w, h } : null; };
  const sc = mk(W, H, true), qw = W >> 3, qh = H >> 3, a = mk(qw, qh), b = mk(qw, qh); if (!sc || !a || !b) return null;
  const VS = "out vec2 vUv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv = p; gl_Position = vec4(p*2.-1., 0., 1.); }";
  const bright = prog(COMMON + VS, COMMON + "in vec2 vUv; uniform sampler2D uT; uniform vec2 uS; out vec4 o; vec3 br(vec2 uv){ vec3 c = texture(uT, uv).rgb; float l = max(c.r, max(c.g, c.b)); return c * smoothstep(.86, 1.0, l); } void main(){ vec3 c = br(vUv + uS*vec2(1., 3.)) + br(vUv + uS*vec2(-3., 1.)) + br(vUv + uS*vec2(3., -1.)) + br(vUv + uS*vec2(-1., -3.)); o = vec4(c * .25, 1.); }");
  const blur = prog(COMMON + VS, COMMON + "in vec2 vUv; uniform sampler2D uT; uniform vec2 uD; out vec4 o; void main(){ vec3 c = texture(uT, vUv).rgb * 4.; for (int i = 0; i < 4; i++) { vec2 e = i == 0 ? vec2(uD.x, 0.) : i == 1 ? vec2(0., uD.y) : vec2(0.); c += texture(uT, vUv + e).rgb * 2.; } c += texture(uT, vUv - vec2(uD.x, 0.)).rgb * 2. + texture(uT, vUv - vec2(0., uD.y)).rgb * 2.; c += texture(uT, vUv + uD).rgb + texture(uT, vUv - uD).rgb + texture(uT, vUv + vec2(uD.x, -uD.y)).rgb + texture(uT, vUv + vec2(-uD.x, uD.y)).rgb; o = vec4(c / 16., 1.); }");
  const comp = prog(COMMON + VS, COMMON + "in vec2 vUv; uniform sampler2D uT, uB, uD; uniform vec2 uPx; uniform float uBloom, uOut, uNear, uFar, uOrtho; out vec4 o; float lz(vec2 uv){ float d = texture(uD, uv).r; if (uOrtho > .5) return uNear + d * (uFar - uNear); return uNear * uFar / (uFar - d * (uFar - uNear)); } void main(){ vec3 c = texture(uT, vUv).rgb; c += texture(uB, vUv).rgb * uBloom; if (uOut > 0.) { float z = lz(vUv); float e = max(abs(lz(vUv + vec2(uPx.x, 0.) * 1.6) - z), abs(lz(vUv + vec2(0., uPx.y) * 1.6) - z)); float edge = smoothstep(.10, .40, e / max(z, .001) * 10.); c *= 1. - .78 * edge * uOut; } o = vec4(c, 1.); }");
  const BS = parseFloat(qs.get("bloom") || "") || .28;
  return { sc, a, b, bright, blur, comp, bloomOn, outOn, BS, lvl: 1, tn: 0, acc: 0, slow: 0, fast: 0, auto: qs.get("autothrottle") !== "0" }; })();
function cyPost(orthoTop) { const P = CYPP; if (!P) return; gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false); gl.bindVertexArray(quadVao); gl.activeTexture(gl.TEXTURE0);
  // auto-throttle: window of 24 rendered frames; step bloom down (full -> half -> off) if the average frame interval exceeds ~43.5 ms, step back up after ~4 s comfortably under it
  const tn = performance.now(); if (P.tn) { const dt = tn - P.tn; if (dt < 500) { P.acc += dt; P.n = (P.n || 0) + 1; } if (P.n >= 24) { const avg = P.acc / P.n; P.acc = 0; P.n = 0;
      if (P.auto && P.bloomOn) { if (avg > 43.5) { P.fast = 0; if (++P.slow >= 2 && P.lvl > 0) { P.lvl = P.lvl === 1 ? .5 : 0; P.slow = 0; } } else if (avg < 42.2) { P.slow = 0; if (++P.fast >= 4 && P.lvl < 1) { P.lvl = P.lvl === 0 ? .5 : 1; P.fast = 0; } } else { P.slow = 0; P.fast = 0; } } } } P.tn = tn;
  const bloomNow = P.bloomOn && P.lvl > 0;
  if (bloomNow) { gl.bindFramebuffer(gl.FRAMEBUFFER, P.a.f); gl.viewport(0, 0, P.a.w, P.a.h); gl.useProgram(P.bright.p); gl.uniform1i(P.bright.u.uT, 0); gl.uniform2fv(P.bright.u.uS, [1 / W, 1 / H]); gl.bindTexture(gl.TEXTURE_2D, P.sc.t); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, P.b.f); gl.useProgram(P.blur.p); gl.uniform1i(P.blur.u.uT, 0); gl.uniform2fv(P.blur.u.uD, [1.6 / P.a.w, 1.6 / P.a.h]); gl.bindTexture(gl.TEXTURE_2D, P.a.t); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); const c = P.comp; gl.useProgram(c.p);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, P.sc.t); gl.uniform1i(c.u.uT, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, P.b.t); gl.uniform1i(c.u.uB, 1); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, P.sc.d); gl.uniform1i(c.u.uD, 2);
  gl.uniform2fv(c.u.uPx, [1 / W, 1 / H]); gl.uniform1f(c.u.uBloom, bloomNow ? P.BS * P.lvl : 0); gl.uniform1f(c.u.uOut, P.outOn ? 1 : 0); gl.uniform1f(c.u.uNear, .2); gl.uniform1f(c.u.uFar, 600); gl.uniform1f(c.u.uOrtho, orthoTop ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // tile GPUs: the offscreen depth is not needed after the composite, and the default framebuffer depth is not needed after the frame
  gl.bindFramebuffer(gl.FRAMEBUFFER, P.sc.f); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH, gl.STENCIL]);
  gl.activeTexture(gl.TEXTURE0); gl.depthMask(true); gl.enable(gl.DEPTH_TEST); }
function render() {
  if (CYPP) gl.bindFramebuffer(gl.FRAMEBUFFER, CYPP.sc.f);
  const view = camera(), CYTOP = MAP === "map03" && (cam.pos[1] > 40 || qs.has("topcam")), proj = CYTOP ? ortho(-24.3 * W / H, 24.3 * W / H, -24.3, 24.3, .2, 600) : persp(55 * Math.PI / 180, W / H, .2, 600), vp = mm(proj, view); HUDVP = vp; const now = performance.now() / 1000;
  const dtAnim = animNow ? Math.min(.05, Math.max(0, now - animNow)) : 0; animNow = now;
  for (let i = DUST.length - 1; i >= 0; i--) { const p = DUST[i]; p.age += dtAnim; if (p.age >= p.life) { DUST.splice(i, 1); continue; } p.x += p.vx * dtAnim; p.y += p.vy * dtAnim; p.z += p.vz * dtAnim; p.vy -= .35 * dtAnim; p.vx *= 1 - .9 * dtAnim; p.vz *= 1 - .9 * dtAnim; }
  if (!farShadowDone) { shadowPass(shadowFboF, LVPF); farShadowDone = true; }
  updateLVP(); shadowPass(shadowFbo, LVP);
  for (const o of orbs) if (o.alive && !(MAP === "map03")) { gl.uniformMatrix4fv(P_DEPTH.u.uM, false, sm(o.x, 1.3 + Math.sin(now * 2 + o.x) * .15, o.z, .45)); gl.bindVertexArray(orbMesh.vao); gl.drawElements(gl.TRIANGLES, orbMesh.count, gl.UNSIGNED_INT, 0); }
  for (const b of balls) { gl.uniformMatrix4fv(P_DEPTH.u.uM, false, sm(b.x, b.y, b.z, .2)); gl.bindVertexArray(ballMesh.vao); gl.drawElements(gl.TRIANGLES, ballMesh.count, gl.UNSIGNED_INT, 0); }
  const toSun = Math.atan2(SUN[0], -SUN[2]), rS = norm([Math.cos(toSun), 0, Math.sin(toSun)]);
  gl.useProgram(P_SDEPTH.p); gl.uniformMatrix4fv(P_SDEPTH.u.uLVP, false, LVP); gl.bindVertexArray(quadVao); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(P_SDEPTH.u.uTex, 0); gl.uniform3fv(P_SDEPTH.u.uR, rS);
  for (const a of actors) { if (a.down > 0) continue; const sv = spriteView(a, toSun); if (!sv) continue; gl.bindTexture(gl.TEXTURE_2D, sv.v.tex); gl.uniform3fv(P_SDEPTH.u.uC, [a.x, sv.bob + a.y, a.z]); gl.uniform2fv(P_SDEPTH.u.uSize, [sv.hgt * sv.v.asp * sv.sx, sv.hgt * sv.sy]); gl.uniform1f(P_SDEPTH.u.uFlip, sv.flip); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0); }
  gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, CYPP ? CYPP.sc.f : null); gl.viewport(0, 0, W, H);
  gl.clearColor(...FOG, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.useProgram(P_SKY.p); gl.uniformMatrix4fv(P_SKY.u.uIVP, false, inv4(mm(proj, [...view.slice(0, 12), 0, 0, 0, 1]))); gl.uniform3fv(P_SKY.u.uSun, SUN); gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true);
  gl.enable(gl.CULL_FACE); setMain(P_MAIN_USE, vp, cam.pos); for (const k in B) if (k !== "fence" && k !== "glass" && !(MAP === "map03" && cam.pos[1] > 12.5 && (k === "c3roof" || k === "c3lamp"))) drawBatch(P_MAIN_USE, B[k]);
  for (const o of orbs) if (o.alive && !(MAP === "map03")) drawBatch(P_MAIN_USE, { ...orbMesh, tex: TEX.white, spec: 1, rough: .25, emit: [.9, .7, .1] }, sm(o.x, 1.3 + Math.sin(now * 2 + o.x) * .15, o.z, .45));
  for (const b of balls) drawBatch(P_MAIN_USE, { ...ballMesh, tex: TEX.white, spec: 1, rough: .25, emit: b.team ? [.9, .2, .5] : [.15, .55, 1] }, sm(b.x, b.y, b.z, .2));
  gl.disable(gl.CULL_FACE); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); drawBatch(P_MAIN_USE, B.fence); drawBatch(P_MAIN_USE, B.glass); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  if (GLOW.L) { gl.useProgram(P_GLOW.p); gl.uniformMatrix4fv(P_GLOW.u.uVP, false, vp); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); for (const [b, md] of [[GLOW.L, 0], [GLOW.R, 1], [GLOW.H, 2]]) { if (!b.count) continue; gl.uniform1f(P_GLOW.u.uMode, md); gl.bindVertexArray(b.vao); gl.drawElements(gl.TRIANGLES, b.count, gl.UNSIGNED_INT, 0); } gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.depthMask(true); }
  gl.useProgram(P_DECAL.p); gl.uniformMatrix4fv(P_DECAL.u.uVP, false, vp); gl.uniform1i(P_DECAL.u.uTex, 0); gl.activeTexture(gl.TEXTURE0); gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4);
  gl.uniformMatrix4fv(P_DECAL.u.uM, false, IDENT); for (const [d, k] of [[DEC.lin, .42], [DEC.rad, .38]]) { gl.bindTexture(gl.TEXTURE_2D, d.tex); gl.uniform1f(P_DECAL.u.uK, k); gl.bindVertexArray(d.vao); gl.drawElements(gl.TRIANGLES, d.count, gl.UNSIGNED_INT, 0); }
  gl.bindTexture(gl.TEXTURE_2D, TEX.aoRad); gl.uniform1f(P_DECAL.u.uK, .34); gl.bindVertexArray(decalQuad.vao);
  for (const a of actors) if (a.down <= 0) { gl.uniformMatrix4fv(P_DECAL.u.uM, false, [.62, 0, 0, 0, 0, 1, 0, 0, 0, 0, .62, 0, a.x, .07 + a.y, a.z, 1]); gl.drawElements(gl.TRIANGLES, decalQuad.count, gl.UNSIGNED_INT, 0); }
  gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.depthMask(true);
  gl.useProgram(P_SPRITE.p); gl.uniformMatrix4fv(P_SPRITE.u.uVP, false, vp); gl.uniformMatrix4fv(P_SPRITE.u.uLVP, false, LVP); gl.uniform3fv(P_SPRITE.u.uSunO, mul(norm([SUN[0], 0, SUN[2]]), .5)); gl.uniform1f(P_SPRITE.u.uAmbL, .6);
  gl.uniform3fv(P_SPRITE.u.uFog, FOG); gl.uniform3fv(P_SPRITE.u.uEye, cam.pos); gl.uniform1f(P_SPRITE.u.uFogD, MAP === "map03" ? .006 : MAP === "map02" ? .0007 : .0021); gl.bindVertexArray(quadVao); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.uniform1i(P_SPRITE.u.uShadow, 1); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(P_SPRITE.u.uTex, 0);
  const sorted = actors.filter(a => a.down <= 0 || Math.floor(now * 8) % 2).slice().sort((p, q) => Math.hypot(q.x - cam.pos[0], q.z - cam.pos[2]) - Math.hypot(p.x - cam.pos[0], p.z - cam.pos[2]));
  for (const a of sorted) { const toCam = Math.atan2(cam.pos[0] - a.x, -(cam.pos[2] - a.z)); const sv = spriteView(a, toCam); if (!sv) continue; const r = norm([Math.cos(toCam), 0, Math.sin(toCam)]);
    emitDust(a, sv);
    const sp = Math.hypot(a.vx || 0, a.vz || 0), sideV = sv.amp > 0 && sp > .01 ? (a.vx * r[0] + a.vz * r[2]) / sp : 0;
    const lean = sv.amp * (sideV * .20 + Math.sin(sv.stride) * .04), cl = Math.cos(lean), sl = Math.sin(lean);
    gl.bindTexture(gl.TEXTURE_2D, sv.v.tex); gl.uniform3fv(P_SPRITE.u.uC, [a.x, sv.bob + a.y, a.z]); gl.uniform3fv(P_SPRITE.u.uR, [r[0] * cl, -sl, r[2] * cl]); gl.uniform3fv(P_SPRITE.u.uU, [r[0] * sl, cl, r[2] * sl]); gl.uniform2fv(P_SPRITE.u.uSize, [sv.hgt * sv.v.asp * sv.sx, sv.hgt * sv.sy]); gl.uniform1f(P_SPRITE.u.uFlip, sv.flip); gl.uniform4f(P_SPRITE.u.uAnim, sv.amp, sv.stride, sv.runView, sv.dir);
    gl.uniform3fv(P_SPRITE.u.uTint, [1.0, .99, .96]); gl.uniform1f(P_SPRITE.u.uFlash, a.flash > 0 ? .55 : 0); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0); }
  if (DUST.length) { gl.useProgram(P_PUFF.p); gl.uniformMatrix4fv(P_PUFF.u.uVP, false, vp); gl.uniform3fv(P_PUFF.u.uR, [view[0], view[4], view[8]]); gl.uniform3fv(P_PUFF.u.uU, [view[1], view[5], view[9]]); gl.bindVertexArray(quadVao); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    for (const p of DUST) { const k = p.age / p.life, al = (1 - k) * (1 - k) * .75, sz = p.size * (.65 + k * 1.35); gl.uniform3fv(P_PUFF.u.uC, [p.x, p.y, p.z]); gl.uniform1f(P_PUFF.u.uSize, sz); gl.uniform4f(P_PUFF.u.uCol, p.col[0], p.col[1], p.col[2], al); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0); }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.CULL_FACE); }
  gl.enable(gl.CULL_FACE);
  if (qs.has("shdbg")) shadowDebug();
  if (CYPP) cyPost(CYTOP);
}

// ---------------------------------------------------------------- HUD (2D canvas over WebGL)
const FONT_T = "'Lilita One', 'Arial Black', sans-serif", FONT_UI = "'Baloo 2', 'Segoe UI', sans-serif";
function rr(x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function txt(s, x, y, o = {}) { const { size = 28, font = FONT_UI, weight = 800, color = "#fff", align = "left", base = "alphabetic", shadow = true, stroke = 0 } = o; g.font = weight + " " + size + "px " + font; g.textAlign = align; g.textBaseline = base; if (stroke) { g.lineJoin = "round"; g.strokeStyle = "rgba(20,8,50,.9)"; g.lineWidth = stroke; g.strokeText(s, x, y); } if (shadow) { g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 8; g.shadowOffsetY = 2; } g.fillStyle = color; g.fillText(s, x, y); g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0; }
let overview = null, mapThumb = null;
const ENG = { status: "starting", tick: 0, ok: 0, ms: 0, campaign: 0, last: "", maxMs: 0 };
const LOBBY_QUIT = { x: W - 64 - 230, y: 34, w: 230, h: 60 };
const PAUSE_BTNS = { resume: { x: W / 2 - 210, y: H / 2 + 74, w: 420, h: 74 }, quit: { x: W / 2 - 210, y: H / 2 + 168, w: 420, h: 74 } };
function drawHudButton(r, label, red, hov) {
  g.save(); g.shadowColor = hov ? (red ? "rgba(255,70,90,.95)" : "rgba(255,225,90,.95)") : "rgba(0,0,0,.6)"; g.shadowBlur = hov ? 26 : 12; g.shadowOffsetY = 4;
  const gr = g.createLinearGradient(0, r.y, 0, r.y + r.h);
  if (red) { gr.addColorStop(0, hov ? "#ff5d6b" : "#e93848"); gr.addColorStop(1, hov ? "#d01f31" : "#b31526"); }
  else { gr.addColorStop(0, hov ? "#ffe46b" : "#ffd23a"); gr.addColorStop(1, hov ? "#ffb42a" : "#ff9a1f"); }
  rr(r.x, r.y, r.w, r.h, r.h / 2); g.fillStyle = gr; g.fill(); g.restore();
  g.strokeStyle = "#fff"; g.lineWidth = hov ? 4 : 3; rr(r.x, r.y, r.w, r.h, r.h / 2); g.stroke();
  if (red) { rr(r.x + 30, r.y + r.h / 2 - 10, 20, 20, 4); g.fillStyle = "#fff"; g.fill(); txt(label, r.x + r.w / 2 + 14, r.y + r.h / 2 + 2, { size: 28, font: FONT_T, weight: 400, color: "#fff", align: "center", base: "middle", spacing: 1 }); }
  else txt(label, r.x + r.w / 2, r.y + r.h / 2 + 2, { size: 28, font: FONT_T, weight: 400, color: "#2a1060", align: "center", base: "middle", spacing: 1 });
}
function projectHUD(x, y, z) { const m = HUDVP; if (!m) return null;
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (cw <= .05) return null; return { x: (cx / cw * .5 + .5) * W, y: (.5 - cy / cw * .5) * H, w: cw }; }
function drawUserTags() {
  if (!NETG || !NETG.player || !HUDVP) return;
  for (const a of actors) {
    if (!a || a === player || a.net === undefined || a.down > 0 || a.gone) continue;
    const p = projectHUD(a.x, (a.y || 0) + 2.12 + (a.climbPose ? .1 : 0), a.z);
    if (!p || p.x < -80 || p.x > W + 80 || p.y < -40 || p.y > H + 40) continue;
    const d = Math.max(1.5, Math.hypot(a.x - cam.pos[0], (a.y || 0) + 1.2 - cam.pos[1], a.z - cam.pos[2]));
    const size = Math.round(clamp(260 / d, 20, 34)), ph = size * 1.42, x = p.x, y = p.y;
    g.font = "800 " + size + "px " + FONT_UI; const tw = g.measureText("USER").width, pw = tw + size * .9;
    g.beginPath(); g.moveTo(x - ph * .22, y + ph * .42); g.lineTo(x, y + ph * .82); g.lineTo(x + ph * .22, y + ph * .42); g.closePath();
    g.fillStyle = "#e01b2e"; g.strokeStyle = "rgba(20,8,30,.88)"; g.lineWidth = Math.max(2, size * .13); g.fill(); g.stroke();
    rr(x - pw / 2, y - ph / 2, pw, ph, ph * .32); g.fillStyle = "#e01b2e"; g.fill(); g.strokeStyle = "rgba(255,255,255,.95)"; g.lineWidth = Math.max(2, size * .1); g.stroke();
    g.textAlign = "center"; g.textBaseline = "middle";
    g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 4; g.shadowOffsetY = 1; g.fillStyle = "#fff"; g.fillText("USER", x, y + size * .03);
    g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0;
  }
}
function drawHUD(now) {
  g.clearRect(0, 0, W, H);
  const cur = S.scene === "play" ? "none" : "crosshair"; if (hud.style.cursor !== cur) hud.style.cursor = cur;
  if (S.scene === "loading") { g.fillStyle = "#160a45"; g.fillRect(0, 0, W, H); txt("Loading " + (qs.get("map") === "map02" ? "Two-Level Fortress" : qs.get("map") === "map03" ? "Cyber Ring" : "Family Park") + "…", W / 2, H / 2, { size: 48, font: FONT_T, weight: 400, align: "center" }); return; }
  if (S.scene === "lobby") return drawLobby(now);
  if (S.scene === "netwait") return drawNetWait();
  // top bar: score pills + timer
  const tl = Math.max(0, Math.ceil(S.timeLeft)), mm2 = Math.floor(tl / 60), ss = String(tl % 60).padStart(2, "0");
  rr(W / 2 - 150, 26, 300, 96, 26); g.fillStyle = "rgba(20,10,60,.82)"; g.fill(); g.strokeStyle = "rgba(255,255,255,.5)"; g.lineWidth = 3; rr(W / 2 - 150, 26, 300, 96, 26); g.stroke();
  txt(mm2 + ":" + ss, W / 2, 96, { size: 64, font: FONT_T, weight: 400, align: "center", color: tl <= 20 ? "#ff7a8a" : "#fff" });
  for (const [team, x, col, label] of [[0, W / 2 - 400, "#2f7fd8", "TEAM A"], [1, W / 2 + 170, "#e0479a", "TEAM B"]]) { rr(x, 34, 230, 80, 22); g.fillStyle = col; g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 4; rr(x, 34, 230, 80, 22); g.stroke(); txt(label, x + 22, 66, { size: 24 }); txt(String(S.score[team]), x + 208, 100, { size: 60, font: FONT_T, weight: 400, align: "right" }); }
  txt("FIRST TO " + WIN_SCORE, W / 2, 150, { size: 20, align: "center", color: "rgba(255,255,255,.85)" });
  // player card
  if (player) { const c = CAST[player.charId - 1]; rr(40, H - 170, 430, 130, 26); g.fillStyle = "rgba(20,10,60,.82)"; g.fill(); const pt = portraits.get(player.charId); if (pt) { g.save(); rr(52, H - 160, 110, 110, 20); g.clip(); g.fillStyle = "#3a2a8a"; g.fillRect(52, H - 160, 110, 110); g.drawImage(pt, 52 + 55 - 48 * pt.width / pt.height, H - 158, 96 * pt.width / pt.height, 106); g.restore(); }
    txt(c.name, 180, H - 118, { size: 36, font: FONT_T, weight: 400 }); txt(c.role, 180, H - 88, { size: 20, weight: 600, color: "rgba(255,255,255,.8)" });
    for (let i = 0; i < 3; i++) { rr(180 + i * 72, H - 74, 62, 20, 10); g.fillStyle = i < player.shields ? "#4fe3ff" : "rgba(255,255,255,.18)"; g.fill(); } txt("SHIELDS", 400, H - 57, { size: 16, color: "rgba(255,255,255,.7)" }); }
  // crosshair
  if (S.scene === "play" && player.down <= 0) { g.strokeStyle = "rgba(255,255,255,.95)"; g.lineWidth = 3; const cx = W / 2, cy = H / 2; g.beginPath(); g.arc(cx, cy, 14, 0, 7); g.stroke(); g.beginPath(); g.moveTo(cx - 28, cy); g.lineTo(cx - 18, cy); g.moveTo(cx + 18, cy); g.lineTo(cx + 28, cy); g.moveTo(cx, cy - 28); g.lineTo(cx, cy - 18); g.moveTo(cx, cy + 18); g.lineTo(cx, cy + 28); g.stroke(); }
  if (S.scene === "play") drawUserTags();
  if (player && player.down > 0 && S.scene === "play") { rr(W / 2 - 300, H / 2 - 70, 600, 140, 30); g.fillStyle = "rgba(20,10,60,.85)"; g.fill(); txt("TAGGED!", W / 2, H / 2 - 4, { size: 64, font: FONT_T, weight: 400, align: "center", color: "#ff7a9a" }); txt("Respawning at Team A spawn in " + player.down.toFixed(1) + " s", W / 2, H / 2 + 44, { size: 26, align: "center" }); }
  // minimap from the map overview
  if (mapThumb) { const mw = 360, mh = 240, mx = W - mw - 40, my = 30; g.save(); rr(mx, my, mw, mh, 20); g.clip(); g.drawImage(mapThumb, mx, my, mw, mh); g.fillStyle = "rgba(10,6,30,.15)"; g.fillRect(mx, my, mw, mh);
    const P = MAP === "map03" ? (x, z) => [mx + (x + 41) / 82 * mw, my + (z + 23.5) / 47 * mh] : MAP === "map02" ? (x, z) => [mx + (x + 66) / 132 * mw, my + (z + 52) / 104 * mh] : (x, z) => [mx + (x + 60) / 120 * mw, my + (z + 40) / 80 * mh];
    for (const o of orbs) if (o.alive && !(MAP === "map03")) { const [x, y] = P(o.x, o.z); g.fillStyle = "#ffd23a"; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    for (const a of actors) { if (a.down > 0) continue; const [x, y] = P(a.x, a.z); g.fillStyle = a === player ? "#ffffff" : a.team ? "#ff4fa8" : "#4fc3ff"; g.strokeStyle = "#1d0f4a"; g.lineWidth = 3; g.beginPath(); g.arc(x, y, a === player ? 8 : 6, 0, 7); g.fill(); g.stroke(); if (a === player) { g.strokeStyle = "#fff"; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(cam.yaw) * 20, y - Math.cos(cam.yaw) * 20); g.stroke(); } }
    g.restore(); g.strokeStyle = "#fff"; g.lineWidth = 4; rr(mx, my, mw, mh, 20); g.stroke(); txt(MAPNAME, mx + 16, my + mh + 30, { size: 22, color: "#ffd23a" }); }
  // feed
  S.feed = S.feed.filter(f => S.t - f.t < 6).slice(0, 5); S.feed.forEach((f, i) => { const y = 340 + i * 50; g.globalAlpha = Math.min(1, (6 - (S.t - f.t)) / .8); rr(W - 520, y, 480, 42, 21); g.fillStyle = f.team ? "rgba(224,71,154,.85)" : "rgba(47,127,216,.85)"; g.fill(); txt(f.txt, W - 500, y + 30, { size: 22 }); g.globalAlpha = 1; });
  // engine chip
  rr(W - 560, H - 66, 520, 40, 20); g.fillStyle = "rgba(20,10,60,.75)"; g.fill(); txt("QUALIA v2.44 engine · " + ENG.status + " · tick " + ENG.tick + " · parity " + ENG.ok + "/" + ENG.tick + " · " + ENG.ms.toFixed(1) + " ms", W - 545, H - 39, { size: 18, weight: 700, color: ENG.ok === ENG.tick ? "#9dffc0" : "#ff9aa8" });
  txt("WASD move · walk into a wall to climb · E jump · mouse/arrows aim · click/Space throw · Shift sprint · Esc pause", 40, 50, { size: 20, weight: 700, color: "rgba(255,255,255,.85)" });
  if (S.scene === "count") { const n = Math.ceil(S.countdown); txt(n > 0 ? String(n) : "GO!", W / 2, H / 2 + 60, { size: 220, font: FONT_T, weight: 400, align: "center", stroke: 26, color: "#ffd23a" }); }
  if (S.scene === "paused") { const mp = mouseHud();
    g.fillStyle = "rgba(10,6,30,.55)"; g.fillRect(0, 0, W, H);
    txt("PAUSED", W / 2, H / 2 - 30, { size: 120, font: FONT_T, weight: 400, align: "center", stroke: 20 });
    txt("ESC / ENTER resume  ·  Q quit to title", W / 2, H / 2 + 32, { size: 26, align: "center", color: "rgba(255,255,255,.85)" });
    drawHudButton(PAUSE_BTNS.resume, "RESUME", false, inRect(PAUSE_BTNS.resume, mp));
    drawHudButton(PAUSE_BTNS.quit, "QUIT GAME", true, inRect(PAUSE_BTNS.quit, mp)); }
  if (S.scene === "results") drawResults();
  if (S.diag) { g.fillStyle = "rgba(0,0,0,.7)"; g.fillRect(24, 70, 760, 190); [ "frame " + stats.fps.toFixed(2) + " fps  p95 " + stats.p95.toFixed(1) + " ms  render " + stats.renderMs.toFixed(1) + " ms (worst " + stats.renderWorst.toFixed(1) + ")", "sim steps " + Math.round(S.t * 60) + "  balls " + balls.length + "  colliders " + COL.length, "engine " + ENG.status + " campaign " + ENG.campaign + " max " + ENG.maxMs.toFixed(1) + " ms", "engine out " + ENG.last, "player " + (player ? player.x.toFixed(1) + "," + player.z.toFixed(1) : "-") ].forEach((l, i) => txt(l, 40, 104 + i * 32, { size: 20, font: "ui-monospace, monospace", weight: 600, shadow: false })); }
}
function drawLobby(now) {
  g.fillStyle = "rgba(14,8,44,.62)"; g.fillRect(0, 0, W, H);
  txt("CHOOSE YOUR CHARACTER", 64, 100, { size: 64, font: FONT_T, weight: 400, stroke: 12 }); txt(MAPNAME + "  ·  " + CAST.length + " CHARACTERS", 66, 142, { size: 24, color: "#ffd23a" });
  const cols = 12, cw = 98, ch = 118, gx = 64, gy = 180;
  CAST.forEach((c, i) => { const x = gx + (i % cols) * (cw + 8), y = gy + Math.floor(i / cols) * (ch + 10), on = i === S.sel; rr(x, y, cw, ch, 14); g.fillStyle = on ? "#ffd23a" : "rgba(255,255,255,.12)"; g.fill(); const p = portraits.get(c.id); if (p) { const s = (ch - 10) / p.height; g.drawImage(p, x + cw / 2 - p.width * s / 2, y + 5, p.width * s, p.height * s); } if (on) { g.strokeStyle = "#fff"; g.lineWidth = 4; rr(x, y, cw, ch, 14); g.stroke(); } });
  const c = CAST[S.sel], px = 1360, pw = W - 64 - px; rr(px, 180, pw, 830, 26); g.fillStyle = "rgba(20,10,60,.85)"; g.fill(); g.strokeStyle = "rgba(255,255,255,.3)"; g.lineWidth = 2; rr(px, 180, pw, 830, 26); g.stroke();
  const big = portraits.get(-c.id) || portraits.get(c.id); if (big) { const s = 520 / big.height; g.drawImage(big, px + pw / 2 - big.width * s / 2, 210, big.width * s, big.height * s); }
  txt(String(c.id).padStart(2, "0") + " / 58", px + 30, 780, { size: 22, color: "#ffd23a" }); g.font = "400 64px " + FONT_T; const fs = Math.min(64, Math.floor(64 * (pw - 60) / g.measureText(c.name).width)); txt(c.name, px + 30, 850, { size: fs, font: FONT_T, weight: 400 }); txt(c.role, px + 30, 890, { size: 24, weight: 600, color: "rgba(255,255,255,.85)" });
  rr(px + 30, 920, pw - 60, 66, 33); g.fillStyle = "#ffd23a"; g.fill(); txt("PRESS ENTER TO PLAY", px + pw / 2, 963, { size: 30, font: FONT_T, weight: 400, align: "center", color: "#2a1060" });
  txt("ARROWS choose  ·  ENTER play  ·  ESC back to title", 64, H - 40, { size: 24, color: "rgba(255,255,255,.85)" });
  drawHudButton(LOBBY_QUIT, "QUIT GAME", true, inRect(LOBBY_QUIT, mouseHud())); }
function drawResults() { g.fillStyle = "rgba(10,6,30,.66)"; g.fillRect(0, 0, W, H); const w = S.over.win; txt(w === 0 ? "VICTORY!" : w === 1 ? "DEFEAT" : "DRAW", W / 2, 300, { size: 150, font: FONT_T, weight: 400, align: "center", stroke: 24, color: w === 0 ? "#ffd23a" : w === 1 ? "#ff7a9a" : "#fff" });
  txt("TEAM A " + S.score[0] + "  —  " + S.score[1] + " TEAM B", W / 2, 390, { size: 48, align: "center" }); const st = S.stats; const rows = [["Throws", st.throws], ["Hits", st.hits], ["Accuracy", st.throws ? Math.round(100 * st.hits / st.throws) + "%" : "–"], ["Orbs", st.orbs], ["Times tagged", st.tagged]];
  rr(W / 2 - 330, 440, 660, 330, 26); g.fillStyle = "rgba(20,10,60,.85)"; g.fill(); rows.forEach(([k, v], i) => { txt(k, W / 2 - 290, 500 + i * 58, { size: 32, weight: 600 }); txt(String(v), W / 2 + 290, 500 + i * 58, { size: 36, align: "right" }); });
  txt("ENTER play again  ·  ESC title", W / 2, 840, { size: 32, align: "center" }); }

// ---------------------------------------------------------------- engine session driven by the loop
let engine = null, campaign = null, engBusy = false;
async function startEngine() { try { const k = 0; campaign = await (await fetch("engine/live/campaign" + k + ".json")).json(); engine = new EngineLive(); await engine.start([["cycle.zlib", "live/cycle" + k + ".zlib"], ["cycle.zsig", "live/cycle" + k + ".zsig"]]); const L = await engine.load(0, "cycle.zlib", "cycle.zsig"); if (L.rc) throw new Error(L.err); await engine.openLive(0); ENG.status = "live"; } catch (e) { ENG.status = "error: " + String(e).slice(0, 40); engine = null; } }
async function engineTick() { if (!engine || engBusy || ENG.status !== "live") return; engBusy = true; try { const i = ENG.tick % campaign.ticks; if (i === 0 && ENG.tick > 0) { await engine.close(); await engine.openLive(0); }
  const r = await engine.step(campaign.payloads[i]); const h = await sha256hex(r.out); ENG.tick++; if (r.rc === 0 && h === campaign.sha256[i]) ENG.ok++; ENG.ms = r.ms; ENG.maxMs = Math.max(ENG.maxMs, ENG.tick > 3 ? r.ms : 0); ENG.last = new TextDecoder().decode(r.out.slice(0, 60)).split("\n")[0]; } catch (e) { ENG.status = "error"; } engBusy = false; }

// ---------------------------------------------------------------- main loop: fixed 1/60 sim, 24 FPS presentation
const stats = { frames: 0, t0: performance.now(), times: [], fps: 0, p95: 0, renderMs: 0, renderWorst: 0 };
let next = performance.now(), last = next, acc = 0, simLast = performance.now();
function loop(now) { if (quitting) return; requestAnimationFrame(loop); if (window.__pauseLoop) return; if (now + 1 < next) return; next += FRAME_MS; if (now - next > FRAME_MS * 4) next = now + FRAME_MS;
  const pad = pollPad(); if (NETG) { NETPAD = pad; NETG.tick(now); acc = 0; simLast = now; } else { acc += Math.min(.25, (now - simLast) / 1000); simLast = now; while (acc >= DT) { const s0 = performance.now(); step(pad); if (S.scene === "play") { AI.simMs.push(performance.now() - s0); if (AI.simMs.length > 20000) AI.simMs.splice(0, 10000); } acc -= DT; if (S.scene === "play" || S.scene === "count") engineTick(); } }
  const t0 = performance.now(); if (!NETG || netRenderNow()) { render(); drawHUD(now); if (NETG) netOverlay(); } const rm = performance.now() - t0; stats.renderMs = rm; if (S.t > 2) stats.renderWorst = Math.max(stats.renderWorst, rm);
  stats.times.push(now - last); if (stats.times.length > 120) stats.times.shift(); last = now; stats.frames++; if (now - stats.t0 >= 1000) { stats.fps = stats.frames * 1000 / (now - stats.t0); stats.frames = 0; stats.t0 = now; const s = [...stats.times].sort((a, b) => a - b); stats.p95 = s[Math.floor(.95 * (s.length - 1))]; } }

// ---------------------------------------------------------------- serverless netplay (?net=host|join|peer &room= &slot= &peers=); transport + rollback in net.js
// Only active with ?net=...; single-player and spectator runs never import net.js and take none of these paths.
// Determinism: the whole match state (S, actors, balls, orbs, the shared LCG seed, AI caches/queues/jobs/fields) is snapshotted per input
// frame; nav fields are pure functions of their goal cell, so snapshots keep only the field keys + LRU stamps (NETSTORE holds the arrays).
const NETQ = ["host", "join", "peer", "star"].includes(qs.get("net")) ? qs.get("net") : null;
let NETG = null, NETM = null, NETIN = null, NETSUB = 0, NETPAD = null, NETUI = null, NETFR = 0; const NETSTORE = new Map(), NETBOTS = { s: 1, tSw: 0 }, NETFPS = [];
const NETHZ = [10, 12, 15, 20, 30, 60].includes(+qs.get("nhz")) ? +qs.get("nhz") : 30, NETSUBN = 60 / NETHZ, NETRK = qs.get("nrender") === "0" ? 0 : Math.max(1, +qs.get("nrender") || 1), NETBOT = qs.has("netbot");
const netIdx = (k) => k; // human slot k is actor k (humans first in join order, then AI fill); teams come from the toss-up
const netQY = (y) => ((Math.round(y / (Math.PI * 2) * 256) % 256) + 256) % 256, netQP = (p) => clamp(Math.round((p + .6) / .95 * 63), 0, 63);
function netRenderNow() { if (window.__netRenderOnce) { window.__netRenderOnce = false; return true; } if (NETRK === 0) return S.scene !== "play" && S.scene !== "count"; return NETRK <= 1 || (NETFR++ % NETRK) === 0 || S.scene !== "play"; }
function netHumans() { for (let k = 0; k < NETIN.length; k++) { if (actors[netIdx(k)] && actors[netIdx(k)].aiCtl) continue; netHuman(actors[netIdx(k)], NETIN[k], NETSUB === 0); } }
function netHuman(a, v, first) { // the single-player player block, driven by one quantized input record instead of keys / mouse / camera
  if (a.down > 0) { a.down -= DT; if (a.down <= 0) respawn(a); return; }
  const yaw = ((v >>> 16) & 255) * (Math.PI * 2 / 256), pitch = -.6 + ((v >>> 10) & 63) / 63 * .95, d = NETM.DIR[(v >>> 6) & 15] || [0, 0], b = v & 63;
  const fwd = [Math.sin(yaw), 0, -Math.cos(yaw)], right = [Math.cos(yaw), 0, Math.sin(yaw)], mx = d[0], mz = d[1];
  const sp = (b & 2) ? 9 : 6.2, m = Math.hypot(mx, mz); let tvx = 0, tvz = 0; if (m > .05) { const k = sp / Math.max(1, m); tvx = (right[0] * mx + fwd[0] * mz) * k; tvz = (right[2] * mx + fwd[2] * mz) * k; }
  a.vx = lerp(a.vx, tvx, .2); a.vz = lerp(a.vz, tvz, .2); a.x += a.vx * DT; a.z += a.vz * DT; pushOut(a); vert(a, tvx, tvz, !!(b & 4));
  a.face = yaw; a.walk += Math.hypot(a.vx, a.vz) * DT;
  a.cool -= DT; if ((b & 1) && first && a.cool <= 0) { const aim = norm([fwd[0] * Math.cos(pitch + .08), Math.sin(pitch + .08), fwd[2] * Math.cos(pitch + .08)]); throwBall(a, aim, 22, 1.9); a.cool = .45; } }
function netSave() { for (const [k, e] of AI.fields) if (!NETSTORE.has(k)) NETSTORE.set(k, e.v);
  return { c: structuredClone({ S: { ...S }, actors, balls, orbs, seed, AI: { n: AI.n, herd: AI.herd, herdT: AI.herdT, cal: AI.cal, queue: AI.queue, job: AI.job, t0: AI.t0, balls: AI.balls } }), fk: Array.from(AI.fields, ([k, e]) => [k, e.u]), sn: AI.samples.length, pn: AI.stuckPts.length }; }
function netLoad(sn) { const c = structuredClone(sn.c); delete c.S.diag; delete c.S.sel; Object.assign(S, c.S);
  actors.length = 0; actors.push(...c.actors); balls.length = 0; balls.push(...c.balls); orbs.length = 0; orbs.push(...c.orbs); seed = c.seed; Object.assign(AI, c.AI);
  AI.fields = new Map(sn.fk.map(([k, u]) => [k, { v: NETSTORE.get(k), u }])); AI.samples.length = Math.min(AI.samples.length, sn.sn); AI.stuckPts.length = Math.min(AI.stuckPts.length, sn.pn); player = actors[netIdx(NETG.me)]; }
const NETSCN = { netwait: 1, count: 2, play: 3, results: 4 };
function netHash(sn) { const F = new Float64Array(1), U = new Uint32Array(F.buffer); let h = 0x811c9dc5 | 0; const mix = (x) => { F[0] = +x; h = Math.imul(h ^ U[0], 16777619); h = Math.imul(h ^ U[1], 16777619); };
  const c = sn.c; mix(c.S.t); mix(c.S.timeLeft); mix(c.S.score[0]); mix(c.S.score[1]); mix(NETSCN[c.S.scene] || 9); mix(c.seed); mix(c.AI.n); mix(sn.fk.length); mix(c.AI.job ? c.AI.job.gj * 100 + c.AI.job.sw : -1);
  for (const a of c.actors) { mix(a.charId); mix(a.team); mix(a.x); mix(a.y); mix(a.z); mix(a.vx); mix(a.vz); mix(a.vy || 0); mix(a.shields); mix(a.down); mix(a.cool); mix(a.face); mix(a.climbing || 0); mix(a.aiCtl || 0); }
  for (const b of c.balls) { mix(b.x); mix(b.y); mix(b.z); mix(b.vx); mix(b.vy); mix(b.vz); mix(b.life); mix(b.bounces); mix(b.team); }
  for (const o of c.orbs) { mix(o.alive ? 1 : 0); mix(o.t); } if (GM && c.S.gm) { const g = c.S.gm; mix(g.round); mix(g.phase === "break" ? 1 : 0); mix(g.brk); for (const v of g.score) mix(v); for (const v of g.roundWins) mix(v);
    for (const a of c.actors) { mix(a.gone || 0); mix(a.frozen || 0); mix(a.thaw || 0); mix(a.champ || 0); mix(a.champKO || 0); } if (g.zones) for (const z of g.zones) mix(z.owner); if (g.bracket) { mix(g.bracket.roundNo); for (const v of g.bracket.pending) mix(v); } } return h >>> 0; }
function netSim(inps, f) { NETIN = inps; if (NETG && NETG.dropAt) for (let k = 0; k < NETG.N; k++) { const a = actors[netIdx(k)]; if (a) a.aiCtl = NETG.dropAt[k] >= 0 && f >= NETG.dropAt[k] ? 1 : 0; } for (let s = 0; s < NETSUBN; s++) { NETSUB = s; const s0 = performance.now(); step(null); if (!NETG.resim && S.scene === "play") { AI.simMs.push(performance.now() - s0); if (AI.simMs.length > 20000) AI.simMs.splice(0, 10000); } }
  if (!NETG.resim) engineTick(); }
function netSample() { // local input for one input frame: AI-driven test input (?netbot) or keyboard / mouse / gamepad
  if (NETBOT) return netBot(); const dt = 1 / NETHZ, pad = NETPAD;
  const look = (keys.has("ArrowLeft") ? -1 : 0) + (keys.has("ArrowRight") ? 1 : 0), lookV = (keys.has("ArrowUp") ? 1 : 0) - (keys.has("ArrowDown") ? 1 : 0);
  cam.yaw += look * 2.2 * dt + mouseDX * .0025 + (pad && Math.abs(pad.axes[2]) > .15 ? pad.axes[2] * 2.6 * dt : 0);
  cam.pitch = clamp(cam.pitch + lookV * 1.2 * dt - mouseDY * .002 - (pad && Math.abs(pad.axes[3]) > .15 ? pad.axes[3] * 1.5 * dt : 0), -.6, .35); mouseDX = mouseDY = 0;
  let mx = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0), mz = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0); if (pad) { if (Math.abs(pad.axes[0]) > .35) mx += Math.sign(pad.axes[0]); if (Math.abs(pad.axes[1]) > .35) mz -= Math.sign(pad.axes[1]); }
  const btn = (fireReq ? 1 : 0) | (keys.has("ShiftLeft") ? 2 : 0) | (keys.has("KeyE") || (pad && pad.buttons[1] && pad.buttons[1].pressed) ? 4 : 0); fireReq = false;
  return NETM.packIn(netQY(cam.yaw), netQP(cam.pitch), NETM.dirIndex(clamp(mx, -1, 1), clamp(mz, -1, 1)), btn); }
function netBot() { const me = player; if (!me || me.down > 0 || S.scene !== "play") return NETM.packIn(netQY(cam.yaw), 40, 0, 0);
  let e = null, bd = 1e9; for (const a of actors) if (a.team !== me.team && a.down <= 0) { const d = Math.hypot(a.x - me.x, a.z - me.z); if (d < bd) { bd = d; e = a; } }
  const B = NETBOTS, now = performance.now(); if (now > B.tSw) { B.s = Math.random() < .5 ? -1 : 1; B.tSw = now + 700 + Math.random() * 1500; }
  let yaw = Math.atan2(-me.x, me.z), mx = 0, mz = 1, btn = 0;
  if (e) { yaw = Math.atan2(e.x - me.x, -(e.z - me.z)); const clear = !segBlocked(me.x, me.z, e.x, e.z, (me.y || 0) + 1.25); mz = !clear || bd > 16 ? 1 : bd < 8 ? -1 : 0; mx = B.s; if (clear && bd < 26 && me.cool <= 0 && Math.random() < .35) btn |= 1; if (bd > 24) btn |= 2; }
  if (Math.random() < .01) btn |= 4; let dy = ((yaw - cam.yaw) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI; cam.yaw += clamp(dy, -.25, .25); cam.pitch = -.05;
  return NETM.packIn(netQY(cam.yaw), netQP(cam.pitch), NETM.dirIndex(mx, mz), btn); }
function netReset(cfg) { seed = cfg.seed >>> 0; S.t = 0; actors.length = 0; balls.length = 0; S.score = [0, 0]; S.timeLeft = cfg.secs; S.feed = []; S.stats = { throws: 0, hits: 0, orbs: 0, tagged: 0 }; S.over = null;
  aiGrid(); AI.fields = new Map(); AI.queue = []; AI.job = null; AI.herd = [null, null]; AI.herdT = -9; AI.cal = [null, null]; AI.n = 0; AI.samples.length = 0; AI.stuckPts.length = 0; AI.simMs.length = 0; AI.t0 = 0; AI.balls = [0, 0];
  if (GM) { GM.setupNet(cfg, netIdx); for (const o of orbs) if (!o.alive) o.off = 1;
    player = actors[netIdx(NETG.me)]; player.auto = false; cam.yaw = Math.atan2(-player.x, player.z); cam.pitch = -.12; NETTOSS = performance.now(); return; }
  const H = cfg.chars, ids = MODE29 ? [...H, ...Array.from({ length: 58 }, (_, i) => i + 1).filter((i) => !H.includes(i))] : H.slice(), n = ids.length, cap = MODE29 ? 29 : Math.ceil(n / 2);
  const T = NETM.tossTeams(cfg.tossBits, n, cap, cap); cfg.teams = T.teams; cfg.coins = T.coins; const cnt = [0, 0], sl = MODE29 ? aiGrid().slots : null;
  for (let i = 0; i < n; i++) { const t = T.teams[i], j = cnt[t]++; let x, z; if (MODE29) { const p = sl[t][j % sl[t].length]; x = p[0]; z = p[1]; } else { const sp = t ? SPAWN_B : SPAWN_A; x = sp[0] + (t ? -2 : 2) + j * 3; z = sp[1] + 3; } actors.push(makeActor(ids[i], t, x, z)); }
  for (let k = cfg.peers - 1; k >= 0; k--) S.feed.unshift({ t: 0, txt: "TOSS-UP  " + CAST[ids[k] - 1].name + " (P" + (k + 1) + ")  ->  TEAM " + (T.teams[k] ? "B" : "A") + (T.coins[k] !== T.teams[k] ? " (team full)" : ""), team: T.teams[k] });
  for (let k = 0; k < cfg.peers; k++) actors[netIdx(k)].net = k;
  for (const o of orbs) { o.alive = true; o.t = 0; }
  player = actors[netIdx(NETG.me)]; player.auto = false; cam.yaw = Math.atan2(-player.x, player.z); cam.pitch = -.12; NETTOSS = performance.now(); }
let NETTOSS = 0;
function netOverlay() { if (!NETG || !NETG.cfg || !NETG.cfg.teams || S.scene !== "count" || !NETG.player) return; const c = NETG.cfg, n = c.peers, h = 120 + n * 46; rr(W / 2 - 430, 200, 860, h, 26); g.fillStyle = "rgba(20,10,60,.9)"; g.fill();
  txt("TOSS-UP · TEAM COIN TOSS", W / 2, 250, { size: 38, font: FONT_T, weight: 400, align: "center" }); txt("match seed " + c.seedHex.slice(0, 16) + "…  (commit-reveal of all " + n + " players)", W / 2, 284, { size: 18, align: "center", color: "rgba(255,255,255,.75)" });
  for (let k = 0; k < n; k++) { const t = c.teams[k]; txt("P" + (k + 1) + "  " + CAST[c.chars[k] - 1].name + (k === NETG.me ? "  (you)" : ""), W / 2 - 380, 330 + k * 46, { size: 28 }); txt("TEAM " + (t ? "B" : "A") + (c.coins[k] !== t ? " (A full)".replace("A", c.coins[k] ? "B" : "A") : ""), W / 2 + 380, 330 + k * 46, { size: 28, align: "right", color: t ? "#ff6fb8" : "#6fc8ff" }); } }
function netGame() { const ms = AI.simMs.slice().sort((x, y) => x - y), pc = (f) => ms.length ? +ms[Math.min(ms.length - 1, Math.floor(f * ms.length))].toFixed(3) : null, f = NETFPS.slice(3);
  return { map: MAP, mode: MODE29 ? "29v29" : "1v1", scene: S.scene, t: +S.t.toFixed(2), timeLeft: +S.timeLeft.toFixed(2), score: S.score.slice(), result: S.over ? (S.over.win === 0 ? "A" : S.over.win === 1 ? "B" : "draw") : null, stats: { ...S.stats },
    simStepMs: { n: ms.length, p50: pc(.5), p95: pc(.95), p99: pc(.99), max: pc(1) }, fps: { mean: f.length ? +(f.reduce((p, c) => p + c, 0) / f.length).toFixed(2) : null, min: f.length ? +Math.min(...f).toFixed(2) : null, n: f.length }, renderEvery: NETRK, actors: actors.length }; }
// ---- signaling helpers: manual codes (panel), or an automatic mailbox on a loopback host (tools/net/lan-host.mjs: same-machine helper and LAN lobby)
async function netMailbox(base) { const room = encodeURIComponent(NETG.o.room), me = NETG.me, done = new Set();
  for (let r = me + 1; r < NETG.NT; r++) { if (NETG.blocked(r)) continue; const code = await NETG.makeOffer(r); await fetch(base + "/mb/" + room + "/" + r + "/" + me + "/o", { method: "POST", body: code }); }
  while (!NETG.live) { try { const L = await (await fetch(base + "/mb/" + room + "/" + me)).json(); for (const m of L) { const key = m.from + m.kind; if (done.has(key)) continue; done.add(key);
        const ans = await NETG.takeCode(m.code); if (ans) await fetch(base + "/mb/" + room + "/" + m.from + "/" + me + "/a", { method: "POST", body: ans }); } } catch (e) { netNote("mailbox: " + e.message); } await new Promise((r) => setTimeout(r, 400)); } }
// ---- internet rendezvous (web/rendezvous.js): one TU3 invite code -> encrypted offer/answer mailbox over WebTorrent trackers, Nostr, MQTT
async function netInvite() { let code = qs.get("inv"); if (!code && !(NETQ === "host" && qs.has("rvnew"))) return null; const RVM = await import("./rendezvous.js");
  if (!code) { const rl = qs.get("relay") ? [qs.get("relay")] : qs.get("r443") ? ["wss://" + qs.get("r443") + "/tu/ws"] : []; let wt = qs.get("wt") ? { url: qs.get("wt"), cert: qs.get("wtcert") } : null, hints = [];
    try { const hr = await (await fetch("host-reach.json", { cache: "no-store" })).json(); const ok = (hr.reachable || []).filter((r) => r.url); if (!wt && ok.length && hr.relay && hr.relay.certSha256) { const v4 = ok.find((r) => r.via !== "ipv6") || ok[0]; wt = { url: v4.url, cert: hr.relay.certSha256 }; } hints = ok.map((r) => r.url); } catch {}
    code = (await RVM.makeInvite({ hints, proto: NETM.PROTO, build: NETBUILD && NETBUILD.hash, ver: NETBUILD && NETBUILD.ver, peers: +qs.get("peers") || 2, map: MAP, mode: MODE29 ? "29v29" : "1v1", relays: rl, wt })).code; }
  let inv; try { inv = await RVM.readInvite(code); } catch (e) { netNote(e.message); window.__rvError = e.message; return null; }
  const room = await RVM.deriveRoom(inv.s), list = await netRelayList(); window.__rvInvite = code;
  // IPv6 preference: if the host advertised an IPv6 address (nat-host.mjs) and this browser can open WebTransport to it within
  // 1.5 s, use it (no NAT on the way); otherwise keep the host's IPv4 mapping, then community relays.
  const v6 = (inv.h || []).find((u) => /^https:\/\/\[/.test(u)); if (v6 && inv.wt && inv.wt.cert && typeof WebTransport !== "undefined") { try { const t = new WebTransport(v6, { serverCertificateHashes: [{ algorithm: "sha-256", value: new Uint8Array(inv.wt.cert.match(/../g).map((x) => parseInt(x, 16))) }] });
      await Promise.race([t.ready, new Promise((_, j) => setTimeout(() => j(new Error("timeout")), 1500))]); t.close(); inv.wt = { ...inv.wt, url: v6 }; window.__rvIpv6 = true; } catch { window.__rvIpv6 = false; } }
  return { RVM, code, inv, room, list, wss: (inv.r || []).find((u) => /^wss:/.test(u)) || (list.wss[0] || null), wt: inv.wt ? inv.wt.url : list.wt[0] ? list.wt[0].url : null, wtCert: inv.wt ? inv.wt.cert : list.wt[0] ? list.wt[0].cert : null }; }
async function netRelayList() { const L = { wss: [], wt: [], rendezvous: null }; try { const j = await (await fetch("relays.json", { cache: "no-store" })).json(); for (const r of j.relays || []) { if (r.wss) L.wss.push(r.wss); if (r.wt) L.wt.push({ url: r.wt, cert: r.wtCert || null }); } L.rendezvous = j.rendezvous || null; } catch {}
  // several community relays: measure each one's /tu/info round trip (2 s cap, in parallel) and try the fastest first
  if (L.wss.length > 1) { const t = await Promise.all(L.wss.map(async (u) => { const t0 = performance.now(); try { const c = new AbortController(), k = setTimeout(() => c.abort(), 2000); await fetch(u.replace(/^wss:/, "https:").replace(/\/tu\/ws$/, "/tu/info"), { signal: c.signal, cache: "no-store" }); clearTimeout(k); return performance.now() - t0; } catch { return 1e9; } }));
    L.wss = L.wss.map((u, i) => [u, t[i]]).sort((x, y) => x[1] - y[1]).map((x) => x[0]); L.probeMs = t; } return L; }
async function netRvMailbox(RV) { const ep = qs.get("rvep") ? JSON.parse(qs.get("rvep")) : RV.list.rendezvous || undefined, bk = qs.get("rvb") ? qs.get("rvb").split(",") : undefined, me = NETG.me, done = new Set();
  const rv = await new RV.RVM.Rendezvous({ invite: RV.inv, me, endpoints: ep, backends: bk, resendMs: 3000 }).start(); window.__rv = rv;
  for (let r = me + 1; r < NETG.NT; r++) { if (NETG.blocked(r)) continue; await rv.post(r, "o", await NETG.makeOffer(r)); }
  while (!NETG.live) { for (const m of rv.list()) { const key = m.from + "/" + m.kind; if (done.has(key)) continue; done.add(key);
      try { const ans = await NETG.takeCode(m.code); if (m.kind === "o" && ans) await rv.post(m.from, "a", ans); if (m.kind === "a") rv.done(m.from, "o"); } catch (e) { netNote("rendezvous: " + e.message); } }
    await new Promise((r) => setTimeout(r, 150)); }
  setTimeout(() => rv.close(), 4000); }
function netNote(s) { if (NETUI) { NETUI.st.textContent = s; } }
function netPanel() { const d = document.createElement("div"); d.style.cssText = "position:fixed;right:18px;top:18px;width:520px;max-height:92vh;overflow:auto;background:rgba(20,10,60,.94);color:#fff;font:14px 'Baloo 2',sans-serif;padding:14px 16px;border-radius:14px;border:2px solid rgba(255,255,255,.4);z-index:9";
  d.innerHTML = "<div style='font:22px \"Lilita One\",sans-serif'>NETPLAY · SERVERLESS</div><div id=nst style='margin:6px 0;opacity:.9'></div><div>Your codes (send each to the player named):</div><textarea id=nout readonly style='width:100%;height:120px;font:11px monospace'></textarea><div>Paste a code you received, then Apply:</div><textarea id=nin style='width:100%;height:80px;font:11px monospace'></textarea><button id=nap style='font:16px sans-serif;margin-top:6px'>Apply</button> <button id=ncp style='font:16px sans-serif'>Copy my codes</button>";
  document.body.appendChild(d); const ui = { d, st: d.querySelector("#nst"), out: d.querySelector("#nout"), inp: d.querySelector("#nin") }; NETUI = ui;
  d.querySelector("#ncp").onclick = () => { ui.out.select(); navigator.clipboard?.writeText(ui.out.value).catch(() => {}); };
  d.querySelector("#nap").onclick = async () => { for (const c of ui.inp.value.split(/\s+/).filter((x) => x.startsWith("TU1"))) { try { const a = await NETG.takeCode(c); if (a) { const s = (await NETM.decCode(a)).t; ui.out.value += "\n# reply for player " + (s + 1) + "\n" + a; } netNote("code applied"); } catch (e) { netNote("error: " + e.message); } } ui.inp.value = ""; }; }
// build identity for the handshake: SHA-256 over the simulation code exactly as served (match.js, net.js, dmath.js) + build.json
async function netBuild() { const info = await fetch("build.json", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})); const parts = [];
  for (const f of ["match.js", "net.js", "dmath.js", "modes.js"]) parts.push(new Uint8Array(await (await fetch(f, { cache: "no-store" })).arrayBuffer()));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", all))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  return { hash: qs.get("nbuildfake") || h, ver: qs.get("nverfake") || info.version || null, dm: !!(window.TU_DMATH && window.TU_DMATH.installed), updateUrl: info.updateUrl || null, date: info.date || null }; }
function netUpdatePrompt(x) { const who = (x.with ?? 0) + 1, d = document.createElement("div"); d.id = "nupd";
  d.style.cssText = "position:fixed;left:50%;top:18%;transform:translateX(-50%);max-width:620px;background:#141a2b;color:#fff;border:2px solid #ffb347;border-radius:12px;padding:18px 22px;font:15px system-ui;z-index:99;box-shadow:0 8px 40px #0008";
  const v = (s) => (s.ver || "unknown version") + " (protocol " + s.proto + (s.build ? ", build " + s.build.slice(0, 8) : "") + ")";
  const older = x.newer === "them" ? "You have the older copy: please update TOSS UP." : x.newer === "me" ? "Player " + who + " has the older copy: they need to update TOSS UP." : "Both of you should get the same latest TOSS UP release.";
  const why = x.why === "protocol" ? "different online protocols" : x.why === "build" ? "different game code (matches would fall out of sync)" : "different math settings";
  d.innerHTML = "<b style='font-size:18px;color:#ffb347'>Can't play together yet</b><p>Player " + who + " runs " + v(x.theirs) + ", you run " + v(x.mine) + ": " + why + ".</p><p><b>" + older + "</b></p><p style='opacity:.8'>Download the latest release" + (NETBUILD && NETBUILD.updateUrl ? " from <a style='color:#8cf' href='" + NETBUILD.updateUrl + "' target='_blank' rel='noopener'>" + NETBUILD.updateUrl + "</a>" : " from the same place you got the game") + ", replace the console folder, then both reopen the lobby.</p><button id='nupdok' style='padding:6px 16px'>OK</button>";
  document.body.appendChild(d); d.querySelector("#nupdok").onclick = () => d.remove(); window.__updatePrompt = { shown: true, text: d.textContent, x }; }
let NETBUILD = null;
async function netInit() { NETM = await import("./net.js"); NETBUILD = await netBuild();
  const peers = clamp(Math.round(+qs.get("peers") || 2), 2, 8), slot = NETQ === "host" ? 0 : clamp(Math.round(+qs.get("slot") || (NETQ === "join" ? 1 : 0)), 0, peers + 3), secs = clamp(+qs.get("nsec") || MATCH_SECONDS, 10, 600), delay = clamp(Math.round(+(qs.get("ndelay") ?? 2)), 1, 8);
  const RV = await netInvite(), room = RV ? RV.room.relayRoom : (qs.get("room") || "tossup").slice(0, 40), cfgKey = [MAP, MODE29 ? "29v29" : "1v1", peers, NETHZ, delay, AIV, AIVB, secs, qs.get("topo") || "mesh", +qs.get("nstars") || 0, MODER ? modeKey(MODER) : ""].join("/");
  const blk = (qs.get("nblock") || "").split(",").filter(Boolean).map((p) => p.split("-").map(Number));
  const nstars = clamp(Math.round(+qs.get("nstars") || 0), 0, 4), topo = qs.get("topo") === "const" ? "const" : "mesh";
  NETG = new NETM.Net({ build: NETBUILD, onIncompatible: (x) => { netNote("Incompatible version: see the message"); netUpdatePrompt(x); }, peers, stars: nstars, topo, volunteer: qs.has("nvol") && slot < Math.max(1, +qs.get("nvol") || 1), bridge: qs.has("nbridge"), relayWss: qs.get("relay") || (qs.get("r443") && qs.get("r443only") !== "wt" ? "wss://" + qs.get("r443") + "/tu/ws" : null) || (RV && RV.wss) || null, relayWt: qs.get("wt") || (qs.get("r443") && qs.get("r443only") !== "wss" ? "https://" + qs.get("r443") + "/tu/wt" : null) || (RV && RV.wt) || null, wtCert: qs.get("wtcert") || (RV && RV.wtCert) || null, sigEvery: +qs.get("nsigs") || 5, sign: qs.get("nsign") === "0" ? false : qs.get("nsign") === "1" ? true : undefined, failMs: +qs.get("nfail") || 750, forge: qs.has("nforge"), twoPath: qs.get("n2p") === "0" ? false : qs.get("n2p") === "direct" ? "direct" : "star", n2pHz: +qs.get("n2phz") || 2, starGapMs: +(qs.get("nsgap") ?? 40), pingMs: +qs.get("nping") || 5000, slot, room, cfgKey, hz: NETHZ, delay, maxRB: clamp(+qs.get("nmaxrb") || 45, 8, 120), bw: +qs.get("nbw") || 500, hbMs: +qs.get("nhb") || 250, overhead: +qs.get("noh") || 93, seed: (+qs.get("seed") || 20261216) >>> 0, secs, char: S.sel + 1,
    rtt: +qs.get("nrtt") || 0, jit: +qs.get("njit") || 0, loss: (+qs.get("nloss") || 0) / 100, block: blk, stun: qs.get("stun") !== "0", relayAfterMs: +qs.get("nrelayms") || 8000, echo: qs.has("necho"), ackBudget: qs.get("nackb") !== "0", echoMinMs: +qs.get("nechomin") || undefined, starGapRelayMs: +qs.get("nrgap") || undefined,
    save: netSave, load: netLoad, sim: netSim, hash: netHash, sample: netSample,
    onConfig: async (cfg) => { if (slot >= peers) return; for (const c of cfg.chars) await charTex(c); if (MODE29) for (let i = 1; i <= 58; i++) await charTex(i); },
    onGo: (cfg) => { if (NETUI) NETUI.d.style.display = "none"; if (slot >= peers) { const n = cfg.chars.length, T = NETM.tossTeams(cfg.tossBits, MODE29 ? 58 : n, MODE29 ? 29 : Math.ceil(n / 2), MODE29 ? 29 : Math.ceil(n / 2)); cfg.teams = T.teams.slice(0, n); cfg.coins = T.coins.slice(0, n); return; } netReset(cfg); S.scene = "count"; S.countdown = 3.2; },
    onLog: (s) => netNote(s) }); await NETG.init();
  window.__net = { g: NETG, offer: (r) => NETG.makeOffer(r), take: (c) => NETG.takeCode(c), state: () => ({ live: NETG.live, frame: NETG.frame, confirmed: NETG.confirmed(), scene: S.scene, open: [...NETG.links.values()].filter((l) => l.open).map((l) => l.remote), star: NETG.star, player: NETG.player }),
    toss: () => NETG.cfg && NETG.cfg.teams ? { seedHex: NETG.cfg.seedHex, commits: NETG.cfg.commits, nonces: NETG.cfg.nonces, teams: NETG.cfg.teams, coins: NETG.cfg.coins, chars: NETG.cfg.chars } : null, bridgeRecv: (f, c, d) => NETG.bridgeRecv(f, c, d), failStar: (on) => { NETG.failStar = on !== false; }, mark: async () => { await NETG.pollStats(); NETG.markStats(); NETFPS.length = 0; }, metrics: async () => { await NETG.pollStats(); return { ...NETG.metrics(), game: netGame() }; }, trace: () => NETG.trace, log: () => NETG.logs.slice() };
  setInterval(() => { if (NETG.live && S.scene === "play") NETFPS.push(stats.fps); }, 1000); setInterval(() => NETG.tick(performance.now()), 4); // input frames keep their 1/hz cadence even when presentation frames are slow
  S.scene = "netwait"; const sig = qs.get("sig");
  if (RV && (sig === "rv" || !sig)) { netRvMailbox(RV); if (!qs.has("noui")) { netPanel(); netNote("Invite " + RV.code.slice(0, 14) + "… · you are player " + (slot + 1) + " of " + peers + " · finding players over the internet"); NETUI.out.value = "# invite code for everyone (same code for all players)\n" + RV.code; } }
  else if (sig) { const base = /^\d+$/.test(sig) ? "http://127.0.0.1:" + sig : sig === "local" || sig === "lan" ? "http://127.0.0.1:8799" : sig; netMailbox(base); }
  else if (!qs.has("noui")) { netPanel(); netNote("Room " + room + " · you are player " + (slot + 1) + " of " + peers); for (let r = slot + 1; r < NETG.NT; r++) { if (NETG.blocked(r)) continue; const c = await NETG.makeOffer(r); NETUI.out.value += (NETUI.out.value ? "\n" : "") + "# invite for player " + (r + 1) + "\n" + c; } } }
function drawNetWait() { g.fillStyle = "rgba(22,10,69,.9)"; g.fillRect(0, 0, W, H); txt("NETPLAY · SERVERLESS PEER-TO-PEER", 120, 150, { size: 56, font: FONT_T, weight: 400 });
  if (!NETG) return; const st = window.__net.state(); txt("Room " + NETG.o.room + "  ·  " + (NETG.player ? "player " + (NETG.me + 1) + " of " + NETG.N : "CONSTELLATION STAR (relay only)") + "  ·  " + (MODE29 ? "29 v 29 mixed" : "1 v 1") + "  ·  input " + NETHZ + " Hz, delay " + NETG.delay, 120, 220, { size: 30 });
  for (let r = 0; r < NETG.NT; r++) { if (r === NETG.me) continue; const L = NETG.links.get(r); txt((r < NETG.N ? "Player " + (r + 1) : "Star " + (r - NETG.N + 1)) + ": " + (L ? (L.open ? "connected" + (r === NETG.star ? " · my star" : "") : (L.pc ? L.pc.connectionState : "waiting for code")) : NETG.blocked(r) ? "no direct path · via star" : "waiting for code"), 160, 290 + r * 40, { size: 26 }); }
  if (NETG.live && !NETG.player) txt("relaying: " + NETG.attached.size + " attached · " + NETG.relay.bundles + " bundles", 160, 640, { size: 26 });
  NETG.logs.slice(-8).forEach((s, i) => txt(s, 120, 700 + i * 34, { size: 20, color: "rgba(255,255,255,.7)" })); }

window.__match = { S, ENG, stats, COL, B, get player() { return player; }, cam, actors, balls, AI, aiDbg: { grid: () => aiGrid(), field: (j) => { AI.fields.delete(j); AI.queue = [j]; AI.job = null; aiFieldWork(24); return AI.fields.get(j).v; }, cell: (x, z) => aiGoalCell(x, z) }, metrics: () => aiMetrics(), colTest: { pushOut, supportAt, segBlocked }, stepN: (n) => { for (let i = 0; i < n && S.scene !== "results"; i++) { const s0 = performance.now(); step(null); if (S.scene === "play") AI.simMs.push(performance.now() - s0); } return S.scene; }, start: () => startMatch(), go: (scene) => { S.scene = scene; }, ready: () => S.scene !== "loading" };
(async () => {
  await Promise.all([document.fonts.load("120px 'Lilita One'"), document.fonts.load("800 40px 'Baloo 2'")]);
  CAST = (await (await fetch("assets/characters/cast.json")).json()).characters;
  await Promise.all(CAST.map(async c => { portraits.set(c.id, await loadImg("assets/characters/" + c.views[0].file)); }));
  const ov = await loadImg("assets/arenas/" + MAP + "/overview.jpg"); const oc = new OffscreenCanvas(720, 480); if (MAP === "map03") oc.getContext("2d").drawImage(ov, 0, 0, ov.width, ov.height, 0, 0, 720, 480); else if (MAP === "map02") oc.getContext("2d").drawImage(ov, ov.width * .143, ov.height * .02, ov.width * .715, ov.height * .846, 0, 0, 720, 480); else oc.getContext("2d").drawImage(ov, ov.width * .2, ov.height * .01, ov.width * .79, ov.height * .855, 0, 0, 720, 480); mapThumb = oc;
  S.sel = Math.max(0, Math.min(57, (+qs.get("char") || 1) - 1)); await charTex(S.sel + 1);
  S.scene = "lobby"; startEngine();
  if (NETQ) await netInit(); else if (qs.has("autoplay")) await startMatch();
  requestAnimationFrame(loop);
})();
requestAnimationFrame((t) => { render(); drawHUD(t); });
