import { API_BASE_URL } from '../config/api';
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import PostCard from '../components/ui/PostCard';
import { EmptyState, LoadingState, PageHeader, SecondaryButton } from '../components/ui/Primitives';
import './MyPosts.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import { isPostLikedByUser } from '../utils/postLikes';

const currentTimeMs = () => Date.now();

const MyPosts = () => {
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [toast, setToast] = useState({ message: '', type: '' });
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [likedPosts, setLikedPosts] = useState({});
  const [likeCounts, setLikeCounts] = useState({});
  const likingPostIdsRef = useRef(new Set());
  const [savedPostIds, setSavedPostIds] = useState([]);

  const [commentsByPost, setCommentsByPost] = useState({});
  const [commentDrafts, setCommentDrafts] = useState({});
  const [expandedComments, setExpandedComments] = useState({});

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: '', type: '' }), 3000);
  };

  useEffect(() => {
    let isMounted = true;
    Promise.all([
      axios.get(`${API_BASE_URL}/profile`, { withCredentials: true }),
      axios.get(`${API_BASE_URL}/my/posts`, { withCredentials: true }),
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
      })
      .catch((err) => {
        console.error('Error loading posts:', err);
        if (isMounted) showToast(getErrorMessage(err), 'error');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const handleDelete = (postId) => {
    if (!window.confirm("Delete this post? This can't be undone.")) return;

    axios
      .delete(`${API_BASE_URL}/post/${postId}`, { withCredentials: true })
      .then(() => {
        setPosts((prev) => prev.filter((p) => p._id !== postId));
        setOpenMenuId(null);
        showToast('Post deleted', 'success');
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
  };

  const handleArchive = (postId) => {
    axios
      .patch(`${API_BASE_URL}/post/${postId}/archive`, {}, { withCredentials: true })
      .then(() => {
        setPosts((prev) => prev.filter((p) => p._id !== postId));
        setOpenMenuId(null);
        showToast('Post archived', 'success');
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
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
    const key = String(postId || '');
    if (!key || likingPostIdsRef.current.has(key)) return;
    likingPostIdsRef.current.add(key);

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
        likingPostIdsRef.current.delete(key);
      });
  };

  const handleCommentDraftChange = (postId, value) => {
    setCommentDrafts((prev) => ({ ...prev, [postId]: value }));
  };

  const handleCommentSubmit = (postId) => {
    const text = (commentDrafts[postId] || '').trim();
    if (!text) return;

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
      .catch((err) => {
        console.error('Error posting comment:', err);
        showToast(getErrorMessage(err), 'error');
      });
  };

  const handleCommentDelete = (postId, commentId) => {
    if (!commentId) return;

    setCommentsByPost((prev) => ({
      ...prev,
      [postId]: (prev[postId] || []).filter((c) => c._id !== commentId),
    }));

    axios
      .delete(`${API_BASE_URL}/post/${postId}/comment/${commentId}`, { withCredentials: true })
      .catch((err) => {
        console.error('Error deleting comment:', err);
        showToast(getErrorMessage(err), 'error');
      });
  };

  const toggleExpandComments = (postId) => {
    setExpandedComments((prev) => ({ ...prev, [postId]: !prev[postId] }));
  };

  const myPosts = profile
    ? posts.filter((p) => String(p.authorId) === String(profile._id) && !p.archived)
    : [];

  return (
    <AppLayout profile={profile} onRootClick={() => setOpenMenuId(null)}>
      <PageHeader
        title="My Posts"
        subtitle="Manage, archive, or remove posts you have shared across APSIT."
        rightContent={
          <SecondaryButton onClick={() => nav('/profile')}>‹ Back to Profile</SecondaryButton>
        }
      />

      {toast.message && (
        <div
          className={`post-toast ${
            toast.type === 'error' ? 'post-toast-error' : 'post-toast-success'
          }`}
        >
          {toast.message}
        </div>
      )}

      {loading ? (
        <LoadingState message="Loading your posts…" />
      ) : !profile ? (
        <EmptyState
          title="Could not load profile"
          description="Please log in again to manage your posts."
        />
      ) : myPosts.length === 0 ? (
        <EmptyState
          title="No posts yet"
          description="You haven't shared anything yet. Create your first campus post from the sidebar."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {myPosts.map((post) => (
            <PostCard
              key={post._id}
              post={post}
              profile={profile}
              isLiked={!!likedPosts[post._id]}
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
              onSaveError={(err) => showToast(getErrorMessage(err), 'error')}
              onVote={handleVote}
              nowMs={nowMs}
              openMenuId={openMenuId}
              setOpenMenuId={setOpenMenuId}
              onArchivePost={handleArchive}
              onDeletePost={handleDelete}
            />
          ))}
        </div>
      )}
    </AppLayout>
  );
};

export default MyPosts;
