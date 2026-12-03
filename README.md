# EC Department Certificate Management System

Web portal for managing B.Tech EC department student certificates across 4 academic years (8 semesters), with automated file renaming, grouped Excel registries, dynamic `Asia/Kolkata` batch/semester progression, and direct Google Drive & Google Sheets sync.

## Features

- **Student Upload Portal (`/`):**
  - Two-step submission flow: **Step 1 (Student & Semester Details)** → **Step 2 (Certificate Details & Uploads)**.
  - Separate **First Name**, **Middle Name**, and **Last Name** inputs with alphabetic validation and strict Enrollment ID format checks (e.g., `24EC001`, `26EC098`).
  - Dynamic **Admission Batch** and **Current Year & Semester** resolution in `Asia/Kolkata` (June–December: odd semesters `1, 3, 5, 7`; January–May: even semesters `2, 4, 6, 8`), locking out future semesters and batches.
  - Multi-certificate submission in one entry (enter `N` certificates, fill details, and upload all files at once).
  - Automatic certificate renaming (`{FirstName}_{MiddleName}_{LastName}_{EnrollmentNo}_Cert{N}.{ext}`).

- **Faculty Portal (`/admin`):**
  - Protected by faculty credentials (default prototype login: ID `admin`, Passcode `EC@2026`, configurable via `FACULTY_USERNAME` and `FACULTY_PASSCODE`).
  - **8 Semesters & Excel / Drive:** Grouped student registry sorted in ascending Enrollment ID order (1 student block merged vertically across `N` certificate rows), downloadable `.xlsx` per semester, and local Drive file viewer.
  - **Batch & Calendar Mapper:** Interactive date simulator, institutional calendar configuration, and student academic overrides (lateral entry, academic break, inactive, historical access).
  - **Google Sheets & Drive Sync:** Personal Gmail OAuth2 integration that provisions 8 Google Drive folders (`Semester_1`..`Semester_8`) and 8 grouped Google Sheets (`SEM_1_Certificates`..`SEM_8_Certificates`), syncing every upload and deletion automatically.

## Setup & Usage

```bash
npm install
npm start
```

- Student Portal: `http://localhost:3000/`
- Faculty Portal: `http://localhost:3000/admin`

## Verification

```bash
npm test
```

## Vercel Environment Variables

Add these in **Vercel → Project Settings → Environment Variables**:

| Variable | Value / Description |
|---|---|
| `FACULTY_USERNAME` | Faculty login ID (default: `admin`) |
| `FACULTY_PASSCODE` | Faculty login passcode (default: `EC@2026`) |
| `AUTH_SECRET` | Random 32+ character string for persistent faculty login cookies |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth2 Client ID |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth2 Client Secret |
| `GOOGLE_REFRESH_TOKEN` | Google OAuth2 refresh token |
| `GOOGLE_REDIRECT_URI` | `https://<your-vercel-domain>/api/admin/google/oauth/callback` |
| `GOOGLE_ROOT_FOLDER_ID` | Your `EC_Department_CMS` Google Drive folder ID |
| `GOOGLE_ROOT_FOLDER_NAME` | `EC_Department_CMS` (optional) |

