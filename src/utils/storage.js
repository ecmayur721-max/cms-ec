const fs = require('fs');
const path = require('path');
const { generateSemesterExcel } = require('./excelGenerator');
const { generateMergedSemesterPdf } = require('./pdfMerger');
const {
  DEFAULT_CALENDAR_CONFIG,
  parseBatchFromEnrollment,
  calculateBatchStatus,
  getSemesterPeriodForBatch,
} = require('./academicCalendar');
const {
  getSafeGoogleStatus,
  loadGoogleConfig,
  saveGoogleConfig,
  provisionDriveAndSheets,
  uploadCertificateToDrive,
  deleteCertificateFromDrive,
  downloadCertificateFromDrive,
  syncSemesterToGoogleSheet,
  readSemesterFromGoogleSheet,
  formatGoogleError,
} = require('./googleWorkspace');

const ROOT_STORAGE = process.env.VERCEL
  ? '/tmp/cms_storage'
  : path.resolve(__dirname, '../../storage');
const DRIVE_ROOT = path.join(ROOT_STORAGE, 'drive');
const EXCEL_ROOT = path.join(ROOT_STORAGE, 'excel');
const DATA_ROOT = path.join(ROOT_STORAGE, 'data');
const SUBMISSIONS_FILE = path.join(DATA_ROOT, 'submissions.json');
const ACADEMIC_CONFIG_FILE = path.join(DATA_ROOT, 'academic_config.json');

function getDriveFolderPath(semester) {
  return path.join(DRIVE_ROOT, `Semester_${Number(semester)}`);
}

function getExcelFilePath(semester) {
  return path.join(EXCEL_ROOT, `SEM_${Number(semester)}_Certificates.xlsx`);
}

function sanitizeFilenamePart(str) {
  return String(str || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Build standardized certificate filename:
 *   StudentName_EnrollmentNo_CertN.ext
 */
function buildCertificateFilename({
  studentName,
  enrollmentNo,
  certNumber,
  originalFilename,
}) {
  const safeName = sanitizeFilenamePart(studentName) || 'Student';
  const safeEnroll = sanitizeFilenamePart(enrollmentNo).toUpperCase() || 'ID';
  const ext = path.extname(originalFilename || '') || '.pdf';
  return `${safeName}_${safeEnroll}_Cert${certNumber}${ext.toLowerCase()}`;
}

function createDefaultConfigStore() {
  return {
    calendar: { ...DEFAULT_CALENDAR_CONFIG },
    studentOverrides: {},
  };
}

function loadAcademicConfig() {
  if (!fs.existsSync(ACADEMIC_CONFIG_FILE)) {
    return createDefaultConfigStore();
  }
  const raw = fs.readFileSync(ACADEMIC_CONFIG_FILE, 'utf8');
  if (!raw.trim()) {
    return createDefaultConfigStore();
  }
  const parsed = JSON.parse(raw);
  return {
    calendar: {
      ...DEFAULT_CALENDAR_CONFIG,
      ...(parsed.calendar || {}),
      programDurations: {
        ...DEFAULT_CALENDAR_CONFIG.programDurations,
        ...((parsed.calendar && parsed.calendar.programDurations) || {}),
      },
    },
    studentOverrides: parsed.studentOverrides || {},
  };
}

function saveAcademicConfig(configStore) {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.writeFileSync(ACADEMIC_CONFIG_FILE, JSON.stringify(configStore, null, 2), 'utf8');
}

function getStudentOverride(enrollmentNo) {
  if (!enrollmentNo) return null;
  const key = String(enrollmentNo).trim().toUpperCase();
  const store = loadAcademicConfig();
  return store.studentOverrides[key] || null;
}

function setStudentOverride(enrollmentNo, overrideData) {
  const key = String(enrollmentNo || '').trim().toUpperCase();
  if (!key) throw new Error('Enrollment No. is required for student override.');
  const store = loadAcademicConfig();
  store.studentOverrides[key] = {
    enrollmentNo: key,
    type: overrideData.type || 'administrative',
    reason: String(overrideData.reason || '').trim(),
    semesterOffset:
      overrideData.semesterOffset !== undefined && overrideData.semesterOffset !== ''
        ? Number(overrideData.semesterOffset)
        : 0,
    forcedSemester:
      overrideData.forcedSemester !== undefined &&
      overrideData.forcedSemester !== null &&
      overrideData.forcedSemester !== ''
        ? Number(overrideData.forcedSemester)
        : null,
    lateralEntry: Boolean(overrideData.lateralEntry),
    startSemester: overrideData.startSemester ? Number(overrideData.startSemester) : 1,
    inactive: Boolean(overrideData.inactive),
    allowHistoricalSubmission: Boolean(overrideData.allowHistoricalSubmission),
    updatedAt: new Date().toISOString(),
  };
  saveAcademicConfig(store);
  return store.studentOverrides[key];
}

function deleteStudentOverride(enrollmentNo) {
  const key = String(enrollmentNo || '').trim().toUpperCase();
  const store = loadAcademicConfig();
  const existed = Boolean(store.studentOverrides[key]);
  delete store.studentOverrides[key];
  saveAcademicConfig(store);
  return existed;
}

function loadSubmissions() {
  if (!fs.existsSync(SUBMISSIONS_FILE)) {
    return { semesters: createEmptySemestersMap() };
  }
  const raw = fs.readFileSync(SUBMISSIONS_FILE, 'utf8');
  if (!raw.trim()) {
    return { semesters: createEmptySemestersMap() };
  }
  const parsed = JSON.parse(raw);
  if (!parsed.semesters) {
    parsed.semesters = createEmptySemestersMap();
  }
  for (let s = 1; s <= 8; s += 1) {
    if (!Array.isArray(parsed.semesters[String(s)])) {
      parsed.semesters[String(s)] = [];
    }
  }
  return parsed;
}

function saveSubmissions(data) {
  fs.writeFileSync(SUBMISSIONS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function createEmptySemestersMap() {
  const map = {};
  for (let s = 1; s <= 8; s += 1) {
    map[String(s)] = [];
  }
  return map;
}

function compareEnrollmentIds(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function sortStudentGroupsById(groups) {
  if (!Array.isArray(groups)) return [];
  groups.sort((a, b) => compareEnrollmentIds(a.enrollmentNo, b.enrollmentNo));
  groups.forEach((g) => {
    if (Array.isArray(g.certificates)) {
      g.certificates.sort((c1, c2) => (Number(c1.certNumber) || 0) - (Number(c2.certNumber) || 0));
    }
  });
  return groups;
}

const hydratedSemesters = new Set();

/**
 * On ephemeral serverless platforms (Vercel /tmp), hydrate a semester's records
 * from its Google Sheet once per warm container so existing records are preserved.
 */
async function ensureSemesterHydrated(semester, baseUrl = 'http://localhost:3000') {
  if (!process.env.VERCEL) return;
  const semKey = String(Number(semester));
  if (hydratedSemesters.has(semKey)) return;
  if (!getSafeGoogleStatus().connected) return;

  try {
    const db = loadSubmissions();
    if (!db.semesters[semKey] || db.semesters[semKey].length === 0) {
      const remoteGroups = await readSemesterFromGoogleSheet(Number(semester));
      if (Array.isArray(remoteGroups) && remoteGroups.length > 0) {
        db.semesters[semKey] = sortStudentGroupsById(remoteGroups);
        saveSubmissions(db);
        await generateSemesterExcel({
          semester: Number(semester),
          studentGroups: db.semesters[semKey],
          outputPath: getExcelFilePath(Number(semester)),
          baseUrl,
        });
      }
    }
    hydratedSemesters.add(semKey);
  } catch (err) {
    try {
      const msg = formatGoogleError(err);
      const cfg = loadGoogleConfig();
      cfg.lastError = `Google hydration error: ${msg}`;
      saveGoogleConfig(cfg);
    } catch {
      // ignore
    }
  }
}

/**
 * Ensure all 8 Drive folders, data files, and 8 Excel files exist.
 */
async function initializeStorage(baseUrl = 'http://localhost:3000') {
  fs.mkdirSync(DRIVE_ROOT, { recursive: true });
  fs.mkdirSync(EXCEL_ROOT, { recursive: true });
  fs.mkdirSync(DATA_ROOT, { recursive: true });

  for (let sem = 1; sem <= 8; sem += 1) {
    fs.mkdirSync(getDriveFolderPath(sem), { recursive: true });
  }

  if (!fs.existsSync(SUBMISSIONS_FILE)) {
    saveSubmissions({ semesters: createEmptySemestersMap() });
  }

  if (!fs.existsSync(ACADEMIC_CONFIG_FILE)) {
    saveAcademicConfig(createDefaultConfigStore());
  }

  const db = loadSubmissions();
  for (let sem = 1; sem <= 8; sem += 1) {
    const excelPath = getExcelFilePath(sem);
    if (!fs.existsSync(excelPath)) {
      await generateSemesterExcel({
        semester: sem,
        studentGroups: db.semesters[String(sem)] || [],
        outputPath: excelPath,
        baseUrl,
      });
    }
  }
}

/**
 * Add one or more certificates for a student into a specific semester.
 * Preserves immutable historical academic context per certificate:
 * - batchYear, activityAcademicYear, activitySemester, activityPeriod,
 *   certificateIssueDate, activityDate
 * Future student progression never alters historical certificate records.
 */
async function addStudentCertificates({
  firstName,
  middleName,
  lastName,
  studentName,
  enrollmentNo,
  batchYear: providedBatchYear,
  program,
  department,
  semester,
  certificates,
  referenceDate = new Date(),
  baseUrl = 'http://localhost:3000',
}) {
  const sem = Number(semester);
  if (sem < 1 || sem > 8) {
    throw new Error(`Invalid semester: ${semester}`);
  }

  await ensureSemesterHydrated(sem, baseUrl);

  const normalizedEnroll = String(enrollmentNo || '').replace(/\s+/g, '').toUpperCase();
  const cleanName = String(studentName || '').trim();
  const batchYear =
    providedBatchYear !== undefined && providedBatchYear !== null && providedBatchYear !== ''
      ? Number(providedBatchYear)
      : parseBatchFromEnrollment(normalizedEnroll);

  const configStore = loadAcademicConfig();
  const override = configStore.studentOverrides[normalizedEnroll] || null;
  const currentStatus = batchYear
    ? calculateBatchStatus(batchYear, referenceDate, {
        program: program || 'B.Tech',
        override,
        config: configStore.calendar,
      })
    : null;
  const activityPeriodInfo = batchYear
    ? getSemesterPeriodForBatch(batchYear, sem, configStore.calendar)
    : null;

  const db = loadSubmissions();
  const semList = db.semesters[String(sem)];

  let studentGroup = semList.find(
    (item) => item.enrollmentNo.toUpperCase() === normalizedEnroll
  );

  if (!studentGroup) {
    studentGroup = {
      enrollmentNo: normalizedEnroll,
      firstName: firstName || '',
      middleName: middleName || '',
      lastName: lastName || '',
      studentName: cleanName,
      batchYear,
      program: (program || 'B.Tech').trim(),
      department: (department || 'EC').trim().toUpperCase(),
      semester: sem,
      activityAcademicYear: Math.ceil(sem / 2),
      certificates: [],
      updatedAt: new Date().toISOString(),
    };
    semList.push(studentGroup);
  } else {
    studentGroup.firstName = firstName || studentGroup.firstName || '';
    studentGroup.middleName = middleName !== undefined ? middleName : (studentGroup.middleName || '');
    studentGroup.lastName = lastName || studentGroup.lastName || '';
    studentGroup.studentName = cleanName || studentGroup.studentName;
    studentGroup.program = (program || studentGroup.program).trim();
    studentGroup.department = (department || studentGroup.department).trim().toUpperCase();
    studentGroup.batchYear = batchYear || studentGroup.batchYear;
    studentGroup.updatedAt = new Date().toISOString();
  }

  const driveFolder = getDriveFolderPath(sem);
  fs.mkdirSync(driveFolder, { recursive: true });

  const existingMaxCert = studentGroup.certificates.reduce(
    (max, c) => Math.max(max, Number(c.certNumber) || 0),
    0
  );

  const savedCerts = [];
  for (let idx = 0; idx < certificates.length; idx += 1) {
    const cert = certificates[idx];
    const certNumber = existingMaxCert + idx + 1;
    const storedFileName = buildCertificateFilename({
      studentName: studentGroup.studentName,
      enrollmentNo: studentGroup.enrollmentNo,
      certNumber,
      originalFilename: cert.file.originalname,
    });

    const destPath = path.join(driveFolder, storedFileName);
    fs.writeFileSync(destPath, cert.file.buffer);

    const relativeUrl = `/drive/Semester_${sem}/${encodeURIComponent(storedFileName)}`;
    const durationFrom = String(cert.durationFrom || '').trim();
    const durationTo = String(cert.durationTo || '').trim();
    const issueDate = String(cert.issueDate || durationTo || '').trim();
    const activityDate = String(cert.activityDate || durationTo || durationFrom || '').trim();

    const certEntry = {
      id: `${normalizedEnroll}_S${sem}_C${certNumber}_${Date.now()}_${idx}`,
      certNumber,
      storedFileName,
      originalFileName: cert.file.originalname,
      mimeType: cert.file.mimetype,
      sizeBytes: cert.file.size,
      driveRelativePath: `storage/drive/Semester_${sem}/${storedFileName}`,
      driveUrl: relativeUrl,
      googleDriveFileId: null,
      googleDriveUrl: null,
      courseTitle: String(cert.courseTitle || '').trim(),
      platform: String(cert.platform || '').trim(),
      durationFrom,
      durationTo,
      certificateIssueDate: issueDate,
      activityDate,
      batchYear,
      activitySemester: sem,
      activityAcademicYear: Math.ceil(sem / 2),
      activityPeriod: activityPeriodInfo ? activityPeriodInfo.period : null,
      recordedCurrentSemester: currentStatus ? currentStatus.semester : sem,
      recordedCurrentYear: currentStatus ? currentStatus.yearOfStudy : Math.ceil(sem / 2),
      hours: cert.hours !== '' && cert.hours !== undefined ? Number(cert.hours) : 0,
      credits: cert.credits !== '' && cert.credits !== undefined ? Number(cert.credits) : 0,
      partOfCurriculum: String(cert.partOfCurriculum || 'No').trim(),
      uploadedAt: new Date().toISOString(),
    };

    studentGroup.certificates.push(certEntry);
    savedCerts.push({
      certEntry,
      buffer: cert.file.buffer,
    });
  }

  sortStudentGroupsById(semList);

  let googleSync = { synced: false, sheetUrl: null, error: null };
  if (getSafeGoogleStatus().connected) {
    try {
      for (const item of savedCerts) {
        const uploaded = await uploadCertificateToDrive({
          semester: sem,
          fileName: item.certEntry.storedFileName,
          mimeType: item.certEntry.mimeType,
          buffer: item.buffer,
        });
        if (uploaded) {
          item.certEntry.googleDriveFileId = uploaded.fileId;
          item.certEntry.googleDriveUrl = uploaded.webViewLink;
        }
      }
      const sheetRes = await syncSemesterToGoogleSheet({
        semester: sem,
        studentGroups: semList,
        baseUrl,
      });
      googleSync = {
        synced: true,
        sheetUrl: sheetRes ? sheetRes.spreadsheetUrl : null,
        error: null,
      };
    } catch (err) {
      const msg = formatGoogleError(err);
      const cfg = loadGoogleConfig();
      cfg.lastError = msg;
      saveGoogleConfig(cfg);
      googleSync = { synced: false, sheetUrl: null, error: msg };
      if (process.env.VERCEL) {
        for (const item of savedCerts) {
          if (item.certEntry.googleDriveFileId) {
            await deleteCertificateFromDrive(item.certEntry.googleDriveFileId).catch(() => {});
          }
          const tempPath = path.join(driveFolder, item.certEntry.storedFileName);
          if (fs.existsSync(tempPath)) {
            fs.unlinkSync(tempPath);
          }
        }
        throw new Error(
          `Google Drive / Google Sheets sync failed (${msg}). Entry was not recorded.`
        );
      }
    }
  }

  saveSubmissions(db);

  const excelPath = getExcelFilePath(sem);
  await generateSemesterExcel({
    semester: sem,
    studentGroups: semList,
    outputPath: excelPath,
    baseUrl,
  });

  return {
    student: studentGroup,
    addedCertificates: savedCerts.map(({ certEntry }) => ({
      ...certEntry,
      fullUrl: certEntry.googleDriveUrl || `${baseUrl}${certEntry.driveUrl}`,
    })),
    excelFile: `SEM_${sem}_Certificates.xlsx`,
    googleSync,
  };
}

/**
 * Delete a single certificate by ID and regenerate that semester's Excel + Google Sheet.
 */
async function deleteCertificate(semester, certId, baseUrl = 'http://localhost:3000') {
  const sem = Number(semester);
  await ensureSemesterHydrated(sem, baseUrl);
  const db = loadSubmissions();
  const semList = db.semesters[String(sem)] || [];

  let removed = null;
  for (let i = semList.length - 1; i >= 0; i -= 1) {
    const group = semList[i];
    const certIdx = group.certificates.findIndex((c) => c.id === certId);
    if (certIdx !== -1) {
      removed = group.certificates.splice(certIdx, 1)[0];
      const filePath = path.join(getDriveFolderPath(sem), removed.storedFileName);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      if (group.certificates.length === 0) {
        semList.splice(i, 1);
      }
      break;
    }
  }

  if (!removed) return null;

  sortStudentGroupsById(semList);

  if (getSafeGoogleStatus().connected) {
    try {
      if (removed.googleDriveFileId) {
        await deleteCertificateFromDrive(removed.googleDriveFileId);
      }
      await syncSemesterToGoogleSheet({
        semester: sem,
        studentGroups: semList,
        baseUrl,
      });
    } catch (err) {
      const cfg = loadGoogleConfig();
      cfg.lastError = err.message;
      saveGoogleConfig(cfg);
    }
  }

  saveSubmissions(db);
  await generateSemesterExcel({
    semester: sem,
    studentGroups: semList,
    outputPath: getExcelFilePath(sem),
    baseUrl,
  });

  return removed;
}

/**
 * Provision all 8 Google Drive folders & 8 Google Sheets and sync all existing local records.
 */
async function syncAllLocalRecordsToGoogle(baseUrl = 'http://localhost:3000') {
  await provisionDriveAndSheets();
  const db = loadSubmissions();
  const results = [];

  for (let sem = 1; sem <= 8; sem += 1) {
    const semList = db.semesters[String(sem)] || [];
    let uploadedCount = 0;

    for (const group of semList) {
      for (const cert of group.certificates || []) {
        if (!cert.googleDriveFileId) {
          const localPath = path.join(getDriveFolderPath(sem), cert.storedFileName);
          if (fs.existsSync(localPath)) {
            const buffer = fs.readFileSync(localPath);
            const uploaded = await uploadCertificateToDrive({
              semester: sem,
              fileName: cert.storedFileName,
              mimeType: cert.mimeType || 'application/pdf',
              buffer,
            });
            if (uploaded) {
              cert.googleDriveFileId = uploaded.fileId;
              cert.googleDriveUrl = uploaded.webViewLink;
              uploadedCount += 1;
            }
          }
        }
      }
    }

    const sheetRes = await syncSemesterToGoogleSheet({
      semester: sem,
      studentGroups: sortStudentGroupsById(semList),
      baseUrl,
    });

    await generateSemesterExcel({
      semester: sem,
      studentGroups: sortStudentGroupsById(semList),
      outputPath: getExcelFilePath(sem),
      baseUrl,
    });

    results.push({
      semester: sem,
      students: semList.length,
      uploadedToDrive: uploadedCount,
      spreadsheetUrl: sheetRes ? sheetRes.spreadsheetUrl : null,
    });
  }

  saveSubmissions(db);
  return results;
}

function getSemesterSummary(semester, referenceDate = new Date()) {
  const sem = Number(semester);
  const db = loadSubmissions();
  const configStore = loadAcademicConfig();
  const groups = sortStudentGroupsById([...(db.semesters[String(sem)] || [])]).map((group) => {
    const override = configStore.studentOverrides[group.enrollmentNo.toUpperCase()] || null;
    const dynamicCurrent = group.batchYear
      ? calculateBatchStatus(group.batchYear, referenceDate, {
          program: group.program || 'B.Tech',
          override,
          config: configStore.calendar,
        })
      : null;

    return {
      ...group,
      currentAcademicStatus: dynamicCurrent,
    };
  });

  const driveFolder = getDriveFolderPath(sem);
  const excelPath = getExcelFilePath(sem);

  const rawFiles = fs.existsSync(driveFolder)
    ? fs.readdirSync(driveFolder).filter((f) => !f.startsWith('.'))
    : [];

  // Order Drive files in the same ascending ID + Cert# sequence as the sheets
  const orderedFromGroups = [];
  const seen = new Set();
  groups.forEach((g) => {
    (g.certificates || []).forEach((c) => {
      if (rawFiles.includes(c.storedFileName) && !seen.has(c.storedFileName)) {
        orderedFromGroups.push(c.storedFileName);
        seen.add(c.storedFileName);
      }
    });
  });
  const remaining = rawFiles.filter((f) => !seen.has(f)).sort(compareEnrollmentIds);
  const driveFiles = [...orderedFromGroups, ...remaining];

  return {
    semester: sem,
    yearOfStudy: Math.ceil(sem / 2),
    studentCount: groups.length,
    certificateCount: groups.reduce((acc, g) => acc + g.certificates.length, 0),
    driveFolderName: `Semester_${sem}`,
    driveFolderPath: driveFolder,
    driveFileCount: driveFiles.length,
    driveFiles,
    excelFileName: `SEM_${sem}_Certificates.xlsx`,
    excelExists: fs.existsSync(excelPath),
    students: groups,
  };
}

function getAllSemestersOverview(referenceDate = new Date()) {
  const overview = [];
  for (let s = 1; s <= 8; s += 1) {
    overview.push(getSemesterSummary(s, referenceDate));
  }
  return overview;
}

/**
 * Generate a single combined PDF containing every certificate of a semester
 * arranged in exact student & certificate sequence matching the Excel/Google Sheet.
 */
async function buildCombinedSemesterPdf(semester) {
  const sem = Number(semester);
  const summary = getSemesterSummary(sem);
  if (!summary.certificateCount) {
    return null;
  }

  const driveFolder = getDriveFolderPath(sem);
  const buffer = await generateMergedSemesterPdf({
    semester: sem,
    studentGroups: summary.students,
    readCertificateBuffer: async (cert) => {
      const safeName = cert.storedFileName ? path.basename(cert.storedFileName) : '';
      if (safeName) {
        const localPath = path.join(driveFolder, safeName);
        if (fs.existsSync(localPath)) {
          return fs.readFileSync(localPath);
        }
      }
      if (cert.googleDriveFileId) {
        const remoteBuf = await downloadCertificateFromDrive(cert.googleDriveFileId);
        if (remoteBuf) return remoteBuf;
      }
      throw new Error(`File missing from storage and Google Drive (${safeName || 'unknown'}).`);
    },
  });

  return {
    buffer,
    fileName: `SEM_${sem}_All_Certificates.pdf`,
    certificateCount: summary.certificateCount,
  };
}

module.exports = {
  ROOT_STORAGE,
  DRIVE_ROOT,
  EXCEL_ROOT,
  ACADEMIC_CONFIG_FILE,
  getDriveFolderPath,
  getExcelFilePath,
  buildCertificateFilename,
  loadAcademicConfig,
  saveAcademicConfig,
  getStudentOverride,
  setStudentOverride,
  deleteStudentOverride,
  loadSubmissions,
  initializeStorage,
  addStudentCertificates,
  deleteCertificate,
  getSemesterSummary,
  getAllSemestersOverview,
  buildCombinedSemesterPdf,
  syncAllLocalRecordsToGoogle,
  ensureSemesterHydrated,
};
