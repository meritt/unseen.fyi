const ATTEMPTS = 5;
const PAUSE_MS = 50;

export const retryStorage = async <T>(run: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; attempt < ATTEMPTS; attempt += 1) {
    try {
      return await run();
    } catch {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      globalThis.setTimeout(resolve.bind(null, undefined), PAUSE_MS);
      await promise;
    }
  }
  return await run();
};
