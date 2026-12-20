import { bell, clamp, covers, type Ground } from './math.ts';

// place, unit direction, width 0..1, arrival time 0..1
export type Node = {
  readonly x: number;
  readonly y: number;
  readonly u: number;
  readonly v: number;
  readonly w: number;
  readonly t: number;
};

export type Tree = { readonly nodes: readonly Node[]; readonly pitch: number };

type Tip = {
  x: number;
  y: number;
  way: number;
  bend: number;
  width: number;
  time: number;
  readonly speed: number;
  readonly trail: Array<readonly [x: number, y: number, weight: number]>;
};

const MAX_NODES = 4200;
const MAX_TIPS = 120;
const TRAIL = 7;

class Growth {
  readonly #ground: Ground;
  readonly #slim: number;
  readonly #cell: number;
  readonly #columns: number;
  readonly #crowd: Float32Array;
  readonly #tips: Tip[] = [];
  readonly pitch: number;
  readonly nodes: Node[] = [];

  constructor(ground: Ground) {
    const { area, button } = ground;
    this.#ground = ground;
    this.#slim = Math.min(1, area.w / area.h);
    this.pitch =
      Math.hypot(
        Math.max(button.x - area.x, area.x + area.w - button.x),
        Math.max(button.y - area.y, area.y + area.h - button.y),
      ) / 95;
    this.#cell = this.pitch * 2;
    this.#columns = Math.ceil(area.w / this.#cell) + 1;
    this.#crowd = new Float32Array(this.#columns * (Math.ceil(area.h / this.#cell) + 1));
  }

  run(): void {
    this.#sprout();
    while (this.#tips.length > 0 && this.nodes.length < MAX_NODES) {
      const index = this.#earliest();
      const tip = this.#tips[index];
      if (tip === undefined) {
        return;
      }
      this.#advance(tip);
      this.#fork(tip);
      const withers = Math.random() < 0.014 * (1 - tip.width) ** 2;
      if (withers || tip.width < 0.04 || !this.#within(tip.x, tip.y, this.pitch * 4)) {
        this.#tips.splice(index, 1);
      }
    }
  }

  #sprout(): void {
    const { button } = this.#ground;
    const many = 8 + Math.floor(Math.random() * 5);
    const turn = Math.random() * 2 * Math.PI;
    for (let i = 0; i < many; i += 1) {
      const way = turn + ((i + Math.random() * 0.95) / many) * 2 * Math.PI;
      this.#tips.push({
        x: button.x + Math.cos(way) * button.w * (0.45 + 0.4 * this.#slim),
        y: button.y + Math.sin(way) * button.h * 0.5,
        way: Math.atan2(Math.sin(way) * 1.35, Math.cos(way) * this.#slim) + bell() * 0.5,
        bend: 0,
        width: 0.4 + 0.6 * Math.random(),
        time: Math.random() * 4,
        speed: 0.65 + 0.9 * Math.random(),
        trail: [],
      });
    }
  }

  #earliest(): number {
    let best = 0;
    let time = Number.POSITIVE_INFINITY;
    for (const [index, tip] of this.#tips.entries()) {
      if (tip.time < time) {
        best = index;
        ({ time } = tip);
      }
    }
    return best;
  }

  #advance(tip: Tip): void {
    const { button } = this.#ground;
    const out = Math.atan2(tip.y - button.y, (tip.x - button.x) * this.#slim);
    const off = Math.atan2(Math.sin(out - tip.way), Math.cos(out - tip.way));
    const turnBack = Math.sign(off) * Math.max(0, Math.abs(off) - 0.85) * 0.3;
    const avoid = clamp((this.#feel(tip, -0.7) - this.#feel(tip, 0.7)) * 0.22, -0.2, 0.2);
    const kink = Math.random() < 0.05 ? bell() * 1.5 : 0;
    tip.bend = tip.bend * 0.84 + bell() * 0.075;
    tip.way += tip.bend + off * 0.03 + turnBack + avoid + kink;
    const u = Math.cos(tip.way);
    const v = Math.sin(tip.way);
    tip.x += u * this.pitch;
    tip.y += v * this.pitch;
    tip.time += 1 / tip.speed;
    tip.width *= 0.981 + 0.012 * Math.random();
    this.nodes.push({ x: tip.x, y: tip.y, u, v, w: tip.width, t: tip.time });
    this.#mark(tip);
  }

  // delayed, or a limb would steer away from itself
  #mark(tip: Tip): void {
    tip.trail.push([tip.x, tip.y, 0.25 + tip.width * 0.5]);
    if (tip.trail.length <= TRAIL) {
      return;
    }
    const passed = tip.trail.shift();
    if (passed !== undefined && this.#within(passed[0], passed[1], 0)) {
      const cell = this.#cellAt(passed[0], passed[1]);
      this.#crowd[cell] = (this.#crowd[cell] ?? 0) + passed[2];
    }
  }

  #fork(tip: Tip): void {
    const room = tip.width > 0.09 && this.#tips.length < MAX_TIPS;
    if (!room || Math.random() >= 0.05 + 0.045 * Math.random()) {
      return;
    }
    const side = Math.random() < 0.5 ? -1 : 1;
    this.#tips.push({
      x: tip.x,
      y: tip.y,
      way: tip.way + side * (0.3 + 0.85 * Math.random()),
      bend: 0,
      width: tip.width * (0.4 + 0.5 * Math.random()),
      time: tip.time + Math.random() * 5,
      speed: tip.speed * (0.65 + 0.6 * Math.random()),
      trail: [],
    });
    tip.way -= side * 0.3 * Math.random();
    tip.width *= 0.93;
  }

  #feel(tip: Tip, turn: number): number {
    const u = Math.cos(tip.way + turn) * this.pitch;
    const v = Math.sin(tip.way + turn) * this.pitch;
    return (
      this.#density(tip.x + u * 5, tip.y + v * 5) +
      this.#density(tip.x + u * 9, tip.y + v * 9) * 0.6
    );
  }

  #density(x: number, y: number): number {
    const taken = this.#within(x, y, 0)
      ? (this.#crowd[this.#cellAt(x, y)] ?? 0)
      : 1.3 - 0.9 * this.#slim;
    const text = this.#ground.quiet.some((spot) => covers(spot, x, y, this.pitch));
    return taken + (text ? 0.25 : 0);
  }

  #within(x: number, y: number, margin: number): boolean {
    const { area } = this.#ground;
    return (
      x > area.x - margin &&
      x < area.x + area.w + margin &&
      y > area.y - margin &&
      y < area.y + area.h + margin
    );
  }

  #cellAt(x: number, y: number): number {
    const { area } = this.#ground;
    return (
      Math.floor((y - area.y) / this.#cell) * this.#columns + Math.floor((x - area.x) / this.#cell)
    );
  }
}

export const grow = (ground: Ground): Tree => {
  const growth = new Growth(ground);
  growth.run();
  const times = growth.nodes.map((node) => node.t).toSorted((a, b) => a - b);
  const last = times[Math.floor(times.length * 0.93)] ?? 1;
  const nodes = growth.nodes.map((node) => ({ ...node, t: Math.min(1, node.t / last) ** 1.3 }));
  return { nodes, pitch: growth.pitch };
};
