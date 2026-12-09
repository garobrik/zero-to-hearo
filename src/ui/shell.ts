import { speedLabel } from '../lib/format';
import { el } from './dom';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag) as SVGElementTagNameMap[K];
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
}

function playIcon(): SVGSVGElement {
  const node = svgEl('svg', {
    class: 'play-icon',
    viewBox: '0 0 24 24',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const play = svgEl('g', { class: 'icon-play' });
  play.appendChild(
    svgEl('path', {
      d: 'M 8 4.8 L 19.4 12 L 8 19.2 Z',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '3',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'vector-effect': 'non-scaling-stroke',
    }),
  );
  const pause = svgEl('g', { class: 'icon-pause' });
  pause.appendChild(
    svgEl('path', {
      d: 'M 9.2 5 L 9.2 19 M 14.8 5 L 14.8 19',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '3',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'vector-effect': 'non-scaling-stroke',
    }),
  );
  node.append(play, pause);
  return node;
}

export interface ShellRefs {
  root: HTMLElement;
  header: HTMLElement;
  title: HTMLElement;
  titleText: HTMLButtonElement;
  meta: HTMLElement;
  libOpen: HTMLButtonElement;
  speeds: HTMLButtonElement[];
  speedGroup: HTMLElement;
  transport: HTMLElement;
  speedBar: HTMLElement;
  skipBack: HTMLButtonElement;
  play: HTMLButtonElement;
  skipFwd: HTMLButtonElement;
  scrub: HTMLElement;
  canvas: HTMLCanvasElement;
  elapsed: HTMLElement;
  total: HTMLElement;
}

export const SPEEDS = [0.33, 0.5, 0.6, 0.75, 0.9, 1] as const;

export function mountShell(root: HTMLElement): ShellRefs {
  const titleText = el('button', {
    class: 'title-btn',
    text: 'nothing loaded',
    attrs: { type: 'button' },
  });
  const title = el('h1', { class: 'title' }, titleText);
  const meta = el('span', { class: 'meta', attrs: { role: 'status', 'aria-live': 'polite' } });
  const libOpen = el('button', {
    class: 'lib-open',
    text: 'library →',
    attrs: { type: 'button', 'aria-label': 'library' },
  });
  const titleLine = el('div', { class: 'header-line' }, title, libOpen);

  const speeds = SPEEDS.map((value) =>
    el('button', {
      class: 'speed',
      text: speedLabel(value),
      attrs: {
        type: 'button',
        role: 'radio',
        'aria-checked': 'false',
        'aria-label': `playback speed ${value}`,
      },
    }),
  );
  const speedGroup = el(
    'div',
    { class: 'speeds', attrs: { role: 'radiogroup', 'aria-label': 'playback speed' } },
    speeds,
  );
  const speedBar = el(
    'div',
    { class: 'speed-bar row', attrs: { 'data-row': 'speed' } },
    speedGroup,
  );

  const header = el(
    'header',
    { class: 'header row', attrs: { 'data-row': 'header' } },
    titleLine,
    meta,
  );

  const skipBack = el('button', {
    class: 'skip',
    text: '−5s',
    attrs: { type: 'button', 'aria-label': 'skip back 5 seconds' },
  });
  const play = el(
    'button',
    {
      class: 'play',
      attrs: {
        type: 'button',
        'aria-label': 'play',
        'data-state': 'paused',
      },
    },
    playIcon(),
  );
  const skipFwd = el('button', {
    class: 'skip',
    text: '+5s',
    attrs: { type: 'button', 'aria-label': 'skip forward 5 seconds' },
  });
  const transport = el(
    'div',
    { class: 'transport row', attrs: { 'data-row': 'transport' } },
    skipBack,
    play,
    skipFwd,
  );

  const elapsed = el('span', { class: 'time elapsed', text: '0:00' });
  const total = el('span', { class: 'time total', text: '0:00' });
  const canvas = el('canvas', {
    class: 'wave',
    attrs: {
      role: 'slider',
      'aria-label': 'playhead',
      'aria-valuemin': '0',
      'aria-valuemax': '0',
      'aria-valuenow': '0',
      'aria-valuetext': '0 minutes 0 seconds',
      tabindex: '0',
    },
  });
  const scrub = el(
    'div',
    { class: 'scrub row is-empty', attrs: { 'data-row': 'scrubber' } },
    elapsed,
    canvas,
    total,
  );

  root.replaceChildren(header, transport, speedBar, scrub);

  return {
    root,
    header,
    title,
    titleText,
    meta,
    libOpen,
    speeds,
    speedGroup,
    transport,
    speedBar,
    skipBack,
    play,
    skipFwd,
    scrub,
    canvas,
    elapsed,
    total,
  };
}
