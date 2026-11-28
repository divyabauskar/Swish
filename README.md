# Swish

Swish is a campus social app built with React, Express, Node.js, and MongoDB.

## Local setup

1. Install Node.js 20 or later and run MongoDB locally, or create a MongoDB connection string.
2. In `backend`, copy `.env.example` to `.env` and configure `MONGO_URL`, a random `JWT_SECRET` (at least 32 characters), and `CAMPUS_EMAIL_DOMAINS` with the institution's exact email domains, comma separated.
3. Configure SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`). Account registration is intentionally disabled until campus domains and email delivery are configured.
4. Install and start the backend:

   ```powershell
   cd backend
   npm install
   node server.js
   ```

5. In another terminal, install and start the frontend:

   ```powershell
   cd frontend/Swish
   npm install
   npm run dev
   ```

The default frontend origin is `http://localhost:5173`. Set `FRONTEND_ORIGIN` if it differs.

## Account verification and roles

Students and faculty can register with an address whose domain exactly matches `CAMPUS_EMAIL_DOMAINS`. Swish emails a six-digit code that expires after 10 minutes; five incorrect attempts require a new code. Faculty accounts also require administrator approval. Admin is not a public signup role.

Promote the first already-verified, active account from a trusted machine:

```powershell
cd backend
node scripts/promoteAdmin.js verified-user@your-college.edu
```

Keep `.env` private. Never put SMTP credentials, the database URL, or JWT secret in frontend code or source control.

## Project structure

- `frontend/Swish/src/pages` contains route-level React screens.
- `frontend/Swish/src/components` contains shared navigation and UI components.
- `backend/server.js` contains Express routes, session checks, and Socket.IO handlers.
- `backend/config/db.js` initializes MongoDB collections and indexes.
- `backend/services/digest` contains the campus digest logic.

The main collections are `users`, `posts`, `follows`, `notifications`, `reports`, `campusMessages`, and `confessions`.
