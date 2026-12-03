import { useEffect, useRef, useState } from 'react';
import Silk from '../components/Silk.jsx';
import { useTheme } from '../contexts/ThemeContext';
import './LoginSilkTransition.css';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export default function LoginSilkTransition({
  brandOrigin,
  onNavigateToLogin,
  onRevealLogin,
  onComplete
}) {
  const [phase, setPhase] = useState('entering');
  const [fallback, setFallback] = useState(false);
  const { theme } = useTheme();
  const onNavigateRef = useRef(onNavigateToLogin);
  const onRevealRef = useRef(onRevealLogin);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onNavigateRef.current = onNavigateToLogin;
    onRevealRef.current = onRevealLogin;
    onCompleteRef.current = onComplete;
  });

  useEffect(() => {
    const tNav = window.setTimeout(() => {
      onNavigateRef.current?.();
    }, 860);

    const tExit = window.setTimeout(() => {
      setPhase('exiting');
      onRevealRef.current?.();
    }, 980);

    const tDone = window.setTimeout(() => {
      onCompleteRef.current?.();
    }, 1660);

    return () => {
      window.clearTimeout(tNav);
      window.clearTimeout(tExit);
      window.clearTimeout(tDone);
    };
  }, []);

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 720;
  const targetFontSize = clamp(viewportW * 0.068, 52, 84);
  const origin = brandOrigin || { left: 70, top: 34, width: 64, height: 21, fontSize: 21 };
  const originCenterX = origin.left + origin.width / 2;
  const originCenterY = origin.top + origin.height / 2;
  const startX = originCenterX - viewportW / 2;
  const startY = originCenterY - viewportH / 2;
  const startScale = clamp((origin.fontSize || 21) / targetFontSize, 0.25, 0.85);

  const isLight = theme === 'light';

  return (
    <div
      className={`login-silk-transition login-silk-transition--${phase}`}
      role="status"
      aria-live="polite"
      aria-label="Transitioning to login"
    >
      <div className="login-silk-transition__stage" aria-hidden="true">
        {!fallback && (
          <Silk
            className="login-silk-transition__canvas"
            speed={3.6}
            scale={1.3}
            color={isLight ? '#f3b7cd' : '#9f456e'}
            baseColor={isLight ? '#fff5f8' : '#141128'}
            highlightColor={isLight ? '#ffffff' : '#ffc0d3'}
            noiseIntensity={1.1}
            rotation={0.32}
            mouseInteraction
            mouseStrength={0.35}
            lightMode={isLight}
            dpr={1.35}
            onError={() => setFallback(true)}
          />
        )}
        {fallback && <div className="login-silk-transition__fallback" />}
      </div>

      <div
        className="login-silk-transition__brand"
        style={{
          '--brand-start-x': `${startX.toFixed(1)}px`,
          '--brand-start-y': `${startY.toFixed(1)}px`,
          '--brand-start-scale': startScale.toFixed(4),
          '--brand-target-size': `${targetFontSize.toFixed(1)}px`
        }}
        aria-hidden="true"
      >
        <span className="login-silk-transition__brand-title">swish<span>.</span></span>
      </div>
    </div>
  );
}
