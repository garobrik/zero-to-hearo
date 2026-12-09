const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,4}$/;
const TRACK_NUMBER = /^\d{1,3}(?:\s*[.\-–—]\s*|\s+)/;

export function titleFromFileName(name: string): string {
  const stem = name.trim().replace(EXTENSION, '');
  const spaced = stem.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const title = spaced.replace(TRACK_NUMBER, '').trim();
  return title.length > 0 ? title : 'untitled';
}
