import { smooth, type Spot } from './math.ts';
import type { Pace } from './pace.ts';
import type { Swarm } from './swarm.ts';

const STRIKES = 14;
const FORKS = 3;

type Strike = { readonly i: number; readonly seed: number; readonly life: number; age: number };

export class Strikes {
  readonly #swarm: Swarm;
  #list: Strike[] = [];
  // x, y, the two traits of the thread, seed, progress, strength, fork
  readonly data = new Float32Array(STRIKES * FORKS * 8);

  constructor(swarm: Swarm) {
    this.#swarm = swarm;
  }

  get count(): number {
    return this.#list.length * FORKS;
  }

  clear(): void {
    this.#list = [];
  }

  step(dt: number, { charge, spread }: Pace, button: Spot): void {
    for (const strike of this.#list) {
      strike.age += dt;
    }
    this.#list = this.#list.filter(({ age, life }) => age <= life);
    const room = this.#list.length < 3 + (STRIKES - 3) * spread;
    if (room && Math.random() < charge * (3.5 + 13 * spread) * dt) {
      this.#add(1 + Math.round(4 * spread), button);
    }
    this.#write();
  }

  #away(i: number, x: number, y: number): number {
    const { now } = this.#swarm;
    return Math.hypot((now[i * 4] ?? 0) - x, (now[i * 4 + 1] ?? 0) - y);
  }

  #add(draws: number, button: Spot): void {
    const { now, count } = this.#swarm;
    let best = 0;
    let away = Number.POSITIVE_INFINITY;
    for (let draw = 0; draw < draws; draw += 1) {
      const i = Math.floor(Math.random() * count);
      const far = this.#away(i, button.x, button.y);
      if (far < away) {
        best = i;
        away = far;
      }
    }
    const grown = (now[best * 4 + 2] ?? 0) > 0.5 && (now[best * 4 + 3] ?? 1) < 0.6;
    const apart = this.#list.every(
      ({ i }) => this.#away(i, now[best * 4] ?? 0, now[best * 4 + 1] ?? 0) > 90,
    );
    if (grown && apart) {
      const life = 0.32 + 0.42 * Math.random();
      this.#list.push({ i: best, seed: Math.random() * 90, life, age: 0 });
    }
  }

  #write(): void {
    const { now, own } = this.#swarm;
    for (const [k, { i, seed, life, age }] of this.#list.entries()) {
      const at = i * 4;
      const past = age / life;
      const progress = Math.min(1, age / 0.09) + smooth(0.45, 1, past) * 1.8;
      const from = [now[at] ?? 0, now[at + 1] ?? 0, own[at] ?? 0, own[at + 1] ?? 0];
      for (let fork = 0; fork < FORKS; fork += 1) {
        const kind = [seed, progress, 1 - smooth(0.7, 1, past), fork];
        this.data.set([...from, ...kind], (k * FORKS + fork) * 8);
      }
    }
  }
}
