import { API_BASE_URL } from '../config/api';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import './Form.css';
import axios from 'axios';
import { getErrorMessage } from '../utils/getErrorMessage';

function Signup() {
    let [fullname, setFullname] = useState("");
    let [email, setEmail] = useState("");
    let [studentId, setStudentId] = useState("");
    let [password, setPassword] = useState("");
    let [confirmPassword, setConfirmPassword] = useState("");
    let [role, setRole] = useState("Student");
    let [year, setYear] = useState("");
    let [department, setDepartment] = useState("");
    let [toast, setToast] = useState({ message: "", type: "" });
    let [verificationPending, setVerificationPending] = useState(false);
    let [verificationCode, setVerificationCode] = useState("");
    let nav = useNavigate();

    useEffect(() => {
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
    }, [nav]);

    let showToast = (message, type = "success") => {
        setToast({ message, type });
        setTimeout(() => setToast({ message: "", type: "" }), 3000);
    };

    let handleSubmit = (event) => {
        event.preventDefault();
        if (verificationPending) {
            axios.post(`${API_BASE_URL}/verify-email`, { email: email.trim().toLowerCase(), code: verificationCode })
                .then((res) => {
                    showToast(res.data, "success");
                    setTimeout(() => nav("/login"), 1200);
                })
                .catch((err) => showToast(getErrorMessage(err), "error"));
            return;
        }
        if (password !== confirmPassword) {
            showToast("Passwords do not match", "error");
            return;
        }
        let obj = { fullname, email: email.trim().toLowerCase(), studentId, password, role, year, department };
        axios
            .post(`${API_BASE_URL}/register`, obj)
            .then((res) => {
                showToast(typeof res.data === "string" ? res.data : res.data.message || "Registered successfully", "success");
                setVerificationPending(true);
            })
            .catch((err) => showToast(getErrorMessage(err), "error"));
    };

    return (
        <div className="form-container">
            {toast.message && (
                <div className={`login-toast ${toast.type === "error" ? "login-toast-error" : "login-toast-success"}`}>
                    {toast.message}
                </div>
            )}

            <form className="form-card" onSubmit={handleSubmit}>
                <Link to="/" className="form-back-link">&larr; Back to Swish</Link>
                <h2>{verificationPending ? "Verify your campus email" : "Create Account"}</h2>
                <p className="form-subtitle">{verificationPending ? `Enter the 6-digit code sent to ${email}` : "Join your campus community"}</p>

                {!verificationPending && <>

                <label htmlFor="fullname">Full Name</label>
                <input id="fullname" type="text" value={fullname}
                    onChange={(e) => setFullname(e.target.value)} required />

                <label htmlFor="email">College Email</label>
                <input id="email" type="email" value={email}
                    onChange={(e) => setEmail(e.target.value)} required />

                <label htmlFor="department">Department</label>
                <select id="department" value={department} onChange={(e) => setDepartment(e.target.value)} required>
                    <option value="">Select Department</option>
                    <option value="Computer Science">Computer Science</option>
                    <option value="Information Technology">Information Technology</option>
                    <option value="Electrical Engineering">Electrical Engineering</option>
                    <option value="Mechanical Engineering">Mechanical Engineering</option>
                    <option value="Civil Engineering">Civil Engineering</option>
                    <option value="AIDS">AIDS</option>
                    <option value="AIML">AIML</option>
                </select>

                <label htmlFor="role">I am a</label>
                <select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="Student">Student</option>
                    <option value="Faculty">Faculty</option>
                </select>

                {role === "Student" && (
                    <>
                        <label htmlFor="studentId">College ID</label>
                        <input id="studentId" type="text" value={studentId}
                            onChange={(e) => setStudentId(e.target.value)} required />
                    </>
                )}

                {role === "Student" && (
                    <>
                        <label htmlFor="year">Year</label>
                        <select id="year" value={year} onChange={(e) => setYear(e.target.value)}>
                            <option value="">Select Year</option>
                            <option value="1">1st Year</option>
                            <option value="2">2nd Year</option>
                            <option value="3">3rd Year</option>
                            <option value="4">4th Year</option>
                        </select>
                    </>
                )}

                <label htmlFor="password">Password</label>
                <input id="password" type="password" value={password} minLength={8}
                    onChange={(e) => setPassword(e.target.value)} required />

                <label htmlFor="confirmPassword">Confirm Password</label>
                <input id="confirmPassword" type="password" value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)} required />

                <button type="submit">Sign Up</button>
                </>}
                {verificationPending && <>
                    <label htmlFor="verificationCode">Verification code</label>
                    <input id="verificationCode" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={verificationCode} onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ""))} required />
                    <button type="submit">Verify email</button>
                    <button type="button" onClick={() => axios.post(`${API_BASE_URL}/resend-verification`, { email: email.trim().toLowerCase() }).then((res) => showToast(res.data, "success")).catch((err) => showToast(getErrorMessage(err), "error"))}>Resend code</button>
                </>}
                <p className="form-footer">
                    Already have an account? <a href="/login">Log in</a>
                </p>
            </form>
        </div>
    );
}

export default Signup;
