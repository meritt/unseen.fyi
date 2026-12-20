import type { Flow } from './flow.ts';
import type { Ink } from './ink.ts';
import { GRID, type Ground, smooth } from './math.ts';
import type { Pace } from './pace.ts';
import { Program } from './program.ts';
import {
  BODY_FRAGMENT,
  BODY_VERTEX,
  BOLT_FRAGMENT,
  BOLT_VERTEX,
  DOT_FRAGMENT,
  DOT_VERTEX,
  KINKS,
  SEGMENTS,
  THREAD_FRAGMENT,
  THREAD_VERTEX,
} from './shaders.ts';
import type { Strikes } from './strikes.ts';
import { MOST, type Swarm } from './swarm.ts';

type Rgb = readonly [red: number, green: number, blue: number];

export type Palette = {
  readonly ink: Rgb;
  readonly tip: Rgb;
  readonly soft: Rgb;
  readonly hues: readonly Rgb[];
};

const FIELD_UNIT = 0;
const CURRENT_UNIT = 1;

export class Painter {
  readonly #gl: WebGL2RenderingContext;
  readonly #swarm: Swarm;
  readonly #strikes: Strikes;
  readonly #thread: Program;
  readonly #bolt: Program;
  readonly #body: Program;
  readonly #dot: Program;
  readonly #nowBuffer: WebGLBuffer;
  readonly #ownBuffer: WebGLBuffer;
  readonly #boltBuffer: WebGLBuffer;
  readonly #boltArray: WebGLVertexArrayObject;

  constructor(gl: WebGL2RenderingContext, ink: Ink, swarm: Swarm, strikes: Strikes) {
    this.#gl = gl;
    this.#swarm = swarm;
    this.#strikes = strikes;
    this.#thread = new Program(gl, THREAD_VERTEX, THREAD_FRAGMENT);
    this.#bolt = new Program(gl, BOLT_VERTEX, BOLT_FRAGMENT);
    this.#body = new Program(gl, BODY_VERTEX, BODY_FRAGMENT);
    this.#dot = new Program(gl, DOT_VERTEX, DOT_FRAGMENT);
    this.#texture(FIELD_UNIT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, ink.w, ink.h, 0, gl.RED, gl.FLOAT, ink.distance);
    this.#texture(CURRENT_UNIT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, GRID.w, GRID.h, 0, gl.RG, gl.FLOAT, null);
    this.#nowBuffer = this.#attribute(0, swarm.now);
    this.#ownBuffer = this.#attribute(1, swarm.own);
    this.#boltArray = gl.createVertexArray();
    this.#boltBuffer = gl.createBuffer();
    this.#layBolts(strikes.data);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const program of [this.#thread, this.#bolt, this.#body, this.#dot]) {
      program.check();
    }
  }

  resize(w: number, h: number): void {
    const { canvas } = this.#gl;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      this.#gl.viewport(0, 0, w, h);
    }
  }

  loadTraits(): void {
    const gl = this.#gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#ownBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.#swarm.own);
  }

  clear(): void {
    this.#gl.clear(this.#gl.COLOR_BUFFER_BIT);
  }

  // reading a pixel back is the only call that waits for the GPU
  finish(): void {
    const gl = this.#gl;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  draw(ground: Ground, pace: Pace, palette: Palette, flow: Flow): void {
    const gl = this.#gl;
    this.#load(flow);
    this.clear();
    for (const program of [this.#thread, this.#bolt, this.#body, this.#dot]) {
      this.#prepare(program, ground, pace, palette);
    }
    const { count, text } = this.#swarm;
    this.#thread.use();
    this.#thread.set('charge', pace.charge);
    this.#share(1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2, count);
    this.#share(0);
    this.#body.use();
    this.#body.set('open', pace.open);
    this.#body.set('hand', pace.hand.x, pace.hand.y, pace.hand.near);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.#dot.use();
    this.#dot.set('gone', pace.gone);
    this.#dot.set('copy', smooth(0.04, 0.16, pace.open));
    this.#dot.set('soft', ...palette.soft);
    gl.drawArrays(gl.POINTS, 0, count);
    this.#drawBolts();
    this.#dot.use();
    gl.drawArrays(gl.POINTS, MOST, text);
  }

  #load(flow: Flow): void {
    const gl = this.#gl;
    const { now, count, text } = this.#swarm;
    gl.activeTexture(gl.TEXTURE0 + CURRENT_UNIT);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID.w, GRID.h, gl.RG, gl.FLOAT, flow.current);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#nowBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, now, 0, count * 4);
    gl.bufferSubData(gl.ARRAY_BUFFER, MOST * 16, now, MOST * 4, text * 4);
  }

  #prepare(program: Program, { area, quiet }: Ground, pace: Pace, palette: Palette): void {
    program.use();
    program.set('scale', this.#gl.canvas.width / area.w, 0);
    program.set('area', area.x, area.y, area.w, area.h);
    program.set('ink', ...palette.ink);
    program.set('tip', ...palette.tip);
    program.set('spread', pace.spread);
    program.set('clock', pace.clock);
    program.sampler('field', FIELD_UNIT);
    program.sampler('current', CURRENT_UNIT);
    for (const [i, { x, y, w, h }] of quiet.entries()) {
      program.set(`quiet[${String(i)}]`, x, y, w, h);
    }
    for (const [i, hue] of palette.hues.entries()) {
      program.set(`hues[${String(i)}]`, ...hue);
    }
  }

  #drawBolts(): void {
    const gl = this.#gl;
    const { count, data } = this.#strikes;
    if (count === 0) {
      return;
    }
    gl.bindVertexArray(this.#boltArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#boltBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * 8);
    this.#bolt.use();
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (KINKS + 1) * 2, count);
    gl.bindVertexArray(null);
  }

  #share(divisor: 0 | 1): void {
    this.#gl.vertexAttribDivisor(0, divisor);
    this.#gl.vertexAttribDivisor(1, divisor);
  }

  #attribute(place: number, data: Float32Array<ArrayBuffer>): WebGLBuffer {
    const gl = this.#gl;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 4, gl.FLOAT, false, 0, 0);
    return buffer;
  }

  #layBolts(data: Float32Array<ArrayBuffer>): void {
    const gl = this.#gl;
    gl.bindVertexArray(this.#boltArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#boltBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    for (const place of [0, 1]) {
      gl.enableVertexAttribArray(place);
      gl.vertexAttribPointer(place, 4, gl.FLOAT, false, 32, place * 16);
      gl.vertexAttribDivisor(place, 1);
    }
    gl.bindVertexArray(null);
  }

  #texture(unit: number): void {
    const gl = this.#gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
}
