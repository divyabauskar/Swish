import { Link, useNavigate } from 'react-router-dom';
import ThemeModeButton from '../components/ThemeModeButton';
import './Landing.css';

function Landing({ onEnterLogin }) {
  const nav = useNavigate();

  const startLogin = () => {
    if (onEnterLogin) {
      onEnterLogin();
      return;
    }
    nav('/login', { state: { fromLanding: true } });
  };

  return (
    <div className="sw-landing-shell">
      <header className="sw-landing-header">
        <Link to="/" className="sw-landing-brand" aria-label="Swish home">
          <span className="sw-landing-brand-mark">S</span>
          <span className="sw-landing-brand-name">swish<span>.</span></span>
        </Link>
        <div className="sw-landing-header-meta">
          <span className="sw-landing-status"><i aria-hidden="true" /> Made for your campus</span>
          <ThemeModeButton />
        </div>
      </header>

      <main className="sw-landing-main">
        <section className="sw-landing-hero" aria-label="Welcome to Swish">
          <div className="sw-landing-copy">
            <span className="sw-landing-eyebrow"><span>01</span> Your people are here</span>
            <h1>Your campus,<br />in a <em>whole new</em><br />dimension.</h1>
            <p>Find your people, catch the campus buzz, and make the in-between moments yours.</p>
            <button type="button" className="sw-landing-enter" onClick={startLogin}>
              <span>Enter Swish</span>
              <span className="sw-landing-enter-arrow" aria-hidden="true">↗</span>
            </button>
            <span className="sw-landing-community-note">Your campus community · all in one place</span>
          </div>

          <div className="sw-landing-visual" aria-label="An isometric illustration of campus life">
            <div className="sw-landing-orbit sw-landing-orbit--one" />
            <div className="sw-landing-orbit sw-landing-orbit--two" />
            <div className="sw-landing-campus-platform">
              <div className="sw-platform-face" />
              <div className="sw-platform-top">
                <span className="sw-campus-path sw-campus-path--one" />
                <span className="sw-campus-path sw-campus-path--two" />
                <span className="sw-campus-tree sw-campus-tree--one" />
                <span className="sw-campus-tree sw-campus-tree--two" />
                <div className="sw-campus-building">
                  <span className="sw-building-roof" />
                  <span className="sw-building-front"><i /><i /><i /></span>
                  <span className="sw-building-side"><i /><i /></span>
                </div>
                <span className="sw-campus-court" />
              </div>
            </div>
            <div className="sw-landing-float-tag sw-landing-float-tag--buzz">
              <span className="sw-float-tag-icon" aria-hidden="true">✳</span>
              <span><b>Your campus</b><small>is buzzing</small></span>
            </div>
            <div className="sw-landing-float-tag sw-landing-float-tag--belong">
              <span className="sw-float-tag-dot" aria-hidden="true" />
              <span><b>You belong</b><small>right here</small></span>
            </div>
            <span className="sw-landing-coordinates">19° 18′ N · 73° 02′ E</span>
          </div>
        </section>
      </main>

      <footer className="sw-landing-footer">
        <span>Meet here. Make it yours.</span>
        <span>Scroll less, live more <i aria-hidden="true">↘</i></span>
      </footer>

    </div>
  );
}

export default Landing;
