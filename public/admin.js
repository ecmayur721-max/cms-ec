const adminState = {
  authenticated: false,
  selectedSemester: 1,
  activeTab: 'semesters',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setAdminAuthenticated(isAuth) {
  adminState.authenticated = Boolean(isAuth);
  document.getElementById('facultyNavTabs').classList.toggle('hidden', !isAuth);
  document.getElementById('facultyLogoutBtn').classList.toggle('hidden', !isAuth);
  document.getElementById('adminSubtitle').textContent = isAuth
    ? 'All 8 Semesters, Drive Folders & Excel Management'
    : 'Sign in with your faculty credentials';

  if (isAuth) {
    switchAdminTab(adminState.activeTab || 'semesters');
  } else {
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'tab-admin-login');
    });
    setTimeout(() => document.getElementById('facultyUsernameInput')?.focus(), 50);
  }
}

function switchAdminTab(tabName) {
  if (!adminState.authenticated) {
    setAdminAuthenticated(false);
    return;
  }
  adminState.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'semesters') {
    loadSemestersOverview();
  } else if (tabName === 'batches') {
    loadBatchCalendar(document.getElementById('simDateInput').value);
    loadAcademicConfigAndOverrides();
  } else if (tabName === 'google') {
    loadGoogleStatus();
  }
}

async function handleFacultyLogin(e) {
  e.preventDefault();
  const errorBox = document.getElementById('facultyLoginError');
  const username = document.getElementById('facultyUsernameInput').value.trim();
  const passcode = document.getElementById('facultyPasscodeInput').value;
  errorBox.classList.add('hidden');

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, passcode }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Invalid credentials');
    }
    setAdminAuthenticated(true);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  }
}

async function handleFacultyLogout() {
  await fetch('/api/auth/logout', { method: 'POST' });
  document.getElementById('facultyUsernameInput').value = '';
  document.getElementById('facultyPasscodeInput').value = '';
  setAdminAuthenticated(false);
}

async function loadSemestersOverview() {
  const res = await fetch('/api/semesters');
  if (res.status === 401) {
    setAdminAuthenticated(false);
    return;
  }
  const data = await res.json();

  const totalCerts = data.semesters.reduce((sum, s) => sum + s.certificateCount, 0);
  const maxCerts = Math.max(1, ...data.semesters.map((s) => s.certificateCount));
  document.getElementById('totalCertsBadge').textContent =
    `${totalCerts} Total Certificate${totalCerts === 1 ? '' : 's'}`;

  document.getElementById('semesterMiniBars').innerHTML = data.semesters
    .map((s) => {
      const pct = s.certificateCount > 0 ? Math.max(14, Math.round((s.certificateCount / maxCerts) * 100)) : 6;
      return `
        <div class="mini-bar-col" title="Sem ${s.semester}: ${s.certificateCount} cert(s)" onclick="selectSemester(${s.semester})">
          <div class="mini-bar-track">
            <div class="mini-bar-fill" style="height:${pct}%; opacity:${s.certificateCount > 0 ? 1 : 0.25}"></div>
          </div>
          <span class="mini-bar-label">S${s.semester} (${s.certificateCount})</span>
        </div>
      `;
    })
    .join('');

  const grid = document.getElementById('semesterGrid');
  grid.innerHTML = '';

  data.semesters.forEach((sem) => {
    const card = document.createElement('div');
    card.className = `sem-card ${adminState.selectedSemester === sem.semester ? 'selected' : ''}`;
    const batchesHtml =
      sem.activeBatches.length > 0
        ? sem.activeBatches
            .map((b) => `<span class="batch-pill">${b.batchShort} Batch (${b.termWindow})</span>`)
            .join('')
        : '<span class="hint">No active batch this term</span>';

    card.innerHTML = `
      <div class="sem-card-top">
        <span class="sem-card-title">Semester ${sem.semester}</span>
        <span class="sem-year-tag">Year ${sem.yearOfStudy}</span>
      </div>
      <div class="sem-batches">${batchesHtml}</div>
      <div class="sem-stats">
        <span><strong>${sem.studentCount}</strong> Student(s)</span>
        <span><strong>${sem.certificateCount}</strong> Certificate(s)</span>
      </div>
      <div class="sem-card-actions">
        <span class="hint">${escapeHtml(sem.driveFolderName)}</span>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${
            sem.certificateCount > 0
              ? `<a href="${escapeHtml(sem.mergedPdfDownloadUrl)}" class="btn btn-sm btn-sand" onclick="event.stopPropagation()">Combined PDF</a>`
              : ''
          }
          <a href="${escapeHtml(sem.excelDownloadUrl)}" class="btn btn-sm btn-secondary" onclick="event.stopPropagation()">
            Download .xlsx
          </a>
        </div>
      </div>
    `;

    card.addEventListener('click', () => {
      adminState.selectedSemester = sem.semester;
      loadSemestersOverview();
    });

    grid.appendChild(card);
  });

  await loadSemesterDetail(adminState.selectedSemester);
}

window.selectSemester = function (sem) {
  adminState.selectedSemester = sem;
  loadSemestersOverview();
};

async function loadSemesterDetail(sem) {
  const res = await fetch(`/api/semesters/${sem}`);
  if (res.status === 401) {
    setAdminAuthenticated(false);
    return;
  }
  const detail = await res.json();

  document.getElementById('detailTitle').textContent =
    `Semester ${detail.semester} (Year ${detail.yearOfStudy}) — Grouped Student Registry`;
  document.getElementById('detailMeta').textContent =
    `${detail.studentCount} unique student(s) • ${detail.certificateCount} total certificate(s) • Excel: ${detail.excelFileName}`;
  document.getElementById('downloadExcelBtn').href = detail.excelDownloadUrl;
  document.getElementById('downloadExcelBtn').textContent = `Download ${detail.excelFileName}`;
  const mergedPdfBtn = document.getElementById('downloadMergedPdfBtn');
  if (mergedPdfBtn) {
    if (detail.certificateCount > 0) {
      mergedPdfBtn.href = detail.mergedPdfDownloadUrl;
      mergedPdfBtn.textContent = `Download Combined PDF (${detail.certificateCount})`;
      mergedPdfBtn.classList.remove('hidden');
    } else {
      mergedPdfBtn.href = '#';
      mergedPdfBtn.classList.add('hidden');
    }
  }
  document.getElementById('driveFolderLabel').textContent = `storage/drive/${detail.driveFolderName}`;

  const sheetBtn = document.getElementById('openGoogleSheetBtn');
  try {
    const gRes = await fetch('/api/admin/google/status');
    if (gRes.ok) {
      const gStatus = await gRes.json();
      const sheetId = gStatus.spreadsheetIds && gStatus.spreadsheetIds[String(detail.semester)];
      if (gStatus.connected && sheetId) {
        sheetBtn.href = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
        sheetBtn.classList.remove('hidden');
      } else {
        sheetBtn.classList.add('hidden');
      }
    }
  } catch {
    sheetBtn.classList.add('hidden');
  }

  const tbody = document.getElementById('registryTableBody');
  if (!detail.students || detail.students.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="15" class="empty-cell">
          No certificates submitted for Semester ${detail.semester} yet.
        </td>
      </tr>`;
  } else {
    const rows = [];
    detail.students.forEach((student, sIdx) => {
      const certs = student.certificates || [];
      const span = certs.length;
      certs.forEach((cert, cIdx) => {
        const mergedCols =
          cIdx === 0
            ? `
          <td rowspan="${span}" class="merged-cell">${sIdx + 1}</td>
          <td rowspan="${span}" class="merged-cell">${escapeHtml(student.studentName)}</td>
          <td rowspan="${span}" class="merged-cell"><code>${escapeHtml(student.enrollmentNo)}</code></td>
          <td rowspan="${span}" class="merged-cell">${escapeHtml(student.batchYear || '-')}</td>
          <td rowspan="${span}" class="merged-cell">Sem ${detail.semester}</td>
        `
            : '';

        rows.push(`
          <tr>
            ${mergedCols}
            <td>#${cert.certNumber}</td>
            <td><code>${escapeHtml(cert.storedFileName)}</code></td>
            <td>${escapeHtml(cert.courseTitle)}</td>
            <td>${escapeHtml(cert.platform)}</td>
            <td>${escapeHtml(cert.durationFrom)} → ${escapeHtml(cert.durationTo)}</td>
            <td>${escapeHtml(cert.hours)}</td>
            <td>${escapeHtml(cert.credits)}</td>
            <td>${escapeHtml(cert.partOfCurriculum)}</td>
            <td>
              <a href="${escapeHtml(cert.googleDriveUrl || cert.driveUrl)}" target="_blank">
                ${cert.googleDriveUrl ? 'Open Google Drive' : 'Open Certificate'}
              </a>
            </td>
            <td>
              <button
                type="button"
                class="btn btn-danger-outline"
                onclick="handleDeleteCert(${detail.semester}, '${escapeHtml(cert.id)}')"
              >Delete</button>
            </td>
          </tr>
        `);
      });
    });
    tbody.innerHTML = rows.join('');
  }

  const driveList = document.getElementById('driveFilesList');
  if (!detail.driveFiles || detail.driveFiles.length === 0) {
    driveList.innerHTML = `<div class="hint">Drive folder <code>${escapeHtml(detail.driveFolderName)}</code> is currently empty.</div>`;
  } else {
    driveList.innerHTML = detail.driveFiles
      .map(
        (fname) => `
      <div class="drive-file-item">
        <span class="drive-file-name" title="${escapeHtml(fname)}">${escapeHtml(fname)}</span>
        <a href="/drive/${escapeHtml(detail.driveFolderName)}/${encodeURIComponent(fname)}" target="_blank" class="btn btn-sm btn-secondary">
          Open
        </a>
      </div>`
      )
      .join('');
  }
}

window.handleDeleteCert = async function (sem, certId) {
  if (!confirm('Delete this certificate from Drive and update the semester Excel file?')) return;
  const res = await fetch(`/api/semesters/${sem}/certificates/${encodeURIComponent(certId)}`, {
    method: 'DELETE',
  });
  if (res.ok) {
    await loadSemestersOverview();
  }
};

async function loadBatchCalendar(dateStr) {
  const url = dateStr ? `/api/calendar/overview?date=${encodeURIComponent(dateStr)}` : '/api/calendar/overview';
  const res = await fetch(url);
  if (res.status === 401) {
    setAdminAuthenticated(false);
    return;
  }
  const data = await res.json();

  document.getElementById('batchOverviewCards').innerHTML = data.batches
    .map((b) => {
      const is24 = b.batchYear === 2024;
      let statusLine = '';
      if (b.status === 'active') {
        statusLine = `<strong>Year ${b.yearOfStudy} • ${b.semesterOrdinal} Semester</strong><br/>${b.termWindow}`;
      } else if (b.status === 'upcoming') {
        statusLine = `Upcoming Admission (${b.batchYear})`;
      } else {
        statusLine = `Graduated / Alumni`;
      }
      return `
        <div class="batch-status-card ${is24 ? 'highlight' : ''}">
          <h4>${b.batchShort} Batch (${b.batchYear})</h4>
          <div class="batch-status-meta">${statusLine}</div>
        </div>
      `;
    })
    .join('');

  document.getElementById('batchRoadmapsContainer').innerHTML = data.roadmaps
    .map(
      (r) => `
      <div class="card">
        <div class="card-title-row">
          <h3>${r.batchShort} Batch (${r.batchYear} Admission) — Full 4-Year / 8-Semester Roadmap</h3>
          <span class="pill-tag olive">
            ${
              r.current.status === 'active'
                ? `Active: Year ${r.current.yearOfStudy}, ${r.current.semesterOrdinal} Sem (${r.current.termWindow})`
                : r.current.status === 'upcoming'
                  ? 'Upcoming'
                  : 'Graduated'
            }
          </span>
        </div>
        <div class="roadmap-grid">
          ${r.semesters
            .map(
              (s) => `
            <div class="roadmap-step ${s.state}">
              <div class="roadmap-step-sem">Sem ${s.semester} (Yr ${s.yearOfStudy})</div>
              <div>${s.period}</div>
              <div class="hint" style="text-transform:capitalize; margin-top:4px;">${s.state}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `
    )
    .join('');
}

async function loadAcademicConfigAndOverrides() {
  const res = await fetch('/api/admin/academic-config');
  if (!res.ok) return;
  const store = await res.json();

  document.getElementById('cfgOddMonth').value = store.calendar.oddStartMonth;
  document.getElementById('cfgEvenMonth').value = store.calendar.evenStartMonth;
  document.getElementById('cfgBtechSems').value = store.calendar.programDurations['B.Tech'] || 8;
  document.getElementById('cfgMtechSems').value = store.calendar.programDurations['M.Tech'] || 4;

  const listEl = document.getElementById('overridesList');
  const entries = Object.values(store.studentOverrides || {});
  if (entries.length === 0) {
    listEl.innerHTML = '<div class="hint">No active student overrides configured.</div>';
  } else {
    listEl.innerHTML = entries
      .map(
        (o) => `
      <div class="drive-file-item">
        <div>
          <strong>${escapeHtml(o.enrollmentNo)}</strong> • ${escapeHtml(o.type)}
          ${o.semesterOffset ? `(Offset ${o.semesterOffset})` : ''}
          ${o.reason ? `<div class="hint">${escapeHtml(o.reason)}</div>` : ''}
        </div>
        <button type="button" class="btn btn-danger-outline" onclick="removeStudentOverride('${escapeHtml(o.enrollmentNo)}')">Remove</button>
      </div>`
      )
      .join('');
  }
}

window.removeStudentOverride = async function (enroll) {
  const res = await fetch(`/api/admin/overrides/${encodeURIComponent(enroll)}`, { method: 'DELETE' });
  if (res.ok) {
    await loadAcademicConfigAndOverrides();
  }
};

async function handleSaveConfig(e) {
  e.preventDefault();
  const payload = {
    oddStartMonth: Number(document.getElementById('cfgOddMonth').value),
    evenStartMonth: Number(document.getElementById('cfgEvenMonth').value),
    programDurations: {
      'B.Tech': Number(document.getElementById('cfgBtechSems').value),
      'M.Tech': Number(document.getElementById('cfgMtechSems').value),
    },
  };
  const res = await fetch('/api/admin/academic-config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.ok) {
    document.getElementById('cfgStatusMsg').textContent = 'Configuration saved cleanly.';
    loadBatchCalendar(document.getElementById('simDateInput').value);
  }
}

async function handleSaveOverride(e) {
  e.preventDefault();
  const enroll = document.getElementById('ovrEnroll').value.trim().toUpperCase();
  const type = document.getElementById('ovrType').value;
  const offset = Number(document.getElementById('ovrOffset').value || 0);
  const reason = document.getElementById('ovrReason').value.trim();

  const res = await fetch('/api/admin/overrides', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      enrollmentNo: enroll,
      type,
      semesterOffset: offset,
      lateralEntry: type === 'lateral_entry',
      startSemester: type === 'lateral_entry' ? 3 : 1,
      inactive: type === 'inactive',
      allowHistoricalSubmission: type === 'historical_access',
      reason,
    }),
  });
  if (res.ok) {
    document.getElementById('studentOverrideForm').reset();
    await loadAcademicConfigAndOverrides();
  }
}

async function loadGoogleStatus() {
  const errBox = document.getElementById('googleStatusError');
  const okBox = document.getElementById('googleStatusSuccess');
  errBox.classList.add('hidden');
  okBox.classList.add('hidden');

  const res = await fetch('/api/admin/google/status');
  if (!res.ok) return;
  const st = await res.json();

  const title = document.getElementById('googleStatusTitle');
  const badge = document.getElementById('googleStatusBadge');
  const meta = document.getElementById('googleStatusMeta');
  const testBtn = document.getElementById('googleTestBtn');
  const disconnectBtn = document.getElementById('googleDisconnectBtn');

  if (st.connected) {
    title.textContent = 'Connected to Google Drive & Google Sheets';
    badge.textContent = 'Gmail Connected';
    badge.className = 'pill-tag olive';
    const who = st.oauth.connectedEmail || st.serviceAccountEmail || 'Authorized Google Account';
    meta.textContent = `Account: ${who} • Root Folder: ${st.rootFolderId || st.rootFolderName} • Last Synced: ${st.lastSyncedAt || 'Ready'}`;
    testBtn.classList.remove('hidden');
    disconnectBtn.classList.remove('hidden');
  } else {
    title.textContent = 'Google Drive & Sheets Not Connected';
    badge.textContent = 'Local Storage Only';
    badge.className = 'pill-tag sage';
    meta.textContent = 'Save your Google OAuth Client ID & Secret below and connect your Gmail account.';
    testBtn.classList.add('hidden');
    disconnectBtn.classList.add('hidden');
  }

  if (st.lastError) {
    errBox.textContent = `Last Google Sync Error: ${st.lastError}`;
    errBox.classList.remove('hidden');
  }

  document.getElementById('gOAuthClientId').value = st.oauth.clientId || '';
  document.getElementById('gOAuthRedirectUri').value =
    st.oauth.redirectUri || `${window.location.origin}/api/admin/google/oauth/callback`;
  document.getElementById('gOAuthRootFolder').value = st.rootFolderId || st.rootFolderName || 'EC_Department_CMS';

  document.getElementById('googleProvisionedCountBadge').textContent =
    `${st.provisionedFoldersCount} / 8 Folders • ${st.provisionedSheetsCount} / 8 Sheets`;

  const grid = document.getElementById('googleResourcesGrid');
  if (st.provisionedFoldersCount === 0 && st.provisionedSheetsCount === 0) {
    grid.innerHTML =
      '<div class="hint">Connect Google Drive &amp; Sheets above and click "Provision 8 Folders &amp; 8 Sheets" to view direct links.</div>';
  } else {
    const items = [];
    for (let s = 1; s <= 8; s += 1) {
      const fId = st.driveFolderIds && st.driveFolderIds[String(s)];
      const sId = st.spreadsheetIds && st.spreadsheetIds[String(s)];
      items.push(`
        <div class="drive-file-item">
          <div>
            <strong>Semester ${s}</strong>
            <div class="hint">${fId ? 'Drive Folder Ready' : 'Folder pending'} • ${sId ? 'Sheet Ready' : 'Sheet pending'}</div>
          </div>
          <div style="display:flex; gap:6px;">
            ${fId ? `<a href="https://drive.google.com/drive/folders/${escapeHtml(fId)}" target="_blank" class="btn btn-sm btn-secondary">Drive</a>` : ''}
            ${sId ? `<a href="https://docs.google.com/spreadsheets/d/${escapeHtml(sId)}/edit" target="_blank" class="btn btn-sm btn-primary">Sheet</a>` : ''}
          </div>
        </div>
      `);
    }
    grid.innerHTML = items.join('');
  }
}

async function saveOAuthSettings() {
  const rootVal = document.getElementById('gOAuthRootFolder').value.trim();
  const looksLikeFolderIdOrUrl = rootVal.includes('drive.google.com') || /^[a-zA-Z0-9_-]{18,}$/.test(rootVal);
  const payload = {
    authMode: 'oauth2',
    rootFolderName: !looksLikeFolderIdOrUrl && rootVal ? rootVal : 'EC_Department_CMS',
    rootFolderId: looksLikeFolderIdOrUrl ? rootVal : '',
    oauth: {
      clientId: document.getElementById('gOAuthClientId').value.trim(),
      clientSecret: document.getElementById('gOAuthClientSecret').value.trim() || undefined,
      redirectUri: document.getElementById('gOAuthRedirectUri').value.trim(),
    },
  };
  const res = await fetch('/api/admin/google/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) {
    setAdminAuthenticated(false);
    throw new Error('Faculty session expired. Please sign in again.');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to save OAuth config');
  return data;
}

async function handleSaveOAuthConfig(e) {
  e.preventDefault();
  const errBox = document.getElementById('googleStatusError');
  const okBox = document.getElementById('googleStatusSuccess');
  errBox.classList.add('hidden');
  okBox.classList.add('hidden');
  try {
    await saveOAuthSettings();
    okBox.textContent = 'OAuth settings saved. Click "Save & Connect Google Account →" to authorize.';
    okBox.classList.remove('hidden');
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

async function handleConnectOAuth() {
  const errBox = document.getElementById('googleStatusError');
  errBox.classList.add('hidden');
  try {
    await saveOAuthSettings();
    const res = await fetch('/api/admin/google/oauth/url');
    if (res.status === 401) {
      setAdminAuthenticated(false);
      return;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to generate OAuth URL');
    window.location.href = data.url;
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

async function handleTestGoogleConnection() {
  const errBox = document.getElementById('googleStatusError');
  const okBox = document.getElementById('googleStatusSuccess');
  errBox.classList.add('hidden');
  okBox.classList.add('hidden');
  const res = await fetch('/api/admin/google/test', { method: 'POST' });
  if (res.status === 401) {
    setAdminAuthenticated(false);
    return;
  }
  const data = await res.json();
  if (!res.ok) {
    errBox.textContent = data.error || 'Connection test failed.';
    errBox.classList.remove('hidden');
    return;
  }
  await loadGoogleStatus();
  okBox.textContent = data.message;
  okBox.classList.remove('hidden');
}

async function handleProvisionGoogle() {
  const errBox = document.getElementById('googleStatusError');
  const okBox = document.getElementById('googleStatusSuccess');
  errBox.classList.add('hidden');
  okBox.classList.add('hidden');

  const res = await fetch('/api/admin/google/provision', { method: 'POST' });
  if (res.status === 401) {
    setAdminAuthenticated(false);
    return;
  }
  const data = await res.json();
  if (!res.ok) {
    errBox.textContent = data.error;
    errBox.classList.remove('hidden');
    return;
  }
  await loadGoogleStatus();
  okBox.textContent = data.message;
  okBox.classList.remove('hidden');
}

async function handleSyncAllGoogle() {
  const errBox = document.getElementById('googleStatusError');
  const okBox = document.getElementById('googleStatusSuccess');
  const btn = document.getElementById('googleSyncAllBtn');
  errBox.classList.add('hidden');
  okBox.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Syncing to Google...';

  try {
    const res = await fetch('/api/admin/google/sync-all', { method: 'POST' });
    if (res.status === 401) {
      setAdminAuthenticated(false);
      return;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sync failed');
    await loadGoogleStatus();
    okBox.textContent = data.message;
    okBox.classList.remove('hidden');
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sync All Records Now';
  }
}

async function handleDisconnectGoogle() {
  if (!confirm('Disconnect Google Drive & Sheets integration? Local backups remain intact.')) return;
  await fetch('/api/admin/google/disconnect', { method: 'POST' });
  await loadGoogleStatus();
}

async function checkSession() {
  try {
    const res = await fetch('/api/auth/session');
    const data = await res.json();
    const params = new URLSearchParams(window.location.search);
    if (data.authenticated && (params.get('google') === 'connected' || params.get('googleError'))) {
      adminState.activeTab = 'google';
    }
    setAdminAuthenticated(Boolean(data.authenticated));
    if (data.authenticated && params.get('google') === 'connected') {
      const okBox = document.getElementById('googleStatusSuccess');
      okBox.textContent = 'Google Drive & Google Sheets connected and 8 folders + 8 sheets provisioned!';
      okBox.classList.remove('hidden');
    } else if (data.authenticated && params.get('googleError')) {
      const errBox = document.getElementById('googleStatusError');
      errBox.textContent = `Google OAuth error: ${params.get('googleError')}`;
      errBox.classList.remove('hidden');
    }
  } catch {
    setAdminAuthenticated(false);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  checkSession();

  document.getElementById('facultyLoginForm').addEventListener('submit', handleFacultyLogin);
  document.getElementById('facultyLogoutBtn').addEventListener('click', handleFacultyLogout);
  document.getElementById('refreshSemestersBtn').addEventListener('click', loadSemestersOverview);
  document.getElementById('calendarConfigForm').addEventListener('submit', handleSaveConfig);
  document.getElementById('studentOverrideForm').addEventListener('submit', handleSaveOverride);
  document.getElementById('googleOAuthForm').addEventListener('submit', handleSaveOAuthConfig);
  document.getElementById('googleConnectOAuthBtn').addEventListener('click', handleConnectOAuth);
  document.getElementById('googleTestBtn').addEventListener('click', handleTestGoogleConnection);
  document.getElementById('googleProvisionBtn').addEventListener('click', handleProvisionGoogle);
  document.getElementById('googleSyncAllBtn').addEventListener('click', handleSyncAllGoogle);
  document.getElementById('googleDisconnectBtn').addEventListener('click', handleDisconnectGoogle);

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.tab));
  });

  const defaultCallbackUri = `${window.location.origin}/api/admin/google/oauth/callback`;
  const checklistUriEl = document.getElementById('checklistCallbackUri');
  if (checklistUriEl) checklistUriEl.textContent = defaultCallbackUri;
  const redirectInputEl = document.getElementById('gOAuthRedirectUri');
  if (redirectInputEl && !redirectInputEl.value) redirectInputEl.value = defaultCallbackUri;

  const simDateInput = document.getElementById('simDateInput');
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  simDateInput.value = todayIso;
  simDateInput.addEventListener('change', (e) => loadBatchCalendar(e.target.value));

  const presetContainer = document.getElementById('presetDateBtns');
  if (presetContainer) {
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const nextJanYear = year + 1;
    const nextJunYear = month >= 6 ? year + 1 : year;
    const presets = [
      { label: 'Today', date: todayIso },
      { label: `Feb ${nextJanYear}`, date: `${nextJanYear}-02-15` },
      { label: `Aug ${nextJunYear}`, date: `${nextJunYear}-08-15` },
      { label: `Feb ${nextJanYear + 1}`, date: `${nextJanYear + 1}-02-15` },
    ];
    presets.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm btn-secondary preset-date';
      btn.dataset.date = p.date;
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        simDateInput.value = p.date;
        loadBatchCalendar(p.date);
      });
      presetContainer.appendChild(btn);
    });
  }
});
