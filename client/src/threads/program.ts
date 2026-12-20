export class Program {
  readonly #gl: WebGL2RenderingContext;
  readonly #program: WebGLProgram;
  readonly #places = new Map<string, WebGLUniformLocation | null>();

  constructor(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
    this.#gl = gl;
    this.#program = gl.createProgram();
    this.#attach(gl.VERTEX_SHADER, vertex);
    this.#attach(gl.FRAGMENT_SHADER, fragment);
    gl.linkProgram(this.#program);
  }

  #attach(type: GLenum, source: string): void {
    const shader = this.#gl.createShader(type);
    if (shader !== null) {
      this.#gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
      this.#gl.compileShader(shader);
      this.#gl.attachShader(this.#program, shader);
    }
  }

  // call after every program is linked: the query blocks, and the driver compiles in parallel until then
  check(): void {
    const linked: unknown = this.#gl.getProgramParameter(this.#program, this.#gl.LINK_STATUS);
    if (linked !== true) {
      throw new Error(this.#gl.getProgramInfoLog(this.#program) ?? 'shader link failed');
    }
  }

  use(): void {
    this.#gl.useProgram(this.#program);
  }

  sampler(name: string, unit: number): void {
    this.#gl.uniform1i(this.#place(name), unit);
  }

  set(name: string, ...values: readonly number[]): void {
    const place = this.#place(name);
    if (values.length === 1) {
      this.#gl.uniform1fv(place, values);
    } else if (values.length === 2) {
      this.#gl.uniform2fv(place, values);
    } else if (values.length === 3) {
      this.#gl.uniform3fv(place, values);
    } else {
      this.#gl.uniform4fv(place, values);
    }
  }

  #place(name: string): WebGLUniformLocation | null {
    const known = this.#places.get(name);
    if (known !== undefined) {
      return known;
    }
    const place = this.#gl.getUniformLocation(this.#program, name);
    this.#places.set(name, place);
    return place;
  }
}
