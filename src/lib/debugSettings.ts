export type DebugRate = 'native' | '32000' | '24000';

export interface DebugSettings {
  mono: boolean;
  cheap: boolean;
  keepAlive: boolean;
  bigHop: boolean;
  smallBlock: boolean;
  directFeed: boolean;
  rate: DebugRate;
}

export const DEBUG_KEY = 'zth.debug';

export const DEBUG_DEFAULTS: DebugSettings = {
  mono: false,
  cheap: false,
  keepAlive: true,
  bigHop: false,
  smallBlock: false,
  directFeed: true,
  rate: 'native',
};

const KEYS = ['mono', 'cheap', 'keepAlive', 'bigHop', 'smallBlock', 'directFeed'] as const;
const RATES = new Set(['native', '32000', '24000']);

function defaults(): DebugSettings {
  return { ...DEBUG_DEFAULTS };
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRate(value: unknown): value is DebugRate {
  return typeof value === 'string' && RATES.has(value);
}

function sanitize(value: unknown): DebugSettings {
  const settings = defaults();
  if (typeof value !== 'object' || value === null) return settings;
  for (const key of KEYS) {
    const entry = (value as Record<string, unknown>)[key];
    if (typeof entry === 'boolean') settings[key] = entry;
  }
  const rate = (value as Record<string, unknown>).rate;
  if (isRate(rate)) settings.rate = rate;
  return settings;
}

export function read(): DebugSettings {
  try {
    const raw = storage()?.getItem(DEBUG_KEY);
    return raw ? sanitize(JSON.parse(raw)) : defaults();
  } catch {
    return defaults();
  }
}

export function write(next: DebugSettings): void {
  try {
    storage()?.setItem(DEBUG_KEY, JSON.stringify(next));
  } catch {
    // unavailable or full storage just means the settings do not persist
  }
}
