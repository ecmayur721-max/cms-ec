const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const A4_PORTRAIT = [595.28, 841.89];
const A4_LANDSCAPE = [841.89, 595.28];
const IMAGE_MARGIN = 24;

/**
 * Detect whether a file buffer is PDF, PNG, or JPEG via magic bytes (falling back to filename).
 */
function detectFileType(buffer, fileName = '') {
  if (buffer && buffer.length >= 4) {
    if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
      return 'pdf';
    }
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return 'png';
    }
    if (buffer[0] === 0xff && buffer[1] === 0xd8) {
      return 'jpg';
    }
  }
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpg';
  return 'unknown';
}

/**
 * Add a fallback notice page when an individual certificate cannot be embedded directly.
 */
async function appendPlaceholderPage(mergedPdf, { group, cert, reason }) {
  const page = mergedPdf.addPage(A4_PORTRAIT);
  const fontBold = await mergedPdf.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await mergedPdf.embedFont(StandardFonts.Helvetica);

  const lines = [
    { text: 'Certificate Placeholder', font: fontBold, size: 18, color: rgb(0.27, 0.29, 0.15) },
    { text: `Student: ${group.studentName || ''} (${group.enrollmentNo || ''})`, font: fontRegular, size: 12 },
    { text: `Certificate #${cert.certNumber || ''} — ${cert.storedFileName || ''}`, font: fontRegular, size: 11 },
    { text: `Course: ${cert.courseTitle || 'N/A'}`, font: fontRegular, size: 11 },
    { text: `Notice: ${reason}`, font: fontRegular, size: 11, color: rgb(0.65, 0.2, 0.16) },
  ];

  let y = 740;
  lines.forEach((line) => {
    page.drawText(String(line.text).slice(0, 95), {
      x: 48,
      y,
      size: line.size,
      font: line.font,
      color: line.color || rgb(0.18, 0.2, 0.12),
    });
    y -= 26;
  });
}

/**
 * Draw an embedded PNG or JPG centered onto a matching A4 portrait/landscape page.
 */
function appendImagePage(mergedPdf, embeddedImage) {
  const isLandscape = embeddedImage.width > embeddedImage.height;
  const [pageW, pageH] = isLandscape ? A4_LANDSCAPE : A4_PORTRAIT;
  const page = mergedPdf.addPage([pageW, pageH]);

  const maxW = pageW - IMAGE_MARGIN * 2;
  const maxH = pageH - IMAGE_MARGIN * 2;
  const scale = Math.min(maxW / embeddedImage.width, maxH / embeddedImage.height);
  const drawW = embeddedImage.width * scale;
  const drawH = embeddedImage.height * scale;

  page.drawImage(embeddedImage, {
    x: (pageW - drawW) / 2,
    y: (pageH - drawH) / 2,
    width: drawW,
    height: drawH,
  });
}

/**
 * Merge all certificates for a semester into a single PDF in exact student & sheet order.
 */
async function generateMergedSemesterPdf({ semester, studentGroups, readCertificateBuffer }) {
  const mergedPdf = await PDFDocument.create();
  mergedPdf.setTitle(`EC Department Semester ${semester} Certificates`);
  mergedPdf.setCreator('EC Department CMS');

  // Flatten certificates in exact student-then-certificate order
  const orderedEntries = [];
  for (const group of studentGroups || []) {
    for (const cert of group.certificates || []) {
      orderedEntries.push({ group, cert });
    }
  }

  // Pre-fetch certificate buffers in small batches to avoid Google Drive throttling
  const buffers = new Array(orderedEntries.length);
  const CONCURRENCY = 4;
  for (let start = 0; start < orderedEntries.length; start += CONCURRENCY) {
    const slice = orderedEntries.slice(start, start + CONCURRENCY);
    await Promise.all(
      slice.map(async (entry, offset) => {
        try {
          buffers[start + offset] = await readCertificateBuffer(entry.cert);
        } catch (err) {
          buffers[start + offset] = { error: err.message || 'Failed to load certificate file.' };
        }
      })
    );
  }

  for (let i = 0; i < orderedEntries.length; i += 1) {
    const { group, cert } = orderedEntries[i];
    const result = buffers[i];

    if (!result || result.error || !Buffer.isBuffer(result)) {
      await appendPlaceholderPage(mergedPdf, {
        group,
        cert,
        reason: (result && result.error) || 'Certificate file could not be located.',
      });
      continue;
    }

    const type = detectFileType(result, cert.storedFileName);
    try {
      if (type === 'pdf') {
        const srcPdf = await PDFDocument.load(result, { ignoreEncryption: true });
        const copiedPages = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
        copiedPages.forEach((p) => mergedPdf.addPage(p));
      } else if (type === 'png') {
        const pngImage = await mergedPdf.embedPng(result);
        appendImagePage(mergedPdf, pngImage);
      } else if (type === 'jpg') {
        const jpgImage = await mergedPdf.embedJpg(result);
        appendImagePage(mergedPdf, jpgImage);
      } else {
        await appendPlaceholderPage(mergedPdf, {
          group,
          cert,
          reason: `Unsupported file format for PDF merge (${cert.storedFileName || 'unknown'}).`,
        });
      }
    } catch (err) {
      await appendPlaceholderPage(mergedPdf, {
        group,
        cert,
        reason: `Could not merge file (${err.message || 'invalid PDF/image stream'}).`,
      });
    }
  }

  return Buffer.from(await mergedPdf.save());
}

module.exports = {
  generateMergedSemesterPdf,
};
