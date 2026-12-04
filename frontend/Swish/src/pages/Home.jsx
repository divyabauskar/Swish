import { API_BASE_URL } from '../config/api';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import CampusPulseCard from '../components/CampusPulseCard';
import CampusPulseModal from '../components/CampusPulseModal';
import StoryCreatorModal from '../components/StoryCreatorModal';
import StoryViewerModal from '../components/StoryViewerModal';
import { getPreviewDigestFromUrl } from '../components/digestPreviewFixtures';
import PostCard from '../components/ui/PostCard';
import {
  EmptyState,
  FollowButton,
  LoadingState,
  ProgressBar,
  UserAvatar,
} from '../components/ui/Primitives';
import '../components/Layout.css';
import '../components/Stories.css';
import './MyPosts.css';
import './Home.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import { getPollStatusDisplay } from '../utils/pollDeadline';
import { isPostLikedByUser } from '../utils/postLikes';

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

  const [digest, setDigest] = useState(() => {
    const preview = getPreviewDigestFromUrl();
    return preview !== undefined ? preview : null;
  });
  const [showPulseModal, setShowPulseModal] = useState(false);
  const [profile, setProfile] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [feedPage, setFeedPage] = useState(0);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);

  const [likedPosts, setLikedPosts] = useState({});
  const [likeCounts, setLikeCounts] = useState({});
  const likingPostIdsRef = useRef(new Set());
  const [savedPostIds, setSavedPostIds] = useState([]);

  const [commentsByPost, setCommentsByPost] = useState({});
  const [commentDrafts, setCommentDrafts] = useState({});
  const [expandedComments, setExpandedComments] = useState({});

  // ---- Follow state for feed authors & peer suggestions ----
  const [followMap, setFollowMap] = useState({}); // userId -> 'none'|'requested'|'following'|'follow_back'
  const [followLoadingMap, setFollowLoadingMap] = useState({});
  const [suggestedPeers, setSuggestedPeers] = useState([]);
  const [openPolls, setOpenPolls] = useState([]);

  // ---- Flag feature state ----
  const [openMenuId, setOpenMenuId] = useState(null);
  const [flagTarget, setFlagTarget] = useState(null);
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
      setFollowedStoryGroups(dedupeStoryGroups(res.data?.followedGroups, ownId));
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

  const canModerate = profile && profile.role === 'Admin';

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
        setFollowedStoryGroups(dedupeStoryGroups(storiesRes.data?.followedGroups, ownId));
      })
      .catch(() => {})
      .finally(() => {
        if (isMounted) setStoriesLoading(false);
      });

    const profileRequest = axios.get(`${API_BASE_URL}/profile`, { withCredentials: true });
    profileRequest
      .then((profileRes) => {
        const uid = profileRes.data?._id;
        if (!isMounted || !uid) return;
        axios
          .get(`${API_BASE_URL}/users/${uid}/following`, { withCredentials: true })
          .then((followingRes) => {
            if (!isMounted) return;
            const nextMap = {};
            (followingRes.data || []).forEach((u) => {
              if (u?._id) nextMap[String(u._id)] = 'following';
            });
            setFollowMap((prev) => ({ ...nextMap, ...prev }));
          })
          .catch(() => {});
      })
      .catch(() => {});

    Promise.all([
      profileRequest,
      axios.get(`${API_BASE_URL}/post`, {
        params: { limit: FEED_PAGE_SIZE, page: 0 },
        withCredentials: true,
      }),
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
          initialLiked[p._id] = isPostLikedByUser(p.likes, profileData._id);
          initialCounts[p._id] = Array.isArray(p.likes) ? p.likes.length : 0;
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
                [targetPost._id]: isPostLikedByUser(targetPost.likes, profileData._id),
              }));
              setLikeCounts((prev) => ({
                ...prev,
                [targetPost._id]: Array.isArray(targetPost.likes) ? targetPost.likes.length : 0,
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
      .catch((err) => {
        console.error('Error loading feed:', err);
        if (err?.response?.status === 401) {
          nav('/login');
        }
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    // Right sidebar: Open Event Poll + APSIT Peers to Follow
    axios
      .get(`${API_BASE_URL}/events`, { withCredentials: true })
      .then((res) => {
        if (isMounted && Array.isArray(res.data)) {
          setOpenPolls(res.data.filter((p) => p && p.poll && Array.isArray(p.poll.options)));
        }
      })
      .catch(() => {});

    Promise.allSettled([
      axios.get(`${API_BASE_URL}/explore/profiles`, {
        params: { limit: 15 },
        withCredentials: true,
      }),
      axios.get(`${API_BASE_URL}/users/search`, {
        params: { q: '@' },
        withCredentials: true,
      }),
    ]).then(([trendingRes, searchRes]) => {
      if (!isMounted) return;
      const trending =
        trendingRes.status === 'fulfilled' && Array.isArray(trendingRes.value?.data)
          ? trendingRes.value.data
          : [];
      const allMatches =
        searchRes.status === 'fulfilled' && Array.isArray(searchRes.value?.data)
          ? searchRes.value.data
          : [];

      const byId = new Map();
      for (const u of [...trending, ...allMatches]) {
        if (!u?._id) continue;
        if (u.role !== 'Student') continue;
        const idStr = String(u._id);
        if (!byId.has(idStr)) {
          byId.set(idStr, u);
        }
      }

      const studentsList = [...byId.values()];
      // Prioritize students not yet followed, then fill up to 8 students total
      const notFollowing = studentsList.filter(
        (u) => u.relationshipStatus !== 'following'
      );
      const alreadyFollowing = studentsList.filter(
        (u) => u.relationshipStatus === 'following'
      );
      const finalPeers = [...notFollowing, ...alreadyFollowing].slice(0, 8);

      setSuggestedPeers(finalPeers);
      const statusPatch = {};
      finalPeers.forEach((u) => {
        if (u?._id && u.relationshipStatus) {
          statusPatch[String(u._id)] = u.relationshipStatus;
        }
      });
      setFollowMap((prev) => ({ ...prev, ...statusPatch }));
    });

    // Campus Pulse Digest loader
    const preview = getPreviewDigestFromUrl();
    if (preview !== undefined) {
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
        .catch(() => {});
    }

    return () => {
      isMounted = false;
    };
  }, [highlightId, nav]);

  useEffect(() => {
    if (!loading && highlightId) {
      const el = document.getElementById(`home-post-${highlightId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [loading, highlightId, posts.length]);

  const handleFollowUser = async (targetUserId) => {
    const idStr = String(targetUserId);
    if (!idStr || followLoadingMap[idStr]) return;

    const currentStatus = followMap[idStr] || 'none';
    setFollowLoadingMap((prev) => ({ ...prev, [idStr]: true }));

    try {
      if (currentStatus === 'none') {
        const res = await axios.post(
          `${API_BASE_URL}/follow/${idStr}`,
          {},
          { withCredentials: true }
        );
        const nextStatus = res.data?.status || 'requested';
        setFollowMap((prev) => ({ ...prev, [idStr]: nextStatus }));
        showToast('Follow request sent', 'success');
      } else if (currentStatus === 'follow_back') {
        await axios.post(
          `${API_BASE_URL}/follow/back/${idStr}`,
          {},
          { withCredentials: true }
        );
        setFollowMap((prev) => ({ ...prev, [idStr]: 'following' }));
        showToast('Followed back', 'success');
      } else if (currentStatus === 'requested' || currentStatus === 'following') {
        await axios.delete(`${API_BASE_URL}/unfollow/${idStr}`, { withCredentials: true });
        setFollowMap((prev) => ({ ...prev, [idStr]: 'none' }));
        showToast(
          currentStatus === 'requested' ? 'Follow request cancelled' : 'Unfollowed',
          'success'
        );
      }
    } catch (err) {
      const msg = getErrorMessage(err);
      if (String(msg).toLowerCase().includes('already following')) {
        setFollowMap((prev) => ({ ...prev, [idStr]: 'following' }));
      } else if (String(msg).toLowerCase().includes('already pending')) {
        setFollowMap((prev) => ({ ...prev, [idStr]: 'requested' }));
      } else {
        showToast(msg, 'error');
      }
    } finally {
      setFollowLoadingMap((prev) => ({ ...prev, [idStr]: false }));
    }
  };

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
    if (!postId || likingPostIdsRef.current.has(String(postId))) return;
    likingPostIdsRef.current.add(String(postId));
    const isLiked = !!likedPosts[postId];
    const previousCount = likeCounts[postId] || 0;

    setLikedPosts((prev) => ({ ...prev, [postId]: !isLiked }));
    setLikeCounts((prev) => {
      const current = prev[postId] || 0;
      return { ...prev, [postId]: isLiked ? Math.max(current - 1, 0) : current + 1 };
    });

    axios
      .patch(`${API_BASE_URL}/post/${postId}/like`, {}, { withCredentials: true })
      .then((res) => {
        if (typeof res.data?.liked === 'boolean') {
          setLikedPosts((prev) => ({ ...prev, [postId]: res.data.liked }));
        }
        if (typeof res.data?.likeCount === 'number') {
          setLikeCounts((prev) => ({ ...prev, [postId]: res.data.likeCount }));
        }
      })
      .catch((err) => {
        console.error('Error toggling like:', err);
        setLikedPosts((prev) => ({ ...prev, [postId]: isLiked }));
        setLikeCounts((prev) => ({ ...prev, [postId]: previousCount }));
        showToast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        likingPostIdsRef.current.delete(String(postId));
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

    (isUserReport
      ? axios.post(url, { reason: flagReason.trim() }, { withCredentials: true })
      : axios.patch(url, { reason: flagReason.trim() }, { withCredentials: true }))
      .then(() => {
        showToast(
          isUserReport
            ? 'Report sent to administrators'
            : `${flagTarget.type === 'post' ? 'Post' : 'Comment'} flagged`,
          'success'
        );
        if (flagTarget.type === 'post' && !isUserReport) {
          setPosts((prev) =>
            prev.map((p) =>
              p._id === flagTarget.postId
                ? { ...p, flagged: true, flagReason: flagReason.trim() }
                : p
            )
          );
        } else if (flagTarget.type === 'comment') {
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

  const visiblePosts = useMemo(
    () =>
      posts.filter(
        (p) =>
          !p.archived &&
          !p.poll &&
          !p.eventDetails?.eventStart &&
          !p.calendarEventId
      ),
    [posts]
  );

  const loadMorePosts = async () => {
    if (loadingMorePosts || !hasMorePosts) return;
    setLoadingMorePosts(true);
    const nextPage = feedPage + 1;
    try {
      const { data, headers } = await axios.get(`${API_BASE_URL}/post`, {
        params: { limit: FEED_PAGE_SIZE, page: nextPage },
        withCredentials: true,
      });
      setPosts((current) => [...current, ...data]);
      setLikedPosts((current) => ({
        ...current,
        ...Object.fromEntries(
          data.map((post) => [
            post._id,
            isPostLikedByUser(post.likes, profile?._id),
          ])
        ),
      }));
      setLikeCounts((current) => ({
        ...current,
        ...Object.fromEntries(data.map((post) => [post._id, Array.isArray(post.likes) ? post.likes.length : 0])),
      }));
      setCommentsByPost((current) => ({
        ...current,
        ...Object.fromEntries(data.map((post) => [post._id, post.comments || []])),
      }));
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
        const remaining = (group.stories || []).filter((s) => String(s._id) !== String(storyId));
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

  // Featured Open Event Poll for Right Sidebar
  const featuredPoll = useMemo(() => {
    const open = openPolls.find((p) => !getPollStatusDisplay(p.poll, nowMs).isClosed);
    return open || openPolls[0] || null;
  }, [openPolls, nowMs]);

  const featuredPollLeading = useMemo(() => {
    if (!featuredPoll?.poll?.options?.length) return null;
    const opts = featuredPoll.poll.options;
    const total = opts.reduce((s, o) => s + (o.votes?.length || 0), 0);
    let top = opts[0];
    for (const opt of opts) {
      if ((opt.votes?.length || 0) > (top.votes?.length || 0)) top = opt;
    }
    const pct = total > 0 ? Math.round(((top.votes?.length || 0) / total) * 100) : 0;
    return { text: top.text, percent: pct, total };
  }, [featuredPoll]);

  const campusHeaderMeta = useMemo(() => {
    if (!profile) return 'APSIT · Thane';
    const parts = ['Thane'];
    if (profile.department) parts.push(profile.department);
    if (profile.year && profile.role === 'Student') parts.push(`Year ${profile.year}`);
    return parts.join(' · ');
  }, [profile]);

  const rightSidebar = (
    <>
      <section className="sw-widget-card" aria-label="Open Event Poll">
        <div className="sw-widget-head">
          <h2 className="sw-widget-title">Open Event Poll</h2>
          {featuredPoll && !getPollStatusDisplay(featuredPoll.poll, nowMs).isClosed && (
            <span className="sw-widget-new">
              <span className="sw-widget-new-dot" aria-hidden="true" />
              New
            </span>
          )}
        </div>

        {featuredPoll ? (
          <>
            <p className="sw-widget-question">
              {featuredPoll.authorName ? `${featuredPoll.authorName} — ` : ''}
              {featuredPoll.poll.question}
            </p>
            {featuredPollLeading && (
              <>
                <div className="sw-widget-option-row">
                  <span>{featuredPollLeading.text}</span>
                  <span>{featuredPollLeading.percent}%</span>
                </div>
                <ProgressBar value={featuredPollLeading.percent} />
              </>
            )}
            <Link to={`/events?highlight=${featuredPoll._id}`} className="sw-widget-link">
              View all event polls →
            </Link>
          </>
        ) : (
          <>
            <p className="sw-widget-question">No open campus polls right now.</p>
            <Link to="/events" className="sw-widget-link">
              View all event polls →
            </Link>
          </>
        )}
      </section>

      <section className="sw-widget-card" aria-label="APSIT Peers to Follow">
        <div className="sw-widget-head" style={{ marginBottom: 4 }}>
          <h2 className="sw-widget-title">APSIT Peers to Follow</h2>
        </div>

        {suggestedPeers.length > 0 ? (
          <div className="sw-peers-list">
            {suggestedPeers.slice(0, 8).map((peer) => {
              const peerId = String(peer._id);
              const name = peer.fullname || peer.fullName || 'Campus Peer';
              const meta = [peer.department, peer.year ? `Year ${peer.year}` : peer.role]
                .filter(Boolean)
                .join(' · ');
              const status = followMap[peerId] ?? peer.relationshipStatus ?? 'none';

              return (
                <div className="sw-peer-row" key={peerId}>
                  <div className="sw-peer-info" onClick={() => nav(`/profile/${peerId}`)}>
                    <UserAvatar src={peer.profilePhoto} name={name} size="sm" />
                    <div className="sw-peer-copy">
                      <p className="sw-peer-name">{name}</p>
                      {meta && <p className="sw-peer-meta">{meta}</p>}
                    </div>
                  </div>
                  <FollowButton
                    status={status}
                    loading={!!followLoadingMap[peerId]}
                    onClick={() => handleFollowUser(peerId)}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <p className="sw-widget-question" style={{ marginTop: 8, marginBottom: 0 }}>
            Discover students and faculty across APSIT departments.
          </p>
        )}

        <Link to="/search" className="sw-widget-link">
          Find more peers →
        </Link>
      </section>
    </>
  );

  return (
    <AppLayout
      profile={profile}
      rightSidebar={rightSidebar}
      onRootClick={() => setOpenMenuId(null)}
    >
      {toast.message && (
        <div
          className={`global-toast ${
            toast.type === 'error' ? 'post-toast-error' : 'post-toast-success'
          }`}
          role="status"
        >
          {toast.message}
        </div>
      )}

      <div className="feed-top-bar" style={{ marginBottom: 18 }}>
        <h1 className="feed-title">Campus Feed</h1>
        <p className="feed-campus-meta">{campusHeaderMeta}</p>
      </div>

      <nav className="feed-filter-row" aria-label="Campus feed view">
        <Link to="/home" className="feed-filter-pill active" aria-current="page">All posts</Link>
        <Link to="/campus-life" className="feed-filter-pill">Campus Life</Link>
      </nav>

      {/* Campus Stories */}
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

      <div className="feed-list">
        {loading && <LoadingState message="Loading campus feed…" />}

        {!loading && visiblePosts.length === 0 && (
          <EmptyState
            title="No posts in this feed yet"
            description="Be the first to share an update with APSIT!"
          />
        )}

        {!loading &&
          visiblePosts.map((post) => {
            const authorIdStr = post.authorId ? String(post.authorId) : '';
            const followStatus = authorIdStr ? followMap[authorIdStr] || 'none' : undefined;

            return (
              <PostCard
                key={post._id}
                post={post}
                profile={profile}
                isHighlighted={highlightId === String(post._id)}
                isLiked={!!likedPosts[post._id]}
                likeCount={likeCounts[post._id] || 0}
                isSaved={savedPostIds.includes(String(post._id))}
                comments={commentsByPost[post._id] || []}
                isExpanded={!!expandedComments[post._id]}
                commentDraft={commentDrafts[post._id] || ''}
                followStatus={followStatus}
                followLoading={!!followLoadingMap[authorIdStr]}
                showFollowButton={Boolean(authorIdStr)}
                onFollowAction={(p) => handleFollowUser(p.authorId)}
                onNavigateProfile={(id) => nav(`/profile/${id}`)}
                onLikeToggle={handleLikeToggle}
                onToggleComments={toggleExpandComments}
                onCommentDraftChange={handleCommentDraftChange}
                onCommentSubmit={handleCommentSubmit}
                onCommentDelete={handleCommentDelete}
                onSaveChange={(id, saved) =>
                  setSavedPostIds((current) =>
                    saved
                      ? [...new Set([...current, String(id)])]
                      : current.filter((item) => item !== String(id))
                  )
                }
                onSaveError={(err) => showToast(getErrorMessage(err), 'error')}
                onVote={handleVote}
                nowMs={nowMs}
                canModerate={canModerate}
                openMenuId={openMenuId}
                setOpenMenuId={setOpenMenuId}
                onFlagPost={(p) => openFlagModal('post', p._id, null, p.authorName)}
                onFlagComment={(pid, cid, authorName) =>
                  openFlagModal('comment', pid, cid, authorName)
                }
              />
            );
          })}
      </div>

      {hasMorePosts && (
        <button
          className="load-more-posts"
          onClick={loadMorePosts}
          disabled={loadingMorePosts}
        >
          {loadingMorePosts ? 'Loading…' : 'Load more posts'}
        </button>
      )}

      {flagTarget && (
        <div className="modal-overlay" onClick={closeFlagModal}>
          <div className="warning-modal" onClick={(e) => e.stopPropagation()}>
            <h3>
              {flagTarget.type === 'post' && !canModerate
                ? 'Report Post'
                : `Flag ${flagTarget.type === 'post' ? 'Post' : 'Comment'}`}
            </h3>
            <p className="warning-modal-subtitle">
              By <strong>{flagTarget.label}</strong> — explain why this {flagTarget.type} violates
              college rules.
            </p>
            <form onSubmit={handleSubmitFlag}>
              <textarea
                aria-label="Reason for report or flag"
                placeholder={
                  flagTarget.type === 'post' && !canModerate
                    ? 'Describe the issue for administrators...'
                    : 'Write the reason for flagging...'
                }
                value={flagReason}
                onChange={(e) => setFlagReason(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" disabled={submittingFlag}>
                  {submittingFlag
                    ? 'Sending...'
                    : flagTarget.type === 'post' && !canModerate
                    ? 'Send report'
                    : 'Flag'}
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
    </AppLayout>
  );
}

export default Home;
