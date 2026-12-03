import { useEffect, useMemo, useRef } from 'react';
import './InfiniteSpiral.css';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const modulo = (value, divisor) => ((value % divisor) + divisor) % divisor;
const smoothstep = (min, max, value) => {
  const x = clamp((value - min) / (max - min || 1), 0, 1);
  return x * x * (3 - 2 * x);
};

export default function InfiniteSpiral({
  items = [], speed = 0.55, direction = 'up', animationMode = 'all', radius = 170,
  cardWidth = 128, cardHeight = 156, verticalSpacing = 82, perspective = 1000,
  cardsPerTurn = 7, rotation = 0, cardTilt = 0, cardRadius = 16,
  centerScale = 1.12, edgeFade = 0.3, edgeBlur = 4, pauseOnHover = true,
  imageFit = 'cover', grayscale = 0, className = '',
}) {
  const rootRef = useRef(null);
  const cardRefs = useRef([]);
  const progressRef = useRef(0);
  const targetProgressRef = useRef(0);
  const autoSpeedRef = useRef(0);
  const hoveredRef = useRef(false);
  const visibleRef = useRef(true);
  const draggingRef = useRef(false);
  const lastPointerYRef = useRef(0);
  const dragMovedRef = useRef(false);
  const normalizedItems = useMemo(() => items.map((item, index) => typeof item === 'string'
    ? { src: item, alt: `Campus moment ${index + 1}` }
    : { alt: `Campus moment ${index + 1}`, ...item }), [items]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !normalizedItems.length) return undefined;
    let frameId;
    let previousTime = performance.now();
    let bounds = root.getBoundingClientRect();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const resizeObserver = new ResizeObserver(() => { bounds = root.getBoundingClientRect(); });
    resizeObserver.observe(root);
    const intersectionObserver = new IntersectionObserver(([entry]) => { visibleRef.current = entry.isIntersecting; }, { threshold: 0.02 });
    intersectionObserver.observe(root);
    let lastScrollY = window.scrollY;
    const handleScroll = () => {
      const delta = window.scrollY - lastScrollY;
      lastScrollY = window.scrollY;
      if ((animationMode === 'scroll' || animationMode === 'all') && visibleRef.current && delta) {
        targetProgressRef.current += clamp((delta * Math.max(speed, 0) / 0.55) / Math.max(verticalSpacing * 2, 1), -1.5, 1.5);
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    const render = (time) => {
      const delta = Math.min((time - previousTime) / 1000, 0.05);
      previousTime = time;
      const autoEnabled = animationMode === 'auto' || animationMode === 'all';
      const paused = draggingRef.current || (pauseOnHover && hoveredRef.current);
      const desired = autoEnabled && visibleRef.current && !reducedMotion.matches && !paused ? speed * (direction === 'down' ? -1 : 1) : 0;
      autoSpeedRef.current += (desired - autoSpeedRef.current) * (1 - Math.exp(-delta * 7));
      targetProgressRef.current += autoSpeedRef.current * delta;
      progressRef.current += (targetProgressRef.current - progressRef.current) * (1 - Math.exp(-delta * (draggingRef.current ? 22 : 11)));
      const count = normalizedItems.length;
      const half = count / 2;
      const width = Math.max(bounds.width, 1);
      const height = Math.max(bounds.height, 1);
      const fit = Math.min(1, width / (cardWidth * 2.1), height / (cardHeight * 1.75));
      const responsiveRadius = Math.min(radius, Math.max(72, width * 0.45)) * fit;
      normalizedItems.forEach((_, index) => {
        const card = cardRefs.current[index];
        if (!card) return;
        let offset = modulo(index - progressRef.current + half, count) - half;
        const edge = Math.min(Math.abs(offset) / Math.max(half, 1), 1);
        const opacity = 1 - smoothstep(clamp(1 - edgeFade, 0, 0.98), 1, edge);
        const focus = 1 - Math.min(Math.abs(offset) / Math.max(cardsPerTurn * 0.65, 1), 1);
        const scale = (1 + (centerScale - 1) * focus) * fit;
        const angle = offset * (360 / Math.max(cardsPerTurn, 1)) + rotation;
        const radians = angle * Math.PI / 180;
        const x = Math.sin(radians) * responsiveRadius;
        const z = Math.cos(radians) * responsiveRadius;
        const depthScale = clamp(perspective / Math.max(perspective - z, 1), 0.72, 1.45);
        const blur = edgeBlur * smoothstep(0.35, 1, edge);
        const depth = (z / Math.max(responsiveRadius, 1) + 1) / 2;
        card.style.transform = `translate(-50%, -50%) translate3d(${x}px, ${offset * verticalSpacing * fit}px, 0) rotateZ(${cardTilt}deg) scale(${scale * depthScale})`;
        card.style.opacity = opacity.toFixed(3);
        card.style.filter = blur > 0.01 ? `blur(${blur.toFixed(2)}px)` : 'none';
        card.style.zIndex = String(Math.round(depth * 100000) + index);
        card.style.pointerEvents = opacity > 0.25 ? 'auto' : 'none';
        const video = card.querySelector('video');
        if (video) {
          if (opacity > 0.25 && video.paused) video.play().catch(() => {});
          else if (opacity <= 0.25 && !video.paused) video.pause();
        }
      });
      frameId = requestAnimationFrame(render);
    };
    frameId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener('scroll', handleScroll);
    };
  }, [normalizedItems, speed, direction, animationMode, radius, perspective, cardWidth, cardHeight, verticalSpacing, cardsPerTurn, rotation, cardTilt, centerScale, edgeFade, edgeBlur, pauseOnHover]);

  const dragEnabled = animationMode === 'drag' || animationMode === 'all';
  const stopDragging = (event) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    event.currentTarget.style.cursor = dragEnabled ? 'grab' : 'default';
  };
  return (
    <div ref={rootRef} className={`infinite-spiral ${className}`.trim()} style={{ perspective: `${perspective}px`, '--infinite-spiral-card-width': `${cardWidth}px`, '--infinite-spiral-card-height': `${cardHeight}px`, '--infinite-spiral-card-radius': `${cardRadius}px`, cursor: dragEnabled ? 'grab' : 'default', touchAction: dragEnabled ? 'pan-x' : 'auto', userSelect: dragEnabled ? 'none' : 'auto' }}
      onMouseEnter={() => { hoveredRef.current = true; }} onMouseLeave={() => { hoveredRef.current = false; }}
      onPointerDown={(event) => { if (!dragEnabled || event.button !== 0) return; draggingRef.current = true; dragMovedRef.current = false; lastPointerYRef.current = event.clientY; targetProgressRef.current = progressRef.current; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.style.cursor = 'grabbing'; }}
      onPointerMove={(event) => { if (!draggingRef.current) return; const delta = event.clientY - lastPointerYRef.current; lastPointerYRef.current = event.clientY; if (Math.abs(delta) > 0.5) dragMovedRef.current = true; targetProgressRef.current -= delta / Math.max(verticalSpacing, 1); }}
      onPointerUp={stopDragging} onPointerCancel={stopDragging} onClickCapture={(event) => { if (!dragMovedRef.current) return; event.preventDefault(); event.stopPropagation(); dragMovedRef.current = false; }}>
      <div className="infinite-spiral__stage" role="list" aria-label="Infinite campus moment spiral">
        {normalizedItems.map((item, index) => <a key={item.id ?? `${item.src}-${index}`} ref={(node) => { cardRefs.current[index] = node; }} className="infinite-spiral__item" style={{ width: cardWidth, height: cardHeight, borderRadius: cardRadius }} href={item.href || undefined} target={item.target || undefined} rel={item.target === '_blank' ? 'noreferrer' : undefined} role="listitem" aria-label={item.label ?? item.alt}>
          {item.mediaType === 'video' ? <video className="infinite-spiral__image" src={item.src} muted loop playsInline preload="metadata" aria-label={item.alt} style={{ width: cardWidth, height: cardHeight, maxWidth: 'none', maxHeight: 'none', objectFit: imageFit }} /> : <img className="infinite-spiral__image" src={item.src} alt={item.alt} loading={index < 6 ? 'eager' : 'lazy'} draggable="false" style={{ width: cardWidth, height: cardHeight, maxWidth: 'none', maxHeight: 'none', objectFit: imageFit, filter: `grayscale(${clamp(grayscale, 0, 1)})` }} />}
          {item.author && <span className="infinite-spiral__credit">{item.author}</span>}
        </a>)}
      </div>
    </div>
  );
}
