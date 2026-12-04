import { API_BASE_URL } from '../config/api';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import { LoadingState, PageHeader } from '../components/ui/Primitives';
import { HeartIcon } from '../components/ui/Icons';
import '../components/ui/Cards.css';
import './Profile.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import { getPostImageUrls, isPostLikedByUser, updateLikesArray } from '../utils/postLikes';

const REPORT_REASONS = [
  'Harassment or Bullying',
  'Spam or Scam',
  'Hate Speech',
  'Inappropriate Content',
  'Impersonation',
  'Other',
];

const ShowProfile = () => {
  const { userId } = useParams();
  const nav = useNavigate();

  const [currentUser, setCurrentUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState({ message: '', type: '' });
  const [actionLoading, setActionLoading] = useState(false);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  // Report modal state
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportDescription, setReportDescription] = useState('');
  const [reportError, setReportError] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);

  // Edit profile state (for self)
  const [showEditModal, setShowEditModal] = useState(false);
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('');
  const [year, setYear] = useState('');
  const [bio, setBio] = useState('');
  const [profilePhoto, setProfilePhoto] = useState('');
  const [profilePhotoFile, setProfilePhotoFile] = useState(null);

  // Stats & Relationship state
  const [followerCount, setFollowerCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [relationshipStatus, setRelationshipStatus] = useState('none'); // 'none' | 'requested' | 'following' | 'self'
  const [userPosts, setUserPosts] = useState([]);
  const [postsPrivate, setPostsPrivate] = useState(false);
  const [selectedPost, setSelectedPost] = useState(null);
  const likingPostIdsRef = useRef(new Set());

  // Modal lists
  const [modalListType, setModalListType] = useState(null); // 'followers' | 'following' | null
  const [userList, setUserList] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const fetchTokenRef = useRef(0);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: '', type: '' }), 3500);
  };

  // Fetch current user and target profile
  const fetchAllData = useCallback(async () => {
    const fetchToken = ++fetchTokenRef.current;
    try {
      const selfRequest = axios.get(`${API_BASE_URL}/profile`, { withCredentials: true });
      const targetRequest = userId
        ? axios.get(`${API_BASE_URL}/profile/${userId}`, { withCredentials: true })
        : selfRequest;
      const postsRequest = userId
        ? axios.get(`${API_BASE_URL}/users/${userId}/posts`, { withCredentials: true }).catch((error) => ({ error }))
        : axios.get(`${API_BASE_URL}/my/posts`, { withCredentials: true }).catch((error) => ({ error }));
      const [selfRes, targetRes, postsRes] = await Promise.all([selfRequest, targetRequest, postsRequest]);
      if (fetchToken !== fetchTokenRef.current) return;
      const selfData = selfRes.data;
      setCurrentUser(selfData);

      const selfId = selfData._id ? selfData._id.toString() : '';
      const isSelf = !userId || userId === selfId;

      const targetProfile = targetRes.data;

      setProfile(targetProfile);
      setFollowerCount(Number(targetProfile.followerCount ?? targetProfile.followers ?? 0));
      setFollowingCount(Number(targetProfile.followingCount ?? targetProfile.following ?? 0));
      setRelationshipStatus(targetProfile.relationshipStatus || (isSelf ? 'self' : 'none'));
      setPostsPrivate(false);

      if (postsRes.error) {
        setUserPosts([]);
        if (postsRes.error.response?.status === 403) setPostsPrivate(true);
      } else {
        setUserPosts(postsRes.data || []);
      }
    } catch (err) {
      if (fetchToken !== fetchTokenRef.current) return;
      console.error('Error fetching profile:', err);
      showToast(getErrorMessage(err), 'error');
      setProfile(null);
    } finally {
      if (fetchToken === fetchTokenRef.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const token = ++fetchTokenRef.current;
    const selfRequest = axios.get(`${API_BASE_URL}/profile`, { withCredentials: true });
    const targetRequest = userId
      ? axios.get(`${API_BASE_URL}/profile/${userId}`, { withCredentials: true })
      : selfRequest;
    const postsRequest = userId
      ? axios.get(`${API_BASE_URL}/users/${userId}/posts`, { withCredentials: true }).catch((error) => ({ error }))
      : axios.get(`${API_BASE_URL}/my/posts`, { withCredentials: true }).catch((error) => ({ error }));

    Promise.all([selfRequest, targetRequest, postsRequest])
      .then(([selfRes, targetRes, postsRes]) => {
        if (token !== fetchTokenRef.current) return;
        const selfData = selfRes.data;
        setCurrentUser(selfData);
        const selfId = selfData._id ? selfData._id.toString() : '';
        const isSelf = !userId || userId === selfId;
        const targetProfile = targetRes.data;
        setProfile(targetProfile);
        setFollowerCount(Number(targetProfile.followerCount ?? targetProfile.followers ?? 0));
        setFollowingCount(Number(targetProfile.followingCount ?? targetProfile.following ?? 0));
        setRelationshipStatus(targetProfile.relationshipStatus || (isSelf ? 'self' : 'none'));
        setPostsPrivate(false);
        setBlockedByMe(false);
        setShowProfileMenu(false);
        if (postsRes.error) {
          setUserPosts([]);
          if (postsRes.error.response?.status === 403) setPostsPrivate(true);
        } else {
          setUserPosts(postsRes.data || []);
        }
      })
      .catch((err) => {
        if (token !== fetchTokenRef.current) return;
        console.error('Error fetching profile:', err);
        showToast(getErrorMessage(err), 'error');
        setProfile(null);
      })
      .finally(() => {
        if (token === fetchTokenRef.current) setLoading(false);
      });

    return () => {
      fetchTokenRef.current = token + 1;
    };
  }, [userId]);

  const isOwnProfile =
    !userId ||
    (currentUser && profile && (profile._id?.toString() === currentUser._id?.toString()));

  const canBlockTarget =
    !isOwnProfile &&
    currentUser?.role === 'Student' &&
    profile?.role === 'Student';
  const canReportTarget =
    !isOwnProfile &&
    !(currentUser?.role === 'Student' && profile?.role !== 'Student');

  const blockTargetUser = async () => {
    if (!profile || actionLoading) return false;
    setActionLoading(true);
    try {
      await axios.post(
        `${API_BASE_URL}/settings/blocked/${profile._id}`,
        {},
        { withCredentials: true }
      );
      setBlockedByMe(true);
      setProfile(null);
      setUserPosts([]);
      setSelectedPost(null);
      setModalListType(null);
      setUserList([]);
      setShowProfileMenu(false);
      showToast('User blocked', 'success');
      return true;
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
      return false;
    } finally {
      setActionLoading(false);
    }
  };

  const handleBlockUser = async () => {
    if (!profile || actionLoading) return;
    setShowProfileMenu(false);
    const targetName = profile.fullname || profile.fullName || 'this user';
    if (
      !window.confirm(
        `Block ${targetName}? Neither of you will be able to see each other's profile or posts, and any follow relationship will be removed.`
      )
    ) {
      return;
    }
    await blockTargetUser();
  };

  const openReportModal = () => {
    setShowProfileMenu(false);
    setReportReason('');
    setReportDescription('');
    setReportError('');
    setReportSubmitted(false);
    setShowReportModal(true);
  };

  const closeReportModal = () => {
    if (reportSubmitting) return;
    setShowReportModal(false);
    setReportError('');
  };

  const handleReportSubmit = async (e) => {
    e.preventDefault();
    if (!profile || reportSubmitting) return;

    const trimmedDesc = reportDescription.trim();
    if (!reportReason) {
      setReportError('Please select a reason for reporting.');
      return;
    }
    if (reportReason === 'Other' && !trimmedDesc) {
      setReportError('Please provide a description when selecting Other.');
      return;
    }
    if (trimmedDesc.length > 500) {
      setReportError('Description must be 500 characters or fewer.');
      return;
    }

    setReportSubmitting(true);
    setReportError('');
    try {
      await axios.post(
        `${API_BASE_URL}/users/${profile._id}/report`,
        { reason: reportReason, description: trimmedDesc },
        { withCredentials: true }
      );
      setReportSubmitted(true);
      showToast('Report submitted', 'success');
    } catch (err) {
      setReportError(getErrorMessage(err));
    } finally {
      setReportSubmitting(false);
    }
  };

  const handleBlockAfterReport = async () => {
    const blocked = await blockTargetUser();
    if (blocked) {
      setShowReportModal(false);
    }
  };

  // Follow Action
  const handleFollow = async () => {
    if (!profile || actionLoading) return;
    setActionLoading(true);
    try {
      const res = await axios.post(
        `${API_BASE_URL}/follow/${profile._id}`,
        {},
        { withCredentials: true }
      );
      setRelationshipStatus(res.data.status || 'requested');
      showToast('Follow request sent!');
    } catch (err) {
      alert(err.response?.data || 'Failed to send follow request');
    } finally {
      setActionLoading(false);
    }
  };

  // Follow Back Action
  const handleFollowBack = async () => {
    if (!profile || actionLoading) return;
    setActionLoading(true);
    try {
      await axios.post(
        `${API_BASE_URL}/follow/back/${profile._id}`,
        {},
        { withCredentials: true }
      );
      setRelationshipStatus('following');
      setFollowerCount((prev) => prev + 1);
      showToast('Followed back successfully!');
    } catch (err) {
      alert(err.response?.data || 'Failed to follow back');
    } finally {
      setActionLoading(false);
    }
  };

  // Unfollow or Cancel Request Action
  const handleUnfollow = async () => {
    if (!profile || actionLoading) return;
    const isRequested = relationshipStatus === 'requested';
    const confirmMsg = isRequested
      ? 'Cancel your follow request?'
      : `Unfollow ${profile.fullname || 'this user'}?`;

    if (!window.confirm(confirmMsg)) return;

    setActionLoading(true);
    try {
      await axios.delete(`${API_BASE_URL}/unfollow/${profile._id}`, {
        withCredentials: true,
      });
      setRelationshipStatus('none');
      if (!isRequested) {
        setFollowerCount((prev) => Math.max(prev - 1, 0));
        showToast('Unfollowed successfully');
      } else {
        showToast('Follow request cancelled');
      }
    } catch (err) {
      alert(err.response?.data || 'Failed to unfollow');
    } finally {
      setActionLoading(false);
    }
  };

  // Open Followers or Following List Modal
  const openUserListModal = async (type) => {
    if (!profile) return;
    setModalListType(type);
    setLoadingList(true);
    try {
      const endpoint =
        type === 'followers'
          ? `${API_BASE_URL}/users/${profile._id}/followers`
          : `${API_BASE_URL}/users/${profile._id}/following`;
      const res = await axios.get(endpoint, { withCredentials: true });
      setUserList(res.data || []);
    } catch (err) {
      console.error(`Error loading ${type}:`, err);
      setUserList([]);
    } finally {
      setLoadingList(false);
    }
  };

  const closeUserListModal = () => {
    setModalListType(null);
    setUserList([]);
  };

  const handleTogglePostLike = async (postId) => {
    const key = String(postId || '');
    const myUserId = currentUser?._id;
    if (!key || !myUserId || likingPostIdsRef.current.has(key)) return;
    likingPostIdsRef.current.add(key);

    const targetPost =
      (selectedPost && String(selectedPost._id) === key ? selectedPost : null) ||
      userPosts.find((p) => String(p._id) === key);
    if (!targetPost) {
      likingPostIdsRef.current.delete(key);
      return;
    }

    const wasLiked = isPostLikedByUser(targetPost.likes, myUserId);
    const previousLikes = Array.isArray(targetPost.likes) ? targetPost.likes : [];
    const optimisticLikes = updateLikesArray(previousLikes, myUserId, !wasLiked);

    const applyLikesUpdate = (nextLikes) => {
      setUserPosts((prev) =>
        prev.map((p) => (String(p._id) === key ? { ...p, likes: nextLikes } : p))
      );
      setSelectedPost((prev) =>
        prev && String(prev._id) === key ? { ...prev, likes: nextLikes } : prev
      );
    };

    applyLikesUpdate(optimisticLikes);

    try {
      const res = await axios.patch(
        `${API_BASE_URL}/post/${postId}/like`,
        {},
        { withCredentials: true }
      );
      if (typeof res.data?.liked === 'boolean') {
        const syncedLikes = updateLikesArray(previousLikes, myUserId, res.data.liked);
        applyLikesUpdate(syncedLikes);
      }
    } catch (err) {
      applyLikesUpdate(previousLikes);
      showToast(getErrorMessage(err), 'error');
    } finally {
      likingPostIdsRef.current.delete(key);
    }
  };

  // Edit Profile Handlers (for own profile)
  const openEditModal = () => {
    if (!profile) return;
    setFullName(profile.fullname || profile.fullName || '');
    setDepartment(profile.department || '');
    setYear(profile.year ? String(profile.year) : '');
    setBio(profile.bio || '');
    setProfilePhoto(profile.profilePhoto || '');
    setProfilePhotoFile(null);
    setShowEditModal(true);
  };

  const closeEditModal = () => setShowEditModal(false);

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
      showToast('Choose a JPEG, PNG, GIF, or WebP image.', 'error');
      e.target.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      showToast('Please choose an image smaller than 1MB', 'error');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setProfilePhoto(reader.result);
      setProfilePhotoFile(file);
      e.target.value = '';
    };
    reader.readAsDataURL(file);
  };

  const handleEditProfile = async (e) => {
    e.preventDefault();
    if (!profile) return;

    const updates = new FormData();
    updates.append('fullname', fullName);
    updates.append('bio', bio);
    if (profilePhotoFile) updates.append('profilePhoto', profilePhotoFile);
    if (profile.role === 'Student') updates.append('year', year);
    if (profile.role === 'Faculty') updates.append('department', department);

    try {
      await axios.patch(`${API_BASE_URL}/profile/update`, updates, { withCredentials: true });
      await fetchAllData();
      closeEditModal();
      showToast('Profile updated successfully', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  if (loading) {
    return (
      <AppLayout profile={currentUser}>
        <LoadingState message="Loading profile…" />
      </AppLayout>
    );
  }

  if (blockedByMe) {
    return (
      <AppLayout profile={currentUser}>
        <div className="profile-container">
          {toast.message && (
            <div className={`profile-toast ${toast.type === 'error' ? 'profile-toast-error' : 'profile-toast-success'}`}>
              {toast.message}
            </div>
          )}
          <div className="profile-card">
            <button type="button" className="profile-back-btn" onClick={() => nav(-1)}>
              ‹ Back
            </button>
            <h2>User Blocked</h2>
            <p className="profile-loading-text">
              You blocked this user. You can no longer see or interact with each other&apos;s profiles or posts.
            </p>
            <button type="button" className="btn-profile-primary" onClick={() => nav('/settings')}>
              Manage Blocked Accounts
            </button>
          </div>
        </div>
      </AppLayout>
    );
  }

  if (!profile) {
    return (
      <AppLayout profile={currentUser}>
        <div className="profile-container">
          <p className="profile-loading-text">User profile not found. Please check the URL or log in.</p>
        </div>
      </AppLayout>
    );
  }

  const displayName = profile.fullname || profile.fullName || 'Campus User';

  return (
    <AppLayout profile={currentUser} onRootClick={() => setShowProfileMenu(false)}>
      <PageHeader
        title={isOwnProfile ? 'Profile' : displayName}
        subtitle={
          [profile.role, profile.department, profile.year ? `Year ${profile.year}` : '']
            .filter(Boolean)
            .join(' · ') || 'APSIT Campus Profile'
        }
      />
      <div className="profile-container">
      {toast.message && (
        <div className={`profile-toast ${toast.type === 'error' ? 'profile-toast-error' : 'profile-toast-success'}`}>
          {toast.message}
        </div>
      )}

      <div className="profile-card">
        {/* Back navigation + actions menu when viewing someone else */}
        {!isOwnProfile && (
          <div className="profile-top-row">
            <button type="button" className="profile-back-btn" onClick={() => nav(-1)}>
              ‹ Back
            </button>

            {(canReportTarget || canBlockTarget) && (
              <div className="profile-menu-wrap" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="profile-menu-dots"
                  aria-label="User actions"
                  onClick={() => setShowProfileMenu((prev) => !prev)}
                >
                  ⋮
                </button>
                {showProfileMenu && (
                  <div className="profile-menu-dropdown">
                    {canReportTarget && (
                      <button type="button" onClick={openReportModal}>
                        Report User
                      </button>
                    )}
                    {canBlockTarget && (
                      <button
                        type="button"
                        className="profile-menu-danger"
                        disabled={actionLoading}
                        onClick={handleBlockUser}
                      >
                        Block User
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Profile Avatar */}
        <div className="profile-avatar-wrap">
          {profile.profilePhoto ? (
            <img src={profile.profilePhoto} alt="Profile" className="profile-avatar" />
          ) : (
            <div className="profile-avatar profile-avatar-placeholder">
              {displayName.charAt(0).toUpperCase()}
            </div>
          )}
        </div>

        <h2>{displayName}</h2>

        {/* Profile Bio & Details */}
        <div className="profile-details">
          <p>
            <strong>Role</strong>
            <span>{profile.role || '—'}</span>
          </p>

          {profile.role === 'Student' && (
            <>
              <p>
                <strong>Department</strong>
                <span>{profile.department || '—'}</span>
              </p>
              <p>
                <strong>Year</strong>
                <span>{profile.year ? `${profile.year} Year` : '—'}</span>
              </p>
            </>
          )}

          {profile.role === 'Faculty' && (
            <p>
              <strong>Department</strong>
              <span>{profile.department || '—'}</span>
            </p>
          )}

          <p>
            <strong>Bio</strong>
            <span>{profile.bio || 'No bio added yet.'}</span>
          </p>
        </div>

        {/* Interactive Stats Bar */}
        <div className="profile-stats-bar">
          <div className="stat-item">
            <span className="stat-number">{userPosts.length}</span>
            <span className="stat-label">Posts</span>
          </div>

          <button
            type="button"
            className="stat-item stat-clickable"
            onClick={() => openUserListModal('followers')}
          >
            <span className="stat-number">{followerCount}</span>
            <span className="stat-label">Followers</span>
          </button>

          <button
            type="button"
            className="stat-item stat-clickable"
            onClick={() => openUserListModal('following')}
          >
            <span className="stat-number">{followingCount}</span>
            <span className="stat-label">Following</span>
          </button>
        </div>

        {/* Action Buttons */}
        <div className="profile-actions-row">
          {isOwnProfile ? (
            <>
              <button type="button" className="btn-profile-primary" onClick={openEditModal}>
                Edit Profile
              </button>
              <button
                type="button"
                className="my-posts-link"
                style={{ marginTop: 0 }}
                onClick={() => nav('/my-posts')}
              >
                <span className="my-posts-link-left">
                  <span className="my-posts-icon">▦</span>
                  <span>Manage Posts</span>
                </span>
                <span className="my-posts-link-right">
                  {userPosts.length} <span className="chevron">›</span>
                </span>
              </button>
            </>
          ) : (
            <div className="other-user-actions">
              {relationshipStatus === 'none' && (
                <button
                  type="button"
                  className="btn-profile-follow"
                  disabled={actionLoading}
                  onClick={handleFollow}
                >
                  {actionLoading ? '...' : 'Follow'}
                </button>
              )}

              {relationshipStatus === 'requested' && (
                <button
                  type="button"
                  className="btn-profile-requested"
                  disabled={actionLoading}
                  onClick={handleUnfollow}
                  title="Click to cancel follow request"
                >
                  {actionLoading ? '...' : 'Requested'}
                </button>
              )}

              {relationshipStatus === 'following' && (
                <button
                  type="button"
                  className="btn-profile-following"
                  disabled={actionLoading}
                  onClick={handleUnfollow}
                  title="Click to unfollow"
                >
                  {actionLoading ? '...' : 'Following'}
                </button>
              )}

              {relationshipStatus === 'follow_back' && (
                <button
                  type="button"
                  className="btn-profile-follow-back"
                  disabled={actionLoading}
                  onClick={handleFollowBack}
                >
                  {actionLoading ? '...' : 'Follow Back'}
                </button>
              )}

            </div>
          )}
        </div>

        {/* Instagram-style Posts Section */}
        <div className="profile-posts-section">
          <div className="posts-section-divider">
            <span className="posts-grid-icon">▦</span>
            <span>POSTS</span>
          </div>

          {postsPrivate ? (
            <p className="no-posts-text">This account is private. Follow to see their posts.</p>
          ) : userPosts.length === 0 ? (
            <p className="no-posts-text">No posts yet.</p>
          ) : (
            <div className="profile-posts-grid">
              {userPosts.map((post) => {
                const postImageUrls = getPostImageUrls(post, API_BASE_URL);
                const hasImage = postImageUrls.length > 0;
                const likesNum = post.likes?.length || 0;
                const commentsNum = post.comments?.length || 0;

                return (
                  <div
                    key={post._id}
                    className="profile-post-card"
                    onClick={() => setSelectedPost(post)}
                  >
                    {hasImage ? (
                      <img loading="lazy" decoding="async" src={postImageUrls[0]} alt="Post thumbnail" className="post-grid-img" />
                    ) : (
                      <div className="post-grid-text-thumb">
                        <p>{post.caption ? post.caption.slice(0, 60) : 'Text Post'}</p>
                      </div>
                    )}
                    <div className="post-grid-overlay">
                      <span>❤️ {likesNum}</span>
                      <span>💬 {commentsNum}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Followers / Following List Modal */}
      {modalListType && (
        <div className="modal-overlay" onClick={closeUserListModal}>
          <div className="modal-content user-list-modal" onClick={(e) => e.stopPropagation()}>
            <div className="user-list-modal-header">
              <h3>{modalListType === 'followers' ? 'Followers' : 'Following'}</h3>
              <button type="button" className="notif-close-btn" onClick={closeUserListModal}>
                ✕
              </button>
            </div>

            <div className="user-list-body">
              {loadingList ? (
                <p className="notif-empty">Loading...</p>
              ) : userList.length === 0 ? (
                <p className="notif-empty">
                  {modalListType === 'followers'
                    ? 'No followers yet.'
                    : 'Not following anyone yet.'}
                </p>
              ) : (
                userList.map((u) => {
                  const uName = u.fullname || u.fullName || 'Campus User';
                  return (
                    <div
                      key={u._id}
                      className="user-list-item"
                      onClick={() => {
                        closeUserListModal();
                        nav(`/profile/${u._id}`);
                      }}
                    >
                      <div className="notif-avatar-wrap">
                        {u.profilePhoto ? (
                          <img src={u.profilePhoto} alt="" className="notif-avatar" />
                        ) : (
                          <div className="notif-avatar notif-avatar-placeholder">
                            {uName.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div className="user-list-info">
                        <p className="user-list-name">{uName}</p>
                        <p className="user-list-role">
                          {u.role}
                          {u.department ? ` • ${u.department}` : ''}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Post Detail Modal */}
      {selectedPost && (
        <div className="modal-overlay" onClick={() => setSelectedPost(null)}>
          <div className="post-detail-modal" onClick={(e) => e.stopPropagation()}>
            <div className="post-detail-header">
              {profile.profilePhoto ? (
                <img src={profile.profilePhoto} alt="" className="post-detail-avatar" />
              ) : (
                <div className="post-detail-avatar post-detail-avatar-placeholder">
                  {displayName.charAt(0).toUpperCase()}
                </div>
              )}
              <div>
                <p className="post-detail-username">{displayName}</p>
                {selectedPost.location && (
                  <p className="post-detail-location">📍 {selectedPost.location}</p>
                )}
              </div>
            </div>

            {(() => {
              const selectedImageUrls = getPostImageUrls(selectedPost, API_BASE_URL);
              return selectedImageUrls.length > 0 ? (
                <div className="post-detail-images">
                  {selectedImageUrls.map((img, idx) => (
                    <img key={idx} src={img} alt="" />
                  ))}
                </div>
              ) : null;
            })()}

            {selectedPost.song && <p className="post-detail-song">🎵 {selectedPost.song}</p>}

            <p className="post-detail-caption">
              <strong>{displayName}</strong> {selectedPost.caption}
            </p>

            {(() => {
              const isSelectedLiked = isPostLikedByUser(selectedPost.likes, currentUser?._id);
              const selectedLikeCount = Array.isArray(selectedPost.likes) ? selectedPost.likes.length : 0;
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px 12px', fontSize: '13px', color: '#6B6478' }}>
                  <button
                    type="button"
                    className={`sw-action-btn ${isSelectedLiked ? 'sw-action-btn--liked' : ''}`}
                    aria-label={isSelectedLiked ? 'Unlike post' : 'Like post'}
                    aria-pressed={isSelectedLiked}
                    onClick={() => handleTogglePostLike(selectedPost._id)}
                  >
                    <HeartIcon size={18} filled={isSelectedLiked} />
                    <span>{selectedLikeCount} {selectedLikeCount === 1 ? 'like' : 'likes'}</span>
                  </button>
                  <span>💬 {selectedPost.comments?.length || 0} comments</span>
                </div>
              );
            })()}

            <button
              type="button"
              className="close-detail-btn"
              onClick={() => setSelectedPost(null)}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Edit Profile Modal (for self) */}
      {showEditModal && (
        <div className="modal-overlay" onClick={closeEditModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>Edit Profile</h3>
            <form onSubmit={handleEditProfile}>
              <div className="photo-upload-wrap">
                {profilePhoto ? (
                  <img src={profilePhoto} alt="Preview" className="photo-preview" />
                ) : (
                  <div className="photo-preview photo-preview-placeholder">
                    {fullName ? fullName.charAt(0).toUpperCase() : '?'}
                  </div>
                )}
                <label className="photo-upload-btn">
                  Change Photo
                  <input type="file" accept="image/*" onChange={handlePhotoChange} hidden />
                </label>
              </div>

              <input
                type="text"
                placeholder="Full Name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />

              {profile.role === 'Faculty' && (
                <input
                  type="text"
                  placeholder="Department"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                />
              )}

              {profile.role === 'Student' && (
                <select value={year} onChange={(e) => setYear(e.target.value)}>
                  <option value="">Select Year</option>
                  <option value="1">1st Year</option>
                  <option value="2">2nd Year</option>
                  <option value="3">3rd Year</option>
                  <option value="4">4th Year</option>
                </select>
              )}

              <textarea
                placeholder="Bio"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />

              <div className="modal-actions">
                <button type="submit">Save Changes</button>
                <button type="button" onClick={closeEditModal}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Report User Modal */}
      {showReportModal && (
        <div className="modal-overlay" onClick={closeReportModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>Report User</h3>
            {reportSubmitted ? (
              <div className="report-success-box">
                <p className="report-success-msg">
                  Thank you. Your report has been submitted for review.
                </p>
                {canBlockTarget && (
                  <p className="report-block-prompt">
                    Would you also like to block this user?
                  </p>
                )}
                <div className="modal-actions">
                  {canBlockTarget && (
                    <button
                      type="button"
                      className="btn-report-block"
                      disabled={actionLoading}
                      onClick={handleBlockAfterReport}
                    >
                      {actionLoading ? 'Blocking...' : 'Block User'}
                    </button>
                  )}
                  <button type="button" onClick={closeReportModal}>
                    {canBlockTarget ? 'No, thanks' : 'Close'}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleReportSubmit}>
                <p className="report-modal-subtitle">
                  Reporting <strong>{displayName}</strong>. Your identity will remain anonymous to this user.
                </p>

                {reportError && (
                  <p className="report-error-msg" role="alert">
                    {reportError}
                  </p>
                )}

                <select
                  value={reportReason}
                  onChange={(e) => {
                    setReportReason(e.target.value);
                    setReportError('');
                  }}
                  aria-label="Report reason"
                  required
                >
                  <option value="">Select a reason</option>
                  {REPORT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>

                <textarea
                  placeholder={
                    reportReason === 'Other'
                      ? 'Please describe the issue (required for Other)...'
                      : 'Additional details (optional)...'
                  }
                  value={reportDescription}
                  maxLength={500}
                  onChange={(e) => {
                    setReportDescription(e.target.value);
                    setReportError('');
                  }}
                />
                <div className="report-char-count">
                  {reportDescription.length}/500
                </div>

                <div className="modal-actions">
                  <button type="submit" disabled={reportSubmitting}>
                    {reportSubmitting ? 'Submitting...' : 'Submit'}
                  </button>
                  <button type="button" onClick={closeReportModal} disabled={reportSubmitting}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      </div>
    </AppLayout>
  );
};

export default ShowProfile;
