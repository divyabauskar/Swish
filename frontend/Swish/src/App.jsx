import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Signup from './pages/Signup';
import Login from './pages/Login';
import Admin from './pages/Admin';
import AdminPosts from './pages/AdminPosts';
import Home from './pages/Home';
import Profile from './pages/Profile';
import Post from './pages/Post';  
import MyPosts from './pages/MyPosts';
import Explore from './pages/Explore';
import Search from './pages/Search';
import CampusConnect from './pages/CampusConnect';
import Confessions from './pages/Confessions';
import Settings from './pages/Settings';
import Events from './pages/Events';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/login" />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login" element={<Login />} />
        <Route path="/admin-dashboard" element={<Admin />} />
        <Route path="/admin-posts" element={<AdminPosts />} />
        <Route path="/home" element={<Home/>}/>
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
      </Routes>
    </BrowserRouter>
  );
}

export default App;
