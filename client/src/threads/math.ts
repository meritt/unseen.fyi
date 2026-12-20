export type Box = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

// centre and half sizes
export type Spot = Box;

// lengths are in logo units: the logo spans 464.303 by 100
export type Ground = {
  readonly area: Box;
  readonly button: Spot;
  readonly quiet: readonly Spot[];
};

export const GRID = { w: 120, h: 68 } as const;
export const CELLS = GRID.w * GRID.h;

export const clamp = (value: number, low = 0, high = 1): number =>
  Math.min(high, Math.max(low, value));

export const smooth = (from: number, to: number, value: number): number => {
  const t = clamp((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};

export const bell = (): number => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;

export const add = (list: Float32Array, index: number, value: number): void => {
  list[index] = (list[index] ?? 0) + value;
};

export const covers = (spot: Spot, x: number, y: number, margin: number): boolean =>
  Math.abs(x - spot.x) < spot.w + margin && Math.abs(y - spot.y) < spot.h + margin;

const LATTICE = 64;
const ORIGIN = 4096.5;

export type Haze = (x: number, y: number) => number;

export const haze = (size: number): Haze => {
  const lattice = Float32Array.from({ length: LATTICE * LATTICE }, () => Math.random() * 2 - 1);
  const at = (i: number, j: number): number =>
    lattice[(j % LATTICE) * LATTICE + (i % LATTICE)] ?? 0;
  return (x, y) => {
    const u = x / size + ORIGIN;
    const v = y / size + ORIGIN;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fx = smooth(0, 1, u - i);
    const fy = smooth(0, 1, v - j);
    const upper = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
    const lower = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
    return upper * (1 - fy) + lower * fy;
  };
};
