import { read, write } from '../lib/debugSettings';
import type { DebugRate } from '../lib/debugSettings';
import type { DebugReadout } from './debug';
import { el } from './dom';

export interface DevModal {
  root: HTMLElement;
  open(): void;
  close(): void;
}

type BoolKey = 'mono' | 'cheap' | 'keepAlive' | 'bigHop' | 'smallBlock' | 'directFeed';

const OPTIONS: { key: BoolKey; label: string }[] = [
  { key: 'mono', label: 'mono' },
  { key: 'cheap', label: 'cheaper preset' },
  { key: 'keepAlive', label: 'silent loop' },
  { key: 'bigHop', label: 'bigger hop' },
  { key: 'smallBlock', label: 'smaller block' },
  { key: 'directFeed', label: 'direct feed' },
];

const RATES: { value: DebugRate; label: string }[] = [
  { value: 'native', label: 'native' },
  { value: '32000', label: '32 k' },
  { value: '24000', label: '24 k' },
];

export function mountDevModal(readout: DebugReadout): DevModal {
  let settings = read();

  const boxes = OPTIONS.map((option) => {
    const input = el('input', {
      class: 'dev-check',
      attrs: { type: 'checkbox', 'data-key': option.key },
    });
    input.addEventListener('change', () => {
      const next = { ...settings };
      next[option.key] = input.checked;
      settings = next;
      write(settings);
    });
    const row = el(
      'label',
      { class: 'dev-option' },
      input,
      el('span', { class: 'dev-option-label', text: option.label }),
    );
    return { key: option.key, input, row };
  });

  const rates = RATES.map((rate) => {
    const input = el('input', {
      class: 'dev-radio',
      attrs: {
        type: 'radio',
        name: 'dev-rate',
        value: rate.value,
        'data-rate': rate.value,
      },
    });
    input.addEventListener('change', () => {
      if (!input.checked) return;
      settings = { ...settings, rate: rate.value };
      write(settings);
    });
    return {
      value: rate.value,
      input,
      row: el('label', { class: 'dev-radio-option' }, input, rate.label),
    };
  });

  const optionRows = [
    ...[0, 2, 4].map((start) =>
      el(
        'div',
        { class: 'dev-option-pair' },
        boxes.slice(start, start + 2).map((box) => box.row),
      ),
    ),
    el(
      'div',
      { class: 'dev-rate' },
      el('span', { class: 'dev-rate-label', text: 'sample rate' }),
      el(
        'div',
        {
          class: 'dev-rate-group',
          attrs: { role: 'radiogroup', 'aria-label': 'sample rate' },
        },
        rates.map((rate) => rate.row),
      ),
    ),
  ];

  const closeButton = el('button', {
    class: 'dev-modal-close',
    text: 'close',
    attrs: { type: 'button' },
  });
  const reload = el('button', {
    class: 'dev-modal-reload',
    text: 'reload',
    attrs: { type: 'button' },
  });

  const modal = el(
    'div',
    {
      class: 'dev-modal',
      attrs: {
        hidden: '',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'dev-modal-title',
      },
    },
    el(
      'div',
      { class: 'dev-modal-panel' },
      el('p', {
        class: 'dev-modal-title',
        text: 'debug',
        attrs: { id: 'dev-modal-title' },
      }),
      readout.element,
      el('div', { class: 'dev-options' }, optionRows),
      el('p', { class: 'dev-modal-note', text: 'engine switches apply on reload' }),
      el('div', { class: 'dev-modal-actions' }, reload, closeButton),
    ),
  );

  function sync(): void {
    for (const box of boxes) box.input.checked = settings[box.key];
    for (const rate of rates) rate.input.checked = rate.value === settings.rate;
  }

  function open(): void {
    settings = read();
    sync();
    modal.hidden = false;
    readout.open();
    closeButton.focus();
  }

  function close(): void {
    modal.hidden = true;
    readout.close();
  }

  closeButton.addEventListener('click', () => close());
  reload.addEventListener('click', () => window.location.reload());
  modal.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const first = boxes[0]!.input;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      closeButton.focus();
    } else if (!event.shiftKey && document.activeElement === closeButton) {
      event.preventDefault();
      first.focus();
    }
  });

  return { root: modal, open, close };
}
