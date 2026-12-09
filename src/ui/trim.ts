import { formatTime } from '../lib/format';
import { envelopePath } from '../lib/noodle';
import { clampRange } from '../lib/trim';
import { el } from './dom';

export interface TrimChoice {
  start: number;
  end: number;
  whole: boolean;
}

export interface TrimData {
  peaks: Float32Array;
  duration: number;
  range: { start: number; end: number };
}

export interface TrimSheet {
  root: HTMLElement;
  run(prepare: () => Promise<TrimData>): Promise<TrimChoice | null>;
  close(): void;
}

type Phase = 'idle' | 'reading' | 'waveform' | 'preparing';

const HANDLE_HIT = 22;
const MIN_GAP = 0.5;

export function mountTrimSheet(): TrimSheet {
  const title = el('h2', { class: 'trim-title', text: 'trim recording' });
  const sub = el('p', {
    class: 'trim-sub',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const cancel = el('button', {
    class: 'trim-cancel',
    text: 'cancel',
    attrs: { type: 'button' },
  });
  const head = el(
    'header',
    { class: 'trim-head' },
    el('div', { class: 'trim-heading' }, title, sub),
    cancel,
  );

  const status = el('p', { class: 'trim-status', attrs: { hidden: '', role: 'status' } });
  const canvas = el('canvas', {
    class: 'trim-wave',
    attrs: { 'aria-label': 'recording waveform', hidden: '' },
  });
  const stage = el('div', { class: 'trim-stage' }, canvas, status);
  const startLabel = el('span', { class: 'trim-start' });
  const endLabel = el('span', { class: 'trim-end' });
  const times = el('div', { class: 'trim-times' }, startLabel, endLabel);

  const useSelection = el('button', {
    class: 'trim-use',
    text: 'use selection',
    attrs: { type: 'button' },
  });
  const useWhole = el('button', {
    class: 'trim-whole',
    text: 'use whole recording',
    attrs: { type: 'button' },
  });
  const foot = el('footer', { class: 'trim-foot' }, useWhole, useSelection);

  const root = el(
    'section',
    {
      class: 'trim-sheet',
      attrs: {
        hidden: '',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'trim recording',
        tabindex: '-1',
      },
    },
    head,
    stage,
    times,
    foot,
  );

  let phase: Phase = 'idle';
  let token = 0;
  let settled = true;
  let resolveChoice: ((choice: TrimChoice | null) => void) | null = null;
  let rejectChoice: ((error: unknown) => void) | null = null;
  let previousFocus: HTMLElement | null = null;
  let duration = 0;
  let start = 0;
  let end = 0;
  let peaks: Float32Array | null = null;
  let drag: 'start' | 'end' | null = null;

  const gap = (): number => Math.max(0.001, Math.min(MIN_GAP, duration));

  function setPhase(next: Phase): void {
    phase = next;
    root.dataset.phase = next;
    status.hidden = next === 'waveform';
    canvas.hidden = next === 'reading';
    status.textContent =
      next === 'reading' ? 'reading recording…' : next === 'preparing' ? 'preparing…' : '';
    useSelection.disabled = next !== 'waveform';
    useWhole.disabled = next !== 'waveform';
    cancel.disabled = next === 'preparing';
  }

  function restoreFocus(): void {
    const target = previousFocus;
    previousFocus = null;
    if (target?.isConnected) target.focus();
  }

  function hide(): void {
    root.hidden = true;
    phase = 'idle';
    drag = null;
  }

  function settleChoice(choice: TrimChoice | null, keepOpen: boolean): void {
    if (settled) return;
    settled = true;
    const resolve = resolveChoice;
    resolveChoice = null;
    rejectChoice = null;
    if (!keepOpen) {
      hide();
      restoreFocus();
    }
    resolve?.(choice);
  }

  function cancelSheet(): void {
    if (phase === 'reading' || phase === 'waveform') {
      token += 1;
      settleChoice(null, false);
    }
  }

  function closeSheet(): void {
    token += 1;
    settleChoice(null, false);
    hide();
    restoreFocus();
  }

  function choose(whole: boolean): void {
    if (phase !== 'waveform') return;
    const choice: TrimChoice = whole
      ? { start: 0, end: duration, whole: true }
      : { start, end, whole: false };
    setPhase('preparing');
    settleChoice(choice, true);
  }

  function xFor(seconds: number): number {
    return duration > 0 ? (seconds / duration) * canvas.clientWidth : 0;
  }

  function timeAt(clientX: number): number {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || duration <= 0) return 0;
    const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
    return (x / rect.width) * duration;
  }

  function updateLabels(): void {
    startLabel.textContent = formatTime(start, { centis: true });
    endLabel.textContent = formatTime(end, { centis: true });
  }

  function draw(): void {
    if (root.hidden) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const backingWidth = Math.max(1, Math.round(width * dpr));
    const backingHeight = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== backingWidth) canvas.width = backingWidth;
    if (canvas.height !== backingHeight) canvas.height = backingHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!peaks || peaks.length < 2) return;

    const color = getComputedStyle(canvas).color;
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const outsideAlpha = dark ? 0.3 : 0.22;
    const inset = 10;
    const drawHeight = Math.max(1, height - inset * 2);
    const buckets = Math.max(2, Math.floor(width / 2));
    const path = new Path2D(
      envelopePath(peaks, buckets, { width, height: drawHeight, amp: 0.92, jitter: 0.5 }),
    );

    ctx.save();
    ctx.translate(0, inset);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = outsideAlpha;
    ctx.stroke(path);

    const left = Math.max(0, Math.min(width, xFor(start)));
    const right = Math.max(0, Math.min(width, xFor(end)));
    if (right > left) {
      ctx.beginPath();
      ctx.rect(left, -inset, right - left, height);
      ctx.clip();
      ctx.globalAlpha = 1;
      ctx.stroke(path);
    }
    ctx.restore();

    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const value of [start, end]) {
      const x = Math.max(1, Math.min(width - 1, xFor(value)));
      ctx.beginPath();
      ctx.moveTo(x, 3);
      ctx.lineTo(x, height - 3);
      ctx.stroke();
    }
  }

  function showWaveform(data: TrimData): void {
    duration = Math.max(0, data.duration);
    peaks = data.peaks;
    const range = clampRange(
      data.range.start,
      data.range.end,
      duration,
      Math.min(MIN_GAP, duration),
    );
    start = range.start;
    end = range.end;
    sub.textContent = `source ${formatTime(duration)}`;
    setPhase('waveform');
    updateLabels();
    requestAnimationFrame(draw);
  }

  useSelection.addEventListener('click', () => choose(false));
  useWhole.addEventListener('click', () => choose(true));
  cancel.addEventListener('click', cancelSheet);

  root.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key !== 'Escape') return;
    event.preventDefault();
    cancelSheet();
  });

  canvas.addEventListener('pointerdown', (event) => {
    if (phase !== 'waveform') return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const distanceToStart = Math.abs(x - xFor(start));
    const distanceToEnd = Math.abs(x - xFor(end));
    const nearest = Math.min(distanceToStart, distanceToEnd);
    if (nearest > HANDLE_HIT) return;
    drag = distanceToStart <= distanceToEnd ? 'start' : 'end';
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!drag || phase !== 'waveform') return;
    const t = timeAt(event.clientX);
    if (drag === 'start') start = Math.min(Math.max(0, t), end - gap());
    else end = Math.max(Math.min(duration, t), start + gap());
    updateLabels();
    draw();
  });

  const stopDrag = (event: PointerEvent): void => {
    if (!drag) return;
    drag = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);

  const observer = new ResizeObserver(() => draw());
  observer.observe(canvas);
  window.addEventListener('resize', () => draw());

  async function run(prepare: () => Promise<TrimData>): Promise<TrimChoice | null> {
    if (!root.hidden) closeSheet();
    const my = ++token;
    settled = false;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    duration = 0;
    start = 0;
    end = 0;
    peaks = null;
    sub.textContent = 'screen recording';
    setPhase('reading');
    root.hidden = false;
    root.focus({ preventScroll: true });

    const result = new Promise<TrimChoice | null>((resolve, reject) => {
      resolveChoice = resolve;
      rejectChoice = reject;
    });

    void prepare().then(
      (data) => {
        if (my !== token || settled || phase !== 'reading') return;
        showWaveform(data);
      },
      (error: unknown) => {
        if (my !== token || settled) return;
        settled = true;
        resolveChoice = null;
        const reject = rejectChoice;
        rejectChoice = null;
        hide();
        restoreFocus();
        reject?.(error);
      },
    );

    return result;
  }

  return { root, run, close: closeSheet };
}
