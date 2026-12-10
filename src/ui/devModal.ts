import { read, write } from '../lib/debugSettings';
import type { DebugSettings } from '../lib/debugSettings';
import { el } from './dom';

export interface DevModal {
  root: HTMLElement;
  open(): void;
  close(): void;
}

const OPTIONS: { key: keyof DebugSettings; label: string }[] = [
  { key: 'readout', label: 'show readout' },
  { key: 'mono', label: 'mono' },
  { key: 'cheap', label: 'cheaper preset' },
  { key: 'keepAlive', label: 'silent loop' },
];

export function mountDevModal(onChange: (settings: DebugSettings) => void): DevModal {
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
      onChange(settings);
    });
    const row = el(
      'label',
      { class: 'dev-option' },
      input,
      el('span', { class: 'dev-option-label', text: option.label }),
    );
    return { key: option.key, input, row };
  });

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
      el(
        'div',
        { class: 'dev-options' },
        boxes.map((box) => box.row),
      ),
      el('p', { class: 'dev-modal-note', text: 'engine switches apply on reload' }),
      el('div', { class: 'dev-modal-actions' }, reload, closeButton),
    ),
  );

  function sync(): void {
    for (const box of boxes) box.input.checked = settings[box.key];
  }

  function open(): void {
    settings = read();
    sync();
    modal.hidden = false;
    closeButton.focus();
  }

  function close(): void {
    modal.hidden = true;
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
