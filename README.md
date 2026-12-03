# EC Department Certificate Management System

Web portal for managing B.Tech EC department student certificates across 4 academic years (8 semesters), with automated file renaming, grouped Excel registries, dynamic `Asia/Kolkata` batch/semester progression, and direct Google Drive & Google Sheets sync.

---

## Features

- **Student Upload Portal (`/`):**
  - Two-step submission flow: **Step 1 (Student & Semester Details)** → **Step 2 (Certificate Details & Uploads)**.
  - Separate **First Name**, **Middle Name**, and **Last Name** fields with alphabetic validation and Enrollment ID format validation (e.g., `24EC001`, `26EC098`).
  - Dynamic **Admission Batch** and **Current Year & Semester** calculation in `Asia/Kolkata` (June–December: odd semesters `1, 3, 5, 7`; January–May: even semesters `2, 4, 6, 8`), blocking future semesters and uncommenced/completed batches.
  - Multi-certificate submission in a single entry (enter `N` certificates, fill all details, and upload all files together).
  - Standardized file renaming: `{FirstName}_{MiddleName}_{LastName}_{EnrollmentNo}_Cert{N}.{ext}` (middle name omitted if blank).

- **Faculty Portal (`/admin`):**
  - Protected by faculty credentials (configurable via `FACULTY_USERNAME` and `FACULTY_PASSCODE`).
  - **8 Semesters & Excel / Drive:** Grouped student registry sorted in ascending Enrollment ID order (1 student block merged vertically across `N` certificate rows), downloadable `.xlsx` per semester, and Drive file viewer.
  - **Batch & Calendar Mapper:** Interactive date simulator, institutional calendar configuration, and student academic overrides (lateral entry, academic break, inactive, historical access).
  - **Google Sheets & Drive Sync:** Personal Gmail OAuth2 integration that creates and syncs 8 Google Drive folders (`Semester_1`–`Semester_8`) and 8 grouped Google Sheets (`SEM_1_Certificates`–`SEM_8_Certificates`).

---

## Local Setup & Commands

```bash
npm install
npm start
```

- **Student Upload Portal:** `http://localhost:3000/`
- **Faculty Admin Portal:** `http://localhost:3000/admin`

Run automated tests:

```bash
npm test
```

---

## Environment Variables Reference

### 1. Server & Faculty Authentication

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | Optional | `3000` | HTTP port for local execution (`npm start`). Ignored on Vercel serverless. |
| `FACULTY_USERNAME` | Recommended | `admin` | Faculty login ID used on `/admin`. |
| `FACULTY_PASSCODE` | Recommended | `EC@2026` | Faculty password/passcode used on `/admin`. |
| `AUTH_SECRET` | Required on Vercel | Auto-generated locally | Secret key (32+ random characters) used to HMAC-sign faculty session cookies so logins stay valid across Vercel serverless instances. Locally stored in `storage/data/auth_secret.key`. |

### 2. Google Drive & Google Sheets (Personal Gmail OAuth2 — Recommended)

| Variable | Required | Default | Description |
|---|---|---|---|
| `GOOGLE_CLIENT_ID` | Yes (for Google sync) | — | OAuth 2.0 Client ID from Google Cloud Console. |
| `GOOGLE_CLIENT_SECRET` | Yes (for Google sync) | — | OAuth 2.0 Client Secret from Google Cloud Console. |
| `GOOGLE_REFRESH_TOKEN` | Yes (for Google sync) | — | Offline refresh token obtained after authorizing your `@gmail.com` account. |
| `GOOGLE_REDIRECT_URI` | Yes (for Vercel OAuth) | `http://localhost:3000/api/admin/google/oauth/callback` | Set to `https://<your-vercel-domain>.vercel.app/api/admin/google/oauth/callback` in production. |
| `GOOGLE_ROOT_FOLDER_ID` | Recommended | Auto-created if blank | Google Drive folder ID for `EC_Department_CMS` (all 8 `Semester_X` folders and 8 Google Sheets live inside this folder). |
| `GOOGLE_ROOT_FOLDER_NAME` | Optional | `EC_Department_CMS` | Name used if `GOOGLE_ROOT_FOLDER_ID` is blank and a new root folder is created. |

### 3. Alternative: Google Workspace Shared Drive (Service Account)

| Variable | Required | Default | Description |
|---|---|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Only if not using OAuth2 | — | Full JSON string of a Google Service Account key. Only recommended for paid Google Workspace Shared Drives (personal Gmail accounts lack Service Account Drive quota). |

---

## Example `.env` Template (Local)

```env
PORT=3000
FACULTY_USERNAME=admin
FACULTY_PASSCODE=EC@2026
AUTH_SECRET=replace-with-a-random-32-char-secret-string

GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REFRESH_TOKEN=your-oauth-refresh-token
GOOGLE_REDIRECT_URI=http://localhost:3000/api/admin/google/oauth/callback
GOOGLE_ROOT_FOLDER_ID=your-ec-department-cms-drive-folder-id
GOOGLE_ROOT_FOLDER_NAME=EC_Department_CMS
```

---

## Vercel Deployment Guide

This repository includes [vercel.json](vercel.json) and [api/index.js](api/index.js). On Vercel (`VERCEL=1`), temporary runtime files use `/tmp/cms_storage` while permanent certificates and records are stored in Google Drive and Google Sheets.

### Step 1: Add Environment Variables in Vercel

Open **Vercel Dashboard → Your Project → Settings → Environment Variables** and add:

1. `FACULTY_USERNAME` → e.g., `admin`
2. `FACULTY_PASSCODE` → e.g., your chosen faculty password
3. `AUTH_SECRET` → copy from local `storage/data/auth_secret.key` (or generate a random 32+ character string)
4. `GOOGLE_CLIENT_ID` → copy `oauth.clientId` from local `storage/data/google_config.json`
5. `GOOGLE_CLIENT_SECRET` → copy `oauth.clientSecret` from local `storage/data/google_config.json`
6. `GOOGLE_REFRESH_TOKEN` → copy `oauth.refreshToken` from local `storage/data/google_config.json`
7. `GOOGLE_REDIRECT_URI` → `https://<your-vercel-domain>.vercel.app/api/admin/google/oauth/callback`
8. `GOOGLE_ROOT_FOLDER_ID` → copy `rootFolderId` from local `storage/data/google_config.json`
9. `GOOGLE_ROOT_FOLDER_NAME` → `EC_Department_CMS`

### Step 2: Update Google Cloud Console Redirect URI

1. Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Edit your **OAuth 2.0 Client ID (Web application)**.
3. Under **Authorized redirect URIs**, add:
   `https://<your-vercel-domain>.vercel.app/api/admin/google/oauth/callback`
4. Keep the **OAuth consent screen** status set to **In production** so your refresh token does not expire after 7 days.

### Step 3: Redeploy

Trigger a **Redeploy** in Vercel after saving the environment variables, then sign in at `https://<your-vercel-domain>.vercel.app/admin` and click **Test Connection** under **Google Sheets & Drive Sync**.
