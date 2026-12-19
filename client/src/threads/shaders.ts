import { INK } from './ink.ts';

export const SEGMENTS = 48;
export const KINKS = 96;

const PLACE = `
uniform vec2 scale;
uniform vec4 area;
vec4 place(vec2 p) {
  vec2 c = (p - area.xy) / area.zw;
  return vec4(c.x * 2. - 1., 1. - c.y * 2., 0., 1.);
}`;

const CALM = `
uniform vec4 quiet[3];
float calm(vec2 p) {
  float k = 1.;
  for (int i = 0; i < 3; i++) {
    vec2 q = abs(p - quiet[i].xy) - quiet[i].zw;
    k = min(k, smoothstep(8., 60., length(max(q, 0.))));
  }
  return k;
}`;

const HUE = `
uniform vec3 hues[4];
vec3 hue(float r) { return hues[r < .49 ? 0 : r < .66 ? 1 : r < .83 ? 2 : 3]; }`;

export const THREAD_VERTEX = `
layout(location = 0) in vec4 now;
layout(location = 1) in vec4 own;
uniform sampler2D current;
uniform float spread, clock, charge;
out vec3 line;
out vec3 tone;
flat out vec3 spark;
${PLACE}${CALM}${HUE}
void main() {
  int k = gl_VertexID / 2;
  float side = float(gl_VertexID & 1) * 2. - 1., along = float(k) / ${SEGMENTS}.;
  float a = own.x, b = own.y, bough = spread * own.w * 2.;
  float stray = (fract(a * 57.3 + b * 11.9) - .5) * (2.3 - 2. * own.w) * spread;
  float len = now.z * (34. + 210. * a * a * a + 60. * b) * (1. + .6 * spread + .9 * bough);
  vec2 p = now.xy, d = vec2(1., 0.), lane = (own.xy - .5) * 9.;
  for (int i = 0; i <= k; i++) {
    d = texture(current, (p + lane - area.xy) / area.zw).rg;
    d += vec2(-d.y, d.x) * stray * float(i) / ${SEGMENTS}.;
    if (i < k) p += d * len / ${SEGMENTS}.;
  }
  d = normalize(d + vec2(1e-4, 0.));
  float lot = fract(a * 91.7 + b * 37.3), head = fract(clock * (.3 + 7. * lot) + b * 7.) * 2.4 - .3;
  float zap = step(lot, .07) * charge * smoothstep(head - .3, head, along) * step(along, head + .02);
  float px = mix(.95, .25, along) * (.6 + .7 * b) * (1. + .35 * spread) * (1. + 1.3 * zap) * (1. + .5 * bough) * scale.x;
  float wide = max(px, 1.);
  p += vec2(-d.y, d.x) * side * (wide * .5 + .5) / scale.x;
  float rest = smoothstep(now.w * 1.3 - .3, now.w * 1.3, along + .001);
  line = vec3(side * (wide * .5 + .5), wide, min(1., px) * step(.001, len) * calm(p) * rest);
  tone = vec3(along, b, zap);
  float dye = fract(a * 311.7 + b * 53.1);
  spark = hue(dye < .8 ? 0. : .49 + (dye - .8) * 2.55);
  gl_Position = place(p);
}`;

export const THREAD_FRAGMENT = `
in vec3 line;
in vec3 tone;
flat in vec3 spark;
uniform vec3 ink, tip;
out vec4 color;
void main() {
  float a = clamp(line.y * .5 + .5 - abs(line.x), 0., 1.) * line.z * mix((1. - tone.x * tone.x) * .85, 1., tone.z);
  vec3 dye = mix(ink, tip, smoothstep(.15, 1., tone.x + tone.y * .35 - .1));
  color = vec4(mix(dye, spark, tone.z) * a, a);
}`;

export const BOLT_VERTEX = `
layout(location = 0) in vec4 from;
layout(location = 1) in vec4 kind;
uniform sampler2D current;
uniform float spread, clock;
out vec3 line;
out float force;
flat out vec3 spark;
${PLACE}${CALM}${HUE}
float noise(float n) { return fract(sin(n * 127.1) * 43758.5453) * 2. - 1.; }
float kink(float x, float seed) {
  float i = floor(x);
  return mix(noise(i + seed), noise(i + 1. + seed), x - i);
}
void main() {
  int k = gl_VertexID / 2;
  bool stem = kind.w == 0.;
  float side = float(gl_VertexID & 1) * 2. - 1., along = float(k) / ${KINKS}., seed = kind.x;
  float fork = stem ? 0. : .16 + .2 * fract(seed * (3.1 + kind.w)), reach = stem ? 1. : fork + .3;
  float big = step(.8, fract(seed * 7.7));
  float len = (230. + 330. * from.w) * (.7 + .5 * spread) * (1. + .7 * big);
  float turn = stem ? 0. : kind.w == 1. ? .62 : -.74;
  mat2 aside = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  vec2 p = from.xy, d = vec2(1., 0.), lane = (from.zw - .5) * 9.;
  for (int i = 0; i <= k; i++) {
    d = normalize(texture(current, (p + lane - area.xy) / area.zw).rg + vec2(1e-4, 0.));
    if (float(i) / ${KINKS}. > fork) d = aside * d;
    if (i < k) p += d * len / ${KINKS}.;
  }
  vec2 n = vec2(-d.y, d.x);
  float run = along * len, jump = floor(clock * 16.) * .731;
  float shake = kink(run / 31., seed) * 11. + kink(run / 11., seed + jump) * 4.5 + kink(run / 4.5, seed + jump * 1.7) * 1.6;
  float wide = (stem ? 7. : 4.5) * (1. + .6 * big);
  p += n * (shake * smoothstep(0., .05, along) + side * wide);
  float lead = kind.y * 1.15, tail = kind.y - 1.6;
  float on = step(fork, along) * smoothstep(reach, reach - .22, along) * smoothstep(lead, lead - .05, along) * smoothstep(tail - .1, tail + .1, along);
  spark = hue(fract(seed * 5.31));
  line = vec3(side * wide * scale.x, wide * scale.x, on * kind.z * calm(p));
  force = (stem ? 1. : .6) * (1. + .7 * big);
  gl_Position = place(p);
}`;

export const BOLT_FRAGMENT = `
in vec3 line;
in float force;
flat in vec3 spark;
uniform vec2 scale;
out vec4 color;
void main() {
  float x = abs(line.x), w = max(.55 * scale.x * force, .5), glow = max(1. - x / line.y, 0.);
  float core = clamp(w + .5 - x, 0., 1.), rim = clamp(w * 2.1 + .8 - x, 0., 1.);
  float a = max(rim, glow * glow * glow * .42) * line.z;
  color = vec4(mix(spark, vec3(1.), core * .9) * a, a);
}`;

const INK_BOX = `vec4(${String(INK.x)}., ${String(INK.y)}., ${String(INK.w)}., ${String(INK.h)}.)`;

export const BODY_VERTEX = `
out vec2 p;
${PLACE}
void main() {
  vec4 box = ${INK_BOX};
  p = box.xy + vec2(gl_VertexID & 1, gl_VertexID >> 1) * box.zw;
  gl_Position = place(p);
}`;

export const BODY_FRAGMENT = `
in vec2 p;
uniform sampler2D field;
uniform vec2 scale;
uniform vec3 ink, hand;
uniform float open;
out vec4 color;
void main() {
  vec4 box = ${INK_BOX};
  vec2 o = p - hand.xy;
  float all = open > 0. ? pow(open, mix(.75, 1.9, clamp(abs(o.x) / 330., 0., 1.))) : 0.;
  float undone = max(all, hand.z * exp(-dot(o, o) / 5200.) * .5);
  float d = texture(field, (p - box.xy) / box.zw).r + undone * undone * 26.;
  float a = clamp(.5 - d * scale.x, 0., 1.);
  color = vec4(ink * a, a);
}`;

export const DOT_VERTEX = `
layout(location = 0) in vec4 now;
layout(location = 1) in vec4 own;
uniform float gone, copy, spread;
uniform vec3 ink, tip, soft;
out float r;
out vec3 dye;
${PLACE}${CALM}
void main() {
  bool text = own.w > .5;
  float on = text ? copy : smoothstep(0., .12, now.z), melt = smoothstep(0., .25, gone - .3 - .45 * own.x);
  r = own.z * (1. + .25 * spread) * (1. - melt) * scale.x * on * calm(now.xy);
  gl_Position = r < .12 ? vec4(2., 2., 0., 1.) : place(now.xy);
  gl_PointSize = 2. * r + 2.;
  dye = text ? soft : mix(ink, tip, step(.78, own.y) * now.z);
}`;

export const DOT_FRAGMENT = `
in float r;
in vec3 dye;
out vec4 color;
void main() {
  float a = clamp(r + .5 - length(gl_PointCoord - .5) * (2. * r + 2.), 0., 1.) * min(1., r * 1.6);
  color = vec4(dye * a, a);
}`;
