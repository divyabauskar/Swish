import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { API_BASE_URL } from "../config/api";
import { getErrorMessage } from "../utils/getErrorMessage";
import "./Stories.css";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

function probeVideoDuration(objectUrl) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
    };
    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : null;
      cleanup();
      resolve(dur);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Could not read video metadata."));
    };
    video.src = objectUrl;
  });
}

function formatMb(bytes) {
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

function StoryCreatorModal({ isOpen, config, onClose, onPublished }) {
  const maxImageBytes = config?.maxImageBytes || 5 * 1024 * 1024;
  const maxVideoBytes = config?.maxVideoBytes || 25 * 1024 * 1024;
  const maxVideoDurationSec = config?.maxVideoDurationSec || 30;
  const maxCaptionLength = config?.maxCaptionLength || 300;

  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [mediaKind, setMediaKind] = useState("");
  const [durationSec, setDurationSec] = useState(null);
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const resetMedia = () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl("");
    setMediaKind("");
    setDurationSec(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, submitting, onClose]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!isOpen) return null;

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setError("");
    const mime = String(file.type || "").toLowerCase();
    const isImage = ALLOWED_IMAGE_TYPES.has(mime);
    const isVideo = ALLOWED_VIDEO_TYPES.has(mime);

    if (!isImage && !isVideo) {
      resetMedia();
      setError("Please select a JPEG, PNG, GIF, WebP image or MP4, WebM, MOV video.");
      return;
    }

    const sizeLimit = isImage ? maxImageBytes : maxVideoBytes;
    if (file.size > sizeLimit) {
      resetMedia();
      setError(
        `${isImage ? "Images" : "Videos"} must be ${formatMb(sizeLimit)} or smaller.`
      );
      return;
    }

    const nextUrl = URL.createObjectURL(file);
    if (isVideo) {
      try {
        const probedDuration = await probeVideoDuration(nextUrl);
        if (!probedDuration || probedDuration <= 0) {
          URL.revokeObjectURL(nextUrl);
          resetMedia();
          setError("Could not verify this video's duration.");
          return;
        }
        if (probedDuration > maxVideoDurationSec) {
          URL.revokeObjectURL(nextUrl);
          resetMedia();
          setError(`Story videos must be ${maxVideoDurationSec} seconds or shorter.`);
          return;
        }
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setSelectedFile(file);
        setPreviewUrl(nextUrl);
        setMediaKind("video");
        setDurationSec(Math.round(probedDuration * 10) / 10);
      } catch {
        URL.revokeObjectURL(nextUrl);
        resetMedia();
        setError("This video format could not be previewed in your browser.");
      }
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(nextUrl);
    setMediaKind("image");
    setDurationSec(null);
  };

  const handlePublish = async (event) => {
    event.preventDefault();
    if (!selectedFile) {
      setError("Select an image or video first.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("media", selectedFile);
      if (caption.trim()) {
        formData.append("caption", caption.trim());
      }
      if (mediaKind === "video" && durationSec) {
        formData.append("durationSec", String(durationSec));
      }

      const res = await axios.post(`${API_BASE_URL}/stories`, formData, {
        withCredentials: true,
        headers: { "Content-Type": "multipart/form-data" },
      });

      resetMedia();
      setCaption("");
      if (onPublished) {
        onPublished(res.data?.story);
      }
    } catch (err) {
      setError(getErrorMessage(err, "Could not publish your story."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="story-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="story-creator-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div className="story-creator-card" onClick={(e) => e.stopPropagation()}>
        <div className="story-creator-head">
          <h3 id="story-creator-title">Add to your story</h3>
          <button
            type="button"
            className="story-icon-btn"
            aria-label="Close story creator"
            disabled={submitting}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <form onSubmit={handlePublish}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime"
            hidden
            onChange={handleFileChange}
          />

          {!previewUrl ? (
            <button
              type="button"
              className="story-dropzone"
              onClick={() => fileInputRef.current?.click()}
            >
              <span className="story-dropzone-plus">+</span>
              <span className="story-dropzone-title">Choose a photo or short video</span>
              <span className="story-dropzone-meta">
                Images up to {formatMb(maxImageBytes)} • Videos up to {formatMb(maxVideoBytes)} &amp;{" "}
                {maxVideoDurationSec}s • Disappears in 24 hours
              </span>
            </button>
          ) : (
            <div className="story-preview-box">
              {mediaKind === "video" ? (
                <video
                  src={previewUrl}
                  className="story-preview-media"
                  controls
                  playsInline
                  muted
                />
              ) : (
                <img
                  src={previewUrl}
                  alt="Selected story preview"
                  className="story-preview-media"
                />
              )}

              <div className="story-preview-controls">
                {mediaKind === "video" && durationSec ? (
                  <span className="story-duration-pill">{durationSec}s</span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className="story-remove-media-btn"
                  disabled={submitting}
                  onClick={resetMedia}
                >
                  Change media
                </button>
              </div>
            </div>
          )}

          <div className="story-caption-field">
            <label htmlFor="story-caption-input">
              <span>Caption (optional)</span>
              <span>
                {caption.length}/{maxCaptionLength}
              </span>
            </label>
            <textarea
              id="story-caption-input"
              maxLength={maxCaptionLength}
              placeholder="Say what's happening around campus..."
              value={caption}
              disabled={submitting}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>

          {error && (
            <div className="story-creator-error" role="alert">
              {error}
            </div>
          )}

          <div className="story-creator-actions">
            <button
              type="button"
              className="story-btn-secondary"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="story-btn-primary"
              disabled={submitting || !selectedFile}
            >
              {submitting ? "Publishing..." : "Share story"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default StoryCreatorModal;
