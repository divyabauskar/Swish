import { API_BASE_URL } from '../config/api';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import axios from 'axios';
import BottomNav from '../components/BottomNav';
import EditEventModal from '../components/EditEventModal';
import FlagReasonModal from '../components/FlagReasonModal';
import { getErrorMessage } from '../utils/getErrorMessage';
import {
  formatLocalDate,
  formatLocalTime,
  toLocalDateKey,
} from '../utils/pollDeadline';
import '../components/Layout.css';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

async function runCalendarFetch(allowRetry = true) {
  try {
    const reqConfig = { withCredentials: true, timeout: 30000 };
    const [calRes, profRes] = await Promise.allSettled([
      axios.get(`${API_BASE_URL}/calendar`, reqConfig),
      axios.get(`${API_BASE_URL}/profile`, reqConfig),
    ]);
    if (
      calRes.status === 'rejected' &&
      calRes.reason?.response?.status === 401
    ) {
      return { unauthorized: true };
    }
    if (calRes.status === 'rejected') {
      throw calRes.reason;
    }
    const data = calRes.value?.data;
    return {
      unauthorized: false,
      events: Array.isArray(data?.events) ? data.events : [],
      upcoming: Array.isArray(data?.upcoming) ? data.upcoming : [],
      profile: profRes.status === 'fulfilled' ? profRes.value?.data || null : null,
    };
  } catch (err) {
    if (allowRetry && !err?.response) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return runCalendarFetch(false);
    }
    throw err;
  }
}

export default function Calendar() {
  const nav = useNavigate();
  const location = useLocation();
  const targetEventId = new URLSearchParams(location.search).get('eventId');

  const [events, setEvents] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [editingEvent, setEditingEvent] = useState(null);
  const [flagTarget, setFlagTarget] = useState(null);
  const isFaculty = profile?.role === 'Faculty';
  const isAdmin = profile?.role === 'Admin';

  const [viewMonth, setViewMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDayKey, setSelectedDayKey] = useState(() => toLocalDateKey(new Date()));
  const [selectedEvent, setSelectedEvent] = useState(null);

  const fetchCalendar = useCallback(() => runCalendarFetch(true), []);

  const focusEventInCalendar = useCallback((ev) => {
    if (!ev?.eventStart) return;
    const d = new Date(ev.eventStart);
    if (!Number.isNaN(d.getTime())) {
      setViewMonth(new Date(d.getFullYear(), d.getMonth(), 1));
      setSelectedDayKey(toLocalDateKey(d));
    }
    setSelectedEvent(ev);
  }, []);

  const handleRetry = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchCalendar();
      if (data.unauthorized) {
        nav('/login');
        return;
      }
      setEvents(data.events);
      setUpcoming(data.upcoming);
      setProfile(data.profile);
    } catch (err) {
      if (err?.response?.status === 401) {
        nav('/login');
        return;
      }
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [fetchCalendar, nav]);

  useEffect(() => {
    let active = true;
    fetchCalendar()
      .then((data) => {
        if (!active) return;
        if (data.unauthorized) {
          nav('/login');
          return;
        }
        setEvents(data.events);
        setUpcoming(data.upcoming);
        setProfile(data.profile);
        setError('');
        if (targetEventId) {
          const found = data.events.find((ev) => String(ev._id) === String(targetEventId));
          if (found) focusEventInCalendar(found);
        }
      })
      .catch((err) => {
        if (!active) return;
        if (err?.response?.status === 401) {
          nav('/login');
          return;
        }
        setError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [fetchCalendar, nav, targetEventId, focusEventInCalendar]);

  const eventsByDay = useMemo(() => {
    const map = new Map();
    for (const ev of events) {
      const key = toLocalDateKey(ev.eventStart);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(ev);
    }
    return map;
  }, [events]);

  const monthCells = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ empty: true, key: `empty-${i}` });
    }
    for (let day = 1; day <= totalDays; day += 1) {
      const cellDate = new Date(year, month, day);
      const dayKey = toLocalDateKey(cellDate);
      cells.push({
        empty: false,
        day,
        dayKey,
        dayEvents: eventsByDay.get(dayKey) || [],
      });
    }
    return cells;
  }, [viewMonth, eventsByDay]);

  const selectedDayEvents = useMemo(
    () => eventsByDay.get(selectedDayKey) || [],
    [eventsByDay, selectedDayKey]
  );

  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);

  const goPrevMonth = () => {
    setViewMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
    setSelectedEvent(null);
  };

  const goNextMonth = () => {
    setViewMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
    setSelectedEvent(null);
  };

  const goToday = () => {
    const now = new Date();
    setViewMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedDayKey(toLocalDateKey(now));
    setSelectedEvent(null);
  };

  const monthTitle = viewMonth.toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  const renderSourceLink = (ev) => {
    if (ev.pollPostId && !ev.pollDeleted) {
      return (
        <Link to={`/events?highlight=${ev.pollPostId}`} className="events-inline-link">
          View original poll →
        </Link>
      );
    }
    if (ev.sourceType === 'poll') {
      return (
        <span className="calendar-detail-desc">
          From campus poll{ev.pollQuestion ? `: “${ev.pollQuestion}”` : ''}
        </span>
      );
    }
    return null;
  };

  const isEventOwner = useCallback(
    (ev) => {
      const ownerId = ev?.pollCreatorId || ev?.createdBy;
      return Boolean(profile?._id && ownerId && String(ownerId) === String(profile._id));
    },
    [profile]
  );

  const handleEventSaved = async (resData) => {
    setEditingEvent(null);
    setStatusMsg(resData?.changed ? 'Event updated.' : 'No changes made.');
    const refreshed = await fetchCalendar();
    if (!refreshed.unauthorized) {
      setEvents(refreshed.events);
      setUpcoming(refreshed.upcoming);
      setProfile(refreshed.profile);
      const updatedEv =
        refreshed.events.find((e) => String(e._id) === String(resData?.event?._id)) ||
        resData?.event;
      if (updatedEv) focusEventInCalendar(updatedEv);
    }
  };

  const handleDeleteEvent = async (ev) => {
    if (!ev?._id) return;
    if (!window.confirm(`Delete event "${ev.title}" permanently?`)) return;

    setDeletingId(ev._id);
    setError('');
    setStatusMsg('');
    try {
      await axios.delete(`${API_BASE_URL}/api/events/${ev._id}`, {
        withCredentials: true,
        timeout: 15000,
      });
      setEvents((prev) => prev.filter((item) => String(item._id) !== String(ev._id)));
      setUpcoming((prev) => prev.filter((item) => String(item._id) !== String(ev._id)));
      setSelectedEvent((prev) => (prev && String(prev._id) === String(ev._id) ? null : prev));
      setStatusMsg('Event deleted.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="page-wrapper">
      <BottomNav />
      <main className="app-shell calendar-page">
        <header className="feed-header events-top-header">
          <div>
            <p className="eyebrow">Shared campus schedule</p>
            <h1>Calendar</h1>
            <p className="subtext">Public campus events for all students.</p>
          </div>
          <Link to="/events" className="events-calendar-link">
            ← Back to Events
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

          {statusMsg && (
            <p className="events-success-banner" role="status">
              {statusMsg}
            </p>
          )}

          {loading ? (
            <p className="no-posts-text">Loading campus calendar…</p>
          ) : (
            <>
              <div className="calendar-card">
                <div className="calendar-toolbar">
                  <button
                    type="button"
                    className="calendar-nav-btn"
                    onClick={goPrevMonth}
                    aria-label="Previous month"
                  >
                    ‹ Prev
                  </button>
                  <div className="calendar-month-label">
                    <h2>{monthTitle}</h2>
                    <button type="button" className="calendar-today-btn" onClick={goToday}>
                      Today
                    </button>
                  </div>
                  <button
                    type="button"
                    className="calendar-nav-btn"
                    onClick={goNextMonth}
                    aria-label="Next month"
                  >
                    Next ›
                  </button>
                </div>

                <div className="calendar-weekdays">
                  {WEEKDAYS.map((day) => (
                    <span key={day}>{day}</span>
                  ))}
                </div>

                <div className="calendar-grid">
                  {monthCells.map((cell) => {
                    if (cell.empty) {
                      return <div key={cell.key} className="calendar-cell calendar-cell--empty" />;
                    }
                    const isToday = cell.dayKey === todayKey;
                    const isSelected = cell.dayKey === selectedDayKey;
                    const hasEvents = cell.dayEvents.length > 0;
                    return (
                      <button
                        type="button"
                        key={cell.dayKey}
                        className={`calendar-cell ${isToday ? 'calendar-cell--today' : ''} ${isSelected ? 'calendar-cell--selected' : ''
                          }`}
                        onClick={() => {
                          setSelectedDayKey(cell.dayKey);
                          setSelectedEvent(cell.dayEvents[0] || null);
                        }}
                      >
                        <span className="calendar-cell-num">{cell.day}</span>
                        {hasEvents && <span className="calendar-dot" aria-label="Has events" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedDayEvents.length > 0 && (
                <div className="calendar-day-section">
                  <h2 className="events-section-heading">
                    Events on {formatLocalDate(selectedDayEvents[0].eventStart)}
                  </h2>
                  <div className="events-upcoming-list">
                    {selectedDayEvents.map((ev) => (
                      <article
                        key={ev._id}
                        className={`events-upcoming-card ${selectedEvent?._id === ev._id ? 'calendar-card-active' : ''
                          }`}
                        onClick={() => setSelectedEvent(ev)}
                      >
                        <div className="event-card-top">
                          <h3 className="events-upcoming-title">{ev.title}</h3>
                          <div className="calendar-detail-actions">
                            {(ev.isUpdated || ev.updatedAt) && (
                              <span className="event-updated-pill">Updated</span>
                            )}
                            {(isEventOwner(ev) || isAdmin) && (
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
                          </div>
                        </div>
                        <p className="events-upcoming-meta">
                          <span>
                            🕒 {formatLocalTime(ev.eventStart)}
                            {ev.eventEnd ? ` – ${formatLocalTime(ev.eventEnd)}` : ''}
                          </span>
                          {ev.location && <span>📍 {ev.location}</span>}
                        </p>
                      </article>
                    ))}
                  </div>
                </div>
              )}

              {selectedEvent && (
                <article className="calendar-detail-card">
                  <div className="calendar-detail-head">
                    <div className="calendar-detail-actions">
                      <span className="poll-status-pill poll-status-pill--open">
                        {selectedEvent.sourceType === 'poll' ? 'Poll winner' : 'Campus event'}
                      </span>
                      {(selectedEvent.isUpdated || selectedEvent.updatedAt) && (
                        <span className="event-updated-pill">Updated</span>
                      )}
                      {selectedEvent.flagged && (
                        <span className="flag-badge" title={selectedEvent.flagReason}>
                          🚩 Flagged
                        </span>
                      )}
                    </div>
                    <div className="calendar-detail-actions">
                      {isEventOwner(selectedEvent) && (
                        <button
                          type="button"
                          className="event-edit-btn"
                          onClick={() => setEditingEvent(selectedEvent)}
                        >
                          Edit
                        </button>
                      )}
                      {(isEventOwner(selectedEvent) || isAdmin) && (
                        <button
                          type="button"
                          className="event-delete-btn"
                          disabled={deletingId === selectedEvent._id}
                          onClick={() => handleDeleteEvent(selectedEvent)}
                        >
                          {deletingId === selectedEvent._id ? 'Deleting…' : 'Delete'}
                        </button>
                      )}
                      {isFaculty &&
                        !selectedEvent.flagged &&
                        !isEventOwner(selectedEvent) &&
                        selectedEvent.ownerRole !== 'Faculty' &&
                        selectedEvent.createdByRole !== 'Faculty' &&
                        selectedEvent.pollCreatorRole !== 'Faculty' && (
                        <button
                          type="button"
                          className="event-edit-btn"
                          onClick={() =>
                            setFlagTarget({
                              kind: 'event',
                              id: selectedEvent._id,
                              label: selectedEvent.title,
                            })
                          }
                        >
                          🚩 Flag
                        </button>
                      )}
                      <button
                        type="button"
                        className="calendar-close-detail"
                        onClick={() => setSelectedEvent(null)}
                        aria-label="Close event details"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                  <h3>{selectedEvent.title}</h3>
                  <p className="calendar-detail-meta">
                    📅 {formatLocalDate(selectedEvent.eventStart)} · 🕒{' '}
                    {formatLocalTime(selectedEvent.eventStart)}
                    {selectedEvent.eventEnd ? ` – ${formatLocalTime(selectedEvent.eventEnd)}` : ''}
                  </p>
                  {selectedEvent.location && (
                    <p className="calendar-detail-meta">📍 {selectedEvent.location}</p>
                  )}
                  {selectedEvent.description && (
                    <p className="calendar-detail-desc">{selectedEvent.description}</p>
                  )}
                  {renderSourceLink(selectedEvent)}
                </article>
              )}

              <div className="events-coming-up-section">
                <h2 className="events-section-heading">Upcoming Events</h2>
                {upcoming.length === 0 ? (
                  <p className="events-empty-card">
                    No upcoming campus events yet.
                  </p>
                ) : (
                  <div className="events-upcoming-list">
                    {upcoming.map((ev) => (
                      <article
                        key={ev._id}
                        className="events-upcoming-card"
                        onClick={() => {
                          setSelectedDayKey(toLocalDateKey(ev.eventStart));
                          setSelectedEvent(ev);
                        }}
                      >
                        <div className="event-card-top">
                          <p className="events-upcoming-date">{formatLocalDate(ev.eventStart)}</p>
                          <div className="calendar-detail-actions">
                            {(ev.isUpdated || ev.updatedAt) && (
                              <span className="event-updated-pill">Updated</span>
                            )}
                            {(isEventOwner(ev) || isAdmin) && (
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
                          </div>
                        </div>
                        <h3 className="events-upcoming-title">{ev.title}</h3>
                        <p className="events-upcoming-meta">
                          <span>🕒 {formatLocalTime(ev.eventStart)}</span>
                          {ev.location && <span>📍 {ev.location}</span>}
                        </p>
                        {(() => {
                          const src = renderSourceLink(ev);
                          return src ? <div className="calendar-item-footer">{src}</div> : null;
                        })()}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </main>
      <EditEventModal
        event={editingEvent}
        onClose={() => setEditingEvent(null)}
        onSaved={handleEventSaved}
      />
      <FlagReasonModal
        target={flagTarget}
        onClose={() => setFlagTarget(null)}
        onFlagged={(target, reason) => {
          setFlagTarget(null);
          const patchFlag = (ev) =>
            String(ev._id) === String(target.id)
              ? { ...ev, flagged: true, flagReason: reason }
              : ev;
          setEvents((prev) => prev.map(patchFlag));
          setUpcoming((prev) => prev.map(patchFlag));
          setSelectedEvent((prev) => (prev ? patchFlag(prev) : prev));
          setStatusMsg('Event flagged for admin review.');
        }}
      />
    </div>
  );
}
