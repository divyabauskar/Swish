import { API_BASE_URL } from '../config/api';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import SavePostButton from '../components/SavePostButton';
import StoryViewerModal from '../components/StoryViewerModal';
import {
  Card,
  EmptyState,
  LoadingState,
  PageHeader,
  SecondaryButton,
  SettingsSection,
  ToggleSwitch,
  UserAvatar,
} from '../components/ui/Primitives';
import {
  ArchiveIcon,
  BookmarkIcon,
  ChevronRightIcon,
  HeartIcon,
  LogOutIcon,
} from '../components/ui/Icons';
import { getErrorMessage } from '../utils/getErrorMessage';
import { getAuthorAvatarUrl, getPostImageUrls, resolveMediaUrl } from '../utils/postLikes';
import '../components/Stories.css';
import './MyPosts.css';
import './Settings.css';

const API = API_BASE_URL;

function formatArchiveDateBadge(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { day: '--', month: '' };
  return {
    day: String(date.getDate()),
    month: date.toLocaleDateString('en-US', { month: 'short' }),
  };
}

function formatArchiveDuration(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return '';
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function StoryArchiveTile({ story, onOpen }) {
  const [mediaFailed, setMediaFailed] = useState(false);
  const { day, month } = formatArchiveDateBadge(story.createdAt);
  const durationLabel = formatArchiveDuration(story.durationSec);
  const src = `${API}${story.archiveMediaUrl || story.mediaUrl}`;

  return (
    <button
      type="button"
      className="stories-archive-tile"
      onClick={onOpen}
      aria-label={`Open archived story from ${day} ${month}`}
    >
      {mediaFailed ? (
        <div className="stories-archive-fallback">
          <span>Media unavailable</span>
          {story.caption && <span>{story.caption.slice(0, 48)}</span>}
        </div>
      ) : story.mediaType === 'video' ? (
        <video
          src={src}
          crossOrigin="use-credentials"
          muted
          playsInline
          preload="metadata"
          onError={() => setMediaFailed(true)}
        />
      ) : (
        <img
          src={src}
          crossOrigin="use-credentials"
          alt={story.caption || `Story from ${day} ${month}`}
          loading="lazy"
          onError={() => setMediaFailed(true)}
        />
      )}

      <span className="stories-archive-date-badge">
        <span className="stories-archive-date-day">{day}</span>
        <span className="stories-archive-date-month">{month}</span>
      </span>

      <span
        className={`stories-archive-status-pill ${
          !story.isExpired ? 'stories-archive-status-pill--active' : ''
        }`}
      >
        {story.isExpired ? 'Archived' : 'Active'}
      </span>

      {durationLabel && <span className="stories-archive-duration">{durationLabel}</span>}
      <span className="stories-archive-stats">♥ {story.likeCount || 0}</span>
    </button>
  );
}

function FullPost({
  post,
  liked,
  canSave,
  isSaved,
  onSaveChange,
  onCollectionsChange,
  onError,
}) {
  const postImageUrls = getPostImageUrls(post, API);
  const avatarUrl = getAuthorAvatarUrl(post, API);

  return (
    <article className="ig-post settings-ig-post">
      <div className="ig-post-header">
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="ig-avatar" />
        ) : (
          <div className="ig-avatar ig-avatar-placeholder">
            {(post.authorName || 'U').charAt(0).toUpperCase()}
          </div>
        )}
        <div className="ig-header-text">
          <p className="ig-username">{post.authorName || 'Campus user'}</p>
          {post.location && <p className="ig-location">📍 {post.location}</p>}
        </div>
      </div>
      {postImageUrls.length > 0 && (
        <div className="ig-image-scroll">
          {postImageUrls.map((image, index) => (
            <img
              loading="lazy"
              decoding="async"
              key={index}
              src={image}
              alt="Post"
              className="ig-image"
            />
          ))}
        </div>
      )}
      {(liked || canSave) && (
        <div className="ig-actions">
          {liked && (
            <span className="ig-action-btn" aria-label="Liked">
              ❤️
            </span>
          )}
          {canSave && (
            <SavePostButton
              postId={post._id}
              initialSaved={isSaved}
              postPreview={{ image: postImageUrls[0], caption: post.caption }}
              onChange={onSaveChange}
              onCollectionsChange={onCollectionsChange}
              onError={onError}
            />
          )}
        </div>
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
        {post.caption && (
          <p className="ig-caption">
            <strong>{post.authorName}</strong> {post.caption}
          </p>
        )}
        {post.poll && (
          <div className="wa-poll">
            <p className="wa-poll-question">{post.poll.question}</p>
            {post.poll.options?.map((option, index) => (
              <p className="wa-poll-option" key={index}>
                {option.text}
              </p>
            ))}
          </div>
        )}
        {post.createdAt && (
          <p className="ig-timestamp">{new Date(post.createdAt).toLocaleDateString()}</p>
        )}
      </div>
    </article>
  );
}

function CollectionCover({ collection }) {
  const images = (collection?.coverImages || []).map((img) => resolveMediaUrl(img, API));
  if (images.length >= 2) {
    return (
      <div className="settings-collection-collage">
        {[0, 1, 2, 3].map((idx) =>
          images[idx] ? (
            <img key={idx} src={images[idx]} alt="" loading="lazy" decoding="async" />
          ) : (
            <div key={idx} className="settings-collection-collage-pad" />
          )
        )}
      </div>
    );
  }
  if (images.length === 1) {
    return <img src={images[0]} alt="" loading="lazy" decoding="async" />;
  }
  if (collection?.coverText) {
    return (
      <div className="settings-collection-text-cover">
        <span>{collection.coverText.slice(0, 80)}</span>
      </div>
    );
  }
  return (
    <div className="settings-collection-empty-cover" aria-hidden="true">
      <BookmarkIcon size={26} />
    </div>
  );
}

export default function Settings() {
  const nav = useNavigate();
  const location = useLocation();
  const [profile, setProfile] = useState(null);
  const [section, setSection] = useState(() => {
    const requested = new URLSearchParams(location.search).get('section');
    if (requested === 'archive') return 'archive';
    if (requested === 'liked') return 'liked';
    if (requested === 'saved') return 'saved';
    return 'overview';
  });

  const [items, setItems] = useState([]);
  const [likedLoading, setLikedLoading] = useState(() => section === 'liked');
  const [collectionPostsLoading, setCollectionPostsLoading] = useState(false);
  const [likedCount, setLikedCount] = useState(null);
  const [blocked, setBlocked] = useState([]);
  const [error, setError] = useState('');
  const [selectedPost, setSelectedPost] = useState(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  const [archiveStories, setArchiveStories] = useState([]);
  const [archiveLoading, setArchiveLoading] = useState(() => section === 'archive');
  const [archiveHasMore, setArchiveHasMore] = useState(false);
  const [archivePage, setArchivePage] = useState(0);
  const [archiveLoadingMore, setArchiveLoadingMore] = useState(false);
  const [archiveViewerIndex, setArchiveViewerIndex] = useState(null);

  const [savedSummary, setSavedSummary] = useState({ allSaved: null, collections: [] });
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [activeCollection, setActiveCollection] = useState(null);
  const [showCreateCollection, setShowCreateCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [editingCollection, setEditingCollection] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [collectionBusy, setCollectionBusy] = useState(false);

  const fetchBlocked = useCallback(() => {
    axios
      .get(`${API}/settings/blocked`, { withCredentials: true })
      .then(({ data }) => setBlocked(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, []);

  const fetchSavedCollections = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API}/saved/collections`, { withCredentials: true });
      setSavedSummary({
        allSaved: data?.allSaved || null,
        collections: data?.collections || [],
      });
    } catch (e) {
      setError(getErrorMessage(e, 'Could not load saved collections'));
    } finally {
      setCollectionsLoading(false);
    }
  }, []);

  const fetchCollectionPosts = useCallback(async (collectionId) => {
    setCollectionPostsLoading(true);
    try {
      const { data } = await axios.get(`${API}/settings/posts/saved`, {
        params: { collectionId },
        withCredentials: true,
      });
      setItems(data || []);
    } catch (e) {
      setError(getErrorMessage(e, 'Could not load saved posts'));
    } finally {
      setCollectionPostsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    axios
      .get(`${API}/profile`, { withCredentials: true })
      .then(({ data }) => {
        if (active) setProfile(data);
      })
      .catch(() => nav('/login'));
    axios
      .get(`${API}/settings/blocked`, { withCredentials: true })
      .then(({ data }) => {
        if (active) setBlocked(Array.isArray(data) ? data : []);
      })
      .catch(() => {});
    axios
      .get(`${API}/saved/collections`, { withCredentials: true })
      .then(({ data }) => {
        if (active) {
          setSavedSummary({
            allSaved: data?.allSaved || null,
            collections: data?.collections || [],
          });
        }
      })
      .catch(() => {});
    if (section !== 'liked') {
      axios
        .get(`${API}/settings/posts/liked`, { params: { summary: '1' }, withCredentials: true })
        .then(({ data }) => {
          if (active && typeof data?.count === 'number') setLikedCount(data.count);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [nav]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (section === 'overview') {
      let active = true;
      axios
        .get(`${API}/settings/blocked`, { withCredentials: true })
        .then(({ data }) => {
          if (active) setBlocked(Array.isArray(data) ? data : []);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }
    if (section === 'archive') {
      let active = true;
      const targetStoryId = new URLSearchParams(location.search).get('storyId');
      axios
        .get(`${API}/stories/archive`, {
          params: { page: 0, limit: 24 },
          withCredentials: true,
        })
        .then(async ({ data }) => {
          if (!active) return;
          const loaded = Array.isArray(data?.stories) ? data.stories : [];
          if (targetStoryId && !loaded.some((s) => String(s._id) === String(targetStoryId))) {
            try {
              const single = await axios.get(`${API}/stories/archive/${targetStoryId}`, {
                withCredentials: true,
              });
              if (active && single.data?.story) {
                loaded.unshift(single.data.story);
              }
            } catch {
              // Story deleted or unauthorized
            }
          }
          setArchiveStories(loaded);
          setArchiveHasMore(Boolean(data?.hasMore));
          setArchivePage(0);
          if (targetStoryId) {
            const idx = loaded.findIndex((s) => String(s._id) === String(targetStoryId));
            if (idx >= 0) setArchiveViewerIndex(idx);
          }
        })
        .catch((e) => {
          if (active) setError(getErrorMessage(e, 'Could not load stories archive'));
        })
        .finally(() => {
          if (active) setArchiveLoading(false);
        });
      return () => {
        active = false;
      };
    }
  }, [section, location.search, fetchBlocked]);

  const handleLoadMoreArchive = async () => {
    if (archiveLoadingMore || !archiveHasMore) return;
    setArchiveLoadingMore(true);
    try {
      const nextPage = archivePage + 1;
      const { data } = await axios.get(`${API}/stories/archive`, {
        params: { page: nextPage, limit: 24 },
        withCredentials: true,
      });
      const more = Array.isArray(data?.stories) ? data.stories : [];
      setArchiveStories((prev) => {
        const seen = new Set(prev.map((s) => String(s._id)));
        return [...prev, ...more.filter((s) => !seen.has(String(s._id)))];
      });
      setArchiveHasMore(Boolean(data?.hasMore));
      setArchivePage(nextPage);
    } catch (e) {
      setError(getErrorMessage(e, 'Could not load more archived stories'));
    } finally {
      setArchiveLoadingMore(false);
    }
  };

  useEffect(() => {
    if (section === 'liked') {
      let active = true;
      axios
        .get(`${API}/settings/posts/liked`, { withCredentials: true })
        .then(({ data }) => {
          if (active) {
            const list = data || [];
            setItems(list);
            setLikedCount(list.length);
          }
        })
        .catch((e) => {
          if (active) setError(getErrorMessage(e, 'Could not load posts'));
        })
        .finally(() => {
          if (active) setLikedLoading(false);
        });
      return () => {
        active = false;
      };
    }
    if (section === 'saved') {
      if (savedSummary.allSaved) {
        return undefined;
      }
      let active = true;
      axios
        .get(`${API}/saved/collections`, { withCredentials: true })
        .then(({ data }) => {
          if (!active) return;
          setSavedSummary({
            allSaved: data?.allSaved || null,
            collections: data?.collections || [],
          });
        })
        .catch((e) => {
          if (active) setError(getErrorMessage(e, 'Could not load saved collections'));
        })
        .finally(() => {
          if (active) setCollectionsLoading(false);
        });
      return () => {
        active = false;
      };
    }
  }, [section, savedSummary.allSaved]);

  const activeCollectionId = activeCollection?._id;
  useEffect(() => {
    if (section !== 'saved' || !activeCollectionId) return;
    let active = true;
    axios
      .get(`${API}/settings/posts/saved`, {
        params: { collectionId: activeCollectionId },
        withCredentials: true,
      })
      .then(({ data }) => {
        if (active) setItems(data || []);
      })
      .catch((e) => {
        if (active) setError(getErrorMessage(e, 'Could not load saved posts'));
      })
      .finally(() => {
        if (active) setCollectionPostsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [section, activeCollectionId]);

  const setPrivacy = async (isPrivate) => {
    if (savingPrivacy) return;
    setSavingPrivacy(true);
    setError('');
    try {
      const { data } = await axios.patch(
        `${API}/settings/privacy`,
        { isPrivate },
        { withCredentials: true }
      );
      setProfile((p) => ({ ...p, ...data }));
      window.dispatchEvent(new CustomEvent('swish:stories-refresh'));
    } catch {
      setError('Could not update privacy setting');
    } finally {
      setSavingPrivacy(false);
    }
  };

  const logout = async () => {
    if (!window.confirm('Sign out of Swish on this browser?')) return;
    await axios.post(`${API}/logout`, {}, { withCredentials: true });
    nav('/login');
  };

  const unblock = async (user) => {
    try {
      const { data } = await axios.delete(`${API}/settings/blocked/${user._id}`, {
        withCredentials: true,
      });
      if (Array.isArray(data)) {
        setBlocked(data);
      } else {
        fetchBlocked();
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Could not unblock user'));
    }
  };

  const handleCreateCollection = async (event) => {
    event.preventDefault();
    const trimmed = newCollectionName.trim();
    if (!trimmed || creatingCollection) return;
    setError('');
    setCreatingCollection(true);
    try {
      const { data } = await axios.post(
        `${API}/saved/collections`,
        { name: trimmed },
        { withCredentials: true }
      );
      setSavedSummary({
        allSaved: data?.allSaved || null,
        collections: data?.collections || [],
      });
      setNewCollectionName('');
      setShowCreateCollection(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not create collection'));
    } finally {
      setCreatingCollection(false);
    }
  };

  const handleRenameCollection = async (event) => {
    event.preventDefault();
    if (!activeCollection || activeCollection._id === 'all' || collectionBusy) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setError('');
    setCollectionBusy(true);
    try {
      const { data } = await axios.patch(
        `${API}/saved/collections/${activeCollection._id}`,
        { name: trimmed },
        { withCredentials: true }
      );
      setSavedSummary({
        allSaved: data?.allSaved || null,
        collections: data?.collections || [],
      });
      const updated = (data?.collections || []).find((c) => c._id === activeCollection._id);
      setActiveCollection(updated || { ...activeCollection, name: trimmed });
      setEditingCollection(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not rename collection'));
    } finally {
      setCollectionBusy(false);
    }
  };

  const handleDeleteCollection = async () => {
    if (!activeCollection || activeCollection._id === 'all' || collectionBusy) return;
    setError('');
    setCollectionBusy(true);
    try {
      const { data } = await axios.delete(
        `${API}/saved/collections/${activeCollection._id}`,
        { withCredentials: true }
      );
      setSavedSummary({
        allSaved: data?.allSaved || null,
        collections: data?.collections || [],
      });
      setActiveCollection(null);
      setItems([]);
      setEditingCollection(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not delete collection'));
    } finally {
      setCollectionBusy(false);
    }
  };

  const handleModalCollectionsChange = (data) => {
    if (data?.allSaved || data?.collections) {
      setSavedSummary({
        allSaved: data.allSaved || null,
        collections: data.collections || [],
      });
    } else {
      fetchSavedCollections();
    }
    if (activeCollection) {
      fetchCollectionPosts(activeCollection._id);
    }
  };

  const openSection = (nextSection) => {
    setItems([]);
    setError('');
    setSelectedPost(null);
    setActiveCollection(null);
    setEditingCollection(false);
    setShowCreateCollection(false);
    setLikedLoading(nextSection === 'liked');
    setCollectionPostsLoading(false);
    if (nextSection === 'archive') setArchiveLoading(true);
    if (nextSection === 'saved') setCollectionsLoading(!savedSummary.allSaved);
    setSection(nextSection);
  };

  const allSavedCard = savedSummary.allSaved || {
    _id: 'all',
    name: 'All saved posts',
    postCount: 0,
    coverImages: [],
    coverText: '',
  };

  return (
    <AppLayout profile={profile}>
      <PageHeader
        title="Settings"
        subtitle="Manage account privacy, post visibility, saved activity, and blocked accounts."
      />

      {error && (
        <p className="st-alert" role="alert">
          {error}
        </p>
      )}

      {section === 'overview' && (
        <>
          {/* Profile Summary Card */}
          <Card className="st-profile-card">
            <div className="st-profile-left">
              <UserAvatar
                src={profile?.profilePhoto}
                name={profile?.fullname || 'Campus Member'}
                size="lg"
              />
              <div>
                <p className="st-profile-name">{profile?.fullname || 'Campus Member'}</p>
                <p className="st-profile-meta">
                  {[profile?.email, profile?.role].filter(Boolean).join(' · ') || 'APSIT Account'}
                </p>
              </div>
            </div>
            <SecondaryButton onClick={() => nav('/profile')}>View profile</SecondaryButton>
          </Card>

          {/* Privacy & Visibility */}
          <SettingsSection title="Privacy & Visibility">
            <Card className="st-card-list">
              <div className="st-row">
                <div className="st-row-left">
                  <div>
                    <p className="st-row-title">Private account</p>
                    <p className="st-row-desc">
                      Only approved APSIT followers can see your posts, liked items, and profile grid.
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile?.isPrivate)}
                  disabled={savingPrivacy}
                  label="Private account"
                  onChange={(nextVal) => setPrivacy(nextVal)}
                />
              </div>

              <div className="st-row">
                <div className="st-row-left">
                  <div>
                    <label htmlFor="default-post-visibility" className="st-row-title">
                      Default post visibility
                    </label>
                    <p className="st-row-desc">
                      Choose who can view new posts you publish on Swish.
                    </p>
                  </div>
                </div>
                <select
                  id="default-post-visibility"
                  className="st-select"
                  disabled={savingPrivacy}
                  value={profile?.isPrivate ? 'followers' : 'campus'}
                  onChange={(e) => setPrivacy(e.target.value === 'followers')}
                >
                  <option value="campus">All APSIT Members</option>
                  <option value="followers">Approved Followers Only</option>
                </select>
              </div>
            </Card>
          </SettingsSection>

          {/* Activity & Collections */}
          <SettingsSection title="Activity & Collections">
            <Card className="st-card-list">
              <button
                type="button"
                className="st-row st-row-btn"
                onClick={() => openSection('liked')}
              >
                <div className="st-row-left">
                  <span className="st-row-icon">
                    <HeartIcon size={18} />
                  </span>
                  <div>
                    <p className="st-row-title">Liked posts</p>
                    <p className="st-row-desc">Review campus posts you have liked</p>
                  </div>
                </div>
                <div className="st-row-right">
                  {likedCount !== null && <span>{likedCount}</span>}
                  <ChevronRightIcon size={16} />
                </div>
              </button>

              <button
                type="button"
                className="st-row st-row-btn"
                onClick={() => openSection('saved')}
              >
                <div className="st-row-left">
                  <span className="st-row-icon">
                    <BookmarkIcon size={18} />
                  </span>
                  <div>
                    <p className="st-row-title">Saved posts</p>
                    <p className="st-row-desc">Notes, schedules, and club posts you bookmarked</p>
                  </div>
                </div>
                <div className="st-row-right">
                  <span>{savedSummary.allSaved?.postCount ?? 0}</span>
                  <ChevronRightIcon size={16} />
                </div>
              </button>

              <button
                type="button"
                className="st-row st-row-btn"
                onClick={() => openSection('archive')}
              >
                <div className="st-row-left">
                  <span className="st-row-icon">
                    <ArchiveIcon size={18} />
                  </span>
                  <div>
                    <p className="st-row-title">Stories archive</p>
                    <p className="st-row-desc">
                      Only you can see your past stories, viewers, likes, and comments
                    </p>
                  </div>
                </div>
                <div className="st-row-right">
                  <ChevronRightIcon size={16} />
                </div>
              </button>
            </Card>
          </SettingsSection>

          {/* Blocked Accounts */}
          <SettingsSection title="Blocked Accounts">
            <Card className="st-card-list">
              {blocked.length > 0 ? (
                blocked.map((user) => {
                  const displayName = user.fullname || user.fullName || 'Campus user';
                  const meta = [user.role, user.department]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <div className="st-row" key={user._id}>
                      <div className="st-row-left">
                        <UserAvatar src={user.profilePhoto} name={displayName} size="md" />
                        <div>
                          <p className="st-row-title">{displayName}</p>
                          <p className="st-row-desc">
                            {meta ? `${meta} · Hidden from your feed and comments` : 'Hidden from your feed and comments'}
                          </p>
                        </div>
                      </div>
                      <SecondaryButton onClick={() => unblock(user)}>Unblock</SecondaryButton>
                    </div>
                  );
                })
              ) : (
                <div className="st-row">
                  <p className="st-row-desc" style={{ margin: 0 }}>
                    No blocked accounts.
                  </p>
                </div>
              )}
            </Card>
          </SettingsSection>

          {/* Session */}
          <div className="st-session-row">
            <div>
              <p className="st-row-title">Session</p>
              <p className="st-row-desc">Sign out of Swish on this browser.</p>
            </div>
            <button type="button" className="sw-btn-danger-soft" onClick={logout}>
              <LogOutIcon size={16} />
              <span>Log out</span>
            </button>
          </div>
        </>
      )}

      {section === 'liked' && (
        <section aria-label="Liked posts">
          <div className="st-subview-bar">
            <button type="button" className="st-back-btn" onClick={() => openSection('overview')}>
              ‹ Back to Settings
            </button>
            <h2 className="sw-settings-section-title" style={{ margin: 0 }}>
              Liked posts
            </h2>
          </div>

          {likedLoading ? (
            <LoadingState message="Loading liked posts…" />
          ) : items.length ? (
            <div className="st-grid-three">
              {items.map((post) => {
                const postImageUrls = getPostImageUrls(post, API);
                return (
                  <button
                    className="st-post-tile"
                    key={post._id}
                    onClick={() => setSelectedPost(post)}
                    aria-label={`Open post by ${post.authorName || 'Campus user'}`}
                  >
                    {postImageUrls[0] ? (
                      <img src={postImageUrls[0]} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="settings-tile-caption" style={{ color: 'var(--sw-text-primary)' }}>
                        {post.caption || post.poll?.question || 'Post'}
                      </span>
                    )}
                    <span className="settings-tile-overlay">
                      <b>♥</b>
                      {postImageUrls.length > 1 && <b>▧</b>}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState
              title="No liked posts yet"
              description="Posts you heart across Campus Feed and Explore will appear here."
            />
          )}
        </section>
      )}

      {section === 'saved' && !activeCollection && (
        <section aria-label="Saved collections">
          <div className="st-subview-bar">
            <button type="button" className="st-back-btn" onClick={() => openSection('overview')}>
              ‹ Back to Settings
            </button>
            <SecondaryButton
              onClick={() => {
                setError('');
                setShowCreateCollection((prev) => !prev);
              }}
            >
              {showCreateCollection ? 'Close' : '+ New collection'}
            </SecondaryButton>
          </div>

          {showCreateCollection && (
            <form
              className="settings-new-col-form"
              style={{ marginBottom: 16 }}
              onSubmit={handleCreateCollection}
            >
              <input
                type="text"
                placeholder="Collection name"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                maxLength={50}
                autoFocus
              />
              <button
                type="button"
                className="settings-cancel-btn"
                onClick={() => {
                  setShowCreateCollection(false);
                  setNewCollectionName('');
                }}
              >
                Cancel
              </button>
              <button type="submit" disabled={creatingCollection || !newCollectionName.trim()}>
                {creatingCollection ? 'Creating…' : 'Create'}
              </button>
            </form>
          )}

          {collectionsLoading && !savedSummary.allSaved ? (
            <LoadingState message="Loading saved collections…" />
          ) : (
            <div className="st-collections-grid">
              <button
                type="button"
                className="settings-collection-card"
                onClick={() => {
                  setItems([]);
                  setError('');
                  setCollectionPostsLoading(true);
                  setActiveCollection(allSavedCard);
                }}
              >
                <div className="settings-collection-cover">
                  <CollectionCover collection={allSavedCard} />
                </div>
                <div className="settings-collection-info">
                  <p className="settings-collection-name">{allSavedCard.name}</p>
                  <p className="settings-collection-count">
                    {allSavedCard.postCount} {allSavedCard.postCount === 1 ? 'post' : 'posts'}
                  </p>
                </div>
              </button>

              {savedSummary.collections.map((col) => (
                <button
                  type="button"
                  key={col._id}
                  className="settings-collection-card"
                  onClick={() => {
                    setItems([]);
                    setError('');
                    setCollectionPostsLoading(true);
                    setActiveCollection(col);
                  }}
                >
                  <div className="settings-collection-cover">
                    <CollectionCover collection={col} />
                  </div>
                  <div className="settings-collection-info">
                    <p className="settings-collection-name">{col.name}</p>
                    <p className="settings-collection-count">
                      {col.postCount} {col.postCount === 1 ? 'post' : 'posts'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'saved' && activeCollection && (
        <section aria-label={activeCollection.name}>
          <div className="st-subview-bar">
            <button
              type="button"
              className="st-back-btn"
              onClick={() => {
                setActiveCollection(null);
                setEditingCollection(false);
                setItems([]);
                fetchSavedCollections();
              }}
            >
              ‹ All collections
            </button>
            {activeCollection._id !== 'all' && (
              <div className="settings-col-actions">
                <button
                  type="button"
                  className="settings-col-action-btn"
                  disabled={collectionBusy}
                  onClick={() => {
                    setRenameDraft(activeCollection.name);
                    setEditingCollection((prev) => !prev);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="settings-col-action-danger"
                  disabled={collectionBusy}
                  onClick={handleDeleteCollection}
                >
                  Delete
                </button>
              </div>
            )}
          </div>

          {editingCollection ? (
            <form
              className="settings-new-col-form"
              style={{ marginBottom: 16 }}
              onSubmit={handleRenameCollection}
            >
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                maxLength={50}
                autoFocus
              />
              <button
                type="button"
                className="settings-cancel-btn"
                onClick={() => setEditingCollection(false)}
              >
                Cancel
              </button>
              <button type="submit" disabled={collectionBusy || !renameDraft.trim()}>
                Save
              </button>
            </form>
          ) : (
            <h2 className="sw-settings-section-title">{activeCollection.name}</h2>
          )}

          {collectionPostsLoading ? (
            <LoadingState message="Loading saved posts…" />
          ) : items.length ? (
            <div className="st-grid-three">
              {items.map((post) => {
                const postImageUrls = getPostImageUrls(post, API);
                return (
                  <button
                    className="st-post-tile"
                    key={post._id}
                    onClick={() => setSelectedPost(post)}
                    aria-label={`Open post by ${post.authorName || 'Campus user'}`}
                  >
                    {postImageUrls[0] ? (
                      <img src={postImageUrls[0]} alt="" loading="lazy" decoding="async" />
                    ) : (
                      <span className="settings-tile-caption" style={{ color: 'var(--sw-text-primary)' }}>
                        {post.caption || post.poll?.question || 'Post'}
                      </span>
                    )}
                    <span className="settings-tile-overlay">
                      <b>▣</b>
                      {postImageUrls.length > 1 && <b>▧</b>}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState
              title={
                activeCollection._id === 'all'
                  ? 'No saved posts yet'
                  : 'No posts in this collection yet'
              }
              description="Bookmark posts from the campus feed to organize them here."
            />
          )}
        </section>
      )}

      {selectedPost && (
        <div
          className="settings-post-modal"
          role="presentation"
          onClick={() => setSelectedPost(null)}
        >
          <div
            className="settings-post-modal-content"
            role="dialog"
            aria-modal="true"
            aria-label="Post"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="settings-post-modal-close"
              onClick={() => setSelectedPost(null)}
              aria-label="Close post"
            >
              ×
            </button>
            <FullPost
              post={selectedPost}
              liked={section === 'liked'}
              canSave={section === 'saved'}
              isSaved={true}
              onSaveChange={(_id, nowSaved) => {
                if (!nowSaved) setSelectedPost(null);
              }}
              onCollectionsChange={handleModalCollectionsChange}
              onError={(err) => setError(getErrorMessage(err, 'Could not update saved post'))}
            />
          </div>
        </div>
      )}

      {section === 'archive' && (
        <section aria-label="Stories Archive">
          <div className="st-subview-bar">
            <button type="button" className="st-back-btn" onClick={() => openSection('overview')}>
              ‹ Back to Settings
            </button>
            <h2 className="sw-settings-section-title" style={{ margin: 0 }}>
              Stories Archive
            </h2>
          </div>

          <p className="st-row-desc" style={{ marginBottom: 16 }}>
            Only you can see your past stories, viewers, likes, and comments.
          </p>

          {archiveLoading ? (
            <LoadingState message="Loading archived stories…" />
          ) : archiveStories.length ? (
            <>
              <div className="stories-archive-grid">
                {archiveStories.map((story, idx) => (
                  <StoryArchiveTile
                    key={story._id}
                    story={story}
                    onOpen={() => setArchiveViewerIndex(idx)}
                  />
                ))}
              </div>
              {archiveHasMore && (
                <button
                  type="button"
                  className="load-more-posts"
                  disabled={archiveLoadingMore}
                  onClick={handleLoadMoreArchive}
                >
                  {archiveLoadingMore ? 'Loading...' : 'Load more archived stories'}
                </button>
              )}
            </>
          ) : (
            <EmptyState
              title="No stories in your archive yet"
              description="Stories you share on Campus Feed are archived here automatically."
            />
          )}
        </section>
      )}

      {archiveViewerIndex !== null && archiveStories.length > 0 && profile && (
        <StoryViewerModal
          groups={[
            {
              user: {
                _id: profile._id,
                fullname: profile.fullname || 'Your story',
                profilePhoto: profile.profilePhoto || '',
                role: profile.role || 'Student',
              },
              isOwn: true,
              hasUnseen: false,
              stories: archiveStories,
            },
          ]}
          initialGroupIndex={0}
          initialStoryIndex={archiveViewerIndex}
          currentUserId={profile._id}
          currentUserRole={profile.role}
          archiveMode={true}
          onClose={() => {
            setArchiveViewerIndex(null);
            if (new URLSearchParams(location.search).get('storyId')) {
              nav('/settings?section=archive', { replace: true });
            }
          }}
          onStoryDeleted={(_ownerId, deletedId) => {
            setArchiveStories((prev) => {
              const next = prev.filter((s) => String(s._id) !== String(deletedId));
              if (!next.length) {
                setArchiveViewerIndex(null);
              } else {
                setArchiveViewerIndex((idx) =>
                  idx === null ? null : Math.min(idx, next.length - 1)
                );
              }
              return next;
            });
          }}
        />
      )}
    </AppLayout>
  );
}
