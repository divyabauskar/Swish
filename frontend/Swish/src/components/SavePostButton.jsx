import { useEffect, useState } from 'react';
import axios from 'axios';

export default function SavePostButton({ postId, initialSaved, onChange, onError }) {
  const [saved, setSaved] = useState(Boolean(initialSaved));
  const [saving, setSaving] = useState(false);

  useEffect(() => setSaved(Boolean(initialSaved)), [initialSaved]);

  const toggle = async (event) => {
    event.stopPropagation();
    if (saving) return;
    const previous = saved;
    setSaved(!previous);
    setSaving(true);
    try {
      const { data } = await axios.patch(`http://localhost:3000/post/${postId}/save`, {}, { withCredentials: true });
      setSaved(Boolean(data.saved));
      onChange?.(postId, Boolean(data.saved));
    } catch (error) {
      setSaved(previous);
      onError?.(error);
    } finally {
      setSaving(false);
    }
  };

  return <button type="button" className={`ig-action-btn ig-save-btn ${saved ? 'saved' : ''}`} aria-label={saved ? 'Remove from saved posts' : 'Save post'} aria-pressed={saved} disabled={saving} onClick={toggle}><svg width="22" height="22" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button>;
}
