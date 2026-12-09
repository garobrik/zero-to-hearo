const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,4}$/;
const TRACK_NUMBER = /^\d{1,3}(?:\s*[.\-–—]\s*|\s+)/;
const MAX_TITLE = 120;
const MAX_DOWNLOAD = 80;

function stripControls(value: string, replacement: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? replacement : char;
  }
  return out;
}

export function titleFromFileName(name: string): string {
  const stem = name.trim().replace(EXTENSION, '');
  const spaced = stem.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const title = spaced.replace(TRACK_NUMBER, '').trim();
  return title.length > 0 ? title : 'untitled';
}

export function cleanTitle(raw: string): string | null {
  const flat = stripControls(raw, ' ').replace(/\s+/g, ' ').trim();
  const capped = Array.from(flat).slice(0, MAX_TITLE).join('').trim();
  return capped.length > 0 ? capped : null;
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return '';
  const extension = fileName.slice(dot);
  return /^\.[A-Za-z0-9]{1,8}$/.test(extension) ? extension : '';
}

export function downloadName(title: string, fileName: string): string {
  const extension = extensionOf(fileName);
  const limit = Math.max(1, MAX_DOWNLOAD - extension.length);
  const stem = Array.from(
    stripControls(title, '-')
      .replace(/[/\\:*?"<>|]/g, '-')
      .replace(/[-\s–—]+/g, '-')
      .replace(/^-+|-+$/g, ''),
  )
    .slice(0, limit)
    .join('')
    .replace(/-+$/g, '');
  return `${stem.length > 0 ? stem : 'audio'}${extension}`;
}
