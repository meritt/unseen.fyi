import { Flow } from './flow.ts';
import { follow } from './follow.ts';
import { traceLogo, traceText } from './ink.ts';
import { clamp, type Ground, smooth, type Spot } from './math.ts';
import { type Aim, Pace } from './pace.ts';
import { Painter, type Palette } from './painter.ts';
import { Strikes } from './strikes.ts';
import { LEAST, Swarm } from './swarm.ts';
import { grow } from './tree.ts';

export type Stage = {
  readonly page: HTMLElement;
  readonly logo: SVGSVGElement;
  readonly tagline: HTMLElement;
  readonly button: HTMLElement;
  readonly quiet: readonly string[];
};

const UNDONE = 'landing--undone';
const MAX_PIXELS = 6e6;
const SLOW_FRAME_MS = 1000 / 45;
const SLOW_FRAMES = 12;
const TRIALS = 3;
const TRIAL_MS = 30;
const NOWHERE: Spot = { x: -1e5, y: -1e5, w: 1, h: 1 };
const HUES = ['--spark-teal', '--spark-yellow', '--spark-blue', '--spark-red'];

const gap = (box: DOMRect, x: number, y: number): number =>
  Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));

class Threads {
  readonly #stage: Stage;
  readonly #canvas: HTMLCanvasElement;
  readonly #painter: Painter;
  readonly #swarm: Swarm;
  readonly #strikes: Strikes;
  readonly #flow = new Flow();
  readonly #pace = new Pace();
  readonly #pixel = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  readonly #aim: Aim = { x: 0, y: 0, near: 0, reach: 0, inside: false };
  #ground: Ground;
  #palette: Palette;
  #planted = '';
  #theme = '';
  #copy = '';
  #unit = 1;
  #ratio = 2;
  #slow = 0;
  #last = 0;
  #frame = 0;
  #live = false;
  #stale = false;
  #focused = false;

  constructor(stage: Stage, canvas: HTMLCanvasElement, painter: Painter, crew: [Swarm, Strikes]) {
    this.#stage = stage;
    this.#canvas = canvas;
    this.#painter = painter;
    [this.#swarm, this.#strikes] = crew;
    this.#ground = this.#measure();
    this.#palette = this.#mix();
    this.#plant();
  }

  // browsers may hand out a software WebGL2 in spite of failIfMajorPerformanceCaveat
  isFast(): boolean {
    const { count } = this.#swarm;
    let best = Number.POSITIVE_INFINITY;
    this.#swarm.count = LEAST;
    this.#flow.run(this.#ground, this.#pace);
    for (let trial = 0; trial < TRIALS && best > TRIAL_MS; trial += 1) {
      const from = performance.now();
      this.#painter.draw(this.#ground, this.#pace, this.#palette, this.#flow);
      this.#painter.finish();
      best = Math.min(best, performance.now() - from);
    }
    this.#painter.clear();
    this.#swarm.count = count;
    return best <= TRIAL_MS;
  }

  listen(signal: AbortSignal): void {
    const { button } = this.#stage;
    const passive = { passive: true, signal };
    const point = ({ clientX, clientY }: PointerEvent): void => this.#sense(clientX, clientY);
    globalThis.addEventListener('pointermove', point, passive);
    globalThis.addEventListener('pointerdown', point, passive);
    document.documentElement.addEventListener('pointerleave', () => this.#leave(), { signal });
    button.addEventListener('focus', () => this.#focus(), { signal });
    button.addEventListener('blur', () => this.#blur(), { signal });
    const outdate = (): void => {
      this.#stale = true;
    };
    for (const type of ['resize', 'scroll']) {
      globalThis.addEventListener(type, outdate, passive);
    }
    document.addEventListener('visibilitychange', () => this.#rest(), { signal });
    signal.addEventListener('abort', () => this.#rest(), { once: true });
    if (button.matches(':hover')) {
      const { left, top, width, height } = button.getBoundingClientRect();
      this.#sense(left + width / 2, top + height / 2);
    }
    this.#focus();
  }

  #sense(x: number, y: number): void {
    const logo = this.#stage.logo.getBoundingClientRect();
    const away = gap(this.#stage.button.getBoundingClientRect(), x, y);
    this.#aim.x = (x - logo.left) / this.#unit;
    this.#aim.y = (y - logo.top) / this.#unit;
    this.#aim.near = 1 - smooth(0, 190, gap(logo, x, y));
    this.#aim.reach = 0.6 * (1 - smooth(0, 340, away));
    this.#aim.inside = away === 0 || this.#focused;
    if (this.#aim.near > 0.01 || this.#aim.reach > 0.01) {
      this.#wake();
    }
  }

  #leave(): void {
    Object.assign(this.#aim, { near: 0, reach: 0, inside: this.#focused });
  }

  #focus(): void {
    if (this.#stage.button.matches(':focus-visible')) {
      this.#focused = true;
      Object.assign(this.#aim, { x: this.#ground.button.x, y: 100, inside: true });
      this.#wake();
    }
  }

  #blur(): void {
    this.#focused = false;
    this.#aim.inside = false;
  }

  #wake(): void {
    if (this.#live || document.hidden) {
      return;
    }
    this.#live = true;
    this.#refresh();
    this.#swarm.settle();
    this.#painter.loadTraits();
    this.#pace.start(this.#aim);
    this.#last = performance.now();
    // the first frame is drawn in the event itself, not one frame later
    this.#step(1 / 60);
    this.#stage.page.classList.add(UNDONE);
    this.#frame = requestAnimationFrame(this.#tick);
  }

  readonly #tick = (time: number): void => {
    const past = time - this.#last;
    this.#last = time;
    this.#relieve(past);
    if (this.#isOutdated()) {
      this.#refresh();
      this.#painter.loadTraits();
    }
    if (this.#step(clamp(past / 1000, 1 / 240, 1 / 20))) {
      this.#frame = requestAnimationFrame(this.#tick);
    } else {
      this.#rest();
    }
  };

  #step(dt: number): boolean {
    const empty = this.#pace.gone === 1;
    const busy = this.#pace.step(dt, this.#aim);
    if (empty && this.#pace.gone === 1) {
      return busy;
    }
    this.#flow.run(this.#ground, this.#pace);
    this.#swarm.step({ dt, pace: this.#pace, ground: this.#ground, flow: this.#flow });
    this.#strikes.step(dt, this.#pace, this.#ground.button);
    this.#painter.draw(this.#ground, this.#pace, this.#palette, this.#flow);
    this.#stage.tagline.style.opacity = String(1 - smooth(0.04, 0.16, this.#pace.open));
    return busy;
  }

  #relieve(past: number): void {
    this.#slow = past > SLOW_FRAME_MS ? this.#slow + 1 : Math.max(0, this.#slow - 1);
    if (this.#slow <= SLOW_FRAMES) {
      return;
    }
    this.#slow = 0;
    if (this.#swarm.count > LEAST) {
      this.#swarm.count = Math.max(LEAST, Math.round(this.#swarm.count * 0.6));
    } else if (this.#ratio > 1) {
      this.#ratio = 1;
      this.#stale = true;
    }
  }

  #rest(): void {
    if (!this.#live) {
      return;
    }
    cancelAnimationFrame(this.#frame);
    this.#live = false;
    this.#strikes.clear();
    this.#stage.tagline.style.opacity = '';
    this.#stage.page.classList.remove(UNDONE);
    this.#plant();
  }

  #isOutdated(): boolean {
    const { logo, tagline } = this.#stage;
    return (
      this.#stale ||
      tagline.textContent !== this.#copy ||
      getComputedStyle(logo).color !== this.#theme
    );
  }

  #refresh(): void {
    this.#stale = false;
    this.#ground = this.#measure();
    this.#palette = this.#mix();
    this.#readTagline();
    if (this.#planted !== this.#key()) {
      this.#plant();
    }
  }

  #key(): string {
    const { area, button } = this.#ground;
    const spots = [area.x, area.y, area.w, area.h, button.y].map((v) => Math.round(v));
    // the button width depends on the language
    return [...spots, this.#stage.tagline.textContent].join(' ');
  }

  #plant(): void {
    const tree = grow(this.#ground);
    this.#flow.plant(this.#ground, tree);
    this.#swarm.plant(this.#ground, tree, this.#flow);
    this.#planted = this.#key();
  }

  #measure(): Ground {
    const { page, logo, button, quiet } = this.#stage;
    const { clientWidth, clientHeight } = document.documentElement;
    const box = logo.getBoundingClientRect();
    const ratio = Math.min(
      this.#ratio,
      devicePixelRatio,
      Math.sqrt(MAX_PIXELS / (clientWidth * clientHeight)),
    );
    this.#unit = box.width / logo.viewBox.baseVal.width;
    this.#painter.resize(Math.round(clientWidth * ratio), Math.round(clientHeight * ratio));
    const unit = this.#unit;
    const spot = (elements: readonly Element[]): Spot => {
      const boxes = elements.map((element) => element.getBoundingClientRect());
      const left = Math.min(...boxes.map((b) => b.left));
      const right = Math.max(...boxes.map((b) => b.right));
      const top = Math.min(...boxes.map((b) => b.top));
      const bottom = Math.max(...boxes.map((b) => b.bottom));
      return {
        x: ((left + right) / 2 - box.left) / unit,
        y: ((top + bottom) / 2 - box.top) / unit,
        w: (right - left) / 2 / unit,
        h: (bottom - top) / 2 / unit,
      };
    };
    return {
      area: {
        x: -box.left / unit,
        y: -box.top / unit,
        w: clientWidth / unit,
        h: clientHeight / unit,
      },
      button: spot([button]),
      quiet: quiet.map((selector) => {
        const elements = [...page.querySelectorAll(selector)];
        return elements.length > 0 ? spot(elements) : NOWHERE;
      }),
    };
  }

  #readTagline(): void {
    this.#copy = this.#stage.tagline.textContent;
    const text = traceText(this.#stage.tagline);
    const logo = this.#stage.logo.getBoundingClientRect();
    const dots = (text?.dots ?? []).map(({ x, y }) => ({
      x: ((text?.box.x ?? 0) + x - logo.left) / this.#unit,
      y: ((text?.box.y ?? 0) + y - logo.top) / this.#unit,
    }));
    this.#swarm.setText(dots, 0.6 / this.#unit);
  }

  #mix(): Palette {
    const { style } = this.#canvas;
    this.#theme = getComputedStyle(this.#stage.logo).color;
    const named = (name: string): [number, number, number] => {
      style.color = `var(${name})`;
      return this.#rgb(this.#canvas);
    };
    return {
      ink: this.#rgb(this.#stage.logo),
      tip: named('--accent'),
      soft: this.#rgb(this.#stage.tagline),
      hues: HUES.map((name) => named(name)),
    };
  }

  #rgb(element: Element): [number, number, number] {
    if (this.#pixel === null) {
      return [0, 0, 0];
    }
    this.#pixel.fillStyle = getComputedStyle(element).color;
    this.#pixel.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0] = this.#pixel.getImageData(0, 0, 1, 1).data;
    return [red / 255, green / 255, blue / 255];
  }
}

const nextFrame = async (signal: AbortSignal): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  requestAnimationFrame(resolve.bind(null, undefined));
  await promise;
  signal.throwIfAborted();
};

export const startThreads = async (stage: Stage, parent: AbortSignal): Promise<void> => {
  const canvas = document.createElement('canvas');
  canvas.className = 'landing__threads';
  canvas.ariaHidden = 'true';
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    failIfMajorPerformanceCaveat: true,
    powerPreference: 'low-power',
  });
  if (gl === null) {
    return;
  }
  const end = follow(parent);
  const { signal } = end;
  canvas.addEventListener('webglcontextlost', () => end.abort(), { once: true });
  stage.page.append(canvas);
  signal.addEventListener('abort', () => {
    canvas.remove();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  });
  await nextFrame(signal);
  const ink = traceLogo(stage.logo);
  if (ink === null) {
    end.abort();
    return;
  }
  await nextFrame(signal);
  const swarm = new Swarm(ink);
  const strikes = new Strikes(swarm);
  const painter = new Painter(gl, ink, swarm, strikes);
  await nextFrame(signal);
  const threads = new Threads(stage, canvas, painter, [swarm, strikes]);
  await nextFrame(signal);
  if (threads.isFast()) {
    threads.listen(signal);
  } else {
    end.abort();
  }
};
