import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import Navbar from '../components/Navbar';
import BottomNav from '../components/BottomNav';
import CampusPulseCard from '../components/CampusPulseCard';
import CampusPulseModal from '../components/CampusPulseModal';
import SavePostButton from '../components/SavePostButton';
import { getPreviewDigestFromUrl } from '../components/digestPreviewFixtures';
import '../components/Layout.css';
import './MyPosts.css';
import { getErrorMessage } from '../utils/getErrorMessage';


const FEED_PAGE_SIZE = 10;

function Home() {
  const nav = useNavigate();
  let stories = ["Coding Club", "Aarav", "Drama Soc", "Debate"];

  const [digest, setDigest] = useState(null);
  const [showPulseModal, setShowPulseModal] = useState(false);
  const [profile, setProfile] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [feedPage, setFeedPage] = useState(0);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);

  const [likedPosts, setLikedPosts] = useState({});
  const [likeCounts, setLikeCounts] = useState({});
  const [savedPostIds, setSavedPostIds] = useState([]);

  const [commentsByPost, setCommentsByPost] = useState({});
  const [commentDrafts, setCommentDrafts] = useState({});
  const [expandedComments, setExpandedComments] = useState({});

  // ---- Flag feature state ----
  const [openMenuId, setOpenMenuId] = useState(null);
  const [flagTarget, setFlagTarget] = useState(null); // { type: 'post'|'comment', postId, commentId, label }
  const [flagReason, setFlagReason] = useState('');
  const [submittingFlag, setSubmittingFlag] = useState(false);
  const [toast, setToast] = useState({ message: '', type: '' });

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: '', type: '' }), 3000);
  };

  const canModerate = profile && (profile.role === 'Faculty' || profile.role === 'Admin');

  useEffect(() => {
    let isMounted = true;
    let profileData = null;

    axios
      .get('http://localhost:3000/profile', { withCredentials: true })
      .then((profileRes) => {
        if (!isMounted) return;
        profileData = profileRes.data;
        setProfile(profileRes.data);
        setSavedPostIds((profileRes.data.savedPostIds || []).map(String));
        return axios.get('http://localhost:3000/post', { params: { limit: FEED_PAGE_SIZE, page: 0 }, withCredentials: true });
      })
      .then((postsRes) => {
        if (!isMounted || !postsRes) return;

        const initialLiked = {};
        const initialCounts = {};
        const initialComments = {};

        postsRes.data.forEach((p) => {
          initialLiked[p._id] = (p.likes || []).some(
            (id) => id === profileData._id || id?.toString?.() === profileData._id
          );
          initialCounts[p._id] = p.likes?.length || 0;
          initialComments[p._id] = p.comments || [];
        });

        setLikedPosts(initialLiked);
        setLikeCounts(initialCounts);
        setCommentsByPost(initialComments);
        setPosts(postsRes.data);
        setHasMorePosts(postsRes.headers['x-has-more'] === 'true');
      })
      .catch((err) => console.error('Error loading feed:', err))
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    // Campus Pulse Digest loader
    const preview = getPreviewDigestFromUrl();
    if (preview !== undefined) {
      setDigest(preview);
      if (preview && preview.showPopup) {
        const timer = setTimeout(() => {
          if (isMounted) setShowPulseModal(true);
        }, 800);
        return () => {
          isMounted = false;
          clearTimeout(timer);
        };
      }
    } else {
      axios
        .get('http://localhost:3000/explore/digest', { withCredentials: true })
        .then((res) => {
          if (!isMounted || !res.data?.digest) return;
          const liveDigest = res.data.digest;
          setDigest(liveDigest);

          if (liveDigest.showPopup) {
            setTimeout(() => {
              if (isMounted) {
                setShowPulseModal(true);
                axios
                  .post(
                    'http://localhost:3000/explore/digest/seen',
                    { weekKey: liveDigest.weekKey },
                    { withCredentials: true }
                  )
                  .catch(() => {});
              }
            }, 800);
          }
        })
        .catch(() => {
          // Never delay, block or break Home on error
        });
    }

    return () => {
      isMounted = false;
    };
  }, []);

  const handleVote = (postId, optionIndex, currentOptions) => {
    if (!profile) return;

    const updatedOptions = currentOptions.map((opt, idx) => {
      const currentVotes = (opt.votes || []).filter((id) => id !== profile._id);
      if (idx === optionIndex) currentVotes.push(profile._id);
      return { ...opt, votes: currentVotes };
    });

    setPosts((prev) =>
      prev.map((p) =>
        p._id === postId ? { ...p, poll: { ...p.poll, options: updatedOptions } } : p
      )
    );

    axios
      .patch(`http://localhost:3000/post/${postId}/vote`, { optionIndex }, { withCredentials: true })
      .catch((err) => console.error('Error voting:', err));
  };

  const handleLikeToggle = (postId) => {
    const isLiked = !!likedPosts[postId];

    setLikedPosts((prev) => ({ ...prev, [postId]: !isLiked }));
    setLikeCounts((prev) => {
      const current = prev[postId] || 0;
      return { ...prev, [postId]: isLiked ? Math.max(current - 1, 0) : current + 1 };
    });

    axios
      .patch(`http://localhost:3000/post/${postId}/like`, {}, { withCredentials: true })
      .catch((err) => {
        console.error('Error toggling like:', err);
        setLikedPosts((prev) => ({ ...prev, [postId]: isLiked }));
        setLikeCounts((prev) => ({ ...prev, [postId]: prev[postId] }));
      });
  };

  const handleCommentDraftChange = (postId, value) => {
    setCommentDrafts((prev) => ({ ...prev, [postId]: value }));
  };

  const handleCommentSubmit = (postId) => {
    const text = (commentDrafts[postId] || '').trim();
    if (!text || !profile) return;

    setCommentDrafts((prev) => ({ ...prev, [postId]: '' }));
    setExpandedComments((prev) => ({ ...prev, [postId]: true }));

    axios
      .post(`http://localhost:3000/post/${postId}/comment`, { text }, { withCredentials: true })
      .then((res) => {
        setCommentsByPost((prev) => ({
          ...prev,
          [postId]: [...(prev[postId] || []), res.data],
        }));
      })
      .catch((err) => console.error('Error posting comment:', err));
  };

  const handleCommentDelete = (postId, commentId) => {
    if (!commentId) return;

    setCommentsByPost((prev) => ({
      ...prev,
      [postId]: (prev[postId] || []).filter((c) => c._id !== commentId),
    }));

    axios
      .delete(`http://localhost:3000/post/${postId}/comment/${commentId}`, { withCredentials: true })
      .catch((err) => console.error('Error deleting comment:', err));
  };

  const toggleExpandComments = (postId) => {
    setExpandedComments((prev) => ({ ...prev, [postId]: !prev[postId] }));
  };

  // ---- Flag feature handlers ----
  const openFlagModal = (type, postId, commentId, label) => {
    setFlagTarget({ type, postId, commentId, label });
    setFlagReason('');
    setOpenMenuId(null);
  };

  const closeFlagModal = () => {
    setFlagTarget(null);
    setFlagReason('');
  };

  const handleSubmitFlag = (e) => {
    e.preventDefault();
    if (!flagReason.trim()) {
      showToast('Please write a reason for flagging', 'error');
      return;
    }

    setSubmittingFlag(true);
    const isUserReport = flagTarget.type === 'post' && !canModerate;
    const url = isUserReport
      ? `http://localhost:3000/post/${flagTarget.postId}/report`
      : flagTarget.type === 'post'
        ? `http://localhost:3000/post/${flagTarget.postId}/flag`
        : `http://localhost:3000/post/${flagTarget.postId}/comment/${flagTarget.commentId}/flag`;

    (isUserReport ? axios.post(url, { reason: flagReason.trim() }, { withCredentials: true }) : axios.patch(url, { reason: flagReason.trim() }, { withCredentials: true }))
      .then(() => {
        showToast(isUserReport ? 'Report sent to administrators' : `${flagTarget.type === 'post' ? 'Post' : 'Comment'} flagged`, 'success');
        if (flagTarget.type === 'post' && !isUserReport) {
          setPosts((prev) =>
            prev.map((p) =>
              p._id === flagTarget.postId
                ? { ...p, flagged: true, flagReason: flagReason.trim() }
                : p
            )
          );
        } else {
          setCommentsByPost((prev) => ({
            ...prev,
            [flagTarget.postId]: (prev[flagTarget.postId] || []).map((c) =>
              (c._id?.toString?.() || c._id) === flagTarget.commentId
                ? { ...c, flagged: true }
                : c
            ),
          }));
        }
        closeFlagModal();
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'))
      .finally(() => setSubmittingFlag(false));
  };

  const visiblePosts = posts.filter((p) => !p.archived && !p.poll);

  const loadMorePosts = async () => {
    if (loadingMorePosts || !hasMorePosts) return;
    setLoadingMorePosts(true);
    const nextPage = feedPage + 1;
    try {
      const { data, headers } = await axios.get('http://localhost:3000/post', { params: { limit: FEED_PAGE_SIZE, page: nextPage }, withCredentials: true });
      setPosts((current) => [...current, ...data]);
      setLikedPosts((current) => ({ ...current, ...Object.fromEntries(data.map((post) => [post._id, (post.likes || []).some((id) => String(id) === String(profile?._id))])) }));
      setLikeCounts((current) => ({ ...current, ...Object.fromEntries(data.map((post) => [post._id, post.likes?.length || 0])) }));
      setCommentsByPost((current) => ({ ...current, ...Object.fromEntries(data.map((post) => [post._id, post.comments || []])) }));
      setFeedPage(nextPage);
      setHasMorePosts(headers['x-has-more'] === 'true');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoadingMorePosts(false);
    }
  };

  return (
    <div className="page-wrapper" onClick={() => setOpenMenuId(null)}>
      <BottomNav />

      <div className="app-shell">
        <Navbar />

        {toast.message && (
          <div className={`post-toast ${toast.type === 'error' ? 'post-toast-error' : 'post-toast-success'}`}>
            {toast.message}
          </div>
        )}

        <div className="feed-header">
          <p className="eyebrow">For You</p>
          <h1>Happening on campus</h1>
          <p className="subtext">Tuned to the accounts you follow, plus what campus can't stop talking about.</p>
        </div>

        <div className="stories-row">
          <div className="story story-add">
            <div className="story-ring add-ring">+</div>
            <span>Your story</span>
          </div>

          {stories.map((name) => (
            <div className="story" key={name}>
              <div className="story-ring"></div>
              <span>{name}</span>
            </div>
          ))}
        </div>

        {/* Campus Pulse Digest Card */}
        <CampusPulseCard digest={digest} />

        <div className="myposts-feed feed-placeholder">
          {loading && <p className="no-posts-text">Loading feed...</p>}

          {!loading && visiblePosts.length === 0 && (
            <p className="no-posts-text">No posts yet — be the first to share something!</p>
          )}

          {!loading &&
            visiblePosts.map((post) => {
              const isLiked = !!likedPosts[post._id];
              const likeCount = likeCounts[post._id] || 0;
              const comments = commentsByPost[post._id] || [];
              const isExpanded = !!expandedComments[post._id];
              const draft = commentDrafts[post._id] || '';

              return (
                <div className="ig-post" key={post._id}>
                  <div className="ig-post-header">
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', flex: 1 }}
                      onClick={() => post.authorId && nav(`/profile/${post.authorId}`)}
                    >
                      {post.authorPhoto ? (
                        <img src={post.authorPhoto} alt="" className="ig-avatar" loading="lazy" decoding="async" />
                      ) : (
                        <div className="ig-avatar ig-avatar-placeholder">
                          {(post.authorName || 'U').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="ig-header-text">
                        <p className="ig-username">{post.authorName}</p>
                        {post.location && <p className="ig-location">📍 {post.location}</p>}
                      </div>
                    </div>

                    {post.flagged && <span className="flag-badge">🚩 Flagged</span>}

                    {profile && (
                      <div className="ig-menu-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ig-menu-dots"
                          aria-label={canModerate ? "Post moderation options" : "Report post"}
                          onClick={() => setOpenMenuId(openMenuId === post._id ? null : post._id)}
                        >
                          ⋯
                        </button>
                        {openMenuId === post._id && (
                          <div className="ig-menu-dropdown">
                            <button
                              type="button"
                              onClick={() => openFlagModal('post', post._id, null, post.authorName)}
                            >
                              {canModerate ? '🚩 Flag Post' : '⚑ Report Post'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {post.images && post.images.length > 0 && (
                    <div className="ig-image-scroll">
                      {post.images.map((img, idx) => (
                        <img key={idx} src={img} alt="" className="ig-image" loading="lazy" decoding="async" />
                      ))}
                    </div>
                  )}

                  <div className="ig-actions">
                    <button
                      type="button"
                      className={`ig-action-btn ig-like-btn ${isLiked ? 'liked' : ''}`}
                      aria-label={isLiked ? 'Unlike post' : 'Like post'}
                      onClick={() => handleLikeToggle(post._id)}
                    >
                      <span>{isLiked ? '❤️' : '🤍'}</span>
                      {likeCount > 0 && <span className="ig-action-count">{likeCount}</span>}
                    </button>

                    <button
                      type="button"
                      className="ig-action-btn ig-comment-btn"
                      aria-label="View comments"
                      onClick={() => toggleExpandComments(post._id)}
                    >
                      <span>💬</span>
                      {comments.length > 0 && (
                        <span className="ig-action-count">{comments.length}</span>
                      )}
                    </button>

                    <SavePostButton
                      postId={post._id}
                      initialSaved={savedPostIds.includes(String(post._id))}
                      postPreview={{ image: post.images?.[0], caption: post.caption }}
                      onChange={(id, saved) => setSavedPostIds((current) => saved ? [...new Set([...current, String(id)])] : current.filter((item) => item !== String(id)))}
                      onError={(err) => showToast(getErrorMessage(err), 'error')}
                    />
                  </div>

                  {likeCount > 0 && (
                    <p className="ig-likes-count">
                      {likeCount} {likeCount === 1 ? 'like' : 'likes'}
                    </p>
                  )}

                  <div className="ig-post-body">
                    {post.song && <p className="ig-song">🎵 {post.song}</p>}

                    {post.driveLink && (
                      <a
                        href={post.driveLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="drive-link-btn"
                      >
                        📁 Upload Your Event Photos
                      </a>
                    )}

                    <p className="ig-caption">
                      <strong
                        style={{ cursor: 'pointer' }}
                        onClick={() => post.authorId && nav(`/profile/${post.authorId}`)}
                      >
                        {post.authorName}
                      </strong>{' '}
                      {post.caption}
                    </p>

                    {post.poll && post.poll.options?.length > 0 && (() => {
                      const pollOptions = post.poll.options;
                      const totalVotes = pollOptions.reduce((sum, opt) => sum + (opt.votes?.length || 0), 0);
                      const myVoteIndex = pollOptions.findIndex((opt) => (opt.votes || []).includes(profile?._id));
                      const hasVoted = myVoteIndex !== -1;

                      return (
                        <div className="wa-poll">
                          <p className="wa-poll-question">{post.poll.question}</p>
                          <div className="wa-poll-options">
                            {pollOptions.map((opt, idx) => {
                              const voteCount = opt.votes?.length || 0;
                              const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
                              const isSelected = myVoteIndex === idx;

                              return (
                                <div
                                  key={idx}
                                  className={`wa-poll-option ${hasVoted ? 'wa-poll-voted' : ''} ${
                                    isSelected ? 'wa-poll-selected' : ''
                                  }`}
                                  onClick={() => {
                                    if (!isSelected) handleVote(post._id, idx, pollOptions);
                                  }}
                                >
                                  {hasVoted && (
                                    <div className="wa-poll-fill" style={{ width: `${percent}%` }}></div>
                                  )}
                                  <div className="wa-poll-option-content">
                                    <span className="wa-poll-radio">
                                      {isSelected && <span className="wa-poll-radio-dot"></span>}
                                    </span>
                                    <span className="wa-poll-option-text">{opt.text}</span>
                                    {hasVoted && <span className="wa-poll-percent">{percent}%</span>}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <p className="wa-poll-footer">
                            {hasVoted ? 'Tap to change your vote' : 'Select an option'}
                          </p>
                        </div>
                      );
                    })()}

                    <p className="ig-timestamp">
                      {new Date(post.createdAt).toLocaleDateString('en-US', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                  </div>

                  <div>
                    {comments.length > 0 && !isExpanded && (
                      <button
                        type="button"
                        className="ig-view-comments"
                        onClick={() => toggleExpandComments(post._id)}
                      >
                        View {comments.length === 1 ? 'the' : `all ${comments.length}`} comment
                        {comments.length === 1 ? '' : 's'}
                      </button>
                    )}

                    {isExpanded && comments.length > 0 && (
                      <div className="ig-comment-list">
                        {comments.map((c, idx) => {
                          const commentIdStr = c._id?.toString?.() || c._id;
                          const authorIdStr = c.authorId?.toString?.() || c.authorId;
                          const canDelete =
                            commentIdStr &&
                            profile &&
                            (authorIdStr === profile._id || post.authorId === profile._id);

                          return (
                            <p className="ig-comment-item" key={commentIdStr || idx}>
                              <strong
                                style={{ cursor: 'pointer' }}
                                onClick={() => c.authorId && nav(`/profile/${c.authorId}`)}
                              >
                                {c.authorName}
                              </strong>{' '}
                              {c.text}
                              {c.flagged && <span className="flag-badge-inline">🚩</span>}
                              {canDelete && (
                                <button
                                  type="button"
                                  className="ig-comment-delete"
                                  onClick={() => handleCommentDelete(post._id, commentIdStr)}
                                >
                                  ✕
                                </button>
                              )}
                              {canModerate && commentIdStr && !c.flagged && (
                                <button
                                  type="button"
                                  className="ig-comment-flag"
                                  onClick={() => openFlagModal('comment', post._id, commentIdStr, c.authorName)}
                                >
                                  Flag
                                </button>
                              )}
                            </p>
                          );
                        })}
                      </div>
                    )}

                    <div className="ig-comment-input-row">
                      <input
                        type="text"
                        className="ig-comment-input"
                        aria-label={`Write a comment on ${post.authorName || 'this post'}'s post`}
                        placeholder="Add a comment..."
                        value={draft}
                        onChange={(e) => handleCommentDraftChange(post._id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCommentSubmit(post._id);
                        }}
                      />
                      <button
                        type="button"
                        className={`ig-comment-post-btn ${draft.trim() ? 'active' : ''}`}
                        onClick={() => handleCommentSubmit(post._id)}
                      >
                        Post
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
        {hasMorePosts && <button className="load-more-posts" onClick={loadMorePosts} disabled={loadingMorePosts}>{loadingMorePosts ? 'Loading…' : 'Load more posts'}</button>}
      </div>

      {flagTarget && (
        <div className="modal-overlay" onClick={closeFlagModal}>
          <div className="warning-modal" onClick={(e) => e.stopPropagation()}>
            <h3>{flagTarget.type === 'post' && !canModerate ? 'Report Post' : `Flag ${flagTarget.type === 'post' ? 'Post' : 'Comment'}`}</h3>
            <p className="warning-modal-subtitle">
              By <strong>{flagTarget.label}</strong> — explain why this {flagTarget.type} violates college rules.
            </p>
            <form onSubmit={handleSubmitFlag}>
              <textarea
                aria-label="Reason for report or flag"
                placeholder={flagTarget.type === 'post' && !canModerate ? 'Describe the issue for administrators...' : 'Write the reason for flagging...'}
                value={flagReason}
                onChange={(e) => setFlagReason(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" disabled={submittingFlag}>
                  {submittingFlag ? 'Sending...' : flagTarget.type === 'post' && !canModerate ? 'Send report' : 'Flag'}
                </button>
                <button type="button" onClick={closeFlagModal} disabled={submittingFlag}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CampusPulseModal
        digest={digest}
        isOpen={showPulseModal}
        onClose={() => setShowPulseModal(false)}
      />
    </div>
  );
}

export default Home;
