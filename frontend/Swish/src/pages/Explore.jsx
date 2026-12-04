import { API_BASE_URL } from '../config/api';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import PostCard from '../components/ui/PostCard';
import {
  EmptyState,
  FollowButton,
  LoadingState,
  PageHeader,
  UserAvatar,
} from '../components/ui/Primitives';
import '../components/Layout.css';
import './MyPosts.css';
import './Explore.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import { isPostLikedByUser } from '../utils/postLikes';

function Explore() {
  const nav = useNavigate();

  const [profile, setProfile] = useState(null);
  const [savedPostIds, setSavedPostIds] = useState([]);
  const [saveError, setSaveError] = useState('');
  const [likeError, setLikeError] = useState('');
  const [posts, setPosts] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [profileActionLoading, setProfileActionLoading] = useState({});

  // Likes & comments state for posts
  const [likedOverrides, setLikedOverrides] = useState({});
  const [likeCounts, setLikeCounts] = useState({});
  const [commentsByPost, setCommentsByPost] = useState({});
  const [commentDrafts, setCommentDrafts] = useState({});
  const [expandedComments, setExpandedComments] = useState({});
  const likingInProgressRef = useRef(new Set());

  useEffect(() => {
    axios
      .get(`${API_BASE_URL}/profile`, { withCredentials: true })
      .then((res) => {
        setProfile(res.data);
        setSavedPostIds((res.data.savedPostIds || []).map(String));
      })
      .catch((err) => console.error('Error loading current user profile:', err));
  }, []);

  useEffect(() => {
    let isMounted = true;

    axios
      .get(`${API_BASE_URL}/explore/trending`, { withCredentials: true })
      .then((res) => {
        if (!isMounted) return;
        const data = res.data || {};
        const people = data.trendingPeople || [];
        const postsData = data.trendingPosts || [];

        setProfiles(people);
        setPosts(postsData);

        const initialCounts = {};
        const initialComments = {};

        postsData.forEach((p) => {
          initialCounts[p._id] = Array.isArray(p.likes) ? p.likes.length : 0;
          initialComments[p._id] = p.comments || [];
        });

        setLikeCounts(initialCounts);
        setCommentsByPost(initialComments);
      })
      .catch((err) => {
        console.error('Error loading explore trending data:', err);
        if (isMounted) {
          setProfiles([]);
          setPosts([]);
        }
      })
      .finally(() => {
        if (isMounted) {
          setLoadingPosts(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const profileId = profile?._id;
  const derivedLiked = useMemo(() => {
    const map = {};
    if (!profileId) return map;

    posts.forEach((p) => {
      map[p._id] = isPostLikedByUser(p.likes, profileId);
    });
    return map;
  }, [posts, profileId]);

  useEffect(() => {
    if (!likeError) return undefined;
    const timer = setTimeout(() => setLikeError(''), 3500);
    return () => clearTimeout(timer);
  }, [likeError]);

  const handleLikeToggle = (postId) => {
    const key = String(postId || '');
    if (!key || likingInProgressRef.current.has(key)) return;
    likingInProgressRef.current.add(key);

    const wasLiked =
      likedOverrides[postId] !== undefined ? likedOverrides[postId] : !!derivedLiked[postId];
    const prevCount = likeCounts[postId] || 0;

    setLikedOverrides((prev) => ({ ...prev, [postId]: !wasLiked }));
    setLikeCounts((prev) => ({
      ...prev,
      [postId]: wasLiked ? Math.max(prevCount - 1, 0) : prevCount + 1,
    }));

    axios
      .patch(`${API_BASE_URL}/post/${postId}/like`, {}, { withCredentials: true })
      .then((res) => {
        setLikeError('');
        const { liked, likeCount } = res.data || {};
        if (typeof liked === 'boolean') {
          setLikedOverrides((prev) => ({ ...prev, [postId]: liked }));
        }
        if (typeof likeCount === 'number') {
          setLikeCounts((prev) => ({ ...prev, [postId]: likeCount }));
        }
      })
      .catch((err) => {
        console.error('Error toggling like:', err);
        setLikedOverrides((prev) => ({ ...prev, [postId]: wasLiked }));
        setLikeCounts((prev) => ({ ...prev, [postId]: prevCount }));
        setLikeError(getErrorMessage(err));
      })
      .finally(() => {
        likingInProgressRef.current.delete(key);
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

  const handleProfileFollowAction = async (targetUser) => {
    const targetId = targetUser._id;
    if (profileActionLoading[targetId]) return;

    setProfileActionLoading((prev) => ({ ...prev, [targetId]: true }));
    const currentStatus = targetUser.relationshipStatus;

    try {
      if (currentStatus === 'none') {
        const res = await axios.post(
          `${API_BASE_URL}/follow/${targetId}`,
          {},
          { withCredentials: true }
        );
        const newStatus = res.data.status || 'requested';
        setProfiles((prev) =>
          prev.map((u) => (u._id === targetId ? { ...u, relationshipStatus: newStatus } : u))
        );
      } else if (currentStatus === 'follow_back') {
        await axios.post(
          `${API_BASE_URL}/follow/back/${targetId}`,
          {},
          { withCredentials: true }
        );
        setProfiles((prev) =>
          prev.map((u) =>
            u._id === targetId
              ? {
                  ...u,
                  relationshipStatus: 'following',
                  followerCount: (u.followerCount || 0) + 1,
                }
              : u
          )
        );
      } else if (currentStatus === 'requested' || currentStatus === 'following') {
        await axios.delete(`${API_BASE_URL}/unfollow/${targetId}`, { withCredentials: true });
        setProfiles((prev) =>
          prev.map((u) =>
            u._id === targetId
              ? {
                  ...u,
                  relationshipStatus: 'none',
                  followerCount:
                    currentStatus === 'following'
                      ? Math.max((u.followerCount || 0) - 1, 0)
                      : u.followerCount,
                }
              : u
          )
        );
      }
    } catch (err) {
      console.error('Error in profile follow action:', err);
      alert(err.response?.data || 'Failed to update follow relationship');
    } finally {
      setProfileActionLoading((prev) => ({ ...prev, [targetId]: false }));
    }
  };

  return (
    <AppLayout profile={profile}>
      {saveError && (
        <div className="global-toast" role="alert">
          {saveError}
        </div>
      )}
      {likeError && (
        <div className="global-toast post-toast-error" role="alert">
          {likeError}
        </div>
      )}

      <PageHeader
        title="Explore Campus"
        subtitle="Discover trending peers and top discussions across APSIT departments."
      />

      {profiles.length > 0 && (
        <section className="explore-profiles-section" style={{ marginBottom: 24 }}>
          <div className="explore-section-title-wrap">
            <h2 className="explore-section-title">Trending People</h2>
          </div>

          <div className="explore-profiles-scroll">
            {profiles.map((u) => {
              const isActioning = !!profileActionLoading[u._id];
              const displayName = u.fullname || u.fullName || 'Campus User';

              return (
                <div className="explore-profile-card" key={u._id}>
                  <div
                    className="explore-profile-avatar-wrap"
                    onClick={() => nav(`/profile/${u._id}`)}
                  >
                    <UserAvatar src={u.profilePhoto} name={displayName} size="lg" />
                  </div>

                  <p
                    className="explore-profile-name"
                    title={displayName}
                    onClick={() => nav(`/profile/${u._id}`)}
                  >
                    {displayName}
                  </p>

                  <p className="explore-profile-dept" title={u.department || u.role || 'Student'}>
                    {u.department || u.role || 'Student'}
                  </p>

                  <p className="explore-profile-stats">
                    {u.followerCount || 0} {u.followerCount === 1 ? 'follower' : 'followers'}
                  </p>

                  <FollowButton
                    status={u.relationshipStatus || 'none'}
                    loading={isActioning}
                    onClick={() => handleProfileFollowAction(u)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div
        style={{
          margin: '8px 0 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <h2 className="explore-section-title">Trending Posts</h2>
        <span style={{ fontSize: '12.5px', color: 'var(--sw-text-secondary)', fontWeight: 600 }}>
          {posts.length} {posts.length === 1 ? 'post' : 'posts'}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {loadingPosts && <LoadingState message="Loading trending posts…" />}

        {!loadingPosts && posts.length === 0 && (
          <EmptyState
            title="No trending posts right now"
            description="Check back soon as new discussions gain momentum across campus."
          />
        )}

        {!loadingPosts &&
          posts.map((post) => {
            const isLiked =
              likedOverrides[post._id] !== undefined
                ? likedOverrides[post._id]
                : !!derivedLiked[post._id];

            return (
              <PostCard
                key={post._id}
                post={post}
                profile={profile}
                isLiked={isLiked}
                likeCount={likeCounts[post._id] || 0}
                isSaved={savedPostIds.includes(String(post._id))}
                comments={commentsByPost[post._id] || []}
                isExpanded={!!expandedComments[post._id]}
                commentDraft={commentDrafts[post._id] || ''}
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
                onSaveError={(err) =>
                  setSaveError(err.response?.data || 'Could not update saved posts.')
                }
              />
            );
          })}
      </div>
    </AppLayout>
  );
}

export default Explore;
