const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { google } = require('googleapis');
const { getSemesterOrdinal } = require('./academicCalendar');

const DATA_ROOT = process.env.VERCEL
  ? '/tmp/cms_storage/data'
  : path.resolve(__dirname, '../../storage/data');
const GOOGLE_CONFIG_FILE = path.join(DATA_ROOT, 'google_config.json');

const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
];

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function sheetsSerialToISO(serial) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n <= 0) return null;
  let d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  // Recover serials previously corrupted into "01-Jan-<serial>" by JS Date(serial)
  let guard = 0;
  while (d.getUTCFullYear() > 2500 && guard < 3) {
    const innerSerial = d.getUTCFullYear();
    d = new Date(Date.UTC(1899, 11, 30) + innerSerial * 86400000);
    guard += 1;
  }
  const y = d.getUTCFullYear();
  if (y < 1950 || y > 2500) return null;
  return d.toISOString().slice(0, 10);
}

function formatDateDDMMMYYYY(dateStr) {
  if (dateStr === undefined || dateStr === null || dateStr === '') return '';
  const iso = parseDDMMMYYYYToISO(dateStr);
  const match = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const year = match[1];
    const monthIdx = parseInt(match[2], 10) - 1;
    const day = match[3];
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${day}-${MONTHS_SHORT[monthIdx]}-${year}`;
    }
  }
  return String(dateStr).trim().replace(/^'+/, '');
}

function formatSheetDateText(dateStr) {
  const formatted = formatDateDDMMMYYYY(dateStr);
  // Leading apostrophe prevents USER_ENTERED from turning DD-MMM-YYYY into a serial date
  return formatted ? `'${formatted}` : '';
}

const SHEET_HEADERS = [
  'Sr. No.',
  'Student Name',
  'Enrollment No.',
  'Batch',
  'Program',
  'Semester',
  'Department',
  'Cert. No.',
  'Certificate File Name',
  'Course Title',
  'Platform (SWAYAM/NPTEL/Coursera/etc.)',
  'Course Duration From (DD-MMM-YYYY)',
  'Course Duration To (DD-MMM-YYYY)',
  'No. of Hours',
  'Credit Earned (if applicable)',
  'Part of Curriculum (Yes/No)',
  'Certificate Link',
  'Certificate Issue Date (DD-MMM-YYYY)',
];

function createDefaultGoogleConfig() {
  return {
    enabled: false,
    authMode: 'oauth2', // 'oauth2' | 'service_account'
    shareAnyoneWithLink: true,
    rootFolderName: 'EC_Department_CMS',
    rootFolderId: '',
    driveFolderIds: {},
    spreadsheetIds: {},
    oauth: {
      clientId: '',
      clientSecret: '',
      redirectUri: 'http://localhost:3000/api/admin/google/oauth/callback',
      refreshToken: '',
      connectedEmail: '',
    },
    serviceAccount: null,
    lastSyncedAt: null,
    lastError: null,
  };
}

function applyGoogleEnvDefaults(cfg, { isNewConfig = false } = {}) {
  if (process.env.GOOGLE_ROOT_FOLDER_NAME) {
    cfg.rootFolderName = process.env.GOOGLE_ROOT_FOLDER_NAME.trim();
  }
  if (process.env.GOOGLE_ROOT_FOLDER_ID && !cfg.rootFolderId) {
    cfg.rootFolderId = process.env.GOOGLE_ROOT_FOLDER_ID.trim();
  }
  if (process.env.GOOGLE_CLIENT_ID && !cfg.oauth.clientId) {
    cfg.oauth.clientId = process.env.GOOGLE_CLIENT_ID.trim();
  }
  if (process.env.GOOGLE_CLIENT_SECRET && !cfg.oauth.clientSecret) {
    cfg.oauth.clientSecret = process.env.GOOGLE_CLIENT_SECRET.trim();
  }
  if (process.env.GOOGLE_REDIRECT_URI) {
    cfg.oauth.redirectUri = process.env.GOOGLE_REDIRECT_URI.trim();
  }
  if (process.env.GOOGLE_REFRESH_TOKEN && !cfg.oauth.refreshToken) {
    cfg.oauth.refreshToken = process.env.GOOGLE_REFRESH_TOKEN.trim();
  }
  const hasEnvOAuth = Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REFRESH_TOKEN
  );
  if ((isNewConfig || hasEnvOAuth) && cfg.oauth.clientId && cfg.oauth.clientSecret && cfg.oauth.refreshToken) {
    cfg.authMode = 'oauth2';
    cfg.enabled = true;
  } else if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON && !cfg.serviceAccount) {
    try {
      cfg.serviceAccount = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
      cfg.authMode = 'service_account';
      cfg.enabled = true;
    } catch {
      // ignore invalid env json
    }
  }
  return cfg;
}

function loadGoogleConfig() {
  const def = createDefaultGoogleConfig();
  if (!fs.existsSync(GOOGLE_CONFIG_FILE)) {
    return applyGoogleEnvDefaults(def, { isNewConfig: true });
  }
  const raw = fs.readFileSync(GOOGLE_CONFIG_FILE, 'utf8');
  if (!raw.trim()) return applyGoogleEnvDefaults(def, { isNewConfig: true });
  const parsed = JSON.parse(raw);
  return applyGoogleEnvDefaults(
    {
      ...def,
      ...parsed,
      oauth: { ...def.oauth, ...(parsed.oauth || {}) },
      driveFolderIds: parsed.driveFolderIds || {},
      spreadsheetIds: parsed.spreadsheetIds || {},
    },
    { isNewConfig: false }
  );
}

function saveGoogleConfig(cfg) {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.writeFileSync(GOOGLE_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function getSafeGoogleStatus() {
  const cfg = loadGoogleConfig();
  const hasOAuthClient = Boolean(cfg.oauth.clientId && cfg.oauth.clientSecret);
  const hasOAuthToken = Boolean(cfg.oauth.refreshToken);
  const hasServiceAccount = Boolean(
    cfg.serviceAccount && cfg.serviceAccount.client_email && cfg.serviceAccount.private_key
  );

  const isReady =
    cfg.enabled &&
    ((cfg.authMode === 'oauth2' && hasOAuthClient && hasOAuthToken) ||
      (cfg.authMode === 'service_account' && hasServiceAccount));

  return {
    enabled: cfg.enabled,
    connected: isReady,
    authMode: cfg.authMode,
    shareAnyoneWithLink: cfg.shareAnyoneWithLink,
    rootFolderName: cfg.rootFolderName,
    rootFolderId: cfg.rootFolderId,
    driveFolderIds: cfg.driveFolderIds,
    spreadsheetIds: cfg.spreadsheetIds,
    provisionedFoldersCount: Object.keys(cfg.driveFolderIds || {}).length,
    provisionedSheetsCount: Object.keys(cfg.spreadsheetIds || {}).length,
    oauth: {
      clientId: cfg.oauth.clientId,
      hasClientSecret: Boolean(cfg.oauth.clientSecret),
      redirectUri: cfg.oauth.redirectUri,
      hasRefreshToken: hasOAuthToken,
      connectedEmail: cfg.oauth.connectedEmail || '',
    },
    serviceAccountEmail: hasServiceAccount ? cfg.serviceAccount.client_email : '',
    lastSyncedAt: cfg.lastSyncedAt,
    lastError: cfg.lastError,
  };
}

async function getGoogleClients(cfg = loadGoogleConfig()) {
  if (!cfg.enabled) {
    throw new Error('Google Workspace integration is not enabled.');
  }

  let authClient;
  if (cfg.authMode === 'service_account') {
    if (!cfg.serviceAccount || !cfg.serviceAccount.client_email || !cfg.serviceAccount.private_key) {
      throw new Error('Service Account JSON credentials are not configured.');
    }
    authClient = new google.auth.GoogleAuth({
      credentials: cfg.serviceAccount,
      scopes: SCOPES,
    });
  } else {
    if (!cfg.oauth.clientId || !cfg.oauth.clientSecret || !cfg.oauth.refreshToken) {
      throw new Error('Google OAuth2 account is not connected yet.');
    }
    const oauth2 = new google.auth.OAuth2(
      cfg.oauth.clientId,
      cfg.oauth.clientSecret,
      cfg.oauth.redirectUri
    );
    oauth2.setCredentials({ refresh_token: cfg.oauth.refreshToken });
    authClient = oauth2;
  }

  const drive = google.drive({ version: 'v3', auth: authClient });
  const sheets = google.sheets({ version: 'v4', auth: authClient });
  return { drive, sheets, authClient, config: cfg };
}

function generateOAuthUrl(baseUrl) {
  const cfg = loadGoogleConfig();
  if (!cfg.oauth.clientId || !cfg.oauth.clientSecret) {
    throw new Error('Save Google OAuth2 Client ID and Client Secret first.');
  }
  const redirectUri =
    cfg.oauth.redirectUri || `${baseUrl}/api/admin/google/oauth/callback`;
  const oauth2 = new google.auth.OAuth2(
    cfg.oauth.clientId,
    cfg.oauth.clientSecret,
    redirectUri
  );
  return oauth2.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [...SCOPES, 'https://www.googleapis.com/auth/userinfo.email'],
  });
}

async function exchangeOAuthCode(code, baseUrl) {
  const cfg = loadGoogleConfig();
  const redirectUri =
    cfg.oauth.redirectUri || `${baseUrl}/api/admin/google/oauth/callback`;
  const oauth2 = new google.auth.OAuth2(
    cfg.oauth.clientId,
    cfg.oauth.clientSecret,
    redirectUri
  );
  const { tokens } = await oauth2.getToken(code);
  if (tokens.refresh_token) {
    cfg.oauth.refreshToken = tokens.refresh_token;
  }
  oauth2.setCredentials(tokens);

  try {
    const oauth2Api = google.oauth2({ version: 'v2', auth: oauth2 });
    const me = await oauth2Api.userinfo.get();
    cfg.oauth.connectedEmail = me.data.email || '';
  } catch {
    // optional email lookup
  }

  cfg.authMode = 'oauth2';
  cfg.enabled = true;
  cfg.lastError = null;
  saveGoogleConfig(cfg);
  return getSafeGoogleStatus();
}

async function findOrCreateFolder(drive, name, parentId = null) {
  const escapedName = name.replace(/'/g, "\\'");
  const parentFilter = parentId ? ` and '${parentId}' in parents` : " and 'root' in parents";
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false${parentFilter}`;

  const listRes = await drive.files.list({
    q,
    fields: 'files(id, name)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  if (listRes.data.files && listRes.data.files.length > 0) {
    return listRes.data.files[0].id;
  }

  const createRes = await drive.files.create({
    requestBody: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: parentId ? [parentId] : undefined,
    },
    fields: 'id',
    supportsAllDrives: true,
  });
  return createRes.data.id;
}

async function findOrCreateSpreadsheet(drive, sheets, title, parentFolderId, semester) {
  const escapedTitle = title.replace(/'/g, "\\'");
  const q = `mimeType = 'application/vnd.google-apps.spreadsheet' and name = '${escapedTitle}' and '${parentFolderId}' in parents and trashed = false`;

  const listRes = await drive.files.list({
    q,
    fields: 'files(id, name)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  if (listRes.data.files && listRes.data.files.length > 0) {
    return listRes.data.files[0].id;
  }

  const sheetTitle = `Semester_${semester}`;
  const created = await sheets.spreadsheets.create({
    requestBody: {
      properties: { title },
      sheets: [{ properties: { title: sheetTitle, gridProperties: { frozenRowCount: 2 } } }],
    },
    fields: 'spreadsheetId',
  });

  const spreadsheetId = created.data.spreadsheetId;

  // Move spreadsheet into the EC_Department_CMS root folder
  const fileMeta = await drive.files.get({
    fileId: spreadsheetId,
    fields: 'parents',
    supportsAllDrives: true,
  });
  const previousParents = (fileMeta.data.parents || []).join(',');
  await drive.files.update({
    fileId: spreadsheetId,
    addParents: parentFolderId,
    removeParents: previousParents || undefined,
    fields: 'id, parents',
    supportsAllDrives: true,
  });

  return spreadsheetId;
}

/**
 * Ensure Root Folder, 8 Semester Drive Folders, and 8 Semester Google Sheets exist.
 */
async function provisionDriveAndSheets() {
  const cfg = loadGoogleConfig();
  const { drive, sheets } = await getGoogleClients(cfg);

  let rootFolderId = cfg.rootFolderId;
  if (!rootFolderId) {
    rootFolderId = await findOrCreateFolder(drive, cfg.rootFolderName || 'EC_Department_CMS');
    cfg.rootFolderId = rootFolderId;
  }

  for (let sem = 1; sem <= 8; sem += 1) {
    if (!cfg.driveFolderIds[String(sem)]) {
      cfg.driveFolderIds[String(sem)] = await findOrCreateFolder(
        drive,
        `Semester_${sem}`,
        rootFolderId
      );
    }
    if (!cfg.spreadsheetIds[String(sem)]) {
      cfg.spreadsheetIds[String(sem)] = await findOrCreateSpreadsheet(
        drive,
        sheets,
        `SEM_${sem}_Certificates`,
        rootFolderId,
        sem
      );
    }
  }

  cfg.lastSyncedAt = new Date().toISOString();
  cfg.lastError = null;
  saveGoogleConfig(cfg);
  return getSafeGoogleStatus();
}

/**
 * Produce an actionable human-readable message for Google OAuth / API errors.
 */
function formatGoogleError(err) {
  const apiErr = err && err.response && err.response.data ? err.response.data : null;
  const code = (apiErr && apiErr.error) || (err && err.message) || 'Unknown Google error';
  const desc = apiErr && apiErr.error_description ? apiErr.error_description : '';
  if (String(code).includes('invalid_grant') || String(desc).toLowerCase().includes('expired or revoked')) {
    return 'Google OAuth token expired or revoked (invalid_grant). In Google Cloud Console → OAuth consent screen, click "Publish App" so tokens do not expire after 7 days, then reconnect Gmail in /admin and update GOOGLE_REFRESH_TOKEN.';
  }
  return desc ? `${code}: ${desc}` : String(code);
}

async function testGoogleConnection() {
  const cfg = loadGoogleConfig();
  const { drive } = await getGoogleClients(cfg);
  const about = await drive.about.get({
    fields: 'user(emailAddress,displayName),storageQuota(limit,usage)',
  });
  const user = about.data.user || {};
  const quota = about.data.storageQuota || {};
  if (user.emailAddress && cfg.authMode === 'oauth2') {
    cfg.oauth.connectedEmail = user.emailAddress;
    cfg.lastError = null;
    saveGoogleConfig(cfg);
  }
  return {
    email: user.emailAddress || '',
    displayName: user.displayName || '',
    usageBytes: quota.usage ? Number(quota.usage) : 0,
    limitBytes: quota.limit ? Number(quota.limit) : null,
  };
}

/**
 * Upload a renamed certificate buffer to the semester's Google Drive folder.
 */
async function uploadCertificateToDrive({ semester, fileName, mimeType, buffer }) {
  const cfg = loadGoogleConfig();
  if (!cfg.enabled) return null;

  if (!cfg.driveFolderIds[String(semester)]) {
    await provisionDriveAndSheets();
  }
  const refreshedCfg = loadGoogleConfig();
  const folderId = refreshedCfg.driveFolderIds[String(semester)];
  const { drive } = await getGoogleClients(refreshedCfg);

  const createRes = await drive.files.create({
    requestBody: {
      name: fileName,
      parents: [folderId],
    },
    media: {
      mimeType: mimeType || 'application/pdf',
      body: Readable.from(buffer),
    },
    fields: 'id, webViewLink, webContentLink',
    supportsAllDrives: true,
  });

  const fileId = createRes.data.id;

  if (refreshedCfg.shareAnyoneWithLink) {
    try {
      await drive.permissions.create({
        fileId,
        requestBody: {
          role: 'reader',
          type: 'anyone',
        },
        supportsAllDrives: true,
      });
    } catch {
      // Domain policies may restrict anyone-with-link; keep owner/domain link
    }
  }

  return {
    fileId,
    webViewLink: createRes.data.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
    webContentLink: createRes.data.webContentLink || '',
  };
}

async function deleteCertificateFromDrive(fileId) {
  if (!fileId) return;
  const cfg = loadGoogleConfig();
  if (!cfg.enabled) return;
  const { drive } = await getGoogleClients(cfg);
  try {
    await drive.files.delete({ fileId, supportsAllDrives: true });
  } catch {
    // Ignore if already deleted
  }
}

/**
 * Download a certificate's binary bytes from Google Drive by file ID.
 */
async function downloadCertificateFromDrive(fileId) {
  if (!fileId) return null;
  const cfg = loadGoogleConfig();
  if (!getSafeGoogleStatus().connected) return null;
  const { drive } = await getGoogleClients(cfg);
  const res = await drive.files.get(
    {
      fileId,
      alt: 'media',
      supportsAllDrives: true,
    },
    { responseType: 'arraybuffer' }
  );
  return Buffer.from(res.data);
}

/**
 * Sync the complete grouped student registry for a semester to its Google Sheet.
 * Matches the grouped Excel layout: 1 student entry merged vertically across N rows,
 * with each certificate's details and clickable =HYPERLINK(...) in separate rows.
 */
async function syncSemesterToGoogleSheet({ semester, studentGroups, baseUrl = 'http://localhost:3000' }) {
  const cfg = loadGoogleConfig();
  if (!cfg.enabled) return null;

  if (!cfg.spreadsheetIds[String(semester)]) {
    await provisionDriveAndSheets();
  }
  const refreshedCfg = loadGoogleConfig();
  const spreadsheetId = refreshedCfg.spreadsheetIds[String(semester)];
  const { sheets } = await getGoogleClients(refreshedCfg);

  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const firstSheet = meta.data.sheets[0];
  const sheetId = firstSheet.properties.sheetId;
  const sheetTitle = firstSheet.properties.title;

  const semOrd = getSemesterOrdinal(semester);
  const yearOfStudy = Math.ceil(Number(semester) / 2);

  const rows = [
    [`EC Department — ${semOrd} Semester (Year ${yearOfStudy}) Certificate Registry`],
    SHEET_HEADERS,
  ];

  const orderedGroups = [...(studentGroups || [])].sort((a, b) =>
    String(a.enrollmentNo || '').localeCompare(String(b.enrollmentNo || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );

  const mergeRequests = [];
  let rowIndex = 2; // 0-indexed row 2 == Sheet row 3

  orderedGroups.forEach((student, groupIdx) => {
    const certs = student.certificates || [];
    if (certs.length === 0) return;

    const startRow = rowIndex;
    const endRow = rowIndex + certs.length;

    certs.forEach((cert, certIdx) => {
      const linkUrl =
        cert.googleDriveUrl ||
        (cert.driveUrl && cert.driveUrl.startsWith('http')
          ? cert.driveUrl
          : `${baseUrl}${cert.driveUrl || `/drive/Semester_${semester}/${encodeURIComponent(cert.storedFileName)}`}`);

      const safeFormulaUrl = linkUrl.replace(/"/g, '""');
      const hyperlinkFormula = `=HYPERLINK("${safeFormulaUrl}", "Open Certificate (${cert.certNumber || certIdx + 1})")`;

      rows.push([
        certIdx === 0 ? groupIdx + 1 : '',
        certIdx === 0 ? student.studentName : '',
        certIdx === 0 ? student.enrollmentNo : '',
        certIdx === 0 ? student.batchYear || '' : '',
        certIdx === 0 ? student.program : '',
        certIdx === 0 ? semOrd : '',
        certIdx === 0 ? student.department : '',
        cert.certNumber || certIdx + 1,
        cert.storedFileName,
        cert.courseTitle,
        cert.platform,
        formatSheetDateText(cert.durationFrom),
        formatSheetDateText(cert.durationTo),
        cert.hours !== '' && cert.hours !== undefined ? Number(cert.hours) : '',
        cert.credits !== '' && cert.credits !== undefined ? Number(cert.credits) : 0,
        cert.partOfCurriculum,
        hyperlinkFormula,
        formatSheetDateText(cert.certificateIssueDate || cert.durationTo),
      ]);

      rowIndex += 1;
    });

    // Vertically merge student identity columns A..G (0..6) when student has > 1 certificate
    if (certs.length > 1) {
      for (let col = 0; col < 7; col += 1) {
        mergeRequests.push({
          mergeCells: {
            range: {
              sheetId,
              startRowIndex: startRow,
              endRowIndex: endRow,
              startColumnIndex: col,
              endColumnIndex: col + 1,
            },
            mergeType: 'MERGE_ALL',
          },
        });
      }
    }
  });

  const sheetRowCount = (firstSheet.properties.gridProperties && firstSheet.properties.gridProperties.rowCount) || 1000;

  // 1. MUST unmerge all previous student blocks BEFORE clearing/writing values,
  //    otherwise Google Sheets discards writes to non-top-left cells of old merges.
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          unmergeCells: {
            range: {
              sheetId,
              startRowIndex: 0,
              endRowIndex: Math.max(sheetRowCount, rows.length + 50),
              startColumnIndex: 0,
              endColumnIndex: SHEET_HEADERS.length,
            },
          },
        },
      ],
    },
  });

  // 2. Clear old values & write fresh sorted rows
  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: `${sheetTitle}!A1:R5000`,
  });

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${sheetTitle}!A1`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: rows },
  });

  const colWidthsPx = [
    65,  // Sr. No.
    170, // Student Name
    120, // Enrollment No.
    75,  // Batch
    85,  // Program
    85,  // Semester
    95,  // Department
    75,  // Cert. No.
    240, // Certificate File Name
    260, // Course Title
    150, // Platform
    150, // Duration From
    150, // Duration To
    95,  // Hours
    115, // Credits
    125, // Part of Curriculum
    145, // Certificate Link
    150, // Certificate Issue Date
  ];

  const dimensionRequests = colWidthsPx.map((px, colIdx) => ({
    updateDimensionProperties: {
      range: {
        sheetId,
        dimension: 'COLUMNS',
        startIndex: colIdx,
        endIndex: colIdx + 1,
      },
      properties: { pixelSize: px },
      fields: 'pixelSize',
    },
  }));

  const centeredCols = [0, 2, 3, 4, 5, 6, 7, 11, 12, 13, 14, 15, 16, 17];
  const centerAlignRequests =
    rows.length > 2
      ? centeredCols.map((colIdx) => ({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: 2,
              endRowIndex: rows.length,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1,
            },
            cell: {
              userEnteredFormat: {
                horizontalAlignment: 'CENTER',
              },
            },
            fields: 'userEnteredFormat.horizontalAlignment',
          },
        }))
      : [];

  const batchRequests = [
    // Merge title banner across all 18 columns
    {
      mergeCells: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: SHEET_HEADERS.length,
        },
        mergeType: 'MERGE_ALL',
      },
    },
    // Title row styling (Olive #444925)
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: SHEET_HEADERS.length },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.267, green: 0.286, blue: 0.145 },
            textFormat: { foregroundColor: { red: 0.988, green: 0.98, blue: 0.941 }, bold: true, fontSize: 12 },
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment)',
      },
    },
    // Header row styling (Soft Cream #EDE6D3)
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: SHEET_HEADERS.length },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.925, green: 0.902, blue: 0.827 },
            textFormat: { foregroundColor: { red: 0.267, green: 0.286, blue: 0.145 }, bold: true, fontSize: 10 },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
            wrapStrategy: 'WRAP',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)',
      },
    },
    // Vertical middle alignment & subtle wrap for data rows
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 2, endRowIndex: Math.max(rows.length, 3), startColumnIndex: 0, endColumnIndex: SHEET_HEADERS.length },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 1, green: 1, blue: 1 },
            verticalAlignment: 'MIDDLE',
            wrapStrategy: 'WRAP',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,verticalAlignment,wrapStrategy)',
      },
    },
    ...dimensionRequests,
    ...centerAlignRequests,
    ...mergeRequests,
  ];

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: { requests: batchRequests },
  });

  refreshedCfg.lastSyncedAt = new Date().toISOString();
  refreshedCfg.lastError = null;
  saveGoogleConfig(refreshedCfg);

  return {
    spreadsheetId,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

function parseDDMMMYYYYToISO(str) {
  const s = String(str ?? '').trim().replace(/^'+/, '');
  if (!s) return '';
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const yr = Number(isoMatch[1]);
    if (yr >= 1950 && yr <= 2500) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    const recovered = sheetsSerialToISO(yr);
    if (recovered) return recovered;
  }
  if (/^\d+(\.\d+)?$/.test(s)) {
    const recovered = sheetsSerialToISO(Number(s));
    if (recovered) return recovered;
  }
  const match = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d+)$/);
  if (match) {
    const yr = Number(match[3]);
    if (yr > 2500) {
      const recovered = sheetsSerialToISO(yr);
      if (recovered) return recovered;
    }
    const day = match[1].padStart(2, '0');
    const mIdx = MONTHS_SHORT.findIndex((m) => m.toLowerCase() === match[2].toLowerCase());
    if (mIdx !== -1 && yr >= 1950 && yr <= 2500) {
      return `${String(yr).padStart(4, '0')}-${String(mIdx + 1).padStart(2, '0')}-${day}`;
    }
  }
  return s;
}

function extractDriveFileIdFromUrl(url) {
  const match = String(url || '').match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

/**
 * Reconstruct grouped student records for a semester from its Google Sheet.
 * Used on stateless serverless environments (e.g. Vercel /tmp) on cold start.
 */
async function readSemesterFromGoogleSheet(semester) {
  const cfg = loadGoogleConfig();
  if (!getSafeGoogleStatus().connected) return null;

  if (!cfg.spreadsheetIds[String(semester)]) {
    await provisionDriveAndSheets();
  }
  const refreshedCfg = loadGoogleConfig();
  const spreadsheetId = refreshedCfg.spreadsheetIds[String(semester)];
  if (!spreadsheetId) return [];

  const { sheets } = await getGoogleClients(refreshedCfg);
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const firstSheet = meta.data.sheets[0];
  const sheetTitle = firstSheet.properties.title;

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetTitle}!A3:R5000`,
    valueRenderOption: 'FORMULA',
  });

  const rows = res.data.values || [];
  const groups = [];
  let currentGroup = null;

  rows.forEach((r, idx) => {
    const enroll = String(r[2] || '').trim().toUpperCase();
    const studentName = String(r[1] || '').trim();
    const storedFileName = String(r[8] || '').trim();
    const courseTitle = String(r[9] || '').trim();
    if (!storedFileName && !courseTitle && !enroll) return;

    if (enroll) {
      const batchYear = r[3] ? Number(r[3]) : null;
      currentGroup = {
        enrollmentNo: enroll,
        studentName: studentName || enroll,
        batchYear,
        program: String(r[4] || 'B.Tech').trim(),
        department: String(r[6] || 'EC').trim().toUpperCase(),
        semester: Number(semester),
        activityAcademicYear: Math.ceil(Number(semester) / 2),
        certificates: [],
        updatedAt: new Date().toISOString(),
      };
      groups.push(currentGroup);
    }

    if (!currentGroup) return;

    const linkCell = String(r[16] || '').trim();
    const hyperMatch = linkCell.match(/=HYPERLINK\("([^"]+)"/i);
    const extractedUrl = hyperMatch ? hyperMatch[1].replace(/""/g, '"') : linkCell;
    const googleDriveFileId = extractDriveFileIdFromUrl(extractedUrl);
    const certNumber = r[7] ? Number(r[7]) : currentGroup.certificates.length + 1;
    const durationFrom = parseDDMMMYYYYToISO(r[11]);
    const durationTo = parseDDMMMYYYYToISO(r[12]);
    const issueDate = parseDDMMMYYYYToISO(r[17]) || durationTo;

    currentGroup.certificates.push({
      id: `${currentGroup.enrollmentNo}_S${semester}_C${certNumber}_sheet_${idx}`,
      certNumber,
      storedFileName: storedFileName || `${currentGroup.enrollmentNo}_Cert${certNumber}.pdf`,
      originalFileName: storedFileName || '',
      mimeType: 'application/pdf',
      sizeBytes: 0,
      driveRelativePath: `storage/drive/Semester_${semester}/${storedFileName}`,
      driveUrl: extractedUrl || `/drive/Semester_${semester}/${encodeURIComponent(storedFileName)}`,
      googleDriveFileId,
      googleDriveUrl: extractedUrl && extractedUrl.startsWith('http') ? extractedUrl : null,
      courseTitle,
      platform: String(r[10] || '').trim(),
      durationFrom,
      durationTo,
      certificateIssueDate: issueDate,
      activityDate: durationTo || durationFrom,
      batchYear: currentGroup.batchYear,
      activitySemester: Number(semester),
      activityAcademicYear: Math.ceil(Number(semester) / 2),
      hours: r[13] !== '' && r[13] !== undefined ? Number(r[13]) : 0,
      credits: r[14] !== '' && r[14] !== undefined ? Number(r[14]) : 0,
      partOfCurriculum: String(r[15] || 'No').trim(),
    });
  });

  return groups;
}

module.exports = {
  formatGoogleError,
  formatDateDDMMMYYYY,
  parseDDMMMYYYYToISO,
  sheetsSerialToISO,
  GOOGLE_CONFIG_FILE,
  loadGoogleConfig,
  saveGoogleConfig,
  getSafeGoogleStatus,
  getGoogleClients,
  generateOAuthUrl,
  exchangeOAuthCode,
  provisionDriveAndSheets,
  testGoogleConnection,
  uploadCertificateToDrive,
  deleteCertificateFromDrive,
  downloadCertificateFromDrive,
  syncSemesterToGoogleSheet,
  readSemesterFromGoogleSheet,
};
