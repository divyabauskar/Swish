import { API_BASE_URL } from '../config/api';
import { useEffect, useState } from 'react';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import { EmptyState, LoadingState, PageHeader } from '../components/ui/Primitives';
import './Confessions.css';

const API = `${API_BASE_URL}/confessions`;

function Confessions() {
  const [confessions, setConfessions] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    axios
      .get(API, { withCredentials: true })
      .then((response) => {
        if (!active) return;
        setConfessions(response.data || []);
        setError('');
      })
      .catch(() => {
        if (active) setError('Could not load confessions. Please try again.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const submitConfession = async (event) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    setError('');
    try {
      const response = await axios.post(API, { text }, { withCredentials: true });
      setConfessions((current) => [response.data, ...current]);
      setDraft('');
    } catch (err) {
      setError(err.response?.data || 'Could not post confession. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <AppLayout>
      <PageHeader
        title="Campus Confessions"
        subtitle="Share what is on your mind anonymously. Your name and account details are never attached."
      />

      <section className="confessions-page" style={{ padding: 0 }}>
        <form className="confession-form" onSubmit={submitConfession}>
          <label htmlFor="confession-text">Your confession</label>
          <textarea
            id="confession-text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={1000}
            placeholder="Write something anonymously..."
            rows={4}
          />
          <div className="confession-form-footer">
            <small>{draft.length}/1000</small>
            <button type="submit" disabled={!draft.trim() || sending}>
              {sending ? 'Posting…' : 'Post confession'}
            </button>
          </div>
        </form>

        {error && (
          <p className="confession-error" role="alert">
            {error}
          </p>
        )}

        <div className="confession-list" aria-live="polite">
          {loading ? (
            <LoadingState message="Loading confessions…" />
          ) : confessions.length === 0 ? (
            <EmptyState
              title="No confessions yet"
              description="Start the anonymous campus conversation above."
            />
          ) : (
            confessions.map((confession) => (
              <article className="confession-card" key={confession._id}>
                <p>{confession.text}</p>
                <time>{new Date(confession.createdAt).toLocaleString()}</time>
              </article>
            ))
          )}
        </div>
      </section>
    </AppLayout>
  );
}

export default Confessions;
