import { API_BASE_URL } from '../config/api';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import NotificationModal from './NotificationModal';
import './Layout.css';

let unreadCache = { value: 0, cachedAt: 0, pending: null };

function Navbar() {
  const nav = useNavigate();
  const [showNotifs, setShowNotifs] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const fetchUnreadCount = async () => {
    try {
      if (Date.now() - unreadCache.cachedAt < 30000) {
        setUnreadCount(unreadCache.value);
        return;
      }
      if (!unreadCache.pending) {
        unreadCache.pending = axios.get(`${API_BASE_URL}/notifications`, { withCredentials: true })
          .then((res) => {
            unreadCache.value = (res.data || []).filter((n) => n.status === 'pending' || n.status === 'unread').length;
            unreadCache.cachedAt = Date.now();
            return unreadCache.value;
          })
          .finally(() => { unreadCache.pending = null; });
      }
      setUnreadCount(await unreadCache.pending);
    } catch {
      // Ignored if not logged in
    }
  };

  useEffect(() => {
    fetchUnreadCount();
    const interval = setInterval(fetchUnreadCount, 60000);
    const handleRefresh = () => {
      unreadCache.cachedAt = 0;
      fetchUnreadCount();
    };
    window.addEventListener('swish:notifications-refresh', handleRefresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('swish:notifications-refresh', handleRefresh);
    };
  }, []);

  return (
    <>
      <header className="navbar">
        <div className="navbar-logo" onClick={() => nav('/')}>
          <span className="logo-mark">S</span>
          <span className="logo-word">swish<span className="logo-dot">.</span></span>
        </div>

        <div className="navbar-icons">
          <button className="icon-btn" aria-label="Search" onClick={() => nav('/search')}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>

          <button className="icon-btn" aria-label="Chat" onClick={() => nav('/campus-connect')}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
          </button>

          <button className="icon-btn" aria-label="Anonymous confessions" title="Anonymous confessions" onClick={() => nav('/confessions')}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 11.5a8.5 8.5 0 0 1-12.7 7.4L3 20l1.1-4.1A8.5 8.5 0 1 1 20 11.5Z" />
              <path d="M8 10h.01M12 10h.01M16 10h.01" />
            </svg>
          </button>
          
          <button
            className="icon-btn"
            aria-label="Notifications"
            onClick={() => setShowNotifs(!showNotifs)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {unreadCount > 0 && <span className="notif-dot"></span>}
          </button>
        </div>
      </header>

      <NotificationModal
        isOpen={showNotifs}
        onClose={() => {
          setShowNotifs(false);
          fetchUnreadCount();
        }}
        onCountUpdate={(cnt) => setUnreadCount(cnt)}
      />
    </>
  );
}

export default Navbar;
