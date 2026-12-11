export function fitViewport(root: HTMLElement): () => void {
  let frame = 0;
  let scrollFrame = 0;

  function apply(): void {
    frame = 0;
    const viewport = window.visualViewport;
    const height = Math.round(viewport?.height ?? window.innerHeight);
    const width = Math.round(viewport?.width ?? window.innerWidth);
    root.style.setProperty('--app-height', `${height}px`);
    root.style.setProperty('--app-width', `${width}px`);
  }

  function schedule(): void {
    if (frame === 0) frame = requestAnimationFrame(apply);
  }

  // WebKit can scroll a fixed-element page by the status-bar height after rotation
  function resetScroll(): void {
    if (scrollFrame !== 0) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      window.scrollTo(0, 0);
    });
  }

  function viewportChanged(): void {
    schedule();
    resetScroll();
  }

  const viewport = window.visualViewport;
  window.addEventListener('resize', viewportChanged);
  window.addEventListener('orientationchange', viewportChanged);
  window.addEventListener('scroll', resetScroll);
  viewport?.addEventListener('resize', viewportChanged);
  viewport?.addEventListener('scroll', schedule);
  apply();

  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    if (scrollFrame !== 0) cancelAnimationFrame(scrollFrame);
    frame = 0;
    scrollFrame = 0;
    window.removeEventListener('resize', viewportChanged);
    window.removeEventListener('orientationchange', viewportChanged);
    window.removeEventListener('scroll', resetScroll);
    viewport?.removeEventListener('resize', viewportChanged);
    viewport?.removeEventListener('scroll', schedule);
  };
}
