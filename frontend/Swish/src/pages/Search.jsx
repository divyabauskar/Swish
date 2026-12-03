import { API_BASE_URL } from '../config/api';
import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import {
  EmptyState,
  LoadingState,
  PageHeader,
  UserAvatar,
} from '../components/ui/Primitives';
import { PlusIcon, SearchIcon } from '../components/ui/Icons';
import './Profile.css';
import './Search.css';

function Search() {
  const nav = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState({});
  const debounceTimer = useRef(null);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return undefined;
    }

    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    debounceTimer.current = setTimeout(() => {
      setLoading(true);
      axios
        .get(`${API_BASE_URL}/users/search?q=${encodeURIComponent(trimmed)}`, {
          withCredentials: true,
        })
        .then((res) => {
          setResults(res.data || []);
        })
        .catch((err) => {
          console.error('Search error:', err);
          setResults([]);
        })
        .finally(() => setLoading(false));
    }, 250);

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [query]);

  const handleFollowAction = async (targetUser) => {
    const targetId = targetUser._id;
    if (actionLoading[targetId]) return;

    setActionLoading((prev) => ({ ...prev, [targetId]: true }));
    const currentStatus = targetUser.relationshipStatus;

    try {
      if (currentStatus === 'none') {
        const res = await axios.post(
          `${API_BASE_URL}/follow/${targetId}`,
          {},
          { withCredentials: true }
        );
        const newStatus = res.data.status || 'requested';
        setResults((prev) =>
          prev.map((u) => (u._id === targetId ? { ...u, relationshipStatus: newStatus } : u))
        );
      } else if (currentStatus === 'follow_back') {
        await axios.post(
          `${API_BASE_URL}/follow/back/${targetId}`,
          {},
          { withCredentials: true }
        );
        setResults((prev) =>
          prev.map((u) =>
            u._id === targetId
              ? {
                  ...u,
                  relationshipStatus: 'following',
                  followerCount: (u.followerCount || 0) + 1,
                }
              : u
          )
        );
      } else if (currentStatus === 'requested' || currentStatus === 'following') {
        await axios.delete(`${API_BASE_URL}/unfollow/${targetId}`, { withCredentials: true });
        setResults((prev) =>
          prev.map((u) =>
            u._id === targetId
              ? {
                  ...u,
                  relationshipStatus: 'none',
                  followerCount:
                    currentStatus === 'following'
                      ? Math.max((u.followerCount || 0) - 1, 0)
                      : u.followerCount,
                }
              : u
          )
        );
      }
    } catch (err) {
      console.error('Follow action error:', err);
      alert(err.response?.data || 'Failed to update follow relationship');
    } finally {
      setActionLoading((prev) => ({ ...prev, [targetId]: false }));
    }
  };

  return (
    <AppLayout>
      <PageHeader
        title="Search Campus"
        subtitle="Find APSIT students, peers, and faculty across departments by name or email."
      />

      <div className="search-input-box" style={{ marginBottom: 18 }}>
        <span className="search-input-icon">
          <SearchIcon size={18} />
        </span>

        <input
          type="text"
          className="search-text-input"
          placeholder="Search by name, username, or department..."
          value={query}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            if (!val.trim()) {
              setResults([]);
              setLoading(false);
            }
          }}
          autoFocus
        />

        {query && (
          <button
            type="button"
            className="search-clear-btn"
            onClick={() => {
              setQuery('');
              setResults([]);
              setLoading(false);
            }}
            title="Clear search"
          >
            ✕
          </button>
        )}
      </div>

      <div>
        {loading && <LoadingState message="Searching campus…" />}

        {!loading && query.trim() && results.length === 0 && (
          <EmptyState
            title="No matching people found"
            description={`No campus users matched "${query}". Try checking the spelling or searching by department.`}
          />
        )}

        {!loading && !query.trim() && (
          <EmptyState
            title="Search for anyone at APSIT"
            description="Type a student or faculty name or department above to connect."
          />
        )}

        {!loading && results.length > 0 && (
          <div className="search-results-list">
            {results.map((user) => {
              const isActioning = !!actionLoading[user._id];
              const displayName = user.fullname || user.fullName || 'Campus User';
              const meta = [user.role || 'Student', user.department].filter(Boolean).join(' · ');
              const status = user.relationshipStatus || 'none';

              return (
                <div className="search-person-card" key={user._id}>
                  <div
                    className="search-person-left"
                    onClick={() => nav(`/profile/${user._id}`)}
                  >
                    <UserAvatar src={user.profilePhoto} name={displayName} size="md" />
                    <div className="search-person-copy">
                      <p className="search-person-name">{displayName}</p>
                      <p className="search-person-meta">{meta}</p>
                    </div>
                  </div>

                  {status === 'none' ? (
                    <button
                      type="button"
                      className="search-person-plus-btn"
                      aria-label={`Follow ${displayName}`}
                      title={`Follow ${displayName}`}
                      disabled={isActioning}
                      onClick={() => handleFollowAction(user)}
                    >
                      {isActioning ? '…' : <PlusIcon size={16} />}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`search-person-status-btn ${
                        status === 'follow_back' ? 'search-person-status-btn--accent' : ''
                      }`}
                      disabled={isActioning}
                      onClick={() => handleFollowAction(user)}
                      title={
                        status === 'requested'
                          ? 'Click to cancel follow request'
                          : status === 'following'
                          ? 'Click to unfollow'
                          : 'Follow back'
                      }
                    >
                      {isActioning
                        ? '…'
                        : status === 'requested'
                        ? 'Requested'
                        : status === 'following'
                        ? 'Following'
                        : 'Follow Back'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AppLayout>
  );
}

export default Search;
