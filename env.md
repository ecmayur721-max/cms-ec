# Environment Variables (`env.md`)

Add these environment variables in **Vercel → Project Settings → Environment Variables** (or in a local `.env` file).

```env
# Faculty Admin Portal (/admin)
FACULTY_USERNAME=admin
FACULTY_PASSCODE=EC@2026
AUTH_SECRET=replace-with-random-32-char-string

# Google Drive & Google Sheets (Personal Gmail OAuth2)
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REFRESH_TOKEN=your-oauth-refresh-token
GOOGLE_REDIRECT_URI=https://<your-vercel-domain>.vercel.app/api/admin/google/oauth/callback
GOOGLE_ROOT_FOLDER_ID=your-google-drive-root-folder-id
GOOGLE_ROOT_FOLDER_NAME=EC_Department_CMS

# Optional (Local Server Only)
PORT=3000

# Optional Alternative (Only if using Google Workspace Shared Drive Service Account instead of OAuth2)
# GOOGLE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
```

## Quick Reference

| Variable | Description |
|---|---|
| `FACULTY_USERNAME` | Faculty login ID for `/admin` (default: `admin`) |
| `FACULTY_PASSCODE` | Faculty login passcode for `/admin` (default: `EC@2026`) |
| `AUTH_SECRET` | Random 32+ character string for persistent faculty session cookies (copy from `storage/data/auth_secret.key` or generate a new one) |
| `GOOGLE_CLIENT_ID` | OAuth 2.0 Client ID (copy `oauth.clientId` from `storage/data/google_config.json`) |
| `GOOGLE_CLIENT_SECRET` | OAuth 2.0 Client Secret (copy `oauth.clientSecret` from `storage/data/google_config.json`) |
| `GOOGLE_REFRESH_TOKEN` | OAuth 2.0 Refresh Token (copy `oauth.refreshToken` from `storage/data/google_config.json`) |
| `GOOGLE_REDIRECT_URI` | `https://<your-vercel-domain>.vercel.app/api/admin/google/oauth/callback` (also add this exact URI in Google Cloud Console) |
| `GOOGLE_ROOT_FOLDER_ID` | Drive folder ID for `EC_Department_CMS` (copy `rootFolderId` from `storage/data/google_config.json`) |
| `GOOGLE_ROOT_FOLDER_NAME` | Root folder name if `GOOGLE_ROOT_FOLDER_ID` is not set (default: `EC_Department_CMS`) |
| `PORT` | Local HTTP server port (default: `3000`) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Optional Service Account JSON string (only for Google Workspace Shared Drives) |
