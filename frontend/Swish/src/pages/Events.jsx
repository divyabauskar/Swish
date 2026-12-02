import { API_BASE_URL } from '../config/api';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import BottomNav from '../components/BottomNav';
import EditEventModal from '../components/EditEventModal';
import FlagReasonModal from '../components/FlagReasonModal';
import { getErrorMessage } from '../utils/getErrorMessage';
import {
  formatLocalDate,
  formatLocalTime,
  getPollStatusDisplay,
} from '../utils/pollDeadline';
import './MyPosts.css';
import '../components/Layout.css';

const API = API_BASE_URL;
const currentTimeMs = () => Date.now();

async function runEventsFetch(allowRetry = true, signal, onCalendarReady) {
  const reqConfig = { withCredentials: true, timeout: 12000, signal };
  const calendarPromise = axios
    .get(`${API}/calendar`, reqConfig)
    .then((res) => {
      const upcoming = Array.isArray(res?.data?.upcoming) ? res.data.upcoming : [];
      if (onCalendarReady && !signal?.aborted) {
        onCalendarReady(upcoming);
      }
      return upcoming;
    })
    .catch((err) => {
      if (err?.response?.status === 401) {
        return { unauthorized: true };
      }
      return [];
    });

  const [eventsOutcome, profileOutcome] = await Promise.allSettled([
    axios.get(`${API}/events`, reqConfig),
    axios.get(`${API}/profile`, reqConfig),
  ]);

  const unauthorized = [eventsOutcome, profileOutcome].some(
    (o) => o.status === 'rejected' && o.reason?.response?.status === 401
  );
  if (unauthorized) {
    return { unauthorized: true };
  }

  if (eventsOutcome.status === 'rejected') {
    const err = eventsOutcome.reason;
    if (err?.code === 'ERR_CANCELED' || signal?.aborted) {
      return { aborted: true };
    }
    if (allowRetry && !err?.response) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (signal?.aborted) return { aborted: true };
      return runEventsFetch(false, signal, onCalendarReady);
    }
    throw err;
  }

  const safePolls = Array.isArray(eventsOutcome.value?.data)
    ? eventsOutcome.value.data.filter(
        (p) => p && p.poll && Array.isArray(p.poll.options)
      )
    : [];

  const safeProfile =
    profileOutcome.status === 'fulfilled' ? profileOutcome.value?.data || null : null;

  return {
    unauthorized: false,
    polls: safePolls,
    profile: safeProfile,
    calendarPromise,
  };
}

export default function Events() {
  const nav = useNavigate();
  const location = useLocation();
  const highlightId = new URLSearchParams(location.search).get('highlight');

  const [events, setEvents] = useState([]);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [closingId, setClosingId] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [editingEvent, setEditingEvent] = useState(null);
  const [flagTarget, setFlagTarget] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isFaculty = profile?.role === 'Faculty';
  const isAdmin = profile?.role === 'Admin';

  const fetchAllData = useCallback(
    (signal, onCalendarReady) => runEventsFetch(true, signal, onCalendarReady),
    []
  );

  const handleRetry = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await fetchAllData(undefined, (upcoming) => setUpcomingEvents(upcoming));
      if (result.aborted) return;
      if (result.unauthorized) {
        nav('/login');
        return;
      }
      setEvents(result.polls);
      setProfile(result.profile);
      setNowMs(Date.now());
      const calRes = await result.calendarPromise;
      if (calRes?.unauthorized) {
        nav('/login');
      }
    } catch (err) {
      if (err?.code !== 'ERR_CANCELED') {
        setError(getErrorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [fetchAllData, nav]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetchAllData(controller.signal, (upcoming) => {
      if (active) setUpcomingEvents(upcoming);
    })
      .then((result) => {
        if (!active || result?.aborted) return;
        if (result.unauthorized) {
          nav('/login');
          return;
        }
        setEvents(result.polls);
        setProfile(result.profile);
        setNowMs(Date.now());
        setError('');
        result.calendarPromise?.then((calRes) => {
          if (active && calRes?.unauthorized) {
            nav('/login');
          }
        });
      })
      .catch((err) => {
        if (active && err?.code !== 'ERR_CANCELED') {
          setError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const ticker = setInterval(() => {
      if (active) setNowMs(Date.now());
    }, 30000);

    return () => {
      active = false;
      controller.abort();
      clearInterval(ticker);
    };
  }, [fetchAllData, nav]);

  useEffect(() => {
    if (!loading && highlightId) {
      const el = document.getElementById(`event-poll-${highlightId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [loading, highlightId]);

  const vote = async (post, optionIndex) => {
    const statusInfo = getPollStatusDisplay(post.poll, nowMs);
    if (statusInfo.isClosed) {
      setError('Voting has ended for this poll.');
      return;
    }
    if (!profile) return;

    const previous = events;
    setError('');
    setActionMessage('');
    setEvents((list) =>
      list.map((item) =>
        item._id !== post._id
          ? item
          : {
              ...item,
              poll: {
                ...item.poll,
                options: item.poll.options.map((option, index) => {
                  const votes = (option.votes || []).filter(
                    (id) => String(id) !== String(profile._id)
                  );
                  if (index === optionIndex) votes.push(profile._id);
                  return { ...option, votes };
                }),
              },
            }
      )
    );
    try {
      const { data } = await axios.patch(
        `${API}/post/${post._id}/vote`,
        { optionIndex },
        { withCredentials: true, timeout: 15000 }
      );
      setEvents((list) =>
        list.map((item) =>
          item._id === post._id
            ? { ...item, poll: data.poll || { ...item.poll, options: data.options } }
            : item
        )
      );
    } catch (err) {
      setEvents(previous);
      setError(getErrorMessage(err));
      if (err?.response?.status === 403) {
        setNowMs(currentTimeMs());
      }
    }
  };

  const handleClosePoll = async (post) => {
    const hasEventDetails = Boolean(post.eventDetails?.eventStart || post.eventDate);
    const confirmText = hasEventDetails
      ? 'Close this poll now, add the leading option to the shared campus Calendar, and remove this poll from Events?'
      : 'Close and delete this poll now? Voting will end permanently.';
    if (!window.confirm(confirmText)) return;

    setClosingId(post._id);
    setError('');
    setActionMessage('');
    try {
      const { data } = await axios.patch(
        `${API}/post/${post._id}/close`,
        {},
        { withCredentials: true, timeout: 15000 }
      );
      setEvents((list) => list.filter((item) => item._id !== post._id));
      if (data?.calendarEvent) {
        setUpcomingEvents((prev) => {
          const exists = prev.some((ev) => String(ev._id) === String(data.calendarEvent._id));
          if (exists) return prev;
          return [...prev, data.calendarEvent].sort(
            (a, b) => new Date(a.eventStart).getTime() - new Date(b.eventStart).getTime()
          );
        });
        setActionMessage(`Winner: ${data.calendarEvent.title} – added to calendar`);
      } else {
        setActionMessage('Poll closed and deleted from Events.');
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setClosingId('');
    }
  };

  const handleDeletePoll = async (post) => {
    if (!window.confirm('Delete this poll permanently? This will also remove any linked calendar event.')) {
      return;
    }

    setDeletingId(post._id);
    setError('');
    setActionMessage('');
    try {
      await axios.delete(`${API}/post/${post._id}`, {
        withCredentials: true,
        timeout: 15000,
      });
      setEvents((list) => list.filter((item) => item._id !== post._id));
      setUpcomingEvents((list) =>
        list.filter(
          (ev) =>
            String(ev.pollPostId || '') !== String(post._id) &&
            String(ev._id || '') !== String(post.calendarEvent?._id || '')
        )
      );
      setActionMessage('Poll deleted.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDeletingId('');
    }
  };

  const handleDeleteEvent = async (ev) => {
    if (!window.confirm(`Delete event "${ev.title}" permanently?`)) return;

    setDeletingId(ev._id);
    setError('');
    setActionMessage('');
    try {
      await axios.delete(`${API}/api/events/${ev._id}`, {
        withCredentials: true,
        timeout: 15000,
      });
      setUpcomingEvents((list) => list.filter((item) => String(item._id) !== String(ev._id)));
      if (ev.pollPostId) {
        setEvents((list) => list.filter((p) => String(p._id) !== String(ev.pollPostId)));
      }
      setActionMessage('Event deleted.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="page-wrapper">
      <BottomNav />
      <main className="app-shell events-page">
        <header className="feed-header events-top-header">
          <div>
            <p className="eyebrow">Have your say</p>
            <h1>Events</h1>
            <p className="subtext">
              Vote on campus polls and follow upcoming public campus events.
            </p>
          </div>
          <Link to="/calendar" className="events-calendar-link">
            View calendar →
          </Link>
        </header>

        <section className="events-list">
          {error && (
            <div role="alert" className="events-error-banner">
              <p>{error}</p>
              <button type="button" className="events-retry-btn" onClick={handleRetry}>
                Retry
              </button>
            </div>
          )}

          {actionMessage && (
            <p className="events-success-banner" role="status">
              {actionMessage}
            </p>
          )}

          <div className="events-coming-up-section">
            <div className="events-section-row">
              <h2>Coming up</h2>
            </div>
            {!loading && upcomingEvents.length === 0 ? (
              <p className="events-empty-card">No upcoming events scheduled yet.</p>
            ) : (
              <div className="events-upcoming-list">
                {upcomingEvents.slice(0, 6).map((ev) => {
                  const ownerId = ev.pollCreatorId || ev.createdBy;
                  const canEdit = Boolean(
                    profile?._id && ownerId && String(ownerId) === String(profile._id)
                  );
                  const canDeleteEvent = Boolean(canEdit || isAdmin);
                  const isFacultyEvent =
                    ev.ownerRole === 'Faculty' ||
                    ev.createdByRole === 'Faculty' ||
                    ev.pollCreatorRole === 'Faculty';
                  return (
                    <article
                      key={ev._id}
                      className="events-upcoming-card"
                      onClick={() => nav(`/calendar?eventId=${ev._id}`)}
                    >
                      <div className="event-card-top">
                        <p className="events-upcoming-date">{formatLocalDate(ev.eventStart)}</p>
                        <div className="calendar-detail-actions">
                          {(ev.isUpdated || ev.updatedAt) && (
                            <span className="event-updated-pill">Updated</span>
                          )}
                          {ev.flagged && (
                            <span className="flag-badge" title={ev.flagReason}>
                              🚩 Flagged
                            </span>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              className="event-edit-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingEvent(ev);
                              }}
                            >
                              Edit
                            </button>
                          )}
                          {canDeleteEvent && (
                            <button
                              type="button"
                              className="event-delete-btn"
                              disabled={deletingId === ev._id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteEvent(ev);
                              }}
                            >
                              {deletingId === ev._id ? 'Deleting…' : 'Delete'}
                            </button>
                          )}
                          {isFaculty && !ev.flagged && !canEdit && !isFacultyEvent && (
                            <button
                              type="button"
                              className="event-edit-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFlagTarget({
                                  kind: 'event',
                                  id: ev._id,
                                  label: ev.title,
                                });
                              }}
                            >
                              🚩 Flag
                            </button>
                          )}
                        </div>
                      </div>
                      <h3 className="events-upcoming-title">{ev.title}</h3>
                      <p className="events-upcoming-meta">
                        <span>🕒 {formatLocalTime(ev.eventStart)}</span>
                        {ev.location && <span>📍 {ev.location}</span>}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          <h2 className="events-section-heading">Campus Polls</h2>
          {loading && <p className="no-posts-text">Loading event polls…</p>}
          {!loading && !error && !events.length && (
            <p className="no-posts-text">
              No polls yet. Create a poll from the Create (+) button in navigation.
            </p>
          )}

          {events.map((post) => {
            const pollOptions = Array.isArray(post.poll?.options) ? post.poll.options : [];
            const total = pollOptions.reduce(
              (sum, option) => sum + (option.votes?.length || 0),
              0
            );
            const selected = pollOptions.findIndex((option) =>
              (option.votes || []).some((id) => String(id) === String(profile?._id))
            );
            const voted = selected !== -1;
            const statusInfo = getPollStatusDisplay(post.poll, nowMs);
            const showResults = voted || statusInfo.isClosed;
            const eventStart = post.eventDetails?.eventStart || post.eventDate;
            const eventLoc = post.eventDetails?.eventLocation || post.location;
            const eventDesc = post.eventDetails?.eventDescription;
            const isCreator =
              profile?._id && post.authorId && String(post.authorId) === String(profile._id);
            const canDeletePoll = Boolean(isCreator || isAdmin);
            const isFacultyPoll = post.authorRole === 'Faculty';
            const hasNoDeadline = !post.poll?.deadline;
            const winnerText = post.poll?.winningOptionText;
            const avatarSrc =
              post.authorPhoto ||
              (post.hasAuthorPhoto && post.authorId
                ? `${API}/users/${post.authorId}/avatar`
                : '');
            const mediaUrls = Array.isArray(post.images)
              ? post.images
              : Array.from({ length: post.imageCount || 0 }, (_, idx) => `${API}/post/${post._id}/image/${idx}`);

            return (
              <article
                id={`event-poll-${post._id}`}
                className={`ig-post event-post ${
                  highlightId === String(post._id) ? 'event-post-highlighted' : ''
                }`}
                key={post._id}
              >
                <div
                  className="ig-post-header event-author"
                  onClick={() => post.authorId && nav(`/profile/${post.authorId}`)}
                >
                  {avatarSrc ? (
                    <img
                      src={avatarSrc}
                      alt=""
                      className="ig-avatar"
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <div className="ig-avatar ig-avatar-placeholder">
                      {(post.authorName || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="ig-header-text">
                    <p className="ig-username">{post.authorName || 'Campus user'}</p>
                    {eventLoc && <p className="ig-location">📍 {eventLoc}</p>}
                  </div>
                  <div className="calendar-detail-actions">
                    {post.flagged && (
                      <span className="flag-badge" title={post.flagReason}>
                        🚩 Flagged
                      </span>
                    )}
                    {isFaculty && !post.flagged && !isCreator && !isFacultyPoll && (
                      <button
                        type="button"
                        className="event-edit-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFlagTarget({
                            kind: 'poll',
                            id: post._id,
                            label: post.poll?.question || post.authorName || 'Event poll',
                          });
                        }}
                      >
                        🚩 Flag
                      </button>
                    )}
                  </div>
                </div>

                {!!mediaUrls.length && (
                  <div className="ig-image-scroll">
                    {mediaUrls.map((image, index) => (
                      <img
                        loading="lazy"
                        decoding="async"
                        key={index}
                        src={image}
                        alt="Event poll media"
                        className="ig-image"
                      />
                    ))}
                  </div>
                )}

                <div className="ig-post-body">
                  {post.caption && (
                    <p className="ig-caption">
                      <strong>{post.authorName}</strong> {post.caption}
                    </p>
                  )}

                  {eventStart && (
                    <div className="event-meta-pill-box">
                      <span>
                        📅 {formatLocalDate(eventStart)} at {formatLocalTime(eventStart)}
                      </span>
                      {eventLoc && <span>📍 {eventLoc}</span>}
                      {eventDesc && <p className="event-meta-desc">{eventDesc}</p>}
                    </div>
                  )}

                  <div className="wa-poll">
                    <div className="wa-poll-top-row">
                      <p className="wa-poll-question">{post.poll.question}</p>
                      <span
                        className={`poll-status-pill ${
                          statusInfo.isClosed
                            ? 'poll-status-pill--closed'
                            : 'poll-status-pill--open'
                        }`}
                      >
                        {statusInfo.label}
                      </span>
                    </div>

                    <div className="wa-poll-options">
                      {pollOptions.map((option, index) => {
                        const count = option.votes?.length || 0;
                        const percent = total ? Math.round((count / total) * 100) : 0;
                        const isSelected = selected === index;
                        return (
                          <button
                            type="button"
                            disabled={statusInfo.isClosed || isSelected}
                            className={`wa-poll-option ${
                              showResults ? 'wa-poll-voted' : ''
                            } ${isSelected ? 'wa-poll-selected' : ''} ${
                              statusInfo.isClosed ? 'wa-poll-disabled' : ''
                            }`}
                            key={index}
                            onClick={() => !statusInfo.isClosed && !isSelected && vote(post, index)}
                          >
                            {showResults && (
                              <span className="wa-poll-fill" style={{ width: `${percent}%` }} />
                            )}
                            <span className="wa-poll-option-content">
                              <span className="wa-poll-radio">
                                {isSelected && <span className="wa-poll-radio-dot" />}
                              </span>
                              <span className="wa-poll-option-text">{option.text}</span>
                              {showResults && (
                                <span className="wa-poll-percent">{percent}%</span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <p className="wa-poll-footer">
                      {total} vote{total === 1 ? '' : 's'}
                      {!statusInfo.isClosed && voted
                        ? ' · Tap another option to change your vote'
                        : !statusInfo.isClosed
                        ? ' · Vote for the events you want on campus'
                        : ' · Final results'}
                    </p>

                    {(winnerText || post.calendarEvent?.title) && (
                      <div className="poll-winner-banner">
                        <span>
                          Winner: <strong>{post.calendarEvent?.title || winnerText}</strong> – added to calendar ·{' '}
                          <Link
                            to={
                              post.calendarEvent?._id
                                ? `/calendar?eventId=${post.calendarEvent._id}`
                                : '/calendar'
                            }
                            className="events-inline-link"
                          >
                            View on calendar
                          </Link>
                        </span>
                        {(post.calendarEvent?.isUpdated || post.calendarEvent?.updatedAt) && (
                          <span className="event-updated-pill" style={{ marginLeft: 8 }}>
                            Updated
                          </span>
                        )}
                        {isCreator && post.calendarEvent?._id && (
                          <button
                            type="button"
                            className="event-edit-btn"
                            style={{ marginLeft: 8 }}
                            onClick={() => setEditingEvent(post.calendarEvent)}
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    )}

                    {((isCreator && hasNoDeadline && !statusInfo.isClosed) || canDeletePoll) && (
                      <div className="poll-creator-actions">
                        {isCreator && hasNoDeadline && !statusInfo.isClosed && (
                          <button
                            type="button"
                            className="poll-close-btn"
                            disabled={closingId === post._id || deletingId === post._id}
                            onClick={() => handleClosePoll(post)}
                          >
                            {closingId === post._id
                              ? 'Closing…'
                              : eventStart
                              ? 'Close poll & add winner to calendar'
                              : 'Close poll'}
                          </button>
                        )}
                        {canDeletePoll && (
                          <button
                            type="button"
                            className="poll-delete-btn"
                            disabled={deletingId === post._id || closingId === post._id}
                            onClick={() => handleDeletePoll(post)}
                          >
                            {deletingId === post._id ? 'Deleting…' : 'Delete poll'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {post.createdAt && (
                    <p className="ig-timestamp">{formatLocalDate(post.createdAt)}</p>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      </main>
      <EditEventModal
        event={editingEvent}
        onClose={() => setEditingEvent(null)}
        onSaved={async (resData) => {
          setEditingEvent(null);
          setActionMessage(resData?.changed ? 'Event updated.' : 'No changes made.');
          await handleRetry();
        }}
      />
      <FlagReasonModal
        target={flagTarget}
        onClose={() => setFlagTarget(null)}
        onFlagged={(target, reason) => {
          setFlagTarget(null);
          if (target.kind === 'poll') {
            setEvents((list) =>
              list.map((p) => (p._id === target.id ? { ...p, flagged: true, flagReason: reason } : p))
            );
            setActionMessage('Event poll flagged for admin review.');
          } else {
            setUpcomingEvents((list) =>
              list.map((ev) => (ev._id === target.id ? { ...ev, flagged: true, flagReason: reason } : ev))
            );
            setActionMessage('Event flagged for admin review.');
          }
        }}
      />
    </div>
  );
}
