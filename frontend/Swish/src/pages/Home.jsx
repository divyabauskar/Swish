import { API_BASE_URL } from '../config/api';
import { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import Navbar from '../components/Navbar';
import BottomNav from '../components/BottomNav';
import CampusPulseCard from '../components/CampusPulseCard';
import CampusPulseModal from '../components/CampusPulseModal';
import SavePostButton from '../components/SavePostButton';
import StoryCreatorModal from '../components/StoryCreatorModal';
import StoryViewerModal from '../components/StoryViewerModal';
import { getPreviewDigestFromUrl } from '../components/digestPreviewFixtures';
import '../components/Layout.css';
import '../components/Stories.css';
import './MyPosts.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import {
  formatLocalDate,
  formatLocalTime,
  getPollStatusDisplay,
} from '../utils/pollDeadline';


const FEED_PAGE_SIZE = 10;
const currentTimeMs = () => Date.now();

function dedupeStoryGroups(groups, currentUserId) {
  const seenIds = new Set();
  const ownId = currentUserId ? String(currentUserId) : null;
  const result = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const uid = group?.user?._id ? String(group.user._id) : null;
    if (!uid || uid === ownId || seenIds.has(uid)) continue;
    seenIds.add(uid);
    result.push(group);
  }
  return result;
}

function Home() {
  const nav = useNavigate();
  const location = useLocation();
  const highlightId = new URLSearchParams(location.search).get('highlight');
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  // ---- Stories state ----
  const [storiesLoading, setStoriesLoading] = useState(true);
  const [ownStoryGroup, setOwnStoryGroup] = useState(null);
  const [followedStoryGroups, setFollowedStoryGroups] = useState([]);
  const [storyConfig, setStoryConfig] = useState(null);
  const [showStoryCreator, setShowStoryCreator] = useState(false);
  const [viewerState, setViewerState] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: '', type: '' }), 3000);
  };

  const loadStories = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/stories`, { withCredentials: true });
      const own = res.data?.ownGroup || null;
      const ownId = own?.user?._id || res.data?.currentUser?._id;
      setStoryConfig(res.data?.config || null);
      setOwnStoryGroup(own);
      setFollowedStoryGroups(
        dedupeStoryGroups(res.data?.followedGroups, ownId)
      );
    } catch {
      // Keep Home usable even if stories fail to load
    } finally {
      setStoriesLoading(false);
    }
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadStories();
      }
    };
    window.addEventListener('swish:stories-refresh', loadStories);
    window.addEventListener('focus', loadStories);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('swish:stories-refresh', loadStories);
      window.removeEventListener('focus', loadStories);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadStories]);

  const canModerate = profile && (profile.role === 'Faculty' || profile.role === 'Admin');

  useEffect(() => {
    let isMounted = true;
    axios
      .get(`${API_BASE_URL}/stories`, { withCredentials: true })
      .then((storiesRes) => {
        if (!isMounted) return;
        const own = storiesRes.data?.ownGroup || null;
        const ownId = own?.user?._id || storiesRes.data?.currentUser?._id;
        setStoryConfig(storiesRes.data?.config || null);
        setOwnStoryGroup(own);
        setFollowedStoryGroups(
          dedupeStoryGroups(storiesRes.data?.followedGroups, ownId)
        );
      })
      .catch(() => {
        // Keep Home usable even if stories fail to load
      })
      .finally(() => {
        if (isMounted) setStoriesLoading(false);
      });
    Promise.all([
      axios.get(`${API_BASE_URL}/profile`, { withCredentials: true }),
      axios.get(`${API_BASE_URL}/post`, { params: { limit: FEED_PAGE_SIZE, page: 0 }, withCredentials: true }),
    ])
      .then(([profileRes, postsRes]) => {
        if (!isMounted) return;
        const profileData = profileRes.data;
        setProfile(profileData);
        setSavedPostIds((profileData.savedPostIds || []).map(String));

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

        if (
          highlightId &&
          !postsRes.data.some((p) => String(p._id) === String(highlightId))
        ) {
          axios
            .get(`${API_BASE_URL}/post/${highlightId}`, { withCredentials: true })
            .then((singleRes) => {
              if (!isMounted || !singleRes.data?._id) return;
              const targetPost = singleRes.data;
              setLikedPosts((prev) => ({
                ...prev,
                [targetPost._id]: (targetPost.likes || []).some(
                  (id) => id === profileData._id || id?.toString?.() === profileData._id
                ),
              }));
              setLikeCounts((prev) => ({
                ...prev,
                [targetPost._id]: targetPost.likes?.length || 0,
              }));
              setCommentsByPost((prev) => ({
                ...prev,
                [targetPost._id]: targetPost.comments || [],
              }));
              setPosts((prev) =>
                prev.some((p) => String(p._id) === String(targetPost._id))
                  ? prev
                  : [targetPost, ...prev]
              );
            })
            .catch(() => {});
        }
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
        .get(`${API_BASE_URL}/explore/digest`, { withCredentials: true })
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
                    `${API_BASE_URL}/explore/digest/seen`,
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
  }, [highlightId]);

  useEffect(() => {
    if (!loading && highlightId) {
      const el = document.getElementById(`home-post-${highlightId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [loading, highlightId, posts.length]);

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
      .patch(`${API_BASE_URL}/post/${postId}/vote`, { optionIndex }, { withCredentials: true })
      .then((res) => {
        if (res.data?.poll) {
          setPosts((prev) =>
            prev.map((p) => (p._id === postId ? { ...p, poll: res.data.poll } : p))
          );
        }
      })
      .catch((err) => {
        console.error('Error voting:', err);
        setPosts((prev) =>
          prev.map((p) =>
            p._id === postId ? { ...p, poll: { ...p.poll, options: currentOptions } } : p
          )
        );
        showToast(getErrorMessage(err), 'error');
        if (err?.response?.status === 403) setNowMs(currentTimeMs());
      });
  };

  const handleLikeToggle = (postId) => {
    const isLiked = !!likedPosts[postId];

    setLikedPosts((prev) => ({ ...prev, [postId]: !isLiked }));
    setLikeCounts((prev) => {
      const current = prev[postId] || 0;
      return { ...prev, [postId]: isLiked ? Math.max(current - 1, 0) : current + 1 };
    });

    axios
      .patch(`${API_BASE_URL}/post/${postId}/like`, {}, { withCredentials: true })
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
      .post(`${API_BASE_URL}/post/${postId}/comment`, { text }, { withCredentials: true })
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
      .delete(`${API_BASE_URL}/post/${postId}/comment/${commentId}`, { withCredentials: true })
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
      ? `${API_BASE_URL}/post/${flagTarget.postId}/report`
      : flagTarget.type === 'post'
        ? `${API_BASE_URL}/post/${flagTarget.postId}/flag`
        : `${API_BASE_URL}/post/${flagTarget.postId}/comment/${flagTarget.commentId}/flag`;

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

  const visiblePosts = posts.filter((p) => !p.archived && !p.poll && !p.eventDetails?.eventStart && !p.calendarEventId);

  const loadMorePosts = async () => {
    if (loadingMorePosts || !hasMorePosts) return;
    setLoadingMorePosts(true);
    const nextPage = feedPage + 1;
    try {
      const { data, headers } = await axios.get(`${API_BASE_URL}/post`, { params: { limit: FEED_PAGE_SIZE, page: nextPage }, withCredentials: true });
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

  const openStoryViewer = (groupsToView, initialIndex) => {
    if (!groupsToView.length) return;
    setViewerState({
      groups: groupsToView,
      initialGroupIndex: initialIndex,
    });
  };

  const handleStoryPublished = () => {
    setShowStoryCreator(false);
    showToast('Your story is live for 24 hours!', 'success');
    loadStories();
  };

  const handleStoryViewed = useCallback((ownerId, storyId) => {
    const updateGroup = (group) => {
      if (!group || String(group.user?._id) !== String(ownerId)) return group;
      const nextStories = (group.stories || []).map((s) =>
        String(s._id) === String(storyId) ? { ...s, viewed: true } : s
      );
      const unseenCount = nextStories.filter((s) => !s.viewed).length;
      return {
        ...group,
        hasUnseen: unseenCount > 0,
        unseenCount,
        stories: nextStories,
      };
    };

    setFollowedStoryGroups((prev) => prev.map(updateGroup));
    setViewerState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        groups: prev.groups.map(updateGroup),
      };
    });
  }, []);

  const handleStoryDeleted = useCallback(
    (ownerId, storyId) => {
      const stripStory = (group) => {
        if (!group || String(group.user?._id) !== String(ownerId)) return group;
        const remaining = (group.stories || []).filter(
          (s) => String(s._id) !== String(storyId)
        );
        return remaining.length ? { ...group, stories: remaining } : null;
      };

      setOwnStoryGroup((prev) => stripStory(prev));
      setFollowedStoryGroups((prev) => prev.map(stripStory).filter(Boolean));
      setViewerState((prev) => {
        if (!prev) return null;
        const nextGroups = prev.groups.map(stripStory).filter(Boolean);
        if (!nextGroups.length) return null;
        return {
          ...prev,
          groups: nextGroups,
          initialGroupIndex: Math.min(prev.initialGroupIndex, nextGroups.length - 1),
        };
      });
      showToast('Story deleted.', 'success');
      loadStories();
    },
    [loadStories]
  );

  const handleStoryEngagementChange = useCallback((ownerId, storyId, patch) => {
    const patchGroup = (group) => {
      if (!group || String(group.user?._id) !== String(ownerId)) return group;
      return {
        ...group,
        stories: (group.stories || []).map((s) =>
          String(s._id) === String(storyId) ? { ...s, ...patch } : s
        ),
      };
    };

    setOwnStoryGroup((prev) => patchGroup(prev));
    setFollowedStoryGroups((prev) => prev.map(patchGroup));
    setViewerState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        groups: prev.groups.map(patchGroup),
      };
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const targetStoryId = params.get('storyId');
    if (!targetStoryId) return undefined;

    let active = true;
    axios
      .get(`${API_BASE_URL}/stories/${targetStoryId}`, { withCredentials: true })
      .then((res) => {
        if (!active || !res.data?.story) return;
        const ownerGroup = {
          user: res.data.user,
          isOwn: Boolean(res.data.isOwn),
          hasUnseen: true,
          stories: [res.data.story],
        };
        setViewerState({
          groups: [ownerGroup],
          initialGroupIndex: 0,
          initialStoryIndex: 0,
        });
        nav('/home', { replace: true });
      })
      .catch((err) => {
        if (!active) return;
        if (err?.response?.status === 410 && err?.response?.data?.isOwner) {
          nav(`/settings?section=archive&storyId=${targetStoryId}`, { replace: true });
          return;
        }
        showToast('This story has expired or is no longer available.', 'error');
        nav('/home', { replace: true });
      });

    return () => {
      active = false;
    };
  }, [location.search, nav]);

  return (
    <div className="page-wrapper" onClick={() => setOpenMenuId(null)}>
      <BottomNav />

      <div className="app-shell">
        <Navbar />

        {toast.message && (
          <div className={`global-toast ${toast.type === 'error' ? 'post-toast-error' : 'post-toast-success'}`} role="status">
            {toast.message}
          </div>
        )}

        <div className="feed-header">
          <p className="eyebrow">For You</p>
          <h1>Happening on campus</h1>
          <p className="subtext">Tuned to the accounts you follow, plus what campus can't stop talking about.</p>
        </div>

        <div className="stories-row" aria-label="Campus stories">
          <div className="story story-add">
            {ownStoryGroup && ownStoryGroup.stories?.length > 0 ? (
              <>
                <button
                  type="button"
                  className="story-trigger"
                  aria-label="View your active stories"
                  onClick={() => openStoryViewer([ownStoryGroup, ...followedStoryGroups], 0)}
                >
                  <div className="story-ring story-ring--unseen">
                    <div className="story-avatar-wrap">
                      {profile?.profilePhoto || ownStoryGroup.user?.profilePhoto ? (
                        <img
                          src={profile?.profilePhoto || ownStoryGroup.user.profilePhoto}
                          alt="Your story"
                          className="story-avatar-img"
                        />
                      ) : (
                        <span className="story-avatar-fallback">
                          {(profile?.fullname || ownStoryGroup.user?.fullname || 'Y')[0].toUpperCase()}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="story-label">Your story</span>
                </button>
                <button
                  type="button"
                  className="story-add-badge"
                  aria-label="Add another story"
                  title="Add another story"
                  onClick={() => setShowStoryCreator(true)}
                >
                  +
                </button>
              </>
            ) : (
              <button
                type="button"
                className="story-trigger"
                aria-label="Add your story"
                onClick={() => setShowStoryCreator(true)}
              >
                <div className="story-ring story-ring--add">+</div>
                <span className="story-label">Your story</span>
              </button>
            )}
          </div>

          {storiesLoading && (
            <>
              <div className="story" aria-hidden="true">
                <div className="story-skeleton" />
              </div>
              <div className="story" aria-hidden="true">
                <div className="story-skeleton" />
              </div>
              <div className="story" aria-hidden="true">
                <div className="story-skeleton" />
              </div>
            </>
          )}

          {!storiesLoading &&
            followedStoryGroups.map((group, idx) => {
              const displayName = group.user?.fullname || 'Campus User';
              const ringClass = group.hasUnseen ? 'story-ring--unseen' : 'story-ring--seen';
              const combinedGroups = ownStoryGroup
                ? [ownStoryGroup, ...followedStoryGroups]
                : followedStoryGroups;
              const targetIndex = ownStoryGroup ? idx + 1 : idx;

              return (
                <div className="story" key={group.user._id}>
                  <button
                    type="button"
                    className="story-trigger"
                    aria-label={`View ${displayName}'s story${group.hasUnseen ? ' (new)' : ''}`}
                    onClick={() => openStoryViewer(combinedGroups, targetIndex)}
                  >
                    <div className={`story-ring ${ringClass}`}>
                      <div className="story-avatar-wrap">
                        {group.user?.profilePhoto ? (
                          <img
                            src={group.user.profilePhoto}
                            alt={displayName}
                            className="story-avatar-img"
                          />
                        ) : (
                          <span className="story-avatar-fallback">
                            {displayName[0].toUpperCase()}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="story-label" title={displayName}>
                      {displayName}
                    </span>
                  </button>
                </div>
              );
            })}

          {!storiesLoading && followedStoryGroups.length === 0 && !ownStoryGroup && (
            <span className="stories-empty-hint">
              No active campus stories right now — share yours!
            </span>
          )}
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
                <div
                  id={`home-post-${post._id}`}
                  className={`ig-post ${
                    highlightId === String(post._id) ? 'event-post-highlighted' : ''
                  }`}
                  key={post._id}
                >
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

                    {profile &&
                      !(profile._id && post.authorId && String(post.authorId) === String(profile._id)) &&
                      !(canModerate && post.authorRole === 'Faculty') && (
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

                    {!post.poll && post.eventDetails?.eventStart && (
                      <div className="event-meta-pill-box">
                        {post.eventDetails.eventTitle && (
                          <strong>{post.eventDetails.eventTitle}</strong>
                        )}
                        <span>
                          📅 {formatLocalDate(post.eventDetails.eventStart)} · 🕒{' '}
                          {formatLocalTime(post.eventDetails.eventStart)}
                          {post.eventDetails.eventEnd
                            ? ` – ${formatLocalTime(post.eventDetails.eventEnd)}`
                            : ''}
                        </span>
                        {post.eventDetails.eventLocation && (
                          <span>📍 {post.eventDetails.eventLocation}</span>
                        )}
                        {post.eventDetails.eventDescription && (
                          <p className="event-meta-desc">
                            {post.eventDetails.eventDescription}
                          </p>
                        )}
                      </div>
                    )}

                    {post.poll && post.poll.options?.length > 0 && (() => {
                      const pollOptions = post.poll.options;
                      const totalVotes = pollOptions.reduce((sum, opt) => sum + (opt.votes?.length || 0), 0);
                      const myVoteIndex = pollOptions.findIndex((opt) => (opt.votes || []).includes(profile?._id));
                      const hasVoted = myVoteIndex !== -1;
                      const statusInfo = getPollStatusDisplay(post.poll, nowMs);
                      const showPercent = hasVoted || statusInfo.isClosed;

                      return (
                        <div className="wa-poll">
                          <div className="wa-poll-top-row">
                            <p className="wa-poll-question">{post.poll.question}</p>
                            <span
                              className={`poll-status-pill ${
                                statusInfo.isClosed
                                  ? 'poll-status-pill--closed'
                                  : 'poll-status-pill--open'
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
                                <div
                                  key={idx}
                                  className={`wa-poll-option ${showPercent ? 'wa-poll-voted' : ''} ${
                                    isSelected ? 'wa-poll-selected' : ''
                                  } ${statusInfo.isClosed ? 'wa-poll-disabled' : ''}`}
                                  onClick={() => {
                                    if (!statusInfo.isClosed && !isSelected) {
                                      handleVote(post._id, idx, pollOptions);
                                    }
                                  }}
                                >
                                  {showPercent && (
                                    <div className="wa-poll-fill" style={{ width: `${percent}%` }}></div>
                                  )}
                                  <div className="wa-poll-option-content">
                                    <span className="wa-poll-radio">
                                      {isSelected && <span className="wa-poll-radio-dot"></span>}
                                    </span>
                                    <span className="wa-poll-option-text">{opt.text}</span>
                                    {showPercent && <span className="wa-poll-percent">{percent}%</span>}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <p className="wa-poll-footer">
                            {totalVotes} vote{totalVotes === 1 ? '' : 's'}
                            {statusInfo.isClosed
                              ? ' · Final results'
                              : hasVoted
                              ? ' · Tap to change your vote'
                              : ' · Select an option'}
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
                              {canModerate &&
                                commentIdStr &&
                                !c.flagged &&
                                String(authorIdStr || '') !== String(profile?._id || '') &&
                                c.authorRole !== 'Faculty' && (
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

      <StoryCreatorModal
        isOpen={showStoryCreator}
        config={storyConfig}
        onClose={() => setShowStoryCreator(false)}
        onPublished={handleStoryPublished}
      />

      {viewerState && viewerState.groups?.length > 0 && (
        <StoryViewerModal
          groups={viewerState.groups}
          initialGroupIndex={viewerState.initialGroupIndex}
          initialStoryIndex={viewerState.initialStoryIndex || 0}
          currentUserId={profile?._id}
          currentUserRole={profile?.role}
          imageDurationMs={storyConfig?.imageDurationMs || 5000}
          maxCommentLength={storyConfig?.maxCommentLength || 300}
          onClose={() => {
            setViewerState(null);
            loadStories();
          }}
          onStoryViewed={handleStoryViewed}
          onStoryDeleted={handleStoryDeleted}
          onStoryEngagementChange={handleStoryEngagementChange}
          onStoryReshared={() => {
            showToast('Shared to your story!', 'success');
            loadStories();
          }}
          onOpenCreator={() => setShowStoryCreator(true)}
        />
      )}
    </div>
  );
}

export default Home;
