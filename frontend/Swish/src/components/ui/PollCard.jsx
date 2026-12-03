import { useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { API_BASE_URL } from '../../config/api';
import { Badge, UserAvatar } from './Primitives';
import { CheckCircleIcon, CommentIcon } from './Icons';
import { formatRelativeTime } from '../../utils/timeFormat';
import { formatLocalDate, formatLocalTime, getPollStatusDisplay } from '../../utils/pollDeadline';
import './Cards.css';

export default function PollCard({
  post,
  profile,
  nowMs,
  isHighlighted = false,
  closingId = '',
  deletingId = '',
  onVote,
  onClosePoll,
  onDeletePoll,
  onEditEvent,
  onFlagPoll,
  onNavigateProfile,
}) {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState(() => (Array.isArray(post.comments) ? post.comments : []));
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  const pollOptions = Array.isArray(post.poll?.options) ? post.poll.options : [];
  const total = pollOptions.reduce((sum, option) => sum + (option.votes?.length || 0), 0);
  const selected = pollOptions.findIndex((option) =>
    (option.votes || []).some((id) => String(id) === String(profile?._id))
  );
  const voted = selected !== -1;
  const statusInfo = getPollStatusDisplay(post.poll, nowMs);
  const showResults = voted || statusInfo.isClosed;

  const eventStart = post.eventDetails?.eventStart || post.eventDate;
  const eventLoc = post.eventDetails?.eventLocation || post.location;
  const eventDesc = post.eventDetails?.eventDescription;

  const isCreator = Boolean(
    profile?._id && post.authorId && String(post.authorId) === String(profile._id)
  );
  const isAdmin = profile?.role === 'Admin';
  const canDeletePoll = Boolean(isCreator || isAdmin);
  const hasNoDeadline = !post.poll?.deadline;
  const winnerText = post.poll?.winningOptionText;

  const avatarSrc =
    post.authorPhoto ||
    (post.hasAuthorPhoto && post.authorId ? `${API_BASE_URL}/users/${post.authorId}/avatar` : '');

  const mediaUrls = Array.isArray(post.images)
    ? post.images
    : Array.from({ length: post.imageCount || 0 }, (_, idx) => `${API_BASE_URL}/post/${post._id}/image/${idx}`);

  const metaParts = [
    post.createdAt ? `Posted ${formatRelativeTime(post.createdAt)}` : '',
    eventLoc || '',
  ].filter(Boolean);

  const loadComments = async () => {
    setLoadingComments(true);
    try {
      const { data } = await axios.get(`${API_BASE_URL}/post/${post._id}`, { withCredentials: true });
      setComments(Array.isArray(data?.comments) ? data.comments : []);
    } catch {
      // Keep card usable even if comment fetch fails
    } finally {
      setLoadingComments(false);
    }
  };

  const handleToggleComments = () => {
    const next = !commentsOpen;
    setCommentsOpen(next);
    if (next) {
      loadComments();
    }
  };

  const handleAddComment = async () => {
    const text = commentDraft.trim();
    if (!text || postingComment || !profile) return;
    setPostingComment(true);
    try {
      const { data } = await axios.post(
        `${API_BASE_URL}/post/${post._id}/comment`,
        { text },
        { withCredentials: true }
      );
      setComments((prev) => [...prev, data]);
      setCommentDraft('');
    } catch {
      // keep draft if failed
    } finally {
      setPostingComment(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    if (!commentId) return;
    try {
      await axios.delete(`${API_BASE_URL}/post/${post._id}/comment/${commentId}`, { withCredentials: true });
      setComments((prev) => prev.filter((c) => String(c._id) !== String(commentId)));
    } catch {
      // ignore
    }
  };

  return (
    <article
      id={`event-poll-${post._id}`}
      className={`sw-poll-card ${isHighlighted ? 'sw-poll-card--highlighted' : ''}`}
    >
      <div className="sw-poll-header">
        <div
          className="sw-poll-org"
          onClick={() => post.authorId && onNavigateProfile?.(post.authorId)}
        >
          <UserAvatar src={avatarSrc} name={post.authorName || 'Campus Organizer'} size="md" />
          <div>
            <div className="sw-poll-org-name-row">
              <p className="sw-poll-org-name">{post.authorName || 'Campus user'}</p>
              {!statusInfo.isClosed && (
                <Badge variant="soft-red" dot>
                  New activity
                </Badge>
              )}
              {post.flagged && (
                <Badge variant="soft-red">Flagged</Badge>
              )}
            </div>
            {metaParts.length > 0 && (
              <p className="sw-poll-org-meta">{metaParts.join(' · ')}</p>
            )}
          </div>
        </div>

        <div className="sw-poll-votes-total">
          <span>{total} vote{total === 1 ? '' : 's'}</span>
          {isAdmin && !post.flagged && !isCreator && onFlagPoll && (
            <button
              type="button"
              className="event-edit-btn"
              onClick={(e) => {
                e.stopPropagation();
                onFlagPoll(post);
              }}
            >
              🚩 Flag
            </button>
          )}
        </div>
      </div>

      <h3 className="sw-poll-question">{post.poll.question}</h3>

      {post.caption && (
        <p className="sw-post-caption" style={{ color: 'var(--sw-text-secondary)' }}>
          {post.caption}
        </p>
      )}

      {eventStart && (
        <div className="event-meta-pill-box" style={{ marginBottom: 0 }}>
          <span>
            📅 {formatLocalDate(eventStart)} at {formatLocalTime(eventStart)}
          </span>
          {eventLoc && <span>📍 {eventLoc}</span>}
          {eventDesc && <p className="event-meta-desc">{eventDesc}</p>}
        </div>
      )}

      {mediaUrls.length > 0 && (
        <div className="sw-poll-banner">
          <img
            src={mediaUrls[0]}
            alt={post.poll.question || 'Event banner'}
            loading="lazy"
            decoding="async"
          />
        </div>
      )}

      <div className="sw-poll-options">
        {pollOptions.map((option, index) => {
          const count = option.votes?.length || 0;
          const percent = total ? Math.round((count / total) * 100) : 0;
          const isSelected = selected === index;

          return (
            <button
              type="button"
              key={index}
              disabled={statusInfo.isClosed || isSelected}
              className={`sw-poll-option ${isSelected ? 'sw-poll-option--selected' : ''}`}
              onClick={() => !statusInfo.isClosed && !isSelected && onVote?.(post, index)}
            >
              {showResults && (
                <span className="sw-poll-option-fill" style={{ width: `${percent}%` }} />
              )}
              <span className="sw-poll-option-row">
                <span className="sw-poll-option-left">
                  {isSelected ? (
                    <span className="sw-poll-check">
                      <CheckCircleIcon size={17} />
                    </span>
                  ) : (
                    <span className="sw-poll-radio" />
                  )}
                  <span className="sw-poll-option-label">{option.text}</span>
                </span>
                {showResults && (
                  <span className="sw-poll-option-stats">
                    {percent}% ({count})
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {(winnerText || post.calendarEvent?.title) && (
        <div className="poll-winner-banner" style={{ marginTop: 0 }}>
          <span>
            Winner: <strong>{post.calendarEvent?.title || winnerText}</strong> – added to calendar ·{' '}
            <Link
              to={
                post.calendarEvent?._id
                  ? `/calendar?eventId=${post.calendarEvent._id}`
                  : '/calendar'
              }
              className="events-inline-link"
            >
              View on calendar
            </Link>
          </span>
          {(post.calendarEvent?.isUpdated || post.calendarEvent?.updatedAt) && (
            <span className="event-updated-pill" style={{ marginLeft: 8 }}>
              Updated
            </span>
          )}
          {isCreator && post.calendarEvent?._id && onEditEvent && (
            <button
              type="button"
              className="event-edit-btn"
              style={{ marginLeft: 8 }}
              onClick={() => onEditEvent(post.calendarEvent)}
            >
              Edit
            </button>
          )}
        </div>
      )}

      {((isCreator && hasNoDeadline && !statusInfo.isClosed) || canDeletePoll) && (
        <div className="poll-creator-actions" style={{ marginTop: 0 }}>
          {isCreator && hasNoDeadline && !statusInfo.isClosed && onClosePoll && (
            <button
              type="button"
              className="poll-close-btn"
              disabled={closingId === post._id || deletingId === post._id}
              onClick={() => onClosePoll(post)}
            >
              {closingId === post._id
                ? 'Closing…'
                : eventStart
                ? 'Close poll & add winner to calendar'
                : 'Close poll'}
            </button>
          )}
          {canDeletePoll && onDeletePoll && (
            <button
              type="button"
              className="poll-delete-btn"
              disabled={deletingId === post._id || closingId === post._id}
              onClick={() => onDeletePoll(post)}
            >
              {deletingId === post._id ? 'Deleting…' : 'Delete poll'}
            </button>
          )}
        </div>
      )}

      <div className="sw-poll-footer">
        <span>
          {voted
            ? 'You voted'
            : statusInfo.isClosed
            ? 'Final results'
            : 'Open for voting'}
          {statusInfo.label ? ` · ${statusInfo.label}` : ''}
        </span>

        <button
          type="button"
          className="sw-poll-comments-btn"
          onClick={handleToggleComments}
        >
          <CommentIcon size={15} />
          <span>
            {comments.length > 0
              ? `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}`
              : 'Comments'}
          </span>
        </button>
      </div>

      {commentsOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {loadingComments ? (
            <p className="sw-state-desc" style={{ textAlign: 'left' }}>Loading comments…</p>
          ) : comments.length === 0 ? (
            <p className="sw-state-desc" style={{ textAlign: 'left' }}>No comments yet.</p>
          ) : (
            <div className="sw-comments-drawer" style={{ padding: 0 }}>
              {comments.map((c, idx) => {
                const cid = c._id?.toString?.() || c._id;
                const aid = c.authorId?.toString?.() || c.authorId;
                const canDelete =
                  cid &&
                  profile &&
                  (String(aid) === String(profile._id) || String(post.authorId) === String(profile._id));
                return (
                  <div className="sw-comment-row" key={cid || idx}>
                    <div className="sw-comment-row-body">
                      <strong onClick={() => c.authorId && onNavigateProfile?.(c.authorId)}>
                        {c.authorName}
                      </strong>
                      <span>{c.text}</span>
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        className="ig-comment-delete"
                        onClick={() => handleDeleteComment(cid)}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="sw-comment-composer" style={{ padding: '10px 0 0' }}>
            <input
              type="text"
              className="sw-comment-input"
              placeholder="Add a comment on this poll..."
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddComment();
              }}
            />
            <button
              type="button"
              className={`sw-comment-submit ${commentDraft.trim() ? 'active' : ''}`}
              disabled={postingComment || !commentDraft.trim()}
              onClick={handleAddComment}
            >
              {postingComment ? '…' : 'Post'}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
