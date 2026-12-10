const TAP_COUNT = 5;
const TAP_WINDOW_MS = 6000;

export function onQuintupleTap(element: HTMLElement, fn: () => void): void {
  let taps: number[] = [];
  element.addEventListener('click', () => {
    const now = performance.now();
    taps = taps.filter((at) => now - at < TAP_WINDOW_MS);
    taps.push(now);
    if (taps.length < TAP_COUNT) return;
    taps = [];
    fn();
  });
}
