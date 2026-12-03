import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Link, useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../config/api';
import AppLayout from '../components/AppLayout';
import InfiniteSpiral from '../components/InfiniteSpiral';
import StoryCreatorModal from '../components/StoryCreatorModal';
import { CameraIcon, PlusIcon } from '../components/ui/Icons';
import { getErrorMessage } from '../utils/getErrorMessage';
import './CampusLife.css';

export default function CampusLife() {
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const [storyGroups, setStoryGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [storyOpen, setStoryOpen] = useState(false);
  const [storyConfig, setStoryConfig] = useState(null);
  const [toast, setToast] = useState('');

  const loadCampusMoments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [{ data: stories }, { data: me }] = await Promise.all([
        axios.get(`${API_BASE_URL}/stories?surface=campus-life`, { withCredentials: true }),
        axios.get(`${API_BASE_URL}/profile`, { withCredentials: true }),
      ]);
      setProfile(me);
      setStoryConfig(stories?.config || null);
      setStoryGroups([stories?.ownGroup, ...(stories?.followedGroups || [])].filter((group) => group?.user?.role === 'Student'));
    } catch (err) {
      if (err?.response?.status === 401) nav('/login');
      else setError(getErrorMessage(err, 'Campus Life could not load.'));
    } finally {
      setLoading(false);
    }
  }, [nav]);

  useEffect(() => { loadCampusMoments(); }, [loadCampusMoments]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const moments = useMemo(() => storyGroups.flatMap((group) => (group.stories || []).map((story) => ({
    id: story._id,
    src: new URL(story.mediaUrl, API_BASE_URL).href,
    mediaType: story.mediaType,
    alt: story.caption || `Campus ${story.mediaType} shared by ${group.user.fullname}`,
    author: group.user.fullname || 'APSIT student',
  }))), [storyGroups]);

  return (
    <AppLayout profile={profile} variant="edge">
      <section className="campus-life-page">
        <header className="campus-life-header">
          <div className="campus-life-title-wrap">
            <span className="campus-life-eyebrow"><CameraIcon size={14} /> APSIT, through your eyes</span>
            <h1>Campus Feed</h1>
            <nav className="campus-life-tabs" aria-label="Campus feed view">
              <Link to="/home" className="campus-life-tab">All posts</Link>
              <Link to="/campus-life" className="campus-life-tab active" aria-current="page">Campus Life</Link>
            </nav>
          </div>
          {profile?.role === 'Student' && <div className="campus-life-add-wrap">
            <button type="button" className="campus-life-add" aria-label="Add a 24-hour campus moment" onClick={() => setStoryOpen(true)}><PlusIcon size={18} /></button>
          </div>}
        </header>

        <div className="campus-life-frame">
          {loading ? <div className="campus-life-state"><span className="campus-life-spinner" />Gathering campus moments…</div>
            : error ? <div className="campus-life-state"><p>{error}</p><button type="button" onClick={loadCampusMoments}>Try again</button></div>
              : moments.length ? <InfiniteSpiral items={moments} animationMode="all" speed={0.42} radius={310} cardWidth={220} cardHeight={252} verticalSpacing={132} perspective={1150} cardRadius={20} centerScale={1.12} edgeBlur={3} cardsPerTurn={7} pauseOnHover />
                : <div className="campus-life-empty"><div className="campus-life-empty-icon"><CameraIcon size={25} /></div><h2>Nothing going on at the moment</h2><p>Campus photos and videos shared here are visible for 24 hours.</p>{profile?.role === 'Student' && <button type="button" onClick={() => setStoryOpen(true)}><PlusIcon size={16} /> Share a moment</button>}</div>}
          {!loading && !error && moments.length > 0 && <span className="campus-life-count">{moments.length} campus {moments.length === 1 ? 'moment' : 'moments'} · expires after 24 hours</span>}
        </div>

      </section>

      <StoryCreatorModal isOpen={storyOpen} config={storyConfig} title="Add a campus moment" submitLabel="Share moment" hideCaption surface="campus-life" onClose={() => setStoryOpen(false)} onPublished={() => { setStoryOpen(false); setToast('Your campus moment is live for 24 hours.'); loadCampusMoments(); }} />
      {toast && <div className="campus-life-toast" role="status">{toast}</div>}
    </AppLayout>
  );
}

