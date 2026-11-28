/*
 * The arithmetic behind the square image cropper (ImageCropModal), kept pure
 * so it can be tested. The picture is drawn at `scale` (screen px per image
 * px) with its top-left corner at (x, y) inside a square frame of `frame` px.
 * It must always cover the frame, so there's never an empty edge in the crop.
 */

export interface CropState {
  x: number;
  y: number;
  /** Screen pixels per image pixel. */
  scale: number;
}

/** The smallest scale at which the image still covers the whole frame. */
export function coverScale(width: number, height: number, frame: number): number {
  return Math.max(frame / width, frame / height);
}

/** Keeps the picture covering the frame: no gap on any side. */
export function clampOffset(state: CropState, width: number, height: number, frame: number): CropState {
  const w = width * state.scale;
  const h = height * state.scale;
  return {
    scale: state.scale,
    x: Math.min(0, Math.max(frame - w, state.x)),
    y: Math.min(0, Math.max(frame - h, state.y)),
  };
}

/** The picture centred in the frame at the cover scale: where cropping starts. */
export function initialCrop(width: number, height: number, frame: number): CropState {
  const scale = coverScale(width, height, frame);
  return { scale, x: (frame - width * scale) / 2, y: (frame - height * scale) / 2 };
}

/** Changes the scale while keeping the point under the frame's centre still. */
export function zoomTo(state: CropState, scale: number, width: number, height: number, frame: number): CropState {
  const c = frame / 2;
  const next = {
    scale,
    x: c - ((c - state.x) * scale) / state.scale,
    y: c - ((c - state.y) * scale) / state.scale,
  };
  return clampOffset(next, width, height, frame);
}

/** The square of the original image that the frame shows, in image pixels. */
export function sourceRect(state: CropState, frame: number): { sx: number; sy: number; size: number } {
  // `+ 0` turns -0 (from negating a 0 offset) into a plain 0.
  return { sx: -state.x / state.scale + 0, sy: -state.y / state.scale + 0, size: frame / state.scale };
}
