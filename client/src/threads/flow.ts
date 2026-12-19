import { add, CELLS, clamp, GRID, type Ground, haze, smooth } from './math.ts';
import type { Pace } from './pace.ts';
import type { Node, Tree } from './tree.ts';

const REACH = 2.2;
const BARE = 0.004;

export class Flow {
  readonly current = new Float32Array(CELLS * 2);
  readonly due = new Float32Array(CELLS);
  crowd = new Float32Array(CELLS);
  readonly #limbs = new Float32Array(CELLS * 2);
  readonly #early = new Float32Array(CELLS * 2);
  readonly #power = new Float32Array(CELLS);
  readonly #letters = new Float32Array(CELLS);

  plant(ground: Ground, tree: Tree): void {
    this.#limbs.fill(0);
    this.due.fill(0);
    const mass = new Float32Array(CELLS);
    for (const node of tree.nodes) {
      this.#splat(ground, node, tree.pitch * (1.3 + 2.4 * node.w), mass);
    }
    this.crowd = mass;
    this.#spread(this.#settle(mass));
    for (let pass = 0; pass < 3; pass += 1) {
      this.#blur();
    }
    this.#fray(ground);
  }

  cell(ground: Ground, x: number, y: number): number {
    const { area } = ground;
    const column = clamp(Math.floor(((x - area.x) / area.w) * GRID.w), 0, GRID.w - 1);
    const row = clamp(Math.floor(((y - area.y) / area.h) * GRID.h), 0, GRID.h - 1);
    return row * GRID.w + column;
  }

  #splat({ area }: Ground, node: Node, radius: number, mass: Float32Array): void {
    const cw = area.w / GRID.w;
    const ch = area.h / GRID.h;
    const cx = (node.x - area.x) / cw - 0.5;
    const cy = (node.y - area.y) / ch - 0.5;
    const mx = (radius * REACH) / cw;
    const my = (radius * REACH) / ch;
    const right = Math.min(GRID.w - 1, cx + mx);
    const bottom = Math.min(GRID.h - 1, cy + my);
    for (let row = Math.max(0, Math.ceil(cy - my)); row <= bottom; row += 1) {
      for (let column = Math.max(0, Math.ceil(cx - mx)); column <= right; column += 1) {
        const far = Math.hypot((column - cx) * cw, (row - cy) * ch) / (radius * REACH);
        const weight = Math.max(0, 1 - far * far) ** 3 * (0.12 + node.w);
        const i = row * GRID.w + column;
        add(this.#limbs, i * 2, node.u * weight);
        add(this.#limbs, i * 2 + 1, node.v * weight);
        add(this.due, i, node.t * weight);
        add(mass, i, weight);
      }
    }
  }

  #direct(i: number, u: number, v: number): void {
    const length = Math.hypot(u, v);
    const scale = length > 0 ? 1 / length : 0;
    this.#limbs[i * 2] = u * scale;
    this.#limbs[i * 2 + 1] = v * scale;
  }

  #settle(mass: Float32Array): Set<number> {
    const bare = new Set<number>();
    for (const [i, weight] of mass.entries()) {
      if (weight > BARE) {
        this.due[i] = (this.due[i] ?? 0) / weight;
        this.#direct(i, this.#limbs[i * 2] ?? 0, this.#limbs[i * 2 + 1] ?? 0);
      } else {
        this.due[i] = 0;
        bare.add(i);
      }
    }
    return bare;
  }

  #spread(bare: Set<number>): void {
    while (bare.size > 0 && bare.size < CELLS) {
      const ring: Array<readonly [i: number, u: number, v: number, due: number]> = [];
      for (const i of bare) {
        const column = i % GRID.w;
        let many = 0;
        let u = 0;
        let v = 0;
        let due = 0;
        for (const near of [
          column > 0 ? i - 1 : -1,
          column < GRID.w - 1 ? i + 1 : -1,
          i - GRID.w,
          i + GRID.w,
        ]) {
          if (near >= 0 && near < CELLS && !bare.has(near)) {
            many += 1;
            u += this.#limbs[near * 2] ?? 0;
            v += this.#limbs[near * 2 + 1] ?? 0;
            due += this.due[near] ?? 0;
          }
        }
        if (many > 0) {
          ring.push([i, u, v, due / many + 0.02]);
        }
      }
      for (const [i, u, v, due] of ring) {
        this.#direct(i, u, v);
        this.due[i] = due;
        bare.delete(i);
      }
    }
  }

  #blur(): void {
    const old = new Float32Array(this.#limbs);
    const line = GRID.w * 2;
    for (let row = 1; row < GRID.h - 1; row += 1) {
      for (let i = row * line + 2; i < (row + 1) * line - 2; i += 1) {
        const around =
          (old[i - 2] ?? 0) + (old[i + 2] ?? 0) + (old[i - line] ?? 0) + (old[i + line] ?? 0);
        this.#limbs[i] = (old[i] ?? 0) * 0.4 + around * 0.15;
      }
    }
  }

  #fray({ area }: Ground): void {
    const across = haze(95);
    const along = haze(80);
    const fine = haze(38);
    const gust = haze(120);
    for (let i = 0; i < CELLS; i += 1) {
      const x = area.x + (((i % GRID.w) + 0.5) / GRID.w) * area.w;
      const y = area.y + ((Math.floor(i / GRID.w) + 0.5) / GRID.h) * area.h;
      const push = gust(x, y);
      const u = (x - clamp(x, 30, 434)) / 60 + 1.15 * across(x, y) + 0.5 * fine(x, y);
      const v = (y - 50 - 45 * push) / 60 + 1.15 * along(x, y) + 0.5 * fine(y, x);
      const length = Math.max(0.75, Math.hypot(u, v));
      this.#early[i * 2] = u / length;
      this.#early[i * 2 + 1] = v / length;
      this.#power[i] = 1 + 0.55 * push;
      const away = Math.hypot(x - clamp(x, 0, 464), y - clamp(y, 10, 90));
      this.#letters[i] = 1 - smooth(50, 190, away);
    }
  }

  run({ area }: Ground, { hand, clock, reach }: Pace): void {
    const pull = hand.near * 1.1;
    const speed = Math.hypot(hand.vx, hand.vy);
    const drag = speed > 0 ? (Math.min(1, 900 / speed) / 360) * 1.6 : 0;
    for (let i = 0; i < CELLS; i += 1) {
      const x = area.x + (((i % GRID.w) + 0.5) / GRID.w) * area.w;
      const y = area.y + ((Math.floor(i / GRID.w) + 0.5) / GRID.h) * area.h;
      const letters = this.#letters[i] ?? 0;
      const due = this.due[i] ?? 0;
      const power = this.#power[i] ?? 1;
      const grown = letters > 0 ? 1 - letters * (1 - smooth(due, due + 0.16, reach)) : 1;
      const sway =
        (0.34 - 0.2 * grown) * Math.cos(x * 0.0093 + y * 0.0061 + clock * 0.8 + 5 * power) +
        0.1 * Math.cos(y * 0.019 - x * 0.013 - clock * 0.55 + 9 * power);
      const straight = 1 - (sway * sway) / 2;
      const force = power * (0.72 + 0.43 * grown);
      const u = (this.#early[i * 2] ?? 0) * (1 - grown) + (this.#limbs[i * 2] ?? 0) * grown;
      const v = (this.#early[i * 2 + 1] ?? 0) * (1 - grown) + (this.#limbs[i * 2 + 1] ?? 0) * grown;
      const dx = x - hand.x;
      const dy = y - hand.y;
      const far = dx * dx + dy * dy;
      const touch = far < 26_000 ? Math.exp(-far / 3600) : 0;
      this.current[i * 2] =
        (u * straight - v * sway) * force + touch * ((-dy / 34) * pull + hand.vx * drag);
      this.current[i * 2 + 1] =
        (u * sway + v * straight) * force + touch * ((dx / 34) * pull + hand.vy * drag);
    }
  }
}
