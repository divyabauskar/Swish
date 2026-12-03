import React, { useEffect, useRef, useState } from "react";
import "./CampusPulseModal.css";

const MEDALS = ["🥇", "🥈", "🥉"];

export default function CampusPulseModal({ digest, isOpen, onClose }) {
  const modalRef = useRef(null);
  const canvasRef = useRef(null);
  const previousFocusRef = useRef(null);
  const animFrameRef = useRef(null);
  const timerRef = useRef(null);

  const [countUpProgress, setCountUpProgress] = useState(0);

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    if (modalRef.current) {
      modalRef.current.focus();
    }

    // Confetti and count-up
    const prefersReducedMotion =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      setCountUpProgress(1);
    } else {
      const startTime = performance.now();
      const duration = 1200;

      const animateCount = (now) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        setCountUpProgress(progress);
        if (progress < 1) {
          animFrameRef.current = requestAnimationFrame(animateCount);
        }
      };
      animFrameRef.current = requestAnimationFrame(animateCount);

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        const width = (canvas.width = canvas.offsetWidth);
        const height = (canvas.height = canvas.offsetHeight);

        const particles = Array.from({ length: 45 }).map(() => ({
          x: Math.random() * width,
          y: Math.random() * height * 0.4,
          r: Math.random() * 4 + 2,
          color: ["#F59E0B", "#6366F1", "#8B72D6", "#10B981", "#3B82F6"][
            Math.floor(Math.random() * 5)
          ],
          vx: (Math.random() - 0.5) * 2,
          vy: Math.random() * 2 + 1.5,
          alpha: 1,
        }));

        const confettiStart = performance.now();
        const renderConfetti = (t) => {
          if (!ctx) return;
          ctx.clearRect(0, 0, width, height);
          const elapsedSec = (t - confettiStart) / 1000;

          particles.forEach((p) => {
            p.x += p.vx;
            p.y += p.vy;
            if (elapsedSec > 1.5) {
              p.alpha = Math.max(0, p.alpha - 0.02);
            }
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fillStyle = p.color;
            ctx.globalAlpha = p.alpha;
            ctx.fill();
          });

          if (elapsedSec < 3) {
            animFrameRef.current = requestAnimationFrame(renderConfetti);
          } else {
            ctx.clearRect(0, 0, width, height);
          }
        };
        animFrameRef.current = requestAnimationFrame(renderConfetti);
      }
    }

    // Focus trap and escape key
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "Tab" && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (timerRef.current) clearTimeout(timerRef.current);
      if (previousFocusRef.current && typeof previousFocusRef.current.focus === "function") {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen || !digest) {
    return null;
  }

  const {
    weekLabel = "",
    campusTop = [],
    winningDepartment = null,
  } = digest;

  const hasPosts = Array.isArray(campusTop) && campusTop.length > 0;
  const hasDept = winningDepartment && typeof winningDepartment === "object";

  const handleViewAll = () => {
    onClose();
    setTimeout(() => {
      const card = document.getElementById("campus-pulse-card");
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 150);
  };

  const getAnimatedNumber = (finalVal) => {
    return Math.round((Number(finalVal) || 0) * countUpProgress);
  };

  return (
    <div
      className="pulse-modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="pulse-modal-content"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pulse-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <canvas ref={canvasRef} className="pulse-modal-canvas" aria-hidden="true" />

        <div className="pulse-modal-header">
          <button
            type="button"
            className="pulse-modal-close-btn"
            onClick={onClose}
            aria-label="Close Campus Pulse modal"
          >
            ✕
          </button>
          <span className="pulse-modal-tag">Weekly Spotlight</span>
          <h2 id="pulse-modal-title" className="pulse-modal-heading">
            Campus Pulse — Best of {String(weekLabel)}
          </h2>
        </div>

        <div className="pulse-modal-body">
          {/* Department banner */}
          {hasDept && (
            <div className="modal-dept-card">
              <span className="modal-dept-icon" aria-hidden="true">🏆</span>
              <div>
                <div className="modal-dept-title">Department of the Week</div>
                <div className="modal-dept-name">{String(winningDepartment.name || "")}</div>
                <div className="modal-dept-stats">
                  {Number(winningDepartment.cleanActive || 0)} of {Number(winningDepartment.registered || 0)} students active (
                  {Math.round((winningDepartment.rate || 0) * 100)}%)
                </div>
              </div>
            </div>
          )}

          {/* Posts */}
          {hasPosts && campusTop.length === 1 && (
            <div className="modal-single-spotlight">
              <span className="modal-spotlight-badge">🌟 Post of the Week</span>
              <h3 className="modal-spotlight-title">{String(campusTop[0].title || "Campus Highlight")}</h3>
              <p className="modal-spotlight-snippet">{String(campusTop[0].snippet || "")}</p>
              <div className="modal-spotlight-footer">
                <span className="modal-post-author">
                  {String(campusTop[0].authorName || "Campus User")}
                  {campusTop[0].authorDept ? ` • ${String(campusTop[0].authorDept)}` : ""}
                </span>
                <span className="modal-post-metrics">
                  ❤️ {getAnimatedNumber(campusTop[0].likes)} &nbsp;•&nbsp; 💬 {getAnimatedNumber(campusTop[0].comments)}
                </span>
              </div>
            </div>
          )}

          {hasPosts && campusTop.length > 1 && (
            <div className={`modal-podium modal-podium-${campusTop.length}`}>
              {campusTop.slice(0, 3).map((post, idx) => (
                <div key={post.postId || idx} className={`modal-podium-card rank-${idx + 1}-card`}>
                  <div className="modal-medal" aria-label={`Rank ${idx + 1}`}>{MEDALS[idx]}</div>
                  <h4 className="modal-post-title">{String(post.title || "Campus Highlight")}</h4>
                  <p className="modal-post-snippet">{String(post.snippet || "")}</p>
                  <div className="modal-post-author">
                    {String(post.authorName || "Campus User")}
                    {post.authorDept ? ` • ${String(post.authorDept)}` : ""}
                  </div>
                  <div className="modal-post-metrics">
                    ❤️ {getAnimatedNumber(post.likes)} &nbsp;•&nbsp; 💬 {getAnimatedNumber(post.comments)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pulse-modal-footer">
          <button type="button" className="pulse-btn-secondary" onClick={handleViewAll}>
            View All in Feed
          </button>
          <button type="button" className="pulse-btn-primary" onClick={onClose}>
            Awesome!
          </button>
        </div>
      </div>
    </div>
  );
}
