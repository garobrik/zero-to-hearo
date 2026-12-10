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
  lateQuanta: number;
  mono: boolean;
  preset: 'aligned' | 'cheaper';
  directFeed: boolean;
}

export interface DebugReadout {
  element: HTMLElement;
  open(): void;
  close(): void;
}

const REFRESH_MS = 500;

function seconds(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : '0.000';
}

export function mountDebug(stats: () => DebugStats | null): DebugReadout {
  const probe = el('div', { class: 'debug-probe', attrs: { 'aria-hidden': 'true' } });
  const dvhProbe = el('div', {
    class: 'debug-probe debug-probe-dvh',
    attrs: { 'aria-hidden': 'true' },
  });
  const element = el('p', { class: 'dev-readout' });
  document.body.append(probe, dvhProbe);

  let timer = 0;
  let running = false;

  function statsLine(s: DebugStats | null): string {
    return [
      s?.kind ?? 'none',
      __COMMIT__,
      `${Math.round(s?.sampleRate ?? 0)} Hz`,
      s?.preset ?? 'aligned',
      s?.directFeed ? 'direct' : 'seek',
      s?.mono ? 'mono' : 'stereo',
    ].join(' · ');
  }

  function timingLine(s: DebugStats | null): string {
    return [
      `base ${seconds(s?.baseLatency ?? 0)}`,
      `out ${seconds(s?.outputLatency ?? 0)}`,
      `lat ${seconds(s?.latency ?? 0)}`,
      `blk ${s?.blockMs ?? 0}`,
      `int ${s?.interval ?? 0}`,
      `drift ${seconds(s?.drift ?? 0)}`,
      `late ${s?.lateQuanta ?? 0}`,
    ].join(' · ');
  }

  function viewLine(): string {
    const safe = Math.round(probe.getBoundingClientRect().height);
    const dvh = Math.round(dvhProbe.getBoundingClientRect().height);
    const vv = Math.round(window.visualViewport?.height ?? window.innerHeight);
    const app = document.querySelector<HTMLElement>('#app');
    const ah = Math.round(app?.getBoundingClientRect().height ?? 0);
    const vh = document.documentElement.clientHeight;
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return [
      `safe ${safe}`,
      `vv ${vv}`,
      `ih ${Math.round(window.innerHeight)}`,
      `sh ${Math.round(screen.height)}`,
      `dvh ${dvh}`,
      `sc ${Math.round(window.scrollY)}`,
      `vvt ${Math.round(window.visualViewport?.offsetTop ?? 0)}`,
      `ah ${ah}`,
      `vh ${vh}`,
      `standalone ${standalone ? 'yes' : 'no'}`,
    ].join(' · ');
  }

  function update(): void {
    const s = stats();
    element.textContent = `${statsLine(s)}\n${timingLine(s)}\n${viewLine()}`;
  }

  return {
    element,
    open() {
      update();
      if (running) return;
      running = true;
      timer = window.setInterval(update, REFRESH_MS);
      window.addEventListener('orientationchange', update);
      window.visualViewport?.addEventListener('resize', update);
    },
    close() {
      if (!running) return;
      running = false;
      window.clearInterval(timer);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    },
  };
}
