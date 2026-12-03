'use client';

import { useEffect, useRef, useState } from 'react';
import './Silk.css';

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform float uScale;
uniform float uNoise;
uniform float uRotation;
uniform vec3 uColor;
uniform vec3 uBaseColor;
uniform vec3 uHighlightColor;
uniform vec3 uMouse;
uniform float uRipple;
uniform float uLightMode;
out vec4 outColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

mat2 rot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float silkHeight(vec2 uv, float t) {
  vec2 p = rot(uRotation) * uv * uScale;
  if (uMouse.z > 0.0) {
    vec2 m = rot(uRotation) * (uv - uMouse.xy);
    float d = length(m);
    float bend = uMouse.z * exp(-d * d * 4.5);
    p += m * bend * 0.65;
    p += normalize(m + 1e-4) * sin(d * 18.0 - t * 6.0) * uRipple * exp(-d * 3.0) * 0.08;
  }

  float n = noise(p * 1.8 + vec2(t * 0.14, -t * 0.1)) * 0.5
          + noise(p * 3.4 - vec2(t * 0.2, t * 0.16)) * 0.28;

  vec2 q = p + vec2(sin(p.y * 2.1 + t * 0.42), cos(p.x * 1.7 - t * 0.35)) * 0.34;
  float fold1 = sin(q.x * 3.1 + q.y * 1.9 + t * 0.55 + n * 2.2 * uNoise);
  float fold2 = cos(q.x * 1.6 - q.y * 2.8 - t * 0.42 + fold1 * 0.85);
  float fold3 = sin((q.x + q.y) * 4.2 + t * 0.7 + fold2 * 0.55);

  return 0.5 + 0.28 * fold1 + 0.16 * fold2 + 0.08 * fold3;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = (frag - 0.5 * uResolution) / min(uResolution.x, uResolution.y);
  float t = uTime;

  float eps = 0.008;
  float h = silkHeight(uv, t);
  float hx = silkHeight(uv + vec2(eps, 0.0), t);
  float hy = silkHeight(uv + vec2(0.0, eps), t);

  vec3 normal = normalize(vec3((h - hx) / eps * 0.42, (h - hy) / eps * 0.42, 1.0));
  vec3 lightDir = normalize(vec3(-0.35 + uMouse.x * 0.25, 0.55 + uMouse.y * 0.25, 0.85));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(lightDir + viewDir);

  float diff = clamp(dot(normal, lightDir), 0.0, 1.0);
  float spec = pow(clamp(dot(normal, halfVec), 0.0, 1.0), 26.0);
  float fresnel = pow(1.0 - clamp(dot(normal, viewDir), 0.0, 1.0), 2.4);

  float foldShade = smoothstep(0.15, 0.92, h);
  vec3 col = mix(uBaseColor, uColor, foldShade * (0.65 + 0.35 * diff));
  col = mix(col, uHighlightColor, spec * (uLightMode > 0.5 ? 0.65 : 0.48) + fresnel * 0.22);

  float grain = (hash(frag + fract(t) * 100.0) - 0.5) * 0.018 * uNoise;
  col = clamp(col + grain, 0.0, 1.0);
  outColor = vec4(col, 1.0);
}`;

const compile = (gl, type, source) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
};

const link = (gl) => {
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
};

const hexToRgb = (hex, fallback = [0.91, 0.52, 0.61]) => {
  const clean = String(hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255
    ];
  }
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255
    ];
  }
  return fallback;
};

const Silk = ({
  speed = 3.2,
  scale = 1.25,
  color = '#e9859c',
  baseColor = '#fff3f7',
  highlightColor = '#ffffff',
  noiseIntensity = 1.2,
  rotation = 0.28,
  mouseInteraction = true,
  mouseStrength = 0.35,
  lightMode = false,
  paused = false,
  dpr,
  className = '',
  style,
  onError
}) => {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const settingsRef = useRef(null);
  const wakeRef = useRef(null);
  const onErrorRef = useRef(null);
  const [generation, setGeneration] = useState(0);

  const nextSettings = {
    speed,
    scale,
    color: hexToRgb(color, [0.91, 0.52, 0.61]),
    baseColor: hexToRgb(baseColor, [1, 0.95, 0.97]),
    highlightColor: hexToRgb(highlightColor, [1, 1, 1]),
    noiseIntensity,
    rotation,
    mouseInteraction,
    mouseStrength,
    lightMode,
    paused,
    dpr
  };

  useEffect(() => {
    onErrorRef.current = onError;
    settingsRef.current = nextSettings;
    wakeRef.current?.();
  });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return undefined;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance'
    });
    if (!gl) {
      onErrorRef.current?.(new Error('WebGL2 is not available'));
      return undefined;
    }

    const programInfo = link(gl);
    if (!programInfo) {
      onErrorRef.current?.(new Error('Silk shader compilation failed'));
      return undefined;
    }

    const onContextLost = (e) => e.preventDefault();
    const onContextRestored = () => setGeneration((v) => v + 1);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const pointer = { x: 0, y: 0, inside: false, touch: 0, ripple: 0 };
    let time = 0;
    let last = 0;
    let raf = 0;
    let visible = true;

    const render = () => {
      const s = settingsRef.current;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(programInfo.program);
      gl.bindVertexArray(vao);

      const u = programInfo.uniforms;
      gl.uniform2f(u.uResolution, canvas.width, canvas.height);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uScale, s.scale);
      gl.uniform1f(u.uNoise, s.noiseIntensity);
      gl.uniform1f(u.uRotation, s.rotation);
      gl.uniform3fv(u.uColor, s.color);
      gl.uniform3fv(u.uBaseColor, s.baseColor);
      gl.uniform3fv(u.uHighlightColor, s.highlightColor);
      gl.uniform3f(u.uMouse, pointer.x, pointer.y, s.mouseInteraction ? s.mouseStrength * pointer.touch : 0);
      gl.uniform1f(u.uRipple, pointer.ripple);
      gl.uniform1f(u.uLightMode, s.lightMode ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const frame = (now) => {
      raf = 0;
      if (!visible || document.hidden) return;
      const s = settingsRef.current;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      if (!s.paused && !reduce) time += dt * s.speed * 0.4;

      const engaged = s.mouseInteraction && pointer.inside && !reduce;
      pointer.touch += ((engaged ? 1 : 0) - pointer.touch) * (1 - Math.exp(-dt * 6));
      pointer.ripple *= Math.exp(-dt * 3.5);

      render();
      if (!s.paused && !reduce) raf = requestAnimationFrame(frame);
      else last = 0;
    };

    const wake = () => {
      if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
    };

    const resize = () => {
      const s = settingsRef.current;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(w * ratio));
      canvas.height = Math.max(1, Math.round(h * ratio));
      render();
      wake();
    };

    const onPointerMove = (e) => {
      const rect = container.getBoundingClientRect();
      const minDim = Math.max(1, Math.min(rect.width, rect.height));
      const nx = (e.clientX - rect.left - rect.width * 0.5) / minDim;
      const ny = -(e.clientY - rect.top - rect.height * 0.5) / minDim;
      pointer.x = nx;
      pointer.y = ny;
      pointer.inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
      wake();
    };

    const onPointerDown = () => {
      pointer.ripple = 1;
      wake();
    };

    const onPointerLeave = () => {
      pointer.inside = false;
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    const intersection = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) {
        last = 0;
        wake();
      }
    });
    intersection.observe(container);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    resize();

    let lastDpr = settingsRef.current.dpr;
    wakeRef.current = () => {
      const s = settingsRef.current;
      if (s.dpr !== lastDpr) {
        lastDpr = s.dpr;
        resize();
        return;
      }
      if (!raf) render();
      wake();
    };

    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      gl.deleteProgram(programInfo.program);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      if (!canvas.isConnected && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [generation]);

  return (
    <div ref={containerRef} className={`silk-container${className ? ` ${className}` : ''}`} style={style}>
      <canvas ref={canvasRef} className="silk-canvas" aria-hidden="true" />
    </div>
  );
};

export default Silk;
