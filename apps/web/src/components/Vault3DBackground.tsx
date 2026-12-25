import { Box } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { StaticVaultBackdrop } from './StaticVaultBackdrop';

const VERTEX_SHADER_SOURCE = `
  attribute vec3 aPosition;
  uniform mat4 uTransform;
  uniform float uPointSize;
  void main() {
    gl_Position = uTransform * vec4(aPosition, 1.0);
    gl_PointSize = uPointSize;
  }
`;

const FRAGMENT_SHADER_SOURCE = `
  precision mediump float;
  uniform vec4 uColor;
  void main() {
    gl_FragColor = uColor;
  }
`;

function buildIcosahedronEdges(): Float32Array {
  const t = (1 + Math.sqrt(5)) / 2;
  const rawVerts: Array<[number, number, number]> = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];

  const verts = rawVerts.map(([x, y, z]): [number, number, number] => {
    const len = Math.hypot(x, y, z);
    return [x / len, y / len, z / len];
  });

  const faces: Array<[number, number, number]> = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];

  const seenEdges = new Set<string>();
  const positions: number[] = [];

  for (const [a, b, c] of faces) {
    const pairs: Array<[number, number]> = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [i1, i2] of pairs) {
      const key = i1 < i2 ? `${i1}:${i2}` : `${i2}:${i1}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      const v1 = verts[i1]!;
      const v2 = verts[i2]!;
      positions.push(v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
    }
  }

  return new Float32Array(positions);
}

function buildRingSegments(radius: number, segments: number, tiltX: number, tiltZ: number): Float32Array {
  const cosX = Math.cos(tiltX);
  const sinX = Math.sin(tiltX);
  const cosZ = Math.cos(tiltZ);
  const sinZ = Math.sin(tiltZ);

  const transformPoint = (x: number, y: number, z: number): [number, number, number] => {
    const y1 = y * cosX - z * sinX;
    const z1 = y * sinX + z * cosX;
    const x2 = x * cosZ - y1 * sinZ;
    const y2 = x * sinZ + y1 * cosZ;
    return [x2, y2, z1];
  };

  const out: number[] = [];
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const p0 = transformPoint(Math.cos(a0) * radius, 0, Math.sin(a0) * radius);
    const p1 = transformPoint(Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
    out.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]);
  }
  return new Float32Array(out);
}

function multiplyMatrices(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[0 * 4 + row]! * b[col * 4 + 0]! +
        a[1 * 4 + row]! * b[col * 4 + 1]! +
        a[2 * 4 + row]! * b[col * 4 + 2]! +
        a[3 * 4 + row]! * b[col * 4 + 3]!;
    }
  }
  return out;
}

function createPerspectiveMatrix(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function createModelMatrix(rx: number, ry: number, scale: number, zOffset: number): Float32Array {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);

  const rotY = new Float32Array([
    cy, 0, -sy, 0,
    0, 1, 0, 0,
    sy, 0, cy, 0,
    0, 0, 0, 1,
  ]);

  const rotX = new Float32Array([
    1, 0, 0, 0,
    0, cx, sx, 0,
    0, -sx, cx, 0,
    0, 0, 0, 1,
  ]);

  const scaleTranslate = new Float32Array([
    scale, 0, 0, 0,
    0, scale, 0, 0,
    0, 0, scale, 0,
    0, 0, zOffset, 1,
  ]);

  return multiplyMatrices(scaleTranslate, multiplyMatrices(rotX, rotY));
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function Vault3DBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(readReducedMotion);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mediaQuery.matches);

    const onChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onChange);
      return () => mediaQuery.removeEventListener('change', onChange);
    }
    mediaQuery.addListener(onChange);
    return () => mediaQuery.removeListener(onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let gl: WebGLRenderingContext | null = null;
    try {
      gl =
        (canvas.getContext('webgl2', {
          alpha: true,
          antialias: true,
          powerPreference: 'low-power',
        }) as WebGLRenderingContext | null) ??
        (canvas.getContext('webgl', {
          alpha: true,
          antialias: true,
          powerPreference: 'low-power',
        }) as WebGLRenderingContext | null);
    } catch {
      gl = null;
    }

    if (!gl) {
      setWebglFailed(true);
      return;
    }

    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
    const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
    if (!vertexShader || !fragmentShader) {
      if (vertexShader) gl.deleteShader(vertexShader);
      if (fragmentShader) gl.deleteShader(fragmentShader);
      setWebglFailed(true);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      setWebglFailed(true);
      return;
    }

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      setWebglFailed(true);
      return;
    }

    const coreEdges = buildIcosahedronEdges();
    const outerRing = buildRingSegments(1.55, 72, 0.42, 0.25);
    const innerRing = buildRingSegments(1.25, 60, -0.58, -0.32);

    const coreBuffer = gl.createBuffer();
    const outerRingBuffer = gl.createBuffer();
    const innerRingBuffer = gl.createBuffer();

    if (!coreBuffer || !outerRingBuffer || !innerRingBuffer) {
      if (coreBuffer) gl.deleteBuffer(coreBuffer);
      if (outerRingBuffer) gl.deleteBuffer(outerRingBuffer);
      if (innerRingBuffer) gl.deleteBuffer(innerRingBuffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      setWebglFailed(true);
      return;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, coreBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, coreEdges, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, outerRingBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, outerRing, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, innerRingBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, innerRing, gl.STATIC_DRAW);

    const aPosition = gl.getAttribLocation(program, 'aPosition');
    const uTransform = gl.getUniformLocation(program, 'uTransform');
    const uColor = gl.getUniformLocation(program, 'uColor');
    const uPointSize = gl.getUniformLocation(program, 'uPointSize');

    const syncCanvasSize = (): boolean => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.floor((rect.width || window.innerWidth || 1024) * dpr));
      const height = Math.max(1, Math.floor((rect.height || window.innerHeight || 768) * dpr));
      const changed = canvas.width !== width || canvas.height !== height;
      if (changed) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      return changed;
    };

    syncCanvasSize();

    let pointerX = 0;
    let pointerY = 0;
    let smoothedX = 0;
    let smoothedY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      pointerX = (event.clientX / w - 0.5) * 0.45;
      pointerY = (event.clientY / h - 0.5) * 0.35;
    };

    if (!reducedMotion) {
      window.addEventListener('pointermove', handlePointerMove, { passive: true });
    }

    const drawGeometry = (
      buffer: WebGLBuffer,
      vertexCount: number,
      transform: Float32Array,
      color: [number, number, number, number],
      drawPoints = false,
    ) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(aPosition);
      gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(uTransform, false, transform);
      gl.uniform4f(uColor, color[0], color[1], color[2], color[3]);
      gl.uniform1f(uPointSize, 4.0);
      gl.drawArrays(gl.LINES, 0, vertexCount);
      if (drawPoints) {
        gl.drawArrays(gl.POINTS, 0, vertexCount);
      }
    };

    const renderFrame = (elapsedSeconds: number) => {
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        return;
      }
      smoothedX += (pointerX - smoothedX) * 0.05;
      smoothedY += (pointerY - smoothedY) * 0.05;

      const aspect = Math.max(0.5, canvas.width / Math.max(1, canvas.height));
      const proj = createPerspectiveMatrix((48 * Math.PI) / 180, aspect, 0.1, 25);

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(program);

      const coreModel = createModelMatrix(
        0.38 + elapsedSeconds * 0.16 + smoothedY,
        0.45 + elapsedSeconds * 0.24 + smoothedX,
        1.1,
        -4.1,
      );
      drawGeometry(
        coreBuffer,
        coreEdges.length / 3,
        multiplyMatrices(proj, coreModel),
        [0.38, 0.65, 0.98, 0.55],
        true,
      );

      const outerModel = createModelMatrix(
        0.25 - elapsedSeconds * 0.11 + smoothedY * 0.7,
        -elapsedSeconds * 0.18 + smoothedX * 0.7,
        1.15,
        -4.2,
      );
      drawGeometry(
        outerRingBuffer,
        outerRing.length / 3,
        multiplyMatrices(proj, outerModel),
        [0.18, 0.83, 0.75, 0.42],
      );

      const innerModel = createModelMatrix(
        -0.3 + elapsedSeconds * 0.13 + smoothedY * 0.5,
        elapsedSeconds * 0.19 + smoothedX * 0.5,
        1.05,
        -4.0,
      );
      drawGeometry(
        innerRingBuffer,
        innerRing.length / 3,
        multiplyMatrices(proj, innerModel),
        [0.58, 0.77, 0.99, 0.34],
      );
    };

    const handleResize = () => {
      if (syncCanvasSize() && reducedMotion) {
        renderFrame(0);
      }
    };

    window.addEventListener('resize', handleResize, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(canvas);
    }

    let rafId: number | null = null;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      setWebglFailed(true);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);

    if (reducedMotion) {
      // Draw a single static frame and avoid continuous animation
      renderFrame(0);
    } else {
      const startTime = performance.now();
      const tick = (now: number) => {
        renderFrame((now - startTime) / 1000);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      gl.deleteBuffer(coreBuffer);
      gl.deleteBuffer(outerRingBuffer);
      gl.deleteBuffer(innerRingBuffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
    };
  }, [reducedMotion]);

  if (webglFailed) {
    return <StaticVaultBackdrop reducedMotion={reducedMotion} />;
  }

  return (
    <Box
      aria-hidden="true"
      sx={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
        background:
          'radial-gradient(circle at 18% 20%, rgba(59, 130, 246, 0.25), transparent 45%), radial-gradient(circle at 82% 80%, rgba(45, 212, 191, 0.2), transparent 48%), linear-gradient(135deg, #091124 0%, #172554 55%, #0F172A 100%)',
      }}
    >
      <Box
        component="canvas"
        ref={canvasRef}
        data-testid="vault-3d-canvas"
        data-reduced-motion={reducedMotion ? 'true' : 'false'}
        aria-hidden="true"
        sx={{
          width: '100%',
          height: '100%',
          display: 'block',
        }}
      />
    </Box>
  );
}
