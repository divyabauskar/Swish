import { useCallback, useEffect, useRef, useState } from "react";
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

function StoryCreatorModal({ isOpen, config, onClose, onPublished, title = 'Add to your story', submitLabel = 'Share story', hideCaption = false, surface = 'stories' }) {
  const maxImageBytes = config?.maxImageBytes || 5 * 1024 * 1024;
  const maxVideoBytes = config?.maxVideoBytes || 25 * 1024 * 1024;
  const maxVideoDurationSec = config?.maxVideoDurationSec || 30;
  const maxCaptionLength = config?.maxCaptionLength || 300;

  const fileInputRef = useRef(null);
  const cameraVideoRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [mediaKind, setMediaKind] = useState("");
  const [durationSec, setDurationSec] = useState(null);
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [isRecording, setIsRecording] = useState(false);

  const stopCamera = useCallback(() => {
    if (recordingTimerRef.current) {
      clearTimeout(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    recorderRef.current = null;
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    setCameraActive(false);
    setIsRecording(false);
  }, []);

  const resetMedia = () => {
    stopCamera();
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
    if (!isOpen) stopCamera();
  }, [isOpen, stopCamera]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  useEffect(() => {
    if (cameraActive && cameraVideoRef.current && cameraStreamRef.current) {
      cameraVideoRef.current.srcObject = cameraStreamRef.current;
    }
  }, [cameraActive]);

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

  const openCamera = async () => {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Live camera access is unavailable in this browser. Try a secure connection or choose a file instead.");
      return;
    }
    try {
      resetMedia();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: true });
      cameraStreamRef.current = stream;
      setCameraActive(true);
    } catch (err) {
      setError(err?.name === "NotAllowedError"
        ? "Allow camera access in your browser to capture a campus moment."
        : "Could not open the camera. Check that it is connected and available.");
    }
  };

  const capturePhoto = () => {
    const video = cameraVideoRef.current;
    if (!video || !video.videoWidth) {
      setError("The camera is still starting. Try again in a moment.");
      return;
    }
    const scale = Math.min(1, 1600 / video.videoWidth, 1600 / video.videoHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setError("Could not capture the photo. Please try again.");
        return;
      }
      if (blob.size > maxImageBytes) {
        setError(`Captured photos must be ${formatMb(maxImageBytes)} or smaller.`);
        return;
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(new File([blob], `campus-moment-${Date.now()}.jpg`, { type: "image/jpeg" }));
      setPreviewUrl(URL.createObjectURL(blob));
      setMediaKind("image");
      setDurationSec(null);
      stopCamera();
    }, "image/jpeg", 0.86);
  };

  const finishVideoRecording = () => {
    const recorder = recorderRef.current;
    if (recorder?.state === "recording") recorder.stop();
    setIsRecording(false);
  };

  const recordVideo = () => {
    if (isRecording) {
      finishVideoRecording();
      return;
    }
    const stream = cameraStreamRef.current;
    if (!stream || typeof MediaRecorder === "undefined") {
      setError("Video recording is unavailable in this browser. You can still capture a photo.");
      return;
    }
    const mimeType = [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp8,opus",
      "video/webm",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("This browser cannot record a supported video format. You can still capture a photo.");
      return;
    }
    recordingChunksRef.current = [];
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType });
    } catch {
      setError("Could not start video recording. You can still capture a photo.");
      return;
    }
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data?.size) recordingChunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || mimeType });
      const duration = Math.max(1, Math.round((Date.now() - recorder.startedAt) / 1000));
      if (blob.size > maxVideoBytes) {
        setError(`Recorded videos must be ${formatMb(maxVideoBytes)} or smaller. Try a shorter clip.`);
      } else if (blob.size) {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const ext = blob.type.includes("mp4") ? "mp4" : "webm";
        setSelectedFile(new File([blob], `campus-moment-${Date.now()}.${ext}`, { type: blob.type }));
        setPreviewUrl(URL.createObjectURL(blob));
        setMediaKind("video");
        setDurationSec(duration);
      } else {
        setError("No video was recorded. Try again.");
      }
      stopCamera();
    };
    recorder.startedAt = Date.now();
    recorder.start(250);
    setIsRecording(true);
    recordingTimerRef.current = setTimeout(finishVideoRecording, maxVideoDurationSec * 1000);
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
      if (!hideCaption && caption.trim()) {
        formData.append("caption", caption.trim());
      }
      if (mediaKind === "video" && durationSec) {
        formData.append("durationSec", String(durationSec));
      }
      if (surface === 'campus-life') {
        formData.append('surface', surface);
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
      <div className={`story-creator-card ${hideCaption ? 'story-creator-card--no-caption' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="story-creator-head">
          <h3 id="story-creator-title">{title}</h3>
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

          {cameraActive ? (
            <div className="story-camera-box">
              <video ref={cameraVideoRef} className="story-preview-media" autoPlay playsInline muted />
              <div className="story-camera-actions">
                <button type="button" className="story-btn-primary" disabled={submitting || isRecording} onClick={capturePhoto}>Take photo</button>
                <button type="button" className={isRecording ? "story-btn-recording" : "story-btn-secondary"} disabled={submitting} onClick={recordVideo}>{isRecording ? "Stop recording" : "Record video"}</button>
                <button type="button" className="story-remove-media-btn" disabled={submitting} onClick={stopCamera}>Cancel camera</button>
              </div>
              {isRecording && <span className="story-camera-recording-indicator">Recording · stops after {maxVideoDurationSec}s</span>}
            </div>
          ) : !previewUrl ? (
            <>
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
              <button type="button" className="story-camera-launch" disabled={submitting} onClick={openCamera}>Use live camera</button>
            </>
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
                <button type="button" className="story-remove-media-btn" disabled={submitting} onClick={openCamera}>Use camera</button>
              </div>
            </div>
          )}

          {!hideCaption && <div className="story-caption-field">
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
          </div>}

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
              {submitting ? "Publishing..." : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default StoryCreatorModal;
