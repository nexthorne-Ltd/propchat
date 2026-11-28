import { describe, expect, it } from 'vitest';
import { clampOffset, coverScale, initialCrop, sourceRect, zoomTo } from './image-crop';

const FRAME = 200;

describe('image crop', () => {
  it('starts centred at the scale that just covers the frame', () => {
    const s = initialCrop(800, 400, FRAME); // landscape: height decides
    expect(s.scale).toBe(0.5);
    expect(s.y).toBe(0);
    expect(s.x).toBe(-100); // 400px wide on screen, centred in 200
    expect(sourceRect(s, FRAME)).toEqual({ sx: 200, sy: 0, size: 400 });
  });

  it('never leaves an empty edge when dragged too far', () => {
    const scale = coverScale(400, 400, FRAME); // 0.5 → exactly the frame
    expect(clampOffset({ x: 50, y: -90, scale }, 400, 400, FRAME)).toEqual({ x: 0, y: 0, scale });
    const zoomed = clampOffset({ x: -500, y: 30, scale: 1 }, 400, 400, FRAME);
    expect(zoomed).toEqual({ x: -200, y: 0, scale: 1 });
  });

  it('zooms around the centre of the frame', () => {
    const s = initialCrop(400, 400, FRAME); // scale 0.5, at 0,0
    const z = zoomTo(s, 1, 400, 400, FRAME);
    expect(z).toEqual({ x: -100, y: -100, scale: 1 });
    // The centre of the frame still shows the centre of the image.
    const r = sourceRect(z, FRAME);
    expect(r.sx + r.size / 2).toBe(200);
    expect(r.size).toBe(200);
  });

  it('zooming back out snaps the picture back over the frame', () => {
    const z = zoomTo({ x: -200, y: -200, scale: 1 }, 0.5, 400, 400, FRAME);
    expect(z).toEqual({ x: 0, y: 0, scale: 0.5 });
  });
});
