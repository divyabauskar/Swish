import { useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../config/api';
import { getErrorMessage } from '../utils/getErrorMessage';
import '../pages/MyPosts.css';

export default function FlagReasonModal({ target, onClose, onFlagged }) {
  if (!target) return null;
  return <FlagReasonModalInner key={`${target.kind}-${target.id}`} target={target} onClose={onClose} onFlagged={onFlagged} />;
}

function FlagReasonModalInner({ target, onClose, onFlagged }) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('Please write a reason for flagging.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const url =
        target.kind === 'poll'
          ? `${API_BASE_URL}/post/${target.id}/flag`
          : `${API_BASE_URL}/api/events/${target.id}/flag`;
      await axios.patch(url, { reason: reason.trim() }, { withCredentials: true });
      if (onFlagged) onFlagged(target, reason.trim());
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="warning-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Flag {target.kind === 'poll' ? 'Event Poll' : 'Event'}</h3>
        <p className="warning-modal-subtitle">
          Flag <strong>{target.label}</strong> for admin review.
        </p>
        {error && (
          <p className="events-error-banner" role="alert" style={{ marginBottom: 10 }}>
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit}>
          <textarea
            placeholder="Write why this event or poll is being flagged..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
          <div className="modal-actions">
            <button type="submit" disabled={submitting}>
              {submitting ? 'Flagging...' : 'Submit Flag'}
            </button>
            <button type="button" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
