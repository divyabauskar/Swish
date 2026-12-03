import { API_BASE_URL } from '../config/api';
import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import './AdminPosts.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import { LogOutIcon } from '../components/ui/Icons';

function AdminPosts() {
  const nav = useNavigate();
  const [posts, setPosts] = useState([]);
  const [eventsList, setEventsList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState({ message: '', type: '' });
  const [openMenuId, setOpenMenuId] = useState(null);
  const [warningTarget, setWarningTarget] = useState(null); // { id, name }
  const [warningReason, setWarningReason] = useState('');
  const [sendingWarning, setSendingWarning] = useState(false);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: '', type: '' }), 3000);
  };

  useEffect(() => {
    let cancelled = false;

    const hydratePostMedia = async (loadedPosts) => {
      const targets = loadedPosts.filter((p) => p.imageCount > 0 || p.hasAuthorPhoto);
      let cursor = 0;
      const workerCount = Math.min(2, targets.length);
      const runWorker = async () => {
        while (!cancelled && cursor < targets.length) {
          const target = targets[cursor++];
          try {
            const mediaRes = await axios.get(`${API_BASE_URL}/admin/posts/${target._id}/media`, {
              withCredentials: true,
            });
            if (cancelled) return;
            const { images, authorPhoto } = mediaRes.data || {};
            setPosts((prev) =>
              prev.map((p) =>
                p._id === target._id
                  ? { ...p, images: images || [], authorPhoto: authorPhoto || '' }
                  : p
              )
            );
          } catch {
            // Leave post rendered without blocking the moderation list.
          }
        }
      };
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    };

    Promise.all([
      axios.get(`${API_BASE_URL}/admin/posts`, {
        params: { includeMedia: '0' },
        withCredentials: true,
      }),
      axios.get(`${API_BASE_URL}/admin/events`, { withCredentials: true }),
    ])
      .then(([postsRes, eventsRes]) => {
        if (cancelled) return;
        const loadedPosts = postsRes.data || [];
        setPosts(loadedPosts);
        setEventsList(eventsRes.data || []);
        setLoading(false);
        hydratePostMedia(loadedPosts);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Error loading moderation items:', err);
        showToast(getErrorMessage(err), 'error');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCommentDelete = (postId, commentId) => {
    if (!commentId) return;
    if (!window.confirm('Delete this comment?')) return;

    setPosts((prev) =>
      prev.map((p) =>
        p._id === postId
          ? { ...p, comments: (p.comments || []).filter((c) => c._id !== commentId) }
          : p
      )
    );

    axios
      .delete(`${API_BASE_URL}/post/${postId}/comment/${commentId}`, { withCredentials: true })
      .then(() => showToast('Comment deleted', 'success'))
      .catch((err) => {
        console.error('Error deleting comment:', err);
        showToast(getErrorMessage(err), 'error');
      });
  };

  const handlePostDelete = (post) => {
    if (!window.confirm(`Permanently remove the post by ${post.authorName || 'this user'}?`)) return;
    axios.delete(`${API_BASE_URL}/post/${post._id}`, { withCredentials: true })
      .then(() => {
        setPosts((list) => list.filter((item) => item._id !== post._id));
        showToast('Post removed', 'success');
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
  };

  const handleEventDelete = (ev) => {
    if (!window.confirm(`Permanently remove the scheduled event "${ev.title}"?`)) return;
    axios.delete(`${API_BASE_URL}/api/events/${ev._id}`, { withCredentials: true })
      .then(() => {
        setEventsList((list) => list.filter((item) => item._id !== ev._id));
        showToast('Event removed', 'success');
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
  };

  const openWarningModal = (authorId, authorName) => {
    setWarningTarget({ id: authorId, name: authorName });
    setWarningReason('');
    setOpenMenuId(null);
  };

  const closeWarningModal = () => {
    setWarningTarget(null);
    setWarningReason('');
  };

  const handleSendWarning = (e) => {
    e.preventDefault();
    if (!warningReason.trim()) {
      showToast('Please write a reason for the warning', 'error');
      return;
    }

    setSendingWarning(true);
    axios
      .post(
        `${API_BASE_URL}/admin/warn/${warningTarget.id}`,
        { reason: warningReason.trim() },
        { withCredentials: true }
      )
      .then(() => {
        showToast(`Warning sent to ${warningTarget.name}`, 'success');
        closeWarningModal();
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'))
      .finally(() => setSendingWarning(false));
  };

  const handleLogout = async () => {
    if (!window.confirm('Sign out of Swish on this browser?')) return;
    try {
      await axios.post(`${API_BASE_URL}/logout`, {}, { withCredentials: true });
      nav('/login', { replace: true });
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <div className="admin-posts-shell" onClick={() => setOpenMenuId(null)}>
      <div className="admin-posts-container">
        <div className="admin-topbar">
          <div className="admin-brand">
            <span className="admin-brand-logo">Swish</span>
            <span className="admin-brand-pill">APSIT</span>
            <span className="admin-brand-sub">A.P. Shah Institute of Technology • Admin Console</span>
          </div>
        </div>

        <header className="admin-page-header">
          <div className="admin-page-header-copy">
            <h1>Manage Posts &amp; Events</h1>
            <p className="admin-page-subtitle">
              Review flagged campus posts, event schedules, and reported discussions across APSIT.
            </p>
          </div>
          <div className="admin-header-actions">
            <Link to="/admin-dashboard" className="admin-back-btn">
              &larr; Back to Dashboard
            </Link>
            <button type="button" className="admin-logout-btn" onClick={handleLogout}>
              <LogOutIcon size={16} />
              <span>Log out</span>
            </button>
          </div>
        </header>

        {toast.message && (
          <div className={`post-toast ${toast.type === 'error' ? 'post-toast-error' : 'post-toast-success'}`}>
            {toast.message}
          </div>
        )}

        {!loading && eventsList.length > 0 && (
          <section className="admin-posts-section">
            <div className="admin-posts-section-head">
              <h2>Scheduled &amp; Flagged Events</h2>
              <span className="admin-posts-count">{eventsList.length}</span>
            </div>
            <div className="myposts-feed">
          {eventsList.map((ev) => {
            const ownerId = ev.pollCreatorId || ev.createdBy;
            return (
              <div className="ig-post" key={ev._id}>
                <div className="ig-post-header">
                  <div className="ig-avatar ig-avatar-placeholder">
                    {(ev.createdByName || 'E').charAt(0).toUpperCase()}
                  </div>
                  <div className="ig-header-text">
                    <p className="ig-username">{ev.title}</p>
                    <p className="ig-location">
                      {ev.createdByName || 'Organizer'} · 📍 {ev.location || 'Campus'}
                    </p>
                  </div>

                  {ev.flagged && (
                    <span className="flag-badge" title={ev.flagReason}>
                      🚩 Flagged
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn-suspend"
                    onClick={() => handleEventDelete(ev)}
                  >
                    Remove Event
                  </button>
                  {ownerId && (
                    <div className="ig-menu-wrap" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="ig-menu-dots"
                        onClick={() => setOpenMenuId(openMenuId === ev._id ? null : ev._id)}
                      >
                        ⋯
                      </button>
                      {openMenuId === ev._id && (
                        <div className="ig-menu-dropdown">
                          <button
                            type="button"
                            onClick={() => openWarningModal(ownerId, ev.createdByName || 'Organizer')}
                          >
                            ⚠️ Send Warning
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {ev.flagged && ev.flagReason && (
                  <p className="flag-reason-text">
                    🚩 Flagged by {ev.flaggedByName || 'Faculty'}: "{ev.flagReason}"
                  </p>
                )}
                <div className="ig-post-body">
                  <p className="ig-caption">
                    📅 {new Date(ev.eventStart).toLocaleString()}
                    {ev.description ? ` — ${ev.description}` : ''}
                  </p>
                </div>
              </div>
            );
          })}
            </div>
          </section>
        )}

        {loading && <p className="no-posts-text">Loading posts...</p>}

        {!loading && posts.length === 0 && (
          <p className="no-posts-text">No posts found.</p>
        )}

        {!loading && posts.length > 0 && (
          <section className="admin-posts-section">
            <div className="admin-posts-section-head">
              <h2>Campus Posts</h2>
              <span className="admin-posts-count">{posts.length}</span>
            </div>
            <div className="myposts-feed">
          {posts.map((post) => {
            const comments = post.comments || [];

            return (
              <div className="ig-post" key={post._id}>
                <div className="ig-post-header">
                  {post.authorPhoto ? (
                    <img src={post.authorPhoto} alt="" className="ig-avatar" />
                  ) : (
                    <div className="ig-avatar ig-avatar-placeholder">
                      {(post.authorName || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="ig-header-text">
                    <p className="ig-username">{post.authorName}</p>
                    {post.location && <p className="ig-location">📍 {post.location}</p>}
                  </div>

                  {post.flagged && (
                    <span className="flag-badge" title={post.flagReason}>
                      🚩 Flagged
                    </span>
                  )}
                  {!!post.reports?.length && <span className="flag-badge" title={post.reports.map((report) => report.reason).join('\n')}>{post.reports.length} report{post.reports.length === 1 ? '' : 's'}</span>}
                  {(post.flagged || post.reports?.length > 0 || post.poll?.question) && (
                    <button type="button" className="btn-suspend" onClick={() => handlePostDelete(post)}>
                      {post.poll?.question ? 'Remove Poll' : 'Remove Post'}
                    </button>
                  )}
                  {post.archived && <span className="admin-archived-badge">Archived</span>}

                  <div className="ig-menu-wrap" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="ig-menu-dots"
                      onClick={() => setOpenMenuId(openMenuId === post._id ? null : post._id)}
                    >
                      ⋯
                    </button>
                    {openMenuId === post._id && (
                      <div className="ig-menu-dropdown">
                        <button
                          type="button"
                          onClick={() => openWarningModal(post.authorId, post.authorName)}
                        >
                          ⚠️ Send Warning
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {post.flagged && post.flagReason && (
                  <p className="flag-reason-text">
                    🚩 Flagged by {post.flaggedByName || 'Faculty'}: "{post.flagReason}"
                  </p>
                )}

                {post.images && post.images.length > 0 && (
                  <div className="ig-image-scroll">
                    {post.images.map((img, idx) => (
                      <img loading="lazy" decoding="async" key={idx} src={img} alt="" className="ig-image" />
                    ))}
                  </div>
                )}

                <div className="ig-post-body">
                  <p className="ig-caption">
                    <strong>{post.authorName}</strong> {post.caption}
                  </p>
                  {post.poll?.question && (
                    <div className="wa-poll">
                      <p className="wa-poll-question">{post.poll.question}</p>
                      {(post.poll.options || []).map((opt, idx) => (
                        <p key={idx} className="ig-timestamp" style={{ margin: '2px 0' }}>
                          • {opt.text} ({opt.votes?.length || 0} votes)
                        </p>
                      ))}
                    </div>
                  )}
                  {!!post.reports?.length && <div className="admin-report-list"><strong>Open reports</strong>{post.reports.map((report) => <p key={report._id}>{report.reason}</p>)}</div>}

                  <p className="ig-timestamp">
                    {new Date(post.createdAt).toLocaleDateString('en-US', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                </div>

                <div className="ig-comment-list">
                  {comments.length === 0 && (
                    <p className="no-posts-text" style={{ margin: '4px 16px' }}>
                      No comments on this post.
                    </p>
                  )}
                  {comments.map((c, idx) => {
                    const commentIdStr = c._id?.toString?.() || c._id;
                    return (
                      <p className="ig-comment-item" key={commentIdStr || idx}>
                        <strong>{c.authorName}</strong>
                        {c.text}
                        {c.flagged && <span className="flag-badge-inline">🚩</span>}
                        {commentIdStr && (
                          <button
                            type="button"
                            className="ig-comment-delete"
                            onClick={() => handleCommentDelete(post._id, commentIdStr)}
                          >
                            ✕
                          </button>
                        )}
                      </p>
                    );
                  })}
                </div>
              </div>
            );
          })}
            </div>
          </section>
        )}

        {warningTarget && (
          <div className="modal-overlay" onClick={closeWarningModal}>
            <div className="warning-modal" onClick={(e) => e.stopPropagation()}>
              <h3>Send Warning</h3>
              <p className="warning-modal-subtitle">
                To <strong>{warningTarget.name}</strong> — explain why this account may be suspended if the behavior continues.
              </p>
              <form onSubmit={handleSendWarning}>
                <textarea
                  placeholder="Write the reason for this warning..."
                  value={warningReason}
                  onChange={(e) => setWarningReason(e.target.value)}
                  required
                />
                <div className="modal-actions">
                  <button type="submit" disabled={sendingWarning}>
                    {sendingWarning ? 'Sending...' : 'Send Warning'}
                  </button>
                  <button type="button" onClick={closeWarningModal} disabled={sendingWarning}>
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default AdminPosts;
