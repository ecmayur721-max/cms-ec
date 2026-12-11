const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {
  parseBatchFromEnrollment,
  calculateBatchStatus,
  getBatchRoadmap,
  getActiveBatches,
  getActiveBatchesBySemester,
  getKolkataDateParts,
  getMaxSemestersForProgram,
  validateAcademicSelection,
} = require('./utils/academicCalendar');
const {
  validateEnrollmentNo,
  validateStudentName,
  validateCertificateDates,
} = require('./utils/validators');
const {
  DRIVE_ROOT,
  getExcelFilePath,
  loadAcademicConfig,
  saveAcademicConfig,
  getStudentOverride,
  setStudentOverride,
  deleteStudentOverride,
  initializeStorage,
  addStudentCertificates,
  deleteCertificate,
  getSemesterSummary,
  getAllSemestersOverview,
  buildCombinedSemesterPdf,
  syncAllLocalRecordsToGoogle,
  ensureSemesterHydrated,
} = require('./utils/storage');
const {
  loadGoogleConfig,
  saveGoogleConfig,
  getSafeGoogleStatus,
  generateOAuthUrl,
  exchangeOAuthCode,
  provisionDriveAndSheets,
  testGoogleConnection,
  formatGoogleError,
} = require('./utils/googleWorkspace');

const app = express();
const PORT = process.env.PORT || 3000;
const FACULTY_USERNAME = process.env.FACULTY_USERNAME || 'admin';
const FACULTY_PASSCODE = process.env.FACULTY_PASSCODE || 'EC@2026';
const AUTH_SECRET_FILE = process.env.VERCEL
  ? '/tmp/cms_storage/data/auth_secret.key'
  : path.resolve(__dirname, '../storage/data/auth_secret.key');
const revokedFacultyTokens = new Set();

function getAuthSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim()) {
    return process.env.AUTH_SECRET.trim();
  }
  if (fs.existsSync(AUTH_SECRET_FILE)) {
    const existing = fs.readFileSync(AUTH_SECRET_FILE, 'utf8').trim();
    if (existing) return existing;
  }
  fs.mkdirSync(path.dirname(AUTH_SECRET_FILE), { recursive: true });
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(AUTH_SECRET_FILE, generated, 'utf8');
  return generated;
}

function issueFacultyToken() {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', getAuthSecret()).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyFacultyToken(token) {
  if (!token || typeof token !== 'string' || revokedFacultyTokens.has(token)) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!exp || Number.isNaN(exp) || Date.now() > exp || !nonce || !sig) return false;
  const payload = `${expStr}.${nonce}`;
  const expected = crypto.createHmac('sha256', getAuthSecret()).update(payload).digest('hex');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

// Authoritative server clock provider (can be overridden cleanly in automated tests)
app.locals.getNow = () => new Date();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static web portal & direct Drive certificate links (for Excel hyperlinks)
app.use(
  express.static(path.join(__dirname, '../public'), {
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store');
    },
  })
);
app.use('/drive', express.static(DRIVE_ROOT));

// Serve dedicated student & admin HTML pages
app.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.get(['/admin', '/admin/'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, '../public/admin.html'));
});

app.get(['/privacy', '/privacy/', '/privacy-policy'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, '../public/privacy.html'));
});

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      cookies[k] = v;
    }
  });
  return cookies;
}

function getFacultyToken(req) {
  const headerToken = req.get('x-faculty-token');
  if (headerToken) return headerToken.trim();
  const cookies = parseCookies(req);
  return cookies.ec_faculty_token || null;
}

function isFacultyAuthenticated(req) {
  const token = getFacultyToken(req);
  return verifyFacultyToken(token);
}

function requireFaculty(req, res, next) {
  if (!isFacultyAuthenticated(req)) {
    return res.status(401).json({
      error: 'Faculty authentication required to access department records.',
    });
  }
  return next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 25 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isPdfMime =
      file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/x-pdf' ||
      file.mimetype === 'application/octet-stream';
    if (ext === '.pdf' && (!file.mimetype || isPdfMime)) {
      cb(null, true);
    } else {
      cb(new Error(`Only PDF (.pdf) files are allowed (${file.originalname}).`));
    }
  },
});

function getBaseUrl(req) {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  return `${proto}://${req.get('host')}`;
}

let storageInitPromise = null;
app.use(async (req, _res, next) => {
  try {
    if (!storageInitPromise) {
      storageInitPromise = initializeStorage(getBaseUrl(req)).catch((err) => {
        storageInitPromise = null;
        throw err;
      });
    }
    await storageInitPromise;
    next();
  } catch (err) {
    next(err);
  }
});

app.get('/api/health', (_req, res) => {
  const now = app.locals.getNow();
  const kolkata = getKolkataDateParts(now);
  res.json({
    status: 'ok',
    service: 'EC Department Certificate Management System',
    timeZone: 'Asia/Kolkata',
    currentDateIST: kolkata.isoDate,
    build: 'vercel-static-routes-v2',
  });
});

/* ---------------- FACULTY AUTH ROUTES ---------------- */

app.get('/api/auth/session', (req, res) => {
  res.json({
    authenticated: isFacultyAuthenticated(req),
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, passcode } = req.body || {};
  const validUser =
    String(username || '').trim().toLowerCase() === FACULTY_USERNAME.toLowerCase();
  const validPass = String(passcode || '') === FACULTY_PASSCODE;

  if (!validUser || !validPass) {
    return res.status(401).json({ error: 'Invalid Faculty ID or Passcode.' });
  }
  const token = issueFacultyToken();
  res.setHeader(
    'Set-Cookie',
    `ec_faculty_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
  );
  return res.json({ authenticated: true, token });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getFacultyToken(req);
  if (token) {
    revokedFacultyTokens.add(token);
  }
  res.setHeader('Set-Cookie', 'ec_faculty_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
  res.json({ authenticated: false });
});

/* ---------------- PUBLIC / STUDENT UPLOAD ROUTES ---------------- */

/**
 * Dynamically return currently active admission batches for the Student Form.
 * Automatically introduces new batches on June 1 and removes completed batches.
 */
app.get('/api/calendar/active-batches', (req, res) => {
  try {
    const program = req.query.program || 'B.Tech';
    const refDate =
      req.query.date && isFacultyAuthenticated(req)
        ? req.query.date
        : app.locals.getNow();
    const configStore = loadAcademicConfig();
    const maxSemesters = getMaxSemestersForProgram(program, configStore.calendar);
    const activeBatches = getActiveBatches(refDate, {
      program,
      maxSemesters,
      config: configStore.calendar,
    });
    const kolkata = getKolkataDateParts(refDate, configStore.calendar.timeZone);
    res.json({
      program,
      maxSemesters,
      referenceDate: kolkata.isoDate,
      timeZone: configStore.calendar.timeZone,
      activeBatches,
    });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Invalid calendar query.' });
  }
});

/**
 * Resolve enrollment number / batch year against Asia/Kolkata current date.
 */
app.get('/api/calendar/resolve', (req, res) => {
  try {
    const { enrollmentNo, batchYear, program = 'B.Tech', date } = req.query;
    const refDate = date || app.locals.getNow();
    const configStore = loadAcademicConfig();

    let resolvedBatch =
      batchYear !== undefined && batchYear !== '' ? parseInt(batchYear, 10) : null;
    if (!resolvedBatch && enrollmentNo) {
      resolvedBatch = parseBatchFromEnrollment(String(enrollmentNo));
    }

    if (!resolvedBatch || Number.isNaN(resolvedBatch)) {
      return res.status(400).json({
        error: 'Provide a valid enrollmentNo (e.g., 24EC001) or batchYear (e.g., 2024).',
      });
    }

    const override = enrollmentNo ? getStudentOverride(enrollmentNo) : null;
    const maxSemesters = getMaxSemestersForProgram(program, configStore.calendar);
    const status = calculateBatchStatus(resolvedBatch, refDate, {
      program,
      maxSemesters,
      override,
      config: configStore.calendar,
    });
    const roadmap = getBatchRoadmap(resolvedBatch, refDate, {
      program,
      maxSemesters,
      override,
      config: configStore.calendar,
    });
    return res.json({ status, roadmap });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid resolution parameters.' });
  }
});

/**
 * Student multi-certificate submission endpoint with authoritative academic validation.
 */
app.post('/api/submissions', upload.any(), async (req, res) => {
  try {
    const {
      firstName,
      middleName,
      lastName,
      studentName,
      enrollmentNo,
      batchYear,
      program = 'B.Tech',
      department = 'EC',
      semester,
      metadata,
    } = req.body;

    if (!semester) {
      return res.status(400).json({
        error: 'Target Semester is required.',
      });
    }

    const idCheck = validateEnrollmentNo(enrollmentNo);
    if (!idCheck.valid) {
      return res.status(400).json({
        error: idCheck.error,
        code: 'INVALID_ENROLLMENT_ID',
      });
    }

    const nameCheck = validateStudentName({ firstName, middleName, lastName, studentName });
    if (!nameCheck.valid) {
      return res.status(400).json({
        error: nameCheck.error,
        code: 'INVALID_STUDENT_NAME',
      });
    }

    const configStore = loadAcademicConfig();
    const override = getStudentOverride(idCheck.enrollmentNo);
    const serverNow = app.locals.getNow();

    const validation = validateAcademicSelection({
      enrollmentNo: idCheck.enrollmentNo,
      batchYear,
      program,
      targetSemester: semester,
      referenceDate: serverNow,
      override,
      config: configStore.calendar,
    });

    if (!validation.valid) {
      return res.status(400).json({
        error: validation.error,
        code: validation.code,
        academicStatus: validation.status || null,
      });
    }

    let parsedMeta;
    try {
      parsedMeta = JSON.parse(metadata || '[]');
    } catch {
      return res.status(400).json({ error: 'Invalid certificate metadata JSON.' });
    }

    if (!Array.isArray(parsedMeta) || parsedMeta.length === 0) {
      return res.status(400).json({ error: 'At least one certificate entry is required.' });
    }

    const uploadedFiles = req.files || [];
    const fileMap = {};
    uploadedFiles.forEach((f, idx) => {
      const match = f.fieldname.match(/^certFile_(\d+)$/);
      if (match) {
        fileMap[Number(match[1])] = f;
      } else {
        fileMap[idx] = f;
      }
    });

    const certificates = [];
    for (let i = 0; i < parsedMeta.length; i += 1) {
      const meta = parsedMeta[i];
      const file = fileMap[i];
      if (!meta.courseTitle || !meta.platform) {
        return res.status(400).json({
          error: `Certificate #${i + 1} is missing Course Title or Platform.`,
        });
      }
      const dateCheck = validateCertificateDates(meta, i + 1);
      if (!dateCheck.valid) {
        return res.status(400).json({
          code: 'INVALID_CERTIFICATE_DATE',
          error: dateCheck.error,
        });
      }
      if (!file) {
        return res.status(400).json({
          error: `Certificate #${i + 1} is missing an uploaded certificate file.`,
        });
      }
      const isPdfMagic =
        Buffer.isBuffer(file.buffer) &&
        file.buffer.length >= 4 &&
        file.buffer.subarray(0, 4).toString('ascii') === '%PDF';
      if (!isPdfMagic) {
        return res.status(400).json({
          code: 'PDF_ONLY_REQUIRED',
          error: `Certificate #${i + 1} (${file.originalname}) is not a valid PDF file. Only PDF (.pdf) files are allowed.`,
        });
      }
      certificates.push({
        ...meta,
        file,
      });
    }

    const semNum = validation.activitySemester;
    const result = await addStudentCertificates({
      firstName: nameCheck.firstName,
      middleName: nameCheck.middleName,
      lastName: nameCheck.lastName,
      studentName: nameCheck.fullName,
      enrollmentNo: idCheck.enrollmentNo,
      batchYear: validation.status.batchYear,
      program,
      department,
      semester: semNum,
      certificates,
      referenceDate: serverNow,
      baseUrl: getBaseUrl(req),
    });

    res.status(201).json({
      message: `Saved ${result.addedCertificates.length} certificate(s) for ${result.student.enrollmentNo} in Semester ${semNum}.`,
      student: {
        enrollmentNo: result.student.enrollmentNo,
        studentName: result.student.studentName,
        batchYear: validation.status.batchYear,
        currentAcademicYear: validation.status.yearOfStudy,
        currentSemester: validation.status.semester,
        activitySemester: semNum,
        activityAcademicYear: validation.activityAcademicYear,
        totalCertificatesInSemester: result.student.certificates.length,
      },
      addedCertificates: result.addedCertificates,
      googleSync: result.googleSync,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to save submission.' });
  }
});

/* ---------------- FACULTY-ONLY ROUTES ---------------- */

/**
 * Dynamic overview of active, upcoming, and graduated batches mapped to Semesters 1..8.
 */
app.get('/api/calendar/overview', requireFaculty, (req, res) => {
  try {
    const { date, program = 'B.Tech' } = req.query;
    const refDate = date || app.locals.getNow();
    const configStore = loadAcademicConfig();
    const maxSemesters = getMaxSemestersForProgram(program, configStore.calendar);
    const { year } = getKolkataDateParts(refDate, configStore.calendar.timeZone);
    const spanYears = Math.ceil(maxSemesters / 2);

    // Dynamic window: 1 graduated batch + all active batches + 1 upcoming batch
    const batchYears = [];
    for (let b = year - spanYears - 1; b <= year + 1; b += 1) {
      batchYears.push(b);
    }

    const overview = getActiveBatchesBySemester(refDate, batchYears, {
      program,
      maxSemesters,
      config: configStore.calendar,
    });
    const activeBatches = overview.batches.filter((b) => b.status === 'active');
    const roadmaps = activeBatches.map((b) =>
      getBatchRoadmap(b.batchYear, refDate, {
        program,
        maxSemesters,
        config: configStore.calendar,
      })
    );
    return res.json({ ...overview, activeBatches, roadmaps });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid calendar date.' });
  }
});

/**
 * Read & update institutional academic configuration + student administrative overrides.
 */
app.get('/api/admin/academic-config', requireFaculty, (_req, res) => {
  res.json(loadAcademicConfig());
});

app.put('/api/admin/academic-config', requireFaculty, (req, res) => {
  const store = loadAcademicConfig();
  const { oddStartMonth, evenStartMonth, programDurations } = req.body || {};

  if (oddStartMonth !== undefined) {
    const m = Number(oddStartMonth);
    if (Number.isNaN(m) || m < 1 || m > 12) {
      return res.status(400).json({ error: 'oddStartMonth must be between 1 and 12.' });
    }
    store.calendar.oddStartMonth = m;
  }
  if (evenStartMonth !== undefined) {
    const m = Number(evenStartMonth);
    if (Number.isNaN(m) || m < 1 || m > 12) {
      return res.status(400).json({ error: 'evenStartMonth must be between 1 and 12.' });
    }
    store.calendar.evenStartMonth = m;
  }
  if (programDurations && typeof programDurations === 'object') {
    for (const [prog, sems] of Object.entries(programDurations)) {
      const n = Number(sems);
      if (!Number.isNaN(n) && n >= 2 && n <= 12) {
        store.calendar.programDurations[prog] = n;
      }
    }
  }

  saveAcademicConfig(store);
  return res.json(store);
});

app.post('/api/admin/overrides', requireFaculty, (req, res) => {
  try {
    const { enrollmentNo, ...overrideData } = req.body || {};
    if (!enrollmentNo) {
      return res.status(400).json({ error: 'enrollmentNo is required.' });
    }
    const saved = setStudentOverride(enrollmentNo, overrideData);
    return res.status(201).json({ override: saved });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/overrides/:enrollmentNo', requireFaculty, (req, res) => {
  const removed = deleteStudentOverride(req.params.enrollmentNo);
  if (!removed) {
    return res.status(404).json({ error: 'Override not found for this enrollment number.' });
  }
  return res.json({ deleted: true });
});

/* ---------------- GOOGLE SHEETS & DRIVE INTEGRATION ROUTES ---------------- */

function extractDriveIdFromInput(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  const folderMatch = val.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];
  const idMatch = val.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch) return idMatch[1];
  return val;
}

app.get('/api/admin/google/status', requireFaculty, (_req, res) => {
  res.json(getSafeGoogleStatus());
});

app.put('/api/admin/google/config', requireFaculty, (req, res) => {
  try {
    const cfg = loadGoogleConfig();
    const {
      enabled,
      authMode,
      shareAnyoneWithLink,
      rootFolderName,
      rootFolderId,
      oauth,
      serviceAccountJson,
    } = req.body || {};

    if (enabled !== undefined) cfg.enabled = Boolean(enabled);
    if (authMode === 'oauth2' || authMode === 'service_account') cfg.authMode = authMode;
    if (shareAnyoneWithLink !== undefined) cfg.shareAnyoneWithLink = Boolean(shareAnyoneWithLink);
    if (rootFolderName !== undefined && String(rootFolderName).trim()) {
      cfg.rootFolderName = String(rootFolderName).trim();
    }
    if (rootFolderId !== undefined) {
      const cleanedId = extractDriveIdFromInput(rootFolderId);
      if (cleanedId !== cfg.rootFolderId) {
        cfg.rootFolderId = cleanedId;
        // Reset cached subfolder/sheet IDs if root folder changed
        cfg.driveFolderIds = {};
        cfg.spreadsheetIds = {};
      }
    }

    if (oauth && typeof oauth === 'object') {
      if (oauth.clientId !== undefined) cfg.oauth.clientId = String(oauth.clientId).trim();
      if (oauth.clientSecret !== undefined && String(oauth.clientSecret).trim()) {
        cfg.oauth.clientSecret = String(oauth.clientSecret).trim();
      }
      if (oauth.redirectUri !== undefined && String(oauth.redirectUri).trim()) {
        cfg.oauth.redirectUri = String(oauth.redirectUri).trim();
      }
    }

    if (serviceAccountJson !== undefined && String(serviceAccountJson).trim()) {
      const parsedSa =
        typeof serviceAccountJson === 'string'
          ? JSON.parse(serviceAccountJson)
          : serviceAccountJson;
      if (!parsedSa.client_email || !parsedSa.private_key) {
        return res.status(400).json({
          error: 'Service Account JSON must contain client_email and private_key.',
        });
      }
      cfg.serviceAccount = parsedSa;
      cfg.authMode = 'service_account';
      if (enabled === undefined) cfg.enabled = true;
    }

    cfg.lastError = null;
    saveGoogleConfig(cfg);
    return res.json(getSafeGoogleStatus());
  } catch (err) {
    return res.status(400).json({ error: `Invalid Google configuration: ${err.message}` });
  }
});

app.get('/api/admin/google/oauth/url', requireFaculty, (req, res) => {
  try {
    const url = generateOAuthUrl(getBaseUrl(req));
    return res.json({ url });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/admin/google/oauth/callback', requireFaculty, async (req, res) => {
  const { code, error } = req.query;
  if (error) {
    return res.redirect(`/admin?googleError=${encodeURIComponent(String(error))}`);
  }
  if (!code) {
    return res.status(400).send('Missing authorization code.');
  }
  try {
    await exchangeOAuthCode(String(code), getBaseUrl(req));
    await provisionDriveAndSheets();
    return res.redirect('/admin?google=connected');
  } catch (err) {
    return res.redirect(`/admin?googleError=${encodeURIComponent(err.message)}`);
  }
});

app.post('/api/admin/google/provision', requireFaculty, async (_req, res) => {
  try {
    const status = await provisionDriveAndSheets();
    return res.json({ message: '8 Google Drive folders & 8 Google Sheets ready.', status });
  } catch (err) {
    const msg = formatGoogleError(err);
    const cfg = loadGoogleConfig();
    cfg.lastError = msg;
    saveGoogleConfig(cfg);
    return res.status(400).json({ error: msg });
  }
});

app.post('/api/admin/google/test', requireFaculty, async (_req, res) => {
  try {
    const info = await testGoogleConnection();
    return res.json({
      message: `Connected to ${info.email || 'Google Drive'} successfully.`,
      info,
      status: getSafeGoogleStatus(),
    });
  } catch (err) {
    const msg = formatGoogleError(err);
    const cfg = loadGoogleConfig();
    cfg.lastError = msg;
    saveGoogleConfig(cfg);
    return res.status(400).json({ error: msg });
  }
});

app.post('/api/admin/google/sync-all', requireFaculty, async (req, res) => {
  try {
    const results = await syncAllLocalRecordsToGoogle(getBaseUrl(req));
    return res.json({
      message: 'Synced all 8 semesters to Google Drive & Google Sheets.',
      results,
      status: getSafeGoogleStatus(),
    });
  } catch (err) {
    const msg = formatGoogleError(err);
    const cfg = loadGoogleConfig();
    cfg.lastError = msg;
    saveGoogleConfig(cfg);
    return res.status(400).json({ error: msg });
  }
});

app.post('/api/admin/google/disconnect', requireFaculty, (_req, res) => {
  const cfg = loadGoogleConfig();
  cfg.enabled = false;
  cfg.oauth.refreshToken = '';
  cfg.oauth.connectedEmail = '';
  cfg.serviceAccount = null;
  cfg.lastError = null;
  saveGoogleConfig(cfg);
  return res.json(getSafeGoogleStatus());
});

/**
 * List all 8 semesters with summary stats, Drive folder info, and Excel info.
 */
app.get('/api/semesters', requireFaculty, async (req, res) => {
  const baseUrl = getBaseUrl(req);
  if (process.env.VERCEL) {
    await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map((s) => ensureSemesterHydrated(s, baseUrl))
    );
  }
  const refDate = req.query.date || app.locals.getNow();
  const configStore = loadAcademicConfig();
  const calendar = getActiveBatchesBySemester(refDate, null, {
    config: configStore.calendar,
  });
  const semesters = getAllSemestersOverview(refDate).map((sem) => ({
    ...sem,
    activeBatches: calendar.bySemester[sem.semester] || [],
    excelDownloadUrl: `/api/semesters/${sem.semester}/excel`,
    mergedPdfDownloadUrl: `/api/semesters/${sem.semester}/merged-pdf`,
  }));
  res.json({ referenceDate: calendar.referenceDate, semesters });
});

/**
 * Get grouped student entries and Drive files for a single semester (1..8).
 */
app.get('/api/semesters/:sem', requireFaculty, async (req, res) => {
  const sem = Number(req.params.sem);
  if (sem < 1 || sem > 8 || Number.isNaN(sem)) {
    return res.status(400).json({ error: 'Semester must be between 1 and 8.' });
  }
  await ensureSemesterHydrated(sem, getBaseUrl(req));
  const refDate = req.query.date || app.locals.getNow();
  const summary = getSemesterSummary(sem, refDate);
  res.json({
    ...summary,
    excelDownloadUrl: `/api/semesters/${sem}/excel`,
    mergedPdfDownloadUrl: `/api/semesters/${sem}/merged-pdf`,
  });
});

/**
 * Download the generated Excel file for a semester (1..8).
 */
app.get('/api/semesters/:sem/excel', requireFaculty, async (req, res) => {
  const sem = Number(req.params.sem);
  if (sem < 1 || sem > 8 || Number.isNaN(sem)) {
    return res.status(400).json({ error: 'Semester must be between 1 and 8.' });
  }
  await ensureSemesterHydrated(sem, getBaseUrl(req));
  const excelPath = getExcelFilePath(sem);
  if (!fs.existsSync(excelPath)) {
    return res.status(404).json({ error: 'Excel file not found for this semester.' });
  }
  res.download(excelPath, `SEM_${sem}_Certificates.xlsx`);
});

/**
 * Merge and download all certificates of a semester (1..8) as one PDF in sheet order.
 */
app.get('/api/semesters/:sem/merged-pdf', requireFaculty, async (req, res) => {
  const sem = Number(req.params.sem);
  if (sem < 1 || sem > 8 || Number.isNaN(sem)) {
    return res.status(400).json({ error: 'Semester must be between 1 and 8.' });
  }
  try {
    await ensureSemesterHydrated(sem, getBaseUrl(req));
    const merged = await buildCombinedSemesterPdf(sem);
    if (!merged) {
      return res.status(404).json({ error: `No certificates uploaded for Semester ${sem} yet.` });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${merged.fileName}"`);
    res.setHeader('Content-Length', merged.buffer.length);
    return res.send(merged.buffer);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to generate combined PDF.' });
  }
});

/**
 * Delete a single certificate and update the semester's Excel workbook.
 */
app.delete('/api/semesters/:sem/certificates/:certId', requireFaculty, async (req, res) => {
  try {
    const sem = Number(req.params.sem);
    const { certId } = req.params;
    const removed = await deleteCertificate(sem, certId, getBaseUrl(req));
    if (!removed) {
      return res.status(404).json({ error: 'Certificate not found.' });
    }
    res.json({ message: 'Certificate removed and Excel updated.', removed });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to delete certificate.' });
  }
});

// Multer & general error handler
app.use((err, _req, res, _next) => {
  res.status(400).json({ error: err.message || 'Request failed.' });
});

async function start() {
  await initializeStorage(`http://localhost:${PORT}`);
  app.listen(PORT, () => {
    console.log(`EC Certificate Management System running at http://localhost:${PORT}`);
    console.log(
      `Faculty Portal: http://localhost:${PORT}/admin (ID: ${FACULTY_USERNAME} | Passcode: ${FACULTY_PASSCODE})`
    );
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

app.app = app;
app.start = start;
app.FACULTY_USERNAME = FACULTY_USERNAME;
app.FACULTY_PASSCODE = FACULTY_PASSCODE;

module.exports = app;
