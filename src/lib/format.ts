export interface TimeOptions {
  centis?: boolean;
}

export function formatTime(sec: number, o: TimeOptions = {}): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  if (o.centis) {
    const total = Math.floor(safe * 100 + 1e-6);
    const cs = total % 100;
    const whole = Math.floor(total / 100);
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = whole % 60;
    const two = (n: number) => String(n).padStart(2, '0');
    const body =
      h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
    return `${body}.${two(cs)}`;
  }
  const whole = Math.floor(safe);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export function formatBytes(n: number): string {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (safe >= gb) return `${(safe / gb).toFixed(1)} GB`;
  if (safe >= mb) return `${(safe / mb).toFixed(1)} MB`;
  return `${Math.round(safe / kb)} KB`;
}
