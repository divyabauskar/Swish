import { API_BASE_URL } from '../config/api';
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import "./Post.css";
import { getErrorMessage } from "../utils/getErrorMessage";
import {
  DEADLINE_PRESETS,
  combineLocalDateAndTime,
  computePreviewDeadline,
  formatLocalDateTime,
  getTodayLocalDateStr,
} from "../utils/pollDeadline";

const Post = () => {
  const nav = useNavigate();
  const [showModal, setShowModal] = useState(false);
  const [toast, setToast] = useState({ message: "", type: "" });

  const [caption, setCaption] = useState("");
  const [category, setCategory] = useState("general");
  const [location, setLocation] = useState("");
  const [song, setSong] = useState("");
  const [driveLink, setDriveLink] = useState("");
  const [images, setImages] = useState([]);
  const [imageFiles, setImageFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const [profile, setProfile] = useState(null);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [deadlinePreset, setDeadlinePreset] = useState("24h");
  const [customDeadlineDate, setCustomDeadlineDate] = useState("");
  const [customDeadlineTime, setCustomDeadlineTime] = useState("");
  const [hasEventDetails, setHasEventDetails] = useState(false);
  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [eventStartTime, setEventStartTime] = useState("");
  const [eventEndTime, setEventEndTime] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [eventDescription, setEventDescription] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isStudent = profile?.role === "Student";
  const canDirectSchedule = Boolean(profile && !isStudent);

  const showToast = (message, type = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: "", type: "" }), 3000);
  };

  useEffect(() => {
    let active = true;
    axios
      .get(`${API_BASE_URL}/profile`, { withCredentials: true })
      .then((res) => {
        if (active && res?.data) {
          setProfile(res.data);
        }
      })
      .catch((err) => {
        if (active && err?.response?.status === 401) {
          nav("/login");
        }
      });
    return () => {
      active = false;
    };
  }, [nav]);

  const openModal = () => {
    setNowMs(Date.now());
    setCaption("");
    setCategory("general");
    setLocation("");
    setSong("");
    setDriveLink("");
    setImages([]);
    setImageFiles([]);
    setPollQuestion("");
    setPollOptions(["", ""]);
    setDeadlinePreset("24h");
    setCustomDeadlineDate("");
    setCustomDeadlineTime("");
    setHasEventDetails(false);
    setEventTitle("");
    setEventDate("");
    setEventStartTime("");
    setEventEndTime("");
    setEventLocation("");
    setEventDescription("");
    setShowModal(true);
  };

  const closeModal = () => setShowModal(false);

  const handleImageUpload = (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    if (images.length + files.length > 10) {
      showToast("You can only upload up to 10 images.", "error");
      return;
    }

    const validFiles = [];

    files.forEach((file) => {
      if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
        showToast(`${file.name} is not a supported image type.`, "error");
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        showToast(`${file.name} is larger than 2MB. Please choose smaller images.`, "error");
        return;
      }
      validFiles.push(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImages((prev) => [...prev, reader.result].slice(0, 10));
      };
      reader.readAsDataURL(file);
    });

    setImageFiles((prev) => [...prev, ...validFiles].slice(0, 10));

    e.target.value = "";
  };

  const removeImage = (indexToRemove) => {
    setImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    setImageFiles((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const updatePollOption = (index, value) => {
    const updated = [...pollOptions];
    updated[index] = value;
    setPollOptions(updated);
  };

  const addPollOption = () => {
    if (pollOptions.length >= 6) {
      showToast("Maximum 6 options allowed", "error");
      return;
    }
    setPollOptions([...pollOptions, ""]);
  };

  const removePollOption = (index) => {
    if (pollOptions.length <= 2) return;
    setPollOptions(pollOptions.filter((_, i) => i !== index));
  };

  const handleCreatePost = async (e) => {
    e.preventDefault();

    const submitNowMs = Date.now();
    let customDeadlineDateObj = null;

    if (category === "event") {
      if (!pollQuestion.trim()) {
        showToast("Please fill in the poll question, or switch category if you don't want a poll.", "error");
        return;
      }
      const filledOptions = pollOptions.filter((opt) => opt.trim() !== "");
      if (filledOptions.length < 2) {
        showToast("Please fill in at least 2 poll options.", "error");
        return;
      }
      if (!deadlinePreset) {
        showToast("Please select a voting deadline option.", "error");
        return;
      }
      if (deadlinePreset === "custom") {
        customDeadlineDateObj = combineLocalDateAndTime(customDeadlineDate, customDeadlineTime);
        if (!customDeadlineDateObj || customDeadlineDateObj.getTime() <= submitNowMs) {
          showToast("Custom voting deadline must be in the future.", "error");
          return;
        }
      }
    }

    const allowAttachedEvent = category === "event" || canDirectSchedule;
    let resolvedEventStart = null;
    let resolvedEventEnd = null;
    if (hasEventDetails && allowAttachedEvent) {
      if (category !== "event" && !eventTitle.trim()) {
        showToast("Please enter an event title.", "error");
        return;
      }
      resolvedEventStart = combineLocalDateAndTime(eventDate, eventStartTime);
      if (!resolvedEventStart) {
        showToast("Please enter the event date and start time.", "error");
        return;
      }
      if (
        (category !== "event" || !canDirectSchedule) &&
        resolvedEventStart.getTime() <= submitNowMs
      ) {
        showToast("Event date and start time must be in the future.", "error");
        return;
      }
      if (eventEndTime) {
        resolvedEventEnd = combineLocalDateAndTime(eventDate, eventEndTime);
        if (!resolvedEventEnd || resolvedEventEnd.getTime() <= resolvedEventStart.getTime()) {
          showToast("Event end time must be after the start time.", "error");
          return;
        }
      }
      if (!eventLocation.trim()) {
        showToast("Please enter the event location or meeting link.", "error");
        return;
      }
    }

    setSubmitting(true);

    const poll =
      category === "event"
        ? {
            question: pollQuestion,
            options: pollOptions
              .filter((opt) => opt.trim() !== "")
              .map((opt) => ({ text: opt, votes: [] })),
            deadlinePreset,
            deadline:
              deadlinePreset === "custom" && customDeadlineDateObj
                ? customDeadlineDateObj.toISOString()
                : deadlinePreset === "none"
                ? null
                : undefined,
            scheduleWinner: Boolean(hasEventDetails),
          }
        : null;

    try {
      const formData = new FormData();
      formData.append("caption", caption);
      formData.append("category", category);
      formData.append("location", location);
      formData.append("song", song);
      formData.append("poll", JSON.stringify(poll));
      formData.append("driveLink", category === "event" ? driveLink : "");
      if (hasEventDetails && allowAttachedEvent && resolvedEventStart) {
        formData.append("hasEventDetails", "true");
        if (category !== "event") {
          formData.append("eventTitle", eventTitle.trim());
        }
        formData.append("eventStart", resolvedEventStart.toISOString());
        if (resolvedEventEnd) {
          formData.append("eventEnd", resolvedEventEnd.toISOString());
        }
        formData.append("eventLocation", eventLocation.trim());
        if (eventDescription.trim()) {
          formData.append("eventDescription", eventDescription.trim());
        }
        try {
          formData.append("timeZone", Intl.DateTimeFormat().resolvedOptions().timeZone || "");
        } catch {
          // ignore if timezone lookup fails
        }
      }
      imageFiles.forEach((file) => formData.append("images", file));
      const { data: created } = await axios.post(`${API_BASE_URL}/post`, formData, { withCredentials: true });
      closeModal();
      showToast(
        created?.directEvent
          ? "Event added to calendar and users notified!"
          : "Post created successfully!",
        "success"
      );
    } catch (err) {
      console.error("Error creating post:", err);
      showToast(getErrorMessage(err), "error");
      if (err?.response?.status === 401) {
        setTimeout(() => nav("/login"), 1200);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="create-post-container">
      <button type="button" className="submit-post-btn" onClick={openModal}>
        + New Post
      </button>

      {toast.message && (
        <div className={`post-toast ${toast.type === "error" ? "post-toast-error" : "post-toast-success"}`}>
          {toast.message}
        </div>
      )}

      {showModal && (
        <div className="create-post-modal-overlay" onClick={closeModal}>
          <div className="create-post-modal-content" onClick={(e) => e.stopPropagation()}>
            <h3>Create Post</h3>
            <form onSubmit={handleCreatePost} className="post-form">
              <div className="form-group">
                <label>Category</label>
                <select
                  className="form-select"
                  value={category}
                  onChange={(e) => {
                    const nextCategory = e.target.value;
                    setCategory(nextCategory);
                    if (nextCategory !== "event" && !canDirectSchedule) {
                      setHasEventDetails(false);
                    }
                  }}
                >
                  <option value="general">General</option>
                  <option value="achievement">Achievement</option>
                  <option value="event">Event</option>
                </select>
              </div>

              {category === "event" && (
                <>
                  <div className="poll-section">
                    <p className="poll-section-title">Create a Poll (required for events)</p>

                    <input
                      type="text"
                      className="form-input"
                      placeholder="Ask a question..."
                      value={pollQuestion}
                      onChange={(e) => setPollQuestion(e.target.value)}
                    />

                    <div className="poll-options-builder">
                      {pollOptions.map((opt, idx) => (
                        <div key={idx} className="poll-option-row">
                          <input
                            type="text"
                            className="form-input"
                            placeholder={`Option ${idx + 1}`}
                            value={opt}
                            onChange={(e) => updatePollOption(idx, e.target.value)}
                          />
                          {pollOptions.length > 2 && (
                            <button
                              type="button"
                              className="remove-option-btn"
                              onClick={() => removePollOption(idx)}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    {pollOptions.length < 6 && (
                      <button type="button" className="add-poll-btn" onClick={addPollOption}>
                        + Add Option
                      </button>
                    )}

                    <div className="poll-deadline-block">
                      <label htmlFor="poll-deadline-select" className="poll-section-title">
                        Voting Deadline
                      </label>
                      <select
                        id="poll-deadline-select"
                        className="form-select"
                        value={deadlinePreset}
                        onChange={(e) => {
                          setNowMs(Date.now());
                          setDeadlinePreset(e.target.value);
                        }}
                        required
                      >
                        {DEADLINE_PRESETS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      {deadlinePreset === "custom" && (
                        <div className="event-details-grid">
                          <div className="form-group">
                            <label htmlFor="custom-deadline-date">Deadline Date</label>
                            <input
                              id="custom-deadline-date"
                              type="date"
                              className="form-input"
                              min={getTodayLocalDateStr(nowMs)}
                              value={customDeadlineDate}
                              onChange={(e) => {
                                setNowMs(Date.now());
                                setCustomDeadlineDate(e.target.value);
                              }}
                              required
                            />
                          </div>
                          <div className="form-group">
                            <label htmlFor="custom-deadline-time">Deadline Time</label>
                            <input
                              id="custom-deadline-time"
                              type="time"
                              className="form-input"
                              value={customDeadlineTime}
                              onChange={(e) => {
                                setNowMs(Date.now());
                                setCustomDeadlineTime(e.target.value);
                              }}
                              required
                            />
                          </div>
                        </div>
                      )}

                      {(() => {
                        if (deadlinePreset === "none") {
                          return (
                            <p className="deadline-preview">
                              No deadline — poll remains open until you close it manually.
                            </p>
                          );
                        }
                        const preview = computePreviewDeadline(
                          deadlinePreset,
                          customDeadlineDate,
                          customDeadlineTime,
                          nowMs
                        );
                        if (!preview) {
                          return (
                            <p className="deadline-preview">
                              Select both a closing date and time in your local timezone.
                            </p>
                          );
                        }
                        if (preview.getTime() <= nowMs) {
                          return (
                            <p className="deadline-preview-error" role="alert">
                              Custom voting deadline must be in the future.
                            </p>
                          );
                        }
                        return (
                          <p className="deadline-preview">
                            Voting closes on <strong>{formatLocalDateTime(preview)}</strong>
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="event-toggle-row">
                      <input
                        type="checkbox"
                        checked={hasEventDetails}
                        onChange={(e) => setHasEventDetails(e.target.checked)}
                      />
                      {canDirectSchedule
                        ? "Associate with an event (adds winning option to Calendar)"
                        : "Add the winning option to the campus calendar?"}
                    </label>
                  </div>

                  {hasEventDetails && (
                    <div className="event-details-box">
                      <div className="event-details-grid">
                        <div className="form-group">
                          <label htmlFor="poll-event-date">Event Date</label>
                          <input
                            id="poll-event-date"
                            type="date"
                            className="form-input"
                            min={canDirectSchedule ? undefined : getTodayLocalDateStr(nowMs)}
                            value={eventDate}
                            onChange={(e) => setEventDate(e.target.value)}
                            required
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor="poll-event-time">Event Time</label>
                          <input
                            id="poll-event-time"
                            type="time"
                            className="form-input"
                            value={eventStartTime}
                            onChange={(e) => setEventStartTime(e.target.value)}
                            required
                          />
                        </div>
                      </div>
                      <div className="form-group">
                        <label htmlFor="poll-event-location">Event Location</label>
                        <input
                          id="poll-event-location"
                          type="text"
                          className="form-input"
                          placeholder="e.g. Main Auditorium"
                          value={eventLocation}
                          onChange={(e) => setEventLocation(e.target.value)}
                          required
                        />
                      </div>
                      <div className="form-group">
                        <label htmlFor="poll-event-desc">Event Description (optional)</label>
                        <textarea
                          id="poll-event-desc"
                          className="form-textarea"
                          placeholder="Add event details..."
                          value={eventDescription}
                          onChange={(e) => setEventDescription(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  <div className="form-group">
                    <label>Event Photo Drive Link (optional)</label>
                    <div className="drive-input-wrapper">
                      <span className="drive-icon">📁</span>
                      <input
                        type="url"
                        className="form-input"
                        placeholder="Paste Google Drive folder link..."
                        value={driveLink}
                        onChange={(e) => setDriveLink(e.target.value)}
                      />
                    </div>
                    <p className="drive-hint">
                      Attendees can upload their event photos to this shared folder. Make sure the folder's sharing setting allows "Anyone with the link" to upload.
                    </p>
                  </div>
                </>
              )}

              {category !== "event" && canDirectSchedule && (
                <>
                  <div className="form-group">
                    <label className="event-toggle-row">
                      <input
                        type="checkbox"
                        checked={hasEventDetails}
                        onChange={(e) => setHasEventDetails(e.target.checked)}
                      />
                      Add event details (optional — displays on shared Calendar)
                    </label>
                  </div>

                  {hasEventDetails && (
                    <div className="event-details-box">
                      <div className="form-group">
                        <label htmlFor="post-event-title">Event Title</label>
                        <input
                          id="post-event-title"
                          type="text"
                          className="form-input"
                          maxLength={140}
                          placeholder="e.g. Coding Club Workshop"
                          value={eventTitle}
                          onChange={(e) => setEventTitle(e.target.value)}
                          required
                        />
                      </div>
                      <div className="event-details-grid">
                        <div className="form-group">
                          <label htmlFor="post-event-date">Event Date</label>
                          <input
                            id="post-event-date"
                            type="date"
                            className="form-input"
                            min={getTodayLocalDateStr(nowMs)}
                            value={eventDate}
                            onChange={(e) => setEventDate(e.target.value)}
                            required
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor="post-event-start">Start Time</label>
                          <input
                            id="post-event-start"
                            type="time"
                            className="form-input"
                            value={eventStartTime}
                            onChange={(e) => setEventStartTime(e.target.value)}
                            required
                          />
                        </div>
                      </div>
                      <div className="event-details-grid">
                        <div className="form-group">
                          <label htmlFor="post-event-end">End Time (optional)</label>
                          <input
                            id="post-event-end"
                            type="time"
                            className="form-input"
                            value={eventEndTime}
                            onChange={(e) => setEventEndTime(e.target.value)}
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor="post-event-location">Location / Meeting Link</label>
                          <input
                            id="post-event-location"
                            type="text"
                            className="form-input"
                            placeholder="Room or URL"
                            value={eventLocation}
                            onChange={(e) => setEventLocation(e.target.value)}
                            required
                          />
                        </div>
                      </div>
                      <div className="form-group">
                        <label htmlFor="post-event-desc">Event Description (optional)</label>
                        <textarea
                          id="post-event-desc"
                          className="form-textarea"
                          placeholder="Optional details about this event..."
                          value={eventDescription}
                          onChange={(e) => setEventDescription(e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="form-group">
                <label>Location</label>
                <div className="location-input-wrapper">
                  <span className="location-icon">📍</span>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Add location (optional)"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Song</label>
                <div className="song-input-wrapper">
                  <span className="song-icon">🎵</span>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Add a song (optional)"
                    value={song}
                    onChange={(e) => setSong(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Photos ({images.length}/10)</label>
                <label className="image-upload-box">
                  <span>+ Add Images</span>
                  <p>Select up to 10 images</p>
                  <input type="file" multiple accept="image/*" onChange={handleImageUpload} disabled={images.length >= 10} hidden />
                </label>

                {images.length > 0 && (
                  <div className="media-preview-carousel">
                    {images.map((imgSrc, idx) => (
                      <div key={idx} className="preview-item">
                        <img src={imgSrc} alt={`preview-${idx}`} />
                        <button type="button" className="remove-btn" onClick={() => removeImage(idx)}>×</button>
                        <span className="preview-badge">{idx + 1}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>Caption</label>
                <textarea
                  className="form-textarea"
                  placeholder="Write caption..."
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  required
                />
              </div>

              <div className="create-post-modal-actions">
                <button type="submit" disabled={submitting}>{submitting ? "Publishing..." : "Publish"}</button>
                <button type="button" onClick={closeModal} disabled={submitting}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Post;
