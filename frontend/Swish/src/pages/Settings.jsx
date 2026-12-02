import { API_BASE_URL } from '../config/api';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import BottomNav from '../components/BottomNav';
import SavePostButton from '../components/SavePostButton';
import StoryViewerModal from '../components/StoryViewerModal';
import { getErrorMessage } from '../utils/getErrorMessage';
import '../components/Stories.css';
import './MyPosts.css';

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
function FullPost({ post, liked, canSave, isSaved, onSaveChange, onCollectionsChange, onError }) {
  return (
    <article className="ig-post settings-ig-post">
      <div className="ig-post-header">
        {post.authorPhoto ? (
          <img src={post.authorPhoto} alt="" className="ig-avatar" />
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
      {!!post.images?.length && (
        <div className="ig-image-scroll">
          {post.images.map((image, index) => (
            <img loading="lazy" decoding="async" key={index} src={image} alt="Post" className="ig-image" />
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
              postPreview={{ image: post.images?.[0], caption: post.caption }}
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
          <p className="ig-timestamp">
            {new Date(post.createdAt).toLocaleDateString()}
          </p>
        )}
      </div>
    </article>
  );
}

function CollectionCover({ collection }) {
  const images = collection?.coverImages || [];
  if (images.length >= 2) {
    return (
      <div className="settings-collection-collage">
        {[0, 1, 2, 3].map((idx) =>
          images[idx] ? (
            <img key={idx} src={images[idx]} alt="" />
          ) : (
            <div key={idx} className="settings-collection-collage-pad" />
          )
        )}
      </div>
    );
  }
  if (images.length === 1) {
    return <img src={images[0]} alt="" />;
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
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M6 3h12v18l-6-4-6 4z" />
      </svg>
    </div>
  );
}

export default function Settings() {
  const nav = useNavigate();
  const location = useLocation();
  const [profile, setProfile] = useState(null);
  const [section, setSection] = useState(() => {
    const requested = new URLSearchParams(location.search).get('section');
    return requested === 'archive' ? 'archive' : 'privacy';
  });
  const [items, setItems] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [error, setError] = useState('');
  const [selectedPost, setSelectedPost] = useState(null);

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

  const fetchBlocked = () => {
    axios
      .get(`${API}/settings/blocked`, { withCredentials: true })
      .then(({ data }) => setBlocked(Array.isArray(data) ? data : []))
      .catch(() => {});
  };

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
    try {
      const { data } = await axios.get(`${API}/settings/posts/saved`, {
        params: { collectionId },
        withCredentials: true,
      });
      setItems(data || []);
    } catch (e) {
      setError(getErrorMessage(e, 'Could not load saved posts'));
    }
  }, []);

  useEffect(() => {
    axios
      .get(`${API}/profile`, { withCredentials: true })
      .then(({ data }) => setProfile(data))
      .catch(() => nav('/login'));
    fetchBlocked();
  }, [nav]);

  useEffect(() => {
    if (section === 'blocked') {
      fetchBlocked();
    }
    if (section === 'archive') {
      let active = true;
      const targetStoryId = new URLSearchParams(location.search).get('storyId');
      axios
        .get(`${API}/stories/archive`, { params: { page: 0, limit: 24 }, withCredentials: true })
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
  }, [section, location.search]);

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
          if (active) setItems(data || []);
        })
        .catch((e) => {
          if (active) setError(getErrorMessage(e, 'Could not load posts'));
        });
      return () => {
        active = false;
      };
    }
    if (section === 'saved') {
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
  }, [section]);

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
      });
    return () => {
      active = false;
    };
  }, [section, activeCollectionId]);

  const setPrivacy = async (isPrivate) => {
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
    }
  };

  const logout = async () => {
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
      setError(err.response?.data || 'Could not unblock user');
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

  const allSavedCard = savedSummary.allSaved || {
    _id: 'all',
    name: 'All saved posts',
    postCount: 0,
    coverImages: [],
    coverText: '',
  };

  return (
    <div className="page-wrapper">
      <main className="app-shell settings-page">
        <header>
          <button onClick={() => nav(-1)}>‹ Back</button>
          <h1>Settings</h1>
        </header>
        {error && <p role="alert">{error}</p>}
        <nav className="settings-tabs">
          {[
            ['privacy', 'Privacy'],
            ['liked', 'Liked'],
            ['saved', 'Saved'],
            ['blocked', 'Blocked accounts'],
            ['archive', 'Stories Archive'],
          ].map(([key, label]) => (
            <button
              key={key}
              className={section === key ? 'selected' : ''}
              onClick={() => {
                setItems([]);
                setError('');
                setSelectedPost(null);
                setActiveCollection(null);
                setEditingCollection(false);
                setShowCreateCollection(false);
                if (key === 'archive') setArchiveLoading(true);
                setSection(key);
              }}
            >
              {label}
            </button>
          ))}
        </nav>

        {section === 'privacy' && (
          <section className="settings-card">
            <h2>Account privacy</h2>
            <p>Choose who can see your profile and posts.</p>
            <label className="privacy-row">
              <span>
                <b>Private account</b>
                <small>Only approved followers can see your posts.</small>
              </span>
              <input
                type="checkbox"
                checked={!!profile?.isPrivate}
                onChange={(e) => setPrivacy(e.target.checked)}
              />
            </label>
          </section>
        )}

        {section === 'blocked' && (
          <section className="settings-card">
            <h2>Blocked accounts</h2>
            {blocked.length ? (
              blocked.map((user) => {
                const displayName = user.fullname || user.fullName || 'Campus user';
                const meta = [user.role, user.department].filter(Boolean).join(' • ');
                return (
                  <div className="setting-person" key={user._id}>
                    <div className="setting-person-info">
                      {user.profilePhoto ? (
                        <img
                          src={user.profilePhoto}
                          alt={displayName}
                          className="setting-person-avatar"
                        />
                      ) : (
                        <div className="setting-person-avatar setting-person-avatar-placeholder">
                          {displayName.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <p className="setting-person-name">{displayName}</p>
                        {meta && <p className="setting-person-meta">{meta}</p>}
                      </div>
                    </div>
                    <button onClick={() => unblock(user)}>Unblock</button>
                  </div>
                );
              })
            ) : (
              <p>No blocked accounts.</p>
            )}
          </section>
        )}

        {section === 'liked' && (
          <section className="settings-posts">
            <h2>Posts you liked</h2>
            {items.length ? (
              <div className="settings-post-grid">
                {items.map((post) => (
                  <button
                    className="settings-post-tile"
                    key={post._id}
                    onClick={() => setSelectedPost(post)}
                    aria-label={`Open post by ${post.authorName || 'Campus user'}`}
                  >
                    {post.images?.[0] ? (
                      <img src={post.images[0]} alt="" />
                    ) : (
                      <span className="settings-tile-caption">
                        {post.caption || post.poll?.question || 'Post'}
                      </span>
                    )}
                    <span className="settings-tile-overlay">
                      <b>♥</b>
                      {post.images?.length > 1 && <b>▧</b>}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="no-posts-text">No liked posts yet.</p>
            )}
          </section>
        )}

        {section === 'saved' && !activeCollection && (
          <section className="settings-posts">
            <div className="settings-saved-header">
              <h2>Saved collections</h2>
              <button
                type="button"
                className="settings-new-col-btn"
                onClick={() => {
                  setError('');
                  setShowCreateCollection((prev) => !prev);
                }}
              >
                {showCreateCollection ? 'Close' : '+ New collection'}
              </button>
            </div>

            {showCreateCollection && (
              <form className="settings-new-col-form" onSubmit={handleCreateCollection}>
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
              <p className="no-posts-text">Loading saved collections…</p>
            ) : (
              <div className="settings-collections-grid">
                <button
                  type="button"
                  className="settings-collection-card"
                  onClick={() => {
                    setItems([]);
                    setError('');
                    setActiveCollection(allSavedCard);
                  }}
                >
                  <div className="settings-collection-cover">
                    <CollectionCover collection={allSavedCard} />
                  </div>
                  <div className="settings-collection-info">
                    <p className="settings-collection-name">{allSavedCard.name}</p>
                    <p className="settings-collection-count">
                      {allSavedCard.postCount}{' '}
                      {allSavedCard.postCount === 1 ? 'post' : 'posts'}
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
          <section className="settings-posts">
            <div className="settings-collection-bar">
              <button
                type="button"
                className="settings-col-back"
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
              <form className="settings-new-col-form" onSubmit={handleRenameCollection}>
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
              <h2>{activeCollection.name}</h2>
            )}

            {items.length ? (
              <div className="settings-post-grid">
                {items.map((post) => (
                  <button
                    className="settings-post-tile"
                    key={post._id}
                    onClick={() => setSelectedPost(post)}
                    aria-label={`Open post by ${post.authorName || 'Campus user'}`}
                  >
                    {post.images?.[0] ? (
                      <img src={post.images[0]} alt="" />
                    ) : (
                      <span className="settings-tile-caption">
                        {post.caption || post.poll?.question || 'Post'}
                      </span>
                    )}
                    <span className="settings-tile-overlay">
                      <b>▣</b>
                      {post.images?.length > 1 && <b>▧</b>}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="no-posts-text">
                {activeCollection._id === 'all'
                  ? 'No saved posts yet.'
                  : 'No posts in this collection yet.'}
              </p>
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
          <section className="settings-posts" aria-label="Stories Archive">
            <h2>Stories Archive</h2>
            <p style={{ margin: '0 4px', color: '#6B6478', fontSize: '13.5px' }}>
              Only you can see your past stories, viewers, likes, and comments.
            </p>
            {archiveLoading ? (
              <p className="no-posts-text">Loading archived stories...</p>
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
              <p className="no-posts-text">No stories in your archive yet.</p>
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

        <button className="settings-logout" onClick={logout}>
          Log out
        </button>
      </main>
      <BottomNav />
    </div>
  );
}
