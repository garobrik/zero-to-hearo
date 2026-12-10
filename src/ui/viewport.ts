export function fitViewport(root: HTMLElement): () => void {
  let frame = 0;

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

  const viewport = window.visualViewport;
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  apply();

  return () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', schedule);
  };
}
