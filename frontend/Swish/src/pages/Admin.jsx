import { API_BASE_URL } from '../config/api';
import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import './AdminDashboard.css';
import { getErrorMessage } from '../utils/getErrorMessage';
import { LogOutIcon } from '../components/ui/Icons';

function AdminDashboard() {
  const nav = useNavigate();
  let [students, setStudents] = useState([]);
  let [faculty, setFaculty] = useState([]);
  let [studentDept, setStudentDept] = useState("");
  let [studentStatus, setStudentStatus] = useState("");
  let [facultyDept, setFacultyDept] = useState("");
  let [facultyStatus, setFacultyStatus] = useState("");
  let [openMenuId, setOpenMenuId] = useState(null);
  let [warningTarget, setWarningTarget] = useState(null); // { id, name, isStudent }
  let [warningReason, setWarningReason] = useState("");
  let [sendingWarning, setSendingWarning] = useState(false);
  let [reports, setReports] = useState([]);
  let [reportsLoading, setReportsLoading] = useState(true);
  let [reportsError, setReportsError] = useState("");
  let [reportActionId, setReportActionId] = useState(null);
  let [toast, setToast] = useState({ message: "", type: "" });

  let showToast = (message, type = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast({ message: "", type: "" }), 3000);
  };

  let fetchStudents = () => {
    let params = {};
    if (studentDept) params.department = studentDept;
    if (studentStatus) params.status = studentStatus;
    axios.get(`${API_BASE_URL}/admin/students`, { params, withCredentials: true })
      .then((res) => setStudents(res.data))
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  let fetchFaculty = () => {
    let params = {};
    if (facultyDept) params.department = facultyDept;
    if (facultyStatus) params.status = facultyStatus;
    axios.get(`${API_BASE_URL}/admin/faculty`, { params, withCredentials: true })
      .then((res) => setFaculty(res.data))
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  useEffect(() => {
    let active = true;
    axios.get(`${API_BASE_URL}/profile`, { withCredentials: true })
      .then((res) => {
        if (!active) return;
        if (res.data?.role !== "Admin") {
          nav("/home", { replace: true });
        }
      })
      .catch(() => {
        if (active) nav("/login", { replace: true });
      });
    return () => { active = false; };
  }, [nav]);

  useEffect(() => { fetchStudents(); }, [studentDept, studentStatus]);
  useEffect(() => { fetchFaculty(); }, [facultyDept, facultyStatus]);

  let fetchReports = () => {
    setReportsLoading(true);
    axios
      .get(`${API_BASE_URL}/reports`, { params: { status: "pending" }, withCredentials: true })
      .then((res) => {
        setReports(res.data || []);
        setReportsError("");
      })
      .catch((err) => setReportsError(getErrorMessage(err)))
      .finally(() => setReportsLoading(false));
  };

  useEffect(() => {
    let active = true;
    axios
      .get(`${API_BASE_URL}/reports`, { params: { status: "pending" }, withCredentials: true })
      .then((res) => {
        if (active) {
          setReports(res.data || []);
          setReportsError("");
        }
      })
      .catch((err) => {
        if (active) setReportsError(getErrorMessage(err));
      })
      .finally(() => {
        if (active) setReportsLoading(false);
      });
    return () => { active = false; };
  }, []);

  let handleReportAction = (report, action) => {
    if (reportActionId) return;
    const targetName = report.reportedUser?.fullname || "this user";
    if (
      action === "suspend" &&
      !window.confirm(`Suspend ${targetName}'s account and resolve all open reports against them?`)
    ) {
      return;
    }

    setReportActionId(report._id);
    axios
      .patch(
        `${API_BASE_URL}/reports/${report._id}/review`,
        { action },
        { withCredentials: true }
      )
      .then((res) => {
        showToast(res.data?.message || "Report updated", "success");
        fetchReports();
        if (action === "suspend") {
          fetchStudents();
        }
      })
      .catch((err) => showToast(getErrorMessage(err), "error"))
      .finally(() => setReportActionId(null));
  };

  let approveFaculty = (id) => {
    axios.patch(`${API_BASE_URL}/admin/approve/${id}`, {}, { withCredentials: true })
      .then(() => {
        fetchFaculty();
        showToast("Faculty approved", "success");
      })
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  let suspendUser = (id, isStudent) => {
    axios.patch(`${API_BASE_URL}/admin/suspend/${id}`, {}, { withCredentials: true })
      .then(() => {
        isStudent ? fetchStudents() : fetchFaculty();
        showToast("Account suspended", "success");
      })
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  let reactivateUser = (id, isStudent) => {
    axios.patch(`${API_BASE_URL}/admin/reactivate/${id}`, {}, { withCredentials: true })
      .then(() => {
        isStudent ? fetchStudents() : fetchFaculty();
        showToast("Account reactivated", "success");
      })
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  let promoteUser = (id) => {
    axios.patch(`${API_BASE_URL}/admin/promote/${id}`, {}, { withCredentials: true })
      .then(() => {
        fetchFaculty();
        showToast("Promoted to Admin", "success");
      })
      .catch((err) => showToast(getErrorMessage(err), "error"));
  };

  let openWarningModal = (id, name, isStudent) => {
    setWarningTarget({ id, name, isStudent });
    setWarningReason("");
    setOpenMenuId(null);
  };

  let closeWarningModal = () => {
    setWarningTarget(null);
    setWarningReason("");
  };

  let handleSendWarning = (e) => {
    e.preventDefault();
    if (!warningReason.trim()) {
      showToast("Please write a reason for the warning", "error");
      return;
    }

    setSendingWarning(true);
    axios.post(
      `${API_BASE_URL}/admin/warn/${warningTarget.id}`,
      { reason: warningReason.trim() },
      { withCredentials: true }
    )
      .then(() => {
        showToast(`Warning sent to ${warningTarget.name}`, "success");
        closeWarningModal();
      })
      .catch((err) => showToast(getErrorMessage(err), "error"))
      .finally(() => setSendingWarning(false));
  };

  let handleLogout = async () => {
    if (!window.confirm("Sign out of Swish on this browser?")) return;
    try {
      await axios.post(`${API_BASE_URL}/logout`, {}, { withCredentials: true });
      nav("/login", { replace: true });
    } catch (err) {
      showToast(getErrorMessage(err), "error");
    }
  };

  const pendingFacultyCount = faculty.filter((f) => f.accountStatus === "pending").length;

  return (
    <div className="admin-dashboard-shell" onClick={() => setOpenMenuId(null)}>
      <div className="admin-dashboard">
        <div className="admin-topbar">
          <div className="admin-brand">
            <span className="admin-brand-logo">Swish</span>
            <span className="admin-brand-pill">APSIT</span>
            <span className="admin-brand-sub">A.P. Shah Institute of Technology • Admin Console</span>
          </div>
        </div>

        <header className="admin-page-header">
          <div className="admin-page-header-copy">
            <h1>Admin Dashboard</h1>
            <p className="admin-page-subtitle">
              Manage APSIT student and faculty accounts, review approvals, and resolve user reports.
            </p>
          </div>
          <div className="admin-header-actions">
            <Link to="/admin-posts" className="manage-posts-btn">
              Manage Posts &amp; Events
            </Link>
            <button type="button" className="admin-logout-btn" onClick={handleLogout}>
              <LogOutIcon size={16} />
              <span>Log out</span>
            </button>
          </div>
        </header>

        <div className="admin-stats-grid" aria-label="Account summary">
          <div className="admin-stat-card">
            <div>
              <span className="admin-stat-label">Students</span>
              <span className="admin-stat-value">{students.length}</span>
            </div>
            <span className="admin-stat-badge">Directory</span>
          </div>
          <div className="admin-stat-card">
            <div>
              <span className="admin-stat-label">Faculty</span>
              <span className="admin-stat-value">{faculty.length}</span>
            </div>
            <span className={`admin-stat-badge ${pendingFacultyCount > 0 ? "admin-stat-badge--alert" : ""}`}>
              {pendingFacultyCount > 0 ? `${pendingFacultyCount} pending` : "All reviewed"}
            </span>
          </div>
          <div className="admin-stat-card">
            <div>
              <span className="admin-stat-label">Open Reports</span>
              <span className="admin-stat-value">{reports.length}</span>
            </div>
            <span className={`admin-stat-badge ${reports.length > 0 ? "admin-stat-badge--alert" : ""}`}>
              {reports.length > 0 ? "Needs review" : "Clear"}
            </span>
          </div>
        </div>

        {toast.message && (
          <div className={`admin-toast ${toast.type === "error" ? "admin-toast-error" : "admin-toast-success"}`}>
            {toast.message}
          </div>
        )}

        <section>
          <div className="admin-section-header">
            <div className="admin-section-title-group">
              <h2>Students</h2>
              <span className="admin-section-count">{students.length}</span>
            </div>
            <div className="admin-filters">
              <select value={studentDept} onChange={(e) => setStudentDept(e.target.value)}>
                <option value="">All Departments</option>
                <option value="Computer Science">Computer Science</option>
                <option value="Information Technology">Information Technology</option>
                <option value="Electrical Engineering">Electrical Engineering</option>
                <option value="Mechanical Engineering">Mechanical Engineering</option>
                <option value="AIDS">AIDS</option>
                <option value="AIML">AIML</option>
              </select>

              <select value={studentStatus} onChange={(e) => setStudentStatus(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          </div>

          <div className="admin-table-wrap">
            <table>
          <thead>
            <tr>
              <th>Name</th><th>Email</th><th>College ID</th><th>Year</th><th>Status</th><th>Action</th><th></th>
            </tr>
          </thead>
          <tbody>
            {students.map((s) => {
              let status = s.accountStatus || "active";
              return (
                <tr key={s._id}>
                  <td>{s.fullname}</td>
                  <td>{s.email}</td>
                  <td>{s.studentId}</td>
                  <td>{s.year}</td>
                  <td>
                    <span className={`status-badge status-${status}`}>
                      {status}
                    </span>
                  </td>
                  <td>
                    <div className="action-buttons">
                      {status === "active" && (
                        <button className="btn-suspend" onClick={() => suspendUser(s._id, true)}>
                          Suspend
                        </button>
                      )}
                      {status === "suspended" && (
                        <button className="btn-reactivate" onClick={() => reactivateUser(s._id, true)}>
                          Reactivate
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="row-menu-cell">
                    <div className="row-menu-wrap" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="row-menu-dots"
                        onClick={() => setOpenMenuId(openMenuId === s._id ? null : s._id)}
                      >
                        ⋯
                      </button>
                      {openMenuId === s._id && (
                        <div className="row-menu-dropdown">
                          <button type="button" onClick={() => openWarningModal(s._id, s.fullname, true)}>
                            ⚠️ Send Warning
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            </tbody>
          </table>
          </div>
      </section>

      <section>
        <div className="admin-section-header">
          <div className="admin-section-title-group">
            <h2>Faculty</h2>
            <span className="admin-section-count">{faculty.length}</span>
          </div>
          <div className="admin-filters">
            <select value={facultyDept} onChange={(e) => setFacultyDept(e.target.value)}>
              <option value="">All Departments</option>
              <option value="Computer Science">Computer Science</option>
              <option value="Information Technology">Information Technology</option>
              <option value="Electrical Engineering">Electrical Engineering</option>
              <option value="Mechanical Engineering">Mechanical Engineering</option>
              <option value="AIDS">AIDS</option>
              <option value="AIML">AIML</option>
            </select>

            <select value={facultyStatus} onChange={(e) => setFacultyStatus(e.target.value)}>
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>
        </div>

        <div className="admin-table-wrap">
          <table>
          <thead>
            <tr>
              <th>Name</th><th>Email</th><th>Department</th><th>Status</th><th>Action</th><th></th>
            </tr>
          </thead>
          <tbody>
            {faculty.map((f) => (
              <tr key={f._id}>
                <td>{f.fullname}</td>
                <td>{f.email}</td>
                <td>{f.department}</td>
                <td>
                  <span className={`status-badge status-${f.accountStatus}`}>
                    {f.accountStatus}
                  </span>
                </td>
                <td>
                  <div className="action-buttons">
                    {f.accountStatus === "pending" && (
                      <button className="btn-approve" onClick={() => approveFaculty(f._id)}>
                        Approve
                      </button>
                    )}
                    {f.accountStatus === "active" && (
                      <button className="btn-suspend" onClick={() => suspendUser(f._id, false)}>
                        Suspend
                      </button>
                    )}
                    {f.accountStatus === "suspended" && (
                      <button className="btn-reactivate" onClick={() => reactivateUser(f._id, false)}>
                        Reactivate
                      </button>
                    )}
                    {f.role !== "Admin" && (
                      <button className="btn-promote" onClick={() => promoteUser(f._id)}>
                        Promote to Admin
                      </button>
                    )}
                  </div>
                </td>
                <td className="row-menu-cell">
                  <div className="row-menu-wrap" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="row-menu-dots"
                      onClick={() => setOpenMenuId(openMenuId === f._id ? null : f._id)}
                    >
                      ⋯
                    </button>
                    {openMenuId === f._id && (
                      <div className="row-menu-dropdown">
                        <button type="button" onClick={() => openWarningModal(f._id, f.fullname, false)}>
                          ⚠️ Send Warning
                        </button>
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <section className="reports-section">
        <div className="admin-section-header">
          <div className="admin-section-title-group">
            <h2>Reports</h2>
            <span className="admin-section-count">{reports.length}</span>
          </div>
        </div>
        {reportsLoading && <p className="reports-state-msg">Loading reports...</p>}
        {!reportsLoading && reportsError && (
          <p className="reports-state-msg reports-error-msg" role="alert">
            {reportsError}
          </p>
        )}
        {!reportsLoading && !reportsError && reports.length === 0 && (
          <p className="reports-state-msg">No open reports</p>
        )}
        {!reportsLoading && !reportsError && reports.length > 0 && (
          <div className="admin-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Reported User</th>
                <th>Reason</th>
                <th>Description</th>
                <th>Open Reporters</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => {
                const name = r.reportedUser?.fullname || "Campus User";
                const photo = r.reportedUser?.profilePhoto || "";
                const count = r.openReporterCount ?? 0;
                const isHigh = Boolean(r.highPriority || count >= 3);
                const isStudentTarget = (r.reportedUserRole || "Student") === "Student";
                const busy = reportActionId !== null;

                return (
                  <tr key={r._id}>
                    <td>
                      <div className="report-user-cell">
                        {photo ? (
                          <img src={photo} alt={name} className="report-avatar" />
                        ) : (
                          <div className="report-avatar report-avatar-placeholder">
                            {name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <span className="report-user-name">{name}</span>
                          {isHigh && <span className="high-priority-badge">HIGH PRIORITY</span>}
                        </div>
                      </div>
                    </td>
                    <td>{r.reason}</td>
                    <td>{r.description || "—"}</td>
                    <td>
                      <span className={`report-count-pill ${isHigh ? "report-count-high" : ""}`}>
                        {count} {count === 1 ? "distinct user" : "distinct users"}
                      </span>
                    </td>
                    <td>
                      <span className={`status-badge status-${r.status}`}>{r.status}</span>
                    </td>
                    <td>
                      <div className="action-buttons">
                        <button
                          type="button"
                          className="btn-dismiss"
                          disabled={busy}
                          onClick={() => handleReportAction(r, "dismiss")}
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          className="btn-resolve"
                          disabled={busy}
                          onClick={() => handleReportAction(r, "resolve")}
                        >
                          Resolve
                        </button>
                        {isStudentTarget && (
                          <button
                            type="button"
                            className="btn-suspend"
                            disabled={busy}
                            onClick={() => handleReportAction(r, "suspend")}
                          >
                            Suspend
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </section>

      {warningTarget && (
        <div className="modal-overlay" onClick={closeWarningModal}>
          <div className="warning-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Send Warning</h3>
            <p className="warning-modal-subtitle">
              To <strong>{warningTarget.name}</strong> — explain why this account may be suspended if the behavior continues.
            </p>
            <form onSubmit={handleSendWarning}>
              <textarea
                placeholder="Write the reason for this warning..."
                value={warningReason}
                onChange={(e) => setWarningReason(e.target.value)}
                required
              />
              <div className="modal-actions">
                <button type="submit" disabled={sendingWarning}>
                  {sendingWarning ? "Sending..." : "Send Warning"}
                </button>
                <button type="button" onClick={closeWarningModal} disabled={sendingWarning}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

export default AdminDashboard;