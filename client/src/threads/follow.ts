// AbortSignal.any is unsafe here: Safari collects a combined signal that only listeners refer to
export const follow = (parent: AbortSignal): AbortController => {
  const own = new AbortController();
  if (parent.aborted) {
    own.abort();
  } else {
    parent.addEventListener('abort', () => own.abort(), { signal: own.signal });
  }
  return own;
};
