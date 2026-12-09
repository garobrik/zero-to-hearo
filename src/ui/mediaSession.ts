import type { Store } from '../state';
import type { Transport } from './transport';

export interface MediaSessionDeps {
  store: Store;
  transport: Transport;
  title(): string | null;
  duration(): number;
  position(): number;
}

export interface MediaSessionBridge {
  sync(): void;
  dispose(): void;
}

const SKIP_SECONDS = 5;
const POSITION_INTERVAL = 1000;
const ARTWORK = `${import.meta.env.BASE_URL}icon-512.png`;
const ARTIST = 'zero to hearo';

type Session = MediaSession;

function session(): Session | null {
  if (typeof navigator === 'undefined') return null;
  const found = (navigator as unknown as { mediaSession?: Session }).mediaSession;
  return found ?? null;
}

export function wireMediaSession(deps: MediaSessionDeps): MediaSessionBridge {
  const media = session();
  let lastTitle: string | null | undefined;
  let lastState: MediaSessionPlaybackState | null = null;
  let timer = 0;

  const updatePosition = (): void => {
    if (!media || typeof media.setPositionState !== 'function') return;
    const duration = deps.duration();
    if (!(duration > 0)) return;
    const position = Math.min(Math.max(0, deps.position()), duration);
    try {
      media.setPositionState({
        duration,
        playbackRate: deps.store.get().rate,
        position,
      });
    } catch {
      // a duration/position pair the platform dislikes; the next sync retries
    }
  };

  const sync = (): void => {
    const track = deps.title();
    if (media && track !== lastTitle) {
      lastTitle = track;
      try {
        media.metadata = track
          ? new MediaMetadata({
              title: track,
              artist: ARTIST,
              artwork: [{ src: ARTWORK, sizes: '512x512', type: 'image/png' }],
            })
          : null;
      } catch {
        // MediaMetadata unsupported: metadata stays unset
      }
    }

    const next: MediaSessionPlaybackState = !track
      ? 'none'
      : deps.store.get().playing
        ? 'playing'
        : 'paused';
    if (media && next !== lastState) {
      lastState = next;
      try {
        media.playbackState = next;
      } catch {
        // ignored: some builds reject 'none'
      }
    }

    updatePosition();
    if (next === 'playing' && timer === 0) {
      timer = window.setInterval(updatePosition, POSITION_INTERVAL);
    } else if (next !== 'playing' && timer !== 0) {
      window.clearInterval(timer);
      timer = 0;
    }
  };

  const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
    play: () => {
      if (!deps.store.get().playing) deps.transport.toggle();
    },
    pause: () => {
      if (deps.store.get().playing) deps.transport.toggle();
    },
    seekbackward: (details) => deps.transport.seekBy(-(details.seekOffset ?? SKIP_SECONDS)),
    seekforward: (details) => deps.transport.seekBy(details.seekOffset ?? SKIP_SECONDS),
    seekto: (details) => {
      if (typeof details.seekTime === 'number') deps.transport.seekTo(details.seekTime);
    },
  };

  if (media && typeof media.setActionHandler === 'function') {
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        media.setActionHandler(action as MediaSessionAction, handler ?? null);
      } catch {
        // action unsupported in this browser
      }
    }
  }

  sync();

  return {
    sync,
    dispose() {
      if (timer !== 0) window.clearInterval(timer);
      timer = 0;
      if (!media) return;
      if (typeof media.setActionHandler === 'function') {
        for (const action of Object.keys(handlers)) {
          try {
            media.setActionHandler(action as MediaSessionAction, null);
          } catch {
            // already unsupported
          }
        }
      }
      try {
        media.playbackState = 'none';
        media.metadata = null;
        media.setPositionState();
      } catch {
        // nothing left to release
      }
    },
  };
}
