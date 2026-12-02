import { API_BASE_URL } from '../config/api';
import { NavLink, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import axios from 'axios';
import './Layout.css';

let eventsCache = { value: null, cachedAt: 0, pending: null };

function BottomNav() {
  let nav = useNavigate();
  const [hasNewEvents, setHasNewEvents] = useState(false);

  useEffect(() => {
    let active = true;
    const checkEvents = async () => {
      try {
        if (Date.now() - eventsCache.cachedAt > 45000) {
          if (!eventsCache.pending) {
            eventsCache.pending = axios.get(`${API_BASE_URL}/events`, { params: { summary: '1' }, withCredentials: true })
              .then(({ data }) => {
                let lastSeen = Number(localStorage.getItem('swish_events_last_seen_at'));
                if (!lastSeen) {
                  lastSeen = Date.now();
                  localStorage.setItem('swish_events_last_seen_at', String(lastSeen));
                }
                eventsCache.value = (data || []).some((post) => new Date(post.createdAt).getTime() > lastSeen);
                eventsCache.cachedAt = Date.now();
                return eventsCache.value;
              })
              .finally(() => { eventsCache.pending = null; });
          }
          await eventsCache.pending;
        }
        if (active) setHasNewEvents(Boolean(eventsCache.value));
      } catch { /* no event indicator while signed out */ }
    };
    checkEvents();
    const timer = setInterval(checkEvents, 60000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  const markEventsSeen = () => {
    localStorage.setItem('swish_events_last_seen_at', String(Date.now()));
    eventsCache.value = false;
    eventsCache.cachedAt = Date.now();
    setHasNewEvents(false);
  };

  return (
    <nav className="bottom-nav">
      <div className="sidebar-logo" onClick={() => nav('/')}>
        <span className="logo-mark">S</span>
        <span className="logo-word">swish<span className="logo-dot">.</span></span>
      </div>

      <NavLink to="/home" className="nav-item">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <polyline points="9 22 9 12 15 12 15 22" />
        </svg>
        <span>Home</span>
      </NavLink>

      <NavLink to="/explore" className="nav-item">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
        </svg>
        <span>Explore</span>
      </NavLink>

      <NavLink to="/create" className="nav-item nav-create">
        <span className="create-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </span>
        <span>Create</span>
      </NavLink>

      <NavLink to="/events" className="nav-item" onClick={markEventsSeen}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
        <span className="nav-label-with-dot">Events{hasNewEvents && <i className="event-new-dot" aria-label="New event polls" />}</span>
      </NavLink>

      <NavLink to="/calendar" className="nav-item">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
          <circle cx="12" cy="15" r="1.5" fill="currentColor" />
        </svg>
        <span>Calendar</span>
      </NavLink>

      <NavLink to="/profile" className="nav-item">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
        <span>Profile</span>
      </NavLink>
      <NavLink to="/settings" className="nav-item">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.8 1.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.2h-2.6v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1-1.8-1.8.1-.1A1.7 1.7 0 0 0 8 15a1.7 1.7 0 0 0-1.5-1H6.3v-2.6h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 1.8-1.8.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5v-.2H15v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 1.8 1.8-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.2V14h-.2a1.7 1.7 0 0 0-1.5 1z"/></svg>
        <span>Settings</span>
      </NavLink>
    </nav>
  );
}

export default BottomNav;
