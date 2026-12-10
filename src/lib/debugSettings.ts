export interface DebugSettings {
  readout: boolean;
  mono: boolean;
  cheap: boolean;
  keepAlive: boolean;
}

export const DEBUG_KEY = 'zth.debug';

export const DEBUG_DEFAULTS: DebugSettings = {
  readout: false,
  mono: false,
  cheap: false,
  keepAlive: true,
};

const KEYS = ['readout', 'mono', 'cheap', 'keepAlive'] as const;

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

function sanitize(value: unknown): DebugSettings {
  const settings = defaults();
  if (typeof value !== 'object' || value === null) return settings;
  for (const key of KEYS) {
    const entry = (value as Record<string, unknown>)[key];
    if (typeof entry === 'boolean') settings[key] = entry;
  }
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
