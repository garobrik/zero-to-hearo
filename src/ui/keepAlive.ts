import { wavBlob } from '../audio/wav';

const SILENCE_RATE = 8000;
const SILENCE_SECONDS = 1;

export interface KeepAlive {
  readonly element: HTMLAudioElement;
  start(): void;
  stop(): void;
  dispose(): void;
}

// A silent looping element keeps the OS media session alive on iOS, where Web Audio is
// suspended once the browser is backgrounded. It must be started inside the same gesture
// that starts playback; it makes no sound and its events are never wired to the engine.
export function createKeepAlive(): KeepAlive {
  const element = document.createElement('audio');
  element.className = 'keep-alive';
  element.hidden = true;
  element.loop = true;
  element.preload = 'auto';
  element.setAttribute('playsinline', '');
  element.setAttribute('aria-hidden', 'true');

  const silence = new Float32Array(SILENCE_RATE * SILENCE_SECONDS);
  const url = URL.createObjectURL(wavBlob([silence], SILENCE_RATE));
  element.src = url;
  document.body.append(element);

  let disposed = false;

  return {
    element,
    start() {
      if (disposed || !element.paused) return;
      try {
        void element.play().catch(() => undefined);
      } catch {
        // refused without a gesture; the engine still plays
      }
    },
    stop() {
      if (!element.paused) element.pause();
    },
    dispose() {
      disposed = true;
      element.pause();
      element.removeAttribute('src');
      element.load();
      element.remove();
      URL.revokeObjectURL(url);
    },
  };
}
