import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { API_BASE_URL } from "../config/api";
import { getErrorMessage } from "../utils/getErrorMessage";
import "./Stories.css";

const QUICK_EMOJIS = ["❤️", "🙌", "🔥", "👏", "😢", "😍", "😮", "😂"];

function formatRelativeTime(value) {
  if (!value) return "";
  const date = new Date(value);
  const diffMs = Date.now() - date.getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function getInitial(name) {
  const clean = String(name || "C").trim();
  return clean ? clean[0].toUpperCase() : "C";
}

function getInitialSlideIndex(group, fallback = 0, archiveMode = false) {
  const list = group?.stories || [];
  if (!list.length) return 0;
  if (archiveMode || group?.isOwn) return Math.min(fallback, list.length - 1);
  const firstUnseen = list.findIndex((s) => !s.viewed);
  return firstUnseen >= 0 ? firstUnseen : Math.min(fallback, list.length - 1);
}

function generateClientRequestId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function renderCommentTextWithMentions(text, mentions = []) {
  if (!text || !Array.isArray(mentions) || !mentions.length) {
    return text;
  }
  const names = mentions
    .map((m) => `@${m.fullname}`)
    .filter((tag) => tag.length > 1)
    .sort((a, b) => b.length - a.length);
  if (!names.length) return text;

  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "g");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    names.includes(part) ? (
      <span key={idx} className="story-comment-mention">
        {part}
      </span>
    ) : (
      part
    )
  );
}

function StoryViewerModal({
  groups,
  initialGroupIndex = 0,
  initialStoryIndex = 0,
  currentUserId,
  currentUserRole,
  imageDurationMs = 5000,
  maxCommentLength = 300,
  archiveMode = false,
  onClose,
  onStoryViewed,
  onStoryDeleted,
  onStoryEngagementChange,
  onStoryReshared,
  onOpenCreator,
}) {
  const navigate = useNavigate();
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [storyIndex, setStoryIndex] = useState(() =>
    getInitialSlideIndex(groups[initialGroupIndex], initialStoryIndex, archiveMode)
  );
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [mediaError, setMediaError] = useState(false);

  // Viewers sheet state
  const [viewersOpen, setViewersOpen] = useState(false);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersList, setViewersList] = useState([]);
  const [viewersCount, setViewersCount] = useState(0);
  const [viewersError, setViewersError] = useState("");

  // Comments & likes state
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsList, setCommentsList] = useState([]);
  const [commentsError, setCommentsError] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [commentInputFocused, setCommentInputFocused] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const [likeError, setLikeError] = useState('');
  const [engagementOverrides, setEngagementOverrides] = useState({});
  const [mentionCandidates, setMentionCandidates] = useState([]);
  const [selectedMentions, setSelectedMentions] = useState([]);
  const [resharing, setResharing] = useState(false);
  const [resharedStoryIds, setResharedStoryIds] = useState({});

  // Delete confirmation state
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const videoRef = useRef(null);
  const recordedIdsRef = useRef(new Set());
  const elapsedImageMsRef = useRef(0);
  const lastFrameRef = useRef(null);
  const pendingReqIdRef = useRef(generateClientRequestId());
  const sheetInputRef = useRef(null);

  const safeGroupIndex = Math.min(groupIndex, Math.max(0, groups.length - 1));
  const currentGroup = groups[safeGroupIndex] || null;
  const stories = useMemo(() => currentGroup?.stories || [], [currentGroup]);
  const safeStoryIndex = Math.min(storyIndex, Math.max(0, stories.length - 1));
  const currentStory = stories[safeStoryIndex] || null;
  const currentStoryId = currentStory?._id ? String(currentStory._id) : null;

  const isOwnStory =
    archiveMode ||
    Boolean(currentGroup?.isOwn) ||
    String(currentGroup?.user?._id || "") === String(currentUserId || "");
  const isStoryExpired = Boolean(currentStory?.isExpired);
  const canDelete = isOwnStory || (!archiveMode && currentUserRole === "Admin");
  const effectivePaused =
    archiveMode ||
    isStoryExpired ||
    paused ||
    viewersOpen ||
    commentsOpen ||
    confirmDeleteOpen ||
    deleting ||
    commentInputFocused ||
    commentSubmitting;

  const currentEngagement = useMemo(() => {
    if (!currentStory) return { likedByMe: false, likeCount: 0, commentCount: 0 };
    const override = engagementOverrides[currentStoryId];
    return {
      likedByMe: override?.likedByMe ?? Boolean(currentStory.likedByMe),
      likeCount: override?.likeCount ?? (currentStory.likeCount || 0),
      commentCount: override?.commentCount ?? (currentStory.commentCount || 0),
    };
  }, [currentStory, currentStoryId, engagementOverrides]);

  const resetSlideUi = useCallback(() => {
    setProgress(0);
    setMediaError(false);
    setViewersOpen(false);
    setCommentsOpen(false);
    setConfirmDeleteOpen(false);
    setCommentsError("");
    setViewersError("");
    setCommentDraft("");
    setMentionCandidates([]);
    setSelectedMentions([]);
    pendingReqIdRef.current = generateClientRequestId();
  }, []);

  const goNext = useCallback(() => {
    resetSlideUi();
    if (!currentGroup) {
      onClose();
      return;
    }
    if (safeStoryIndex + 1 < stories.length) {
      setStoryIndex(safeStoryIndex + 1);
      return;
    }
    if (safeGroupIndex + 1 < groups.length) {
      const nextGroup = groups[safeGroupIndex + 1];
      setGroupIndex(safeGroupIndex + 1);
      setStoryIndex(getInitialSlideIndex(nextGroup, 0, archiveMode));
      return;
    }
    onClose();
  }, [
    resetSlideUi,
    currentGroup,
    safeStoryIndex,
    stories.length,
    safeGroupIndex,
    groups,
    archiveMode,
    onClose,
  ]);

  const goPrev = useCallback(() => {
    resetSlideUi();
    if (!currentGroup) return;
    if (safeStoryIndex > 0) {
      setStoryIndex(safeStoryIndex - 1);
      return;
    }
    if (safeGroupIndex > 0) {
      const prevGroup = groups[safeGroupIndex - 1];
      const lastIdx = Math.max(0, (prevGroup?.stories?.length || 1) - 1);
      setGroupIndex(safeGroupIndex - 1);
      setStoryIndex(lastIdx);
      return;
    }
    elapsedImageMsRef.current = 0;
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
    }
  }, [resetSlideUi, currentGroup, safeStoryIndex, safeGroupIndex, groups]);

  useEffect(() => {
    elapsedImageMsRef.current = 0;
    lastFrameRef.current = null;
  }, [currentStoryId]);

  // Record view idempotently for other users' active stories
  useEffect(() => {
    if (archiveMode || isStoryExpired || !currentStoryId || isOwnStory) return;
    if (recordedIdsRef.current.has(currentStoryId)) return;
    recordedIdsRef.current.add(currentStoryId);

    let active = true;
    axios
      .post(`${API_BASE_URL}/stories/${currentStoryId}/view`, {}, { withCredentials: true })
      .then(() => {
        if (active && onStoryViewed) {
          onStoryViewed(String(currentGroup.user._id), currentStoryId);
        }
      })
      .catch(() => {
        recordedIdsRef.current.delete(currentStoryId);
      });

    return () => {
      active = false;
    };
  }, [archiveMode, isStoryExpired, currentStoryId, isOwnStory, currentGroup?.user?._id, onStoryViewed]);

  // Auto-advance image timer via requestAnimationFrame
  useEffect(() => {
    if (!currentStory || currentStory.mediaType !== "image" || mediaError || effectivePaused) {
      lastFrameRef.current = null;
      return undefined;
    }

    let rafId = null;
    const step = (timestamp) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = timestamp;
      }
      const delta = timestamp - lastFrameRef.current;
      lastFrameRef.current = timestamp;
      elapsedImageMsRef.current += delta;

      const pct = Math.min(100, (elapsedImageMsRef.current / imageDurationMs) * 100);
      setProgress(pct);

      if (elapsedImageMsRef.current >= imageDurationMs) {
        goNext();
        return;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [currentStory, mediaError, effectivePaused, imageDurationMs, goNext]);

  // Sync video play/pause state and clean up
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || currentStory?.mediaType !== "video" || mediaError) return undefined;
    if (archiveMode && !paused) {
      vid.play().catch(() => {});
    } else if (paused || viewersOpen || commentsOpen || confirmDeleteOpen) {
      vid.pause();
    } else {
      vid.play().catch(() => {});
    }
    return () => {
      vid.pause();
    };
  }, [
    archiveMode,
    paused,
    viewersOpen,
    commentsOpen,
    confirmDeleteOpen,
    currentStory?.mediaType,
    currentStoryId,
    mediaError,
  ]);

  // Debounced @mention candidate lookup when typing `@query`
  useEffect(() => {
    if (!commentsOpen && !commentInputFocused) return undefined;
    const match = commentDraft.match(/(?:^|\s)@([A-Za-z0-9_.\- ]{0,25})$/);
    if (!match) return undefined;
    const query = match[1].trim();
    const timer = setTimeout(() => {
      axios
        .get(`${API_BASE_URL}/stories/mentions/search`, {
          params: { q: query },
          withCredentials: true,
        })
        .then((res) => {
          setMentionCandidates(Array.isArray(res.data?.users) ? res.data.users : []);
        })
        .catch(() => {
          setMentionCandidates([]);
        });
    }, 180);

    return () => clearTimeout(timer);
  }, [commentDraft, commentsOpen, commentInputFocused]);

  // Keyboard navigation
  useEffect(() => {
    const handleKey = (event) => {
      const tag = event.target?.tagName?.toLowerCase();
      const typing = tag === "input" || tag === "textarea";

      if (event.key === "Escape") {
        if (confirmDeleteOpen) {
          setConfirmDeleteOpen(false);
        } else if (commentsOpen) {
          setCommentsOpen(false);
        } else if (viewersOpen) {
          setViewersOpen(false);
        } else {
          onClose();
        }
      } else if (event.key === "ArrowRight" && !typing) {
        goNext();
      } else if (event.key === "ArrowLeft" && !typing) {
        goPrev();
      } else if (event.key === " " && !typing && !viewersOpen && !commentsOpen && !confirmDeleteOpen) {
        if (tag !== "button") {
          event.preventDefault();
          setPaused((prev) => !prev);
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [confirmDeleteOpen, commentsOpen, viewersOpen, onClose, goNext, goPrev]);

  const fetchComments = useCallback(async (storyId, useArchiveEndpoint) => {
    setCommentsLoading(true);
    setCommentsError("");
    try {
      const endpoint = useArchiveEndpoint
        ? `${API_BASE_URL}/stories/archive/${storyId}/comments`
        : `${API_BASE_URL}/stories/${storyId}/comments`;
      const res = await axios.get(endpoint, { withCredentials: true });
      const loaded = Array.isArray(res.data?.comments) ? res.data.comments : [];
      setCommentsList(loaded);
      setEngagementOverrides((prev) => ({
        ...prev,
        [storyId]: {
          ...prev[storyId],
          commentCount: res.data?.commentCount ?? loaded.length,
        },
      }));
    } catch (err) {
      setCommentsError(getErrorMessage(err, "Could not load comments."));
    } finally {
      setCommentsLoading(false);
    }
  }, []);

  const handleOpenViewers = async () => {
    if (!currentStoryId || !isOwnStory) return;
    setCommentsOpen(false);
    setViewersOpen(true);
    setViewersLoading(true);
    setViewersError("");
    try {
      const endpoint =
        archiveMode || isStoryExpired
          ? `${API_BASE_URL}/stories/archive/${currentStoryId}/views`
          : `${API_BASE_URL}/stories/${currentStoryId}/views`;
      const res = await axios.get(endpoint, { withCredentials: true });
      setViewersList(Array.isArray(res.data?.viewers) ? res.data.viewers : []);
      setViewersCount(res.data?.viewCount ?? 0);
      if (typeof res.data?.likeCount === "number") {
        setEngagementOverrides((prev) => ({
          ...prev,
          [currentStoryId]: {
            ...prev[currentStoryId],
            likeCount: res.data.likeCount,
          },
        }));
      }
    } catch (err) {
      setViewersError(getErrorMessage(err, "Could not load viewer insights."));
    } finally {
      setViewersLoading(false);
    }
  };

  const handleOpenComments = () => {
    if (!currentStoryId) return;
    setViewersOpen(false);
    setCommentsOpen(true);
    fetchComments(currentStoryId, archiveMode || isStoryExpired);
    setTimeout(() => {
      if (sheetInputRef.current) sheetInputRef.current.focus();
    }, 60);
  };

  const handleToggleLike = async () => {
    if (!currentStoryId || isStoryExpired || likeBusy) return;
    setLikeBusy(true);
    setLikeError('');
    try {
      const res = currentEngagement.likedByMe
        ? await axios.delete(`${API_BASE_URL}/stories/${currentStoryId}/like`, {
            withCredentials: true,
          })
        : await axios.post(
            `${API_BASE_URL}/stories/${currentStoryId}/like`,
            {},
            { withCredentials: true }
          );

      const nextLiked = Boolean(res.data?.liked);
      const nextCount = typeof res.data?.likeCount === "number" ? res.data.likeCount : currentEngagement.likeCount;
      setEngagementOverrides((prev) => ({
        ...prev,
        [currentStoryId]: {
          ...prev[currentStoryId],
          likedByMe: nextLiked,
          likeCount: nextCount,
        },
      }));
      if (onStoryEngagementChange && currentGroup?.user?._id) {
        onStoryEngagementChange(String(currentGroup.user._id), currentStoryId, {
          likedByMe: nextLiked,
          likeCount: nextCount,
        });
      }
    } catch (err) {
      setLikeError(getErrorMessage(err, "Could not update story like."));
    } finally {
      setLikeBusy(false);
    }
  };

  const handleDraftChange = (value) => {
    setCommentDraft(value);
    pendingReqIdRef.current = generateClientRequestId();
    if (!/(?:^|\s)@([A-Za-z0-9_.\- ]{0,25})$/.test(value)) {
      setMentionCandidates([]);
    }
  };

  const handlePickMention = (user) => {
    const replaced = commentDraft.replace(
      /(^|\s)@([A-Za-z0-9_.\- ]{0,25})$/,
      `$1@${user.fullname} `
    );
    setCommentDraft(replaced);
    setSelectedMentions((prev) =>
      prev.some((m) => m.userId === user._id)
        ? prev
        : [...prev, { userId: user._id, fullname: user.fullname }]
    );
    setMentionCandidates([]);
    if (sheetInputRef.current) sheetInputRef.current.focus();
  };

  const handleAppendEmoji = (emoji) => {
    setCommentDraft((prev) => `${prev}${emoji}`.slice(0, maxCommentLength));
    pendingReqIdRef.current = generateClientRequestId();
    if (commentsOpen && sheetInputRef.current) {
      sheetInputRef.current.focus();
    }
  };

  const handleSubmitComment = async (event) => {
    event.preventDefault();
    if (!currentStoryId || isStoryExpired || commentSubmitting) return;
    const trimmed = commentDraft.trim();
    if (!trimmed) {
      setCommentsError("Write a comment before sending.");
      return;
    }

    setCommentSubmitting(true);
    setCommentsError("");
    const mentionIds = selectedMentions
      .filter((m) => trimmed.includes(`@${m.fullname}`))
      .map((m) => m.userId);

    try {
      const res = await axios.post(
        `${API_BASE_URL}/stories/${currentStoryId}/comments`,
        {
          text: trimmed,
          mentionIds,
          clientRequestId: pendingReqIdRef.current,
        },
        { withCredentials: true }
      );

      const createdComment = res.data?.comment;
      const nextCount = res.data?.commentCount;
      setCommentDraft("");
      setSelectedMentions([]);
      setMentionCandidates([]);
      pendingReqIdRef.current = generateClientRequestId();

      if (createdComment) {
        setCommentsList((prev) =>
          prev.some((c) => String(c._id) === String(createdComment._id))
            ? prev
            : [...prev, createdComment]
        );
      }
      if (typeof nextCount === "number") {
        setEngagementOverrides((prev) => ({
          ...prev,
          [currentStoryId]: {
            ...prev[currentStoryId],
            commentCount: nextCount,
          },
        }));
        if (onStoryEngagementChange && currentGroup?.user?._id) {
          onStoryEngagementChange(String(currentGroup.user._id), currentStoryId, {
            commentCount: nextCount,
          });
        }
      }
      if (!commentsOpen) {
        setCommentsOpen(true);
        fetchComments(currentStoryId, false);
      }
    } catch (err) {
      setCommentsError(getErrorMessage(err, "Could not post comment."));
    } finally {
      setCommentSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    if (!currentStoryId || !commentId) return;
    try {
      const res = await axios.delete(
        `${API_BASE_URL}/stories/${currentStoryId}/comments/${commentId}`,
        { withCredentials: true }
      );
      setCommentsList((prev) => prev.filter((c) => String(c._id) !== String(commentId)));
      const nextCount = res.data?.commentCount;
      if (typeof nextCount === "number") {
        setEngagementOverrides((prev) => ({
          ...prev,
          [currentStoryId]: {
            ...prev[currentStoryId],
            commentCount: nextCount,
          },
        }));
        if (onStoryEngagementChange && currentGroup?.user?._id) {
          onStoryEngagementChange(String(currentGroup.user._id), currentStoryId, {
            commentCount: nextCount,
          });
        }
      }
    } catch (err) {
      setCommentsError(getErrorMessage(err, "Could not delete comment."));
    }
  };

  const handleConfirmDelete = async () => {
    if (!currentStoryId) return;
    setDeleting(true);
    try {
      await axios.delete(`${API_BASE_URL}/stories/${currentStoryId}`, {
        withCredentials: true,
      });
      setConfirmDeleteOpen(false);
      if (onStoryDeleted) {
        onStoryDeleted(String(currentGroup.user._id), currentStoryId);
      }
    } catch (err) {
      setConfirmDeleteOpen(false);
      setViewersError(getErrorMessage(err, "Could not delete this story."));
    } finally {
      setDeleting(false);
    }
  };

  const handleReshareStory = async () => {
    if (!currentStoryId || isOwnStory || isStoryExpired || resharing) return;
    setResharing(true);
    try {
      const res = await axios.post(
        `${API_BASE_URL}/stories/${currentStoryId}/reshare`,
        {},
        { withCredentials: true }
      );
      setResharedStoryIds((prev) => ({ ...prev, [currentStoryId]: true }));
      if (onStoryReshared) {
        onStoryReshared(res.data?.story);
      }
    } catch (err) {
      setCommentsError(getErrorMessage(err, "Could not reshare this story."));
    } finally {
      setResharing(false);
    }
  };

  if (!currentGroup || !currentStory) return null;

  const isMentionedMe =
    Boolean(currentStory.mentionedMe) ||
    commentsList.some(
      (c) =>
        String(c.storyId) === currentStoryId &&
        Array.isArray(c.mentions) &&
        c.mentions.some((m) => String(m.userId) === String(currentUserId || ""))
    );
  const alreadyReshared = Boolean(resharedStoryIds[currentStoryId]);

  const rawMediaPath =
    (archiveMode || isStoryExpired) && currentStory.archiveMediaUrl
      ? currentStory.archiveMediaUrl
      : currentStory.mediaUrl;
  const mediaSrc = `${API_BASE_URL}${rawMediaPath}`;

  return (
    <div
      className="story-viewer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${currentGroup.user.fullname}'s story`}
      onClick={onClose}
    >
      <div className="story-viewer-frame" onClick={(e) => e.stopPropagation()}>
        <div className="story-viewer-top">
          <div className="story-progress-bars" aria-hidden="true">
            {stories.map((item, idx) => {
              let widthPct = 0;
              if (archiveMode) widthPct = idx === safeStoryIndex ? 100 : 0;
              else if (idx < safeStoryIndex) widthPct = 100;
              else if (idx === safeStoryIndex) widthPct = progress;
              return (
                <div className="story-progress-track" key={item._id}>
                  <div className="story-progress-fill" style={{ width: `${widthPct}%` }} />
                </div>
              );
            })}
          </div>

          <div className="story-viewer-header">
            <button
              type="button"
              className="story-viewer-user"
              onClick={() => {
                onClose();
                navigate(isOwnStory ? "/profile" : `/profile/${currentGroup.user._id}`);
              }}
            >
              <span className="story-viewer-avatar">
                {currentGroup.user.profilePhoto ? (
                  <img src={currentGroup.user.profilePhoto} alt={currentGroup.user.fullname} />
                ) : (
                  getInitial(currentGroup.user.fullname)
                )}
              </span>
              <span className="story-viewer-user-meta">
                <span className="story-viewer-name-row">
                  <span className="story-viewer-name">
                    {isOwnStory ? "Your story" : currentGroup.user.fullname}
                  </span>
                  {archiveMode && (
                    <span className="story-viewer-role">
                      {isStoryExpired ? "Archived" : "Active"}
                    </span>
                  )}
                  {!archiveMode &&
                    currentGroup.user.role &&
                    currentGroup.user.role !== "Student" && (
                      <span className="story-viewer-role">{currentGroup.user.role}</span>
                    )}
                </span>
                <span className="story-viewer-time">
                  {formatRelativeTime(currentStory.createdAt)}
                  {currentStory.resharedFrom?.ownerName && (
                    <span className="story-reshared-tag">
                      • Reshared from {currentStory.resharedFrom.ownerName}
                    </span>
                  )}
                </span>
              </span>
            </button>

            <div className="story-viewer-actions">
              {isOwnStory && !archiveMode && onOpenCreator && (
                <button
                  type="button"
                  className="story-viewer-ctrl"
                  aria-label="Add another story"
                  title="Add story"
                  onClick={() => {
                    onClose();
                    onOpenCreator();
                  }}
                >
                  + Add
                </button>
              )}
              {!archiveMode && (
                <button
                  type="button"
                  className="story-viewer-ctrl"
                  aria-label={paused ? "Resume story" : "Pause story"}
                  onClick={() => setPaused((p) => !p)}
                >
                  {paused ? "▶" : "❚❚"}
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  className="story-viewer-ctrl story-viewer-ctrl--danger"
                  aria-label="Delete story"
                  title="Delete story"
                  onClick={() => setConfirmDeleteOpen(true)}
                >
                  🗑
                </button>
              )}
              <button
                type="button"
                className="story-viewer-ctrl"
                aria-label="Close story viewer"
                onClick={onClose}
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        <div className="story-viewer-stage">
          {mediaError ? (
            <div className="story-viewer-fallback">
              <p>This story couldn&apos;t load or is no longer available.</p>
              <button type="button" className="story-btn-secondary" onClick={goNext}>
                Continue
              </button>
            </div>
          ) : currentStory.mediaType === "video" ? (
            <video
              key={currentStoryId}
              ref={videoRef}
              src={mediaSrc}
              crossOrigin="use-credentials"
              className="story-viewer-media"
              autoPlay
              playsInline
              loop={archiveMode}
              onTimeUpdate={(e) => {
                if (archiveMode) return;
                const vid = e.currentTarget;
                if (vid.duration && Number.isFinite(vid.duration)) {
                  setProgress(Math.min(100, (vid.currentTime / vid.duration) * 100));
                }
              }}
              onEnded={() => {
                if (!archiveMode) goNext();
              }}
              onError={() => setMediaError(true)}
            />
          ) : (
            <img
              key={currentStoryId}
              src={mediaSrc}
              crossOrigin="use-credentials"
              alt={currentStory.caption || `${currentGroup.user.fullname}'s story`}
              className="story-viewer-media"
              onError={() => setMediaError(true)}
            />
          )}

          <button
            type="button"
            className="story-tap-zone story-tap-zone--prev"
            aria-label="Previous story"
            onClick={goPrev}
          />
          <button
            type="button"
            className="story-tap-zone story-tap-zone--pause"
            aria-label={paused ? "Resume story" : "Pause story"}
            onClick={() => setPaused((p) => !p)}
          />
          <button
            type="button"
            className="story-tap-zone story-tap-zone--next"
            aria-label="Next story"
            onClick={goNext}
          />

          <button
            type="button"
            className="story-nav-arrow story-nav-arrow--prev"
            aria-label="Previous story"
            onClick={goPrev}
          >
            ‹
          </button>
          <button
            type="button"
            className="story-nav-arrow story-nav-arrow--next"
            aria-label="Next story"
            onClick={goNext}
          >
            ›
          </button>
        </div>

        <div className="story-viewer-bottom">
          {likeError && <div className="story-like-error" role="alert">{likeError}</div>}
          {currentStory.caption && (
            <p className="story-viewer-caption">{currentStory.caption}</p>
          )}

          {isOwnStory && (
            <div className="story-viewer-footer-row">
              <button
                type="button"
                className="story-viewers-btn"
                onClick={handleOpenViewers}
              >
                <span>Seen by {currentStory.viewCount ?? viewersCount ?? 0}</span>
              </button>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                {(archiveMode || isStoryExpired) && (
                  <>
                    <button
                      type="button"
                      className="story-viewers-btn"
                      onClick={handleOpenComments}
                    >
                      💬 Comments ({currentEngagement.commentCount})
                    </button>
                    <span className="story-paused-pill">♥ {currentEngagement.likeCount}</span>
                  </>
                )}
                {!archiveMode && paused && <span className="story-paused-pill">Paused</span>}
              </div>
            </div>
          )}

          {!isOwnStory && !isStoryExpired && !archiveMode && isMentionedMe && (
            <div className="story-reshare-banner">
              <span>You were mentioned in this story</span>
              <button
                type="button"
                className="story-reshare-btn"
                disabled={resharing || alreadyReshared}
                onClick={handleReshareStory}
              >
                {alreadyReshared
                  ? "Shared to story"
                  : resharing
                    ? "Sharing..."
                    : "↻ Add to your story"}
              </button>
            </div>
          )}

          {!isStoryExpired && !archiveMode && commentInputFocused && mentionCandidates.length > 0 && !commentsOpen && (
            <div className="story-mention-dropdown" role="listbox" aria-label="Mention suggestions">
              {mentionCandidates.map((candidate) => (
                <button
                  type="button"
                  key={candidate._id}
                  className="story-mention-option"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handlePickMention(candidate);
                  }}
                >
                  <strong>@{candidate.fullname}</strong>
                  <span style={{ color: "#8b7e96", fontSize: "12px" }}>{candidate.role}</span>
                </button>
              ))}
            </div>
          )}

          {!isStoryExpired && !archiveMode && (
            <div className="story-interaction-bar">
              <form className="story-comment-pill-form" onSubmit={handleSubmitComment}>
                <input
                  type="text"
                  className="story-comment-pill-input"
                  placeholder="Add a comment or @mention friends..."
                  maxLength={maxCommentLength}
                  value={commentDraft}
                  disabled={commentSubmitting}
                  onFocus={() => setCommentInputFocused(true)}
                  onBlur={() => setCommentInputFocused(false)}
                  onChange={(e) => handleDraftChange(e.target.value)}
                />
                {commentDraft.trim() && (
                  <button
                    type="submit"
                    className="story-comment-send-btn"
                    disabled={commentSubmitting}
                  >
                    {commentSubmitting ? "..." : "Send"}
                  </button>
                )}
              </form>

              <button
                type="button"
                className="story-action-icon-btn"
                aria-label="Open public comments"
                onClick={handleOpenComments}
              >
                <span aria-hidden="true">💬</span>
                <span>{currentEngagement.commentCount}</span>
              </button>

              <button
                type="button"
                className={`story-action-icon-btn ${
                  currentEngagement.likedByMe ? "story-action-icon-btn--liked" : ""
                }`}
                aria-label={currentEngagement.likedByMe ? "Unlike story" : "Like story"}
                aria-pressed={currentEngagement.likedByMe}
                disabled={likeBusy}
                onClick={handleToggleLike}
              >
                <span aria-hidden="true">{currentEngagement.likedByMe ? "♥" : "♡"}</span>
                {currentEngagement.likeCount > 0 && <span>{currentEngagement.likeCount}</span>}
              </button>
            </div>
          )}
        </div>

        {viewersOpen && isOwnStory && (
          <div className="story-drawer-overlay" onClick={() => setViewersOpen(false)}>
            <div
              className="story-viewers-sheet"
              role="region"
              aria-label="Story viewers"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="story-viewers-sheet-head">
                <h4>Viewed by ({viewersCount})</h4>
                <button
                  type="button"
                  className="story-icon-btn"
                  aria-label="Close viewers list"
                  onClick={() => setViewersOpen(false)}
                >
                  ✕
                </button>
              </div>

              {viewersLoading ? (
                <p>Loading viewers...</p>
              ) : viewersError ? (
                <p className="story-creator-error">{viewersError}</p>
              ) : viewersList.length === 0 ? (
                <p style={{ color: "#7c7087", fontSize: "13.5px", margin: "4px 0" }}>
                  No one else has viewed this story yet.
                </p>
              ) : (
                <div className="story-viewers-list">
                  {viewersList.map((viewer) => (
                    <div className="story-viewer-person" key={viewer._id}>
                      <div className="story-viewer-person-left">
                        <span className="story-viewer-person-avatar-wrap">
                          <span className="story-viewer-person-avatar">
                            {viewer.profilePhoto ? (
                              <img src={viewer.profilePhoto} alt={viewer.fullname} />
                            ) : (
                              getInitial(viewer.fullname)
                            )}
                          </span>
                          {viewer.likedStory && (
                            <span
                              className="story-viewer-like-badge"
                              aria-label="Liked your story"
                              title="Liked"
                            >
                              <svg
                                width="10"
                                height="10"
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                aria-hidden="true"
                              >
                                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                              </svg>
                            </span>
                          )}
                        </span>
                        <div>
                          <div className="story-viewer-person-name">{viewer.fullname}</div>
                          <div className="story-viewer-person-sub">
                            {viewer.role}
                            {viewer.department ? ` • ${viewer.department}` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="story-viewer-person-sub">
                        {formatRelativeTime(viewer.viewedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {commentsOpen && (
          <div className="story-drawer-overlay" onClick={() => setCommentsOpen(false)}>
            <div
              className="story-comments-sheet"
              role="region"
              aria-label="Public story comments"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="story-viewers-sheet-head">
                <h4>Comments ({currentEngagement.commentCount})</h4>
                <button
                  type="button"
                  className="story-icon-btn"
                  aria-label="Close comments"
                  onClick={() => setCommentsOpen(false)}
                >
                  ✕
                </button>
              </div>

              {commentsError && (
                <div className="story-creator-error" role="alert">
                  {commentsError}
                </div>
              )}

              <div className="story-comments-list">
                {commentsLoading ? (
                  <p style={{ color: "#7c7087", fontSize: "13.5px" }}>Loading comments...</p>
                ) : commentsList.length === 0 ? (
                  <p style={{ color: "#7c7087", fontSize: "13.5px", margin: "6px 0" }}>
                    {isStoryExpired
                      ? "No comments were left on this story."
                      : "No comments yet — be the first to reply publicly!"}
                  </p>
                ) : (
                  commentsList.map((comment) => {
                    const canDeleteComment =
                      String(comment.userId) === String(currentUserId || "") ||
                      isOwnStory ||
                      currentUserRole === "Admin";

                    return (
                      <div className="story-comment-row" key={comment._id}>
                        <div className="story-comment-row-left">
                          <span className="story-viewer-person-avatar">
                            {comment.user?.profilePhoto ? (
                              <img
                                src={comment.user.profilePhoto}
                                alt={comment.user.fullname}
                              />
                            ) : (
                              getInitial(comment.user?.fullname)
                            )}
                          </span>
                          <div className="story-comment-content">
                            <div className="story-comment-meta">
                              <button
                                type="button"
                                className="story-comment-author"
                                onClick={() => {
                                  onClose();
                                  navigate(`/profile/${comment.userId}`);
                                }}
                              >
                                {comment.user?.fullname || "Campus User"}
                              </button>
                              <span className="story-comment-time">
                                {formatRelativeTime(comment.createdAt)}
                              </span>
                            </div>
                            <p className="story-comment-text">
                              {renderCommentTextWithMentions(comment.text, comment.mentions)}
                            </p>
                          </div>
                        </div>
                        {canDeleteComment && (
                          <button
                            type="button"
                            className="story-comment-delete-btn"
                            aria-label="Delete comment"
                            title="Delete comment"
                            onClick={() => handleDeleteComment(comment._id)}
                          >
                            🗑
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {isStoryExpired ? (
                <div className="story-archive-banner">
                  This story expired after 24 hours — comments and likes are read-only.
                </div>
              ) : (
                <>
                  {mentionCandidates.length > 0 && (
                    <div className="story-mention-dropdown" role="listbox" aria-label="Mention suggestions">
                      {mentionCandidates.map((candidate) => (
                        <button
                          type="button"
                          key={candidate._id}
                          className="story-mention-option"
                          onClick={() => handlePickMention(candidate)}
                        >
                          <strong>@{candidate.fullname}</strong>
                          <span style={{ color: "#8b7e96", fontSize: "12px" }}>
                            {candidate.role}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="story-quick-emojis" aria-label="Quick emoji reactions">
                    {QUICK_EMOJIS.map((emoji) => (
                      <button
                        type="button"
                        key={emoji}
                        className="story-emoji-btn"
                        aria-label={`React with ${emoji}`}
                        onClick={() => handleAppendEmoji(emoji)}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>

                  <form className="story-sheet-composer" onSubmit={handleSubmitComment}>
                    <input
                      ref={sheetInputRef}
                      type="text"
                      placeholder="Add a comment or @mention friends..."
                      maxLength={maxCommentLength}
                      value={commentDraft}
                      disabled={commentSubmitting}
                      onChange={(e) => handleDraftChange(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="story-comment-send-btn"
                      disabled={commentSubmitting || !commentDraft.trim()}
                    >
                      {commentSubmitting ? "..." : "Send"}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        )}

        {confirmDeleteOpen && (
          <div className="story-confirm-box">
            <div className="story-confirm-card">
              <h4>Delete this story?</h4>
              <p>This removes the story immediately for everyone.</p>
              <div className="story-confirm-actions">
                <button
                  type="button"
                  className="story-btn-secondary"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="story-btn-danger"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                >
                  {deleting ? "Deleting..." : "Delete"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default StoryViewerModal;
