import { BUFFER_THRESHOLD_BYTES, MAX_WIRE_BYTES } from '@unseen/shared/limits.ts';
import type { PlaintextEnvelope } from '@unseen/shared/wire/envelope.ts';

export type TextEnvelope = Extract<PlaintextEnvelope, { kind: 'msg' }>;

export const OUTBOX_MAX = Math.floor(BUFFER_THRESHOLD_BYTES / MAX_WIRE_BYTES);

type Settled = {
  readonly undelivered: readonly TextEnvelope[];
  readonly lost: boolean;
};

export type Outbox = {
  readonly total: () => number;
  readonly add: (text: TextEnvelope) => void;
  readonly settle: (received: number) => Settled | undefined;
};

export const createOutbox = (alreadySent: number): Outbox => {
  let kept: TextEnvelope[] = [];
  let dropped = alreadySent;

  const total = (): number => dropped + kept.length;

  return {
    total,
    add: (text): void => {
      kept.push(text);
      if (kept.length > OUTBOX_MAX) {
        kept.shift();
        dropped += 1;
      }
    },
    settle: (received): Settled | undefined => {
      if (received > total()) {
        return undefined;
      }
      const lost = received < dropped;
      kept = kept.slice(Math.max(0, received - dropped));
      dropped = received;
      return { undelivered: [...kept], lost };
    },
  };
};
