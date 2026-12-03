import { useEffect, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { API_BASE_URL } from '../config/api';
import NotificationModal from './NotificationModal';
import { UserAvatar } from './ui/Primitives';
import { useTheme } from '../contexts/ThemeContext';
import {
  BellIcon,
  CalendarIcon,
  ChatIcon,
  CompassIcon,
  ConfessionsIcon,
  CreatePostIcon,
  EventsIcon,
  HomeIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  UserIcon,
} from './ui/Icons';
import './AppLayout.css';

let profileCache = { data: null, cachedAt: 0, pending: null };
let eventsCache = { value: null, cachedAt: 0, pending: null };
let unreadNotifsCache = { value: 0, cachedAt: 0, pending: null };

function formatAcademicMeta(profile) {
  if (!profile) return 'APSIT Member';
  const parts = [];
  if (profile.year && profile.role === 'Student') {
    const yearMap = { '1': 'FE', '2': 'SE', '3': 'TE', '4': 'BE' };
    parts.push(yearMap[String(profile.year)] || `Year ${profile.year}`);
  }
  if (profile.department) {
    parts.push(profile.department);
  }
  if (parts.length === 0 && profile.role) {
    parts.push(profile.role);
  }
  return parts.join(' · ') || 'APSIT';
}

export default function AppLayout({
  children,
  rightSidebar = null,
  profile: externalProfile = null,
  variant = 'default', // 'default' | 'full'
  pageClassName = '',
  onRootClick,
}) {
  const nav = useNavigate();
  const [cachedProfile, setCachedProfile] = useState(() => profileCache.data);
  const [hasNewEvents, setHasNewEvents] = useState(Boolean(eventsCache.value));
  const [unreadCount, setUnreadCount] = useState(unreadNotifsCache.value || 0);
  const [showNotifs, setShowNotifs] = useState(false);
  const { theme, toggleTheme } = useTheme();

  const activeProfile = externalProfile || cachedProfile;

  useEffect(() => {
    if (externalProfile) {
      profileCache.data = externalProfile;
      profileCache.cachedAt = Date.now();
    }
  }, [externalProfile]);

  useEffect(() => {
    let active = true;
    const loadProfile = async () => {
      if (externalProfile) return;
      if (profileCache.data && Date.now() - profileCache.cachedAt < 60000) {
        if (active) setCachedProfile(profileCache.data);
        return;
      }
      try {
        if (!profileCache.pending) {
          profileCache.pending = axios
            .get(`${API_BASE_URL}/profile`, { withCredentials: true })
            .then((res) => {
              profileCache.data = res.data;
              profileCache.cachedAt = Date.now();
              return res.data;
            })
            .finally(() => {
              profileCache.pending = null;
            });
        }
        const data = await profileCache.pending;
        if (active) setCachedProfile(data);
      } catch {
        // Handled by individual pages
      }
    };

    const loadNotifs = async () => {
      try {
        if (Date.now() - unreadNotifsCache.cachedAt < 30000) {
          if (active) setUnreadCount(unreadNotifsCache.value);
          return;
        }
        if (!unreadNotifsCache.pending) {
          unreadNotifsCache.pending = axios
            .get(`${API_BASE_URL}/notifications`, { withCredentials: true })
            .then((res) => {
              unreadNotifsCache.value = (res.data || []).filter(
                (n) => n.status === 'pending' || n.status === 'unread'
              ).length;
              unreadNotifsCache.cachedAt = Date.now();
              return unreadNotifsCache.value;
            })
            .finally(() => {
              unreadNotifsCache.pending = null;
            });
        }
        const count = await unreadNotifsCache.pending;
        if (active) setUnreadCount(count);
      } catch {
        // Ignored when signed out
      }
    };

    const checkEvents = async () => {
      try {
        if (Date.now() - eventsCache.cachedAt > 45000) {
          if (!eventsCache.pending) {
            eventsCache.pending = axios
              .get(`${API_BASE_URL}/events`, { params: { summary: '1' }, withCredentials: true })
              .then(({ data }) => {
                let lastSeen = Number(localStorage.getItem('swish_events_last_seen_at'));
                if (!lastSeen) {
                  lastSeen = Date.now();
                  localStorage.setItem('swish_events_last_seen_at', String(lastSeen));
                }
                eventsCache.value = (data || []).some(
                  (post) => new Date(post.createdAt).getTime() > lastSeen
                );
                eventsCache.cachedAt = Date.now();
                return eventsCache.value;
              })
              .finally(() => {
                eventsCache.pending = null;
              });
          }
          await eventsCache.pending;
        }
        if (active) setHasNewEvents(Boolean(eventsCache.value));
      } catch {
        // Ignored when signed out
      }
    };

    loadProfile();
    loadNotifs();
    checkEvents();

    const interval = setInterval(() => {
      loadNotifs();
      checkEvents();
    }, 60000);

    const handleNotifRefresh = () => {
      unreadNotifsCache.cachedAt = 0;
      loadNotifs();
    };
    window.addEventListener('swish:notifications-refresh', handleNotifRefresh);

    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('swish:notifications-refresh', handleNotifRefresh);
    };
  }, [externalProfile]);

  const markEventsSeen = () => {
    localStorage.setItem('swish_events_last_seen_at', String(Date.now()));
    eventsCache.value = false;
    eventsCache.cachedAt = Date.now();
    setHasNewEvents(false);
  };

  const navItems = [
    { to: '/home', label: 'Home', icon: <HomeIcon size={18} /> },
    { to: '/campus-connect', label: 'Campus Connect', icon: <ChatIcon size={18} /> },
    {
      to: '/events',
      label: 'Events',
      icon: <EventsIcon size={18} />,
      hasDot: hasNewEvents,
      onClick: markEventsSeen,
    },
    { to: '/profile', label: 'Profile', icon: <UserIcon size={18} /> },
    { to: '/settings', label: 'Settings', icon: <SettingsIcon size={18} /> },
  ];

  const isAdmin = activeProfile?.role === 'Admin';
  const nextThemeLabel = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  const themeToggle = (compact = false) => (
    <button
      type="button"
      className={`sw-theme-toggle${compact ? ' sw-theme-toggle--compact' : ''}`}
      onClick={toggleTheme}
      aria-label={nextThemeLabel}
      aria-pressed={theme === 'dark'}
      title={nextThemeLabel}
    >
      <span aria-hidden="true">{theme === 'dark' ? '☼' : '◐'}</span>
      {!compact && <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>}
    </button>
  );

  return (
    <div className={`sw-shell ${pageClassName}`.trim()} onClick={onRootClick}>
      {/* Desktop / Tablet Sidebar */}
      <aside className="sw-sidebar" aria-label="Main navigation">
        <div className="sw-sidebar-brand" onClick={() => nav('/home')}>
          <div className="sw-sidebar-brand-top">
            <span className="sw-brand-word">Swish</span>
            <span className="sw-brand-pill">APSIT</span>
          </div>
          <p className="sw-sidebar-subtitle">A.P. Shah Institute of Technology</p>
        </div>

        <nav className="sw-sidebar-nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={item.onClick}
              className={({ isActive }) => `sw-sidebar-link ${isActive ? 'active' : ''}`}
            >
              <span className="sw-sidebar-link-left">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.hasDot && <span className="sw-nav-dot" aria-label="New event polls" />}
            </NavLink>
          ))}
        </nav>

        <NavLink to="/create" className="sw-sidebar-create-btn">
          <CreatePostIcon size={16} />
          <span>Create post</span>
        </NavLink>

        <div className="sw-sidebar-bottom">
          {isAdmin && (
            <div className="sw-sidebar-role-links">
              <NavLink to="/admin-dashboard" className="sw-role-chip">
                <ShieldIcon size={13} />
                <span>Admin</span>
              </NavLink>
              <NavLink to="/admin-posts" className="sw-role-chip">
                <span>All Posts</span>
              </NavLink>
            </div>
          )}

          <div className="sw-sidebar-utilities" aria-label="Quick tools">
            <NavLink
              to="/search"
              className={({ isActive }) => `sw-util-btn ${isActive ? 'active' : ''}`}
              title="Search Campus"
              aria-label="Search Campus"
            >
              <SearchIcon size={17} />
            </NavLink>
            <NavLink
              to="/explore"
              className={({ isActive }) => `sw-util-btn ${isActive ? 'active' : ''}`}
              title="Explore Trending"
              aria-label="Explore Trending"
            >
              <CompassIcon size={17} />
            </NavLink>
            <NavLink
              to="/calendar"
              className={({ isActive }) => `sw-util-btn ${isActive ? 'active' : ''}`}
              title="Campus Calendar"
              aria-label="Campus Calendar"
            >
              <CalendarIcon size={17} />
            </NavLink>
            <NavLink
              to="/confessions"
              className={({ isActive }) => `sw-util-btn ${isActive ? 'active' : ''}`}
              title="Campus Confessions"
              aria-label="Campus Confessions"
            >
              <ConfessionsIcon size={17} />
            </NavLink>
            <button
              type="button"
              className="sw-util-btn"
              title="Notifications"
              aria-label="Notifications"
              onClick={() => setShowNotifs(true)}
            >
              <BellIcon size={17} />
              {unreadCount > 0 && <span className="sw-notif-dot" />}
            </button>
          </div>

          {themeToggle()}

          <NavLink to="/profile" className="sw-sidebar-user">
            <UserAvatar
              src={activeProfile?.profilePhoto}
              name={activeProfile?.fullname || 'APSIT Member'}
              size="sm"
            />
            <div className="sw-sidebar-user-copy">
              <p className="sw-sidebar-user-name">
                {activeProfile?.fullname || 'Campus Member'}
              </p>
              <p className="sw-sidebar-user-meta">{formatAcademicMeta(activeProfile)}</p>
            </div>
          </NavLink>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="sw-main-wrap">
        {/* Mobile Header */}
        <header className="sw-mobile-header">
          <div className="sw-mobile-brand" onClick={() => nav('/home')}>
            <span className="sw-brand-word">Swish</span>
            <span className="sw-brand-pill">APSIT</span>
          </div>
          <div className="sw-mobile-actions">
            {themeToggle(true)}
            <NavLink to="/search" className="sw-util-btn" aria-label="Search">
              <SearchIcon size={18} />
            </NavLink>
            <NavLink to="/explore" className="sw-util-btn" aria-label="Explore">
              <CompassIcon size={18} />
            </NavLink>
            <NavLink to="/calendar" className="sw-util-btn" aria-label="Calendar">
              <CalendarIcon size={18} />
            </NavLink>
            <NavLink to="/confessions" className="sw-util-btn" aria-label="Confessions">
              <ConfessionsIcon size={18} />
            </NavLink>
            <button
              type="button"
              className="sw-util-btn"
              aria-label="Notifications"
              onClick={() => setShowNotifs(true)}
            >
              <BellIcon size={18} />
              {unreadCount > 0 && <span className="sw-notif-dot" />}
            </button>
          </div>
        </header>

        <div
          className={`sw-main-inner ${
            variant === 'edge'
              ? 'sw-main-inner--edge'
              : variant === 'full'
              ? 'sw-main-inner--full'
              : !rightSidebar
              ? 'sw-main-inner--single'
              : ''
          }`}
        >
          {rightSidebar ? (
            <div className="sw-content-grid sw-content-grid--with-right">
              <main className="sw-center-col">{children}</main>
              <aside className="sw-right-col">{rightSidebar}</aside>
            </div>
          ) : (
            <main className="sw-center-col">{children}</main>
          )}
        </div>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="sw-mobile-nav" aria-label="Mobile navigation">
        <NavLink to="/home" className={({ isActive }) => `sw-mobile-nav-item ${isActive ? 'active' : ''}`}>
          <HomeIcon size={18} />
          <span>Home</span>
        </NavLink>
        <NavLink to="/campus-connect" className={({ isActive }) => `sw-mobile-nav-item ${isActive ? 'active' : ''}`}>
          <ChatIcon size={18} />
          <span>Connect</span>
        </NavLink>
        <NavLink to="/create" className="sw-mobile-nav-item" aria-label="Create post">
          <span className="sw-mobile-create-pill">
            <CreatePostIcon size={16} />
          </span>
          <span>Post</span>
        </NavLink>
        <NavLink
          to="/events"
          onClick={markEventsSeen}
          className={({ isActive }) => `sw-mobile-nav-item ${isActive ? 'active' : ''}`}
        >
          <EventsIcon size={18} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            Events{hasNewEvents && <span className="sw-nav-dot" />}
          </span>
        </NavLink>
        <NavLink to="/profile" className={({ isActive }) => `sw-mobile-nav-item ${isActive ? 'active' : ''}`}>
          <UserIcon size={18} />
          <span>Profile</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `sw-mobile-nav-item ${isActive ? 'active' : ''}`}>
          <SettingsIcon size={18} />
          <span>Settings</span>
        </NavLink>
      </nav>

      <NotificationModal
        isOpen={showNotifs}
        onClose={() => {
          setShowNotifs(false);
          unreadNotifsCache.cachedAt = 0;
          window.dispatchEvent(new CustomEvent('swish:notifications-refresh'));
        }}
        onCountUpdate={(cnt) => {
          const resolved = typeof cnt === 'function' ? cnt(unreadCount) : cnt;
          unreadNotifsCache.value = resolved;
          unreadNotifsCache.cachedAt = Date.now();
          setUnreadCount(resolved);
        }}
      />
    </div>
  );
}
