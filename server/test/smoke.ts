import { strict as assert } from 'node:assert';

import { encodeHello, encodeRelay } from '@unseen/shared/wire/codec.ts';
import { RELAY_KIND_MSG } from '@unseen/shared/wire/file-frame.ts';

import { isFrame, openPeer, TEST_ORIGIN } from './_helpers/harness.ts';

const PORT = '3901';
const HOST = `127.0.0.1:${PORT}`;
const DEADLINE_MS = 10_000;

const get = async (path: string): Promise<Response> =>
  await fetch(`http://${HOST}${path}`, { signal: AbortSignal.timeout(DEADLINE_MS) });

const waitUntilServing = async (): Promise<void> => {
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  for (;;) {
    deadline.throwIfAborted();
    try {
      await get('/healthz');
      return;
    } catch {
      await Bun.sleep(20);
    }
  }
};

const checkClient = async (): Promise<void> => {
  const landing = await get('/');
  const shell = await landing.text();
  const entry = /src="(?<path>\/assets\/main-[\w-]+\.js)"[^>]*integrity="(?<sri>[^"]+)"/u.exec(
    shell,
  )?.groups;
  assert.ok(entry?.path);

  const script = await get(entry.path);
  const digest = Bun.CryptoHasher.hash('sha384', await script.bytes(), 'base64');
  assert.equal(`sha384-${digest}`, entry.sri);
  assert.ok(script.headers.has('content-security-policy'));

  const chat = await get('/r402');
  assert.equal(chat.status, 200);
  const source = await get('/server/src/index.ts');
  assert.equal(source.status, 404);
};

const checkRelay = async (): Promise<void> => {
  const url = `ws://${HOST}/ws`;
  const roomId = crypto.getRandomValues(new Uint8Array(16));
  const [alice, bob] = await Promise.all([openPeer(url), openPeer(url)]);

  alice.ws.send(encodeHello({ roomId, intent: 'create' }));
  await alice.waitFor(isFrame('ACK'), DEADLINE_MS);
  bob.ws.send(encodeHello({ roomId, intent: 'join' }));
  await bob.waitFor(isFrame('ACK'), DEADLINE_MS);
  await alice.waitFor(isFrame('PEER_JOINED'), DEADLINE_MS);

  const sent = encodeRelay({
    kind: RELAY_KIND_MSG,
    nonce: crypto.getRandomValues(new Uint8Array(12)),
    ciphertext: crypto.getRandomValues(new Uint8Array(4096)),
  });
  alice.ws.send(sent);
  await bob.waitFor(
    (event) => event.kind === 'frame' && Bun.deepEquals(event.data, sent),
    DEADLINE_MS,
  );
};

const [binary = ''] = Bun.argv.slice(2);

const relay = Bun.spawn([binary], {
  env: {
    UNSEEN_ALLOWED_ORIGINS: TEST_ORIGIN,
    UNSEEN_HOST: '127.0.0.1',
    UNSEEN_PORT: PORT,
  },
  stdout: 'ignore',
  stderr: 'inherit',
});
try {
  await waitUntilServing();
  await checkClient();
  await checkRelay();
  relay.kill('SIGTERM');
  assert.equal(await relay.exited, 0);
} finally {
  relay.kill('SIGKILL');
}
