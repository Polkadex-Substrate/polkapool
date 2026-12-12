// One still image, kept in memory for review. The preview is the exact JPEG
// sent to the Worker. Drawing pixels strips filenames, metadata and animation.
const MAX_BYTES = 2 * 1024 * 1024;
const JPEG = 'data:image/jpeg;base64,';

function snapshot(source: CanvasImageSource, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1920 / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const result = canvas.toDataURL('image/jpeg', 0.86);
  if (!result.startsWith(JPEG) || atob(result.slice(JPEG.length)).length > MAX_BYTES) throw new Error();
  return result;
}

export async function selectedImage(file: File): Promise<string> {
  if (file.size > MAX_BYTES || !['image/png', 'image/jpeg'].includes(file.type)) throw new Error();
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = file.type === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (!signature.every((byte, i) => header[i] === byte)) throw new Error();
  const image = await createImageBitmap(file);
  try { return snapshot(image, image.width, image.height); }
  finally { image.close(); }
}

// Start in the click handler so the browser still has user activation. A
// picker can outlive the dialog. Never draw a late result, even on reopen.
export async function captureScreenshot(signal: AbortSignal): Promise<string> {
  const options = { video: true, audio: false, preferCurrentTab: true };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  const video = document.createElement('video');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    signal.throwIfAborted();
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    const stopped = new Promise<never>((_, reject) => {
      timer = setTimeout(reject, 5000);
      signal.addEventListener('abort', () => reject(), { once: true });
    });
    await Promise.race([video.play(), stopped]);
    return snapshot(video, video.videoWidth, video.videoHeight);
  } finally {
    clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
}
