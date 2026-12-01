import { API_BASE_URL } from '../config/api';
import { useEffect, useState } from 'react';
import axios from 'axios';
import Navbar from '../components/Navbar';
import BottomNav from '../components/BottomNav';
import '../components/Layout.css';
import './Confessions.css';

const API = `${API_BASE_URL}/confessions`;
function Confessions() {
  const [confessions, setConfessions] = useState([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const loadConfessions = async () => {
    try {
      const response = await axios.get(API, { withCredentials: true });
      setConfessions(response.data || []);
      setError('');
    } catch {
      setError('Could not load confessions. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfessions();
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
    <div className="page-wrapper">
      <BottomNav />
      <main className="app-shell">
        <Navbar />
        <section className="confessions-page">
          <p className="eyebrow">Campus Confessions</p>
          <h1>Say it anonymously.</h1>
          <p className="confessions-intro">Share what is on your mind. Your name and account details are not attached to a confession.</p>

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

          {error && <p className="confession-error" role="alert">{error}</p>}
          <div className="confession-list" aria-live="polite">
            {loading ? <p className="confession-empty">Loading confessions…</p> : confessions.length === 0 ? (
              <p className="confession-empty">No confessions yet. You can start the conversation.</p>
            ) : confessions.map((confession) => (
              <article className="confession-card" key={confession._id}>
                <p>{confession.text}</p>
                <time>{new Date(confession.createdAt).toLocaleString()}</time>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

export default Confessions;