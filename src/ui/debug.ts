import { read } from '../lib/debugSettings';
import { el } from './dom';

export interface DebugStats {
  kind: string;
  sampleRate: number;
  baseLatency: number;
  outputLatency: number;
  latency: number;
  blockMs: number;
  interval: number;
  drift: number;
  mono: boolean;
  preset: 'aligned' | 'cheaper';
}

export interface DebugView {
  start(): void;
  stop(): void;
  setVisible(on: boolean): void;
}

const REFRESH_MS = 500;

function seconds(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : '0.000';
}

export function mountDebug(root: HTMLElement, stats: () => DebugStats | null): DebugView {
  let timer = 0;
  let node: HTMLElement | null = null;
  let probe: HTMLElement | null = null;

  function statsLine(): string {
    const s = stats();
    return [
      s?.kind ?? 'none',
      __COMMIT__,
      `${Math.round(s?.sampleRate ?? 0)} Hz`,
      `base ${seconds(s?.baseLatency ?? 0)}`,
      `out ${seconds(s?.outputLatency ?? 0)}`,
      `lat ${seconds(s?.latency ?? 0)}`,
      `blk ${s?.blockMs ?? 0}`,
      `int ${s?.interval ?? 0}`,
      `drift ${seconds(s?.drift ?? 0)}`,
      s?.preset ?? 'aligned',
      s?.mono ? 'mono' : 'stereo',
    ].join(' · ');
  }

  function viewLine(): string {
    const safe = probe ? Math.round(probe.getBoundingClientRect().height) : 0;
    const vv = Math.round(window.visualViewport?.height ?? window.innerHeight);
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const parts = [
      `safe ${safe}`,
      `vv ${vv}`,
      `ih ${Math.round(window.innerHeight)}`,
      `sh ${Math.round(screen.height)}`,
      `standalone ${standalone ? 'yes' : 'no'}`,
    ];
    return parts.join(' · ');
  }

  function update(): void {
    if (!node) return;
    node.textContent = `${statsLine()}\n${viewLine()}`;
  }

  function mount(): void {
    if (node) return;
    probe = el('div', { class: 'debug-probe', attrs: { 'aria-hidden': 'true' } });
    node = el('p', { class: 'debug', attrs: { 'aria-hidden': 'true' } });
    document.body.append(probe);
    root.append(node);
    update();
    timer = window.setInterval(update, REFRESH_MS);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);
  }

  function unmount(): void {
    window.clearInterval(timer);
    window.removeEventListener('orientationchange', update);
    window.visualViewport?.removeEventListener('resize', update);
    node?.remove();
    probe?.remove();
    node = null;
    probe = null;
  }

  function setVisible(on: boolean): void {
    if (on) mount();
    else unmount();
  }

  return {
    start: () => setVisible(read().readout),
    stop: unmount,
    setVisible,
  };
}
