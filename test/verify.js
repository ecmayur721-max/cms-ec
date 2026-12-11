const assert = require('assert');
const fs = require('fs');
const http = require('http');
const ExcelJS = require('exceljs');
const { PDFDocument } = require('pdf-lib');

const {
  parseBatchFromEnrollment,
  calculateBatchStatus,
  getActiveBatches,
  getKolkataDateParts,
} = require('../src/utils/academicCalendar');
const {
  initializeStorage,
  getDriveFolderPath,
  getExcelFilePath,
} = require('../src/utils/storage');
const {
  GOOGLE_CONFIG_FILE,
  formatDateDDMMMYYYY,
  parseDDMMMYYYYToISO,
  formatGoogleError,
} = require('../src/utils/googleWorkspace');
const { app, FACULTY_USERNAME, FACULTY_PASSCODE } = require('../src/server');

async function run() {
  console.log('1. Testing Asia/Kolkata boundary transitions (Dec 31->Jan 1 & May 31->Jun 1)...');
  assert.strictEqual(parseBatchFromEnrollment('24EC001'), 2024);
  assert.strictEqual(parseBatchFromEnrollment('24 EC 001'), 2024);
  assert.strictEqual(parseBatchFromEnrollment('25ec019'), 2025);
  assert.strictEqual(parseBatchFromEnrollment('26EC102'), 2026);
  assert.strictEqual(parseBatchFromEnrollment('26 EC 001'), 2026);
  assert.strictEqual(parseBatchFromEnrollment('26'), 2026);

  // Dec 31, 2026 23:59:59 IST == 2026-12-31T18:29:59Z
  const dec31LateIST = new Date('2026-12-31T18:29:59Z');
  assert.strictEqual(getKolkataDateParts(dec31LateIST).isoDate, '2026-12-31');
  const b24Dec31 = calculateBatchStatus(2024, dec31LateIST);
  assert.strictEqual(b24Dec31.semester, 5);
  assert.strictEqual(b24Dec31.yearOfStudy, 3);

  // Jan 1, 2027 00:00:00 IST == 2026-12-31T18:30:00Z
  const jan1StartIST = new Date('2026-12-31T18:30:00Z');
  assert.strictEqual(getKolkataDateParts(jan1StartIST).isoDate, '2027-01-01');
  const b24Jan1 = calculateBatchStatus(2024, jan1StartIST);
  assert.strictEqual(b24Jan1.semester, 6);
  assert.strictEqual(b24Jan1.yearOfStudy, 3);

  // May 31, 2027 23:59:59 IST == 2027-05-31T18:29:59Z
  const may31LateIST = new Date('2027-05-31T18:29:59Z');
  assert.strictEqual(getKolkataDateParts(may31LateIST).isoDate, '2027-05-31');
  assert.strictEqual(calculateBatchStatus(2024, may31LateIST).semester, 6);
  assert.strictEqual(calculateBatchStatus(2023, may31LateIST).semester, 8);
  assert.strictEqual(calculateBatchStatus(2027, may31LateIST).status, 'upcoming');

  // Jun 1, 2027 00:00:00 IST == 2027-05-31T18:30:00Z
  const jun1StartIST = new Date('2027-05-31T18:30:00Z');
  assert.strictEqual(getKolkataDateParts(jun1StartIST).isoDate, '2027-06-01');
  const b24Jun1 = calculateBatchStatus(2024, jun1StartIST);
  assert.strictEqual(b24Jun1.semester, 7);
  assert.strictEqual(b24Jun1.yearOfStudy, 4);
  assert.strictEqual(calculateBatchStatus(2027, jun1StartIST).semester, 1);
  assert.strictEqual(calculateBatchStatus(2027, jun1StartIST).status, 'active');
  assert.strictEqual(calculateBatchStatus(2023, jun1StartIST).status, 'graduated');

  // Active batches automatically drop 2023 and introduce 2027 on June 1, 2027
  const activeBeforeJun1 = getActiveBatches(may31LateIST).map((b) => b.batchYear);
  assert.deepStrictEqual(activeBeforeJun1, [2023, 2024, 2025, 2026]);
  const activeOnJun1 = getActiveBatches(jun1StartIST).map((b) => b.batchYear);
  assert.deepStrictEqual(activeOnJun1, [2024, 2025, 2026, 2027]);
  console.log('   OK: IST transition boundaries and dynamic batch discovery verified.');

  console.log('2. Testing 8 Drive folders & 8 Excel files initialization...');
  await initializeStorage('http://localhost:0');
  for (let s = 1; s <= 8; s += 1) {
    assert.ok(fs.existsSync(getDriveFolderPath(s)), `Missing Drive folder Sem ${s}`);
    assert.ok(fs.existsSync(getExcelFilePath(s)), `Missing Excel file Sem ${s}`);
  }
  console.log('   OK: 8 Drive folders and 8 Excel files verified.');

  console.log('3. Testing authoritative backend validation, historical preservation & faculty auth...');
  const originalGetNow = app.locals.getNow;
  app.locals.getNow = () => new Date('2026-12-02T12:00:00+05:30');

  // Preserve live Google OAuth/Drive config during automated offline tests
  const hadGoogleConfig = fs.existsSync(GOOGLE_CONFIG_FILE);
  const savedGoogleConfig = hadGoogleConfig ? fs.readFileSync(GOOGLE_CONFIG_FILE, 'utf8') : null;
  if (hadGoogleConfig) {
    const parsed = JSON.parse(savedGoogleConfig);
    parsed.enabled = false;
    fs.writeFileSync(GOOGLE_CONFIG_FILE, JSON.stringify(parsed, null, 2), 'utf8');
  }

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://localhost:${port}`;

  function buildSubmissionForm({
    enrollmentNo,
    firstName = 'Aarav',
    middleName = 'Rajesh',
    lastName = 'Shah',
    semester,
    count = 1,
    durationFrom = '2026-07-01',
    durationTo = '2026-08-15',
    issueDate = '2026-08-20',
  }) {
    const form = new FormData();
    form.append('enrollmentNo', enrollmentNo);
    form.append('firstName', firstName);
    form.append('middleName', middleName);
    form.append('lastName', lastName);
    form.append('program', 'B.Tech');
    form.append('department', 'EC');
    form.append('semester', String(semester));
    const meta = [];
    for (let i = 1; i <= count; i += 1) {
      meta.push({
        courseTitle: `Course ${i}`,
        platform: i % 2 === 0 ? 'NPTEL' : 'Coursera',
        durationFrom,
        durationTo,
        issueDate,
        hours: 10 * i,
        credits: i % 2 === 0 ? 3 : 0,
        partOfCurriculum: 'Yes',
      });
      form.append(
        `certFile_${i - 1}`,
        new Blob([`%PDF-1.4\n%Test Cert ${i}`], { type: 'application/pdf' }),
        `raw_${i}.pdf`
      );
    }
    form.append('metadata', JSON.stringify(meta));
    return form;
  }

  try {
    // Unauthenticated faculty endpoints blocked
    assert.strictEqual((await fetch(`${baseUrl}/api/semesters`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/semesters/5`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/semesters/5/excel`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/semesters/5/merged-pdf`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/calendar/overview`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/admin/academic-config`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/admin/google/status`)).status, 401);

    // Public active-batches endpoint returns [2023, 2024, 2025, 2026] on Dec 2, 2026
    const activeRes = await fetch(`${baseUrl}/api/calendar/active-batches?program=B.Tech`);
    assert.strictEqual(activeRes.status, 200);
    const activeData = await activeRes.json();
    assert.deepStrictEqual(
      activeData.activeBatches.map((b) => b.batchYear),
      [2023, 2024, 2025, 2026]
    );

    // Reject invalid enrollment ID formats
    for (const badId of ['24EC', 'ABC001', '24EC001!', '24']) {
      const badIdRes = await fetch(`${baseUrl}/api/submissions`, {
        method: 'POST',
        body: buildSubmissionForm({ enrollmentNo: badId, semester: 5 }),
      });
      assert.strictEqual(badIdRes.status, 400);
      assert.strictEqual((await badIdRes.json()).code, 'INVALID_ENROLLMENT_ID');
    }

    // Reject invalid student names (digits, symbols, missing lastName)
    const badName1 = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', firstName: 'Aarav123', semester: 5 }),
    });
    assert.strictEqual(badName1.status, 400);
    assert.strictEqual((await badName1.json()).code, 'INVALID_STUDENT_NAME');

    const badName2 = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', lastName: '', semester: 5 }),
    });
    assert.strictEqual(badName2.status, 400);
    assert.strictEqual((await badName2.json()).code, 'INVALID_STUDENT_NAME');

    const badName3 = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', middleName: 'R@j', semester: 5 }),
    });
    assert.strictEqual(badName3.status, 400);
    assert.strictEqual((await badName3.json()).code, 'INVALID_STUDENT_NAME');

    // Reject future batch (27EC001 in Dec 2026)
    const futureBatchRes = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '27EC001', semester: 1 }),
    });
    assert.strictEqual(futureBatchRes.status, 400);
    assert.strictEqual((await futureBatchRes.json()).code, 'FUTURE_BATCH');

    // Reject completed program batch (22EC001 in Dec 2026 -> Sem 9 > 8)
    const completedRes = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '22EC001', semester: 8 }),
    });
    assert.strictEqual(completedRes.status, 400);
    assert.strictEqual((await completedRes.json()).code, 'COMPLETED_PROGRAM');

    // Reject invalid future semester for active batch (24EC001 in Sem 5 trying Sem 6; 26EC001 trying Sem 2)
    const futureSemRes = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', semester: 6 }),
    });
    assert.strictEqual(futureSemRes.status, 400);
    assert.strictEqual((await futureSemRes.json()).code, 'INVALID_SEMESTER_FOR_BATCH');

    const sem2For26Res = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '26EC001', semester: 2 }),
    });
    assert.strictEqual(sem2For26Res.status, 400);

    // Reject impossible certificate years (e.g. 5652 or 0003) and reversed date ranges
    const badYearHigh = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', semester: 5, durationFrom: '5652-02-02' }),
    });
    assert.strictEqual(badYearHigh.status, 400);
    assert.strictEqual((await badYearHigh.json()).code, 'INVALID_CERTIFICATE_DATE');

    const badYearLow = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', semester: 5, issueDate: '0003-02-05' }),
    });
    assert.strictEqual(badYearLow.status, 400);
    assert.strictEqual((await badYearLow.json()).code, 'INVALID_CERTIFICATE_DATE');

    const reversedDates = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({
        enrollmentNo: '24EC001',
        semester: 5,
        durationFrom: '2026-09-01',
        durationTo: '2026-08-01',
      }),
    });
    assert.strictEqual(reversedDates.status, 400);
    assert.strictEqual((await reversedDates.json()).code, 'INVALID_CERTIFICATE_DATE');

    // Valid current-semester 5-certificate upload for 24EC001 (Sem 5)
    const res1 = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', semester: 5, count: 5 }),
    });
    assert.strictEqual(res1.status, 201);
    const body1 = await res1.json();
    assert.strictEqual(body1.addedCertificates.length, 5);
    assert.strictEqual(body1.addedCertificates[0].activitySemester, 5);
    assert.strictEqual(body1.addedCertificates[0].activityAcademicYear, 3);
    assert.strictEqual(body1.addedCertificates[0].certificateIssueDate, '2026-08-20');

    // Valid historical submission for completed Semester 3 by 24EC001
    const histRes = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', semester: 3, count: 1 }),
    });
    assert.strictEqual(histRes.status, 201);
    const histBody = await histRes.json();
    assert.strictEqual(histBody.addedCertificates[0].activitySemester, 3);
    assert.strictEqual(histBody.addedCertificates[0].activityAcademicYear, 2);

    // Direct Drive access
    const driveRes = await fetch(`${baseUrl}${body1.addedCertificates[0].driveUrl}`);
    assert.strictEqual(driveRes.status, 200);

    // Follow-up 6th certificate in Sem 5 merges into the SAME student block
    const res2 = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      body: buildSubmissionForm({ enrollmentNo: '24EC001', semester: 5, count: 1 }),
    });
    assert.strictEqual(res2.status, 201);
    const body2 = await res2.json();
    assert.strictEqual(
      body2.addedCertificates[0].storedFileName,
      'Aarav_Rajesh_Shah_24EC001_Cert6.pdf'
    );

    // Faculty login
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: FACULTY_USERNAME, passcode: 'wrong' }),
    });
    assert.strictEqual(badLogin.status, 401);

    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: FACULTY_USERNAME, passcode: FACULTY_PASSCODE }),
    });
    assert.strictEqual(goodLogin.status, 200);
    const { token } = await goodLogin.json();
    const authHeaders = { 'x-faculty-token': token };

    // Simulate student progressing to Semester 7 (July 2027) -> historical Sem 3 cert stays in Sem 3!
    app.locals.getNow = () => new Date('2027-07-15T12:00:00+05:30');
    const sem3Future = await (
      await fetch(`${baseUrl}/api/semesters/3`, { headers: authHeaders })
    ).json();
    assert.strictEqual(sem3Future.studentCount, 1);
    assert.strictEqual(sem3Future.students[0].currentAcademicStatus.semester, 7);
    assert.strictEqual(sem3Future.students[0].certificates[0].activitySemester, 3);
    assert.strictEqual(sem3Future.students[0].certificates[0].activityAcademicYear, 2);

    // Test administrative student override (lateral entry / delayed progression)
    const ovrRes = await fetch(`${baseUrl}/api/admin/overrides`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enrollmentNo: '24EC099',
        type: 'delayed_progression',
        semesterOffset: -2,
        reason: '1-year academic break',
      }),
    });
    assert.strictEqual(ovrRes.status, 201);
    const resolvedOvr = await (
      await fetch(`${baseUrl}/api/calendar/resolve?enrollmentNo=24EC099`)
    ).json();
    // In Jul 2027, 24 batch standard = Sem 7; with -2 offset = Sem 5
    assert.strictEqual(resolvedOvr.status.semester, 5);
    assert.strictEqual(
      (
        await fetch(`${baseUrl}/api/admin/overrides/24EC099`, {
          method: 'DELETE',
          headers: authHeaders,
        })
      ).status,
      200
    );

    // Verify Excel workbook for Sem 5
    assert.strictEqual((await fetch(`${baseUrl}/api/semesters/5/excel`, { headers: authHeaders })).status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(getExcelFilePath(5));
    const ws = wb.getWorksheet('Semester_5');
    assert.ok(ws, 'Semester_5 sheet must exist');
    assert.strictEqual(ws.getCell('A3').value, 1);
    assert.strictEqual(ws.getCell('C3').value, '24EC001');
    assert.ok(ws.getCell('A8').isMerged, 'Student cells should be merged across 6 cert rows');
    assert.strictEqual(ws.getCell('H8').value, 6);
    assert.ok(ws.getCell('Q3').value.hyperlink.includes('Aarav_Rajesh_Shah_24EC001_Cert1.pdf'));
    assert.strictEqual(ws.getCell('R3').value, '20-Aug-2026');
    console.log('   OK: Validation, historical preservation, overrides & Excel verified.');

    // Clean up test certificates
    const sem5Ids = [
      ...body1.addedCertificates.map((c) => c.id),
      ...body2.addedCertificates.map((c) => c.id),
    ];
    for (const id of sem5Ids) {
      assert.strictEqual(
        (
          await fetch(`${baseUrl}/api/semesters/5/certificates/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: authHeaders,
          })
        ).status,
        200
      );
    }
    assert.strictEqual(
      (
        await fetch(
          `${baseUrl}/api/semesters/3/certificates/${encodeURIComponent(histBody.addedCertificates[0].id)}`,
          { method: 'DELETE', headers: authHeaders }
        )
      ).status,
      200
    );
    const sem5After = await (
      await fetch(`${baseUrl}/api/semesters/5`, { headers: authHeaders })
    ).json();
    assert.strictEqual(sem5After.studentCount, 0);

    // Test ascending ID order: submit 24EC020 first, then 24EC005 -> 24EC005 must come first
    app.locals.getNow = () => new Date('2026-12-02T12:00:00+05:30');
    const sortResHigh = await (
      await fetch(`${baseUrl}/api/submissions`, {
        method: 'POST',
        body: buildSubmissionForm({ enrollmentNo: '24EC020', firstName: 'Zara', lastName: 'Modi', semester: 5 }),
      })
    ).json();
    const sortResLow = await (
      await fetch(`${baseUrl}/api/submissions`, {
        method: 'POST',
        body: buildSubmissionForm({ enrollmentNo: '24EC005', firstName: 'Kabir', lastName: 'Mehta', semester: 5 }),
      })
    ).json();

    const sortedSem5 = await (
      await fetch(`${baseUrl}/api/semesters/5`, { headers: authHeaders })
    ).json();
    assert.strictEqual(sortedSem5.students[0].enrollmentNo, '24EC005');
    assert.strictEqual(sortedSem5.students[1].enrollmentNo, '24EC020');

    const wbSorted = new ExcelJS.Workbook();
    await wbSorted.xlsx.readFile(getExcelFilePath(5));
    const wsSorted = wbSorted.getWorksheet('Semester_5');
    assert.strictEqual(wsSorted.getCell('C3').value, '24EC005');
    assert.strictEqual(wsSorted.getCell('C4').value, '24EC020');

    for (const id of [
      sortResHigh.addedCertificates[0].id,
      sortResLow.addedCertificates[0].id,
    ]) {
      assert.strictEqual(
        (
          await fetch(`${baseUrl}/api/semesters/5/certificates/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: authHeaders,
          })
        ).status,
        200
      );
    }
    console.log('   OK: Ascending ID ordering across registry and Excel verified.');

    // Enforce PDF-only uploads: reject PNG extension and disguised PNG renamed as .pdf
    const tinyPngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const pngForm = new FormData();
    pngForm.append('enrollmentNo', '24EC005');
    pngForm.append('firstName', 'Kabir');
    pngForm.append('lastName', 'Mehta');
    pngForm.append('department', 'EC');
    pngForm.append('semester', '5');
    pngForm.append('certFile_0', new Blob([tinyPngBytes], { type: 'image/png' }), 'kabir_1.png');
    pngForm.append('metadata', JSON.stringify([{
      courseTitle: 'PNG Test',
      platform: 'Coursera',
      durationFrom: '2026-07-01',
      durationTo: '2026-08-10',
      issueDate: '2026-08-15',
      hours: 10,
      credits: 1,
      partOfCurriculum: 'Yes',
    }]));
    assert.strictEqual((await fetch(`${baseUrl}/api/submissions`, { method: 'POST', body: pngForm })).status, 400);

    const fakePdfForm = new FormData();
    fakePdfForm.append('enrollmentNo', '24EC005');
    fakePdfForm.append('firstName', 'Kabir');
    fakePdfForm.append('lastName', 'Mehta');
    fakePdfForm.append('department', 'EC');
    fakePdfForm.append('semester', '5');
    fakePdfForm.append('certFile_0', new Blob([tinyPngBytes], { type: 'application/pdf' }), 'fake.pdf');
    fakePdfForm.append('metadata', JSON.stringify([{
      courseTitle: 'Fake PDF Test',
      platform: 'Coursera',
      durationFrom: '2026-07-01',
      durationTo: '2026-08-10',
      issueDate: '2026-08-15',
      hours: 10,
      credits: 1,
      partOfCurriculum: 'Yes',
    }]));
    const fakePdfRes = await fetch(`${baseUrl}/api/submissions`, { method: 'POST', body: fakePdfForm });
    assert.strictEqual(fakePdfRes.status, 400);
    assert.strictEqual((await fakePdfRes.json()).code, 'PDF_ONLY_REQUIRED');

    // Test Combined Semester PDF export in ascending sheet sequence (PDF-only)
    const emptyMergeRes = await fetch(`${baseUrl}/api/semesters/5/merged-pdf`, { headers: authHeaders });
    assert.strictEqual(emptyMergeRes.status, 404);

    async function makePdfBytes(width, height = 300) {
      const doc = await PDFDocument.create();
      doc.addPage([width, height]);
      return Buffer.from(await doc.save());
    }

    const fHigh = new FormData();
    fHigh.append('enrollmentNo', '24EC020');
    fHigh.append('firstName', 'Zara');
    fHigh.append('lastName', 'Modi');
    fHigh.append('department', 'EC');
    fHigh.append('semester', '5');
    fHigh.append('certFile_0', new Blob([await makePdfBytes(510)], { type: 'application/pdf' }), 'zara_1.pdf');
    fHigh.append('metadata', JSON.stringify([{
      courseTitle: 'Zara Course 1',
      platform: 'NPTEL',
      durationFrom: '2026-07-01',
      durationTo: '2026-08-15',
      issueDate: '2026-08-20',
      hours: 20,
      credits: 2,
      partOfCurriculum: 'Yes',
    }]));
    const mergeHigh = await (await fetch(`${baseUrl}/api/submissions`, { method: 'POST', body: fHigh })).json();

    const fLow = new FormData();
    fLow.append('enrollmentNo', '24EC005');
    fLow.append('firstName', 'Kabir');
    fLow.append('lastName', 'Mehta');
    fLow.append('department', 'EC');
    fLow.append('semester', '5');
    fLow.append('certFile_0', new Blob([await makePdfBytes(400)], { type: 'application/pdf' }), 'kabir_1.pdf');
    fLow.append('certFile_1', new Blob([await makePdfBytes(420)], { type: 'application/pdf' }), 'kabir_2.pdf');
    fLow.append('certFile_2', new Blob([await makePdfBytes(440)], { type: 'application/pdf' }), 'kabir_3.pdf');
    fLow.append('metadata', JSON.stringify([
      { courseTitle: 'Kabir Course 1', platform: 'Coursera', durationFrom: '2026-07-01', durationTo: '2026-08-10', issueDate: '2026-08-15', hours: 10, credits: 1, partOfCurriculum: 'Yes' },
      { courseTitle: 'Kabir Course 2', platform: 'NPTEL', durationFrom: '2026-07-05', durationTo: '2026-08-15', issueDate: '2026-08-20', hours: 15, credits: 2, partOfCurriculum: 'Yes' },
      { courseTitle: 'Kabir Course 3', platform: 'SWAYAM', durationFrom: '2026-07-10', durationTo: '2026-08-20', issueDate: '2026-08-25', hours: 20, credits: 2, partOfCurriculum: 'No' },
    ]));
    const mergeLow = await (await fetch(`${baseUrl}/api/submissions`, { method: 'POST', body: fLow })).json();

    const mergedRes = await fetch(`${baseUrl}/api/semesters/5/merged-pdf`, { headers: authHeaders });
    assert.strictEqual(mergedRes.status, 200);
    assert.ok((mergedRes.headers.get('content-type') || '').includes('application/pdf'));
    assert.ok((mergedRes.headers.get('content-disposition') || '').includes('SEM_5_All_Certificates.pdf'));

    const mergedBuf = Buffer.from(await mergedRes.arrayBuffer());
    const mergedDoc = await PDFDocument.load(mergedBuf);
    const widths = mergedDoc.getPages().map((p) => Math.round(p.getWidth()));
    assert.deepStrictEqual(widths, [400, 420, 440, 510]);

    for (const id of [
      ...mergeHigh.addedCertificates.map((c) => c.id),
      ...mergeLow.addedCertificates.map((c) => c.id),
    ]) {
      assert.strictEqual(
        (
          await fetch(`${baseUrl}/api/semesters/5/certificates/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: authHeaders,
          })
        ).status,
        200
      );
    }
    console.log('   OK: Combined semester PDF export in exact sheet sequence verified.');

    // Google Workspace config & validation checks
    const gStatusRes = await fetch(`${baseUrl}/api/admin/google/status`, { headers: authHeaders });
    assert.strictEqual(gStatusRes.status, 200);
    const badSaRes = await fetch(`${baseUrl}/api/admin/google/config`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ serviceAccountJson: '{"invalid":true}' }),
    });
    assert.strictEqual(badSaRes.status, 400);

    const goodUrlRes = await fetch(`${baseUrl}/api/admin/google/config`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authMode: 'oauth2',
        rootFolderId: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWx',
        enabled: false,
      }),
    });
    assert.strictEqual(goodUrlRes.status, 200);
    assert.strictEqual((await goodUrlRes.json()).rootFolderId, '1AbCdEfGhIjKlMnOpQrStUvWx');

    await fetch(`${baseUrl}/api/admin/google/config`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootFolderId: '', enabled: false }),
    });
    console.log('   OK: Google Workspace routes & cleanup verified.');

    // Date round-trip & Google Sheets serial date recovery checks
    assert.strictEqual(formatDateDDMMMYYYY('2026-08-01'), '01-Aug-2026');
    assert.strictEqual(parseDDMMMYYYYToISO('01-Aug-2026'), '2026-08-01');
    assert.strictEqual(parseDDMMMYYYYToISO("'06-Nov-2026"), '2026-11-06');
    assert.strictEqual(parseDDMMMYYYYToISO(46362), '2026-12-06');
    assert.strictEqual(parseDDMMMYYYYToISO('01-Jan-46332'), '2026-11-06');
    assert.strictEqual(parseDDMMMYYYYToISO(16193028), '2026-08-01');
    assert.strictEqual(formatDateDDMMMYYYY(16193028), '01-Aug-2026');
    assert.strictEqual(formatDateDDMMMYYYY(46362), '06-Dec-2026');
    assert.ok(formatGoogleError({ message: 'invalid_grant' }).includes('Publish App'));
    console.log('   OK: Date format & Sheets serial recovery verified.');
    console.log('\nALL DYNAMIC ACADEMIC & CMS TESTS PASSED!');
  } finally {
    app.locals.getNow = originalGetNow;
    if (hadGoogleConfig) {
      fs.writeFileSync(GOOGLE_CONFIG_FILE, savedGoogleConfig, 'utf8');
    }
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
