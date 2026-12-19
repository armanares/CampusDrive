# CampusDrive

CampusDrive is a multi-tenant SaaS file vault for ABES clubs and departments. Each tenant has isolated users, private files, storage quotas, retained versions, expiring share links and an activity log.

## Project overview

- Student: Md Arman Ansari
- Roll number: 2500320100708
- Problem: 3 - CampusDrive
- Summary: Secure, versioned tenant file storage with quota-aware expiring sharing.

## System parameters

The fixed hackathon parameters live in `backend/server.js` in the `CONFIG` object:

| Parameter | Value |
|---|---:|
| Quota per tenant | 15 MB |
| Share-link expiry | 10 minutes |
| Versions kept | 3 |
| Allowed files | PDF, PNG, JPG/JPEG and DOCX |

## Technical architecture

```text
React + Vite (Vercel/Netlify)
            |
            | REST/JSON + multipart uploads
            v
Express API (Render free web service)
            |
            +--> Supabase Postgres: tenants, users, files, versions, shares, activity
            |
            +--> Supabase Storage: private campusdrive-files bucket
```

The application is SaaS because many tenants share one deployed application. The API is a stateless PaaS workload: authentication is carried by signed tokens and all important state is in Supabase. Files never use the server filesystem; uploads go directly from memory to Supabase Storage.

## Local setup

### 1. Supabase

1. Create a free Supabase project without entering a payment card.
2. Run `backend/schema.sql` in the Supabase SQL editor.
3. Copy `backend/.env.example` to `backend/.env`.
4. Add the Supabase URL, service-role key, a random JWT secret and the private storage bucket name.

### 2. Backend

```bash
cd backend
npm install
npm start
```

The default local API is `http://localhost:5050`. Verify it with:

```bash
curl http://localhost:5050/health
```

Expected shape:

```json
{"roll_no":"2500320100708","problem":3,"commit":"local-development"}
```

### 3. Frontend

```bash
cd frontend/client
npm install
VITE_API_PORT=5050 npm run dev
```

Open the Vite URL printed in the terminal.

## API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Deployment screening endpoint |
| POST | `/api/auth/signup` | Create a tenant and owner |
| POST | `/api/auth/login` | Sign in |
| POST | `/api/tenants/join` | Join with an invite code |
| GET | `/api/tenants/me` | Tenant and quota usage |
| GET | `/api/files` | List files and versions for the current tenant |
| POST | `/api/files` | Upload a new file or create a version |
| GET | `/api/files/:id/download` | Create a protected signed download URL |
| POST | `/api/files/:id/share` | Create a 10-minute public share link |
| GET | `/s/:token` | Resolve a share link or return HTTP 410 after expiry |
| POST | `/api/files/:id/restore/:version` | Restore an old version |
| DELETE | `/api/files/:id` | Delete a file and all its versions |
| GET | `/api/activity` | Tenant activity log |

Every authenticated file query is scoped by the tenant ID from the signed token. This prevents changing an ID in the URL from crossing tenant boundaries.

## Deployment and zero-cost proof

- Frontend: Vercel or Netlify free plan.
- Backend: Render free web service with `PORT` supplied by the platform.
- Database and object storage: Supabase free plan.
- Secrets: platform environment variables only; never commit `.env`.
- No card, paid plan or pay-as-you-go service is required.

For deployment, set `PUBLIC_API_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET`, `JWT_SECRET`, `COMMIT_SHA` and `PORT` in the backend environment. Set `VITE_API_URL` in the frontend environment to the deployed backend URL.

## Scaling to 800 users

The frontend is static and can be served from a CDN. The API keeps no file or session state in memory, so Render can start additional instances. Supabase handles the shared database and storage layer. The first pressure point would be free-tier database/storage bandwidth and concurrent API requests; indexes, signed URLs and scale-to-zero/serverless capacity reduce application work, but the free-tier limits must still be monitored.

## AI declaration

AI tools were used as an implementation assistant for scaffolding, debugging and documentation. The student must review, test and explain every part of the final code and make the required declaration in the submission form.
