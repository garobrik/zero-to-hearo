const VIDEO_EXTENSIONS = new Set(['.mov', '.mp4', '.m4v', '.webm', '.mkv']);

export type ExtractErrorKind = 'no-audio' | 'unreadable';

export class ExtractError extends Error {
  readonly kind: ExtractErrorKind;

  constructor(kind: ExtractErrorKind, message: string) {
    super(message);
    this.name = 'ExtractError';
    this.kind = kind;
  }
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

export function isVideoFile(file: File | (Blob & { name?: string })): boolean {
  const type = (file.type || '').toLowerCase();
  if (type === 'audio/mp4' || type.startsWith('audio/')) return false;
  if (type.startsWith('video/')) return true;
  const name = 'name' in file && typeof file.name === 'string' ? file.name : '';
  return VIDEO_EXTENSIONS.has(extensionOf(name));
}

export interface ExtractOptions {
  start?: number;
  end?: number;
}

let mediabunny: Promise<typeof import('mediabunny')> | null = null;

function loadMediabunny(): Promise<typeof import('mediabunny')> {
  // kept out of the main bundle until a screen recording is actually imported
  mediabunny ??= import('mediabunny');
  return mediabunny;
}

export async function extractAudioTrack(source: Blob, opts: ExtractOptions = {}): Promise<Blob> {
  const { Input, BlobSource, ALL_FORMATS, Conversion, Output, Mp4OutputFormat, BufferTarget } =
    await loadMediabunny();

  const input = new Input({ source: new BlobSource(source), formats: ALL_FORMATS });
  try {
    let readable = false;
    try {
      readable = await input.canRead();
    } catch {
      readable = false;
    }
    if (!readable) throw new ExtractError('unreadable', 'unreadable media');

    const audioTracks = await input.getAudioTracks();
    if (audioTracks.length === 0) throw new ExtractError('no-audio', 'no audio track');

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });
    const trim =
      opts.start !== undefined || opts.end !== undefined
        ? { start: opts.start, end: opts.end }
        : undefined;
    const conversion = await Conversion.init({
      input,
      output,
      video: () => ({ discard: true }),
      trim,
      showWarnings: false,
    });

    if (!conversion.isValid || conversion.utilizedTracks.length === 0) {
      throw new ExtractError('unreadable', 'unreadable media');
    }

    await conversion.execute();
    if (!target.buffer) throw new ExtractError('unreadable', 'unreadable media');
    return new Blob([target.buffer], { type: 'audio/mp4' });
  } catch (error) {
    if (error instanceof ExtractError) throw error;
    throw new ExtractError('unreadable', 'unreadable media');
  } finally {
    input.dispose();
  }
}
