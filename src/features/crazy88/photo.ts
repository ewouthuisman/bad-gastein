/** Longest side of an uploaded photo: plenty for a phone screen and for the AI, and quick over mountain 4G. */
const MAX_SIDE = 1600;
const QUALITY = 0.82;

export interface Photo {
  blob: Blob;
  type: string;
  ext: string;
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

/**
 * Scales a photo down to MAX_SIDE and re-encodes it as JPEG (which also drops the GPS position from its EXIF).
 * When the browser cannot decode it, the original goes up as it is.
 */
export async function compressPhoto(file: File): Promise<Photo> {
  const original: Photo = { blob: file, type: file.type || 'image/jpeg', ext: EXT[file.type] ?? 'jpg' };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return original;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob || (blob.size > file.size && EXT[file.type])) return original;
    return { blob, type: 'image/jpeg', ext: 'jpg' };
  } catch {
    return original;
  }
}
