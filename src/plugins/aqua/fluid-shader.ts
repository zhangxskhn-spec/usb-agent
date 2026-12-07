/**
 * 移植自 WYH66666666/DSH-Transparent-UI-Plugin (src/client/fluid-shader.ts)
 * DeepSeek 官网同款 WebGL2 双 Pass 流体渲染器（低功耗 30fps 节流，1.5× DPR 封顶）。
 */

export interface FluidParams {
  mouseRadius: number;
  mouseStrength: number;
  decay: number;
  distortBoost: number;
  noiseBoost: number;
  swirlBoost: number;
  speed: number;
  distortion: number;
  swirl: number;
  swirlIterations: number;
  scale: number;
  rotation: number;
  proportion: number;
  softness: number;
  shapeScale: number;
  offsetX: number;
  offsetY: number;
  color1: string;
  color2: string;
  color3: string;
}

export const SITE_FLUID_PARAMS: FluidParams = {
  mouseRadius: 0.22,
  mouseStrength: 1.1,
  decay: 0.96,
  distortBoost: 1.35,
  noiseBoost: 0,
  swirlBoost: 0.45,
  speed: 14,
  distortion: 20,
  swirl: 12,
  swirlIterations: 8,
  scale: 0.5,
  rotation: -5,
  proportion: 50,
  softness: 100,
  shapeScale: 10,
  offsetX: 0,
  offsetY: 65,
  color1: '#8AA3D6',
  color2: '#FFFFFF',
  color3: '#FFFFFF',
};

const VERTEX_SHADER = `#version 300 es
in vec4 a_position;
out vec2 vUv;
void main() {
  vUv = a_position.xy * 0.5 + 0.5;
  gl_Position = a_position;
}
`;

const FLOW_SHADER = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform sampler2D u_prev;
uniform vec2 u_mouse;
uniform vec2 u_velocity;
uniform float u_brushRadius;
uniform float u_brushStrength;
uniform float u_decay;
out vec4 fragColor;

void main() {
  vec4 prev = texture(u_prev, vUv);
  prev.r *= u_decay;
  prev.gb = mix(vec2(0.5), prev.gb, u_decay);

  float dist = distance(vUv, u_mouse);
  float influence = exp(-dist * dist / (u_brushRadius * u_brushRadius * 0.5));
  influence = max(0.0, influence - 0.01);

  float speed = length(u_velocity);
  float presenceStrength = u_brushStrength * 0.3;
  float velBonus = min(speed * 3.0, 0.7) * u_brushStrength;
  float totalStrength = presenceStrength + velBonus;

  prev.r = max(prev.r, influence * totalStrength);
  float blendAmt = influence * min(totalStrength, 0.4) * 0.3;
  prev.g = mix(prev.g, clamp(u_velocity.x * 2.0 + 0.5, 0.0, 1.0), blendAmt);
  prev.b = mix(prev.b, clamp(u_velocity.y * 2.0 + 0.5, 0.0, 1.0), blendAmt);

  fragColor = prev;
}
`;

const DISPLAY_SHADER = `#version 300 es
precision mediump float;
in vec2 vUv;
uniform float u_time;
uniform float u_pixelRatio;
uniform vec2 u_resolution;
uniform float u_scale;
uniform float u_rotation;
uniform vec4 u_color1, u_color2, u_color3;
uniform float u_colorCount;
uniform float u_proportion;
uniform float u_softness;
uniform float u_shape;
uniform float u_shapeScale;
uniform float u_distortion;
uniform float u_swirl;
uniform float u_swirlIterations;
uniform vec2 u_offset;
uniform sampler2D u_flowmap;
uniform float u_distortBoost;
uniform float u_noiseBoost;
uniform float u_swirlBoost;
out vec4 fragColor;

#define TWO_PI 6.28318530718
#define PI 3.14159265358979323846

vec2 rotate(vec2 uv, float th) { return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv; }
float random(vec2 st) { return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453123); }
float noise(vec2 st) {
  vec2 i = floor(st); vec2 f = fract(st);
  float a = random(i), b = random(i + vec2(1,0)), c = random(i + vec2(0,1)), d = random(i + vec2(1,1));
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y);
}

vec3 blend_multi(float mixer, float softness) {
  float edge = 1.0 - softness;
  vec3 col = u_color1.rgb;
  if (u_colorCount > 1.5) { col = mix(col, u_color2.rgb, smoothstep(0.0 + 0.35*edge, 0.7 - 0.35*edge, mixer)); }
  if (u_colorCount > 2.5) { col = mix(col, u_color3.rgb, smoothstep(0.3 + 0.35*edge, 1.0 - 0.35*edge, mixer)); }
  return col;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float t = .5 * u_time;
  float ns = .0005 + .006 * u_scale;
  uv -= .5; uv *= (ns * u_resolution); uv = rotate(uv, u_rotation * .5 * PI);
  uv /= u_pixelRatio; uv += .5; uv += u_offset;

  vec2 fragUV = gl_FragCoord.xy / u_resolution.xy;
  vec4 flow = texture(u_flowmap, fragUV);
  float influence = flow.r;
  vec2 flowDir = (flow.gb - 0.5) * 2.0;

  float n1 = noise(uv + t), n2 = noise(uv*2. - t);
  float angle = n1 * TWO_PI;

  float totalDistortion = u_distortion + influence * u_distortBoost;
  uv.x += 4. * totalDistortion * n2 * cos(angle);
  uv.y += 4. * totalDistortion * n2 * sin(angle);

  uv += flowDir * influence * 0.15;

  if (influence > 0.001) {
    float localNoise = noise(uv * 2.0 + t * 1.5);
    uv += influence * u_noiseBoost * vec2(cos(localNoise * TWO_PI), sin(localNoise * TWO_PI));
  }

  float iters = ceil(clamp(u_swirlIterations, 1., 30.));
  float swirlAmt = clamp(u_swirl, 0., 2.) + influence * u_swirlBoost;
  for (float i = 1.; i <= 30.0; i++) {
    if (i > iters) break;
    uv.x += swirlAmt / i * cos(t + i*1.5*uv.y);
    uv.y += swirlAmt / i * cos(t + i*1.*uv.x);
  }

  float proportion = clamp(u_proportion, 0., 1.);
  vec2 cuv = uv * (.5 + 3.5 * u_shapeScale);
  float shape = .5 + .5 * sin(cuv.x) * cos(cuv.y);
  float mixer = shape + .48 * sign(proportion - .5) * pow(abs(proportion - .5), .5);
  vec3 col = blend_multi(mixer, clamp(u_softness, 0., 1.));
  fragColor = vec4(col, 1.0);
}
`;

function hexToRgb(value: string): [number, number, number] {
  const hex = value.replace('#', '');
  return [
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  ];
}

export interface FluidShaderHandle {
  setParams: (params: FluidParams) => void;
  dispose: () => void;
}

export function attachFluidShader(canvas: HTMLCanvasElement, params: FluidParams): FluidShaderHandle {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: false,
    powerPreference: 'low-power',
  });
  if (gl === null) {
    return { setParams: () => {}, dispose: () => {} };
  }

  const compile = (type: number, source: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (shader === null) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
    return shader;
  };

  const link = (fragment: string): WebGLProgram | null => {
    const vertex = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const frag = compile(gl.FRAGMENT_SHADER, fragment);
    if (vertex === null || frag === null) return null;
    const program = gl.createProgram();
    if (program === null) return null;
    gl.attachShader(program, vertex);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    return program;
  };

  const flowProgram = link(FLOW_SHADER);
  const displayProgram = link(DISPLAY_SHADER);
  if (flowProgram === null || displayProgram === null) {
    return { setParams: () => {}, dispose: () => {} };
  }

  const flow = {
    prev: gl.getUniformLocation(flowProgram, 'u_prev'),
    mouse: gl.getUniformLocation(flowProgram, 'u_mouse'),
    velocity: gl.getUniformLocation(flowProgram, 'u_velocity'),
    brushRadius: gl.getUniformLocation(flowProgram, 'u_brushRadius'),
    brushStrength: gl.getUniformLocation(flowProgram, 'u_brushStrength'),
    decay: gl.getUniformLocation(flowProgram, 'u_decay'),
  };
  const display = {
    time: gl.getUniformLocation(displayProgram, 'u_time'),
    pixelRatio: gl.getUniformLocation(displayProgram, 'u_pixelRatio'),
    resolution: gl.getUniformLocation(displayProgram, 'u_resolution'),
    scale: gl.getUniformLocation(displayProgram, 'u_scale'),
    rotation: gl.getUniformLocation(displayProgram, 'u_rotation'),
    offset: gl.getUniformLocation(displayProgram, 'u_offset'),
    color1: gl.getUniformLocation(displayProgram, 'u_color1'),
    color2: gl.getUniformLocation(displayProgram, 'u_color2'),
    color3: gl.getUniformLocation(displayProgram, 'u_color3'),
    colorCount: gl.getUniformLocation(displayProgram, 'u_colorCount'),
    proportion: gl.getUniformLocation(displayProgram, 'u_proportion'),
    softness: gl.getUniformLocation(displayProgram, 'u_softness'),
    shape: gl.getUniformLocation(displayProgram, 'u_shape'),
    shapeScale: gl.getUniformLocation(displayProgram, 'u_shapeScale'),
    distortion: gl.getUniformLocation(displayProgram, 'u_distortion'),
    swirl: gl.getUniformLocation(displayProgram, 'u_swirl'),
    swirlIterations: gl.getUniformLocation(displayProgram, 'u_swirlIterations'),
    flowmap: gl.getUniformLocation(displayProgram, 'u_flowmap'),
    distortBoost: gl.getUniformLocation(displayProgram, 'u_distortBoost'),
    noiseBoost: gl.getUniformLocation(displayProgram, 'u_noiseBoost'),
    swirlBoost: gl.getUniformLocation(displayProgram, 'u_swirlBoost'),
  };

  const quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const bindQuad = (program: WebGLProgram): void => {
    const position = gl.getAttribLocation(program, 'a_position');
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  };

  interface FlowTarget { fbo: WebGLFramebuffer; tex: WebGLTexture }
  const makeTarget = (w: number, h: number, initial?: Uint8Array): FlowTarget => {
    const tex = gl.createTexture();
    if (tex === null) throw new Error('aqua fluid texture error');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, initial || null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    if (fbo === null) throw new Error('aqua fluid fbo error');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex };
  };

  const dprCap = Math.min(window.devicePixelRatio || 1, 1.5);
  let width = Math.max(16, Math.round(canvas.clientWidth * dprCap));
  let height = Math.max(16, Math.round(canvas.clientHeight * dprCap));
  canvas.width = width;
  canvas.height = height;
  const flowWidth = Math.max(8, Math.round(width / 4));
  const flowHeight = Math.max(8, Math.round(height / 4));

  const initial = new Uint8Array(flowWidth * flowHeight * 4);
  for (let i = 0; i < flowWidth * flowHeight; i += 1) {
    initial[4 * i] = 0;
    initial[4 * i + 1] = 128;
    initial[4 * i + 2] = 128;
    initial[4 * i + 3] = 255;
  }
  const targetA = makeTarget(flowWidth, flowHeight, initial);
  const targetB = makeTarget(flowWidth, flowHeight, initial);

  let flip = false;
  let current: FluidParams = { ...params };
  const pointer = { x: 0.5, y: 0.5, smoothX: 0.5, smoothY: 0.5, svx: 0, svy: 0 };

  const start = performance.now();
  let raf = 0;
  let previous = 0;
  const step = 1000 / 30;

  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    if (now - previous < step) return;
    previous = now - ((now - previous) % step);

    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const nextWidth = Math.max(16, Math.round(canvas.clientWidth * ratio));
    const nextHeight = Math.max(16, Math.round(canvas.clientHeight * ratio));
    if (nextWidth !== width || nextHeight !== height) {
      width = nextWidth;
      height = nextHeight;
      canvas.width = width;
      canvas.height = height;
    }

    const p = current;
    const s = pointer;
    s.svx *= 0.94;
    s.svy *= 0.94;
    s.smoothX += (s.x - s.smoothX) * 0.12;
    s.smoothY += (s.y - s.smoothY) * 0.12;
    s.svx += ((s.x - s.smoothX) * 0.5 - s.svx) * 0.15;
    s.svy += ((s.y - s.smoothY) * 0.5 - s.svy) * 0.15;

    const read = flip ? targetA : targetB;
    const write = flip ? targetB : targetA;
    flip = !flip;

    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
    gl.viewport(0, 0, flowWidth, flowHeight);
    gl.useProgram(flowProgram);
    bindQuad(flowProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.tex);
    gl.uniform1i(flow.prev, 0);
    gl.uniform2f(flow.mouse, s.smoothX, s.smoothY);
    gl.uniform2f(flow.velocity, s.svx, s.svy);
    gl.uniform1f(flow.brushRadius, p.mouseRadius);
    gl.uniform1f(flow.brushStrength, p.mouseStrength);
    gl.uniform1f(flow.decay, p.decay);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    gl.viewport(0, 0, width, height);
    gl.useProgram(displayProgram);
    bindQuad(displayProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, write.tex);
    gl.uniform1i(display.flowmap, 0);
    const time = (performance.now() - start) * 0.001 * (p.speed / 100);
    gl.uniform1f(display.time, time);
    gl.uniform1f(display.pixelRatio, window.devicePixelRatio || 1);
    gl.uniform2f(display.resolution, width, height);
    gl.uniform1f(display.scale, p.scale);
    gl.uniform1f(display.rotation, p.rotation / 90);
    gl.uniform2f(display.offset, p.offsetX / 100, p.offsetY / 100);
    const c1 = hexToRgb(p.color1 || '#2E58A4');
    const c2 = hexToRgb(p.color2 || '#D2E2EE');
    const c3 = hexToRgb(p.color3 || '#FFFFFF');
    gl.uniform4f(display.color1, c1[0], c1[1], c1[2], 1);
    gl.uniform4f(display.color2, c2[0], c2[1], c2[2], 1);
    gl.uniform4f(display.color3, c3[0], c3[1], c3[2], 1);
    gl.uniform1f(display.colorCount, 3);
    gl.uniform1f(display.proportion, p.proportion / 100);
    gl.uniform1f(display.softness, p.softness / 100);
    gl.uniform1f(display.shape, 0);
    gl.uniform1f(display.shapeScale, p.shapeScale / 100);
    gl.uniform1f(display.distortion, p.distortion / 100);
    gl.uniform1f(display.swirl, p.swirl / 50);
    gl.uniform1f(display.swirlIterations, p.swirlIterations);
    gl.uniform1f(display.distortBoost, p.distortBoost);
    gl.uniform1f(display.noiseBoost, p.noiseBoost);
    gl.uniform1f(display.swirlBoost, p.swirlBoost);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const handle: FluidShaderHandle = {
    setParams: (next: FluidParams) => {
      current = { ...next };
    },
    dispose: () => {
      cancelAnimationFrame(raf);
    },
  };

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    frame(performance.now());
    cancelAnimationFrame(raf);
    return handle;
  }

  raf = requestAnimationFrame(frame);
  return handle;
}
