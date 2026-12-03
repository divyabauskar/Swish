import { Component, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';

const Landing = lazy(() => import('./pages/Landing'));
const Signup = lazy(() => import('./pages/Signup'));
const Login = lazy(() => import('./pages/Login'));
const Admin = lazy(() => import('./pages/Admin'));
const AdminPosts = lazy(() => import('./pages/AdminPosts'));
const Home = lazy(() => import('./pages/Home'));
const Profile = lazy(() => import('./pages/Profile'));
const Post = lazy(() => import('./pages/Post'));
const MyPosts = lazy(() => import('./pages/MyPosts'));
const Explore = lazy(() => import('./pages/Explore'));
const Search = lazy(() => import('./pages/Search'));
const CampusConnect = lazy(() => import('./pages/CampusConnect'));
const Confessions = lazy(() => import('./pages/Confessions'));
const Settings = lazy(() => import('./pages/Settings'));
const Events = lazy(() => import('./pages/Events'));
const Calendar = lazy(() => import('./pages/Calendar'));
const CampusLife = lazy(() => import('./pages/CampusLife'));

class RouteErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <main className="route-loading" role="alert"><div><p>This page could not load. Check your connection and retry.</p><button type="button" onClick={() => window.location.reload()}>Retry</button></div></main>;
    }
    return this.props.children;
  }
}

function App() {
  return (
    <BrowserRouter>
      <RouteErrorBoundary>
        <Suspense fallback={<div className="route-loading" role="status" aria-live="polite">Loading Swish…</div>}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/admin-dashboard" element={<Admin />} />
          <Route path="/admin-posts" element={<AdminPosts />} />
          <Route path="/home" element={<Home />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/search" element={<Search />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/profile/:userId" element={<Profile />} />
          <Route path="/create" element={<Post />} />
          <Route path="/my-posts" element={<MyPosts />} />
          <Route path="/campus-connect" element={<CampusConnect />} />
          <Route path="/confessions" element={<Confessions />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/events" element={<Events />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/campus-life" element={<CampusLife />} />
        </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </BrowserRouter>
  );
}

export default App;
