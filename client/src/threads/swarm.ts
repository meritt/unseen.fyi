import type { Flow } from './flow.ts';
import { distanceAt, type Dot, type Ink } from './ink.ts';
import { clamp, type Ground, smooth } from './math.ts';
import type { Pace } from './pace.ts';
import { Seats } from './seats.ts';
import type { Tree } from './tree.ts';

export const MOST = 8000;
export const LEAST = 2500;
const TEXT_MOST = 1500;
const ALL = MOST + TEXT_MOST;

type Scene = {
  readonly dt: number;
  readonly pace: Pace;
  readonly ground: Ground;
  readonly flow: Flow;
};

type Move = {
  readonly i: number;
  readonly dt: number;
  readonly a: number;
  readonly b: number;
  x: number;
  y: number;
  loose: number;
  size: number;
};

export class Swarm {
  // x, y, length 0..1, erosion 0..1
  readonly now = new Float32Array(ALL * 4);
  // two random traits, dot radius, limb width 0..0.49, or 1 for the tagline
  readonly own = new Float32Array(ALL * 4);
  readonly #home = new Float32Array(ALL * 2);
  readonly #seat = new Float32Array(ALL * 2);
  readonly #birth = new Float32Array(ALL);
  readonly #fade = new Float32Array(ALL);
  readonly #age = new Float32Array(ALL);
  count = MOST;
  text = 0;

  constructor(ink: Ink) {
    for (let i = 0; i < MOST;) {
      const x = Math.random() * 466;
      const y = Math.random() * 100;
      const depth = -distanceAt(ink, x, y);
      if (depth >= 0.2) {
        const radius = Math.min(0.5 + 2.6 * Math.random() ** 3, 0.15 + depth);
        this.#home.set([x, y], i * 2);
        this.own.set([Math.random(), Math.random(), i % 5 < 2 ? radius : 0, 0], i * 4);
        i += 1;
      }
    }
    for (let i = MOST; i < ALL; i += 1) {
      this.own.set([Math.random(), Math.random(), 0, 1], i * 4);
    }
  }

  setText(dots: readonly Dot[], radius: number): void {
    const before = this.text;
    this.text = Math.min(TEXT_MOST, dots.length);
    for (let i = 0; i < this.text; i += 1) {
      const { x, y } = dots[Math.floor((i * dots.length) / this.text)] ?? { x: 0, y: 0 };
      const at = MOST + i;
      this.#home.set([x, y], at * 2);
      this.own[at * 4 + 2] = radius;
      if (before === 0) {
        this.now.set([x, y, 0, 0], at * 4);
      } else if (i >= before) {
        const twin = (MOST + (i % before)) * 4;
        this.now.copyWithin(at * 4, twin, twin + 4);
      }
    }
  }

  plant(ground: Ground, tree: Tree, flow: Flow): void {
    const seats = new Seats(ground, tree, flow);
    this.#age.fill(0);
    for (let i = 0; i < ALL; i += 1) {
      const { x, y, width, birth } = seats.take();
      this.#seat.set([x, y], i * 2);
      this.#birth[i] = birth * 0.97;
      this.#fade[i] = clamp(
        0.3 * (this.own[i * 4 + 1] ?? 0) + 0.26 * (1 + seats.patch(x, y)) + 0.3 * (1 - birth),
      );
      if (i < MOST) {
        this.own[i * 4 + 3] = Math.min(0.49, 0.49 * width);
      }
    }
  }

  settle(): void {
    this.#age.fill(0);
    for (let i = 0; i < ALL; i += 1) {
      this.now.set([this.#home[i * 2] ?? 0, this.#home[i * 2 + 1] ?? 0, 0, 0], i * 4);
    }
  }

  step(scene: Scene): void {
    for (let i = 0; i < this.count; i += 1) {
      this.#move(i, scene);
    }
    for (let i = MOST; i < MOST + this.text; i += 1) {
      this.#move(i, scene);
    }
  }

  #move(i: number, { dt, pace, ground, flow }: Scene): void {
    const move = this.#take(i, dt, pace);
    const cell = flow.cell(ground, move.x, move.y) * 2;
    const u = flow.current[cell] ?? 0;
    const v = flow.current[cell + 1] ?? 0;
    if ((this.#age[i] ?? 0) > 0) {
      this.#sit(move, u, v);
    } else {
      this.#drift(move, u, v, pace);
    }
    this.#store(move, pace.gone);
  }

  #take(i: number, dt: number, { grip, growing, reach }: Pace): Move {
    const at = i * 4;
    const sprouts = this.#age[i] === 0 && growing && reach >= (this.#birth[i] ?? 0);
    if (sprouts) {
      this.#age[i] = Number.EPSILON;
    }
    const [from, place] = sprouts ? [this.#seat, i * 2] : [this.now, at];
    return {
      i,
      dt,
      a: this.own[at] ?? 0,
      b: this.own[at + 1] ?? 0,
      x: from[place] ?? 0,
      y: from[place + 1] ?? 0,
      loose: grip,
      size: 1,
    };
  }

  #store({ i, dt, x, y, loose, size }: Move, gone: number): void {
    const at = i * 4;
    const back = 1 - Math.exp(-dt * (i < MOST ? 15 : 26) * (1 - loose) ** 2);
    this.now[at] = x + ((this.#home[i * 2] ?? 0) - x) * back;
    this.now[at + 1] = y + ((this.#home[i * 2 + 1] ?? 0) - y) * back;
    this.now[at + 2] = loose * size;
    this.now[at + 3] = gone > 0 ? smooth(0, 1, (gone - 0.62 * (this.#fade[i] ?? 0)) * 2.8) : 0;
  }

  #sit(move: Move, u: number, v: number): void {
    const { i, dt, a, b, loose } = move;
    const age = (this.#age[i] ?? 0) + dt;
    this.#age[i] = loose < 0.02 ? 0 : age;
    const dx = (this.#seat[i * 2] ?? 0) - move.x;
    const dy = (this.#seat[i * 2 + 1] ?? 0) - move.y;
    const pull = Math.min(0.9, (120 + 260 * b) / (Math.hypot(dx, dy) + 1));
    move.size = smooth(0, 0.35 + (34 + 210 * a ** 3 + 60 * b) / 170, age);
    move.x += (u * 4 + dx * pull) * loose * dt;
    move.y += (v * 4 + dy * pull) * loose * dt;
  }

  #drift(move: Move, u: number, v: number, { hand, open, growing, reach }: Pace): void {
    const { i, dt, a, b, x, y } = move;
    const dx = (this.#home[i * 2] ?? 0) - hand.x;
    const dy = (this.#home[i * 2 + 1] ?? 0) - hand.y;
    const far = clamp(Math.abs(dx) / 330 + (a - 0.5) * 0.25);
    const touched = hand.near * Math.exp(-(dx * dx + dy * dy) / 5200) * 0.5;
    move.loose = Math.min(1, Math.max(open ** (0.75 + 1.15 * far), touched));
    if (growing) {
      const leaves = Math.min(this.#birth[i] ?? 0, 0.22 + 0.34 * b);
      move.size = clamp((leaves - reach) * 8 + 0.1);
    }
    const vx = u * 46 + (((a * 17.3) % 1) - 0.5) * 110 + (clamp(x, -50, 514) - x) * 2.5;
    const vy = v * 46 + (((b * 13.7 + a * 5.3) % 1) - 0.5) * 110 + (clamp(y, -80, 150) - y) * 2.5;
    move.x += vx * move.loose * dt;
    move.y += vy * move.loose * dt;
  }
}
