import { useEffect, useState } from "react";
import "./App.css";

const API = import.meta.env.VITE_API_URL || "";
const initialForm = { tenantName: "", email: "", password: "", inviteCode: "" };

async function request(path, options = {}, token = "") {
  const headers = { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Something went wrong");
  return data;
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function Auth({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isSignup = mode === "signup";
  const isJoin = mode === "join";

  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const path = isSignup ? "/api/auth/signup" : isJoin ? "/api/tenants/join" : "/api/auth/login";
      const body = isSignup ? form : isJoin ? form : { email: form.email, password: form.password };
      const data = await request(path, { method: "POST", body: JSON.stringify(body) });
      onLogin(data);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return <main className="auth-page">
    <section className="auth-hero">
      <div className="brand-mark">CD</div>
      <p className="eyebrow">ABES CLOUD VAULT</p>
      <h1>Every club has a safe place for its files.</h1>
      <p className="hero-copy">CampusDrive keeps your department files private, versioned and available through cloud object storage.</p>
      <div className="hero-points"><span>15 MB tenant quota</span><span>3 retained versions</span><span>10 min share links</span></div>
    </section>
    <section className="auth-card">
      <div className="tabs">
        <button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>Sign in</button>
        <button className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>New tenant</button>
        <button className={mode === "join" ? "active" : ""} onClick={() => setMode("join")}>Join tenant</button>
      </div>
      <h2>{isSignup ? "Create a tenant" : isJoin ? "Join with an invite" : "Welcome back"}</h2>
      <p className="muted">{isSignup ? "Start a private workspace for your club or department." : isJoin ? "Use an owner’s invite code to join their workspace." : "Sign in to manage your tenant’s cloud vault."}</p>
      <form onSubmit={submit} className="stack-form">
        {isSignup && <label>Tenant name<input required value={form.tenantName} onChange={(e) => setForm({ ...form, tenantName: e.target.value })} placeholder="CSE Photography Club" /></label>}
        {isJoin && <label>Invite code<input required value={form.inviteCode} onChange={(e) => setForm({ ...form, inviteCode: e.target.value.toUpperCase() })} placeholder="AB12CD34" /></label>}
        <label>Email<input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@college.edu" /></label>
        <label>Password<input required minLength="6" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="At least 6 characters" /></label>
        {error && <div className="error-box">{error}</div>}
        <button className="primary-button" disabled={busy}>{busy ? "Please wait..." : isSignup ? "Create workspace" : isJoin ? "Join workspace" : "Sign in"}</button>
      </form>
      <p className="fine-print">Files are stored in private cloud object storage. Never put Supabase keys in the frontend.</p>
    </section>
  </main>;
}

function Dashboard({ session, onLogout }) {
  const [files, setFiles] = useState([]);
  const [activity, setActivity] = useState([]);
  const [tenant, setTenant] = useState(session.tenant);
  const [usage, setUsage] = useState({ usedBytes: 0, remainingBytes: 15 * 1024 * 1024, quotaBytes: 15 * 1024 * 1024 });
  const [selectedFile, setSelectedFile] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [activeView, setActiveView] = useState("files");
  const percent = Math.min((usage.usedBytes / usage.quotaBytes) * 100, 100);

  const load = async () => {
    try {
      const [tenantData, fileData, activityData] = await Promise.all([
        request("/api/tenants/me", {}, session.token),
        request("/api/files", {}, session.token),
        request("/api/activity", {}, session.token),
      ]);
      setTenant(tenantData.tenant); setUsage(tenantData.usage); setFiles(fileData.files); setActivity(activityData.activity);
    } catch (err) { setError(err.message); }
  };

  // Loading the initial remote tenant state is the effect's external synchronization.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const notice = (text) => { setMessage(text); setError(""); window.setTimeout(() => setMessage(""), 5000); };
  const uploadFile = async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    const body = new FormData(); body.append("file", file); setUploading(true);
    try { await request("/api/files", { method: "POST", body }, session.token); notice(`${file.name} uploaded successfully`); await load(); }
    catch (err) { setError(err.message); } finally { setUploading(false); event.target.value = ""; }
  };
  const downloadFile = async (file) => {
    try { const data = await request(`/api/files/${file.id}/download`, {}, session.token); window.open(data.url, "_blank", "noopener,noreferrer"); await load(); }
    catch (err) { setError(err.message); }
  };
  const shareFile = async (file) => {
    try { const data = await request(`/api/files/${file.id}/share`, { method: "POST" }, session.token); await navigator.clipboard.writeText(data.url); notice("10-minute share link copied to clipboard"); }
    catch (err) { setError(err.message); }
  };
  const deleteFile = async (file) => {
    if (!window.confirm(`Delete ${file.name} and all its versions?`)) return;
    try { await request(`/api/files/${file.id}`, { method: "DELETE" }, session.token); notice(`${file.name} deleted`); setSelectedFile(null); await load(); }
    catch (err) { setError(err.message); }
  };
  const restoreVersion = async (file, version) => {
    try { await request(`/api/files/${file.id}/restore/${version.version}`, { method: "POST" }, session.token); notice(`Version ${version.version} restored`); await load(); }
    catch (err) { setError(err.message); }
  };
  const copyInvite = async () => { await navigator.clipboard.writeText(tenant.inviteCode); setInviteCopied(true); window.setTimeout(() => setInviteCopied(false), 2000); };

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark small">CD</span><span>CampusDrive</span></div><div className="top-actions"><span className="tenant-pill">{tenant?.name}</span><button className="ghost-button" onClick={onLogout}>Log out</button></div></header>
    <div className="dashboard-layout">
      <aside className="sidebar"><div className="sidebar-user"><div className="avatar">{session.user.email[0].toUpperCase()}</div><div><strong>{session.user.email}</strong><small>{session.user.role}</small></div></div><nav><button className={activeView === "files" ? "selected" : ""} onClick={() => setActiveView("files")}>▣ <span>My files</span></button><button className={activeView === "activity" ? "selected" : ""} onClick={() => setActiveView("activity")}>◷ <span>Activity log</span></button></nav><div className="sidebar-note"><span>Cloud storage</span><strong>{formatBytes(usage.remainingBytes)} left</strong><div className="meter"><i style={{ width: `${percent}%` }} /></div><small>{formatBytes(usage.usedBytes)} of {formatBytes(usage.quotaBytes)} used</small></div></aside>
      <main className="main-content"><div className="page-heading"><div><p className="eyebrow">PRIVATE TENANT SPACE</p><h1>{activeView === "files" ? "Your files" : "Activity log"}</h1><p className="muted">{activeView === "files" ? "Upload, version and share files securely with your tenant." : "Every important action in this tenant is recorded."}</p></div>{activeView === "files" && <label className="upload-button"><input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx" onChange={uploadFile} disabled={uploading} />{uploading ? "Uploading..." : "+ Upload file"}</label>}</div>
        {message && <div className="success-box">✓ {message}</div>}{error && <div className="error-box">{error}</div>}
        {activeView === "files" ? <><div className="stat-grid"><div className="stat-card"><span>Storage used</span><strong>{formatBytes(usage.usedBytes)}</strong><small>{percent.toFixed(1)}% of your quota</small></div><div className="stat-card"><span>Files</span><strong>{files.length}</strong><small>Private to {tenant?.name}</small></div><div className="stat-card"><span>Share links</span><strong>10 min</strong><small>Links expire automatically</small></div></div><div className="content-card"><div className="card-heading"><div><h2>Tenant vault</h2><p className="muted">Allowed: PDF, PNG, JPG and DOCX · Max 3 versions per file</p></div><button className="invite-button" onClick={copyInvite}>{inviteCopied ? "Copied!" : `Invite: ${tenant?.inviteCode}`}</button></div>{files.length === 0 ? <div className="empty-state"><div className="empty-icon">↑</div><h3>Your vault is empty</h3><p>Upload your first file to start building a private, versioned workspace.</p></div> : <div className="file-list">{files.map((file) => <article className="file-row" key={file.id}><div className="file-icon">{file.name.split(".").pop().toUpperCase()}</div><div className="file-info"><strong>{file.name}</strong><span>{file.mime_type} · {file.versions.length} version{file.versions.length === 1 ? "" : "s"} · {formatBytes(file.versions.reduce((a, v) => a + Number(v.size_bytes), 0))}</span></div><div className="file-actions"><button onClick={() => downloadFile(file)}>Download</button><button onClick={() => shareFile(file)}>Share</button><button className="more-button" onClick={() => setSelectedFile(selectedFile?.id === file.id ? null : file)}>•••</button></div>{selectedFile?.id === file.id && <div className="version-panel"><div className="version-title"><strong>Version history</strong><button onClick={() => deleteFile(file)}>Delete file</button></div>{file.versions.map((version) => <div className="version-row" key={version.id}><span>v{version.version} · {formatBytes(version.size_bytes)}</span>{version.is_current ? <em>Current</em> : <button onClick={() => restoreVersion(file, version)}>Restore</button>}</div>)}</div>}</article>)}</div>}</div></> : <div className="content-card activity-card">{activity.length === 0 ? <div className="empty-state"><h3>No activity yet</h3></div> : activity.map((item) => <div className="activity-row" key={item.id}><div className="activity-dot" /><div><strong>{item.action.replaceAll("_", " ")}</strong><span>{item.users?.email || "Public visitor"} · {new Date(item.created_at).toLocaleString()}</span></div></div>)}</div>}
      </main>
    </div>
  </div>;
}

function App() {
  const [session, setSession] = useState(() => { try { return JSON.parse(localStorage.getItem("campusdrive-session")) || null; } catch { return null; } });
  const login = (data) => { localStorage.setItem("campusdrive-session", JSON.stringify(data)); setSession(data); };
  const logout = () => { localStorage.removeItem("campusdrive-session"); setSession(null); };
  return session ? <Dashboard session={session} onLogout={logout} /> : <Auth onLogin={login} />;
}

export default App;
