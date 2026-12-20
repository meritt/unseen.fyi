import type { Box } from './math.ts';

// logo units, q is pixels per unit
export const INK = { x: -4, y: -4, w: 472, h: 108, q: 2 } as const;

const FAR = 1e12;

export type Ink = { readonly w: number; readonly h: number; readonly distance: Float32Array };

export type Dot = { readonly x: number; readonly y: number };

const outline = (shape: SVGGraphicsElement): Path2D => {
  if (shape instanceof SVGCircleElement) {
    const path = new Path2D();
    path.arc(shape.cx.baseVal.value, shape.cy.baseVal.value, shape.r.baseVal.value, 0, 2 * Math.PI);
    return path;
  }
  return new Path2D(shape.getAttribute('d') ?? '');
};

const rasterise = (logo: SVGSVGElement, w: number, h: number): Uint8ClampedArray | null => {
  const brush = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  const page = logo.getScreenCTM();
  if (brush === null || page === null) {
    return null;
  }
  const base = new DOMMatrix([INK.q, 0, 0, INK.q, -INK.x * INK.q, -INK.y * INK.q]).multiply(
    page.inverse(),
  );
  for (const shape of logo.querySelectorAll<SVGGraphicsElement>('path, circle')) {
    const place = shape.getScreenCTM();
    if (place !== null) {
      brush.setTransform(base.multiply(place));
      brush.fill(outline(shape));
    }
  }
  return brush.getImageData(0, 0, w, h).data;
};

type Line = { readonly start: number; readonly stride: number; readonly length: number };

type Desk = {
  readonly value: Float64Array;
  readonly apex: Uint32Array;
  readonly edge: Float64Array;
};

// squared distance transform, Felzenszwalb and Huttenlocher
const sweep = (
  grid: Float32Array,
  { value, apex, edge }: Desk,
  { start, stride, length }: Line,
): void => {
  for (let i = 0; i < length; i += 1) {
    value[i] = grid[start + i * stride] ?? 0;
  }
  apex[0] = 0;
  const meet = (i: number, r: number): number =>
    ((value[i] ?? 0) - (value[r] ?? 0) + i * i - r * r) / (i - r) / 2;
  edge[0] = -FAR;
  edge[1] = FAR;
  let top = 0;
  for (let i = 1; i < length; i += 1) {
    while (top > 0 && meet(i, apex[top] ?? 0) <= (edge[top] ?? 0)) {
      top -= 1;
    }
    const cross = meet(i, apex[top] ?? 0);
    top += 1;
    apex[top] = i;
    edge[top] = cross;
    edge[top + 1] = FAR;
  }
  top = 0;
  for (let i = 0; i < length; i += 1) {
    while ((edge[top + 1] ?? FAR) < i) {
      top += 1;
    }
    const r = apex[top] ?? 0;
    grid[start + i * stride] = (value[r] ?? 0) + (i - r) ** 2;
  }
};

const transform = (grid: Float32Array, w: number, h: number): void => {
  const most = Math.max(w, h);
  const desk = {
    value: new Float64Array(most),
    apex: new Uint32Array(most),
    edge: new Float64Array(most + 1),
  };
  for (let x = 0; x < w; x += 1) {
    sweep(grid, desk, { start: x, stride: w, length: h });
  }
  for (let y = 0; y < h; y += 1) {
    sweep(grid, desk, { start: y * w, stride: 1, length: w });
  }
};

// signed distance in logo units, negative inside the letters
export const traceLogo = (logo: SVGSVGElement): Ink | null => {
  const w = INK.w * INK.q;
  const h = INK.h * INK.q;
  const pixels = rasterise(logo, w, h);
  if (pixels === null) {
    return null;
  }
  const outer = new Float32Array(w * h);
  const inner = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const cover = (pixels[i * 4 + 3] ?? 0) / 255;
    outer[i] = cover === 0 ? FAR : Math.max(0, 0.5 - cover) ** 2;
    inner[i] = cover === 1 ? FAR : Math.max(0, cover - 0.5) ** 2;
  }
  transform(outer, w, h);
  transform(inner, w, h);
  const distance = outer.map((far, i) => (Math.sqrt(far) - Math.sqrt(inner[i] ?? 0)) / INK.q);
  return { w, h, distance };
};

export const distanceAt = ({ w, distance }: Ink, x: number, y: number): number =>
  distance[Math.round((y - INK.y) * INK.q) * w + Math.round((x - INK.x) * INK.q)] ?? FAR;

const SHARP = 3;
const PITCH = 0.95;

// dots are in CSS pixels from the corner of the box
export const traceText = (
  text: HTMLElement,
): { readonly box: Box; readonly dots: readonly Dot[] } | null => {
  const range = document.createRange();
  range.selectNodeContents(text);
  const [line, ...rest] = range.getClientRects();
  if (line === undefined || rest.length > 0) {
    return null;
  }
  const w = Math.ceil(line.width * SHARP);
  const h = Math.ceil(line.height * SHARP);
  const brush =
    w > 0 && h > 0
      ? new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
      : null;
  if (brush === null) {
    return null;
  }
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(text);
  brush.scale(SHARP, SHARP);
  brush.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  const copy = text.textContent.trim();
  const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = brush.measureText(copy);
  brush.fillText(copy, 0, (line.height + above - below) / 2);
  const { data } = brush.getImageData(0, 0, w, h);
  const dots: Dot[] = [];
  for (let y = PITCH / 2; y < line.height; y += PITCH) {
    for (let x = PITCH / 2; x < line.width; x += PITCH) {
      if ((data[(Math.round(y * SHARP) * w + Math.round(x * SHARP)) * 4 + 3] ?? 0) > 110) {
        dots.push({ x, y });
      }
    }
  }
  return { box: { x: line.left, y: line.top, w: line.width, h: line.height }, dots };
};
