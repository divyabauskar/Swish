import { API_BASE_URL } from '../config/api';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import EditEventModal from '../components/EditEventModal';
import FlagReasonModal from '../components/FlagReasonModal';
import PollCard from '../components/ui/PollCard';
import {
  Badge,
  EmptyState,
  LoadingState,
  PageHeader,
} from '../components/ui/Primitives';
import { getErrorMessage } from '../utils/getErrorMessage';
import {
  formatLocalDate,
  formatLocalTime,
  getPollStatusDisplay,
} from '../utils/pollDeadline';
import './MyPosts.css';
import '../components/Layout.css';
import './Events.css';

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

  const activePollCount = useMemo(
    () => events.filter((p) => !getPollStatusDisplay(p.poll, nowMs).isClosed).length,
    [events, nowMs]
  );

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
    if (
      !window.confirm(
        'Delete this poll permanently? This will also remove any linked calendar event.'
      )
    ) {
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
    <AppLayout profile={profile}>
      <PageHeader
        title="Event Polls"
        subtitle="Campus event poll posts from APSIT student councils and clubs. Vote on themes, workshop tracks, and session preferences."
        rightContent={
          <>
            {activePollCount > 0 && (
              <Badge variant="soft-red" dot>
                {activePollCount} {activePollCount === 1 ? 'poll' : 'polls'} with new activity
              </Badge>
            )}
            <Link to="/calendar" className="ev-calendar-btn">
              View calendar →
            </Link>
          </>
        }
      />

      <div className="ev-stack">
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

        {loading && <LoadingState message="Loading event polls…" />}

        {!loading && !error && !events.length && (
          <EmptyState
            title="No active event polls"
            description="Create an event poll from Create post in the sidebar to gather votes from APSIT students."
            action={
              <Link to="/create" className="sw-btn-primary">
                Create event poll
              </Link>
            }
          />
        )}

        {!loading && events.length > 0 && (
          <div className="ev-polls-list">
            {events.map((post) => (
              <PollCard
                key={post._id}
                post={post}
                profile={profile}
                nowMs={nowMs}
                isHighlighted={highlightId === String(post._id)}
                closingId={closingId}
                deletingId={deletingId}
                onVote={vote}
                onClosePoll={handleClosePoll}
                onDeletePoll={handleDeletePoll}
                onEditEvent={setEditingEvent}
                onFlagPoll={(p) =>
                  setFlagTarget({
                    kind: 'poll',
                    id: p._id,
                    label: p.poll?.question || p.authorName || 'Event poll',
                  })
                }
                onNavigateProfile={(id) => nav(`/profile/${id}`)}
              />
            ))}
          </div>
        )}

        <section className="ev-upcoming-section" aria-label="Upcoming Campus Events">
          <div className="ev-section-header">
            <h2 className="ev-section-title">Upcoming Campus Events</h2>
            <Link to="/calendar" className="ev-calendar-btn">
              Full campus calendar →
            </Link>
          </div>

          {!loading && upcomingEvents.length === 0 ? (
            <EmptyState
              title="No upcoming events scheduled"
              description="Winning event polls and faculty-scheduled sessions appear here and on the shared calendar."
            />
          ) : (
            <div className="ev-upcoming-grid">
              {upcomingEvents.slice(0, 6).map((ev) => {
                const ownerId = ev.pollCreatorId || ev.createdBy;
                const canEdit = Boolean(
                  profile?._id && ownerId && String(ownerId) === String(profile._id)
                );
                const canDeleteEvent = Boolean(canEdit || isAdmin);

                return (
                  <article
                    key={ev._id}
                    className="ev-upcoming-card"
                    onClick={() => nav(`/calendar?eventId=${ev._id}`)}
                  >
                    <div className="event-card-top">
                      <p className="ev-upcoming-date">{formatLocalDate(ev.eventStart)}</p>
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
                        {isAdmin && !ev.flagged && !canEdit && (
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
                    <h3 className="ev-upcoming-title">{ev.title}</h3>
                    <p className="ev-upcoming-meta">
                      <span>🕒 {formatLocalTime(ev.eventStart)}</span>
                      {ev.location && <span>📍 {ev.location}</span>}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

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
              list.map((p) =>
                p._id === target.id ? { ...p, flagged: true, flagReason: reason } : p
              )
            );
            setActionMessage('Event poll flagged for admin review.');
          } else {
            setUpcomingEvents((list) =>
              list.map((ev) =>
                ev._id === target.id ? { ...ev, flagged: true, flagReason: reason } : ev
              )
            );
            setActionMessage('Event flagged for admin review.');
          }
        }}
      />
    </AppLayout>
  );
}
