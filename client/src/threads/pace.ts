import { smooth } from './math.ts';

// seconds
const CREEP = 4;
const MELT = 9.5;

type Hand = { x: number; y: number; vx: number; vy: number; near: number };

export type Aim = { x: number; y: number; near: number; reach: number; inside: boolean };

const ease = (dt: number, rate: number): number => 1 - Math.exp(-dt * rate);

export class Pace {
  readonly hand: Hand = { x: 0, y: 0, vx: 0, vy: 0, near: 0 };
  clock = 0;
  open = 0;
  reach = 0;
  gone = 0;
  grip = 0;
  growing = false;
  #hold = 0;

  get spread(): number {
    return smooth(0, 1, this.reach);
  }

  get charge(): number {
    return smooth(0.35, 0.95, this.open) * (1 - smooth(0.6, 0.92, this.gone));
  }

  start({ x, y }: Aim): void {
    Object.assign(this.hand, { x, y, vx: 0, vy: 0, near: 0 });
    this.open = 0;
    this.reach = 0;
    this.gone = 0;
    this.grip = 0;
    this.growing = false;
    this.#hold = 0;
  }

  step(dt: number, aim: Aim): boolean {
    const goal = aim.inside ? 1 : aim.reach;
    this.clock += dt;
    this.open += (goal - this.open) * ease(dt, goal > this.open ? 5 : 3.1);
    this.#follow(dt, aim);
    this.growing = this.open > 0.55 && aim.inside;
    this.#hold = this.growing ? this.#hold + dt : 0;
    this.reach = this.growing
      ? Math.min(1, this.reach + dt / CREEP)
      : this.reach * Math.exp(-dt * 3.4);
    if (this.#hold > CREEP * 0.55) {
      this.gone = Math.min(1, this.gone + dt / MELT);
    } else {
      const left = this.gone * Math.exp(-dt * 5);
      this.gone = left < 0.002 ? 0 : left;
    }
    const firm = this.growing ? smooth(0.06, 0.55, this.open) : this.open;
    this.grip += (firm - this.grip) * ease(dt, 22);
    return goal > 0 || aim.near > 0.004 || this.open > 0.0015 || this.hand.near > 0.004;
  }

  #follow(dt: number, aim: Aim): void {
    const { hand } = this;
    const x = hand.x + (aim.x - hand.x) * ease(dt, 22);
    const y = hand.y + (aim.y - hand.y) * ease(dt, 22);
    hand.vx += ((x - hand.x) / dt - hand.vx) * ease(dt, 9);
    hand.vy += ((y - hand.y) / dt - hand.vy) * ease(dt, 9);
    hand.x = x;
    hand.y = y;
    hand.near += (aim.near - hand.near) * ease(dt, aim.near > hand.near ? 11 : 3.5);
  }
}
