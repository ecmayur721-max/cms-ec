/**
 * Dynamic Academic Batch, Year, and Semester Management Engine
 *
 * All calendar evaluations use the Asia/Kolkata time zone consistently so
 * semester transitions occur automatically on:
 * - January 1 (00:00 IST): Odd -> Even semester
 * - June 1 (00:00 IST): Even -> Next Odd semester & Academic Year
 *
 * Default Undergraduate (4-year / 8-semester) progression:
 * - June–December: Current Semester = 2 * (CalendarYear - AdmissionYear) + 1
 * - January–May:   Current Semester = 2 * (CalendarYear - AdmissionYear)
 * - Year of Study = Math.ceil(Current Semester / 2)
 */

const DEFAULT_CALENDAR_CONFIG = {
  timeZone: 'Asia/Kolkata',
  oddStartMonth: 6, // June
  evenStartMonth: 1, // January
  programDurations: {
    'B.Tech': 8,
    'M.Tech': 4,
    Diploma: 6,
  },
  defaultTotalSemesters: 8,
};

const SEMESTER_ORDINALS = {
  1: '1st',
  2: '2nd',
  3: '3rd',
  4: '4th',
  5: '5th',
  6: '6th',
  7: '7th',
  8: '8th',
};

const YEAR_NAMES = {
  1: 'First Year',
  2: 'Second Year',
  3: 'Third Year',
  4: 'Fourth Year',
  5: 'Fifth Year',
};

const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function getSemesterOrdinal(sem) {
  return SEMESTER_ORDINALS[Number(sem)] || `${sem}th`;
}

function getYearName(yearNum) {
  return YEAR_NAMES[Number(yearNum)] || `Year ${yearNum}`;
}

/**
 * Extract calendar year, month (1..12), and day (1..31) in Asia/Kolkata.
 * Accepts Date, ISO timestamp, or YYYY-MM-DD string.
 * Note: YYYY-MM-DD strings are interpreted as noon IST so there is never an off-by-one shift.
 */
function getKolkataDateParts(referenceDate = new Date(), timeZone = 'Asia/Kolkata') {
  let dateObj;
  if (referenceDate instanceof Date) {
    dateObj = referenceDate;
  } else if (typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate.trim())) {
    dateObj = new Date(`${referenceDate.trim()}T12:00:00+05:30`);
  } else {
    dateObj = new Date(referenceDate);
  }

  if (Number.isNaN(dateObj.getTime())) {
    throw new Error(`Invalid reference date: ${referenceDate}`);
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const parts = formatter.formatToParts(dateObj);
  const map = {};
  parts.forEach((p) => {
    if (p.type !== 'literal') map[p.type] = parseInt(p.value, 10);
  });

  return {
    year: map.year,
    month: map.month,
    day: map.day,
    isoDate: `${map.year}-${String(map.month).padStart(2, '0')}-${String(map.day).padStart(2, '0')}`,
  };
}

function getMaxSemestersForProgram(program = 'B.Tech', config = DEFAULT_CALENDAR_CONFIG) {
  const durations = (config && config.programDurations) || DEFAULT_CALENDAR_CONFIG.programDurations;
  const normalized = String(program || 'B.Tech').trim().toLowerCase();
  for (const [key, val] of Object.entries(durations)) {
    if (key.toLowerCase() === normalized) return Number(val);
  }
  return (config && config.defaultTotalSemesters) || 8;
}

/**
 * Extract 4-digit admission batch year from an enrollment number like "24EC001",
 * "24 EC 001", or "26EC015".
 * Returns null if no leading 2-digit batch prefix is found.
 */
function parseBatchFromEnrollment(enrollmentNo) {
  if (!enrollmentNo || typeof enrollmentNo !== 'string') return null;
  const compact = enrollmentNo.replace(/\s+/g, '').toUpperCase();
  const match = compact.match(/^(\d{2})(?:[A-Z]|$)/);
  if (!match) return null;
  const twoDigit = parseInt(match[1], 10);
  if (Number.isNaN(twoDigit)) return null;
  return 2000 + twoDigit;
}

/**
 * Resolve effective academic status for a batch (and optional student override)
 * at a given referenceDate in Asia/Kolkata.
 */
function calculateBatchStatus(batchYear, referenceDate = new Date(), options = {}) {
  const config = { ...DEFAULT_CALENDAR_CONFIG, ...(options.config || {}) };
  const maxSemesters = options.maxSemesters || getMaxSemestersForProgram(options.program, config);
  const override = options.override || null;

  const { year, month, day, isoDate } = getKolkataDateParts(referenceDate, config.timeZone);
  const oddStart = Number(config.oddStartMonth) || 6;
  const evenStart = Number(config.evenStartMonth) || 1;

  let rawSemester;
  let termWindow;
  let isOddTerm;

  if (oddStart > evenStart) {
    isOddTerm = month >= oddStart || month < evenStart;
  } else {
    isOddTerm = month >= oddStart && month < evenStart;
  }

  if (isOddTerm) {
    // June through December (default)
    const diff = year - Number(batchYear);
    rawSemester = 2 * diff + 1;
    termWindow = `${MONTH_NAMES_SHORT[oddStart - 1]} - Dec ${year}`;
  } else {
    // January through May (default)
    const diff = year - Number(batchYear);
    rawSemester = 2 * diff;
    const endMonth = oddStart - 1 >= 1 ? oddStart - 1 : 12;
    termWindow = `${MONTH_NAMES_SHORT[evenStart - 1]} - ${MONTH_NAMES_SHORT[endMonth - 1]} ${year}`;
  }

  let effectiveSemester = rawSemester;
  let overrideApplied = null;

  if (override) {
    // Support delayed progression / academic break (semesterOffset), lateral entry, or forced semester
    if (override.forcedSemester !== undefined && override.forcedSemester !== null) {
      effectiveSemester = Number(override.forcedSemester);
    } else if (override.semesterOffset) {
      effectiveSemester = rawSemester + Number(override.semesterOffset);
    }
    overrideApplied = {
      type: override.type || 'administrative',
      reason: override.reason || '',
      allowHistoricalSubmission: Boolean(override.allowHistoricalSubmission),
      inactive: Boolean(override.inactive),
      lateralEntry: Boolean(override.lateralEntry),
      startSemester: override.startSemester ? Number(override.startSemester) : 1,
    };
  }

  const academicYearOfStudy = Math.ceil(effectiveSemester / 2);

  let status = 'active';
  if (overrideApplied && overrideApplied.inactive) {
    status = 'inactive';
  } else if (effectiveSemester <= 0) {
    status = 'upcoming';
  } else if (effectiveSemester > maxSemesters) {
    status = 'graduated';
  }

  const minAllowedSemester =
    overrideApplied && overrideApplied.lateralEntry
      ? overrideApplied.startSemester || 3
      : 1;

  const allowedSemesters = [];
  if (status === 'active') {
    for (let s = minAllowedSemester; s <= Math.min(effectiveSemester, maxSemesters); s += 1) {
      allowedSemesters.push(s);
    }
  } else if (status === 'graduated' && overrideApplied && overrideApplied.allowHistoricalSubmission) {
    for (let s = minAllowedSemester; s <= maxSemesters; s += 1) {
      allowedSemesters.push(s);
    }
  }

  return {
    batchYear: Number(batchYear),
    batchShort: String(batchYear).slice(-2),
    program: options.program || 'B.Tech',
    maxSemesters,
    timeZone: config.timeZone,
    referenceDate: isoDate,
    referenceYear: year,
    referenceMonth: month,
    referenceDay: day,
    standardSemester: rawSemester,
    semester: effectiveSemester,
    semesterOrdinal:
      effectiveSemester >= 1 && effectiveSemester <= maxSemesters
        ? getSemesterOrdinal(effectiveSemester)
        : null,
    yearOfStudy: academicYearOfStudy,
    yearName: academicYearOfStudy >= 1 ? getYearName(academicYearOfStudy) : null,
    termWindow,
    status,
    allowedSemesters,
    override: overrideApplied,
  };
}

/**
 * Given a batchYear and a specific semester (1..maxSemesters), return the calendar period
 * and study year for that semester.
 */
function getSemesterPeriodForBatch(batchYear, semester, config = DEFAULT_CALENDAR_CONFIG) {
  const sem = Number(semester);
  if (sem < 1 || Number.isNaN(sem)) {
    throw new Error(`Semester must be a positive integer, received ${semester}`);
  }
  const oddStart = Number(config.oddStartMonth) || 6;
  const evenStart = Number(config.evenStartMonth) || 1;
  const endEvenMonth = oddStart - 1 >= 1 ? oddStart - 1 : 12;

  const yearOfStudy = Math.ceil(sem / 2);
  const isOdd = sem % 2 === 1;
  const calendarYear = isOdd ? Number(batchYear) + (sem - 1) / 2 : Number(batchYear) + sem / 2;
  const period = isOdd
    ? `${MONTH_NAMES_SHORT[oddStart - 1]} - Dec ${calendarYear}`
    : `${MONTH_NAMES_SHORT[evenStart - 1]} - ${MONTH_NAMES_SHORT[endEvenMonth - 1]} ${calendarYear}`;

  return {
    batchYear: Number(batchYear),
    batchShort: String(batchYear).slice(-2),
    semester: sem,
    semesterOrdinal: getSemesterOrdinal(sem),
    yearOfStudy,
    yearName: getYearName(yearOfStudy),
    calendarYear,
    period,
  };
}

/**
 * Generate the full N-semester academic roadmap for a batch.
 */
function getBatchRoadmap(batchYear, referenceDate = new Date(), options = {}) {
  const current = calculateBatchStatus(batchYear, referenceDate, options);
  const semesters = [];
  for (let sem = 1; sem <= current.maxSemesters; sem += 1) {
    const info = getSemesterPeriodForBatch(batchYear, sem, options.config);
    let state = 'upcoming';
    if (current.semester > sem) {
      state = 'completed';
    } else if (current.semester === sem) {
      state = 'current';
    }
    semesters.push({
      ...info,
      state,
    });
  }
  return {
    batchYear: Number(batchYear),
    batchShort: String(batchYear).slice(-2),
    current,
    semesters,
  };
}

/**
 * Dynamically discover all currently active admission batches at referenceDate
 * with zero hardcoded years.
 */
function getActiveBatches(referenceDate = new Date(), options = {}) {
  const config = { ...DEFAULT_CALENDAR_CONFIG, ...(options.config || {}) };
  const maxSemesters = options.maxSemesters || getMaxSemestersForProgram(options.program, config);
  const { year } = getKolkataDateParts(referenceDate, config.timeZone);
  const maxYears = Math.ceil(maxSemesters / 2);

  // Scan sufficient window around current calendar year to catch all active batches
  const active = [];
  for (let b = year - maxYears - 1; b <= year + 1; b += 1) {
    const status = calculateBatchStatus(b, referenceDate, { ...options, config, maxSemesters });
    if (status.status === 'active') {
      active.push(status);
    }
  }
  // Sort newest admission batch first or chronological (oldest to newest: Sem 7 -> Sem 5 -> Sem 3 -> Sem 1)
  active.sort((a, b) => a.batchYear - b.batchYear);
  return active;
}

/**
 * Determine which batches are currently active in each semester at referenceDate.
 */
function getActiveBatchesBySemester(referenceDate = new Date(), batchYears = null, options = {}) {
  const config = { ...DEFAULT_CALENDAR_CONFIG, ...(options.config || {}) };
  const { year, isoDate } = getKolkataDateParts(referenceDate, config.timeZone);
  const maxSemesters = options.maxSemesters || 8;

  const years =
    batchYears ||
    Array.from({ length: 7 }, (_, i) => year - 4 + i);

  const bySemester = {};
  for (let s = 1; s <= maxSemesters; s += 1) {
    bySemester[s] = [];
  }

  const batchSummaries = years.map((b) => {
    const status = calculateBatchStatus(b, referenceDate, { ...options, config, maxSemesters });
    if (status.status === 'active' && bySemester[status.semester]) {
      bySemester[status.semester].push(status);
    }
    return status;
  });

  return {
    referenceDate: isoDate,
    timeZone: config.timeZone,
    bySemester,
    batches: batchSummaries,
  };
}

/**
 * Authoritative academic validation for certificate submissions & student forms.
 * Rejects future batches, graduated/inactive batches (unless admin override),
 * and future semesters (> currentSemester).
 */
function validateAcademicSelection({
  enrollmentNo,
  batchYear,
  program = 'B.Tech',
  targetSemester,
  referenceDate = new Date(),
  override = null,
  config = DEFAULT_CALENDAR_CONFIG,
}) {
  const resolvedBatch =
    batchYear !== undefined && batchYear !== null && batchYear !== ''
      ? Number(batchYear)
      : parseBatchFromEnrollment(enrollmentNo);

  if (!resolvedBatch || Number.isNaN(resolvedBatch)) {
    return {
      valid: false,
      code: 'INVALID_BATCH',
      error: 'Unable to determine admission batch. Provide a valid Enrollment No. (e.g., 24EC001) or Admission Batch.',
    };
  }

  // If enrollment number has a 2-digit batch prefix AND batchYear was explicitly sent, ensure they match
  const enrollBatch = parseBatchFromEnrollment(enrollmentNo);
  if (enrollBatch && batchYear && Number(batchYear) !== enrollBatch) {
    return {
      valid: false,
      code: 'BATCH_ENROLLMENT_MISMATCH',
      error: `Enrollment No. (${enrollmentNo.toUpperCase()}) belongs to the ${enrollBatch} batch, which does not match selected batch ${batchYear}.`,
    };
  }

  const maxSemesters = getMaxSemestersForProgram(program, config);
  const status = calculateBatchStatus(resolvedBatch, referenceDate, {
    program,
    maxSemesters,
    override,
    config,
  });

  if (status.status === 'inactive') {
    return {
      valid: false,
      code: 'INACTIVE_STUDENT',
      error: `Student ${enrollmentNo || resolvedBatch} is currently marked inactive.`,
      status,
    };
  }

  if (status.status === 'upcoming') {
    return {
      valid: false,
      code: 'FUTURE_BATCH',
      error: `Admission batch ${resolvedBatch} has not commenced yet as of ${status.referenceDate} (${status.timeZone}).`,
      status,
    };
  }

  if (
    status.status === 'graduated' &&
    !(status.override && status.override.allowHistoricalSubmission)
  ) {
    return {
      valid: false,
      code: 'COMPLETED_PROGRAM',
      error: `Batch ${resolvedBatch} has completed the ${maxSemesters}-semester ${program} program (expected semester ${status.semester}).`,
      status,
    };
  }

  const semNum = Number(targetSemester);
  if (Number.isNaN(semNum) || semNum < 1 || semNum > maxSemesters) {
    return {
      valid: false,
      code: 'OUT_OF_RANGE_SEMESTER',
      error: `Semester must be between 1 and ${maxSemesters} for ${program}.`,
      status,
    };
  }

  if (!status.allowedSemesters.includes(semNum)) {
    return {
      valid: false,
      code: 'INVALID_SEMESTER_FOR_BATCH',
      error: `Semester ${semNum} is not permitted for ${resolvedBatch} batch (current: Semester ${status.semester}; allowed: ${status.allowedSemesters.join(', ')}).`,
      status,
    };
  }

  const activityPeriod = getSemesterPeriodForBatch(resolvedBatch, semNum, config);

  return {
    valid: true,
    status,
    activitySemester: semNum,
    activityAcademicYear: Math.ceil(semNum / 2),
    activityPeriod,
  };
}

module.exports = {
  DEFAULT_CALENDAR_CONFIG,
  getSemesterOrdinal,
  getYearName,
  getKolkataDateParts,
  getMaxSemestersForProgram,
  parseBatchFromEnrollment,
  calculateBatchStatus,
  getSemesterPeriodForBatch,
  getBatchRoadmap,
  getActiveBatches,
  getActiveBatchesBySemester,
  validateAcademicSelection,
};
