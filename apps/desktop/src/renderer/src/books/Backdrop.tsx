import { useEffect, useRef, useState } from 'react';

/**
 * Weiche Farbflächen hinter den Karten von Willkommens- und Sperrbildschirm.
 * Selbst gerechnet statt CSS-Verlauf oder blur(): Die Flächen sind so schwach, dass 8 Bit sichtbare
 * Stufen ergeben. Das Dithering beim Runden (höchstens eine Farbstufe) löst sie auf.
 * Gerechnet wird im Shader, damit es beim Ändern der Fenstergröße im selben Frame fertig ist.
 * Ohne WebGL bleiben die weichgezeichneten CSS-Flächen.
 */
export function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const paint = createPainter(canvas);
    if (!paint) {
      setFallback(true);
      return;
    }
    const lost = () => setFallback(true); // z. B. Absturz des Grafikprozesses
    canvas.addEventListener('webglcontextlost', lost);
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    paint();
    // Ohne requestAnimationFrame: resize kommt vor dem Zeichnen, so ist der Frame schon richtig
    window.addEventListener('resize', paint);
    scheme.addEventListener('change', paint);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      window.removeEventListener('resize', paint);
      scheme.removeEventListener('change', paint);
    };
  }, [fallback]);

  if (fallback) {
    return (
      <>
        <span className="lock-glow" aria-hidden="true" />
        <span className="lock-glow" aria-hidden="true" />
        <span className="lock-glow" aria-hidden="true" />
      </>
    );
  }
  return <canvas ref={ref} className="backdrop" aria-hidden="true" />;
}

const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

// Mittelpunkte und Radien in CSS-Pixeln, Ursprung oben links
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float scale;
uniform vec3 base;

vec3 glow(vec3 under, vec2 p, vec2 center, float radius, vec3 color) {
  vec2 d = p - center;
  float rest = max(0.0, 1.0 - dot(d, d) / (radius * radius));
  return mix(under, color / 255.0, 0.34 * rest * rest * rest);
}

float random(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y * scale - gl_FragCoord.y) / scale;
  vec3 c = glow(base, p, vec2(110.0, 70.0), 350.0, vec3(79.0, 70.0, 229.0));
  c = glow(c, p, size - vec2(130.0, 50.0), 350.0, vec3(129.0, 140.0, 248.0));
  c = glow(c, p, vec2(size.x * 0.9 - 150.0, size.y * 0.3 + 150.0), 310.0, vec3(236.0, 72.0, 153.0));
  // Dreiecksverteiltes Rauschen, für alle Kanäle gleich, damit keine Farbsprenkel entstehen
  float dither = random(gl_FragCoord.xy) - random(gl_FragCoord.xy + 17.0);
  gl_FragColor = vec4(c + dither / 255.0, 1.0);
}`;

function createPainter(canvas: HTMLCanvasElement): (() => void) | null {
  if (!window.WebGLRenderingContext) return null; // auch jsdom in den Tests
  const gl = canvas.getContext('webgl', { antialias: false });
  if (!gl) return null;

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  // Ein Dreieck, das die ganze Fläche überdeckt
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  const size = gl.getUniformLocation(program, 'size');
  const scaleAt = gl.getUniformLocation(program, 'scale');
  const base = gl.getUniformLocation(program, 'base');

  return () => {
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * scale);
    canvas.height = Math.round(window.innerHeight * scale);
    const bg = getComputedStyle(canvas.parentElement!).backgroundColor.match(/\d+/g) ?? [];
    const [r = 245, g = 245, b = 247] = bg.map(Number);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(size, window.innerWidth, window.innerHeight);
    gl.uniform1f(scaleAt, scale);
    gl.uniform3f(base, r / 255, g / 255, b / 255);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
