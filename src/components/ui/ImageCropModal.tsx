'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { clampOffset, coverScale, initialCrop, sourceRect, zoomTo, type CropState } from '@/lib/image-crop';

/*
 * Crop a picture to a square before it is uploaded (bot avatars and the like).
 * Drag the picture, or use the arrow keys, to move it; the slider or +/- zoom.
 * The round guide shows what a circular avatar will show. The result is a
 * square PNG of `outputSize` px drawn on a canvas, so the upload is small.
 *
 * Images the browser can't draw (some HEIC or SVG files) can still be used
 * as they are: the dialog offers that instead of failing.
 */

const FRAME = 280;
const MAX_ZOOM = 4;

export function ImageCropModal({
  file,
  title = 'Crop photo',
  outputSize = 512,
  onCancel,
  onConfirm,
}: {
  file: File;
  title?: string;
  outputSize?: number;
  onCancel: () => void;
  /** Gets the cropped picture, or the original when it couldn't be read. */
  onConfirm: (result: File) => void;
}) {
  // An object URL for the chosen file, made and revoked with the dialog.
  const [src] = useState(() => URL.createObjectURL(file));
  useEffect(() => () => URL.revokeObjectURL(src), [src]);

  const imgRef = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [crop, setCrop] = useState<CropState | null>(null);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const minScale = natural ? coverScale(natural.w, natural.h, FRAME) : 1;
  const zoom = crop ? crop.scale / minScale : 1;

  const setZoom = (z: number) => {
    if (!natural || !crop) return;
    const clamped = Math.min(MAX_ZOOM, Math.max(1, z));
    setCrop(zoomTo(crop, clamped * minScale, natural.w, natural.h, FRAME));
  };

  const move = (dx: number, dy: number) => {
    if (!natural || !crop) return;
    setCrop(clampOffset({ ...crop, x: crop.x + dx, y: crop.y + dy }, natural.w, natural.h, FRAME));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 20 : 5;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => move(step, 0),
      ArrowRight: () => move(-step, 0),
      ArrowUp: () => move(0, step),
      ArrowDown: () => move(0, -step),
      '+': () => setZoom(zoom + 0.1),
      '=': () => setZoom(zoom + 0.1),
      '-': () => setZoom(zoom - 0.1),
    };
    const run = keys[e.key];
    if (run) {
      e.preventDefault();
      run();
    }
  };

  async function confirm() {
    const img = imgRef.current;
    if (failed || !img || !crop) {
      onConfirm(file);
      return;
    }
    setWorking(true);
    try {
      const { sx, sy, size } = sourceRect(crop, FRAME);
      const canvas = document.createElement('canvas');
      const out = Math.min(outputSize, Math.round(size)) || outputSize;
      canvas.width = out;
      canvas.height = out;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is not available.');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, size, size, 0, 0, out, out);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Could not read the cropped picture.');
      const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
      onConfirm(new File([blob], `${base}-cropped.png`, { type: 'image/png' }));
    } catch (err) {
      console.error('[Image Crop Error]:', err);
      // Fall back to the untouched file rather than losing the upload.
      onConfirm(file);
    } finally {
      setWorking(false);
    }
  }

  return (
    <Modal
      title={title}
      description={failed ? undefined : 'Drag to position the picture and zoom to fit. The circle shows what visitors see.'}
      onClose={onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void confirm()} loading={working} disabled={!failed && !crop}>
            {failed ? 'Use as is' : 'Use photo'}
          </Button>
        </>
      }
    >
      {failed ? (
        <p role="alert" className="text-sm text-ink-2">
          This picture can&apos;t be cropped in the browser (for example a HEIC or SVG file). You can still use it as it is, or
          choose a JPG or PNG to crop it.
        </p>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <div
            role="application"
            aria-label="Crop area. Arrow keys move the picture, plus and minus zoom."
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPointerDown={(e) => {
              if (!crop) return;
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              drag.current = { px: e.clientX, py: e.clientY, x: crop.x, y: crop.y };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || !natural || !crop) return;
              setCrop(clampOffset({ ...crop, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }, natural.w, natural.h, FRAME));
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onWheel={(e) => setZoom(zoom - Math.sign(e.deltaY) * 0.1)}
            className="relative overflow-hidden rounded-lg bg-surface-3 cursor-grab active:cursor-grabbing touch-none select-none"
            style={{ width: FRAME, height: FRAME }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={imgRef}
              src={src}
              alt=""
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (!el.naturalWidth || !el.naturalHeight) {
                  setFailed(true);
                  return;
                }
                setNatural({ w: el.naturalWidth, h: el.naturalHeight });
                setCrop(initialCrop(el.naturalWidth, el.naturalHeight, FRAME));
              }}
              onError={() => setFailed(true)}
              className="absolute max-w-none pointer-events-none"
              style={
                crop && natural
                  ? { left: crop.x, top: crop.y, width: natural.w * crop.scale, height: natural.h * crop.scale }
                  : { opacity: 0 }
              }
            />
            {/* Round guide: everything outside the circle is dimmed. */}
            <div
              aria-hidden="true"
              className="absolute inset-0 rounded-full pointer-events-none border-2 border-surface"
              style={{ boxShadow: '0 0 0 9999px var(--ds-overlay)' }}
            />
          </div>

          <div className="flex items-center gap-3 w-full max-w-[280px]">
            <Button size="xs" variant="ghost" iconOnly aria-label="Zoom out" onClick={() => setZoom(zoom - 0.25)} disabled={zoom <= 1}>
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="Zoom"
              className="flex-1 accent-[var(--ds-accent)]"
              disabled={!crop}
            />
            <Button size="xs" variant="ghost" iconOnly aria-label="Zoom in" onClick={() => setZoom(zoom + 0.25)} disabled={zoom >= MAX_ZOOM}>
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
