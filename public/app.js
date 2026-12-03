const DEFAULT_PROGRAM = 'B.Tech';

const state = {
  certCount: 1,
  currentStep: 1,
  certDrafts: [],
  certFiles: {},
  userOverrodeSemester: false,
  activeBatches: [],
  resolvedAcademic: null, // { status, roadmap }
};

const PLATFORMS = [
  'Coursera',
  'NPTEL',
  'SWAYAM',
  'Udemy',
  'Great Learning',
  'Internshala',
  'MathWorks',
  'Maven Silicon',
  'Other',
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizePart(str) {
  return String(str || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const ENROLLMENT_REGEX = /^\d{2}[A-Z]{2,5}\d{2,4}$/;
const NAME_PART_REGEX = /^[A-Za-z][A-Za-z\s'-]{1,39}$/;
const MIDDLE_NAME_REGEX = /^[A-Za-z][A-Za-z\s'-]{0,39}$/;

function normalizeEnrollmentValue(raw) {
  return String(raw || '').replace(/\s+/g, '').toUpperCase();
}

function getStructuredName() {
  const first = document.getElementById('firstName').value.trim().replace(/\s+/g, ' ');
  const middle = document.getElementById('middleName').value.trim().replace(/\s+/g, ' ');
  const last = document.getElementById('lastName').value.trim().replace(/\s+/g, ' ');
  const fullName = [first, middle, last].filter(Boolean).join(' ');
  return { first, middle, last, fullName };
}

function validateIdInput({ showFeedback = true } = {}) {
  const input = document.getElementById('enrollmentNo');
  const hint = document.getElementById('enrollmentErrorHint');
  const normalized = normalizeEnrollmentValue(input.value);

  if (!normalized) {
    if (showFeedback) {
      input.classList.remove('input-invalid');
      hint.classList.remove('error-text');
      hint.textContent = 'Format: 2-digit year + dept code + roll number (e.g. 24EC001, 26EC005)';
    }
    return { valid: false, error: 'Enrollment No. (ID No.) is required.', normalized };
  }

  if (!ENROLLMENT_REGEX.test(normalized)) {
    const msg = 'Invalid ID format. Use 2-digit batch + dept letters + roll digits (e.g. 24EC001, 26EC005).';
    if (showFeedback) {
      input.classList.add('input-invalid');
      hint.classList.add('error-text');
      hint.textContent = msg;
    }
    return { valid: false, error: msg, normalized };
  }

  if (showFeedback) {
    input.classList.remove('input-invalid');
    hint.classList.remove('error-text');
    hint.textContent = `Valid ID (${normalized})`;
  }
  return { valid: true, normalized };
}

function validateNameInputs({ showFeedback = true } = {}) {
  const fInput = document.getElementById('firstName');
  const mInput = document.getElementById('middleName');
  const lInput = document.getElementById('lastName');
  const hint = document.getElementById('nameErrorHint');
  const { first, middle, last, fullName } = getStructuredName();

  if (showFeedback) {
    [fInput, mInput, lInput].forEach((el) => el.classList.remove('input-invalid'));
    hint.classList.remove('error-text');
    hint.textContent = 'Alphabets only for First, Middle (optional), and Last Name';
  }

  if (!first || !NAME_PART_REGEX.test(first)) {
    const msg = 'First Name is required (min 2 letters, alphabets only).';
    if (showFeedback && fInput.value.trim() !== '') {
      fInput.classList.add('input-invalid');
      hint.classList.add('error-text');
      hint.textContent = msg;
    }
    return { valid: false, error: msg };
  }
  if (middle && !MIDDLE_NAME_REGEX.test(middle)) {
    const msg = 'Middle Name must contain alphabets only (no numbers or special symbols).';
    if (showFeedback) {
      mInput.classList.add('input-invalid');
      hint.classList.add('error-text');
      hint.textContent = msg;
    }
    return { valid: false, error: msg };
  }
  if (!last || !NAME_PART_REGEX.test(last)) {
    const msg = 'Last Name is required (min 2 letters, alphabets only).';
    if (showFeedback && lInput.value.trim() !== '') {
      lInput.classList.add('input-invalid');
      hint.classList.add('error-text');
      hint.textContent = msg;
    }
    return { valid: false, error: msg };
  }

  return { valid: true, first, middle, last, fullName };
}

function getPreviewFilename(idx) {
  const { fullName } = getStructuredName();
  const name = sanitizePart(fullName) || 'StudentName';
  const enroll = sanitizePart(document.getElementById('enrollmentNo').value).toUpperCase() || 'ID';
  const file = state.certFiles[idx];
  const ext = file && file.name.includes('.') ? '.' + file.name.split('.').pop().toLowerCase() : '.pdf';
  return `${name}_${enroll}_Cert${idx + 1}${ext}`;
}

function updateAllFilenamePreviews() {
  for (let i = 0; i < state.certCount; i += 1) {
    const el = document.getElementById(`filenamePreview_${i}`);
    if (el) {
      el.textContent = `Saved as: ${getPreviewFilename(i)}`;
    }
  }
  const bentoPreview = document.getElementById('bentoNamingPreview');
  if (bentoPreview) {
    bentoPreview.textContent = getPreviewFilename(0);
  }
}

function isCertificateComplete(idx) {
  const d = state.certDrafts[idx] || {};
  const platform = d.platform === 'Other' ? (d.customPlatform || '').trim() : d.platform;
  return Boolean(
    d.courseTitle &&
      platform &&
      d.durationFrom &&
      d.durationTo &&
      d.hours !== '' &&
      d.hours !== undefined &&
      state.certFiles[idx]
  );
}

function updateProgressRing() {
  const ring = document.getElementById('formProgressRing');
  const label = document.getElementById('formProgressText');
  const connector = document.getElementById('flowConnectorFill');
  const circumference = 2 * Math.PI * 18;

  if (state.currentStep === 1) {
    const idOk = validateIdInput({ showFeedback: false }).valid;
    const nameOk = validateNameInputs({ showFeedback: false }).valid;
    const ratio = idOk && nameOk ? 0.5 : idOk || nameOk ? 0.35 : 0.2;
    ring.style.strokeDashoffset = String(circumference * (1 - ratio));
    label.textContent = 'Step 1 / 2';
    connector.style.width = idOk && nameOk ? '50%' : '25%';
  } else {
    syncAllDraftsFromDOM();
    let readyCount = 0;
    for (let i = 0; i < state.certCount; i += 1) {
      const done = isCertificateComplete(i);
      if (done) readyCount += 1;
      const card = document.querySelector(`.cert-card[data-index="${i}"]`);
      if (card) card.classList.toggle('is-complete', done);
    }
    const ratio = 0.5 + 0.5 * (readyCount / Math.max(1, state.certCount));
    ring.style.strokeDashoffset = String(circumference * (1 - ratio));
    label.textContent = `${readyCount}/${state.certCount} Ready`;
    connector.style.width = '100%';
  }
}

function syncDraftFromDOM(idx) {
  const card = document.querySelector(`.cert-card[data-index="${idx}"]`);
  if (!card) return;
  const platformSelect = card.querySelector(`[name="platform_${idx}"]`);
  const customPlatform = card.querySelector(`[name="customPlatform_${idx}"]`);
  state.certDrafts[idx] = {
    courseTitle: card.querySelector(`[name="courseTitle_${idx}"]`)?.value || '',
    platform: platformSelect?.value || 'Coursera',
    customPlatform: customPlatform?.value || '',
    durationFrom: card.querySelector(`[name="durationFrom_${idx}"]`)?.value || '',
    durationTo: card.querySelector(`[name="durationTo_${idx}"]`)?.value || '',
    issueDate: card.querySelector(`[name="issueDate_${idx}"]`)?.value || '',
    hours: card.querySelector(`[name="hours_${idx}"]`)?.value || '',
    credits: card.querySelector(`[name="credits_${idx}"]`)?.value || '0',
    partOfCurriculum: card.querySelector(`[name="partOfCurriculum_${idx}"]`)?.value || 'Yes',
  };
}

function syncAllDraftsFromDOM() {
  const existing = document.querySelectorAll('.cert-card');
  existing.forEach((card) => {
    const idx = Number(card.dataset.index);
    syncDraftFromDOM(idx);
  });
}

function updateCertCountControls(count) {
  const clamped = Math.max(1, Math.min(20, Number(count) || 1));
  state.certCount = clamped;
  document.getElementById('certCount').value = clamped;
  const slider = document.getElementById('certCountSlider');
  if (slider) slider.value = String(Math.min(10, clamped));
  document.getElementById('certCountPill').textContent =
    `${clamped} Certificate${clamped > 1 ? 's' : ''}`;
  document.getElementById('certCountLabel').textContent = clamped;
  document.getElementById('step2SubLabel').textContent =
    `${clamped} certificate card${clamped > 1 ? 's' : ''} & file upload${clamped > 1 ? 's' : ''}`;
}

function renderCertificateCards(count) {
  syncAllDraftsFromDOM();
  updateCertCountControls(count);

  const container = document.getElementById('certificatesContainer');
  container.innerHTML = '';

  for (let i = 0; i < state.certCount; i += 1) {
    const draft = state.certDrafts[i] || {
      courseTitle: '',
      platform: 'Coursera',
      customPlatform: '',
      durationFrom: '',
      durationTo: '',
      issueDate: '',
      hours: '',
      credits: '0',
      partOfCurriculum: 'Yes',
    };
    const file = state.certFiles[i];

    const platformOptions = PLATFORMS.map(
      (p) => `<option value="${p}" ${draft.platform === p ? 'selected' : ''}>${p}</option>`
    ).join('');

    const card = document.createElement('div');
    card.className = 'cert-card';
    card.dataset.index = i;
    card.innerHTML = `
      <div class="cert-card-header">
        <div class="cert-badge-wrap">
          <span class="cert-num-dot">${i + 1}</span>
          <span class="cert-card-title">Certificate #${i + 1}</span>
        </div>
        <span class="cert-filename-preview" id="filenamePreview_${i}">
          Saved as: ${escapeHtml(getPreviewFilename(i))}
        </span>
      </div>

      <div class="cert-fields-grid">
        <div class="form-group span-2">
          <label>Course Title <span class="req">*</span></label>
          <input
            type="text"
            name="courseTitle_${i}"
            placeholder="e.g. Design of Digital Circuits with VHDL Programming"
            value="${escapeHtml(draft.courseTitle)}"
            required
          />
        </div>

        <div class="form-group">
          <label>Platform (SWAYAM/NPTEL/Coursera/etc.) <span class="req">*</span></label>
          <select name="platform_${i}" class="platform-select" data-index="${i}">
            ${platformOptions}
          </select>
        </div>

        <div class="form-group ${draft.platform === 'Other' ? '' : 'hidden'}" id="customPlatformWrap_${i}">
          <label>Specify Platform <span class="req">*</span></label>
          <input
            type="text"
            name="customPlatform_${i}"
            placeholder="Enter platform name"
            value="${escapeHtml(draft.customPlatform)}"
          />
        </div>

        <div class="form-group">
          <label>Course Duration From <span class="req">*</span></label>
          <input type="date" name="durationFrom_${i}" value="${escapeHtml(draft.durationFrom)}" required />
        </div>

        <div class="form-group">
          <label>Course Duration To <span class="req">*</span></label>
          <input type="date" name="durationTo_${i}" value="${escapeHtml(draft.durationTo)}" required />
        </div>

        <div class="form-group">
          <label>Certificate Issue Date</label>
          <input type="date" name="issueDate_${i}" value="${escapeHtml(draft.issueDate || draft.durationTo)}" />
        </div>

        <div class="form-group">
          <label>No. of Hours <span class="req">*</span></label>
          <input type="number" name="hours_${i}" min="0" step="0.5" placeholder="e.g. 36" value="${escapeHtml(draft.hours)}" required />
        </div>

        <div class="form-group">
          <label>Credit Earned (if applicable)</label>
          <input type="number" name="credits_${i}" min="0" step="0.5" placeholder="0" value="${escapeHtml(draft.credits)}" />
        </div>

        <div class="form-group">
          <label>Part of Curriculum (Yes/No)</label>
          <select name="partOfCurriculum_${i}">
            <option value="Yes" ${draft.partOfCurriculum === 'Yes' ? 'selected' : ''}>Yes</option>
            <option value="No" ${draft.partOfCurriculum === 'No' ? 'selected' : ''}>No</option>
          </select>
        </div>
      </div>

      <div class="upload-box ${file ? 'has-file' : ''}" id="uploadBox_${i}">
        <div>
          <strong>Upload Certificate #${i + 1} File</strong> (PDF, PNG, JPG) <span class="req">*</span>
          <div class="upload-info" id="uploadInfo_${i}">
            ${file ? `Selected: ${escapeHtml(file.name)} (${Math.max(1, Math.round(file.size / 1024))} KB)` : 'No file selected yet'}
          </div>
        </div>
        <input type="file" name="certFile_${i}" accept=".pdf,.png,.jpg,.jpeg,.webp" data-index="${i}" />
      </div>
    `;

    container.appendChild(card);

    card.querySelector('.platform-select').addEventListener('change', (e) => {
      const wrap = document.getElementById(`customPlatformWrap_${i}`);
      wrap.classList.toggle('hidden', e.target.value !== 'Other');
      updateProgressRing();
    });

    card.querySelectorAll('input, select').forEach((el) => {
      el.addEventListener('input', updateProgressRing);
      el.addEventListener('change', updateProgressRing);
    });

    card.querySelector(`input[name="certFile_${i}"]`).addEventListener('change', (e) => {
      const chosen = e.target.files[0];
      if (chosen) {
        state.certFiles[i] = chosen;
        document.getElementById(`uploadBox_${i}`).classList.add('has-file');
        document.getElementById(`uploadInfo_${i}`).textContent =
          `Selected: ${chosen.name} (${Math.max(1, Math.round(chosen.size / 1024))} KB)`;
      } else {
        delete state.certFiles[i];
        document.getElementById(`uploadBox_${i}`).classList.remove('has-file');
        document.getElementById(`uploadInfo_${i}`).textContent = 'No file selected yet';
      }
      updateAllFilenamePreviews();
      updateProgressRing();
    });
  }

  updateProgressRing();
}

function renderStep2SummaryBanner() {
  const enroll = normalizeEnrollmentValue(document.getElementById('enrollmentNo').value);
  const { fullName } = getStructuredName();
  const program = DEFAULT_PROGRAM;
  const dept = document.getElementById('department').value.trim().toUpperCase();
  const batch = document.getElementById('admissionBatch').value;
  const sem = Number(document.getElementById('semester').value);
  const year = Math.ceil(sem / 2);

  document.getElementById('step2StudentSummary').innerHTML = `
    <span class="summary-chip primary">${escapeHtml(enroll)}</span>
    <span class="summary-chip">${escapeHtml(fullName)}</span>
    <span class="summary-chip">${escapeHtml(batch)} Batch • ${escapeHtml(program)} • ${escapeHtml(dept)}</span>
    <span class="summary-chip">Activity: Year ${year} • Semester ${sem}</span>
    <span class="summary-chip">${state.certCount} Certificate${state.certCount > 1 ? 's' : ''}</span>
  `;
}

function goToFlowStep(step, { skipValidation = false } = {}) {
  const step1Error = document.getElementById('step1Error');
  step1Error.classList.add('hidden');

  if (step === 2 && !skipValidation) {
    const idCheck = validateIdInput({ showFeedback: true });
    if (!idCheck.valid) {
      document.getElementById('enrollmentNo').classList.add('input-invalid');
      step1Error.textContent = idCheck.error;
      step1Error.classList.remove('hidden');
      return;
    }

    const nameCheck = validateNameInputs({ showFeedback: true });
    if (!nameCheck.valid) {
      step1Error.textContent = nameCheck.error;
      step1Error.classList.remove('hidden');
      return;
    }

    const semVal = document.getElementById('semester').value;
    if (state.resolvedAcademic && state.resolvedAcademic.status) {
      const st = state.resolvedAcademic.status;
      if (st.status === 'upcoming') {
        step1Error.textContent = `Admission batch ${st.batchYear} has not commenced yet.`;
        step1Error.classList.remove('hidden');
        return;
      }
      if (st.status === 'graduated' && !(st.override && st.override.allowHistoricalSubmission)) {
        step1Error.textContent = `Batch ${st.batchYear} has already completed the program.`;
        step1Error.classList.remove('hidden');
        return;
      }
      if (st.status === 'inactive') {
        step1Error.textContent = 'This student record is marked inactive.';
        step1Error.classList.remove('hidden');
        return;
      }
    }
    if (!semVal) {
      step1Error.textContent = 'No valid semester is available for this admission batch.';
      step1Error.classList.remove('hidden');
      return;
    }
  }

  state.currentStep = step;
  document.getElementById('flowStep1Panel').classList.toggle('active', step === 1);
  document.getElementById('flowStep2Panel').classList.toggle('active', step === 2);

  const s1Btn = document.getElementById('stepperStep1');
  const s2Btn = document.getElementById('stepperStep2');
  s1Btn.classList.toggle('active', step === 1);
  s1Btn.classList.toggle('completed', step === 2);
  s2Btn.classList.toggle('active', step === 2);

  if (step === 2) {
    renderStep2SummaryBanner();
    renderCertificateCards(state.certCount);
  }
  updateProgressRing();
}

function populateSemesterDropdown(status, roadmap) {
  const semSelect = document.getElementById('semester');
  const previousValue = Number(semSelect.value);
  const allowed = (status && status.allowedSemesters) || [];
  const semList = (roadmap && roadmap.semesters) || [];

  if (allowed.length === 0) {
    semSelect.innerHTML = '<option value="">No eligible semester for this batch</option>';
    semSelect.disabled = true;
    return;
  }

  semSelect.disabled = false;
  semSelect.innerHTML = allowed
    .map((semNum) => {
      const info = semList.find((s) => s.semester === semNum);
      const isCurrent = status.semester === semNum;
      const label = info
        ? `${info.yearName} — ${info.semesterOrdinal} Sem (${info.period})${isCurrent ? ' • Current' : ' • Historical'}`
        : `Semester ${semNum}${isCurrent ? ' • Current' : ' • Historical'}`;
      return `<option value="${semNum}">${escapeHtml(label)}</option>`;
    })
    .join('');

  if (state.userOverrodeSemester && allowed.includes(previousValue)) {
    semSelect.value = String(previousValue);
  } else {
    semSelect.value = String(allowed[allowed.length - 1]);
  }
}

async function loadActiveBatchesForProgram() {
  const program = DEFAULT_PROGRAM;
  const batchSelect = document.getElementById('admissionBatch');
  try {
    const res = await fetch(`/api/calendar/active-batches?program=${encodeURIComponent(program)}`);
    const data = await res.json();
    state.activeBatches = data.activeBatches || [];

    if (state.activeBatches.length === 0) {
      batchSelect.innerHTML = '<option value="">No active batches</option>';
      return;
    }

    const currentVal = batchSelect.value;
    batchSelect.innerHTML =
      '<option value="">-- Select or auto-detect from ID No. --</option>' +
      state.activeBatches
        .map(
          (b) =>
            `<option value="${b.batchYear}">${b.batchYear} Batch (${b.yearName} • ${b.semesterOrdinal} Sem)</option>`
        )
        .join('');

    if (currentVal && state.activeBatches.some((b) => String(b.batchYear) === String(currentVal))) {
      batchSelect.value = currentVal;
    } else {
      batchSelect.value = '';
    }
  } catch {
    batchSelect.innerHTML = '<option value="">Unable to load batches</option>';
  }
}

async function resolveAcademicContext({ source = 'enrollment' } = {}) {
  const enroll = document.getElementById('enrollmentNo').value.trim();
  const program = DEFAULT_PROGRAM;
  const batchSelect = document.getElementById('admissionBatch');
  const semSelect = document.getElementById('semester');
  const readonlyField = document.getElementById('readonlyCurrentAcademic');
  const badge = document.getElementById('batchPreviewBadge');
  const title = document.getElementById('bentoBatchTitle');

  const query = new URLSearchParams({ program });
  if (source === 'enrollment') {
    if (!enroll) {
      batchSelect.value = '';
      state.resolvedAcademic = null;
      readonlyField.value = 'Enter ID No. to auto-calculate';
      semSelect.innerHTML = '<option value="">Enter ID No. first to load eligible semesters</option>';
      semSelect.disabled = true;
      title.textContent = 'Enter Enrollment';
      badge.textContent = 'Type an ID like 24EC001 or 26EC001 to detect batch, year, and semester.';
      updateAllFilenamePreviews();
      updateProgressRing();
      return;
    }
    query.set('enrollmentNo', enroll);
  } else if (batchSelect.value) {
    query.set('batchYear', batchSelect.value);
    if (enroll) query.set('enrollmentNo', enroll);
  } else {
    state.resolvedAcademic = null;
    readonlyField.value = 'Enter ID No. to auto-calculate';
    semSelect.innerHTML = '<option value="">Enter ID No. first to load eligible semesters</option>';
    semSelect.disabled = true;
    title.textContent = 'Enter Enrollment';
    badge.textContent = 'Type an ID like 24EC001 or 26EC001 to detect batch, year, and semester.';
    updateAllFilenamePreviews();
    updateProgressRing();
    return;
  }

  try {
    const res = await fetch(`/api/calendar/resolve?${query.toString()}`);
    if (!res.ok) {
      batchSelect.value = '';
      state.resolvedAcademic = null;
      readonlyField.value = 'Enter valid ID (e.g. 24EC001 or 26EC001)';
      semSelect.innerHTML = '<option value="">Enter valid ID No. to load semesters</option>';
      semSelect.disabled = true;
      title.textContent = enroll ? enroll.toUpperCase() : 'Invalid Batch';
      badge.textContent = 'Start ID with 2-digit admission year (e.g. 24, 25, 26).';
      updateAllFilenamePreviews();
      updateProgressRing();
      return;
    }

    const { status, roadmap } = await res.json();
    state.resolvedAcademic = { status, roadmap };

    // Sync admissionBatch dropdown to the ID's resolved batch
    if (state.activeBatches.some((b) => b.batchYear === status.batchYear)) {
      batchSelect.value = String(status.batchYear);
    } else {
      batchSelect.value = '';
    }

    if (status.status === 'active') {
      readonlyField.value = `${status.yearName} • ${status.semesterOrdinal} Semester (${status.termWindow})`;
      title.textContent = `${status.batchShort} Batch • ${status.semesterOrdinal} Sem`;
      badge.textContent = `${status.yearName} (${status.batchYear} Admission) • Term: ${status.termWindow}`;
    } else if (status.status === 'upcoming') {
      readonlyField.value = `Session not started (${status.batchYear} Batch)`;
      title.textContent = `${status.batchShort} Batch (Upcoming)`;
      badge.textContent = `Admission batch ${status.batchYear} has not commenced as of ${status.referenceDate}.`;
    } else if (status.status === 'inactive') {
      readonlyField.value = 'Inactive Student';
      title.textContent = `${status.batchShort} Batch (Inactive)`;
      badge.textContent = 'Marked inactive by department administration.';
    } else {
      readonlyField.value = `Program Completed (${status.batchYear} Batch)`;
      title.textContent = `${status.batchShort} Batch (Completed)`;
      badge.textContent = `Expected program completion (Sem ${status.semester} > ${status.maxSemesters}).`;
    }

    populateSemesterDropdown(status, roadmap);
  } catch {
    // ignore transient error
  }
  updateAllFilenamePreviews();
  updateProgressRing();
}

function createSamplePdfFile(filename, titleText) {
  const safeText = titleText.replace(/[()\\]/g, '');
  const pdfContent = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${70 + safeText.length} >>
stream
BT /F1 18 Tf 72 700 Td (EC Department Certificate: ${safeText}) Tj ET
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000380 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
450
%%EOF`;
  return new File([pdfContent], filename, { type: 'application/pdf' });
}

function fillDemoSubmission() {
  document.getElementById('enrollmentNo').value = '24EC001';
  document.getElementById('firstName').value = 'Aarav';
  document.getElementById('middleName').value = 'Rajesh';
  document.getElementById('lastName').value = 'Shah';
  document.getElementById('department').value = 'EC';
  state.userOverrodeSemester = false;
  validateIdInput({ showFeedback: true });
  validateNameInputs({ showFeedback: true });

  const demoCerts = [
    {
      courseTitle: 'Design of Digital Circuits with VHDL Programming',
      platform: 'Coursera',
      durationFrom: '2026-07-01',
      durationTo: '2026-08-20',
      issueDate: '2026-08-21',
      hours: '36',
      credits: '0',
      partOfCurriculum: 'Yes',
    },
    {
      courseTitle: 'Hardware Modeling using Verilog',
      platform: 'NPTEL',
      durationFrom: '2026-07-15',
      durationTo: '2026-09-25',
      issueDate: '2026-10-02',
      hours: '24',
      credits: '2',
      partOfCurriculum: 'Yes',
    },
    {
      courseTitle: 'Matlab and Simulink Basics',
      platform: 'Coursera',
      durationFrom: '2026-08-05',
      durationTo: '2026-08-25',
      issueDate: '2026-08-26',
      hours: '8',
      credits: '0',
      partOfCurriculum: 'Yes',
    },
    {
      courseTitle: 'VLSI Chip Design and Simulation With Electric VLSI EDA Tool',
      platform: 'Coursera',
      durationFrom: '2026-09-01',
      durationTo: '2026-09-22',
      issueDate: '2026-09-24',
      hours: '14',
      credits: '0',
      partOfCurriculum: 'Yes',
    },
    {
      courseTitle: 'Embedded Systems & IoT Fundamentals',
      platform: 'SWAYAM',
      durationFrom: '2026-09-10',
      durationTo: '2026-11-10',
      issueDate: '2026-11-15',
      hours: '30',
      credits: '3',
      partOfCurriculum: 'No',
    },
  ];

  state.certDrafts = demoCerts;
  state.certFiles = {};
  demoCerts.forEach((c, idx) => {
    state.certFiles[idx] = createSamplePdfFile(`demo_cert_${idx + 1}.pdf`, c.courseTitle);
  });
  updateCertCountControls(5);

  resolveAcademicContext({ source: 'enrollment' }).then(() => {
    goToFlowStep(2, { skipValidation: true });
  });
}

window.resetStudentForm = function () {
  document.getElementById('submissionForm').reset();
  document.getElementById('department').value = 'EC';
  state.certDrafts = [];
  state.certFiles = {};
  state.userOverrodeSemester = false;
  updateCertCountControls(1);
  document.getElementById('submissionResult').classList.add('hidden');
  validateIdInput({ showFeedback: true });
  validateNameInputs({ showFeedback: true });
  loadActiveBatchesForProgram().then(() => resolveAcademicContext({ source: 'enrollment' }));
  goToFlowStep(1, { skipValidation: true });
};

async function handleFormSubmit(e) {
  e.preventDefault();
  const errorBox = document.getElementById('submitError');
  const resultBox = document.getElementById('submissionResult');
  const submitBtn = document.getElementById('submitBtn');
  errorBox.classList.add('hidden');
  resultBox.classList.add('hidden');

  syncAllDraftsFromDOM();

  const idCheck = validateIdInput({ showFeedback: true });
  if (!idCheck.valid) {
    goToFlowStep(1, { skipValidation: true });
    document.getElementById('step1Error').textContent = idCheck.error;
    document.getElementById('step1Error').classList.remove('hidden');
    return;
  }

  const nameCheck = validateNameInputs({ showFeedback: true });
  if (!nameCheck.valid) {
    goToFlowStep(1, { skipValidation: true });
    document.getElementById('step1Error').textContent = nameCheck.error;
    document.getElementById('step1Error').classList.remove('hidden');
    return;
  }

  const enrollmentNo = idCheck.normalized;
  const program = DEFAULT_PROGRAM;
  const department = document.getElementById('department').value.trim().toUpperCase();
  const batchYear = document.getElementById('admissionBatch').value;
  const semester = document.getElementById('semester').value;

  const metadata = [];
  const formData = new FormData();
  formData.append('enrollmentNo', enrollmentNo);
  formData.append('firstName', nameCheck.first);
  formData.append('middleName', nameCheck.middle);
  formData.append('lastName', nameCheck.last);
  formData.append('studentName', nameCheck.fullName);
  formData.append('program', program);
  formData.append('department', department);
  if (batchYear) formData.append('batchYear', batchYear);
  formData.append('semester', semester);

  for (let i = 0; i < state.certCount; i += 1) {
    const d = state.certDrafts[i] || {};
    const platform = d.platform === 'Other' ? (d.customPlatform || '').trim() : d.platform;
    if (!d.courseTitle || !platform || !d.durationFrom || !d.durationTo || d.hours === '') {
      errorBox.textContent = `Please complete all required fields for Certificate #${i + 1}.`;
      errorBox.classList.remove('hidden');
      return;
    }
    if (!state.certFiles[i]) {
      errorBox.textContent = `Please attach a certificate file for Certificate #${i + 1}.`;
      errorBox.classList.remove('hidden');
      return;
    }
    metadata.push({
      courseTitle: d.courseTitle,
      platform,
      durationFrom: d.durationFrom,
      durationTo: d.durationTo,
      issueDate: d.issueDate || d.durationTo,
      hours: d.hours,
      credits: d.credits || 0,
      partOfCurriculum: d.partOfCurriculum || 'No',
    });
    formData.append(`certFile_${i}`, state.certFiles[i]);
  }

  formData.append('metadata', JSON.stringify(metadata));

  submitBtn.disabled = true;
  submitBtn.textContent = 'Uploading Certificates...';

  try {
    const res = await fetch('/api/submissions', {
      method: 'POST',
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Submission failed');
    }

    const linksHtml = data.addedCertificates
      .map(
        (c) => `
      <li>
        <div>
          <strong>Cert #${c.certNumber}:</strong> ${escapeHtml(c.courseTitle)}
          <div class="hint"><code>${escapeHtml(c.storedFileName)}</code> • Sem ${c.activitySemester} (Year ${c.activityAcademicYear})</div>
        </div>
        <a href="${escapeHtml(c.googleDriveUrl || c.driveUrl)}" target="_blank" class="btn btn-sm btn-secondary">
          ${c.googleDriveUrl ? 'Open in Google Drive' : 'View Uploaded File'}
        </a>
      </li>`
      )
      .join('');

    const syncNote =
      data.googleSync && data.googleSync.synced
        ? '<p class="hint" style="margin-top:4px;">Synced directly to Google Drive &amp; Google Sheets.</p>'
        : '';

    resultBox.innerHTML = `
      <h3>${escapeHtml(data.message)}</h3>
      <p>
        Recorded for <strong>${escapeHtml(data.student.enrollmentNo)}</strong>
        (${data.student.batchYear} Batch • Activity: Year ${data.student.activityAcademicYear}, Semester ${data.student.activitySemester}).
      </p>
      ${syncNote}
      <ul class="result-links">${linksHtml}</ul>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        <button type="button" class="btn btn-primary" onclick="resetStudentForm()">
          Submit Another Entry
        </button>
      </div>
    `;
    resultBox.classList.remove('hidden');
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit All Certificates';
  }
}

async function initGlobalHeaderTerm() {
  try {
    const res = await fetch('/api/calendar/active-batches?program=B.Tech');
    if (!res.ok) return;
    const data = await res.json();
    const activeLabels = data.activeBatches
      .map((b) => `${b.batchShort} Batch → Sem ${b.semester}`)
      .join(' • ');
    document.getElementById('globalTermPill').textContent =
      `IST ${data.referenceDate} • ${activeLabels || 'No active batches'}`;
  } catch {
    // ignore
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  initGlobalHeaderTerm();
  updateCertCountControls(1);
  goToFlowStep(1, { skipValidation: true });

  await loadActiveBatchesForProgram();
  await resolveAcademicContext({ source: 'batch' });

  document.getElementById('enrollmentNo').addEventListener('input', () => {
    state.userOverrodeSemester = false;
    validateIdInput({ showFeedback: true });
    resolveAcademicContext({ source: 'enrollment' });
  });
  document.getElementById('admissionBatch').addEventListener('change', () => {
    state.userOverrodeSemester = false;
    resolveAcademicContext({ source: 'batch' });
  });

  ['firstName', 'middleName', 'lastName'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => {
      validateNameInputs({ showFeedback: true });
      updateAllFilenamePreviews();
      updateProgressRing();
    });
  });
  document.getElementById('semester').addEventListener('change', () => {
    state.userOverrodeSemester = true;
    updateAllFilenamePreviews();
  });

  document.getElementById('certCount').addEventListener('change', (e) => {
    updateCertCountControls(e.target.value);
    if (state.currentStep === 2) renderCertificateCards(state.certCount);
  });
  document.getElementById('certCountSlider').addEventListener('input', (e) => {
    updateCertCountControls(e.target.value);
    if (state.currentStep === 2) renderCertificateCards(state.certCount);
  });
  document.getElementById('certDecBtn').addEventListener('click', () => {
    updateCertCountControls(state.certCount - 1);
    if (state.currentStep === 2) renderCertificateCards(state.certCount);
  });
  document.getElementById('certIncBtn').addEventListener('click', () => {
    updateCertCountControls(state.certCount + 1);
    if (state.currentStep === 2) renderCertificateCards(state.certCount);
  });

  document.getElementById('stepperStep1').addEventListener('click', () => goToFlowStep(1, { skipValidation: true }));
  document.getElementById('stepperStep2').addEventListener('click', () => goToFlowStep(2));
  document.getElementById('nextToStep2Btn').addEventListener('click', () => goToFlowStep(2));
  document.getElementById('backToStep1Btn').addEventListener('click', () => goToFlowStep(1, { skipValidation: true }));
  document.getElementById('backToStep1BottomBtn').addEventListener('click', () => goToFlowStep(1, { skipValidation: true }));

  document.getElementById('fillDemoBtn').addEventListener('click', fillDemoSubmission);
  document.getElementById('submissionForm').addEventListener('submit', handleFormSubmit);
});
