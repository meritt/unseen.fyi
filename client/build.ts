import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';

import type { BunPlugin } from 'bun';

import { UNSEEN_LOGO, UNSEEN_LOGO_COMPACT } from './src/assets/unseen-svg-source.ts';
import { iconMarkup } from './src/components/icons.ts';
import { en } from './src/i18n/en.ts';
import { releaseStamp } from './src/version.ts';

const __dirname = import.meta.dirname;
const OUT_DIR = path.resolve(Bun.env.UNSEEN_DIST_DIR ?? path.join(__dirname, 'dist'));
const TEMPLATES_DIR = path.join(__dirname, 'templates');
const ASSETS_DIR = 'assets';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object';

const resolveDictString = (dotted: string): string => {
  let cursor: unknown = en;
  for (const segment of dotted.split('.')) {
    if (!isRecord(cursor)) {
      throw new Error(`Template path traverses non-object at "${dotted}"`);
    }
    cursor = cursor[segment];
  }
  if (typeof cursor !== 'string') {
    throw new TypeError(`Template path does not resolve to a string at "${dotted}"`);
  }
  return cursor;
};

const htmlEscape = (input: string): string =>
  input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const PLACEHOLDER_RE = /\{\{(?<dotted>[\w.]+)\}\}/gu;

const expandPlaceholders = (source: string): string =>
  source.replaceAll(PLACEHOLDER_RE, (_match, dotted: string) =>
    htmlEscape(resolveDictString(dotted)),
  );

const RAW_TEXT_RE = /<(?<tag>textarea|pre|script|style)\b[^>]*>[\s\S]*?<\/\k<tag>>/giu;

export const minifyHtml = (html: string): string => {
  const bodies: string[] = [];
  const masked = html.replaceAll(RAW_TEXT_RE, (whole: string): string => {
    const openEnd = whole.indexOf('>') + 1;
    const closeStart = whole.lastIndexOf('</');
    bodies.push(whole.slice(openEnd, closeStart));
    return `${whole.slice(0, openEnd)}\uE000${bodies.length - 1}\uE001${whole.slice(closeStart)}`;
  });
  const collapsed = masked.replaceAll(/\s+/gu, ' ').replaceAll(/>\s+</gu, '><').trim();
  return collapsed.replaceAll(
    /\uE000(?<index>\d+)\uE001/gu,
    (_match: string, index: string): string => bodies[Number(index)] ?? '',
  );
};

const TESTID_RE = /\s*data-testid(?:-[a-z0-9-]+)?=(?:"[^"]*"|\$\{[^}]*\})/gu;

const stripTestId = (source: string): string => source.replaceAll(TESTID_RE, '');

const stripTestIdPlugin: BunPlugin = {
  name: 'strip-testid',
  setup(build) {
    build.onLoad({ filter: /client\/src\/components\/.*\.ts$/u }, async (args) => ({
      contents: stripTestId(await Bun.file(args.path).text()),
      loader: 'ts',
    }));
  },
};

const isProd = Bun.env.NODE_ENV === 'production';
const wsUrl = Bun.env.UNSEEN_WS_URL ?? (isProd ? '/ws' : 'ws://localhost:3001/ws');

const resolveReleaseSha = (): string => {
  const fromEnv = Bun.env.UNSEEN_RELEASE_SHA;
  if (fromEnv !== undefined && fromEnv !== '') {
    return fromEnv;
  }
  const git = Bun.spawnSync(['git', 'rev-parse', 'HEAD']);
  return git.success ? git.stdout.toString().trim() : '';
};
const releaseSha = resolveReleaseSha();

const cleanOutDir = (): void => {
  if (existsSync(OUT_DIR)) {
    rmSync(OUT_DIR, { recursive: true });
  }
};

const sriFor = async (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-384', bytes);
  const base64 = new Uint8Array(digest).toBase64();
  return `sha384-${base64}`;
};

type Resolved = {
  readonly href: string;
  readonly integrity: string;
};

const resolve = async (absPath: string, sources: Sources): Promise<Resolved> => {
  const cached = sources.get(absPath);
  const bytes =
    cached === undefined ? await Bun.file(absPath).arrayBuffer() : new TextEncoder().encode(cached);
  return {
    href: `/${path.relative(OUT_DIR, absPath)}`,
    integrity: await sriFor(bytes),
  };
};

const WORKER_URL_LITERALS: readonly string[] = [
  './markdown-worker.js',
  '../workers/file-probe-worker.js',
  '../workers/file-send-worker.js',
  '../workers/file-receive-worker.js',
];

type BuildOutput = { readonly kind: string; readonly path: string };

type Sources = ReadonlyMap<string, string>;

const rewriteWorkerUrls = async (outputs: readonly BuildOutput[]): Promise<Sources> => {
  const workerEntries = outputs.filter(
    (output) =>
      output.kind === 'entry-point' &&
      output.path.endsWith('.js') &&
      path.basename(output.path).includes('worker'),
  );
  const rewrites = new Map<string, string>();
  for (const literal of WORKER_URL_LITERALS) {
    const stem = path.basename(literal).replace(/\.js$/u, '');
    const match = workerEntries.find((output) => {
      const base = path.basename(output.path);
      return base === `${stem}.js` || base.startsWith(`${stem}-`);
    });
    if (match === undefined) {
      throw new Error(`rewriteWorkerUrls: no emitted worker asset for ${literal}`);
    }
    rewrites.set(literal, `./${path.basename(match.path)}`);
  }

  const sources = new Map<string, string>();
  for (const output of outputs.filter((entry) => entry.path.endsWith('.js'))) {
    const original = await Bun.file(output.path).text();
    let next = original;
    for (const [from, to] of rewrites) {
      next = next.replaceAll(`"${from}"`, `"${to}"`).replaceAll(`'${from}'`, `'${to}'`);
    }
    if (next !== original) {
      await Bun.write(output.path, next);
    }
    sources.set(output.path, next);
  }
  return sources;
};

const filesContaining = (sources: Sources, marker: string): string[] =>
  [...sources]
    .filter(([, source]) => source.includes(marker))
    .map(([file]) => path.relative(OUT_DIR, file));

const assertNoTestHookLeak = (sources: Sources): void => {
  const leaked = filesContaining(sources, '__unseenTest');
  if (leaked.length > 0) {
    throw new Error(
      `prod bundle contains test-only __unseenTest hook in: ${leaked.join(', ')}. ` +
        'Dead-code elimination of the `if (__UNSEEN_DEV__)` branch failed.',
    );
  }
};

const assertNoTestId = async (sources: Sources): Promise<void> => {
  const leaked = filesContaining(sources, 'data-testid');
  for (const name of ['index.html', 'r402.html']) {
    const html = await Bun.file(path.join(OUT_DIR, name)).text();
    if (html.includes('data-testid')) {
      leaked.push(name);
    }
  }
  if (leaked.length > 0) {
    throw new Error(`prod build leaks test-only data-testid in: ${leaked.join(', ')}`);
  }
};

const renderStyleTag = (resolved: Resolved): string => {
  if (!isProd) {
    return `<link rel="stylesheet" href="${resolved.href}">`;
  }
  return `<link rel="stylesheet" href="${resolved.href}" integrity="${resolved.integrity}" crossorigin="anonymous">`;
};

const renderScriptTag = (resolved: Resolved, attributes = ''): string => {
  if (!isProd) {
    return `<script type="module"${attributes} src="${resolved.href}"></script>`;
  }
  return `<script type="module"${attributes} src="${resolved.href}" integrity="${resolved.integrity}" crossorigin="anonymous"></script>`;
};

const renderPreloadTag = (resolved: Resolved): string => {
  if (!isProd) {
    return `<link rel="modulepreload" href="${resolved.href}">`;
  }
  return `<link rel="modulepreload" href="${resolved.href}" integrity="${resolved.integrity}" crossorigin="anonymous">`;
};

// matches static imports only; dynamic import("x") has a paren after import, so those chunks stay lazy
const STATIC_IMPORT_RE = /(?:from|import)\s*["'](?<spec>[^"']+\.js)["']/gu;

// only synchronously-reached chunks get modulepreload; preloading lazy or worker-only chunks defeats the splitting
const collectStaticImportChunks = (
  entryPath: string,
  chunks: ReadonlyArray<{ readonly path: string }>,
  sources: Sources,
): Set<string> => {
  const byBasename = new Map(chunks.map((chunk) => [path.basename(chunk.path), chunk.path]));
  const reached = new Set<string>();
  const visited = new Set<string>([path.basename(entryPath)]);
  const queue: string[] = [entryPath];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    const source = sources.get(current);
    if (source === undefined) {
      continue;
    }
    for (const match of source.matchAll(STATIC_IMPORT_RE)) {
      const spec = match.groups?.spec;
      const base = spec === undefined ? undefined : path.basename(spec);
      if (base === undefined || visited.has(base)) {
        continue;
      }
      visited.add(base);
      const chunkPath = byBasename.get(base);
      if (chunkPath !== undefined) {
        reached.add(base);
        queue.push(chunkPath);
      }
    }
  }
  return reached;
};

const REFERENCE_RES: readonly RegExp[] = [
  STATIC_IMPORT_RE,
  /import\(\s*["'](?<spec>[^"']+\.js)["']\s*\)/gu,
  /new URL\(\s*["'](?<spec>[^"']+\.js)["']/gu,
];

const assertReferencesResolve = (sources: Sources): void => {
  const unresolved: string[] = [];
  for (const [file, source] of sources) {
    for (const re of REFERENCE_RES) {
      for (const match of source.matchAll(re)) {
        const spec = match.groups?.spec;
        if (spec === undefined) {
          continue;
        }
        const resolved = spec.startsWith('/')
          ? path.join(OUT_DIR, spec)
          : path.resolve(path.dirname(file), spec);
        if (!resolved.startsWith(`${OUT_DIR}${path.sep}`) || !existsSync(resolved)) {
          unresolved.push(`${path.relative(OUT_DIR, file)} → ${spec}`);
        }
      }
    }
  }
  if (unresolved.length > 0) {
    throw new Error(
      `build emits references that resolve to no emitted asset: ${unresolved.join(', ')}`,
    );
  }
};

const renderStamp = (): string => {
  const stamp = releaseStamp(releaseSha);
  return stamp === null
    ? ''
    : `<a class="version-stamp__sha" href="${stamp.commitUrl}" target="_blank" rel="noreferrer">git@${stamp.shortSha}</a>`;
};

const renderShell = async (
  templateName: string,
  themeHtml: string,
  stylesHtml: string,
  bundleHtml: string,
): Promise<void> => {
  const src = await Bun.file(path.join(TEMPLATES_DIR, templateName)).text();
  const expanded = expandPlaceholders(src)
    .replace('<!--LOGO-->', UNSEEN_LOGO)
    .replace('<!--LOGO-COMPACT-->', UNSEEN_LOGO_COMPACT)
    .replace('<!--STAMP-->', renderStamp())
    .replaceAll(/<!--ICON:(?<name>[\w-]+)-->/gu, (_match, name: string) => iconMarkup(name))
    .replace('<!--THEME-->', themeHtml)
    .replace('<!--STYLES-->', stylesHtml)
    .replace('<!--BUNDLE-->', bundleHtml);
  const html = isProd ? stripTestId(expanded) : expanded;
  await Bun.write(path.join(OUT_DIR, templateName), minifyHtml(html));
};

const assetName = `${ASSETS_DIR}/${isProd ? '[name]-[hash].[ext]' : '[name].[ext]'}`;

const buildConfig: Bun.BuildConfig = {
  entrypoints: [
    path.join(__dirname, 'src/main.ts'),
    path.join(__dirname, 'src/state/theme.ts'),
    path.join(__dirname, 'src/styles/core.css'),
    path.join(__dirname, 'src/domain/markdown-worker.ts'),
    path.join(__dirname, 'src/workers/file-probe-worker.ts'),
    path.join(__dirname, 'src/workers/file-send-worker.ts'),
    path.join(__dirname, 'src/workers/file-receive-worker.ts'),
  ],
  outdir: OUT_DIR,
  target: 'browser',
  format: 'esm',
  development: !isProd,
  cssTarget: ['chrome159', 'firefox162', 'safari27.3'],
  splitting: isProd,
  minify: isProd,
  sourcemap: isProd ? 'none' : 'linked',
  publicPath: '/',
  naming: { entry: assetName, chunk: assetName, asset: assetName },
  define: {
    __UNSEEN_WS_URL__: JSON.stringify(wsUrl),
    __UNSEEN_DEV__: JSON.stringify(!isProd),
    __UNSEEN_VERSION__: JSON.stringify(releaseSha),
  },
  plugins: isProd ? [stripTestIdPlugin] : [],
};

const buildOnce = async (): Promise<void> => {
  cleanOutDir();

  const result = await Bun.build(buildConfig);

  if (!result.success) {
    for (const log of result.logs) {
      console.error(log);
    }
    throw new Error('build failed');
  }

  const findEntry = (name: string): Bun.BuildArtifact => {
    const entry = result.outputs.find(
      (output) =>
        output.kind === 'entry-point' &&
        output.path.endsWith('.js') &&
        path.basename(output.path).startsWith(name),
    );
    if (entry === undefined) {
      throw new Error(`no ${name} JS entry-point in build output`);
    }
    return entry;
  };
  const jsEntry = findEntry('main');
  const themeEntry = findEntry('theme');
  const cssEntry = result.outputs.find(
    (output) => output.kind === 'asset' && output.path.endsWith('.css'),
  );
  if (cssEntry === undefined) {
    throw new Error('no CSS entry-point in build output');
  }
  const chunks = result.outputs.filter(
    (output) => output.kind === 'chunk' && output.path.endsWith('.js'),
  );

  const sources = await rewriteWorkerUrls(result.outputs);
  assertReferencesResolve(sources);

  const resolvedJs = await resolve(jsEntry.path, sources);
  const resolvedCss = await resolve(cssEntry.path, sources);
  const staticChunkBasenames = collectStaticImportChunks(jsEntry.path, chunks, sources);
  const preloadChunks = chunks.filter((c) => staticChunkBasenames.has(path.basename(c.path)));
  const resolvedChunks = await Promise.all(
    preloadChunks.map(async (c) => await resolve(c.path, sources)),
  );

  const preloadLinks = resolvedChunks.map((c) => renderPreloadTag(c)).join('\n    ');
  const bundleHtml =
    preloadLinks === ''
      ? renderScriptTag(resolvedJs)
      : `${preloadLinks}\n    ${renderScriptTag(resolvedJs)}`;

  const stylesHtml = renderStyleTag(resolvedCss);
  const themeHtml = renderScriptTag(
    await resolve(themeEntry.path, sources),
    ' async blocking="render"',
  );

  await renderShell('index.html', themeHtml, stylesHtml, bundleHtml);
  await renderShell('r402.html', themeHtml, stylesHtml, bundleHtml);

  for (const fileName of [
    'favicon.svg',
    'apple-touch-icon.png',
    'robots.txt',
    'sitemap.xml',
    'og-image.png',
  ]) {
    const src = await Bun.file(path.join(__dirname, 'src/assets', fileName)).bytes();
    await Bun.write(path.join(OUT_DIR, fileName), src);
  }

  if (isProd) {
    assertNoTestHookLeak(sources);
    await assertNoTestId(sources);
  }
};

if (import.meta.main) {
  await buildOnce();
  console.log(`built → ${OUT_DIR} (ws: ${wsUrl}, prod: ${String(isProd)})`);
}
