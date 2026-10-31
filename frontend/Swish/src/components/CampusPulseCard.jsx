import React from "react";
import { useNavigate } from "react-router-dom";
import "./CampusPulseCard.css";

const RANK_ICONS = ["🥇", "🥈", "🥉"];

export default function CampusPulseCard({ digest }) {
  const nav = useNavigate();

  if (!digest) {
    return null;
  }

  const {
    weekLabel = "",
    measureHours = 48,
    campusTop = [],
    winningDepartment = null,
  } = digest;

  const hasPosts = Array.isArray(campusTop) && campusTop.length > 0;
  const hasDept = winningDepartment && typeof winningDepartment === "object";

  if (!hasPosts && !hasDept) {
    return null;
  }

  const handlePostClick = (postId) => {
    if (postId) {
      nav(`/home`);
    }
  };

  return (
    <section className="campus-pulse-card" id="campus-pulse-card" aria-label="Campus Pulse Digest">
      <div className="pulse-header">
        <div className="pulse-title-wrap">
          <span className="pulse-badge">Campus Pulse</span>
          <h2 className="pulse-title">Weekly Digest</h2>
        </div>
        {weekLabel && <span className="pulse-week-label">{String(weekLabel)}</span>}
      </div>

      {hasPosts && (
        <p className="pulse-note">
          Counted over each post's first {measureHours} hours
        </p>
      )}

      {/* Department banner */}
      {hasDept && (
        <div className="pulse-dept-banner">
          <div className="dept-trophy" aria-hidden="true">🏆</div>
          <div className="dept-info">
            <div className="dept-title-line">
              <span className="dept-label">Department of the Week</span>
              <span className="dept-name">{String(winningDepartment.name || "")}</span>
            </div>
            <div className="dept-stats">
              {Number(winningDepartment.cleanActive || 0)} of {Number(winningDepartment.registered || 0)} students active (
              {Math.round((winningDepartment.rate || 0) * 100)}%)
            </div>
          </div>
        </div>
      )}

      {/* Posts */}
      {hasPosts && campusTop.length === 1 && (
        <div
          className="pulse-spotlight"
          onClick={() => handlePostClick(campusTop[0].postId)}
          tabIndex={0}
          role="button"
          onKeyDown={(e) => e.key === "Enter" && handlePostClick(campusTop[0].postId)}
        >
          <div className="spotlight-header">
            <span className="spotlight-tag">🌟 Post of the Week</span>
          </div>
          <h3 className="spotlight-title">{String(campusTop[0].title || "Campus Highlight")}</h3>
          <p className="spotlight-snippet">{String(campusTop[0].snippet || "")}</p>
          <div className="spotlight-footer">
            <span className="spotlight-author">
              {String(campusTop[0].authorName || "Campus User")}
              {campusTop[0].authorDept ? ` • ${String(campusTop[0].authorDept)}` : ""}
            </span>
            <span>
              ❤️ {Number(campusTop[0].likes || 0)} &nbsp;•&nbsp; 💬 {Number(campusTop[0].comments || 0)}
            </span>
          </div>
        </div>
      )}

      {hasPosts && campusTop.length > 1 && (
        <div className={`pulse-podium pulse-podium-${campusTop.length}`}>
          {campusTop.slice(0, 3).map((post, idx) => (
            <div
              key={post.postId || idx}
              className={`podium-step podium-rank-${idx + 1}`}
              onClick={() => handlePostClick(post.postId)}
              tabIndex={0}
              role="button"
              onKeyDown={(e) => e.key === "Enter" && handlePostClick(post.postId)}
            >
              <div className="rank-badge" aria-label={`Rank ${idx + 1}`}>
                {RANK_ICONS[idx]}
              </div>
              <h4 className="post-step-title">{String(post.title || "Campus Highlight")}</h4>
              <p className="post-step-snippet">{String(post.snippet || "")}</p>
              <div className="post-step-author">
                {String(post.authorName || "Campus User")}
                {post.authorDept ? ` • ${String(post.authorDept)}` : ""}
              </div>
              <div className="post-step-metrics">
                ❤️ {Number(post.likes || 0)} &nbsp;•&nbsp; 💬 {Number(post.comments || 0)}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
