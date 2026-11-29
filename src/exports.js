'use strict';

/**
 * Report and export builders: PDF reports, CSV and Excel-compatible output.
 * Every export reads straight from GPG_STUDENT_DATABASE with the same query
 * logic, so exported records always match the database exactly.
 */

const config = require('./config');
const { PdfBuilder, COLORS } = require('./pdf');
const db = require('./db');

const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/* ------------------------------------------------------------------ */
/* Data access                                                         */
/* ------------------------------------------------------------------ */

const SCOPES = {
  all: { label: 'Complete student list', tableLabel: 'All divisions and batches' },
  division: { label: 'Division student list', tableLabel: 'Single division' },
  batch: { label: 'Batch student list', tableLabel: 'Single batch' },
  enrollment: { label: 'Enrollment number list', tableLabel: 'Enrollment numbers only' },
};

function resolveScope(scope, value) {
  const key = Object.prototype.hasOwnProperty.call(SCOPES, scope) ? scope : 'all';
  let filter = '';

  if (key === 'division' && config.divisions.includes(value)) filter = value;
  if (key === 'batch' && /^[A-C][1-9]$/.test(value || '')) filter = value;

  return { key, filter, meta: SCOPES[key] };
}

async function fetchStudents(scope, value, sort = 'sr_no') {
  const { key, filter } = resolveScope(scope, value);

  const conditions = [];
  const params = [];

  if (key === 'division' && filter) {
    conditions.push('DIVISION = ?');
    params.push(filter);
  }
  if (key === 'batch' && filter) {
    conditions.push('BATCH = ?');
    params.push(filter);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const order = sort === 'name' ? 'ORDER BY NAME ASC, SR_NO ASC'
    : sort === 'enrollment_no' ? 'ORDER BY ENROLLMENT_NO ASC'
      : 'ORDER BY SR_NO ASC';

  const { rows } = await db.query(
    `SELECT SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH FROM GPG_STUDENT_DATABASE ${where} ${order}`,
    params,
  );

  return rows.map((row) => ({
    sr_no: Number(row.sr_no ?? row.SR_NO),
    enrollment_no: normalize(row.enrollment_no ?? row.ENROLLMENT_NO),
    name: normalize(row.name ?? row.NAME),
    division: normalize(row.division ?? row.DIVISION),
    batch: normalize(row.batch ?? row.BATCH),
  }));
}

/** Division / batch rollups used by the report cover summary. */
async function summarise(students) {
  const divisions = {};
  const batches = {};
  for (const student of students) {
    divisions[student.division] = (divisions[student.division] || 0) + 1;
    batches[student.batch] = (batches[student.batch] || 0) + 1;
  }
  return { divisions, batches, total: students.length };
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

function buildPdf(students, scopeInfo, { title, subtitle }) {
  const doc = new PdfBuilder({ margin: 42 });
  const summary = summarise(students);
  const generated = new Date();

  const header = [
    { text: config.institute, font: 'bold', size: 13, color: COLORS.navy },
    { text: `${config.department} Department`, size: 10, color: COLORS.ink },
    { text: `Semester ${config.semester} | Academic Year ${config.academicYear} | ${config.term}`, size: 9, color: COLORS.muted },
    { text: ' ', size: 4 },
    { text: title, font: 'bold', size: 12, color: COLORS.blue },
    { text: subtitle, size: 9, color: COLORS.muted },
    { text: `Report generated: ${generated.toLocaleString('en-IN')} | Records: ${students.length}`, size: 8.5, color: COLORS.muted },
  ];

  doc.y += 78; // leave room for the repeated header block

  if (students.length === 0) {
    doc.text('No student records matched this report.', { x: doc.margin, y: doc.y + 20, size: 11, font: 'bold' });
  } else {
    doc.table({
      columns: [
        { label: 'SR NO', width: 46, align: 'left' },
        { label: 'ENROLLMENT NO', width: 92, align: 'left' },
        { label: 'STUDENT NAME', width: 250, align: 'left' },
        { label: 'DIVISION', width: 60, align: 'center' },
        { label: 'BATCH', width: 63, align: 'center' },
      ],
      rows: students.map((student) => [
        String(student.sr_no),
        student.enrollment_no,
        student.name,
        `Division ${student.division}`,
        student.batch,
      ]),
    });

    // Cover summary (only on the first page, below the table start)
    doc.text(`Total records: ${summary.total}`, { x: doc.margin, y: doc.y + 6, size: 9, font: 'bold' });
    doc.text(
      `Divisions: ${Object.entries(summary.divisions).map(([key, count]) => `${key}=${count}`).join(', ') || 'none'}`,
      { x: doc.margin, y: doc.y + 20, size: 9 },
    );
    doc.text(
      `Batches: ${Object.entries(summary.batches).sort().map(([key, count]) => `${key}=${count}`).join(', ') || 'none'}`,
      { x: doc.margin, y: doc.y + 34, size: 9 },
    );
  }

  return doc.build({
    title,
    header,
    footer: [
      { text: `${config.institute} | ${config.department} | Semester ${config.semester} | AY ${config.academicYear}` },
    ],
  });
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

const CSV_COLUMNS = ['sr_no', 'enrollment_no', 'name', 'division', 'batch'];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv(students) {
  const lines = [
    `# ${config.institute}`,
    `# ${config.department} | Semester ${config.semester} | AY ${config.academicYear}`,
    `# Exported ${new Date().toISOString()} | ${students.length} records`,
    CSV_COLUMNS.join(','),
    ...students.map((student) => CSV_COLUMNS.map((column) => csvCell(student[column])).join(',')),
  ];
  // UTF-8 BOM keeps Excel happy with any non-ASCII names.
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

/* ------------------------------------------------------------------ */
/* Excel (SpreadsheetML 2003 — opens natively in Excel and LibreOffice) */
/* ------------------------------------------------------------------ */

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

function buildExcel(students) {
  const header = ['SR NO', 'Enrollment No', 'Student Name', 'Division', 'Batch'];

  const rows = students.map((student) => `
    <Row ss:Height="16">
      <Cell><Data ss:Type="Number">${student.sr_no}</Data></Cell>
      <Cell><Data ss:Type="String">${xmlEscape(student.enrollment_no)}</Data></Cell>
      <Cell><Data ss:Type="String">${xmlEscape(student.name)}</Data></Cell>
      <Cell><Data ss:Type="String">${xmlEscape(student.division)}</Data></Cell>
      <Cell><Data ss:Type="String">${xmlEscape(student.batch)}</Data></Cell>
    </Row>`).join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="head" ss:Name="Normal">
      <Font ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#142B4A" ss:Pattern="Solid"/>
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#3478D4"/>
      </Borders>
    </Style>
  </Styles>
  <Worksheet ss:Name="Students">
    <Table>
      <Column ss:Width="52"/>
      <Column ss:Width="96"/>
      <Column ss:Width="240"/>
      <Column ss:Width="64"/>
      <Column ss:Width="56"/>
      <Row>
        <Cell ss:StyleID="head"><Data ss:Type="String">${header[0]}</Data></Cell>
        <Cell ss:StyleID="head"><Data ss:Type="String">${header[1]}</Data></Cell>
        <Cell ss:StyleID="head"><Data ss:Type="String">${header[2]}</Data></Cell>
        <Cell ss:StyleID="head"><Data ss:Type="String">${header[3]}</Data></Cell>
        <Cell ss:StyleID="head"><Data ss:Type="String">${header[4]}</Data></Cell>
      </Row>${rows}
    </Table>
    <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
      <PageSetup>
        <Layout x:Orientation="Landscape"/>
      </PageSetup>
    </WorksheetOptions>
  </Worksheet>
</Workbook>`;

  return Buffer.from(xml, 'utf8');
}

/* ------------------------------------------------------------------ */
/* SQL backup dump                                                     */
/* ------------------------------------------------------------------ */

async function buildSqlDump() {
  const students = await fetchStudents('all');
  const date = new Date().toISOString();
  const lines = [
    '-- =====================================================================',
    '-- GPG Student Database - full backup (student records)',
    `-- ${config.institute} | ${config.department} | Semester ${config.semester} | AY ${config.academicYear}`,
    `-- Taken: ${date}`,
    `-- Records: ${students.length}`,
    '-- =====================================================================',
    '',
    ...students.map((student) => `INSERT INTO GPG_STUDENT_DATABASE (SR_NO, ENROLLMENT_NO, NAME, DIVISION, BATCH) `
      + `VALUES (${student.sr_no}, '${xmlEscape(student.enrollment_no)}', '${xmlEscape(student.name)}', `
      + `'${xmlEscape(student.division)}', '${xmlEscape(student.batch)}') ON CONFLICT DO NOTHING;`),
    '',
  ];
  return Buffer.from(lines.join('\n'), 'utf8');
}

module.exports = {
  SCOPES,
  resolveScope,
  fetchStudents,
  summarise,
  buildPdf,
  buildCsv,
  buildExcel,
  buildSqlDump,
};