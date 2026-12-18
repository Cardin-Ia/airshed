// The hero's smog: a WebGL field drawn from the live readings, not a decorative loop.
// Colour is tonight's AQI category, density follows the AQI, drift follows the real wind,
// and the haze stops at a hard ceiling set by the live mixing height (the inversion lid).

export type SmogParams = {
  aqiRgb: [number, number, number]; // 0..1
  bgRgb: [number, number, number]; // 0..1
  inkRgb: [number, number, number]; // 0..1
  density: number; // 0..1
  wind: [number, number]; // screen direction, scaled by speed
  lid: number; // 0..1 of the canvas height, from the bottom
  isLight: boolean;
  isRelief: boolean;
};

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uAqi, uBg, uInk;
uniform float uDensity, uLid, uLight, uRelief;
uniform vec2 uWind;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float a = hash(i), b = hash(i + vec2(1., 0.)), c = hash(i + vec2(0., 1.)), d = hash(i + vec2(1., 1.));
  vec2 u = f * f * (3. - 2. * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1. - u.x) + (d - b) * u.x * u.y;
}
float fbm(vec2 p){
  float v = 0., a = .5;
  mat2 r = mat2(.8, .6, -.6, .8);
  for (int i = 0; i < 6; i++) { v += a * noise(p); p = r * p * 2.03 + 11.7; a *= .5; }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = vec2(uv.x * uRes.x / uRes.y, uv.y) * 2.4;
  float t = uTime * .045;
  vec2 drift = uWind * t * 1.6 + vec2(t * .35, 0.);
  // domain-warped smoke
  vec2 q = vec2(fbm(p + drift), fbm(p + drift + vec2(5.2, 1.3)));
  float n = fbm(p * 1.15 + 2.2 * q + drift * .7);

  // the haze lives below the lid and thins upward; a sharp ceiling with a soft underside
  float h = uv.y;
  float under = smoothstep(uLid + .015, uLid - .22, h);
  float body = under * (.35 + .65 * smoothstep(.15, .85, n));
  float ground = smoothstep(.55, 0., h) * .55;
  float haze = clamp((body + ground * n) * (.35 + .9 * uDensity), 0., 1.);

  // light rising from the city below, strongest near the floor
  float glow = smoothstep(.9, 0., h) * (.35 + .65 * uDensity);

  // the bowl: Coast Range on the left, the valley floor, the Sierra Nevada climbing on the right
  float x = uv.x;
  float coast = .2 * smoothstep(.26, .02, x) * (.75 + .5 * fbm(vec2(x * 7., 2.)));
  float sierra = .52 * pow(smoothstep(.5, 1.02, x), 1.35) * (.8 + .4 * fbm(vec2(x * 11., 7.)));
  float ridge = .07 + max(coast, sierra) + .012 * fbm(vec2(x * 40., 1.));
  float land = smoothstep(ridge + .002, ridge - .002, h);
  // light from the west catches the slopes in Relief
  float slope = (fbm(vec2(x * 18., h * 9.)) - .5) * uRelief;
  vec3 landCol = mix(uBg, uInk, (uLight > .5 ? .1 : .07) + .08 * uRelief + slope * .18);
  float rim = exp(-pow((h - ridge) * uRes.y / 1.2, 2.)) * (.25 + .35 * uRelief);

  vec3 col = mix(uBg, landCol, land);
  col = mix(col, uInk, rim * .5);
  vec3 tint = mix(uBg, uAqi, .9);
  col = mix(col, tint, haze * (uLight > .5 ? .55 : .75));
  col += uAqi * glow * (uLight > .5 ? .08 : .22) * n;

  // the lid itself: a thin line of brighter air where the inversion caps the smoke
  float line = exp(-pow((h - uLid) * uRes.y / 1.6, 2.)) * .55;
  float sheet = exp(-pow((h - uLid) * uRes.y / 30., 2.)) * .12;
  col = mix(col, uInk, (line + sheet) * (.45 + .55 * smoothstep(.2, .8, fbm(vec2(uv.x * 6. + t * 4., 3.)))));

  // vignette and film grain
  col *= mix(1., .82, smoothstep(.45, 1.15, length((uv - vec2(.5, .45)) * vec2(1.2, 1.))));
  col += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - .5) * .035;
  gl_FragColor = vec4(col, 1.);
}`;

export class Smog {
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private raf = 0;
  private start = performance.now();
  private params: SmogParams;
  private visible = true;
  private still: boolean;
  private canvas: HTMLCanvasElement;
  private io: IntersectionObserver;
  private ro: ResizeObserver;
  // current values ease toward targets so a new reading glides in
  private cur: SmogParams;

  static create(canvas: HTMLCanvasElement, params: SmogParams, still: boolean): Smog | null {
    const gl = canvas.getContext('webgl', {antialias: false, premultipliedAlpha: false});
    return gl ? new Smog(canvas, gl, params, still) : null;
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext, params: SmogParams, still: boolean) {
    this.canvas = canvas;
    this.gl = gl;
    this.params = params;
    this.cur = structuredClone(params);
    this.still = still;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    this.prog = gl.createProgram()!;
    gl.attachShader(this.prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(this.prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(this.prog);
    gl.useProgram(this.prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const k of ['uRes', 'uTime', 'uAqi', 'uBg', 'uInk', 'uDensity', 'uLid', 'uLight', 'uWind', 'uRelief'])
      this.u[k] = gl.getUniformLocation(this.prog, k);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.loop();
      else cancelAnimationFrame(this.raf);
    });
    this.io.observe(canvas);
    this.resize();
    this.loop();
  }

  set(params: SmogParams) {
    this.params = params;
    if (this.still) {
      this.cur = structuredClone(params);
      this.draw(8);
    }
  }

  private resize() {
    // half resolution: smoke is soft, and this keeps phones cool
    const scale = Math.min(1, (window.devicePixelRatio || 1) * 0.5);
    this.canvas.width = Math.max(2, Math.round(this.canvas.clientWidth * scale));
    this.canvas.height = Math.max(2, Math.round(this.canvas.clientHeight * scale));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (this.still) this.draw(8);
  }

  private loop = () => {
    cancelAnimationFrame(this.raf);
    if (this.still || !this.visible) {
      this.draw(8);
      return;
    }
    const tick = () => {
      this.draw((performance.now() - this.start) / 1000);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  };

  private draw(time: number) {
    const gl = this.gl;
    const c = this.cur;
    const t = this.params;
    const k = this.still ? 1 : 0.03;
    const lerp = (a: number, b: number) => a + (b - a) * k;
    c.aqiRgb = c.aqiRgb.map((v, i) => lerp(v, t.aqiRgb[i])) as SmogParams['aqiRgb'];
    c.bgRgb = c.bgRgb.map((v, i) => lerp(v, t.bgRgb[i])) as SmogParams['bgRgb'];
    c.inkRgb = c.inkRgb.map((v, i) => lerp(v, t.inkRgb[i])) as SmogParams['inkRgb'];
    c.density = lerp(c.density, t.density);
    c.lid = lerp(c.lid, t.lid);
    c.wind = [lerp(c.wind[0], t.wind[0]), lerp(c.wind[1], t.wind[1])];
    gl.uniform2f(this.u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.uTime, time);
    gl.uniform3fv(this.u.uAqi, c.aqiRgb);
    gl.uniform3fv(this.u.uBg, c.bgRgb);
    gl.uniform3fv(this.u.uInk, c.inkRgb);
    gl.uniform1f(this.u.uDensity, c.density);
    gl.uniform1f(this.u.uLid, c.lid);
    gl.uniform1f(this.u.uLight, t.isLight ? 1 : 0);
    gl.uniform1f(this.u.uRelief, t.isRelief ? 1 : 0);
    gl.uniform2f(this.u.uWind, c.wind[0], c.wind[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.io.disconnect();
    this.ro.disconnect();
  }
}
