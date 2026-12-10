import { formatBytes, formatTime } from '../lib/format';
import { cleanTitle, titleFromFileName } from '../lib/trackTitle';
import type { AppState, TrackRecord } from '../state';
import { el } from './dom';

export interface LibraryUsage {
  usedBytes: number;
  persisted: boolean;
}

export interface ImportOptions {
  title?: string;
}

export interface LibraryActions {
  load(id: string): void;
  remove(id: string): void;
  rename(id: string, title: string): void;
  download(id: string): void;
  import(files: File[], options?: ImportOptions): void;
  open(): void;
  close(): void;
  dev(): void;
  persist(): Promise<void>;
  usage(): Promise<LibraryUsage>;
}

export interface LibraryView {
  root: HTMLElement;
  overlay: HTMLElement;
  render(state: AppState): void;
  refreshUsage(): Promise<void>;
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
  const headingLine = el('div', { class: 'lib-heading-line' }, title, subtitle);
  const head = el(
    'header',
    { class: 'lib-head' },
    el('div', { class: 'lib-heading' }, headingLine, errorLine),
    close,
  );

  const list = el('div', { class: 'lib-list' });
  const emptyTitle = el('p', { class: 'lib-empty-title', text: 'no audio yet' });
  const emptyNote = el('p', {
    class: 'lib-empty-note',
    text: 'drop files anywhere — screen recordings too',
  });
  const empty = el('div', { class: 'lib-empty' }, emptyTitle, emptyNote);

  const input = el('input', {
    class: 'lib-input',
    attrs: {
      type: 'file',
      multiple: '',
      accept: 'audio/*,video/*,.mp3,.m4a,.wav,.ogg,.oga,.opus,.flac,.aac,.mp4,.mov,.m4v,.webm',
      hidden: '',
    },
  });
  const add = el('button', {
    class: 'lib-add',
    text: 'add audio files',
    attrs: { type: 'button' },
  });
  const storage = el('p', { class: 'lib-storage' });
  const footMain = el('div', { class: 'lib-foot-main' }, storage, add);

  const nameLabel = el('label', {
    class: 'lib-name-label',
    text: 'name this piece',
    attrs: { for: 'lib-name-input' },
  });
  const nameInput = el('input', {
    class: 'lib-name-input',
    attrs: {
      id: 'lib-name-input',
      type: 'text',
      maxlength: '120',
      autocomplete: 'off',
      spellcheck: 'false',
      enterkeyhint: 'done',
    },
  });
  const nameAdd = el('button', {
    class: 'lib-name-add',
    text: 'add',
    attrs: { type: 'button' },
  });
  const nameCancel = el('button', {
    class: 'lib-name-cancel',
    text: 'cancel',
    attrs: { type: 'button' },
  });
  const nameRow = el(
    'div',
    { class: 'lib-name', attrs: { hidden: '' } },
    nameLabel,
    nameInput,
    el('div', { class: 'lib-name-actions' }, nameAdd, nameCancel),
  );

  // the readout is the only instrument on a phone, so the heading opens its settings
  // the window spans four one-second gaps so a tap pace that iOS will not zoom can still count
  const TAP_COUNT = 5;
  const TAP_WINDOW_MS = 6000;
  let taps: number[] = [];
  title.addEventListener('click', () => {
    const now = performance.now();
    taps = taps.filter((at) => now - at < TAP_WINDOW_MS);
    taps.push(now);
    if (taps.length < TAP_COUNT) return;
    taps = [];
    actions.dev();
  });

  const foot = el('footer', { class: 'lib-foot' }, footMain, nameRow);

  const modalTitle = el('p', {
    class: 'lib-modal-title',
    attrs: { id: 'lib-modal-title' },
  });
  const modalCancel = el('button', {
    class: 'lib-modal-cancel',
    text: 'cancel',
    attrs: { type: 'button' },
  });
  const modalDelete = el('button', {
    class: 'lib-modal-delete',
    text: 'delete',
    attrs: { type: 'button' },
  });
  const modal = el(
    'div',
    {
      class: 'lib-modal',
      attrs: {
        hidden: '',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'lib-modal-title',
      },
    },
    el(
      'div',
      { class: 'lib-modal-panel' },
      modalTitle,
      el('div', { class: 'lib-modal-actions' }, modalCancel, modalDelete),
    ),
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
    modal,
  );

  const overlay = el(
    'div',
    { class: 'dropzone', attrs: { hidden: '', 'aria-hidden': 'true' } },
    el('p', { class: 'dropzone-label', text: 'drop to add' }),
  );

  let usage: LibraryUsage = { usedBytes: 0, persisted: false };
  let lastTracks: TrackRecord[] | null = null;
  let lastCurrent: string | null | undefined;
  let lastState: AppState | null = null;
  let wasOpen = false;
  let lastSubtitle = '';
  let pending: File | null = null;
  let naming = false;
  let modalRecord: TrackRecord | null = null;
  let modalOpener: HTMLButtonElement | null = null;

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

  function syncStorage(): void {
    if (!storage.isConnected) return;
    storage.classList.remove('is-stacked');
    const parts = [...storage.querySelectorAll<HTMLElement>('.lib-storage-part')];
    const dot = storage.querySelector<HTMLElement>('.lib-storage-dot');
    if (parts.length < 2) return;
    const gap = parseFloat(getComputedStyle(storage).columnGap) || 0;
    const partWidth = parts.reduce((sum, part) => sum + part.getBoundingClientRect().width, 0);
    const dotWidth = dot ? dot.getBoundingClientRect().width : 0;
    const needed = partWidth + dotWidth + gap * 2;
    if (needed > storage.clientWidth + 1) storage.classList.add('is-stacked');
  }

  function updateStorage(): void {
    storage.replaceChildren();
    storage.append(
      el('span', {
        class: 'lib-storage-part',
        text: `${formatBytes(usage.usedBytes)} cached`,
      }),
    );
    storage.append(
      el('span', { class: 'lib-storage-dot', text: '·', attrs: { 'aria-hidden': 'true' } }),
    );
    if (usage.persisted) {
      storage.append(el('span', { class: 'lib-storage-part', text: 'persistent storage granted' }));
    } else {
      const button = el('button', {
        class: 'lib-persist lib-storage-part',
        text: 'grant persistent storage',
        attrs: { type: 'button' },
      });
      button.addEventListener('click', () => {
        void actions.persist().then(() => refreshUsage());
      });
      storage.append(button);
    }
    syncStorage();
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

  function setNameMode(on: boolean, file: File | null): void {
    const changed = naming !== on;
    naming = on;
    pending = on ? file : null;
    footMain.hidden = on;
    nameRow.hidden = !on;
    if (!on || !file) return;
    nameInput.value = titleFromFileName(file.name);
    if (changed) nameInput.focus();
    nameInput.select();
  }

  function beginNaming(file: File): void {
    setNameMode(true, file);
  }

  function cancelNaming(): void {
    setNameMode(false, null);
    nameInput.value = '';
  }

  function submitName(): void {
    const titleValue = cleanTitle(nameInput.value);
    if (!titleValue || !pending) {
      nameInput.focus();
      return;
    }
    const file = pending;
    cancelNaming();
    actions.import([file], { title: titleValue });
  }

  function openDelete(record: TrackRecord, opener: HTMLButtonElement): void {
    modalRecord = record;
    modalOpener = opener;
    modalTitle.textContent = `delete “${record.title}”?`;
    modal.hidden = false;
    modalCancel.focus();
  }

  function closeDelete(restoreFocus: boolean): void {
    if (modal.hidden) return;
    modal.hidden = true;
    const opener = modalOpener;
    modalRecord = null;
    modalOpener = null;
    if (restoreFocus && opener?.isConnected) opener.focus();
  }

  function confirmDelete(): void {
    const record = modalRecord;
    closeDelete(false);
    if (record) actions.remove(record.id);
    (add.disabled ? close : add).focus();
  }

  function row(record: TrackRecord, currentId: string | null): HTMLElement {
    const name = el('span', { class: 'lib-row-title', text: record.title });
    name.classList.toggle('is-current', record.id === currentId);
    const metaText = `${formatTime(record.durationSec)} · ${formatBytes(record.bytes)}`;
    const meta = el('button', {
      class: 'lib-row-meta',
      text: metaText,
      attrs: {
        type: 'button',
        'aria-label': `load ${record.title}, ${metaText}`,
        'data-label': metaText,
      },
    });
    meta.addEventListener('click', () => actions.load(record.id));
    const load = el(
      'button',
      { class: 'lib-load', attrs: { type: 'button', 'aria-label': `load ${record.title}` } },
      name,
    );
    load.addEventListener('click', () => actions.load(record.id));

    const renameInput = el('input', {
      class: 'lib-rename-input',
      attrs: {
        type: 'text',
        'aria-label': `rename ${record.title}`,
        maxlength: '120',
        autocomplete: 'off',
        spellcheck: 'false',
        hidden: '',
      },
    });
    renameInput.value = record.title;
    const titleLine = el('div', { class: 'lib-title-line' }, load, renameInput);

    const rename = el('button', {
      class: 'lib-rename',
      text: 'rename',
      attrs: { type: 'button', 'aria-label': `rename ${record.title}` },
    });
    const download = el('button', {
      class: 'lib-download',
      text: 'download',
      attrs: { type: 'button', 'aria-label': `download ${record.title}` },
    });
    const remove = el('button', {
      class: 'lib-del',
      text: 'delete',
      attrs: { type: 'button', 'aria-label': `delete ${record.title}` },
    });

    let restoring = false;

    const finishRename = (commit: boolean): void => {
      if (renameInput.hidden || restoring) return;
      restoring = true;
      const next = commit ? cleanTitle(renameInput.value) : null;
      renameInput.hidden = true;
      load.hidden = false;
      rename.disabled = false;
      if (next && next !== record.title) {
        name.textContent = next;
        load.setAttribute('aria-label', `load ${next}`);
        rename.setAttribute('aria-label', `rename ${next}`);
        renameInput.setAttribute('aria-label', `rename ${next}`);
        meta.setAttribute('aria-label', `load ${next}, ${metaText}`);
        actions.rename(record.id, next);
      }
      restoring = false;
      rename.focus();
    };

    rename.addEventListener('click', () => {
      renameInput.value = record.title;
      load.hidden = true;
      renameInput.hidden = false;
      rename.disabled = true;
      renameInput.focus();
      renameInput.select();
    });
    renameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        finishRename(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finishRename(false);
      }
    });
    renameInput.addEventListener('blur', () => finishRename(true));

    download.addEventListener('click', () => actions.download(record.id));
    remove.addEventListener('click', () => openDelete(record, remove));

    return el(
      'div',
      { class: 'lib-row', attrs: { 'data-id': record.id } },
      titleLine,
      el(
        'div',
        { class: 'lib-meta-line' },
        meta,
        el('div', { class: 'lib-actions' }, rename, download, remove),
      ),
    );
  }

  // updated in place so the loading row is never rebuilt under the pointer
  function markLoading(loadingId: string | null): void {
    for (const node of list.querySelectorAll<HTMLElement>('.lib-row')) {
      const busy = loadingId !== null && node.dataset.id === loadingId;
      const inert = loadingId !== null && !busy;
      const load = node.querySelector<HTMLButtonElement>('.lib-load');
      const meta = node.querySelector<HTMLButtonElement>('.lib-row-meta');
      const remove = node.querySelector<HTMLButtonElement>('.lib-del');
      const rename = node.querySelector<HTMLButtonElement>('.lib-rename');
      const download = node.querySelector<HTMLButtonElement>('.lib-download');
      node.classList.toggle('is-loading', busy);
      node.setAttribute('aria-busy', String(busy));
      if (load) {
        load.disabled = inert || busy;
        load.setAttribute('aria-busy', String(busy));
      }
      if (meta) {
        meta.disabled = inert || busy;
        meta.textContent = busy ? 'reading…' : (meta.dataset.label ?? '');
      }
      if (remove) remove.disabled = busy;
      if (rename) rename.disabled = busy;
      if (download) download.disabled = busy;
    }
  }

  function rebuild(state: AppState): void {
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
    if (!state.libraryOpen) {
      closeDelete(false);
      if (naming) cancelNaming();
    }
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
  modalCancel.addEventListener('click', () => closeDelete(true));
  modalDelete.addEventListener('click', confirmDelete);
  modal.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDelete(true);
      return;
    }
    if (event.key !== 'Tab') return;
    const first = modalCancel;
    const last = modalDelete;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  add.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0) return;
    if (files.length === 1) beginNaming(files[0]!);
    else actions.import(files);
  });

  nameAdd.addEventListener('click', submitName);
  nameCancel.addEventListener('click', cancelNaming);
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitName();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelNaming();
    }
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
    if (files.length === 0) return;
    if (files.length === 1) {
      const alreadyOpen = lastState?.libraryOpen ?? false;
      if (!alreadyOpen) actions.open();
      beginNaming(files[0]!);
    } else {
      actions.import(files);
    }
  });

  const storageObserver = new ResizeObserver(() => syncStorage());
  storageObserver.observe(storage);
  void document.fonts.ready.then(() => syncStorage()).catch(() => undefined);

  return { root, overlay, render, refreshUsage };
}
