import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_BASE_URL } from '../config/api';
import {
  ChatIcon,
  ChevronRightIcon,
  CommentIcon,
  EventsIcon,
  GraduationCapIcon,
  HeartIcon,
  ShieldIcon,
} from '../components/ui/Icons';
import './Landing.css';

function Landing() {
  const nav = useNavigate();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [stage, setStage] = useState('landing');
  const stageRef = useRef(null);
  const rafRef = useRef(null);

  useEffect(() => {
    let active = true;
    axios
      .get(`${API_BASE_URL}/profile`, { withCredentials: true })
      .then((res) => {
        if (!active) return;
        if (res.data?.role === 'Admin') {
          nav('/admin-dashboard', { replace: true });
        } else {
          nav('/home', { replace: true });
        }
      })
      .catch(() => {
        if (active) setCheckingAuth(false);
      });

    return () => {
      active = false;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [nav]);

  const handleStagePointerMove = (e) => {
    if (e.pointerType !== 'mouse' || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const rx = (0.5 - py) * 7;
    const ry = (px - 0.5) * 9 - 4;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (!stageRef.current) return;
      stageRef.current.style.setProperty('--stage-rx', `${rx.toFixed(2)}deg`);
      stageRef.current.style.setProperty('--stage-ry', `${ry.toFixed(2)}deg`);
    });
  };

  const handleStagePointerLeave = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (!stageRef.current) return;
    stageRef.current.style.setProperty('--stage-rx', '3deg');
    stageRef.current.style.setProperty('--stage-ry', '-5deg');
  };

  if (checkingAuth) {
    return <div className="sw-landing-checking" aria-busy="true" />;
  }

  return (
    <div className="sw-landing-shell">
      <div className="sw-landing-bg-shape sw-landing-bg-shape--one" aria-hidden="true" />
      <div className="sw-landing-bg-shape sw-landing-bg-shape--two" aria-hidden="true" />
      <div className="sw-landing-bg-grid" aria-hidden="true" />

      <header className="sw-landing-header">
        <div className="sw-landing-brand">
          <div className="sw-landing-brand-row">
            <span className="sw-landing-logo">Swish</span>
            <span className="sw-landing-badge">APSIT</span>
          </div>
          <span className="sw-landing-subtitle">A.P. Shah Institute of Technology</span>
        </div>

        <div className="sw-landing-header-actions">
          <button
            type="button"
            className="sw-landing-btn sw-landing-btn--ghost"
            onClick={() => nav('/login')}
          >
            Log in
          </button>
          <button
            type="button"
            className="sw-landing-btn sw-landing-btn--secondary sw-landing-btn--sm"
            onClick={() => nav('/signup')}
          >
            Sign up
          </button>
        </div>
      </header>

      <main className="sw-landing-main">
        {stage === 'landing' ? (
          <section className="sw-landing-hero" aria-label="Welcome to Swish">
            <div className="sw-landing-copy">
              <span className="sw-landing-eyebrow">
                <span className="sw-landing-eyebrow-dot" aria-hidden="true" />
                APSIT Campus Social Platform
              </span>

              <h1 className="sw-landing-headline">
                Your Campus, Your Community, Your Swish.
              </h1>

              <p className="sw-landing-description">
                Connect with your campus, discover student communities, share experiences, and stay
                updated with everything happening at APSIT.
              </p>

              <div className="sw-landing-cta-row">
                <button
                  type="button"
                  className="sw-landing-btn sw-landing-btn--primary sw-landing-btn--lg"
                  onClick={() => setStage('welcome')}
                >
                  <span>Get Started</span>
                  <ChevronRightIcon size={16} />
                </button>
                <button
                  type="button"
                  className="sw-landing-btn sw-landing-btn--secondary sw-landing-btn--lg"
                  onClick={() => nav('/login')}
                >
                  Explore Swish / Login
                </button>
              </div>

              <div className="sw-landing-pillars" aria-label="Platform highlights">
                <span className="sw-landing-pillar">
                  <GraduationCapIcon size={15} />
                  Verified APSIT Network
                </span>
                <span className="sw-landing-pillar">
                  <ChatIcon size={15} />
                  Student &amp; Faculty Lounges
                </span>
                <span className="sw-landing-pillar">
                  <EventsIcon size={15} />
                  Live Event Polls
                </span>
              </div>
            </div>

            <div className="sw-landing-visual-wrap" aria-hidden="true">
              <div className="sw-landing-visual-backdrop" />
              <div
                ref={stageRef}
                className="sw-landing-stage-3d"
                onPointerMove={handleStagePointerMove}
                onPointerLeave={handleStagePointerLeave}
              >
                <div className="sw-float-badge-card">
                  <span className="sw-float-badge-icon">
                    <ShieldIcon size={15} />
                  </span>
                  <span className="sw-float-badge-text">
                    <span className="sw-float-badge-title">Good things happen together</span>
                    <span className="sw-float-badge-sub">APSIT Verified Campus Space</span>
                  </span>
                </div>

                <div className="sw-iso-feed-card">
                  <div className="sw-iso-feed-head">
                    <div className="sw-iso-author">
                      <span className="sw-iso-avatar">AP</span>
                      <div>
                        <div className="sw-iso-author-name">Campus Quadrangle</div>
                        <div className="sw-iso-author-meta">Thane • APSIT Community</div>
                      </div>
                    </div>
                    <span className="sw-iso-pill">Campus Feed</span>
                  </div>

                  <p className="sw-iso-caption">
                    Notes exchanged, hackathon teams formed, and cultural evenings planned — all in
                    one calm, familiar space built for APSIT.
                  </p>

                  <div className="sw-iso-canvas">
                    <div className="sw-iso-canvas-top">
                      <span>Inside Swish</span>
                      <span>Students • Clubs • Faculty</span>
                    </div>
                    <div className="sw-iso-canvas-bars">
                      <div className="sw-iso-mini-tile">
                        <strong>Feed</strong>
                        <span>Stories &amp; moments</span>
                      </div>
                      <div className="sw-iso-mini-tile">
                        <strong>Connect</strong>
                        <span>Lounges &amp; clubs</span>
                      </div>
                      <div className="sw-iso-mini-tile">
                        <strong>Events</strong>
                        <span>Campus polls</span>
                      </div>
                    </div>
                  </div>

                  <div className="sw-iso-feed-footer">
                    <div className="sw-iso-feed-stats">
                      <span className="sw-iso-stat">
                        <HeartIcon size={14} />
                        Campus moments
                      </span>
                      <span className="sw-iso-stat">
                        <CommentIcon size={14} />
                        Peer discussions
                      </span>
                    </div>
                    <span>APSIT.edu.in</span>
                  </div>
                </div>

                <div className="sw-float-lounge-card">
                  <div className="sw-float-lounge-row">
                    <span className="sw-float-lounge-icon">
                      <GraduationCapIcon size={16} />
                    </span>
                    <div>
                      <div className="sw-float-lounge-title">Student Lounge</div>
                      <div className="sw-float-lounge-sub">Role-separated discussions</div>
                    </div>
                  </div>
                </div>

                <div className="sw-float-poll-card">
                  <div className="sw-float-poll-label">
                    <span>Open Event Poll</span>
                    <span>Live</span>
                  </div>
                  <div className="sw-float-poll-question">Cultural Night Stage Theme</div>
                  <div className="sw-float-poll-bar-track">
                    <div className="sw-float-poll-bar-fill" />
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section className="sw-welcome-stage" aria-label="Authentication options">
            <div className="sw-welcome-card">
              <div className="sw-welcome-top-row">
                <button
                  type="button"
                  className="sw-landing-btn sw-landing-btn--ghost"
                  onClick={() => setStage('landing')}
                >
                  &larr; Back
                </button>
                <span className="sw-landing-badge">APSIT</span>
              </div>

              <div className="sw-welcome-emblem" aria-hidden="true">
                <GraduationCapIcon size={26} />
              </div>

              <h1 className="sw-welcome-heading">Life at APSIT Looks Better Together.</h1>
              <p className="sw-welcome-copy">
                Your campus community is just one step away.
              </p>

              <div className="sw-welcome-actions">
                <button
                  type="button"
                  className="sw-landing-btn sw-landing-btn--primary sw-landing-btn--lg"
                  onClick={() => nav('/login')}
                >
                  Login
                </button>
                <button
                  type="button"
                  className="sw-landing-btn sw-landing-btn--secondary sw-landing-btn--lg"
                  onClick={() => nav('/signup')}
                >
                  Sign Up
                </button>
              </div>

              <div className="sw-welcome-highlights">
                <div className="sw-welcome-highlight">
                  <span className="sw-welcome-highlight-title">Campus Feed</span>
                  <span className="sw-welcome-highlight-sub">Share posts &amp; stories</span>
                </div>
                <div className="sw-welcome-highlight">
                  <span className="sw-welcome-highlight-title">Lounges</span>
                  <span className="sw-welcome-highlight-sub">Student &amp; faculty spaces</span>
                </div>
                <div className="sw-welcome-highlight">
                  <span className="sw-welcome-highlight-title">Event Polls</span>
                  <span className="sw-welcome-highlight-sub">Vote on campus plans</span>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default Landing;
