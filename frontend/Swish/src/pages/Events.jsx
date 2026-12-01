import { API_BASE_URL } from '../config/api';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import BottomNav from '../components/BottomNav';
import './MyPosts.css';
import '../components/Layout.css';

const API = API_BASE_URL;
export default function Events() {
  const nav = useNavigate();
  const [events, setEvents] = useState([]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadEvents = useCallback(async () => {
    try {
      const [eventRes, profileRes] = await Promise.all([
        axios.get(`${API}/events`, { withCredentials: true }),
        axios.get(`${API}/profile`, { withCredentials: true }),
      ]);
      setEvents(eventRes.data || []);
      setProfile(profileRes.data);
    } catch {
      setError('Could not load event polls. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadEvents(); }, [loadEvents]);

  const vote = async (post, optionIndex) => {
    const previous = events;
    setEvents((list) => list.map((item) => item._id !== post._id ? item : {
      ...item,
      poll: { ...item.poll, options: item.poll.options.map((option, index) => {
        const votes = (option.votes || []).filter((id) => String(id) !== String(profile?._id));
        if (index === optionIndex) votes.push(profile._id);
        return { ...option, votes };
      }) },
    }));
    try {
      const { data } = await axios.patch(`${API}/post/${post._id}/vote`, { optionIndex }, { withCredentials: true });
      setEvents((list) => list.map((item) => item._id === post._id ? { ...item, poll: { ...item.poll, options: data.options } } : item));
    } catch {
      setEvents(previous);
      setError('Your vote could not be saved.');
    }
  };

  return <div className="page-wrapper"><BottomNav/><main className="app-shell events-page">
    <header className="feed-header"><p className="eyebrow">Have your say</p><h1>Events</h1><p className="subtext">Vote on the events students want to see on campus.</p></header>
    <section className="events-list">
      {error && <p role="alert" className="no-posts-text">{error}</p>}
      {loading && <p className="no-posts-text">Loading event polls…</p>}
      {!loading && !events.length && <p className="no-posts-text">No event polls yet. Check back when someone suggests an event.</p>}
      {events.map((post) => {
        const total = post.poll.options.reduce((sum, option) => sum + (option.votes?.length || 0), 0);
        const selected = post.poll.options.findIndex((option) => (option.votes || []).some((id) => String(id) === String(profile?._id)));
        const voted = selected !== -1;
        return <article className="ig-post event-post" key={post._id}>
          <div className="ig-post-header event-author" onClick={() => post.authorId && nav(`/profile/${post.authorId}`)}>
            {post.authorPhoto ? <img src={post.authorPhoto} alt="" className="ig-avatar"/> : <div className="ig-avatar ig-avatar-placeholder">{(post.authorName || 'U').charAt(0).toUpperCase()}</div>}
            <div className="ig-header-text"><p className="ig-username">{post.authorName || 'Campus user'}</p>{post.location && <p className="ig-location">📍 {post.location}</p>}</div>
          </div>
          {!!post.images?.length && <div className="ig-image-scroll">{post.images.map((image,index)=><img loading="lazy" decoding="async" key={index} src={image} alt="Event suggestion" className="ig-image"/>)}</div>}
          <div className="ig-post-body">
            {post.caption && <p className="ig-caption"><strong>{post.authorName}</strong> {post.caption}</p>}
            <div className="wa-poll"><p className="wa-poll-question">{post.poll.question}</p><div className="wa-poll-options">
              {post.poll.options.map((option,index) => {
                const count = option.votes?.length || 0;
                const percent = total ? Math.round(count / total * 100) : 0;
                const isSelected = selected === index;
                return <button type="button" className={`wa-poll-option ${voted ? 'wa-poll-voted' : ''} ${isSelected ? 'wa-poll-selected' : ''}`} key={index} onClick={() => !isSelected && vote(post,index)}>
                  {voted && <span className="wa-poll-fill" style={{width:`${percent}%`}}/>}
                  <span className="wa-poll-option-content"><span className="wa-poll-radio">{isSelected && <span className="wa-poll-radio-dot"/>}</span><span className="wa-poll-option-text">{option.text}</span>{voted && <span className="wa-poll-percent">{percent}%</span>}</span>
                </button>;
              })}
            </div><p className="wa-poll-footer">{voted ? `${total} vote${total === 1 ? '' : 's'} · Tap another option to change your vote` : 'Vote for the events you want on campus'}</p></div>
            {post.createdAt && <p className="ig-timestamp">{new Date(post.createdAt).toLocaleDateString()}</p>}
          </div>
        </article>;
      })}
    </section>
  </main></div>;
}
