import { useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../config/api';
import { getErrorMessage } from '../utils/getErrorMessage';
import { combineLocalDateAndTime, getTodayLocalDateStr } from '../utils/pollDeadline';
import '../pages/Post.css';

function toLocalDateInput(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return '';
  const yr = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${yr}-${mo}-${day}`;
}

function toLocalTimeInput(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return '';
  const hr = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hr}:${min}`;
}

export default function EditEventModal({ event, onClose, onSaved }) {
  if (!event) return null;
  return <EditEventModalInner key={event._id} event={event} onClose={onClose} onSaved={onSaved} />;
}

function EditEventModalInner({ event, onClose, onSaved }) {
  const [title, setTitle] = useState(event.title || '');
  const [dateStr, setDateStr] = useState(() => toLocalDateInput(event.eventStart));
  const [timeStr, setTimeStr] = useState(() => toLocalTimeInput(event.eventStart));
  const [location, setLocation] = useState(event.location || '');
  const [description, setDescription] = useState(event.description || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!title.trim()) {
      setError('Event title is required.');
      return;
    }
    const combinedStart = combineLocalDateAndTime(dateStr, timeStr);
    if (!combinedStart) {
      setError('Please enter a valid event date and start time.');
      return;
    }
    if (combinedStart.getTime() <= Date.now()) {
      setError('Event date and start time cannot be in the past.');
      return;
    }
    if (!location.trim()) {
      setError('Event location is required.');
      return;
    }

    setSaving(true);
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const { data } = await axios.put(
        `${API_BASE_URL}/api/events/${event._id}`,
        {
          title: title.trim(),
          eventStart: combinedStart.toISOString(),
          location: location.trim(),
          description: description.trim(),
          timeZone,
        },
        { withCredentials: true, timeout: 15000 }
      );
      window.dispatchEvent(new CustomEvent('swish:notifications-refresh'));
      if (onSaved) await onSaved(data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="create-post-modal-overlay" onClick={onClose}>
      <div className="create-post-modal-content" onClick={(e) => e.stopPropagation()}>
        <h3>Edit Event</h3>
        <form onSubmit={handleSubmit} className="post-form">
          {error && (
            <p className="deadline-preview-error" role="alert">
              {error}
            </p>
          )}

          <div className="form-group">
            <label htmlFor="edit-event-title">Title</label>
            <input
              id="edit-event-title"
              type="text"
              className="form-input"
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          <div className="event-details-grid">
            <div className="form-group">
              <label htmlFor="edit-event-date">Date</label>
              <input
                id="edit-event-date"
                type="date"
                className="form-input"
                min={getTodayLocalDateStr()}
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="edit-event-time">Start Time</label>
              <input
                id="edit-event-time"
                type="time"
                className="form-input"
                value={timeStr}
                onChange={(e) => setTimeStr(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="edit-event-location">Location</label>
            <input
              id="edit-event-location"
              type="text"
              className="form-input"
              maxLength={200}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="edit-event-desc">Description (optional)</label>
            <textarea
              id="edit-event-desc"
              className="form-textarea"
              maxLength={1000}
              placeholder="Optional event details..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="create-post-modal-actions">
            <button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save changes'}
            </button>
            <button type="button" onClick={onClose} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
