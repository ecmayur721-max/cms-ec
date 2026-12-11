/**
 * Shared validation & normalization helpers for Student ID (Enrollment No.)
 * and structured Student Name (First Name, Middle Name, Last Name).
 */

const ENROLLMENT_REGEX = /^\d{2}[A-Z]{2,5}\d{2,4}$/;
const NAME_PART_REGEX = /^[A-Za-z][A-Za-z\s'-]{1,39}$/;
const MIDDLE_NAME_REGEX = /^[A-Za-z][A-Za-z\s'-]{0,39}$/;

function normalizeEnrollmentNo(raw) {
  return String(raw || '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function validateEnrollmentNo(raw) {
  const normalized = normalizeEnrollmentNo(raw);
  if (!normalized) {
    return {
      valid: false,
      error: 'Enrollment No. (ID No.) is required.',
    };
  }
  if (!ENROLLMENT_REGEX.test(normalized)) {
    return {
      valid: false,
      error:
        'Invalid Enrollment No. format. Use format like 24EC001 (2-digit batch year + department letters + roll digits).',
    };
  }
  return {
    valid: true,
    enrollmentNo: normalized,
  };
}

function toTitleCase(str) {
  return String(str || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function validateStudentName({ firstName, middleName, lastName, studentName }) {
  const hasStructured =
    firstName !== undefined || middleName !== undefined || lastName !== undefined;

  if (hasStructured) {
    const f = String(firstName || '').trim().replace(/\s+/g, ' ');
    const m = String(middleName || '').trim().replace(/\s+/g, ' ');
    const l = String(lastName || '').trim().replace(/\s+/g, ' ');

    if (!f || !NAME_PART_REGEX.test(f)) {
      return {
        valid: false,
        error: 'First Name is required (minimum 2 letters, alphabets only).',
      };
    }
    if (m && !MIDDLE_NAME_REGEX.test(m)) {
      return {
        valid: false,
        error: 'Middle Name must contain alphabets only (no numbers or special symbols).',
      };
    }
    if (!l || !NAME_PART_REGEX.test(l)) {
      return {
        valid: false,
        error: 'Last Name is required (minimum 2 letters, alphabets only).',
      };
    }

    const first = toTitleCase(f);
    const middle = m ? toTitleCase(m) : '';
    const last = toTitleCase(l);
    const fullName = [first, middle, last].filter(Boolean).join(' ');

    return {
      valid: true,
      firstName: first,
      middleName: middle,
      lastName: last,
      fullName,
    };
  }

  const rawFull = String(studentName || '').trim().replace(/\s+/g, ' ');
  const parts = rawFull.split(' ').filter(Boolean);
  if (parts.length < 2) {
    return {
      valid: false,
      error: 'Full student name must include at least First Name and Last Name.',
    };
  }
  if (!parts.every((p) => /^[A-Za-z'-]{1,40}$/.test(p)) || parts[0].length < 2 || parts[parts.length - 1].length < 2) {
    return {
      valid: false,
      error: 'Student name must contain alphabets only (no numbers or special symbols).',
    };
  }

  const first = toTitleCase(parts[0]);
  const last = toTitleCase(parts[parts.length - 1]);
  const middle = parts.length > 2 ? toTitleCase(parts.slice(1, -1).join(' ')) : '';

  return {
    valid: true,
    firstName: first,
    middleName: middle,
    lastName: last,
    fullName: [first, middle, last].filter(Boolean).join(' '),
  };
}

const MIN_CERT_YEAR = 2015;
const MAX_CERT_YEAR = 2035;

/**
 * Validate YYYY-MM-DD as a real calendar date within allowed year bounds.
 */
function isValidCalendarDate(dateStr, minYear = MIN_CERT_YEAR, maxYear = MAX_CERT_YEAR) {
  const s = String(dateStr || '').trim();
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < minYear || year > maxYear || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

/**
 * Validate certificate durationFrom, durationTo, and optional issueDate.
 */
function validateCertificateDates({ durationFrom, durationTo, issueDate }, certIndex = 1) {
  const from = String(durationFrom || '').trim();
  const to = String(durationTo || '').trim();
  const issue = String(issueDate || '').trim();

  if (!isValidCalendarDate(from)) {
    return {
      valid: false,
      error: `Certificate #${certIndex}: Course Duration From must be a valid date between ${MIN_CERT_YEAR} and ${MAX_CERT_YEAR}.`,
    };
  }
  if (!isValidCalendarDate(to)) {
    return {
      valid: false,
      error: `Certificate #${certIndex}: Course Duration To must be a valid date between ${MIN_CERT_YEAR} and ${MAX_CERT_YEAR}.`,
    };
  }
  if (from > to) {
    return {
      valid: false,
      error: `Certificate #${certIndex}: Course Duration From (${from}) cannot be later than Course Duration To (${to}).`,
    };
  }
  if (issue && !isValidCalendarDate(issue)) {
    return {
      valid: false,
      error: `Certificate #${certIndex}: Certificate Issue Date must be a valid date between ${MIN_CERT_YEAR} and ${MAX_CERT_YEAR}.`,
    };
  }
  return { valid: true };
}

module.exports = {
  ENROLLMENT_REGEX,
  MIN_CERT_YEAR,
  MAX_CERT_YEAR,
  normalizeEnrollmentNo,
  validateEnrollmentNo,
  toTitleCase,
  validateStudentName,
  isValidCalendarDate,
  validateCertificateDates,
};
