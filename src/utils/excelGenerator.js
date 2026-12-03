const ExcelJS = require('exceljs');
const path = require('path');
const { getSemesterOrdinal } = require('./academicCalendar');

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Format YYYY-MM-DD (or ISO date string) as DD-MMM-YYYY matching SEM7_C1 (1).xlsx.
 */
function formatDateDDMMMYYYY(dateStr) {
  if (!dateStr) return '';
  const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = match[1];
    const monthIdx = parseInt(match[2], 10) - 1;
    const day = match[3];
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${day}-${MONTHS_SHORT[monthIdx]}-${year}`;
    }
  }
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return String(dateStr);
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mmm = MONTHS_SHORT[parsed.getMonth()];
  const yyyy = parsed.getFullYear();
  return `${dd}-${mmm}-${yyyy}`;
}

const HEADERS = [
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

const COL_WIDTHS = [
  9,  // Sr. No.
  24, // Student Name
  16, // Enrollment No.
  10, // Batch
  12, // Program
  12, // Semester
  13, // Department
  11, // Cert. No.
  36, // Certificate File Name
  38, // Course Title
  28, // Platform
  24, // From
  24, // To
  14, // Hours
  18, // Credit Earned
  20, // Part of Curriculum
  24, // Certificate Link
  24, // Certificate Issue Date
];

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FFD0D7DE' } },
  left: { style: 'thin', color: { argb: 'FFD0D7DE' } },
  bottom: { style: 'thin', color: { argb: 'FFD0D7DE' } },
  right: { style: 'thin', color: { argb: 'FFD0D7DE' } },
};

/**
 * Generate (or overwrite) the Excel workbook for a single semester (1..8).
 * Each student has ONE grouped entry (columns A..G merged across N rows),
 * while each of their N certificates appears as its own row in columns H..Q.
 */
async function generateSemesterExcel({
  semester,
  studentGroups,
  outputPath,
  baseUrl = 'http://localhost:3000',
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'EC Department Certificate Management System';
  wb.created = new Date();

  const semOrd = getSemesterOrdinal(semester);
  const yearOfStudy = Math.ceil(Number(semester) / 2);
  const sheetName = `Semester_${semester}`;
  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  // Row 1: Title banner
  ws.mergeCells(1, 1, 1, HEADERS.length);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `EC Department — ${semOrd} Semester (Year ${yearOfStudy}) Certificate Registry`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  // Row 2: Column headers
  const headerRow = ws.getRow(2);
  headerRow.height = 32;
  HEADERS.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF1F2937' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5EEF7' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });

  COL_WIDTHS.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });

  const orderedGroups = [...(studentGroups || [])].sort((a, b) =>
    String(a.enrollmentNo || '').localeCompare(String(b.enrollmentNo || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );

  let currentRow = 3;
  orderedGroups.forEach((student, groupIdx) => {
    const certs = student.certificates || [];
    if (certs.length === 0) return;

    const startRow = currentRow;
    const endRow = currentRow + certs.length - 1;
    const blockBg = groupIdx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC';

    certs.forEach((cert, certIdx) => {
      const row = ws.getRow(currentRow);
      row.height = 22;

      const preferredUrl = cert.googleDriveUrl || cert.driveUrl;
      const certUrl = preferredUrl
        ? preferredUrl.startsWith('http')
          ? preferredUrl
          : `${baseUrl}${preferredUrl}`
        : `${baseUrl}/drive/Semester_${semester}/${encodeURIComponent(cert.storedFileName)}`;

      const values = [
        certIdx === 0 ? groupIdx + 1 : null,
        certIdx === 0 ? student.studentName : null,
        certIdx === 0 ? student.enrollmentNo : null,
        certIdx === 0 ? (student.batchYear || '') : null,
        certIdx === 0 ? student.program : null,
        certIdx === 0 ? semOrd : null,
        certIdx === 0 ? student.department : null,
        cert.certNumber || certIdx + 1,
        cert.storedFileName,
        cert.courseTitle,
        cert.platform,
        formatDateDDMMMYYYY(cert.durationFrom),
        formatDateDDMMMYYYY(cert.durationTo),
        cert.hours !== '' && cert.hours !== undefined ? Number(cert.hours) : '',
        cert.credits !== '' && cert.credits !== undefined ? Number(cert.credits) : 0,
        cert.partOfCurriculum,
        {
          text: `Open Certificate (${cert.certNumber || certIdx + 1})`,
          hyperlink: certUrl,
          tooltip: `Open ${cert.storedFileName}`,
        },
        formatDateDDMMMYYYY(cert.certificateIssueDate || cert.durationTo),
      ];

      values.forEach((val, colIdx) => {
        const cell = row.getCell(colIdx + 1);
        cell.value = val;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: blockBg } };
        cell.border = THIN_BORDER;

        if (colIdx === 16) {
          // Hyperlink styling
          cell.font = {
            name: 'Calibri',
            size: 10.5,
            color: { argb: 'FF0563C1' },
            underline: true,
          };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF111827' } };
          const centeredCols = [0, 2, 3, 4, 5, 6, 7, 11, 12, 13, 14, 15, 17];
          cell.alignment = {
            vertical: 'middle',
            horizontal: centeredCols.includes(colIdx) ? 'center' : 'left',
            wrapText: true,
          };
        }
      });

      currentRow += 1;
    });

    // Merge columns A..G (1..7) vertically so the student appears as ONE entry
    if (endRow > startRow) {
      for (let col = 1; col <= 7; col += 1) {
        ws.mergeCells(startRow, col, endRow, col);
      }
    }
  });

  await wb.xlsx.writeFile(outputPath);
  return {
    outputPath: path.resolve(outputPath),
    studentCount: studentGroups.length,
    certificateCount: studentGroups.reduce((acc, g) => acc + g.certificates.length, 0),
  };
}

module.exports = {
  formatDateDDMMMYYYY,
  generateSemesterExcel,
};
