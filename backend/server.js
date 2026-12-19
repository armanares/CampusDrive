import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const app = express();
const PORT = process.env.PORT || 5050;
const JWT_SECRET = process.env.JWT_SECRET || "campusdrive-local-secret";
const BUCKET = process.env.SUPABASE_BUCKET || "campusdrive-files";
const CONFIG = {
  quotaBytes: 15 * 1024 * 1024,
  shareExpiryMinutes: 10,
  maxVersions: 3,
  allowedExtensions: ["pdf", "png", "jpg", "jpeg", "docx"],
};

const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  : null;

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: CONFIG.quotaBytes } });
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

const nowIso = () => new Date().toISOString();
const cleanEmail = (value) => String(value || "").trim().toLowerCase();
const extOf = (name) => String(name).split(".").pop().toLowerCase();
const publicConfig = () => ({ ...CONFIG, quotaMb: CONFIG.quotaBytes / 1024 / 1024 });

function signUser(user) {
  return jwt.sign({ sub: user.id, tenantId: user.tenant_id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
}

function requireAuth(req, res, next) {
  try {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ message: "Authentication required" });
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch { res.status(401).json({ message: "Invalid or expired session" }); }
}

function requireOwner(req, res, next) {
  if (req.user.role !== "owner") return res.status(403).json({ message: "Owner permission required" });
  next();
}

function assertSupabase(res) {
  if (supabase) return true;
  res.status(503).json({ message: "Supabase is not configured. Copy .env.example to .env and add the database and storage credentials." });
  return false;
}

async function logActivity(tenantId, userId, action, details = {}) {
  if (supabase) await supabase.from("activity_logs").insert({ tenant_id: tenantId, user_id: userId, action, details });
}

async function getUsage(tenantId) {
  const { data, error } = await supabase.from("file_versions").select("size_bytes").eq("tenant_id", tenantId);
  if (error) throw error;
  const usedBytes = (data || []).reduce((total, row) => total + Number(row.size_bytes || 0), 0);
  return { usedBytes, remainingBytes: Math.max(CONFIG.quotaBytes - usedBytes, 0), quotaBytes: CONFIG.quotaBytes };
}

function handleError(res, error) {
  console.error(error);
  res.status(500).json({ message: "CampusDrive could not complete that request" });
}

app.get("/health", (req, res) => res.json({ roll_no: "2500320100708", problem: 3, commit: process.env.COMMIT_SHA || "local-development" }));
app.get("/api/config", (req, res) => res.json(publicConfig()));

app.post("/api/auth/signup", async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { tenantName, email, password } = req.body;
    if (!tenantName || !email || !password || password.length < 6) return res.status(400).json({ message: "Tenant name, email and a 6+ character password are required" });
    const normalizedEmail = cleanEmail(email);
    const { data: existing } = await supabase.from("users").select("id").eq("email", normalizedEmail).maybeSingle();
    if (existing) return res.status(409).json({ message: "That email is already registered" });
    const { data: tenant, error: tenantError } = await supabase.from("tenants").insert({ name: tenantName.trim(), invite_code: crypto.randomBytes(4).toString("hex").toUpperCase() }).select().single();
    if (tenantError) throw tenantError;
    const passwordHash = await bcrypt.hash(password, 12);
    const { data: user, error: userError } = await supabase.from("users").insert({ tenant_id: tenant.id, email: normalizedEmail, password_hash: passwordHash, role: "owner" }).select("id,tenant_id,email,role").single();
    if (userError) throw userError;
    await logActivity(tenant.id, user.id, "signup", { tenantName: tenant.name });
    res.status(201).json({ token: signUser(user), user, tenant: { ...tenant, inviteCode: tenant.invite_code }, config: publicConfig() });
  } catch (error) { handleError(res, error); }
});

app.post("/api/auth/login", async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const email = cleanEmail(req.body.email);
    const { data: user, error } = await supabase.from("users").select("id,tenant_id,email,role,password_hash").eq("email", email).maybeSingle();
    if (error) throw error;
    if (!user || !(await bcrypt.compare(req.body.password || "", user.password_hash))) return res.status(401).json({ message: "Invalid email or password" });
    const { data: tenant } = await supabase.from("tenants").select("id,name,invite_code").eq("id", user.tenant_id).single();
    await logActivity(user.tenant_id, user.id, "login");
    const safeUser = { id: user.id, tenant_id: user.tenant_id, email: user.email, role: user.role };
    res.json({ token: signUser(safeUser), user: safeUser, tenant: { ...tenant, inviteCode: tenant.invite_code }, config: publicConfig() });
  } catch (error) { handleError(res, error); }
});

app.get("/api/tenants/me", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const [{ data: tenant, error }, usage] = await Promise.all([
      supabase.from("tenants").select("id,name,invite_code,created_at").eq("id", req.user.tenantId).single(),
      getUsage(req.user.tenantId),
    ]);
    if (error) throw error;
    res.json({ tenant: { ...tenant, inviteCode: tenant.invite_code }, usage, config: publicConfig() });
  } catch (error) { handleError(res, error); }
});

app.post("/api/tenants/invite", requireAuth, requireOwner, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data, error } = await supabase.from("tenants").select("invite_code").eq("id", req.user.tenantId).single();
    if (error) throw error;
    res.json({ inviteCode: data.invite_code });
  } catch (error) { handleError(res, error); }
});

app.post("/api/tenants/join", async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { inviteCode, email, password } = req.body;
    const normalizedEmail = cleanEmail(email);
    const { data: tenant } = await supabase.from("tenants").select("id,name,invite_code").eq("invite_code", String(inviteCode || "").trim().toUpperCase()).maybeSingle();
    if (!tenant) return res.status(404).json({ message: "Invite code not found" });
    const { data: existing } = await supabase.from("users").select("id").eq("email", normalizedEmail).maybeSingle();
    if (existing) return res.status(409).json({ message: "That email is already registered" });
    const passwordHash = await bcrypt.hash(password || "", 12);
    const { data: user, error } = await supabase.from("users").insert({ tenant_id: tenant.id, email: normalizedEmail, password_hash: passwordHash, role: "member" }).select("id,tenant_id,email,role").single();
    if (error) throw error;
    await logActivity(tenant.id, user.id, "member_joined");
    res.status(201).json({ token: signUser(user), user, tenant: { ...tenant, inviteCode: tenant.invite_code }, config: publicConfig() });
  } catch (error) { handleError(res, error); }
});

app.get("/api/files", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data, error } = await supabase.from("files").select("id,name,mime_type,latest_version,created_at,updated_at,file_versions(id,version,size_bytes,storage_path,created_at,is_current)").eq("tenant_id", req.user.tenantId).order("updated_at", { ascending: false });
    if (error) throw error;
    res.json({ files: (data || []).map((file) => ({ ...file, versions: file.file_versions?.sort((a, b) => b.version - a.version) || [] })) });
  } catch (error) { handleError(res, error); }
});

app.post("/api/files", requireAuth, upload.single("file"), async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    if (!req.file) return res.status(400).json({ message: "Choose a PDF, PNG, JPG or DOCX file" });
    const extension = extOf(req.file.originalname);
    if (!CONFIG.allowedExtensions.includes(extension)) return res.status(415).json({ message: `.${extension} files are not allowed. Use PDF, PNG, JPG or DOCX.` });
    const usage = await getUsage(req.user.tenantId);
    if (usage.usedBytes + req.file.size > CONFIG.quotaBytes) return res.status(413).json({ message: `Upload rejected: ${req.file.size} bytes requested, ${usage.remainingBytes} bytes remaining, ${CONFIG.quotaBytes} bytes total quota.` });
    const safeName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const { data: existing } = await supabase.from("files").select("id,latest_version").eq("tenant_id", req.user.tenantId).eq("name", req.file.originalname).maybeSingle();
    const fileId = existing?.id || crypto.randomUUID();
    const version = (existing?.latest_version || 0) + 1;
    const storagePath = `${req.user.tenantId}/${fileId}/v${version}-${safeName}`;
    const { error: storageError } = await supabase.storage.from(BUCKET).upload(storagePath, req.file.buffer, { contentType: req.file.mimetype, upsert: false });
    if (storageError) throw storageError;
    if (!existing) {
      const { error } = await supabase.from("files").insert({ id: fileId, tenant_id: req.user.tenantId, name: req.file.originalname, mime_type: req.file.mimetype, latest_version: version });
      if (error) throw error;
    } else {
      const { error } = await supabase.from("files").update({ latest_version: version, updated_at: nowIso(), mime_type: req.file.mimetype }).eq("id", fileId).eq("tenant_id", req.user.tenantId);
      if (error) throw error;
      await supabase.from("file_versions").update({ is_current: false }).eq("file_id", fileId);
      const { data: oldVersions } = await supabase.from("file_versions").select("id,version,storage_path").eq("file_id", fileId).order("version", { ascending: false });
      for (const old of (oldVersions || []).slice(CONFIG.maxVersions - 1)) {
        await supabase.storage.from(BUCKET).remove([old.storage_path]);
        await supabase.from("file_versions").delete().eq("id", old.id);
      }
    }
    const { data: savedVersion, error: versionError } = await supabase.from("file_versions").insert({ file_id: fileId, tenant_id: req.user.tenantId, version, size_bytes: req.file.size, storage_path: storagePath, is_current: true }).select().single();
    if (versionError) throw versionError;
    await logActivity(req.user.tenantId, req.user.sub, "upload", { fileId, fileName: req.file.originalname, version, sizeBytes: req.file.size });
    res.status(201).json({ file: { id: fileId, name: req.file.originalname, version, sizeBytes: req.file.size, versionRecord: savedVersion }, usage: await getUsage(req.user.tenantId) });
  } catch (error) { handleError(res, error); }
});

app.get("/api/files/:id/download", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data: file } = await supabase.from("files").select("id,name,mime_type,tenant_id,file_versions(storage_path,version,is_current)").eq("id", req.params.id).eq("tenant_id", req.user.tenantId).single();
    if (!file) return res.status(404).json({ message: "File not found in your tenant" });
    const current = file.file_versions.find((v) => v.is_current) || file.file_versions.sort((a, b) => b.version - a.version)[0];
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(current.storage_path, 60);
    if (error) throw error;
    await logActivity(req.user.tenantId, req.user.sub, "download", { fileId: file.id, fileName: file.name });
    res.json({ url: data.signedUrl, name: file.name, mimeType: file.mime_type });
  } catch (error) { handleError(res, error); }
});

app.post("/api/files/:id/share", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data: file } = await supabase.from("files").select("id,name,tenant_id").eq("id", req.params.id).eq("tenant_id", req.user.tenantId).single();
    if (!file) return res.status(404).json({ message: "File not found in your tenant" });
    const token = crypto.randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + CONFIG.shareExpiryMinutes * 60 * 1000).toISOString();
    const { error } = await supabase.from("share_links").insert({ token, file_id: file.id, tenant_id: req.user.tenantId, created_by: req.user.sub, expires_at: expiresAt });
    if (error) throw error;
    await logActivity(req.user.tenantId, req.user.sub, "share", { fileId: file.id, fileName: file.name, expiresAt });
    res.status(201).json({ token, expiresAt, url: `${process.env.PUBLIC_API_URL || `http://localhost:${PORT}`}/s/${token}` });
  } catch (error) { handleError(res, error); }
});

app.get("/s/:token", async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data: link } = await supabase.from("share_links").select("token,expires_at,file_id,tenant_id,files(name,mime_type,file_versions(storage_path,version,is_current))").eq("token", req.params.token).single();
    if (!link) return res.status(404).json({ message: "Share link not found" });
    if (new Date(link.expires_at) <= new Date()) return res.status(410).json({ message: "This share link expired after 10 minutes" });
    const current = link.files.file_versions.find((v) => v.is_current) || link.files.file_versions.sort((a, b) => b.version - a.version)[0];
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(current.storage_path, 60);
    if (error) throw error;
    await logActivity(link.tenant_id, null, "public_download", { fileId: link.file_id, token: link.token });
    res.redirect(data.signedUrl);
  } catch (error) { handleError(res, error); }
});

app.post("/api/files/:id/restore/:version", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const requestedVersion = Number(req.params.version);
    const { data: file } = await supabase.from("files").select("id,name,mime_type,latest_version,tenant_id,file_versions(id,version,size_bytes,storage_path)").eq("id", req.params.id).eq("tenant_id", req.user.tenantId).single();
    const source = file?.file_versions?.find((item) => item.version === requestedVersion);
    if (!file || !source) return res.status(404).json({ message: "Version not found in your tenant" });
    const usage = await getUsage(req.user.tenantId);
    if (usage.usedBytes + Number(source.size_bytes) > CONFIG.quotaBytes) return res.status(413).json({ message: `Restore rejected: ${source.size_bytes} bytes requested, ${usage.remainingBytes} bytes remaining.` });
    const nextVersion = file.latest_version + 1;
    const storagePath = `${req.user.tenantId}/${file.id}/v${nextVersion}-restored-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const { error: copyError } = await supabase.storage.from(BUCKET).copy(source.storage_path, storagePath);
    if (copyError) throw copyError;
    await supabase.from("file_versions").update({ is_current: false }).eq("file_id", file.id);
    await supabase.from("files").update({ latest_version: nextVersion, updated_at: nowIso() }).eq("id", file.id).eq("tenant_id", req.user.tenantId);
    const { error } = await supabase.from("file_versions").insert({ file_id: file.id, tenant_id: req.user.tenantId, version: nextVersion, size_bytes: source.size_bytes, storage_path: storagePath, is_current: true });
    if (error) throw error;
    const { data: versionsAfterRestore } = await supabase.from("file_versions").select("id,version,storage_path").eq("file_id", file.id).order("version", { ascending: false });
    for (const old of (versionsAfterRestore || []).slice(CONFIG.maxVersions)) {
      await supabase.storage.from(BUCKET).remove([old.storage_path]);
      await supabase.from("file_versions").delete().eq("id", old.id);
    }
    await logActivity(req.user.tenantId, req.user.sub, "restore", { fileId: file.id, restoredVersion: requestedVersion, version: nextVersion });
    res.json({ message: `Version ${requestedVersion} restored as version ${nextVersion}`, usage: await getUsage(req.user.tenantId) });
  } catch (error) { handleError(res, error); }
});

app.delete("/api/files/:id", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data: file } = await supabase.from("files").select("id,name,tenant_id,file_versions(storage_path)").eq("id", req.params.id).eq("tenant_id", req.user.tenantId).single();
    if (!file) return res.status(404).json({ message: "File not found in your tenant" });
    const paths = file.file_versions.map((version) => version.storage_path);
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
    const { error } = await supabase.from("files").delete().eq("id", file.id).eq("tenant_id", req.user.tenantId);
    if (error) throw error;
    await logActivity(req.user.tenantId, req.user.sub, "delete", { fileId: file.id, fileName: file.name });
    res.json({ message: "File and all versions deleted", usage: await getUsage(req.user.tenantId) });
  } catch (error) { handleError(res, error); }
});

app.get("/api/activity", requireAuth, async (req, res) => {
  if (!assertSupabase(res)) return;
  try {
    const { data, error } = await supabase.from("activity_logs").select("id,action,details,created_at,users(email)").eq("tenant_id", req.user.tenantId).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    res.json({ activity: data || [] });
  } catch (error) { handleError(res, error); }
});

app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ message: `File is too large. The maximum quota per tenant is ${CONFIG.quotaBytes} bytes.` });
  next(error);
});

app.listen(PORT, () => console.log(`CampusDrive API running on http://localhost:${PORT}`));
