import { useEffect, useRef } from 'react';

/**
 * Weiche Farbflächen hinter den Karten von Willkommens- und Sperrbildschirm.
 * Selbst gerechnet statt CSS-Verlauf oder blur(): Die Flächen sind so schwach, dass 8 Bit sichtbare
 * Stufen ergeben. Das Dithering beim Runden (höchstens eine Farbstufe) löst sie auf.
 */
export function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof window.matchMedia !== 'function') return; // Tests ohne Layout
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paint(canvas));
    };
    paint(canvas);
    window.addEventListener('resize', redraw);
    scheme.addEventListener('change', redraw);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', redraw);
      scheme.removeEventListener('change', redraw);
    };
  }, []);

  return <canvas ref={ref} className="backdrop" aria-hidden="true" />;
}

const STRENGTH = 0.34;

function paint(canvas: HTMLCanvasElement) {
  const scale = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.parentElement) return;

  const bg = (getComputedStyle(canvas.parentElement).backgroundColor.match(/\d+/g) ?? []).map(Number);
  const [br = 245, bgGreen = 245, bb = 247] = bg;
  // Mittelpunkt und Radius in CSS-Pixeln, Farbe als RGB
  const glows = [
    { x: 110, y: 70, r: 350, c: [79, 70, 229] },
    { x: w - 130, y: h - 50, r: 350, c: [129, 140, 248] },
    { x: w * 0.9 - 150, y: h * 0.3 + 150, r: 310, c: [236, 72, 153] },
  ];

  const image = ctx.createImageData(canvas.width, canvas.height);
  const data = image.data;
  let i = 0;
  for (let py = 0; py < canvas.height; py++) {
    for (let px = 0; px < canvas.width; px++) {
      let red = br, green = bgGreen, blue = bb;
      for (const { x, y, r, c } of glows) {
        const dx = px / scale - x;
        const dy = py / scale - y;
        const rest = 1 - (dx * dx + dy * dy) / (r * r);
        if (rest <= 0) continue;
        const a = STRENGTH * rest * rest * rest;
        red += (c[0]! - red) * a;
        green += (c[1]! - green) * a;
        blue += (c[2]! - blue) * a;
      }
      // Dreiecksverteiltes Rauschen, für alle Kanäle gleich, damit keine Farbsprenkel entstehen
      const dither = Math.random() - Math.random();
      data[i++] = red + dither;
      data[i++] = green + dither;
      data[i++] = blue + dither;
      data[i++] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}
