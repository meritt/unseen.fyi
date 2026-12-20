import {
  GRACE_PERIOD_MS,
  INITIATOR_WAIT_TIMEOUT_MS,
  SWEEP_INTERVAL_MS,
} from '@unseen/shared/limits.ts';
import { encodePeerLeft } from '@unseen/shared/wire/codec.ts';

import type { Room, RoomRegistry } from './registry.ts';
import { endSocket, safeSend, WS_CLOSE_NORMAL } from './send.ts';

export type SweepOutcome = {
  readonly waitingExpired: number;
  readonly graceExpired: number;
};

export const sweepRooms = (
  registry: RoomRegistry,
  now: number = performance.now(),
  gracePeriodMs: number = GRACE_PERIOD_MS,
): SweepOutcome => {
  let waitingExpired = 0;
  let graceExpired = 0;
  const rooms: Room[] = [...registry.list()];
  for (const room of rooms) {
    if (room.state === 'WAITING' && now - room.createdAtMs > INITIATOR_WAIT_TIMEOUT_MS) {
      if (room.initiator !== undefined) {
        endSocket(room.initiator, WS_CLOSE_NORMAL, 'timeout');
      }
      registry.delete(room.roomId);
      waitingExpired += 1;
      continue;
    }
    if (room.state === 'HALF_OPEN' && now - room.lastActivityAtMs >= gracePeriodMs) {
      const remaining = room.initiator ?? room.joiner;
      if (remaining !== undefined) {
        safeSend(remaining, encodePeerLeft());
        endSocket(remaining, WS_CLOSE_NORMAL, 'grace_expired');
      }
      registry.delete(room.roomId);
      graceExpired += 1;
    }
  }
  return { waitingExpired, graceExpired };
};

type IdleBucketCollector = {
  readonly gc: (now?: number) => void;
};

export const runCleanupTick = (
  registry: RoomRegistry,
  gracePeriodMs: number,
  ipLimiter?: IdleBucketCollector,
): void => {
  const now = performance.now();
  sweepRooms(registry, now, gracePeriodMs);
  ipLimiter?.gc(now);
};

export const startCleanupSweeper = (
  registry: RoomRegistry,
  gracePeriodMs: number = GRACE_PERIOD_MS,
  sweepIntervalMs: number = SWEEP_INTERVAL_MS,
  ipLimiter?: IdleBucketCollector,
): { stop: () => void } => {
  const timer = setInterval(() => {
    runCleanupTick(registry, gracePeriodMs, ipLimiter);
  }, sweepIntervalMs);
  return {
    stop: (): void => {
      clearInterval(timer);
    },
  };
};
