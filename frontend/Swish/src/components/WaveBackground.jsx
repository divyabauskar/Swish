import { memo, useState } from 'react';
import Silk from './Silk.jsx';
import { useTheme } from '../contexts/ThemeContext';
import './WaveBackground.css';

function WaveBackground() {
  const { theme } = useTheme();
  const [fallback, setFallback] = useState(false);
  const isLight = theme !== 'dark';

  return (
    <div className="wave-background" aria-hidden="true">
      {!fallback && (
        <Silk
          className="wave-background__canvas"
          speed={3.2}
          scale={1.28}
          color={isLight ? '#f3b7cd' : '#9f456e'}
          baseColor={isLight ? '#fff5f8' : '#141128'}
          highlightColor={isLight ? '#ffffff' : '#ffc0d3'}
          noiseIntensity={1.15}
          rotation={0.3}
          mouseInteraction
          mouseStrength={0.32}
          lightMode={isLight}
          dpr={1.35}
          onError={() => setFallback(true)}
        />
      )}
      {fallback && <div className="wave-background__fallback" />}
    </div>
  );
}

export default memo(WaveBackground);
