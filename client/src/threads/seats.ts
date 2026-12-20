import type { Flow } from './flow.ts';
import { bell, covers, type Ground, type Haze, haze } from './math.ts';
import type { Node, Tree } from './tree.ts';

type Seat = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly birth: number;
};

const LOOSE = 0.15;
const TRIES = 6;

export class Seats {
  readonly #ground: Ground;
  readonly #tree: Tree;
  readonly #flow: Flow;
  readonly #sums: Float64Array;
  readonly #total: number;
  readonly patch: Haze = haze(170);

  constructor(ground: Ground, tree: Tree, flow: Flow) {
    this.#ground = ground;
    this.#tree = tree;
    this.#flow = flow;
    this.#sums = new Float64Array(tree.nodes.length);
    let total = 0;
    for (const [i, { w, t }] of tree.nodes.entries()) {
      total += 0.04 + w ** 1.35 * (1 + 2.2 * Math.exp(-t * 7));
      this.#sums[i] = total;
    }
    this.#total = total;
  }

  take(): Seat {
    let seat = this.#pick();
    for (let i = 1; i < TRIES && this.#onText(seat); i += 1) {
      seat = this.#pick();
    }
    return seat;
  }

  #pick(): Seat {
    return Math.random() < LOOSE ? this.#loose() : this.#onLimb();
  }

  #onText({ x, y }: Seat): boolean {
    return this.#ground.quiet.some((spot) => covers(spot, x, y, 10));
  }

  #node(): Node | undefined {
    const at = Math.random() * this.#total;
    let low = 0;
    let high = this.#sums.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((this.#sums[middle] ?? 0) < at) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return this.#tree.nodes[low];
  }

  #onLimb(): Seat {
    const node = this.#node();
    if (node === undefined) {
      return this.#loose();
    }
    const { pitch } = this.#tree;
    const astray = Math.random() < 0.1 ? 2.8 : 1;
    const side = bell() * pitch * (0.5 + 2.5 * node.w) * astray;
    const along = (Math.random() - 0.5 - (node.t < 0.03 ? 1.2 : 0)) * pitch * 2;
    return {
      x: node.x - node.v * side + node.u * along,
      y: node.y + node.u * side + node.v * along,
      width: node.w,
      birth: node.t + 0.05 * Math.random(),
    };
  }

  #spot(): readonly [x: number, y: number] {
    const { area, button } = this.#ground;
    if (Math.random() < 0.5) {
      return [area.x + Math.random() * area.w, area.y + Math.random() * area.h];
    }
    const way = Math.random() * 2 * Math.PI;
    const far = Math.random() ** 1.5 * 46 * this.#tree.pitch - 12;
    return [
      button.x + Math.cos(way) * (button.w + far),
      button.y + Math.sin(way) * (button.h + far),
    ];
  }

  #loose(): Seat {
    const { area, button } = this.#ground;
    let best = Number.POSITIVE_INFINITY;
    let seat: Seat = { x: button.x, y: button.y, width: 0, birth: 0 };
    for (let i = 0; i < 4; i += 1) {
      const [x, y] = this.#spot();
      const outside = x < area.x || x > area.x + area.w || y < area.y || y > area.y + area.h;
      const cell = this.#flow.cell(this.#ground, x, y);
      const crowd = Math.min(1.2, this.#flow.crowd[cell] ?? 0);
      const score = crowd + Math.random() * 0.7 + 0.3 * this.patch(x, y);
      if (!outside && score < best) {
        best = score;
        seat = {
          x,
          y,
          width: 0.3 * Math.random() ** 2,
          birth: Math.min(1, (this.#flow.due[cell] ?? 0) + 0.14 * Math.random()),
        };
      }
    }
    return seat;
  }
}
