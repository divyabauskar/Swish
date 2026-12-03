import { API_BASE_URL } from '../config/api';
import { useState } from 'react';
import axios from 'axios';
import SaveCollectionModal from './SaveCollectionModal';
import { BookmarkIcon } from './ui/Icons';

export default function SavePostButton({
  postId,
  initialSaved,
  postPreview,
  onChange,
  onCollectionsChange,
  onError,
  showLabel = false,
}) {
  const [saved, setSaved] = useState(Boolean(initialSaved));
  const [prevInitialSaved, setPrevInitialSaved] = useState(Boolean(initialSaved));
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalData, setModalData] = useState(null);

  const normalizedInitial = Boolean(initialSaved);
  if (normalizedInitial !== prevInitialSaved) {
    setPrevInitialSaved(normalizedInitial);
    setSaved(normalizedInitial);
  }

  const handleClick = async (event) => {
    event.stopPropagation();
    if (saving) return;

    if (saved) {
      setModalData(null);
      setModalOpen(true);
      return;
    }

    const previous = saved;
    setSaved(true);
    setSaving(true);
    try {
      const { data } = await axios.patch(
        `${API_BASE_URL}/post/${postId}/save`,
        { saved: true },
        { withCredentials: true }
      );
      const isNowSaved = Boolean(data.saved);
      setSaved(isNowSaved);
      setModalData(data);
      setModalOpen(true);
      onChange?.(postId, isNowSaved);
      onCollectionsChange?.(data);
    } catch (error) {
      setSaved(previous);
      onError?.(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`ig-action-btn ig-save-btn sw-save-btn-override ${saved ? 'saved' : ''}`}
        aria-label={saved ? 'Manage saved collections' : 'Save post'}
        aria-pressed={saved}
        disabled={saving}
        onClick={handleClick}
      >
        <BookmarkIcon size={18} filled={saved} />
        {showLabel && <span>{saved ? 'Saved' : 'Save'}</span>}
      </button>

      {modalOpen && (
        <SaveCollectionModal
          postId={postId}
          postPreview={postPreview}
          initialData={modalData}
          isSaved={saved}
          onClose={() => setModalOpen(false)}
          onSavedStateChange={(nextSaved, data) => {
            setSaved(nextSaved);
            onChange?.(postId, nextSaved);
            onCollectionsChange?.(data);
          }}
        />
      )}
    </>
  );
}
