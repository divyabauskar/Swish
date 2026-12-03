import { API_BASE_URL } from '../config/api';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import "./Form.css";
import ThemeModeButton from '../components/ThemeModeButton';
import './Login.css';
import { getErrorMessage } from '../utils/getErrorMessage';

function Login() {
  let [email, setEmail] = useState("");
  let [password, setPassword] = useState("");
  let [toast, setToast] = useState({ message: "", type: "" });
  let [verificationRequired, setVerificationRequired] = useState(false);
  let [verificationCode, setVerificationCode] = useState("");
  let nav = useNavigate();
  let location = useLocation();

  useEffect(() => {
    if (location.state?.fromLanding) return undefined;
    let active = true;
    axios
      .get(`${API_BASE_URL}/profile`, { withCredentials: true })
      .then((res) => {
        if (!active) return;
        nav(res.data?.role === "Admin" ? "/admin-dashboard" : "/home", { replace: true });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [location.state, nav]);

  let showToast = (message, type = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: "", type: "" }), 3000);
  };

  let handleSubmit = (event) => {
    event.preventDefault();
    let obj = { email: email.trim().toLowerCase(), password };

    axios
      .post(`${API_BASE_URL}/login`, obj, { withCredentials: true })
      .then((res) => {
        showToast(res.data.message || "Login successful", "success");

        // small delay so the user actually sees the success toast before navigating away
        setTimeout(() => {
          if (res.data.role === "Admin") {
            nav("/admin-dashboard");
          } else {
            nav("/home");
          }
        }, 800);
      })
      .catch((err) => {
        if (err.response?.status === 403 && String(err.response?.data).toLowerCase().includes("verify your campus email")) setVerificationRequired(true);
        showToast(getErrorMessage(err), "error");
      });
  };

  let handleVerify = (event) => {
    event.preventDefault();
    axios.post(`${API_BASE_URL}/verify-email`, { email: email.trim().toLowerCase(), code: verificationCode })
      .then((res) => {
        showToast(res.data, "success");
        setVerificationRequired(false);
        setVerificationCode("");
      })
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  return (
    <div className="form-container login-page">
      {toast.message && (
        <div className={`login-toast ${toast.type === "error" ? "login-toast-error" : "login-toast-success"}`}>
          {toast.message}
        </div>
      )}

      <header className="login-header">
        <Link to="/" className="login-brand" aria-label="Swish home">
          <span className="login-brand-mark">S</span><span>swish<span>.</span></span>
        </Link>
        <ThemeModeButton />
      </header>

      <main className="login-layout">
        <section className="login-story" aria-label="Welcome to Swish">
          <span className="login-story-eyebrow">Your campus, in full color</span>
          <h1>Life here<br />looks good<br /><em>on you.</em></h1>
          <p>Your people, your moments, your little corner of campus.</p>
          <span className="login-story-orbit" aria-hidden="true" />
          <span className="login-story-footer">Made for the moments between classes&nbsp; ✳</span>
        </section>

        <form className="form-card login-card" onSubmit={verificationRequired ? handleVerify : handleSubmit}>
          <span className="login-card-eyebrow">A little closer to campus</span>
          <h2>Welcome Back</h2>
          <p className="form-subtitle">Log in to your campus account</p>

          <label htmlFor="email">College Email</label>
          <input
            id="email"
            type="email"
            placeholder="you@college.edu.in"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {verificationRequired && <>
            <label htmlFor="loginVerificationCode">Email verification code</label>
            <input id="loginVerificationCode" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={verificationCode} onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ""))} required />
          </>}
          <button type="submit">{verificationRequired ? "Verify email" : "Log In"}</button>
          <button type="button" onClick={() => axios.post(`${API_BASE_URL}/resend-verification`, { email: email.trim().toLowerCase() }).then((res) => showToast(res.data, "success")).catch((err) => showToast(getErrorMessage(err), "error"))}>Resend verification code</button>
          <p className="form-footer">
            Don't have an account? <Link to="/signup">Sign up</Link>
          </p>
        </form>
      </main>
    </div>
  );
}

export default Login;
