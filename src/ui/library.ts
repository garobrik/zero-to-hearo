import { formatBytes, formatTime } from '../lib/format';
import type { AppState, TrackRecord } from '../state';
import { el } from './dom';
import { shortMime } from './render';

export interface LibraryUsage {
  usedBytes: number;
  persisted: boolean;
}

export interface LibraryActions {
  load(id: string): void;
  remove(id: string): void;
  import(files: File[]): void;
  close(): void;
  persist(): Promise<void>;
  usage(): Promise<LibraryUsage>;
}

export interface LibraryView {
  root: HTMLElement;
  overlay: HTMLElement;
  render(state: AppState): void;
  refreshUsage(): Promise<void>;
}

function addedLabel(timestamp: number): string {
  const minutes = Math.floor(Math.max(0, Date.now() - timestamp) / 60_000);
  if (minutes < 1) return 'added just now';
  if (minutes < 60) return `added ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `added ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `added ${days} day${days === 1 ? '' : 's'} ago`;
}

export function mountLibrary(actions: LibraryActions): LibraryView {
  const title = el('h2', { class: 'lib-title', text: 'library' });
  const subtitle = el('p', {
    class: 'lib-sub',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const errorLine = el('p', {
    class: 'lib-error',
    attrs: { hidden: '', role: 'status' },
  });
  const close = el('button', {
    class: 'lib-close',
    text: 'close ×',
    attrs: { type: 'button', 'aria-label': 'close library' },
  });
  const head = el(
    'header',
    { class: 'lib-head' },
    el('div', { class: 'lib-heading' }, title, subtitle, errorLine),
    close,
  );

  const list = el('div', { class: 'lib-list' });
  const emptyTitle = el('p', { class: 'lib-empty-title', text: 'no audio yet' });
  const emptyNote = el('p', { class: 'lib-empty-note', text: 'drop files anywhere' });
  const empty = el('div', { class: 'lib-empty' }, emptyTitle, emptyNote);

  const input = el('input', {
    class: 'lib-input',
    attrs: {
      type: 'file',
      multiple: '',
      accept: 'audio/*,.mp3,.m4a,.wav,.ogg,.opus,.flac,.aac',
      hidden: '',
    },
  });
  const add = el('button', {
    class: 'lib-add',
    text: 'add audio files',
    attrs: { type: 'button' },
  });
  const storage = el('p', { class: 'lib-storage' });
  const foot = el(
    'footer',
    { class: 'lib-foot' },
    el('div', { class: 'lib-foot-main' }, storage, add),
  );

  const root = el(
    'section',
    {
      class: 'library',
      attrs: { hidden: '', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'library' },
    },
    head,
    list,
    foot,
    input,
  );

  const overlay = el(
    'div',
    { class: 'dropzone', attrs: { hidden: '', 'aria-hidden': 'true' } },
    el('p', { class: 'dropzone-label', text: 'drop to add' }),
  );

  const arming = new Map<string, number>();
  let usage: LibraryUsage = { usedBytes: 0, persisted: false };
  let lastTracks: TrackRecord[] | null = null;
  let lastCurrent: string | null | undefined;
  let lastState: AppState | null = null;
  let wasOpen = false;
  let lastSubtitle = '';

  function clearArming(): void {
    for (const timer of arming.values()) window.clearTimeout(timer);
    arming.clear();
  }

  function updateSubtitle(): void {
    if (!lastState) return;
    const loading = lastState.loadingId;
    const busy = loading ? lastState.tracks.find((track) => track.id === loading) : undefined;
    const text = busy
      ? `reading ${busy.title}…`
      : `${lastState.tracks.length} ${lastState.tracks.length === 1 ? 'piece' : 'pieces'}`;
    if (text === lastSubtitle) return;
    lastSubtitle = text;
    subtitle.textContent = text;
  }

  function updateStorage(): void {
    storage.replaceChildren();
    storage.append(
      el('span', {
        class: 'lib-storage-note',
        text: `${formatBytes(usage.usedBytes)} cached · `,
      }),
    );
    if (usage.persisted) {
      storage.append(el('span', { class: 'lib-storage-note', text: 'persistent storage granted' }));
      return;
    }
    const button = el('button', {
      class: 'lib-persist',
      text: 'grant persistent storage',
      attrs: { type: 'button' },
    });
    button.addEventListener('click', () => {
      void actions.persist().then(() => refreshUsage());
    });
    storage.append(button);
  }

  async function refreshUsage(): Promise<void> {
    try {
      usage = await actions.usage();
    } catch {
      usage = { usedBytes: 0, persisted: false };
    }
    updateStorage();
    updateSubtitle();
  }

  function arm(record: TrackRecord, button: HTMLButtonElement): void {
    if (arming.has(record.id)) {
      clearTimeout(arming.get(record.id));
      arming.delete(record.id);
      actions.remove(record.id);
      return;
    }
    button.textContent = 'delete';
    button.classList.add('is-armed');
    button.setAttribute('aria-label', `confirm delete ${record.title}`);
    const timer = window.setTimeout(() => {
      arming.delete(record.id);
      button.textContent = '×';
      button.classList.remove('is-armed');
      button.setAttribute('aria-label', `delete ${record.title}`);
    }, 3000);
    arming.set(record.id, timer);
  }

  function row(record: TrackRecord, currentId: string | null): HTMLElement {
    const name = el('span', { class: 'lib-row-title', text: record.title });
    name.classList.toggle('is-current', record.id === currentId);
    const metaText = `${formatTime(record.durationSec)} · ${shortMime(record.mime)} · ${formatBytes(record.bytes)} · ${addedLabel(record.addedAt)}`;
    const meta = el('span', {
      class: 'lib-row-meta',
      text: metaText,
      attrs: { 'data-label': metaText },
    });
    const load = el(
      'button',
      { class: 'lib-load', attrs: { type: 'button', 'aria-label': `load ${record.title}` } },
      name,
      meta,
    );
    load.addEventListener('click', () => actions.load(record.id));
    const remove = el('button', {
      class: 'lib-del',
      text: '×',
      attrs: { type: 'button', 'aria-label': `delete ${record.title}` },
    });
    remove.addEventListener('click', () => arm(record, remove));
    return el('div', { class: 'lib-row', attrs: { 'data-id': record.id } }, load, remove);
  }

  // updated in place so the loading row is never rebuilt under the pointer
  function markLoading(loadingId: string | null): void {
    for (const node of list.querySelectorAll<HTMLElement>('.lib-row')) {
      const busy = loadingId !== null && node.dataset.id === loadingId;
      const inert = loadingId !== null && !busy;
      const load = node.querySelector<HTMLButtonElement>('.lib-load');
      const meta = node.querySelector<HTMLElement>('.lib-row-meta');
      const remove = node.querySelector<HTMLButtonElement>('.lib-del');
      node.classList.toggle('is-loading', busy);
      node.setAttribute('aria-busy', String(busy));
      if (load) {
        load.disabled = inert || busy;
        load.setAttribute('aria-busy', String(busy));
      }
      if (remove) remove.disabled = busy;
      if (meta) meta.textContent = busy ? 'reading…' : (meta.dataset.label ?? '');
    }
  }

  function rebuild(state: AppState): void {
    clearArming();
    list.replaceChildren();
    if (state.tracks.length === 0) {
      list.append(empty);
      return;
    }
    for (const record of state.tracks) list.append(row(record, state.currentId));
    markLoading(state.loadingId);
  }

  function render(state: AppState): void {
    lastState = state;
    root.hidden = !state.libraryOpen;
    if (state.libraryOpen && !wasOpen) void refreshUsage();
    wasOpen = state.libraryOpen;
    errorLine.hidden = !state.error;
    errorLine.textContent = state.error ?? '';
    if (state.tracks !== lastTracks || state.currentId !== lastCurrent) {
      lastTracks = state.tracks;
      lastCurrent = state.currentId;
      rebuild(state);
    } else {
      markLoading(state.loadingId);
    }
    add.disabled = state.loadingId !== null;
    updateSubtitle();
  }

  close.addEventListener('click', () => actions.close());
  add.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length > 0) actions.import(files);
  });

  let dragDepth = 0;
  const hasFiles = (event: DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const setDragging = (on: boolean): void => {
    overlay.hidden = !on;
    if (!on) dragDepth = 0;
  };

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    setDragging(true);
  });
  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDragging(false);
  });
  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files ?? []);
    setDragging(false);
    if (files.length > 0) actions.import(files);
  });

  return { root, overlay, render, refreshUsage };
}
