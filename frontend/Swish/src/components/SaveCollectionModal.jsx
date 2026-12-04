import { API_BASE_URL } from '../config/api';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { getErrorMessage } from '../utils/getErrorMessage';
import { resolveMediaUrl } from '../utils/postLikes';
import './SaveCollectionModal.css';

const API = API_BASE_URL;
export default function SaveCollectionModal({
  postId,
  postPreview,
  initialData,
  isSaved,
  onClose,
  onSavedStateChange,
}) {
  const hasInitial = Boolean(initialData?.allSaved || initialData?.collections);
  const [mode, setMode] = useState('list'); // 'list' | 'create'
  const [loading, setLoading] = useState(!hasInitial);
  const [busyId, setBusyId] = useState('');
  const [removing, setRemoving] = useState(false);
  const [allSaved, setAllSaved] = useState(initialData?.allSaved || null);
  const [collections, setCollections] = useState(initialData?.collections || []);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (hasInitial) return;
    let active = true;
    axios
      .get(`${API}/saved/collections`, { withCredentials: true })
      .then(({ data }) => {
        if (!active) return;
        setAllSaved(data?.allSaved || null);
        setCollections(data?.collections || []);
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err, 'Could not load saved collections.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [hasInitial, postId]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const postIdStr = String(postId);

  const toggleCollection = async (collection) => {
    if (busyId || removing) return;
    setError('');
    setStatusMessage('');
    setBusyId(collection._id);
    try {
      const { data } = await axios.patch(
        `${API}/saved/collections/${collection._id}/posts/${postIdStr}`,
        {},
        { withCredentials: true }
      );
      setAllSaved(data.allSaved || null);
      setCollections(data.collections || []);
      setStatusMessage(
        data.inCollection
          ? `Added to "${collection.name}"`
          : `Removed from "${collection.name}"`
      );
      onSavedStateChange?.(Boolean(data.saved), data);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not update collection.'));
    } finally {
      setBusyId('');
    }
  };

  const handleCreateCollection = async (event) => {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Enter a collection name.');
      return;
    }
    if (creating) return;

    setError('');
    setStatusMessage('');
    setCreating(true);
    try {
      const { data } = await axios.post(
        `${API}/saved/collections`,
        { name: trimmed, postId: postIdStr },
        { withCredentials: true }
      );
      setAllSaved(data.allSaved || null);
      setCollections(data.collections || []);
      setNewName('');
      setMode('list');
      setStatusMessage(`Saved to "${data.collection?.name || trimmed}"`);
      onSavedStateChange?.(true, data);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not create collection.'));
    } finally {
      setCreating(false);
    }
  };

  const handleRemoveFromSaved = async () => {
    if (removing || busyId) return;
    setError('');
    setRemoving(true);
    try {
      const { data } = await axios.patch(
        `${API}/post/${postIdStr}/save`,
        { saved: false },
        { withCredentials: true }
      );
      onSavedStateChange?.(false, data);
      onClose?.();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not remove from saved posts.'));
    } finally {
      setRemoving(false);
    }
  };

  const previewImage =
    resolveMediaUrl(postPreview?.image || allSaved?.coverImages?.[0] || '', API);
  const allSavedCount = allSaved?.postCount ?? (isSaved ? 1 : 0);

  return createPortal(
    <div
      className="save-sheet-overlay"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose?.();
      }}
    >
      <div
        className="save-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? 'New collection' : 'Add to collection'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="save-sheet-handle" aria-hidden="true" />

        {mode === 'list' ? (
          <>
            <div className="save-sheet-header">
              <h3>Add to collection</h3>
              <button
                type="button"
                className="save-sheet-link-btn"
                onClick={() => {
                  setError('');
                  setStatusMessage('');
                  setMode('create');
                }}
              >
                + New collection
              </button>
            </div>

            {error && (
              <p className="save-sheet-error" role="alert">
                {error}
              </p>
            )}
            {statusMessage && !error && (
              <p className="save-sheet-status" role="status">
                {statusMessage}
              </p>
            )}

            {loading ? (
              <div className="save-sheet-loading">Loading collections…</div>
            ) : (
              <div className="save-sheet-list">
                <div className="save-sheet-row" aria-label="All saved posts">
                  <div className="save-sheet-thumb">
                    {previewImage ? (
                      <img src={previewImage} alt="" />
                    ) : (
                      <span aria-hidden="true">▣</span>
                    )}
                  </div>
                  <div className="save-sheet-row-text">
                    <p className="save-sheet-row-title">All saved posts</p>
                    <p className="save-sheet-row-sub">
                      {allSavedCount} {allSavedCount === 1 ? 'post' : 'posts'}
                    </p>
                  </div>
                  <span
                    className={`save-sheet-check ${isSaved ? 'checked' : ''}`}
                    aria-hidden="true"
                  >
                    {isSaved ? '✓' : ''}
                  </span>
                </div>

                {collections.map((col) => {
                  const inCollection = (col.postIds || []).includes(postIdStr);
                  const coverImg = resolveMediaUrl(col.coverImages?.[0], API);
                  return (
                    <button
                      type="button"
                      key={col._id}
                      className="save-sheet-row"
                      disabled={Boolean(busyId) || removing}
                      onClick={() => toggleCollection(col)}
                      aria-pressed={inCollection}
                    >
                      <div
                        className={`save-sheet-thumb ${
                          !coverImg ? 'save-sheet-thumb-empty' : ''
                        }`}
                      >
                        {coverImg ? (
                          <img src={coverImg} alt="" />
                        ) : (
                          <span>{col.name.charAt(0).toUpperCase()}</span>
                        )}
                      </div>
                      <div className="save-sheet-row-text">
                        <p className="save-sheet-row-title">{col.name}</p>
                        <p className="save-sheet-row-sub">
                          {col.postCount} {col.postCount === 1 ? 'post' : 'posts'}
                        </p>
                      </div>
                      <span
                        className={`save-sheet-check ${inCollection ? 'checked' : ''}`}
                        aria-hidden="true"
                      >
                        {inCollection ? '✓' : ''}
                      </span>
                    </button>
                  );
                })}

                {collections.length === 0 && (
                  <p className="save-sheet-empty-hint">
                    Create a separate collection to group your saved posts.
                  </p>
                )}
              </div>
            )}

            <div className="save-sheet-footer">
              {isSaved && (
                <button
                  type="button"
                  className="save-sheet-btn-danger"
                  disabled={removing || Boolean(busyId)}
                  onClick={handleRemoveFromSaved}
                >
                  {removing ? 'Removing…' : 'Remove from saved'}
                </button>
              )}
              <button
                type="button"
                className="save-sheet-btn-primary"
                onClick={() => onClose?.()}
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="save-sheet-header">
              <button
                type="button"
                className="save-sheet-back-btn"
                onClick={() => {
                  setError('');
                  setMode('list');
                }}
              >
                ‹ Back
              </button>
              <h3>New collection</h3>
              <button
                type="button"
                className="save-sheet-link-btn"
                disabled={creating || !newName.trim()}
                onClick={handleCreateCollection}
              >
                {creating ? 'Saving…' : 'Save'}
              </button>
            </div>

            {error && (
              <p className="save-sheet-error" role="alert">
                {error}
              </p>
            )}

            <form className="save-sheet-create-form" onSubmit={handleCreateCollection}>
              <div className="save-sheet-preview-lg">
                {previewImage ? (
                  <img src={previewImage} alt="" />
                ) : (
                  <span aria-hidden="true">▣</span>
                )}
              </div>

              <input
                type="text"
                className="save-sheet-input"
                placeholder="Collection name (e.g. Food, Notes, Events)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={50}
                autoFocus
              />

              <div className="save-sheet-create-actions">
                <button
                  type="button"
                  className="save-sheet-btn-secondary"
                  onClick={() => {
                    setError('');
                    setMode('list');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="save-sheet-btn-primary"
                  disabled={creating || !newName.trim()}
                >
                  {creating ? 'Creating…' : 'Create & save'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
