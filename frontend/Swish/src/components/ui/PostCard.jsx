import { useRef } from 'react';
import { Badge, FollowButton, UserAvatar } from './Primitives';
import { CommentIcon, HeartIcon, MusicIcon } from './Icons';
import SavePostButton from '../SavePostButton';
import { formatCategoryLabel, formatRelativeTime } from '../../utils/timeFormat';
import { formatLocalDate, formatLocalTime, getPollStatusDisplay } from '../../utils/pollDeadline';
import './Cards.css';

export default function PostCard({
  post,
  profile,
  isHighlighted = false,
  isLiked = false,
  likeCount = 0,
  isSaved = false,
  comments = [],
  isExpanded = false,
  commentDraft = '',
  followStatus,
  followLoading = false,
  onFollowAction,
  onNavigateProfile,
  onLikeToggle,
  onToggleComments,
  onCommentDraftChange,
  onCommentSubmit,
  onCommentDelete,
  onSaveChange,
  onSaveError,
  onVote,
  nowMs,
  canModerate = false,
  openMenuId,
  setOpenMenuId,
  onFlagPost,
  onFlagComment,
  onArchivePost,
  onDeletePost,
  showFollowButton = false,
}) {
  const isOwnPost = Boolean(
    profile?._id && post.authorId && String(post.authorId) === String(profile._id)
  );
  const canShowFlag =
    Boolean(profile) &&
    !isOwnPost &&
    !(canModerate && post.authorRole === 'Faculty') &&
    Boolean(onFlagPost);

  const hasOwnerMenu = Boolean(onArchivePost || onDeletePost);
  const hasMenu = canShowFlag || hasOwnerMenu;

  const categoryLabel = formatCategoryLabel(post.category);
  const authorSub = [
    post.authorDepartment || post.authorRole || 'Student',
    formatRelativeTime(post.createdAt),
    post.location,
  ]
    .filter(Boolean)
    .join(' · ');

  const cardRef = useRef(null);
  const rafRef = useRef(null);

  const handlePointerMove = (e) => {
    const el = cardRef.current;
    if (!el || e.pointerType === 'touch') return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const px = x / rect.width;
    const py = y / rect.height;
    const rotateY = ((px - 0.5) * 2.4).toFixed(2);
    const rotateX = ((0.5 - py) * 2.0).toFixed(2);

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      el.style.setProperty('--mx', `${x.toFixed(1)}px`);
      el.style.setProperty('--my', `${y.toFixed(1)}px`);
      el.style.setProperty('--rx', `${rotateX}deg`);
      el.style.setProperty('--ry', `${rotateY}deg`);
    });
  };

  const handlePointerLeave = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
  };

  const latestComment = comments.length > 0 ? comments[comments.length - 1] : null;

  return (
    <article
      ref={cardRef}
      id={`home-post-${post._id}`}
      className={`sw-post-card ${isHighlighted ? 'sw-post-card--highlighted' : ''}`}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div className="sw-post-spotlight" aria-hidden="true" />
      <div className="sw-post-header">
        <div
          className="sw-post-author"
          onClick={() => post.authorId && onNavigateProfile?.(post.authorId)}
        >
          <UserAvatar src={post.authorPhoto} name={post.authorName || 'Campus User'} size="md" />
          <div className="sw-post-author-info">
            <div className="sw-post-author-row">
              <p className="sw-post-author-name">{post.authorName || 'Campus User'}</p>
              {categoryLabel && post.category && post.category !== 'general' && (
                <Badge variant="outline">{categoryLabel}</Badge>
              )}
              {post.isTrending && <Badge variant="soft-red">Trending</Badge>}
              {post.flagged && <Badge variant="soft-red">Flagged</Badge>}
            </div>
            <p className="sw-post-meta">{authorSub}</p>
          </div>
        </div>

        <div className="sw-post-header-actions">
          {showFollowButton && !isOwnPost && followStatus && followStatus !== 'self' && (
            <FollowButton
              status={followStatus}
              loading={followLoading}
              onClick={() => onFollowAction?.(post)}
            />
          )}

          {hasMenu && setOpenMenuId && (
            <div className="ig-menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="ig-menu-dots"
                aria-label={hasOwnerMenu ? 'Post options' : canModerate ? 'Post moderation options' : 'Report post'}
                onClick={() => setOpenMenuId(openMenuId === post._id ? null : post._id)}
              >
                ⋯
              </button>
              {openMenuId === post._id && (
                <div className="ig-menu-dropdown">
                  {onArchivePost && (
                    <button type="button" onClick={() => onArchivePost(post._id)}>
                      Archive Post
                    </button>
                  )}
                  {onDeletePost && (
                    <button
                      type="button"
                      className="ig-menu-delete"
                      onClick={() => onDeletePost(post._id)}
                    >
                      Delete Post
                    </button>
                  )}
                  {canShowFlag && (
                    <button
                      type="button"
                      onClick={() => onFlagPost(post)}
                    >
                      {canModerate ? 'Flag Post' : 'Report Post'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="sw-post-content">
        {post.caption && <p className="sw-post-caption">{post.caption}</p>}

        {post.images && post.images.length > 0 && (
          <div className="sw-post-media-wrap">
            <div className="sw-post-media-scroll">
              {post.images.map((img, idx) => (
                <img
                  key={idx}
                  src={img}
                  alt={post.caption ? post.caption.slice(0, 60) : 'Campus post'}
                  className="sw-post-media-img"
                  loading="lazy"
                  decoding="async"
                />
              ))}
            </div>
            {post.images.length > 1 && (
              <span className="sw-post-media-count">{post.images.length} photos</span>
            )}
          </div>
        )}

        {post.song && (
          <div className="sw-song-pill">
            <MusicIcon size={14} />
            <span>{post.song}</span>
          </div>
        )}

        {post.driveLink && (
          <a
            href={post.driveLink}
            target="_blank"
            rel="noopener noreferrer"
            className="sw-drive-pill"
          >
            📁 Upload Your Event Photos
          </a>
        )}

        {!post.poll && post.eventDetails?.eventStart && (
          <div className="event-meta-pill-box">
            {post.eventDetails.eventTitle && <strong>{post.eventDetails.eventTitle}</strong>}
            <span>
              📅 {formatLocalDate(post.eventDetails.eventStart)} · 🕒{' '}
              {formatLocalTime(post.eventDetails.eventStart)}
              {post.eventDetails.eventEnd ? ` – ${formatLocalTime(post.eventDetails.eventEnd)}` : ''}
            </span>
            {post.eventDetails.eventLocation && <span>📍 {post.eventDetails.eventLocation}</span>}
            {post.eventDetails.eventDescription && (
              <p className="event-meta-desc">{post.eventDetails.eventDescription}</p>
            )}
          </div>
        )}

        {post.poll && post.poll.options?.length > 0 && onVote && (() => {
          const pollOptions = post.poll.options;
          const totalVotes = pollOptions.reduce((sum, opt) => sum + (opt.votes?.length || 0), 0);
          const myVoteIndex = pollOptions.findIndex((opt) =>
            (opt.votes || []).some((id) => String(id) === String(profile?._id))
          );
          const hasVoted = myVoteIndex !== -1;
          const statusInfo = getPollStatusDisplay(post.poll, nowMs);
          const showPercent = hasVoted || statusInfo.isClosed;

          return (
            <div className="wa-poll">
              <div className="wa-poll-top-row">
                <p className="wa-poll-question">{post.poll.question}</p>
                <span
                  className={`poll-status-pill ${
                    statusInfo.isClosed ? 'poll-status-pill--closed' : 'poll-status-pill--open'
                  }`}
                >
                  {statusInfo.label}
                </span>
              </div>
              <div className="wa-poll-options">
                {pollOptions.map((opt, idx) => {
                  const voteCount = opt.votes?.length || 0;
                  const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
                  const isSelected = myVoteIndex === idx;

                  return (
                    <button
                      type="button"
                      key={idx}
                      disabled={statusInfo.isClosed || isSelected}
                      className={`sw-poll-option ${isSelected ? 'sw-poll-option--selected' : ''}`}
                      onClick={() => !statusInfo.isClosed && !isSelected && onVote(post._id, idx, pollOptions)}
                    >
                      {showPercent && <span className="sw-poll-option-fill" style={{ width: `${percent}%` }} />}
                      <span className="sw-poll-option-row">
                        <span className="sw-poll-option-left">
                          <span className="sw-poll-radio" />
                          <span className="sw-poll-option-label">{opt.text}</span>
                        </span>
                        {showPercent && (
                          <span className="sw-poll-option-stats">{percent}% ({voteCount})</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="wa-poll-footer">
                {totalVotes} vote{totalVotes === 1 ? '' : 's'}
                {statusInfo.isClosed ? ' · Final results' : hasVoted ? ' · Tap to change vote' : ' · Select an option'}
              </p>
            </div>
          );
        })()}
      </div>

      <div className="sw-post-actions">
        <div className="sw-post-actions-left">
          <button
            type="button"
            className={`sw-action-btn ${isLiked ? 'sw-action-btn--liked' : ''}`}
            aria-label={isLiked ? 'Unlike post' : 'Like post'}
            onClick={() => onLikeToggle?.(post._id)}
          >
            <HeartIcon size={18} filled={isLiked} />
            <span>{likeCount}</span>
          </button>

          <button
            type="button"
            className="sw-action-btn"
            aria-label="View comments"
            onClick={() => onToggleComments?.(post._id)}
          >
            <CommentIcon size={18} />
            <span>
              {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
            </span>
          </button>
        </div>

        <SavePostButton
          postId={post._id}
          initialSaved={isSaved}
          postPreview={{ image: post.images?.[0], caption: post.caption }}
          onChange={onSaveChange}
          onError={onSaveError}
          showLabel
        />
      </div>

      {!isExpanded && latestComment && (
        <>
          <div className="sw-comment-preview">
            <div className="sw-comment-preview-text">
              <strong
                style={{ cursor: 'pointer' }}
                onClick={() => latestComment.authorId && onNavigateProfile?.(latestComment.authorId)}
              >
                {latestComment.authorName}
              </strong>
              <span>{latestComment.text}</span>
            </div>
            {latestComment.createdAt && (
              <span className="sw-comment-preview-time">
                {formatRelativeTime(latestComment.createdAt, true)}
              </span>
            )}
          </div>
          {comments.length > 1 && (
            <button
              type="button"
              className="sw-comment-link-btn"
              onClick={() => onToggleComments?.(post._id)}
            >
              View all {comments.length} comments
            </button>
          )}
        </>
      )}

      {isExpanded && comments.length > 0 && (
        <div className="sw-comments-drawer">
          {comments.map((c, idx) => {
            const commentIdStr = c._id?.toString?.() || c._id;
            const authorIdStr = c.authorId?.toString?.() || c.authorId;
            const canDelete =
              commentIdStr &&
              profile &&
              (String(authorIdStr) === String(profile._id) || String(post.authorId) === String(profile._id));
            const canFlag =
              canModerate &&
              commentIdStr &&
              !c.flagged &&
              String(authorIdStr || '') !== String(profile?._id || '') &&
              c.authorRole !== 'Faculty' &&
              Boolean(onFlagComment);

            return (
              <div className="sw-comment-row" key={commentIdStr || idx}>
                <div className="sw-comment-row-body">
                  <strong onClick={() => c.authorId && onNavigateProfile?.(c.authorId)}>
                    {c.authorName}
                  </strong>
                  <span>{c.text}</span>
                  {c.flagged && <span className="flag-badge-inline">🚩</span>}
                </div>
                <div className="sw-comment-row-actions">
                  {c.createdAt && (
                    <span className="sw-comment-preview-time">
                      {formatRelativeTime(c.createdAt, true)}
                    </span>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      className="ig-comment-delete"
                      aria-label="Delete comment"
                      onClick={() => onCommentDelete?.(post._id, commentIdStr)}
                    >
                      ✕
                    </button>
                  )}
                  {canFlag && (
                    <button
                      type="button"
                      className="ig-comment-flag"
                      onClick={() => onFlagComment(post._id, commentIdStr, c.authorName)}
                    >
                      Flag
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {onCommentSubmit && (
        <div className="sw-comment-composer">
          <input
            type="text"
            className="sw-comment-input"
            aria-label={`Write a comment on ${post.authorName || 'this post'}'s post`}
            placeholder="Add a comment..."
            value={commentDraft}
            onChange={(e) => onCommentDraftChange?.(post._id, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onCommentSubmit(post._id);
            }}
          />
          <button
            type="button"
            className={`sw-comment-submit ${commentDraft.trim() ? 'active' : ''}`}
            onClick={() => onCommentSubmit(post._id)}
          >
            Post
          </button>
        </div>
      )}
    </article>
  );
}
