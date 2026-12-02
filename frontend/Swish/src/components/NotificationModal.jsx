import { API_BASE_URL } from '../config/api';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';

const NotificationModal = ({ isOpen, onClose, onCountUpdate }) => {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState({});
  const [toast, setToast] = useState('');
  const seenReportIdsRef = useRef(new Set());
  const nav = useNavigate();

  const fetchNotifications = async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/notifications`, { withCredentials: true });
      const data = res.data || [];
      setNotifications(data);

      const newReportNotif = data.find(
        (n) => n.type === 'user_reported' && n.status === 'unread' && !seenReportIdsRef.current.has(n._id)
      );
      data.forEach((n) => {
        if (n.type === 'user_reported') seenReportIdsRef.current.add(n._id);
      });
      if (newReportNotif) {
        const count = newReportNotif.reportCount || 1;
        const msg = newReportNotif.highPriority
          ? `HIGH PRIORITY: A user was reported for ${newReportNotif.reason} (${count} open reports).`
          : `A user was reported for ${newReportNotif.reason} (${count} open ${count === 1 ? 'report' : 'reports'}).`;
        setToast(msg);
        setTimeout(() => setToast(''), 3500);
      }

      if (onCountUpdate) {
        const unreadCount = data.filter(
          (n) => n.status === 'pending' || n.status === 'unread'
        ).length;
        onCountUpdate(unreadCount);
      }
    } catch (err) {
      console.error('Error fetching notifications:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchNotifications();
    }
  }, [isOpen]);

  const handleAccept = async (senderId) => {
    setActionLoading((prev) => ({ ...prev, [senderId]: 'accept' }));
    try {
      await axios.post(
        `${API_BASE_URL}/follow/accept/${senderId}`,
        {},
        { withCredentials: true }
      );
      setNotifications((prev) =>
        prev.map((n) =>
          n.senderId === senderId && n.type === 'follow_request'
            ? { ...n, status: 'accepted' }
            : n
        )
      );
      if (onCountUpdate) {
        onCountUpdate((prev) => Math.max(prev - 1, 0));
      }
      window.dispatchEvent(new CustomEvent('swish:stories-refresh'));
    } catch (err) {
      alert(err.response?.data || 'Failed to accept follow request');
    } finally {
      setActionLoading((prev) => ({ ...prev, [senderId]: null }));
    }
  };

  const handleReject = async (senderId) => {
    setActionLoading((prev) => ({ ...prev, [senderId]: 'reject' }));
    try {
      await axios.post(
        `${API_BASE_URL}/follow/reject/${senderId}`,
        {},
        { withCredentials: true }
      );
      setNotifications((prev) =>
        prev.map((n) =>
          n.senderId === senderId && n.type === 'follow_request'
            ? { ...n, status: 'rejected' }
            : n
        )
      );
      if (onCountUpdate) {
        onCountUpdate((prev) => Math.max(prev - 1, 0));
      }
    } catch (err) {
      alert(err.response?.data || 'Failed to reject follow request');
    } finally {
      setActionLoading((prev) => ({ ...prev, [senderId]: null }));
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await axios.patch(`${API_BASE_URL}/notifications/read-all`, {}, { withCredentials: true });
      setNotifications((prev) =>
        prev.map((n) => (n.status === 'unread' ? { ...n, status: 'read' } : n))
      );
      if (onCountUpdate) onCountUpdate(0);
    } catch (err) {
      console.error('Error marking all as read:', err);
    }
  };

  const handleUserClick = (senderId) => {
    if (senderId) {
      onClose();
      nav(`/profile/${senderId}`);
    }
  };

  const handleStoryNotificationClick = async (notif) => {
    if (!notif?.storyId) return;
    if (notif.status === 'unread') {
      axios
        .patch(`${API_BASE_URL}/notifications/${notif._id}/read`, {}, { withCredentials: true })
        .then(() => {
          setNotifications((prev) =>
            prev.map((n) => (n._id === notif._id ? { ...n, status: 'read' } : n))
          );
          if (onCountUpdate) onCountUpdate((prev) => Math.max(prev - 1, 0));
        })
        .catch(() => {});
    }

    try {
      await axios.get(`${API_BASE_URL}/stories/${notif.storyId}`, { withCredentials: true });
      onClose();
      nav(`/home?storyId=${notif.storyId}`);
    } catch (err) {
      if (err?.response?.status === 410 && err?.response?.data?.isOwner) {
        onClose();
        nav(`/settings?section=archive&storyId=${notif.storyId}`);
        return;
      }
      setToast('This story has expired or is no longer available.');
      setTimeout(() => setToast(''), 3000);
    }
  };

  const markNotificationRead = async (notif) => {
    if (!notif?._id || notif.status !== 'unread') return;
    try {
      await axios.patch(`${API_BASE_URL}/notifications/${notif._id}/read`, {}, { withCredentials: true });
      setNotifications((prev) =>
        prev.map((n) => (n._id === notif._id ? { ...n, status: 'read' } : n))
      );
      if (onCountUpdate) onCountUpdate((prev) => Math.max(prev - 1, 0));
    } catch {
      // keep silent if already read
    }
  };

  const handleEventUpdateClick = async (notif) => {
    await markNotificationRead(notif);
    onClose();
    nav(notif.eventLink || (notif.eventId ? `/calendar?eventId=${notif.eventId}` : '/calendar'));
  };

  const handleReshareStory = async (event, notif) => {
    event.stopPropagation();
    if (!notif?.storyId) return;
    setActionLoading((prev) => ({ ...prev, [notif._id]: 'reshare' }));
    try {
      await axios.post(
        `${API_BASE_URL}/stories/${notif.storyId}/reshare`,
        {},
        { withCredentials: true }
      );
      if (notif.status === 'unread') {
        axios
          .patch(`${API_BASE_URL}/notifications/${notif._id}/read`, {}, { withCredentials: true })
          .catch(() => {});
      }
      setNotifications((prev) =>
        prev.map((n) => (n._id === notif._id ? { ...n, status: 'read', reshared: true } : n))
      );
      if (notif.status === 'unread' && onCountUpdate) {
        onCountUpdate((prev) => Math.max(prev - 1, 0));
      }
      setToast('Shared to your story!');
      setTimeout(() => setToast(''), 3000);
      window.dispatchEvent(new CustomEvent('swish:stories-refresh'));
    } catch (err) {
      setToast(err.response?.data || 'Could not reshare this story.');
      setTimeout(() => setToast(''), 3000);
    } finally {
      setActionLoading((prev) => ({ ...prev, [notif._id]: null }));
    }
  };

  if (!isOpen) return null;

  return (
    <div className="notif-modal-overlay" onClick={onClose}>
      {toast && (
        <div className="global-toast" role="status">
          {toast}
        </div>
      )}
      <div className="notif-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="notif-modal-header">
          <h3>Notifications</h3>
          <div className="notif-header-actions">
            {notifications.some((n) => n.status === 'unread') && (
              <button type="button" className="notif-mark-read-btn" onClick={handleMarkAllRead}>
                Mark all read
              </button>
            )}
            <button type="button" className="notif-close-btn" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        <div className="notif-list">
          {loading ? (
            <p className="notif-empty">Loading notifications...</p>
          ) : notifications.length === 0 ? (
            <p className="notif-empty">No notifications yet.</p>
          ) : (
            notifications.map((notif) => {
              const isActioning = actionLoading[notif.senderId];
              const isWarning = notif.type === 'warning';
              const isFlag = notif.type === 'post_flagged' || notif.type === 'comment_flagged';
              const isUserReport = notif.type === 'user_reported';
              const isChatMention = notif.type === 'chat_mention';
              const isEventUpdated =
                notif.type === 'event_updated' || notif.type === 'event_created';
              const isStoryNotif =
                notif.type === 'story_like' ||
                notif.type === 'story_comment' ||
                notif.type === 'story_mention';

              return (
                <div
                  key={notif._id}
                  className={`notif-item ${notif.status === 'unread' ? 'notif-unread' : ''} ${isWarning ? 'notif-warning' : ''} ${isFlag ? 'notif-flag' : ''} ${isUserReport ? 'notif-user-report' : ''}`}
                  style={isStoryNotif || isEventUpdated ? { cursor: 'pointer' } : undefined}
                  onClick={
                    isStoryNotif
                      ? () => handleStoryNotificationClick(notif)
                      : isEventUpdated
                      ? () => handleEventUpdateClick(notif)
                      : undefined
                  }
                >
                  <div
                    className="notif-avatar-wrap"
                    onClick={(e) => {
                      if (isStoryNotif || isEventUpdated) {
                        e.stopPropagation();
                      }
                      if (isEventUpdated) {
                        handleEventUpdateClick(notif);
                      } else if (isUserReport) {
                        onClose();
                        nav('/admin-dashboard');
                      } else if (isChatMention) {
                        onClose();
                        nav('/campus-connect');
                      } else {
                        handleUserClick(notif.senderId);
                      }
                    }}
                  >
                    {isWarning ? (
                      <div className="notif-avatar notif-avatar-warning">⚠️</div>
                    ) : isFlag ? (
                      <div className="notif-avatar notif-avatar-flag">🚩</div>
                    ) : isUserReport ? (
                      <div className="notif-avatar notif-avatar-flag">🚨</div>
                    ) : isEventUpdated ? (
                      <div className="notif-avatar notif-avatar-placeholder">📅</div>
                    ) : notif.senderPhoto ? (
                      <img src={notif.senderPhoto} alt="" className="notif-avatar" />
                    ) : (
                      <div className="notif-avatar notif-avatar-placeholder">
                        {(notif.senderName || 'U').charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>

                  <div className="notif-body">
                    <p className="notif-text">
                      {isEventUpdated ? (
                        <span>{notif.message}</span>
                      ) : isUserReport ? (
                        <>
                          <strong>Moderation Alert</strong>{' '}
                          A user was reported for {notif.reason} ({notif.reportCount || 1} open{' '}
                          {(notif.reportCount || 1) === 1 ? 'report' : 'reports'}).
                          {notif.highPriority && (
                            <span className="notif-high-priority-badge">HIGH PRIORITY</span>
                          )}
                        </>
                      ) : (
                        <>
                          <strong
                            className="notif-sender-name"
                            onClick={(e) => {
                              if (isStoryNotif) e.stopPropagation();
                              handleUserClick(notif.senderId);
                            }}
                          >
                            {isWarning ? 'Admin' : notif.senderName}
                          </strong>{' '}
                          {notif.type === 'follow_request' && 'wants to follow you.'}
                          {notif.type === 'follow_accept' && 'accepted your follow request.'}
                          {notif.type === 'follow_back' && 'followed you back.'}
                          {notif.type === 'like' && 'liked your post.'}
                          {notif.type === 'story_like' && 'liked your story.'}
                          {notif.type === 'story_comment' && (
                            <>
                              commented on your story:
                              {notif.commentText && (
                                <span style={{ display: 'block', fontStyle: 'italic', color: '#6B6478', fontSize: '12px', marginTop: '2px' }}>
                                  "{notif.commentText}"
                                </span>
                              )}
                            </>
                          )}
                          {isEventUpdated && notif.status === 'unread' && (
                    <div className="notif-actions">
                      <button
                        type="button"
                        className="btn-notif-reject"
                        onClick={(e) => {
                          e.stopPropagation();
                          markNotificationRead(notif);
                        }}
                      >
                        Mark read
                      </button>
                    </div>
                  )}

                  {notif.type === 'story_mention' && (
                            <>
                              mentioned you in a story comment:
                              {notif.commentText && (
                                <span style={{ display: 'block', fontStyle: 'italic', color: '#6B6478', fontSize: '12px', marginTop: '2px' }}>
                                  "{notif.commentText}"
                                </span>
                              )}
                            </>
                          )}
                          {notif.type === 'comment' && (
                            <>
                              commented on your post.
                              {notif.commentText && (
                                <span style={{ display: 'block', fontStyle: 'italic', color: '#6B6478', fontSize: '12px', marginTop: '2px' }}>
                                  "{notif.commentText}"
                                </span>
                              )}
                            </>
                          )}
                          {isChatMention && (
                            <>
                              mentioned you in {notif.chatKind === 'group' ? <strong>{notif.groupName || 'a group chat'}</strong> : 'the campus lounge'}.
                              {notif.messageText && (
                                <span style={{ display: 'block', fontStyle: 'italic', color: '#6B6478', fontSize: '12px', marginTop: '2px' }}>
                                  "{notif.messageText}"
                                </span>
                              )}
                            </>
                          )}
                          {isWarning && (
                            <>
                              issued you a warning.
                              {notif.warningText && (
                                <span className="notif-warning-text">
                                  "{notif.warningText}"
                                </span>
                              )}
                            </>
                          )}
                          {notif.type === 'post_flagged' && (
                            <>
                              flagged your post.
                              {notif.flagReason && (
                                <span className="notif-flag-text">
                                  "{notif.flagReason}"
                                </span>
                              )}
                            </>
                          )}
                          {notif.type === 'event_flagged' && (
                            <>
                              flagged your event{notif.eventTitle ? ` (${notif.eventTitle})` : ''}.
                              {notif.flagReason && (
                                <span className="notif-flag-text">
                                  "{notif.flagReason}"
                                </span>
                              )}
                            </>
                          )}
                          {notif.type === 'comment_flagged' && (
                            <>
                              flagged your comment.
                              {notif.flagReason && (
                                <span className="notif-flag-text">
                                  "{notif.flagReason}"
                                </span>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </p>
                    <span className="notif-time">
                      {new Date(notif.createdAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  {isEventUpdated && notif.status === 'unread' && (
                    <div className="notif-actions">
                      <button
                        type="button"
                        className="btn-notif-reject"
                        onClick={(e) => {
                          e.stopPropagation();
                          markNotificationRead(notif);
                        }}
                      >
                        Mark read
                      </button>
                    </div>
                  )}

                  {notif.type === 'story_mention' && (
                    <div className="notif-actions">
                      {notif.reshared ? (
                        <span className="notif-status-badge accepted">Shared</span>
                      ) : (
                        <button
                          type="button"
                          className="btn-notif-accept"
                          disabled={actionLoading[notif._id] === 'reshare'}
                          onClick={(e) => handleReshareStory(e, notif)}
                        >
                          {actionLoading[notif._id] === 'reshare' ? '...' : 'Add to story'}
                        </button>
                      )}
                    </div>
                  )}

                  {notif.type === 'follow_request' && (
                    <div className="notif-actions">
                      {notif.status === 'pending' ? (
                        <>
                          <button
                            type="button"
                            className="btn-notif-accept"
                            disabled={!!isActioning}
                            onClick={() => handleAccept(notif.senderId)}
                          >
                            {isActioning === 'accept' ? '...' : 'Accept'}
                          </button>
                          <button
                            type="button"
                            className="btn-notif-reject"
                            disabled={!!isActioning}
                            onClick={() => handleReject(notif.senderId)}
                          >
                            {isActioning === 'reject' ? '...' : 'Reject'}
                          </button>
                        </>
                      ) : notif.status === 'accepted' ? (
                        <span className="notif-status-badge accepted">Accepted</span>
                      ) : (
                        <span className="notif-status-badge rejected">Declined</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export default NotificationModal;
