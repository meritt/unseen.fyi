export type Clock = {
  readonly nowIso: () => string;
};

export const browserClock: Clock = {
  nowIso: (): string => Temporal.Now.instant().toString({ smallestUnit: 'millisecond' }),
};
