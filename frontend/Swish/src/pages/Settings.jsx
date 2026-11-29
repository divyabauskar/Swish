import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import BottomNav from '../components/BottomNav';
import './MyPosts.css';

const API = 'http://localhost:3000';

function FullPost({ post, liked }) {
  return <article className="ig-post settings-ig-post">
    <div className="ig-post-header">
      {post.authorPhoto ? <img src={post.authorPhoto} alt="" className="ig-avatar"/> : <div className="ig-avatar ig-avatar-placeholder">{(post.authorName || 'U').charAt(0).toUpperCase()}</div>}
      <div className="ig-header-text"><p className="ig-username">{post.authorName || 'Campus user'}</p>{post.location && <p className="ig-location">📍 {post.location}</p>}</div>
    </div>
    {!!post.images?.length && <div className="ig-image-scroll">{post.images.map((image,index)=><img key={index} src={image} alt="Post" className="ig-image"/>)}</div>}
    {liked && <div className="ig-actions"><span className="ig-action-btn" aria-label="Liked">❤️</span></div>}
    <div className="ig-post-body">{post.song && <p className="ig-song">🎵 {post.song}</p>}{post.driveLink && <a href={post.driveLink} target="_blank" rel="noopener noreferrer" className="drive-link-btn">📁 Upload Your Event Photos</a>}{post.caption && <p className="ig-caption"><strong>{post.authorName}</strong> {post.caption}</p>}
      {post.poll && <div className="wa-poll"><p className="wa-poll-question">{post.poll.question}</p>{post.poll.options?.map((option,index)=><p className="wa-poll-option" key={index}>{option.text}</p>)}</div>}
      {post.createdAt && <p className="ig-timestamp">{new Date(post.createdAt).toLocaleDateString()}</p>}
    </div>
  </article>;
}

export default function Settings() {
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const [section, setSection] = useState('privacy');
  const [items, setItems] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [error, setError] = useState('');
  const [selectedPost, setSelectedPost] = useState(null);

  const fetchBlocked = () => {
    axios
      .get(`${API}/settings/blocked`, { withCredentials: true })
      .then(({ data }) => setBlocked(Array.isArray(data) ? data : []))
      .catch(() => {});
  };

  useEffect(() => {
    axios.get(`${API}/profile`, { withCredentials: true }).then(({ data }) => setProfile(data)).catch(() => nav('/login'));
    fetchBlocked();
  }, [nav]);

  useEffect(() => {
    if (section === 'blocked') {
      fetchBlocked();
    }
  }, [section]);

  useEffect(() => {
    if (!['liked', 'saved'].includes(section)) return;
    let active = true;
    setItems([]);
    setError('');
    axios.get(`${API}/settings/posts/${section}`, { withCredentials: true })
      .then(({ data }) => { if (active) setItems(data || []); })
      .catch((e) => { if (active) setError(e.response?.data || 'Could not load posts'); });
    return () => { active = false; };
  }, [section]);

  const setPrivacy = async (isPrivate) => {
    try {
      const { data } = await axios.patch(`${API}/settings/privacy`, { isPrivate }, { withCredentials: true });
      setProfile((p) => ({ ...p, ...data }));
    } catch { setError('Could not update privacy setting'); }
  };

  const logout = async () => {
    await axios.post(`${API}/logout`, {}, { withCredentials: true });
    nav('/login');
  };

  const unblock = async (user) => {
    try {
      const { data } = await axios.delete(`${API}/settings/blocked/${user._id}`, { withCredentials: true });
      if (Array.isArray(data)) {
        setBlocked(data);
      } else {
        fetchBlocked();
      }
    } catch (err) {
      setError(err.response?.data || 'Could not unblock user');
    }
  };

  return <div className="page-wrapper"><main className="app-shell settings-page">
    <header><button onClick={() => nav(-1)}>‹ Back</button><h1>Settings</h1></header>
    {error && <p role="alert">{error}</p>}
    <nav className="settings-tabs">{[['privacy','Privacy'],['liked','Liked'],['saved','Saved'],['blocked','Blocked accounts']].map(([key,label]) => <button key={key} className={section===key?'selected':''} onClick={() => { setItems([]); setError(''); setSelectedPost(null); setSection(key); }}>{label}</button>)}</nav>
    {section === 'privacy' && <section className="settings-card"><h2>Account privacy</h2><p>Choose who can see your profile and posts.</p><label className="privacy-row"><span><b>Private account</b><small>Only approved followers can see your posts.</small></span><input type="checkbox" checked={!!profile?.isPrivate} onChange={(e) => setPrivacy(e.target.checked)} /></label></section>}
    {section === 'blocked' && <section className="settings-card"><h2>Blocked accounts</h2>{blocked.length ? blocked.map((user)=>{
      const displayName = user.fullname || user.fullName || 'Campus user';
      const meta = [user.role, user.department].filter(Boolean).join(' • ');
      return <div className="setting-person" key={user._id}>
        <div className="setting-person-info">
          {user.profilePhoto ? (
            <img src={user.profilePhoto} alt={displayName} className="setting-person-avatar" />
          ) : (
            <div className="setting-person-avatar setting-person-avatar-placeholder">{displayName.charAt(0).toUpperCase()}</div>
          )}
          <div>
            <p className="setting-person-name">{displayName}</p>
            {meta && <p className="setting-person-meta">{meta}</p>}
          </div>
        </div>
        <button onClick={()=>unblock(user)}>Unblock</button>
      </div>;
    }) : <p>No blocked accounts.</p>}</section>}
    {['liked','saved'].includes(section) && <section className="settings-posts"><h2>{section === 'liked' ? 'Posts you liked' : 'Saved posts'}</h2>{items.length ? <div className="settings-post-grid">{items.map((post)=><button className="settings-post-tile" key={post._id} onClick={()=>setSelectedPost(post)} aria-label={`Open post by ${post.authorName || 'Campus user'}`}>
      {post.images?.[0] ? <img src={post.images[0]} alt=""/> : <span className="settings-tile-caption">{post.caption || post.poll?.question || 'Post'}</span>}
      <span className="settings-tile-overlay"><b>{section === 'liked' ? '♥' : '▣'}</b>{post.images?.length > 1 && <b>▧</b>}</span>
    </button>)}</div> : <p className="no-posts-text">No {section} posts yet.</p>}</section>}
    {selectedPost && <div className="settings-post-modal" role="presentation" onClick={()=>setSelectedPost(null)}><div className="settings-post-modal-content" role="dialog" aria-modal="true" aria-label="Post" onClick={(e)=>e.stopPropagation()}><button className="settings-post-modal-close" onClick={()=>setSelectedPost(null)} aria-label="Close post">×</button><FullPost post={selectedPost} liked={section==='liked'}/></div></div>}
    <button className="settings-logout" onClick={logout}>Log out</button>
  </main><BottomNav /></div>;
}
