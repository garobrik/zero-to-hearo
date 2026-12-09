import { envelopePath, squigglePath } from '../lib/noodle';

export interface WaveformOptions {
  peaks?: Float32Array | null;
  progress: number;
  seed: string;
}

const EMPTY_LABEL = 'add audio to begin';

export function drawWaveform(canvas: HTMLCanvasElement, o: WaveformOptions): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return;

  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const backingWidth = Math.max(1, Math.round(width * dpr));
  const backingHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== backingWidth) canvas.width = backingWidth;
  if (canvas.height !== backingHeight) canvas.height = backingHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const color = getComputedStyle(canvas).color;
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const unplayedAlpha = dark ? 0.34 : 0.28;
  const progress = Number.isFinite(o.progress) ? Math.min(1, Math.max(0, o.progress)) : 0;
  const peaks = o.peaks;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (!peaks || peaks.length < 2) {
    ctx.font = 'italic 15px "Literata", ui-serif, Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textWidth = ctx.measureText(EMPTY_LABEL).width;
    const centerX = width / 2;
    const gapLeft = Math.max(0, centerX - textWidth / 2 - 14);
    const gapRight = Math.max(0, width - (centerX + textWidth / 2 + 14));
    ctx.globalAlpha = 0.22;
    if (gapLeft > 0) {
      ctx.stroke(
        new Path2D(
          squigglePath(`${o.seed}-empty-l`, {
            width: gapLeft,
            height,
            humps: 2,
            amp: 4,
          }),
        ),
      );
    }
    if (gapRight > 0) {
      const right = new Path2D(
        squigglePath(`${o.seed}-empty-r`, {
          width: gapRight,
          height,
          humps: 2,
          amp: 4,
        }),
      );
      ctx.save();
      ctx.translate(width - gapRight, 0);
      ctx.stroke(right);
      ctx.restore();
    }
    ctx.globalAlpha = 0.55;
    ctx.fillText(EMPTY_LABEL, centerX, height / 2);
    ctx.globalAlpha = 1;
    return;
  }

  const buckets = Math.max(2, Math.floor(width / 2));
  const inset = 10;
  const drawHeight = Math.max(1, height - inset * 2);
  const d = envelopePath(peaks, buckets, {
    width,
    height: drawHeight,
    amp: 0.92,
    jitter: 0.5,
  });
  if (!d) return;
  const path = new Path2D(d);

  ctx.save();
  ctx.translate(0, inset);
  ctx.globalAlpha = unplayedAlpha;
  ctx.stroke(path);

  if (progress > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, -inset, progress * width, height);
    ctx.clip();
    ctx.globalAlpha = 1;
    ctx.stroke(path);
    ctx.restore();
  }
  ctx.restore();

  const x = Math.min(width - 1, Math.max(1, progress * width));
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, 4);
  ctx.lineTo(x, height - 4);
  ctx.stroke();
}
