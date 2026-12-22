'use strict';

// Scene is designed in a 720x785 space: x right, y down, z towards the viewer.
const W = 720, H = 785, TAU = Math.PI * 2;
const PERSPECTIVE = 1500;
const SPEED = 0.65;            // scene seconds per real second
const ZOOM = 0.84;             // leaves room above the bouquet for the words
const HEART = { x: 360, y: 262, k: 17.4 };

const canvas = document.getElementById('flower');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });

const params = new URLSearchParams(location.search);
const frozen = params.has('t') ? Number(params.get('t')) : null;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

let seed = 7;
const rand = (a = 0, b = 1) => {
  seed = (seed * 16807) % 2147483647;
  return a + (b - a) * (seed / 2147483647);
};

// center, radius, tilt (rx: nod, ry: turn), bud time, colour-fill time, dissolve time
const FLOWERS = [
  { c: [442, 150, -30], r: 118, rx: -0.50, ry: 0.22, rz: 0.15, grow: 1.10, fill: 2.60, melt: 9.9 },
  { c: [235, 325, 0],   r: 119, rx: -0.42, ry: -0.25, rz: -0.20, grow: 0.90, fill: 2.10, melt: 8.6 },
  { c: [462, 478, 60],  r: 133, rx: -0.20, ry: 0.10, rz: 0.05, grow: 0.55, fill: 1.75, melt: 7.3 },
];

/* ---------- shaders ---------- */

const PLACE = `
uniform float uTime;
uniform vec3 uCenter[3];
uniform vec3 uMotion[3];
vec4 place(vec3 p, int owner) {
  if (owner >= 0) {
    vec3 c = uCenter[owner];
    vec3 q = p - c;
    float a = uMotion[owner].z;
    q.xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.xy;
    p = c + q + vec3(uMotion[owner].xy, 0.0);
  }
  float k = ${PERSPECTIVE}.0 / (${PERSPECTIVE}.0 - p.z);
  vec2 s = (p.xy - vec2(360.0, 392.5)) * k + vec2(360.0, 392.5);
  s = (s - vec2(360.0, 785.0)) * ${ZOOM} + vec2(360.0, 785.0);
  return vec4(s.x / 360.0 - 1.0, 1.0 - s.y / 392.5, -p.z / 600.0, 1.0);
}`;

const PETAL_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aData; // s, v, layer, petal random
layout(location=3) in float aOwner;
uniform float uOpen[3];
${PLACE}
out vec3 vNormal;
out vec4 vData;
flat out int vOwner;
void main() {
  int o = int(aOwner);
  vec3 c = uCenter[o];
  float open = uOpen[o];
  vec3 p = c + (aPos - c) * open;
  vOwner = o;
  vData = aData;
  vNormal = aNormal;
  gl_Position = place(p, o);
}`;

const PETAL_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec4 vData;
flat in int vOwner;
uniform float uFill[3];
uniform float uGhost;
out vec4 color;
void main() {
  float s = vData.x, v = vData.y, layer = vData.z, rnd = vData.w;
  float av = abs(v);
  float fill = clamp(uFill[vOwner] * 2.0 - layer, 0.0, 1.0);
  float rim = max(smoothstep(0.80, 1.0, av), smoothstep(0.89, 1.0, s));

  if (uGhost > 0.5) {
    float line = smoothstep(0.90, 1.0, av) + smoothstep(0.945, 1.0, s);
    float a = (clamp(line, 0.0, 1.0) * 0.30 * smoothstep(0.15, 0.55, s) + 0.016) * (1.0 - 0.93 * fill);
    color = vec4(vec3(0.93, 0.62, 0.70) * a, 0.0);
    return;
  }
  if (fill <= 0.001) discard;

  vec3 deep  = vec3(0.36, 0.05, 0.16);
  vec3 pink  = vec3(0.80, 0.25, 0.40);
  vec3 pale  = vec3(0.98, 0.56, 0.66);
  vec3 peach = vec3(0.95, 0.42, 0.30);
  vec3 cream = vec3(1.00, 0.72, 0.46);

  float warm = clamp(1.15 - 1.75 * layer, 0.0, 1.0);
  vec3 body = mix(pink, peach, warm);
  vec3 tip = mix(pale, cream, warm);
  vec3 col = mix(deep, body, smoothstep(0.34, 0.94, s + 0.10 * rnd));
  col = mix(col, tip, 0.45 * smoothstep(0.74, 1.0, s));

  float vein = pow(1.0 - abs(sin(3.14159 * (6.0 * v + 0.5 * sin(2.5 * s + rnd * 6.0)))), 7.0);
  col *= 1.0 + 0.24 * vein * smoothstep(0.15, 0.6, s);

  vec3 n = normalize(vNormal);
  float light = abs(dot(n, normalize(vec3(-0.35, -0.55, 0.75))));
  col *= 0.42 + 0.68 * light;
  col *= 0.34 + 0.66 * smoothstep(0.12, 0.82, s);
  col = mix(col, vec3(1.0, 0.80, 0.84), rim * (0.46 + 0.34 * rnd));
  col += vec3(0.20, 0.09, 0.0) * warm * (1.0 - s * 0.6);

  float a = fill * (0.86 + 0.14 * rim);
  color = vec4(col * fill * (0.83 + 0.14 * rim), a);
}`;

const LINE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aSide;
layout(location=2) in vec4 aData; // u along strand, start, duration, phase
layout(location=3) in vec4 aColor;
layout(location=4) in float aOwner;
uniform float uFlow;
uniform float uMelt[3];
${PLACE}
out vec4 vColor;
void main() {
  int o = int(aOwner);
  float u = aData.x;
  float shown = smoothstep(0.0, 0.08, (uTime - aData.y) / aData.z - u);
  float swing = sin(6.2831 * (0.9 * u - uFlow * uTime + aData.w)) * u;
  vec3 p = aPos + aSide * swing;
  float boost = 1.0;
  if (o >= 0 && uFlow > 0.1) {
    float m = uMelt[o];
    boost = 1.0 + 0.3 * m;
    p = uCenter[o] + (p - uCenter[o]) * (1.0 + 0.07 * m);
  }
  vColor = aColor * shown * boost;
  gl_Position = place(p, o);
}`;

const LINE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 color;
void main() { color = vec4(vColor.rgb * vColor.a, 0.0); }`;

const SPARK_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 aData; // four random or positional values
layout(location=1) in float aKind; // 0 star, 1 heart of light, 2 falling petal, 3 rising heart
uniform float uTime;
uniform float uScale;
out float vAlpha;
out float vAngle;
out float vTone;
flat out int vKind;
void main() {
  vec2 pos = vec2(0.0);
  float size = 0.0;
  vKind = int(aKind);
  vAngle = 0.0;
  vTone = aData.w;
  if (vKind == 0) {
    pos = aData.xy;
    float cycle = fract(uTime * 0.3 + aData.z);
    vAlpha = pow(max(0.0, sin(cycle * 3.14159)), 6.0) * smoothstep(2.0, 3.5, uTime);
    size = 7.0 + 11.0 * aData.w;
  } else if (vKind == 1) {
    float a = aData.x * 6.28318;
    float sa = sin(a);
    vec2 h = vec2(16.0 * sa * sa * sa,
                  -(13.0 * cos(a) - 5.0 * cos(2.0 * a) - 2.0 * cos(3.0 * a) - cos(4.0 * a)));
    pos = vec2(${HEART.x}.0, ${HEART.y}.0) + h * ${HEART.k} + (aData.yz - 0.5) * 16.0
        + 2.0 * vec2(sin(uTime * 1.3 + aData.w * 6.0), cos(uTime * 1.1 + aData.w * 9.0));
    // both halves are drawn from the top dip down to the point
    float reach = min(aData.x, 1.0 - aData.x) * 2.0;
    float born = 4.3 + 2.6 * reach;
    float twinkle = 0.55 + 0.45 * sin(uTime * 2.4 + aData.w * 40.0);
    vAlpha = smoothstep(born, born + 0.4, uTime) * twinkle;
    size = 7.0 + 11.0 * aData.w * aData.w;
  } else if (vKind == 2) {
    float fall = fract(aData.y + uTime * (0.035 + 0.035 * aData.z));
    pos = vec2(aData.x * 720.0 + 46.0 * sin(uTime * 0.7 + aData.w * 30.0 + fall * 6.0),
               -40.0 + fall * 865.0);
    vAngle = uTime * (0.5 + aData.w) + aData.z * 20.0;
    vAlpha = smoothstep(2.6, 4.2, uTime) * smoothstep(0.0, 0.08, fall) * (1.0 - smoothstep(0.85, 1.0, fall));
    size = 13.0 + 17.0 * aData.z;
  } else {
    float rise = fract(aData.y + uTime * (0.045 + 0.03 * aData.z));
    pos = vec2(aData.x * 720.0 + 24.0 * sin(uTime * 0.9 + aData.w * 20.0),
               800.0 - rise * 760.0);
    vAlpha = smoothstep(5.0, 7.0, uTime) * sin(rise * 3.14159) * 0.75;
    size = 11.0 + 13.0 * aData.w;
  }
  gl_Position = vec4(pos.x / 360.0 - 1.0, 1.0 - pos.y / 392.5, 0.0, 1.0);
  gl_PointSize = size * uScale;
}`;

const SPARK_FS = `#version 300 es
precision highp float;
in float vAlpha;
in float vAngle;
in float vTone;
flat in int vKind;
out vec4 color;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  vec3 rgb;
  float a;
  if (vKind == 0) {
    vec2 q = abs(p);
    a = max(step(q.x, 0.12) * (1.0 - q.y), step(q.y, 0.12) * (1.0 - q.x));
    rgb = vec3(1.0, 0.90, 0.93);
  } else if (vKind == 1) {
    a = pow(max(0.0, 1.0 - length(p)), 1.4);
    rgb = mix(vec3(1.0, 0.42, 0.58), vec3(1.0, 0.86, 0.80), vTone * vTone);
  } else if (vKind == 2) {
    p = mat2(cos(vAngle), sin(vAngle), -sin(vAngle), cos(vAngle)) * p;
    // a petal: narrow at the stalk, wide and softly notched at the tip
    float wide = 0.55 * sqrt(max(0.0, 1.0 - p.y * p.y)) * (0.65 + 0.35 * p.y);
    float notch = 0.18 * max(0.0, 1.0 - abs(p.x) * 5.0);
    a = (1.0 - smoothstep(wide - 0.12, wide, abs(p.x))) * step(p.y, 0.92 - notch) * 0.8;
    rgb = mix(vec3(0.55, 0.09, 0.24), vec3(1.0, 0.66, 0.72), 0.5 + 0.5 * p.y);
  } else {
    vec2 h = vec2(p.x, -p.y) * 1.25 + vec2(0.0, 0.12);
    float f = pow(h.x * h.x + h.y * h.y - 0.6, 3.0) - h.x * h.x * h.y * h.y * h.y;
    a = 1.0 - smoothstep(-0.02, 0.02, f);
    rgb = vec3(1.0, 0.45, 0.60);
  }
  color = vec4(rgb * a * vAlpha, 0.0);
}`;

const QUAD_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;
out vec4 color;
void main() {
  float w[5] = float[](0.227, 0.195, 0.122, 0.054, 0.016);
  vec3 sum = texture(uTex, vUv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    sum += texture(uTex, vUv + uStep * float(i)).rgb * w[i];
    sum += texture(uTex, vUv - uStep * float(i)).rgb * w[i];
  }
  color = vec4(sum, 1.0);
}`;

const FINAL_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene, uGlow, uWide;
uniform vec2 uGrid;
uniform float uTime, uMist;
out vec4 color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
void main() {
  vec2 cell = vUv * uGrid;
  vec2 f = fract(cell);
  vec3 scene = texture(uScene, (floor(cell) + 0.5) / uGrid).rgb;
  // glyph-like dot matrix, like the source footage
  float glyph = 0.62 + 0.62 * step(0.36, hash(floor(cell) * 1.7 + floor(f * vec2(3.0, 4.0))));
  float line = smoothstep(0.0, 0.22, f.y) * (1.0 - 0.35 * smoothstep(0.78, 1.0, f.y));
  scene *= mix(1.0, glyph * (0.45 + 0.55 * line) * 1.12, 0.78);

  vec3 glow = texture(uGlow, vUv).rgb;
  vec3 wide = texture(uWide, vUv).rgb;
  vec2 q = vUv * vec2(6.0, 4.0);
  float swirl = noise(q + vec2(noise(q * 1.7 - uTime * 0.11), -uTime * 0.22));
  float wisp = smoothstep(0.35, 0.95, noise(q * 2.1 + swirl * 2.6 - vec2(0.0, uTime * 0.3)));
  float halo = dot(wide, vec3(0.45, 0.35, 0.35));
  vec3 mist = vec3(0.62, 0.40, 0.50) * halo * (0.35 + wisp) * uMist * 0.85;

  float top = smoothstep(1.0, 0.84, vUv.y);
  vec3 col = scene * 0.84 + (glow * 0.18 + wide * vec3(0.28, 0.14, 0.20) + mist) * top;
  col = col / (1.0 + max(col - 0.82, 0.0));
  // keep the canvas edges pure black so it blends with the page
  vec2 edge = smoothstep(vec2(0.0), vec2(0.07, 0.05), vUv) * smoothstep(vec2(0.0), vec2(0.07, 0.05), 1.0 - vUv);
  col *= edge.x * mix(1.0, edge.y, step(0.5, vUv.y));
  float aura = max(0.0, 1.0 - length((vUv - vec2(0.5, 0.52)) * vec2(2.1, 2.0)));
  col += vec3(0.075, 0.012, 0.034) * aura * aura * uMist * (0.85 + 0.15 * sin(uTime * 1.1));
  color = vec4(col, 1.0);
}`;

/* ---------- geometry ---------- */

function rotate(p, f) {
  let [x, y, z] = p;
  let c = Math.cos(f.rz), s = Math.sin(f.rz);
  [x, y] = [x * c - y * s, x * s + y * c];
  c = Math.cos(f.rx); s = Math.sin(f.rx);
  [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(f.ry); s = Math.sin(f.ry);
  [x, z] = [x * c + z * s, -x * s + z * c];
  return [x + f.c[0], y + f.c[1], z + f.c[2]];
}

// Petals per ring, from the tight heart to the wide outer skirt.
const RINGS = [
  { n: 4, len: 0.30, wid: 0.19, a0: 4,  a1: -34, base: 0.02, lift: 0.20 },
  { n: 5, len: 0.40, wid: 0.25, a0: 10, a1: -18, base: 0.05, lift: 0.17 },
  { n: 5, len: 0.51, wid: 0.32, a0: 22, a1: 2,   base: 0.08, lift: 0.13 },
  { n: 6, len: 0.64, wid: 0.38, a0: 34, a1: 22,  base: 0.10, lift: 0.08 },
  { n: 5, len: 0.80, wid: 0.58, a0: 46, a1: 52,  base: 0.10, lift: 0.02 },
  { n: 6, len: 0.93, wid: 0.62, a0: 62, a1: 82,  base: 0.09, lift: -0.04 },
  { n: 6, len: 0.99, wid: 0.60, a0: 84, a1: 112, base: 0.06, lift: -0.10 },
];

const NS = 16, NV = 14;

function buildPetals() {
  const data = [], index = [], edges = [];
  FLOWERS.forEach((flower, owner) => {
    // tip the flower head from "up" towards the camera
    const facing = { ...flower, rx: flower.rx - 0.80 };
    RINGS.forEach((ring, ri) => {
      const layer = ri / (RINGS.length - 1);
      const spin = rand(0, TAU);
      for (let k = 0; k < ring.n; k++) {
        const azimuth = spin + (k / ring.n) * TAU + rand(-0.34, 0.34);
        const len = ring.len * rand(0.84, 1.12) * flower.r;
        const wid = ring.wid * rand(0.92, 1.10) * flower.r * 1.08;
        const twist = rand(-0.34, 0.34), phase = rand(0, TAU), rnd = rand();
        const radial = [Math.cos(azimuth), 0, Math.sin(azimuth)];
        const across = [-Math.sin(azimuth), 0, Math.cos(azimuth)];

        // spine: bends from angle a0 to a1 (0 = straight up out of the flower face)
        const spine = [];
        let out = ring.base * flower.r, rise = ring.lift * flower.r;
        for (let i = 0; i <= NS; i++) {
          const s = i / NS;
          const bend = lerp(ring.a0 + 26, ring.a1, Math.pow(s, 0.8)) * Math.PI / 180;
          if (i) { out += Math.sin(bend) * len / NS; rise += Math.cos(bend) * len / NS; }
          spine.push([out, rise]);
        }

        const grid = [];
        for (let i = 0; i <= NS; i++) {
          const s = i / NS;
          const tipRound = Math.sqrt(clamp(1 - Math.pow(clamp((s - 0.62) / 0.38), 2.2)));
          const half = wid * (0.20 + 0.80 * Math.sin(Math.PI / 2 * clamp(s / 0.62))) * (0.06 + 0.94 * tipRound);
          const row = [];
          for (let j = 0; j <= NV; j++) {
            const v = j / NV * 2 - 1;
            const notch = 1 - 0.045 * Math.exp(-v * v * 30) * Math.pow(s, 8);
            const ruffle = Math.sin(v * 7 + phase) * 0.040 * flower.r * Math.pow(s, 3) * (0.4 + layer);
            const cup = v * v * half * 0.46 * (1.25 - 0.7 * layer);
            const o = spine[i][0] * notch - cup * 0.75 + ruffle * 0.6 + twist * v * s * len * 0.3;
            const h = spine[i][1] * notch + cup * 0.6 + ruffle;
            const p = [0, 1, 2].map(a => radial[a] * o + across[a] * v * half);
            p[1] -= h; // screen y points down
            row.push(rotate(p, facing));
          }
          grid.push(row);
        }

        const first = data.length / 11;
        for (let i = 0; i <= NS; i++) {
          for (let j = 0; j <= NV; j++) {
            const a = grid[Math.min(i + 1, NS)][j], b = grid[Math.max(i - 1, 0)][j];
            const c = grid[i][Math.min(j + 1, NV)], d = grid[i][Math.max(j - 1, 0)];
            const du = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
            const dv = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
            const n = [du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]];
            const m = Math.hypot(...n) || 1;
            data.push(...grid[i][j], n[0] / m, n[1] / m, n[2] / m, i / NS, j / NV * 2 - 1, layer, rnd, owner);
          }
        }
        for (let i = 0; i < NS; i++) {
          for (let j = 0; j < NV; j++) {
            const q = first + i * (NV + 1) + j;
            index.push(q, q + NV + 1, q + 1, q + 1, q + NV + 1, q + NV + 2);
          }
        }
        if (ri > 1) {
          const rimPath = [];
          for (let i = 2; i <= NS; i++) rimPath.push(grid[i][0]);
          for (let j = 1; j <= NV; j++) rimPath.push(grid[NS][j]);
          for (let i = NS - 1; i >= 2; i--) rimPath.push(grid[i][NV]);
          edges.push({ owner, path: rimPath });
        }
      }
    });
  });
  return { data: new Float32Array(data), index: new Uint32Array(index), edges };
}

function spline(points, steps) {
  const out = [];
  const at = i => points[clamp(i, 0, points.length - 1)];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps, t2 = t * t, t3 = t2 * t;
      out.push([0, 1, 2].map(a => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t +
        (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t3)));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function lineSet() {
  const data = [];
  // path: [x,y,z][], side(u, i): offset that swings over time, color: [r,g,b,a](u)
  function add(path, owner, start, duration, color, side = () => [0, 0, 0], phase = 0) {
    for (let i = 0; i < path.length - 1; i++) {
      for (const k of [i, i + 1]) {
        const u = k / (path.length - 1);
        data.push(...path[k], ...side(u, k), u, start, duration, phase, ...color(u), owner);
      }
    }
  }
  return { add, array: () => new Float32Array(data) };
}

function offsetStrand(path, dx, dy, wobble, phase) {
  return path.map((p, i) => {
    const u = i / (path.length - 1);
    return [p[0] + dx + Math.sin(u * 9 + phase) * wobble, p[1] + dy, p[2]];
  });
}

function buildStems(lines) {
  const stems = [
    { pts: [[312, 800, 0], [340, 690, 10], [385, 590, 20], [430, 520, 30], [458, 484, 40]], start: 0, dur: 0.75, w: 13 },
    { pts: [[322, 800, 0], [338, 680, -10], [322, 560, -20], [290, 440, -20], [238, 330, -10]], start: 0, dur: 1.05, w: 9 },
    { pts: [[334, 800, 0], [362, 660, -30], [396, 540, -60], [420, 390, -60], [430, 270, -50], [442, 154, -40]], start: 0, dur: 1.2, w: 9 },
  ];
  const tints = [[0.85, 0.36, 0.46], [0.93, 0.55, 0.62], [0.62, 0.24, 0.30], [0.55, 0.42, 0.26]];
  for (const stem of stems) {
    const path = spline(stem.pts, 18);
    for (let n = 0; n < 16; n++) {
      const spot = rand(-0.5, 0.5);
      const tint = tints[n % tints.length];
      const strength = n % 5 === 0 ? 0.42 : rand(0.12, 0.30);
      lines.add(offsetStrand(path, spot * stem.w, 0, rand(0.3, 1.8), rand(0, TAU)), -1, stem.start, stem.dur,
        () => [...tint, strength]);
    }
  }
}

function buildLeaves(lines) {
  const leaves = [
    { from: [336, 640, 5], mid: [296, 566, 20], to: [226, 572, 10], w: 24, start: 0.55 },
    { from: [336, 726, 5], mid: [372, 690, 25], to: [430, 682, 10], w: 19, start: 0.40 },
    { from: [326, 700, 0], mid: [296, 724, 10], to: [304, 756, 0], w: 11, start: 0.30 },
  ];
  for (const leaf of leaves) {
    const axis = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      axis.push([0, 1, 2].map(a => (1 - t) ** 2 * leaf.from[a] + 2 * (1 - t) * t * leaf.mid[a] + t * t * leaf.to[a]));
    }
    for (let n = -9; n <= 9; n++) {
      const f = n / 9;
      const path = axis.map((p, i) => {
        const a = axis[Math.max(i - 1, 0)], b = axis[Math.min(i + 1, 30)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const half = leaf.w * Math.pow(Math.sin(Math.PI * Math.min(i / 30, 0.985)), 0.8) * f;
        return [p[0] - (b[1] - a[1]) / len * half, p[1] + (b[0] - a[0]) / len * half, p[2]];
      });
      const bright = Math.abs(n) === 9 || n === 0 ? 0.30 : 0.15;
      lines.add(path, -1, leaf.start, 0.9, () => [0.28, 0.46, 0.33, bright]);
    }
  }
}

function buildOutlines(lines, edges) {
  for (const { owner, path } of edges) {
    const flower = FLOWERS[owner];
    lines.add(path, owner, flower.grow + rand(0.1, 0.9), 0.7,
      u => [0.98, 0.72, 0.80, 0.04 + 0.08 * Math.sin(u * Math.PI)]);
  }
}

// The knot of stamens that shows while a bud is still closed.
function buildBuds(lines) {
  FLOWERS.forEach((flower, owner) => {
    for (let n = 0; n < 46; n++) {
      const a = rand(0, TAU), len = rand(0.05, 0.19) * flower.r, z = rand(-0.1, 0.16) * flower.r;
      const c = flower.c;
      const tip = [c[0] + Math.cos(a) * len, c[1] + Math.sin(a) * len * 0.8, c[2] + z + 40];
      const mid = [c[0] + Math.cos(a + 0.5) * len * 0.6, c[1] + Math.sin(a + 0.5) * len * 0.5, c[2] + z + 30];
      lines.add(spline([[c[0], c[1], c[2] + 30], mid, tip], 6), owner, flower.grow, 0.3,
        u => [1.0, 0.80, 0.74, 0.15 + 0.45 * u]);
    }
  });
}

// Curling ribbons of fine threads that drift around each bloom.
function buildRibbons(lines) {
  FLOWERS.forEach((flower, owner) => {
    const R = flower.r, [cx, cy, cz] = flower.c;
    for (let n = 0; n < 20; n++) {
      const a = n / 20 * TAU + rand(-0.25, 0.25);
      const dir = n % 2 ? 1 : -1;
      let x = cx + Math.cos(a) * R * rand(0.58, 0.98);
      let y = cy + Math.sin(a) * R * rand(0.55, 0.92);
      let z = cz + rand(-0.2, 0.55) * R;
      let heading = a + dir * rand(0.4, 1.1);
      const total = R * rand(0.85, 1.6);
      const path = [];
      for (let i = 0; i <= 44; i++) {
        const u = i / 44;
        path.push([x, y, z]);
        heading += dir * (0.02 + 0.36 * Math.pow(u, 2.4) + 0.07 * Math.sin(u * 7 + n)) * rand(0.7, 1.3);
        x += Math.cos(heading) * total / 44;
        y += Math.sin(heading) * total / 44 * 0.9;
      }
      const phase = rand(), white = rand();
      const tint = [1.0, lerp(0.55, 0.88, white), lerp(0.66, 0.92, white)];
      const fan = R * rand(0.06, 0.125), begin = flower.fill + rand(-0.9, 0.2);
      for (let k = 0; k < 6; k++) {
        const spot = k / 5 - 0.5;
        const strand = path.map((p, i) => {
          const u = i / 44;
          const b = path[Math.min(i + 1, 44)], c = path[Math.max(i - 1, 0)];
          const len = Math.hypot(b[0] - c[0], b[1] - c[1]) || 1;
          const spread = spot * fan * Math.cos(u * 4 + phase * TAU);
          return [p[0] - (b[1] - c[1]) / len * spread, p[1] + (b[0] - c[0]) / len * spread, p[2]];
        });
        const bright = k % 5 === 0 ? 0.55 : 0.25;
        lines.add(strand, owner, begin + k * 0.04, 1.0,
          u => [...tint, bright * smooth(0, 0.2, u) * smooth(1, 0.7, u)],
          () => [Math.cos(a) * R * 0.06, Math.sin(a) * R * 0.06, 0], phase);
      }
    }
  });
}

/* ---------- GL plumbing ---------- */

function program(vs, fs) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(p, shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const cache = {};
  p.loc = name => (cache[name] ??= gl.getUniformLocation(p, name));
  return p;
}

function mesh(data, sizes, index) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const stride = sizes.reduce((a, b) => a + b, 0);
  let offset = 0;
  sizes.forEach((size, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, offset * 4);
    offset += size;
  });
  if (index) {
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
  }
  gl.bindVertexArray(null);
  return { vao, count: index ? index.length : data.length / stride };
}

function target(w, h, depth) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (depth) {
    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
  }
  return { tex, fbo, w, h };
}

function start() {
  const petalProg = program(PETAL_VS, PETAL_FS);
  const lineProg = program(LINE_VS, LINE_FS);
  const sparkProg = program(SPARK_VS, SPARK_FS);
  const blurProg = program(QUAD_VS, BLUR_FS);
  const finalProg = program(QUAD_VS, FINAL_FS);

  const petals = buildPetals();
  const petalMesh = mesh(petals.data, [3, 3, 4, 1], petals.index);
  const lines = lineSet();
  buildStems(lines);
  buildLeaves(lines);
  buildBuds(lines);
  buildOutlines(lines, petals.edges);
  const stemCount = lines.array().length / 15;
  buildRibbons(lines);
  const lineMesh = mesh(lines.array(), [3, 3, 4, 4, 1]);

  const sparks = [];
  for (let i = 0; i < 60; i++) sparks.push(rand(70, 650), rand(30, 740), rand(), rand(), 0);
  for (let i = 0; i < 520; i++) sparks.push((i + rand()) / 520, rand(), rand(), rand(), 1);
  for (let i = 0; i < 24; i++) sparks.push(rand(), rand(), rand(), rand(), 2);
  for (let i = 0; i < 11; i++) sparks.push(rand(0.08, 0.92), rand(), rand(), rand(), 3);
  const sparkMesh = mesh(new Float32Array(sparks), [4, 1]);
  const empty = gl.createVertexArray();

  // The scene is rendered small and then drawn through a dot matrix.
  const sw = 400, sh = 436;
  const scene = target(sw, sh, true);
  const glow = [target(200, 218), target(200, 218)];
  const wide = [target(72, 79), target(72, 79)];

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // on narrow screens the empty sides are cropped so the flowers stay large
    const scale = Math.min(innerWidth / 580, innerHeight * 0.86 / H);
    const cw = Math.round(W * scale), ch = Math.round(H * scale);
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    // centred sideways, standing on the bottom edge so the stems grow out of it
    canvas.style.margin = `${innerHeight - ch}px 0 0 ${(innerWidth - cw) / 2}px`;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    // the words rest just above the heart, wherever the canvas starts
    const words = document.getElementById('words');
    words.style.top = `${Math.max(12, innerHeight - ch - words.offsetHeight * 0.85)}px`;
  }
  addEventListener('resize', resize);
  resize();
  document.fonts?.ready.then(resize);

  function blur(source, pair, radius) {
    gl.useProgram(blurProg);
    gl.bindVertexArray(empty);
    let input = source;
    for (let pass = 0; pass < 2; pass++) {
      const out = pair[pass];
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
      gl.viewport(0, 0, out.w, out.h);
      gl.bindTexture(gl.TEXTURE_2D, input.tex);
      gl.uniform2f(blurProg.loc('uStep'), pass ? 0 : radius / out.w, pass ? radius / out.h : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      input = out;
    }
    return input;
  }

  const centers = new Float32Array(FLOWERS.flatMap(f => f.c));

  function render(t) {
    // after the first 11.5 s the hold-and-dissolve part repeats, the growth does not
    const beat = t < 14 ? t : 6 + ((t - 14) % 8);
    const motion = [], open = [], fill = [], melt = [];
    FLOWERS.forEach((f, i) => {
      motion.push(Math.sin(t * 0.9 + i * 2.1) * 4, Math.sin(t * 0.7 + i) * 3, Math.sin(t * 0.8 + i * 1.7) * 0.028);
      open.push(t < f.grow ? 0 : lerp(0.14, 1, smooth(f.grow, f.grow + 1.15, t)));
      const m = smooth(f.melt - 0.5, f.melt + 0.3, beat) * (1 - smooth(f.melt + 0.8, f.melt + 1.7, beat));
      melt.push(m);
      fill.push(smooth(f.fill, f.fill + 0.95, t) * (1 - 0.86 * m));
    });
    const place = prog => {
      gl.useProgram(prog);
      gl.uniform1f(prog.loc('uTime'), t);
      gl.uniform3fv(prog.loc('uCenter'), centers);
      gl.uniform3fv(prog.loc('uMotion'), motion);
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
    gl.viewport(0, 0, sw, sh);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);

    // stems, leaves and buds sit behind the petals
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE);
    place(lineProg);
    gl.uniform1f(lineProg.loc('uFlow'), 0);
    gl.uniform1fv(lineProg.loc('uMelt'), melt);
    gl.bindVertexArray(lineMesh.vao);
    gl.drawArrays(gl.LINES, 0, stemCount);

    place(petalProg);
    gl.uniform1fv(petalProg.loc('uOpen'), open);
    gl.uniform1fv(petalProg.loc('uFill'), fill);
    gl.bindVertexArray(petalMesh.vao);

    gl.enable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(petalProg.loc('uGhost'), 0);
    gl.drawElements(gl.TRIANGLES, petalMesh.count, gl.UNSIGNED_INT, 0);

    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.uniform1f(petalProg.loc('uGhost'), 1);
    gl.drawElements(gl.TRIANGLES, petalMesh.count, gl.UNSIGNED_INT, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    place(lineProg);
    gl.uniform1f(lineProg.loc('uFlow'), 0.22);
    gl.bindVertexArray(lineMesh.vao);
    gl.drawArrays(gl.LINES, stemCount, lineMesh.count - stemCount);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);

    gl.useProgram(sparkProg);
    gl.uniform1f(sparkProg.loc('uTime'), t);
    gl.uniform1f(sparkProg.loc('uScale'), sw / W);
    gl.bindVertexArray(sparkMesh.vao);
    gl.drawArrays(gl.POINTS, 0, sparkMesh.count);

    gl.disable(gl.BLEND);
    const near = blur(scene, glow, 1.6);
    const far = blur(blur(near, wide, 1.5), wide, 2.2);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(finalProg);
    [scene, near, far].forEach((tex, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex.tex);
    });
    gl.uniform1i(finalProg.loc('uScene'), 0);
    gl.uniform1i(finalProg.loc('uGlow'), 1);
    gl.uniform1i(finalProg.loc('uWide'), 2);
    gl.uniform2f(finalProg.loc('uGrid'), sw, sh);
    gl.uniform1f(finalProg.loc('uTime'), t);
    gl.uniform1f(finalProg.loc('uMist'), smooth(1.2, 2.6, t) * 1.3);
    gl.bindVertexArray(empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  // nothing should happen on touch: no scrolling, pull-to-refresh, zoom or menu
  for (const type of ['touchmove', 'gesturestart', 'dblclick', 'contextmenu']) {
    document.addEventListener(type, e => e.preventDefault(), { passive: false });
  }
  const words = document.getElementById('words');
  const showWords = t => words.classList.toggle('show', t >= 3.6);

  if (frozen !== null) {
    words.querySelectorAll('span, strong').forEach(el => { el.style.transition = 'none'; });
    showWords(frozen);
    render(frozen);
    addEventListener('resize', () => render(frozen));
    return;
  }
  let origin = null;
  const frame = now => {
    origin ??= now;
    const t = (now - origin) / 1000 * SPEED;
    showWords(t);
    render(t);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

if (gl) start();
else document.body.insertAdjacentHTML('beforeend',
  '<p style="color:#f4a9bd;font:16px sans-serif;text-align:center">This browser could not draw the flowers. Please try Chrome or Safari.</p>');
