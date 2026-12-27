const APP_TIMEZONE = 'Europe/Istanbul';
const LOCK_WAIT_MS = 10000;
const SHEET_RULES = 'Kural_Defteri';
const SHEET_SUMMARY = '18:30_Ozet';
const SHEET_PROJECTS = 'Projeler_Rehberi';
const BUDGET_PAYMENTS_SHEET = 'Aylık Ödemeler';
const ALLOWED_MODES = ['auto', 'snoozed', 'paused'];
const ALLOWED_PROJECT_ACTIONS = ['read', 'append_payment', 'export_snapshot'];
const ALLOWED_PROJECT_STATUSES = ['active', 'inactive', 'paused'];
const ALLOWED_PAYMENT_STATUS_CODES = ['Y', 'KK', 'N'];
const TR_MONTHS = [
  'Ocak',
  'Şubat',
  'Mart',
  'Nisan',
  'Mayıs',
  'Haziran',
  'Temmuz',
  'Ağustos',
  'Eylül',
  'Ekim',
  'Kasım',
  'Aralık'
];

const GEMINI_API_KEY_PROP = 'GEMINI_API_KEY';
const GEMINI_MODEL_PROP = 'GEMINI_MODEL';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const ALLOWED_PROPOSED_ACTIONS = [
  'append_payment',
  'upsert_rule',
  'run_summary',
  'reset_rule_test',
  'export_snapshot',
  'undo'
];

const RULES_HEADERS = [
  'rule_id',
  'title',
  'mode',
  'verify',
  'undo_count',
  'last_run_at',
  'last_undo_at',
  'note'
];

const SUMMARY_HEADERS = [
  'day_date',
  'rule_id',
  'summary_line',
  'note'
];

const PROJECTS_HEADERS = [
  'project_id',
  'name',
  'kind',
  'sheet_id',
  'folder_id',
  'allowed_actions',
  'status',
  'updated_at',
  'note'
];

const DEFAULT_RULES = [
  ['R-001', 'Kural 1', 'auto', '2/2', 0, '', '', ''],
  ['R-002', 'Kural 2', 'auto', '2/2', 0, '', '', '']
];

const DEFAULT_BUDGET_PROJECT = {
  project_id: 'butce-2027',
  name: 'Bütçe Takip ve Rapor 2027',
  kind: 'budget_sheet',
  sheet_id: '1iHuf4443O9tmkAG-A6lnx84z8FyheGJfYz4JBQigOEM',
  folder_id: '1vURQa38wWfnF6IHPciwrmJR-eMTfo07R',
  allowed_actions: 'read,append_payment,export_snapshot',
  status: 'active',
  note: 'Finans ve Bütçe klasörü'
};

let CS_LOCK_DEPTH_ = 0;
let CS_ACTIVE_LOCK_ = null;

function withScriptLock_(fn) {
  if (CS_LOCK_DEPTH_ > 0) {
    CS_LOCK_DEPTH_ += 1;
    try {
      return fn();
    } finally {
      CS_LOCK_DEPTH_ -= 1;
    }
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) {
    throw new Error('lock_timeout');
  }

  CS_ACTIVE_LOCK_ = lock;
  CS_LOCK_DEPTH_ = 1;
  try {
    return fn();
  } finally {
    CS_LOCK_DEPTH_ = 0;
    CS_ACTIVE_LOCK_ = null;
    try {
      lock.releaseLock();
    } catch (releaseErr) {
      Logger.log('lock_release_error: ' + releaseErr.message);
    }
  }
}

function todayIsoDate_(date = new Date()) {
  return Utilities.formatDate(date, APP_TIMEZONE, 'yyyy-MM-dd');
}

function nowTimeCompact_(date = new Date()) {
  return Utilities.formatDate(date, APP_TIMEZONE, 'HHmmss');
}

function nowIsoTs_(date = new Date()) {
  return date.toISOString();
}

function normalizeDayDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return todayIsoDate_(value);
  }
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return text;
  }
  const parsed = new Date(text);
  if (!isNaN(parsed.getTime())) {
    return todayIsoDate_(parsed);
  }
  return text;
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSpreadsheet_() {
  const propId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (propId && String(propId).trim()) {
    return SpreadsheetApp.openById(String(propId).trim());
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    return active;
  }
  throw new Error('spreadsheet_not_bound');
}

function ensureSheets_() {
  const ss = getSpreadsheet_();

  let rulesSheet = ss.getSheetByName(SHEET_RULES);
  if (!rulesSheet) {
    rulesSheet = ss.insertSheet(SHEET_RULES);
  }
  if (rulesSheet.getLastRow() === 0) {
    rulesSheet.getRange(1, 1, 1, RULES_HEADERS.length).setValues([RULES_HEADERS]);
    rulesSheet.getRange(2, 4, DEFAULT_RULES.length, 1).setNumberFormat('@');
    rulesSheet.getRange(2, 1, DEFAULT_RULES.length, RULES_HEADERS.length).setValues(DEFAULT_RULES);
    rulesSheet.setFrozenRows(1);
  } else {
    rulesSheet.getRange(1, 1, 1, RULES_HEADERS.length).setValues([RULES_HEADERS]);
    const ruleDataRows = Math.max(1, rulesSheet.getLastRow() - 1);
    rulesSheet.getRange(2, 4, ruleDataRows, 1).setNumberFormat('@');
  }

  let summarySheet = ss.getSheetByName(SHEET_SUMMARY);
  if (!summarySheet) {
    summarySheet = ss.insertSheet(SHEET_SUMMARY);
  }
  if (summarySheet.getLastRow() === 0) {
    summarySheet.getRange(1, 1, 1, SUMMARY_HEADERS.length).setValues([SUMMARY_HEADERS]);
    summarySheet.getRange(2, 1, 1, 1).setNumberFormat('@');
    summarySheet.setFrozenRows(1);
  } else {
    summarySheet.getRange(1, 1, 1, SUMMARY_HEADERS.length).setValues([SUMMARY_HEADERS]);
    const summaryDataRows = Math.max(1, summarySheet.getLastRow() - 1);
    summarySheet.getRange(2, 1, summaryDataRows, 1).setNumberFormat('@');
  }

  let projectsSheet = ss.getSheetByName(SHEET_PROJECTS);
  if (!projectsSheet) {
    projectsSheet = ss.insertSheet(SHEET_PROJECTS);
  }
  if (projectsSheet.getLastRow() === 0) {
    projectsSheet.getRange(1, 1, 1, PROJECTS_HEADERS.length).setValues([PROJECTS_HEADERS]);
    projectsSheet.getRange(2, 1, 1, PROJECTS_HEADERS.length).setNumberFormat('@');
    projectsSheet.getRange(2, 1, 1, PROJECTS_HEADERS.length).setValues([[
      DEFAULT_BUDGET_PROJECT.project_id,
      DEFAULT_BUDGET_PROJECT.name,
      DEFAULT_BUDGET_PROJECT.kind,
      DEFAULT_BUDGET_PROJECT.sheet_id,
      DEFAULT_BUDGET_PROJECT.folder_id,
      DEFAULT_BUDGET_PROJECT.allowed_actions,
      DEFAULT_BUDGET_PROJECT.status,
      nowIsoTs_(),
      DEFAULT_BUDGET_PROJECT.note
    ]]);
    projectsSheet.setFrozenRows(1);
  } else {
    projectsSheet.getRange(1, 1, 1, PROJECTS_HEADERS.length).setValues([PROJECTS_HEADERS]);
    const projDataRows = Math.max(1, projectsSheet.getLastRow() - 1);
    projectsSheet.getRange(2, 1, projDataRows, 1).setNumberFormat('@');
    projectsSheet.getRange(2, 4, projDataRows, 2).setNumberFormat('@');
    projectsSheet.getRange(2, 8, projDataRows, 1).setNumberFormat('@');
    if (projectsSheet.getLastRow() < 2) {
      projectsSheet.getRange(2, 1, 1, PROJECTS_HEADERS.length).setNumberFormat('@');
      projectsSheet.getRange(2, 1, 1, PROJECTS_HEADERS.length).setValues([[
        DEFAULT_BUDGET_PROJECT.project_id,
        DEFAULT_BUDGET_PROJECT.name,
        DEFAULT_BUDGET_PROJECT.kind,
        DEFAULT_BUDGET_PROJECT.sheet_id,
        DEFAULT_BUDGET_PROJECT.folder_id,
        DEFAULT_BUDGET_PROJECT.allowed_actions,
        DEFAULT_BUDGET_PROJECT.status,
        nowIsoTs_(),
        DEFAULT_BUDGET_PROJECT.note
      ]]);
    }
  }

  return { ss, rulesSheet, summarySheet, projectsSheet };
}

function getSheetsForRead_() {
  const ss = getSpreadsheet_();
  const rulesSheet = ss.getSheetByName(SHEET_RULES);
  const summarySheet = ss.getSheetByName(SHEET_SUMMARY);
  const projectsSheet = ss.getSheetByName(SHEET_PROJECTS);
  if (
    rulesSheet &&
    summarySheet &&
    projectsSheet &&
    rulesSheet.getLastRow() >= 1 &&
    summarySheet.getLastRow() >= 1 &&
    projectsSheet.getLastRow() >= 1
  ) {
    return { ss, rulesSheet, summarySheet, projectsSheet };
  }
  return withScriptLock_(() => ensureSheets_());
}

function normalizeVerifyText_(rawValue, displayValue) {
  const shown = String(displayValue == null ? '' : displayValue).trim();
  if (/^\d+\/\d+$/.test(shown)) {
    return shown;
  }
  const raw = String(rawValue == null ? '' : rawValue).trim();
  if (/^\d+\/\d+$/.test(raw)) {
    return raw;
  }
  if (rawValue instanceof Date && !isNaN(rawValue.getTime())) {
    return `${rawValue.getDate()}/${rawValue.getMonth() + 1}`;
  }
  return shown || raw || '';
}

function parseVerifyProgress_(verifyText, fallbackCurrent = 0) {
  const text = String(verifyText == null ? '' : verifyText).trim();
  const match = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!match) {
    return { current: fallbackCurrent, total: 2 };
  }
  const current = Math.max(0, Number(match[1]));
  const total = Math.max(1, Number(match[2]));
  return { current, total };
}

function extractDriveId_(rawInput) {
  const text = String(rawInput == null ? '' : rawInput).trim();
  if (!text) return '';
  const sheetMatch = text.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
  if (sheetMatch) return sheetMatch[1];
  const folderMatch = text.match(/\/folders\/([a-zA-Z0-9_-]{15,})/);
  if (folderMatch) return folderMatch[1];
  const idParamMatch = text.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  if (idParamMatch) return idParamMatch[1];
  return text;
}

function parseAllowedActions_(rawActions) {
  let list = [];
  if (Array.isArray(rawActions)) {
    list = rawActions.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  } else {
    list = String(rawActions == null ? '' : rawActions)
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
  }
  const seen = {};
  const result = [];
  for (let i = 0; i < list.length; i += 1) {
    const act = list[i];
    if (!seen[act]) {
      seen[act] = true;
      result.push(act);
    }
  }
  return result;
}

function parseMoneyAmount_(rawValue) {
  if (typeof rawValue === 'number') {
    if (!isFinite(rawValue)) return NaN;
    return Math.round(rawValue * 100) / 100;
  }
  let text = String(rawValue == null ? '' : rawValue)
    .replace(/[₺\s]/g, '')
    .trim();
  if (!text) return NaN;

  const hasDot = text.indexOf('.') !== -1;
  const hasComma = text.indexOf(',') !== -1;
  if (hasDot && hasComma) {
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    text = text.replace(',', '.');
  }

  const parsed = Number(text);
  if (!isFinite(parsed)) return NaN;
  return Math.round(parsed * 100) / 100;
}

function parsePaymentDate_(rawInput) {
  let year;
  let month;
  let day;

  if (rawInput instanceof Date && !isNaN(rawInput.getTime())) {
    const iso = todayIsoDate_(rawInput);
    const parts = iso.split('-');
    year = Number(parts[0]);
    month = Number(parts[1]);
    day = Number(parts[2]);
  } else {
    const text = String(rawInput == null ? '' : rawInput).trim();
    if (!text) {
      const iso = todayIsoDate_();
      const parts = iso.split('-');
      year = Number(parts[0]);
      month = Number(parts[1]);
      day = Number(parts[2]);
    } else {
      const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
      const trMatch = text.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
      if (isoMatch) {
        year = Number(isoMatch[1]);
        month = Number(isoMatch[2]);
        day = Number(isoMatch[3]);
      } else if (trMatch) {
        day = Number(trMatch[1]);
        month = Number(trMatch[2]);
        year = Number(trMatch[3]);
      } else {
        throw new Error('invalid_date_format: ' + text);
      }
    }
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) {
    throw new Error('invalid_date_value');
  }

  const dateObj = new Date(year, month - 1, day, 12, 0, 0);
  if (
    dateObj.getFullYear() !== year ||
    dateObj.getMonth() !== month - 1 ||
    dateObj.getDate() !== day
  ) {
    throw new Error('invalid_date_value');
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    ay: TR_MONTHS[month - 1],
    ay_no: month,
    iso: `${year}-${mm}-${dd}`,
    display: `${dd}.${mm}.${year}`,
    dateObj
  };
}

function listAllRules_(rulesSheet) {
  const lastRow = rulesSheet.getLastRow();
  if (lastRow < 2) return [];

  const range = rulesSheet.getRange(2, 1, lastRow - 1, RULES_HEADERS.length);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();
  const rules = [];

  for (let i = 0; i < values.length; i += 1) {
    const row = values[i];
    const rowDisplay = displayValues[i];
    const ruleId = String(row[0] == null ? '' : row[0]).trim();
    if (!ruleId) continue;

    rules.push({
      rule_id: ruleId,
      title: String(row[1] == null ? '' : row[1]).trim(),
      mode: String(row[2] == null ? 'auto' : row[2]).trim().toLowerCase() || 'auto',
      verify: normalizeVerifyText_(row[3], rowDisplay[3]) || '2/2',
      undo_count: Number(row[4]) || 0
    });
  }
  return rules;
}

function findRuleRow_(rulesSheet, ruleId) {
  const targetId = String(ruleId || '').trim();
  if (!targetId) return null;

  const lastRow = rulesSheet.getLastRow();
  if (lastRow < 2) return null;

  const range = rulesSheet.getRange(2, 1, lastRow - 1, RULES_HEADERS.length);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();

  for (let i = 0; i < values.length; i += 1) {
    const row = values[i];
    const rowDisplay = displayValues[i];
    const rowRuleId = String(row[0] == null ? '' : row[0]).trim();
    if (rowRuleId === targetId) {
      return {
        rowIndex: i + 2,
        rule_id: rowRuleId,
        title: String(row[1] == null ? '' : row[1]).trim(),
        mode: String(row[2] == null ? 'auto' : row[2]).trim().toLowerCase() || 'auto',
        verify: normalizeVerifyText_(row[3], rowDisplay[3]),
        undo_count: Number(row[4]) || 0,
        last_run_at: String(rowDisplay[5] || row[5] || '').trim(),
        last_undo_at: String(rowDisplay[6] || row[6] || '').trim(),
        note: String(row[7] == null ? '' : row[7]).trim()
      };
    }
  }
  return null;
}

function listAllProjects_(projectsSheet) {
  const lastRow = projectsSheet.getLastRow();
  if (lastRow < 2) return [];

  const displayValues = projectsSheet
    .getRange(2, 1, lastRow - 1, PROJECTS_HEADERS.length)
    .getDisplayValues();
  const projects = [];

  for (let i = 0; i < displayValues.length; i += 1) {
    const row = displayValues[i];
    const projectId = String(row[0] == null ? '' : row[0]).trim();
    if (!projectId) continue;

    projects.push({
      project_id: projectId,
      name: String(row[1] == null ? '' : row[1]).trim() || projectId,
      kind: String(row[2] == null ? '' : row[2]).trim() || 'sheet',
      sheet_id: String(row[3] == null ? '' : row[3]).trim(),
      folder_id: String(row[4] == null ? '' : row[4]).trim(),
      allowed_actions: String(row[5] == null ? '' : row[5]).trim(),
      status: String(row[6] == null ? 'active' : row[6]).trim().toLowerCase() || 'active',
      updated_at: String(row[7] == null ? '' : row[7]).trim(),
      note: String(row[8] == null ? '' : row[8]).trim()
    });
  }
  return projects;
}

function findProjectRow_(projectsSheet, projectId) {
  const targetId = String(projectId || '').trim();
  if (!targetId) return null;

  const lastRow = projectsSheet.getLastRow();
  if (lastRow < 2) return null;

  const displayValues = projectsSheet
    .getRange(2, 1, lastRow - 1, PROJECTS_HEADERS.length)
    .getDisplayValues();

  for (let i = 0; i < displayValues.length; i += 1) {
    const row = displayValues[i];
    const rowProjectId = String(row[0] == null ? '' : row[0]).trim();
    if (rowProjectId === targetId) {
      return {
        rowIndex: i + 2,
        project_id: rowProjectId,
        name: String(row[1] == null ? '' : row[1]).trim() || rowProjectId,
        kind: String(row[2] == null ? '' : row[2]).trim() || 'sheet',
        sheet_id: String(row[3] == null ? '' : row[3]).trim(),
        folder_id: String(row[4] == null ? '' : row[4]).trim(),
        allowed_actions: String(row[5] == null ? '' : row[5]).trim(),
        status: String(row[6] == null ? 'active' : row[6]).trim().toLowerCase() || 'active',
        updated_at: String(row[7] == null ? '' : row[7]).trim(),
        note: String(row[8] == null ? '' : row[8]).trim()
      };
    }
  }
  return null;
}

function assertAllowedProject_(projectsSheet, projectId, requiredAction) {
  const targetId = String(projectId || '').trim();
  if (!targetId) {
    throw new Error('project_id_required');
  }
  const project = findProjectRow_(projectsSheet, targetId);
  if (!project) {
    throw new Error('project_not_registered: ' + targetId);
  }
  if (project.status !== 'active') {
    throw new Error('project_not_active: ' + targetId + ' (' + project.status + ')');
  }
  const allowedList = parseAllowedActions_(project.allowed_actions);
  const needed = String(requiredAction || '').trim().toLowerCase();
  if (needed && allowedList.indexOf(needed) === -1) {
    throw new Error('action_not_allowed_for_project: ' + needed + ' on ' + targetId);
  }
  return project;
}

function findLatestSummaryRow_(summarySheet, ruleId) {
  const targetId = String(ruleId || '').trim();
  if (!targetId) return null;

  const lastRow = summarySheet.getLastRow();
  if (lastRow < 2) return null;

  const range = summarySheet.getRange(2, 1, lastRow - 1, SUMMARY_HEADERS.length);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();

  for (let i = values.length - 1; i >= 0; i -= 1) {
    const row = values[i];
    const rowDisplay = displayValues[i];
    const rowRuleId = String(row[1] == null ? '' : row[1]).trim();
    if (rowRuleId === targetId) {
      return {
        rowIndex: i + 2,
        day_date: normalizeDayDate_(rowDisplay[0] || row[0]),
        rule_id: rowRuleId,
        summary_line: String(row[2] == null ? '' : row[2]).trim(),
        note: String(row[3] == null ? '' : row[3]).trim()
      };
    }
  }
  return null;
}

function writeRuleRow_(rulesSheet, rowIndex, values) {
  rulesSheet.getRange(rowIndex, 4, 1, 1).setNumberFormat('@');
  rulesSheet.getRange(rowIndex, 1, 1, RULES_HEADERS.length).setValues([values]);
}

function writeProjectRow_(projectsSheet, rowIndex, values) {
  projectsSheet.getRange(rowIndex, 1, 1, 1).setNumberFormat('@');
  projectsSheet.getRange(rowIndex, 4, 1, 2).setNumberFormat('@');
  projectsSheet.getRange(rowIndex, 8, 1, 1).setNumberFormat('@');
  projectsSheet.getRange(rowIndex, 1, 1, PROJECTS_HEADERS.length).setValues([values]);
}

function appendSummaryRow_(summarySheet, dayDate, ruleId, summaryLine, note) {
  const nextRow = summarySheet.getLastRow() + 1;
  summarySheet.getRange(nextRow, 1, 1, 1).setNumberFormat('@');
  summarySheet.getRange(nextRow, 1, 1, SUMMARY_HEADERS.length).setValues([
    [String(dayDate || ''), String(ruleId || ''), String(summaryLine || ''), String(note || '')]
  ]);
  return nextRow;
}

function evaluateDailyRuleTransition_(rule, dayDate) {
  const prevMode = String(rule.mode || 'auto').trim().toLowerCase() || 'auto';
  const prevVerify = String(rule.verify || '').trim();
  const ruleId = rule.rule_id;

  if (prevMode === 'paused') {
    const nextVerify = prevVerify || '0/2';
    return {
      nextMode: 'paused',
      nextVerify,
      summaryLine: `${dayDate} · ${ruleId} duraklatıldı (${nextVerify}).`
    };
  }

  if (prevMode === 'snoozed') {
    const progress = parseVerifyProgress_(prevVerify, 0);
    const nextCurrent = Math.min(progress.total, progress.current + 1);
    const nextVerify = `${nextCurrent}/${progress.total}`;
    if (nextCurrent >= progress.total) {
      return {
        nextMode: 'auto',
        nextVerify,
        summaryLine: `${dayDate} · ${ruleId} doğrulandı (${nextVerify}), otomatik moda döndü.`
      };
    }
    return {
      nextMode: 'snoozed',
      nextVerify,
      summaryLine: `${dayDate} · ${ruleId} soğumada doğrulama sürüyor (${nextVerify}).`
    };
  }

  return {
    nextMode: 'auto',
    nextVerify: '2/2',
    summaryLine: `${dayDate} · ${ruleId} otomatik çalışıyor (2/2).`
  };
}

function findLastPopulatedPaymentRow_(sheet) {
  const maxRow = Math.max(1, sheet.getLastRow());
  if (maxRow < 2) return 1;
  const colsAE = sheet.getRange(2, 1, maxRow - 1, 5).getDisplayValues();
  for (let i = colsAE.length - 1; i >= 0; i -= 1) {
    const idVal = String(colsAE[i][0] == null ? '' : colsAE[i][0]).trim();
    const itemVal = String(colsAE[i][4] == null ? '' : colsAE[i][4]).trim();
    if (idVal || itemVal) {
      return i + 2;
    }
  }
  return 1;
}

function generateNextPaymentId_(sheet, lastPopulatedRow, year, month) {
  const mm = String(month).padStart(2, '0');
  const prefix = `${year}-${mm}-`;
  let maxSeq = 0;

  if (lastPopulatedRow >= 2) {
    const idDisplays = sheet.getRange(2, 1, lastPopulatedRow - 1, 1).getDisplayValues();
    for (let i = 0; i < idDisplays.length; i += 1) {
      const val = String(idDisplays[i][0] == null ? '' : idDisplays[i][0]).trim();
      if (val.indexOf(prefix) === 0) {
        const suffix = val.slice(prefix.length);
        const seqMatch = suffix.match(/^(\d+)$/);
        if (seqMatch) {
          const seq = Number(seqMatch[1]);
          if (seq > maxSeq) maxSeq = seq;
        }
      }
    }
  }

  return `${prefix}${String(maxSeq + 1).padStart(2, '0')}`;
}

function csvEscape_(value) {
  const text = String(value == null ? '' : value);
  if (text.indexOf('"') !== -1 || text.indexOf(',') !== -1 || text.indexOf('\n') !== -1 || text.indexOf('\r') !== -1) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

function buildProjectReadOnlySummary_(project) {
  const targetSs = SpreadsheetApp.openById(project.sheet_id);
  const sheetNames = targetSs.getSheets().map((s) => s.getName());
  const allowedList = parseAllowedActions_(project.allowed_actions);
  const writableActions = allowedList.filter((a) => a !== 'read');
  const readOnly = writableActions.length === 0;
  const checkedAt = nowIsoTs_();

  const paymentsSheet = targetSs.getSheetByName(BUDGET_PAYMENTS_SHEET);
  if (paymentsSheet) {
    const lastPop = findLastPopulatedPaymentRow_(paymentsSheet);
    let rowCount = 0;
    let paidCount = 0;
    let unpaidCount = 0;
    let plannedTotal = 0;
    let paidTotal = 0;
    const nextUnpaid = [];

    if (lastPop >= 2) {
      const range = paymentsSheet.getRange(2, 1, lastPop - 1, 13);
      const rawValues = range.getValues();
      const displayValues = range.getDisplayValues();
      rowCount = rawValues.length;

      for (let i = 0; i < rawValues.length; i += 1) {
        const r = rawValues[i];
        const d = displayValues[i];
        const planned = typeof r[7] === 'number' && isFinite(r[7]) ? r[7] : 0;
        const paid = typeof r[8] === 'number' && isFinite(r[8]) ? r[8] : 0;
        plannedTotal += planned;
        paidTotal += paid;
        if (r[9] === true) {
          paidCount += 1;
        } else {
          unpaidCount += 1;
          if (nextUnpaid.length < 3) {
            nextUnpaid.push({
              odeme_id: String(d[0] || '').trim(),
              odeme_kalemi: String(d[4] || '').trim(),
              son_odeme_tarihi: String(d[5] || '').trim(),
              planlanan_tutar: String(d[7] || '').trim()
            });
          }
        }
      }
    }

    const plannedRounded = Math.round(plannedTotal * 100) / 100;
    const paidRounded = Math.round(paidTotal * 100) / 100;
    const remainingRounded = Math.round((plannedRounded - paidRounded) * 100) / 100;

    return {
      project_id: project.project_id,
      name: project.name,
      kind: project.kind,
      status: project.status,
      allowed_actions: allowedList,
      writable_actions: writableActions,
      read_only: readOnly,
      sheets: sheetNames,
      sheet_name: BUDGET_PAYMENTS_SHEET,
      row_count: rowCount,
      paid_count: paidCount,
      unpaid_count: unpaidCount,
      planned_total: plannedRounded,
      paid_total: paidRounded,
      remaining_total: remainingRounded,
      next_unpaid: nextUnpaid,
      headline: `${rowCount} ödeme · ${paidCount} ödendi / ${unpaidCount} bekleyen · Planlanan: ₺${plannedRounded.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      checked_at: checkedAt
    };
  }

  const firstSheet = targetSs.getSheets()[0];
  const sheetName = firstSheet ? firstSheet.getName() : '';
  let rowCount = 0;
  let headers = [];
  if (firstSheet) {
    const lastRow = firstSheet.getLastRow();
    const lastCol = Math.max(1, firstSheet.getLastColumn());
    if (lastRow >= 1) {
      headers = firstSheet.getRange(1, 1, 1, Math.min(lastCol, 15)).getDisplayValues()[0];
    }
    rowCount = Math.max(0, lastRow - 1);
  }

  return {
    project_id: project.project_id,
    name: project.name,
    kind: project.kind,
    status: project.status,
    allowed_actions: allowedList,
    writable_actions: writableActions,
    read_only: readOnly,
    sheets: sheetNames,
    sheet_name: sheetName,
    headers,
    row_count: rowCount,
    headline: `${sheetName || 'Sayfa'} · ${rowCount} satır${readOnly ? ' (salt-okunur)' : ''}`,
    checked_at: checkedAt
  };
}

function doGet(e) {
  try {
    const action = String((e && e.parameter && e.parameter.action) || '').trim().toLowerCase();
    const { rulesSheet, summarySheet, projectsSheet } = getSheetsForRead_();

    if (action === 'briefing') {
      const ruleId = String((e && e.parameter && e.parameter.rule_id) || 'R-001').trim() || 'R-001';
      const projectId = String((e && e.parameter && e.parameter.project_id) || DEFAULT_BUDGET_PROJECT.project_id).trim()
        || DEFAULT_BUDGET_PROJECT.project_id;
      return jsonResponse_({
        ok: true,
        action: 'briefing',
        briefing: buildCsBriefing_(ruleId, projectId)
      });
    }

    if (action === 'projects') {
      return jsonResponse_({
        ok: true,
        action: 'projects',
        projects: listAllProjects_(projectsSheet)
      });
    }

    if (action === 'project_summary' || action === 'projects_summary') {
      const targetProjectId = String((e && e.parameter && e.parameter.project_id) || '').trim();
      if (targetProjectId) {
        const project = assertAllowedProject_(projectsSheet, targetProjectId, 'read');
        return jsonResponse_({
          ok: true,
          action: 'project_summary',
          project_id: project.project_id,
          summary: buildProjectReadOnlySummary_(project)
        });
      }

      const activeProjects = listAllProjects_(projectsSheet).filter((p) => {
        if (p.status !== 'active') return false;
        return parseAllowedActions_(p.allowed_actions).indexOf('read') !== -1;
      });
      const summaries = [];
      for (let i = 0; i < activeProjects.length; i += 1) {
        const proj = activeProjects[i];
        try {
          summaries.push(buildProjectReadOnlySummary_(proj));
        } catch (projErr) {
          summaries.push({
            project_id: proj.project_id,
            name: proj.name,
            status: proj.status,
            ok: false,
            error: projErr && projErr.message ? projErr.message : String(projErr)
          });
        }
      }

      return jsonResponse_({
        ok: true,
        action: 'project_summary',
        count: summaries.length,
        summaries
      });
    }

    const ruleId = String((e && e.parameter && e.parameter.rule_id) || 'R-001').trim() || 'R-001';
    const rule = findRuleRow_(rulesSheet, ruleId);
    const latestSummary = findLatestSummaryRow_(summarySheet, ruleId);

    if (!rule && !latestSummary) {
      return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: ruleId });
    }

    const summary = {
      rule_id: (latestSummary && latestSummary.rule_id) || (rule && rule.rule_id) || ruleId,
      day_date: latestSummary ? latestSummary.day_date : '',
      summary_line: latestSummary ? latestSummary.summary_line : '',
      note: latestSummary ? latestSummary.note : (rule ? rule.note : ''),
      mode: rule ? rule.mode : 'auto',
      verify: rule ? (rule.verify || '2/2') : '2/2'
    };

    return jsonResponse_({
      ok: true,
      rule_id: ruleId,
      summary,
      rules: listAllRules_(rulesSheet)
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function handleUpsertRule_(payload, sourceTs) {
  const ruleId = String(payload.rule_id || '').trim();
  if (!ruleId) {
    return jsonResponse_({ ok: false, error: 'rule_id_required' });
  }

  const mode = String(payload.mode || 'auto').trim().toLowerCase() || 'auto';
  if (ALLOWED_MODES.indexOf(mode) === -1) {
    return jsonResponse_({ ok: false, error: 'invalid_mode', mode });
  }

  const rawTitle = String(payload.title || '').trim();
  const verify = String(payload.verify || '').trim() || (mode === 'snoozed' ? '0/2' : '2/2');
  const note = String(payload.note || ('upsert:' + sourceTs)).trim();
  const dryRun = payload.dry_run === true || String(payload.dry_run || '').toLowerCase() === 'true';

  return withScriptLock_(() => {
    const { rulesSheet } = ensureSheets_();
    const existing = findRuleRow_(rulesSheet, ruleId);
    const operation = existing ? 'updated' : 'inserted';
    const finalTitle = existing ? (rawTitle || existing.title || ruleId) : (rawTitle || ruleId);

    if (dryRun) {
      return jsonResponse_({
        ok: true,
        action: 'upsert_rule',
        dry_run: true,
        operation,
        rule_id: ruleId,
        rule: {
          rule_id: ruleId,
          title: finalTitle,
          mode,
          verify
        }
      });
    }

    let rowIndex;
    if (existing) {
      rowIndex = existing.rowIndex;
      writeRuleRow_(rulesSheet, rowIndex, [
        ruleId,
        finalTitle,
        mode,
        verify,
        existing.undo_count,
        existing.last_run_at,
        existing.last_undo_at,
        note
      ]);
    } else {
      rowIndex = rulesSheet.getLastRow() + 1;
      writeRuleRow_(rulesSheet, rowIndex, [
        ruleId,
        finalTitle,
        mode,
        verify,
        0,
        '',
        '',
        note
      ]);
    }

    SpreadsheetApp.flush();
    return jsonResponse_({
      ok: true,
      action: 'upsert_rule',
      dry_run: false,
      operation,
      rule_id: ruleId,
      row_index: rowIndex,
      rule: {
        rule_id: ruleId,
        title: finalTitle,
        mode,
        verify
      },
      rules: listAllRules_(rulesSheet)
    });
  });
}

function handleRunSummary_(ruleId, sourceTs, dryRunFlag) {
  const targetRuleId = String(ruleId || 'R-001').trim() || 'R-001';
  const dayDate = todayIsoDate_();
  const runTs = String(sourceTs || nowIsoTs_()).trim() || nowIsoTs_();
  const manualNote = `manual_1830:${runTs}`;
  const dryRun = dryRunFlag === true || String(dryRunFlag || '').toLowerCase() === 'true';

  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const rule = findRuleRow_(rulesSheet, targetRuleId);
    if (!rule) {
      return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: targetRuleId });
    }

    const { nextMode, nextVerify, summaryLine } = evaluateDailyRuleTransition_(rule, dayDate);
    if (dryRun) {
      return jsonResponse_({
        ok: true,
        action: 'run_summary',
        dry_run: true,
        rule_id: rule.rule_id,
        summary: {
          rule_id: rule.rule_id,
          day_date: dayDate,
          summary_line: summaryLine,
          note: manualNote,
          mode: nextMode,
          verify: nextVerify
        }
      });
    }

    writeRuleRow_(rulesSheet, rule.rowIndex, [
      rule.rule_id,
      rule.title,
      nextMode,
      nextVerify,
      rule.undo_count,
      runTs,
      rule.last_undo_at,
      rule.note
    ]);

    const rowIndex = appendSummaryRow_(summarySheet, dayDate, rule.rule_id, summaryLine, manualNote);
    SpreadsheetApp.flush();

    return jsonResponse_({
      ok: true,
      action: 'run_summary',
      dry_run: false,
      rule_id: rule.rule_id,
      row_index: rowIndex,
      summary: {
        rule_id: rule.rule_id,
        day_date: dayDate,
        summary_line: summaryLine,
        note: manualNote,
        mode: nextMode,
        verify: nextVerify
      }
    });
  });
}

function handleResetRuleTest_(ruleId, dryRunFlag) {
  const targetRuleId = String(ruleId || 'R-001').trim() || 'R-001';
  const dryRun = dryRunFlag === true || String(dryRunFlag || '').toLowerCase() === 'true';

  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const rule = findRuleRow_(rulesSheet, targetRuleId);
    if (!rule) {
      return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: targetRuleId });
    }

    const matchingRows = [];
    const lastRow = summarySheet.getLastRow();
    if (lastRow > 1) {
      const values = summarySheet
        .getRange(2, 1, lastRow - 1, SUMMARY_HEADERS.length)
        .getValues();
      for (let i = values.length - 1; i >= 0; i -= 1) {
        const rowRuleId = String(values[i][1] == null ? '' : values[i][1]).trim();
        const rowNote = String(values[i][3] == null ? '' : values[i][3]).trim();
        if (
          rowRuleId === rule.rule_id &&
          (rowNote.indexOf('undo_test:') === 0 || rowNote.indexOf('undo:') === 0)
        ) {
          matchingRows.push(i + 2);
        }
      }
    }

    if (dryRun) {
      return jsonResponse_({
        ok: true,
        action: 'reset_rule_test',
        dry_run: true,
        rule_id: rule.rule_id,
        would_delete_rows: matchingRows.length
      });
    }

    for (let j = 0; j < matchingRows.length; j += 1) {
      summarySheet.deleteRow(matchingRows[j]);
    }
    const deletedRows = matchingRows.length;

    writeRuleRow_(rulesSheet, rule.rowIndex, [
      rule.rule_id,
      rule.title,
      rule.mode,
      rule.verify,
      0,
      rule.last_run_at,
      '',
      rule.note
    ]);
    SpreadsheetApp.flush();

    const reactivated = reactivateRule_(rule.rule_id);
    const latestSummary = findLatestSummaryRow_(summarySheet, rule.rule_id);

    return jsonResponse_({
      ok: true,
      action: 'reset_rule_test',
      dry_run: false,
      rule_id: rule.rule_id,
      deleted_rows: deletedRows,
      reactivated,
      summary: {
        rule_id: rule.rule_id,
        day_date: latestSummary ? latestSummary.day_date : '',
        summary_line: latestSummary ? latestSummary.summary_line : '',
        note: latestSummary ? latestSummary.note : '',
        mode: 'auto',
        verify: '2/2'
      }
    });
  });
}

function handleRegisterProject_(payload, sourceTs) {
  const projectId = String(payload.project_id || '').trim();
  if (!projectId) {
    return jsonResponse_({ ok: false, error: 'project_id_required' });
  }

  const name = String(payload.name || '').trim() || projectId;
  const kind = String(payload.kind || 'sheet').trim() || 'sheet';
  const sheetId = extractDriveId_(payload.sheet_id);
  const folderId = extractDriveId_(payload.folder_id);
  const status = String(payload.status || 'active').trim().toLowerCase() || 'active';

  if (ALLOWED_PROJECT_STATUSES.indexOf(status) === -1) {
    return jsonResponse_({ ok: false, error: 'invalid_project_status', status });
  }

  const requestedActions = parseAllowedActions_(
    payload.allowed_actions == null || String(payload.allowed_actions).trim() === ''
      ? 'read'
      : payload.allowed_actions
  );
  if (requestedActions.length === 0) {
    return jsonResponse_({ ok: false, error: 'allowed_actions_required' });
  }
  for (let i = 0; i < requestedActions.length; i += 1) {
    if (ALLOWED_PROJECT_ACTIONS.indexOf(requestedActions[i]) === -1) {
      return jsonResponse_({ ok: false, error: 'invalid_allowed_action', action_name: requestedActions[i] });
    }
  }
  const normalizedActions = requestedActions.join(',');
  const updatedAt = String(sourceTs || nowIsoTs_()).trim() || nowIsoTs_();
  const note = String(payload.note || '').trim();

  return withScriptLock_(() => {
    const { projectsSheet } = ensureSheets_();
    const existing = findProjectRow_(projectsSheet, projectId);
    let rowIndex;
    let operation;

    if (existing) {
      operation = 'updated';
      rowIndex = existing.rowIndex;
      writeProjectRow_(projectsSheet, rowIndex, [
        projectId,
        name || existing.name,
        kind || existing.kind,
        sheetId || existing.sheet_id,
        folderId || existing.folder_id,
        normalizedActions,
        status,
        updatedAt,
        note !== '' ? note : existing.note
      ]);
    } else {
      operation = 'inserted';
      rowIndex = projectsSheet.getLastRow() + 1;
      if (!sheetId) {
        return jsonResponse_({ ok: false, error: 'sheet_id_required' });
      }
      writeProjectRow_(projectsSheet, rowIndex, [
        projectId,
        name,
        kind,
        sheetId,
        folderId,
        normalizedActions,
        status,
        updatedAt,
        note
      ]);
    }

    SpreadsheetApp.flush();
    const project = findProjectRow_(projectsSheet, projectId);
    return jsonResponse_({
      ok: true,
      action: 'register_project',
      operation,
      project_id: projectId,
      row_index: rowIndex,
      project,
      projects: listAllProjects_(projectsSheet)
    });
  });
}

function handleAppendPayment_(payload) {
  const projectId = String(payload.project_id || DEFAULT_BUDGET_PROJECT.project_id).trim()
    || DEFAULT_BUDGET_PROJECT.project_id;
  const odemeKalemi = String(payload.odeme_kalemi || payload.item || '').trim();
  if (!odemeKalemi) {
    return jsonResponse_({ ok: false, error: 'odeme_kalemi_required' });
  }

  const rawPlanned = payload.planlanan_tutar != null && String(payload.planlanan_tutar).trim() !== ''
    ? payload.planlanan_tutar
    : payload.tutar;
  const planlananTutar = parseMoneyAmount_(rawPlanned);
  if (isNaN(planlananTutar) || planlananTutar <= 0) {
    return jsonResponse_({ ok: false, error: 'invalid_amount', value: rawPlanned });
  }

  const dateInfo = parsePaymentDate_(payload.tarih || payload.son_odeme_tarihi || '');
  const grup = String(payload.grup || '').trim() || 'DİĞER';
  const durumKodu = String(payload.durum_kodu || 'Y').trim().toUpperCase() || 'Y';
  if (ALLOWED_PAYMENT_STATUS_CODES.indexOf(durumKodu) === -1) {
    return jsonResponse_({ ok: false, error: 'invalid_durum_kodu', durum_kodu: durumKodu });
  }
  const kategori = String(payload.kategori || '').trim() || 'Diğer';
  const aciklama = String(payload.aciklama || payload.note || '').trim();
  const odendi = payload.odendi === true || String(payload.odendi || '').toLowerCase() === 'true';

  let odenenTutar = 0;
  if (payload.odenen_tutar != null && String(payload.odenen_tutar).trim() !== '') {
    const parsedPaid = parseMoneyAmount_(payload.odenen_tutar);
    if (isNaN(parsedPaid) || parsedPaid < 0) {
      return jsonResponse_({ ok: false, error: 'invalid_odenen_tutar', value: payload.odenen_tutar });
    }
    odenenTutar = parsedPaid;
  } else if (odendi) {
    odenenTutar = planlananTutar;
  }

  const dryRun = payload.dry_run === true || String(payload.dry_run || '').toLowerCase() === 'true';

  return withScriptLock_(() => {
    const { projectsSheet } = ensureSheets_();
    const project = assertAllowedProject_(projectsSheet, projectId, 'append_payment');
    if (!project.sheet_id) {
      return jsonResponse_({ ok: false, error: 'project_sheet_id_missing', project_id: project.project_id });
    }

    const targetSs = SpreadsheetApp.openById(project.sheet_id);
    const paymentsSheet = targetSs.getSheetByName(BUDGET_PAYMENTS_SHEET);
    if (!paymentsSheet) {
      return jsonResponse_({
        ok: false,
        error: 'target_sheet_not_found',
        sheet_name: BUDGET_PAYMENTS_SHEET
      });
    }

    const lastPopulatedRow = findLastPopulatedPaymentRow_(paymentsSheet);
    const targetRow = lastPopulatedRow + 1;
    const odemeId = generateNextPaymentId_(paymentsSheet, lastPopulatedRow, dateInfo.year, dateInfo.month);
    const kalanGunFormula = `=IF(J${targetRow}=TRUE,"-",F${targetRow}-TODAY())`;

    const paymentObj = {
      odeme_id: odemeId,
      ay: dateInfo.ay,
      ay_no: dateInfo.ay_no,
      grup,
      odeme_kalemi: odemeKalemi,
      son_odeme_tarihi: dateInfo.iso,
      son_odeme_tarihi_display: dateInfo.display,
      kalan_gun_formula: kalanGunFormula,
      planlanan_tutar: planlananTutar,
      odenen_tutar: odenenTutar,
      odendi,
      durum_kodu: durumKodu,
      kategori,
      aciklama
    };

    if (dryRun) {
      return jsonResponse_({
        ok: true,
        action: 'append_payment',
        dry_run: true,
        project_id: project.project_id,
        sheet_name: BUDGET_PAYMENTS_SHEET,
        target_row: targetRow,
        last_populated_row: lastPopulatedRow,
        payment: paymentObj
      });
    }

    paymentsSheet.getRange(targetRow, 1, 1, 1).setNumberFormat('@');
    paymentsSheet.getRange(targetRow, 6, 1, 1).setNumberFormat('dd.MM.yyyy');
    paymentsSheet.getRange(targetRow, 8, 1, 2).setNumberFormat('₺#,##0.00');

    paymentsSheet.getRange(targetRow, 1, 1, 6).setValues([[
      odemeId,
      dateInfo.ay,
      dateInfo.ay_no,
      grup,
      odemeKalemi,
      dateInfo.dateObj
    ]]);
    paymentsSheet.getRange(targetRow, 7, 1, 1).setFormula(kalanGunFormula);
    paymentsSheet.getRange(targetRow, 8, 1, 6).setValues([[
      planlananTutar,
      odenenTutar,
      odendi,
      durumKodu,
      kategori,
      aciklama
    ]]);

    try {
      const checkboxRule = SpreadsheetApp.newDataValidation().requireCheckbox().build();
      paymentsSheet.getRange(targetRow, 10, 1, 1).setDataValidation(checkboxRule);
    } catch (dvErr) {
      Logger.log('checkbox_validation_skip: ' + dvErr.message);
    }

    SpreadsheetApp.flush();

    return jsonResponse_({
      ok: true,
      action: 'append_payment',
      dry_run: false,
      project_id: project.project_id,
      sheet_name: BUDGET_PAYMENTS_SHEET,
      row_index: targetRow,
      payment: paymentObj
    });
  });
}

function handleExportSnapshot_(payload) {
  const projectId = String(payload.project_id || DEFAULT_BUDGET_PROJECT.project_id).trim()
    || DEFAULT_BUDGET_PROJECT.project_id;
  const format = String(payload.format || 'json').trim().toLowerCase() || 'json';
  if (format !== 'json' && format !== 'csv') {
    return jsonResponse_({ ok: false, error: 'invalid_format', format });
  }
  const dryRun = payload.dry_run === true || String(payload.dry_run || '').toLowerCase() === 'true';

  return withScriptLock_(() => {
    const { projectsSheet } = ensureSheets_();
    const project = assertAllowedProject_(projectsSheet, projectId, 'export_snapshot');
    if (!project.sheet_id) {
      return jsonResponse_({ ok: false, error: 'project_sheet_id_missing', project_id: project.project_id });
    }

    const targetSs = SpreadsheetApp.openById(project.sheet_id);
    const paymentsSheet = targetSs.getSheetByName(BUDGET_PAYMENTS_SHEET);
    const snapshotSheet = paymentsSheet || targetSs.getSheets()[0];
    if (!snapshotSheet) {
      return jsonResponse_({ ok: false, error: 'target_sheet_not_found' });
    }

    const exportedAt = nowIsoTs_();
    const dayDate = todayIsoDate_();
    const timeCompact = nowTimeCompact_();
    const fileName = `${project.project_id}_snapshot_${dayDate}_${timeCompact}.${format}`;

    let headers = [];
    let rowsDisplay = [];
    let stats = {};

    if (paymentsSheet) {
      const lastPop = findLastPopulatedPaymentRow_(paymentsSheet);
      headers = paymentsSheet.getRange(1, 1, 1, 13).getDisplayValues()[0];
      if (lastPop >= 2) {
        const range = paymentsSheet.getRange(2, 1, lastPop - 1, 13);
        const rawValues = range.getValues();
        rowsDisplay = range.getDisplayValues();
        let paidCount = 0;
        let unpaidCount = 0;
        let plannedTotal = 0;
        let paidTotal = 0;
        for (let i = 0; i < rawValues.length; i += 1) {
          const r = rawValues[i];
          const p = typeof r[7] === 'number' && isFinite(r[7]) ? r[7] : 0;
          const o = typeof r[8] === 'number' && isFinite(r[8]) ? r[8] : 0;
          plannedTotal += p;
          paidTotal += o;
          if (r[9] === true) paidCount += 1;
          else unpaidCount += 1;
        }
        stats = {
          sheet_name: BUDGET_PAYMENTS_SHEET,
          row_count: rowsDisplay.length,
          paid_count: paidCount,
          unpaid_count: unpaidCount,
          planned_total: Math.round(plannedTotal * 100) / 100,
          paid_total: Math.round(paidTotal * 100) / 100
        };
      } else {
        stats = {
          sheet_name: BUDGET_PAYMENTS_SHEET,
          row_count: 0,
          paid_count: 0,
          unpaid_count: 0,
          planned_total: 0,
          paid_total: 0
        };
      }
    } else {
      const lastRow = snapshotSheet.getLastRow();
      const lastCol = Math.max(1, snapshotSheet.getLastColumn());
      if (lastRow >= 1) {
        headers = snapshotSheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
      }
      if (lastRow >= 2) {
        rowsDisplay = snapshotSheet.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues();
      }
      stats = {
        sheet_name: snapshotSheet.getName(),
        row_count: rowsDisplay.length
      };
    }

    let folder;
    if (project.folder_id) {
      folder = DriveApp.getFolderById(project.folder_id);
    } else {
      const parents = DriveApp.getFileById(project.sheet_id).getParents();
      if (!parents.hasNext()) {
        return jsonResponse_({ ok: false, error: 'project_folder_not_found', project_id: project.project_id });
      }
      folder = parents.next();
    }

    const folderId = folder.getId();
    const folderName = folder.getName();

    if (dryRun) {
      return jsonResponse_({
        ok: true,
        action: 'export_snapshot',
        dry_run: true,
        project_id: project.project_id,
        format,
        folder_id: folderId,
        folder_name: folderName,
        file_name: fileName,
        stats
      });
    }

    let content;
    let mimeType;
    if (format === 'csv') {
      const lines = [];
      lines.push(headers.map(csvEscape_).join(','));
      for (let i = 0; i < rowsDisplay.length; i += 1) {
        lines.push(rowsDisplay[i].map(csvEscape_).join(','));
      }
      content = '\uFEFF' + lines.join('\r\n');
      mimeType = 'text/csv;charset=utf-8';
    } else {
      const rowObjects = [];
      for (let i = 0; i < rowsDisplay.length; i += 1) {
        const obj = {};
        for (let c = 0; c < headers.length; c += 1) {
          const key = headers[c] || ('col_' + (c + 1));
          obj[key] = rowsDisplay[i][c];
        }
        rowObjects.push(obj);
      }
      content = JSON.stringify({
        project_id: project.project_id,
        name: project.name,
        sheet_id: project.sheet_id,
        exported_at: exportedAt,
        stats,
        rows: rowObjects
      }, null, 2);
      mimeType = 'application/json';
    }

    const blob = Utilities.newBlob(content, mimeType, fileName);
    const file = folder.createFile(blob);

    return jsonResponse_({
      ok: true,
      action: 'export_snapshot',
      dry_run: false,
      project_id: project.project_id,
      format,
      folder_id: folderId,
      folder_name: folderName,
      file_id: file.getId(),
      file_name: file.getName(),
      file_url: file.getUrl(),
      stats
    });
  });
}

function getGeminiConfig_() {
  const props = PropertiesService.getScriptProperties();
  const apiKey = String(props.getProperty(GEMINI_API_KEY_PROP) || '').trim();
  const model = String(props.getProperty(GEMINI_MODEL_PROP) || '').trim() || DEFAULT_GEMINI_MODEL;
  return { apiKey, model };
}

function parseHandlerResponse_(textOutput) {
  try {
    return JSON.parse(textOutput.getContent());
  } catch (err) {
    return {
      ok: false,
      error: 'handler_response_parse_error: ' + (err && err.message ? err.message : String(err))
    };
  }
}

function buildCsBriefing_(activeRuleId, activeProjectId) {
  const targetRuleId = String(activeRuleId || 'R-001').trim() || 'R-001';
  const targetProjectId = String(activeProjectId || DEFAULT_BUDGET_PROJECT.project_id).trim()
    || DEFAULT_BUDGET_PROJECT.project_id;

  const { rulesSheet, summarySheet, projectsSheet } = getSheetsForRead_();
  const now = new Date();
  const todayIso = todayIsoDate_(now);
  const todayDisplay = Utilities.formatDate(now, APP_TIMEZONE, 'dd.MM.yyyy');

  const rules = listAllRules_(rulesSheet);
  const latestSummaries = [];
  const maxRules = Math.min(rules.length, 12);
  for (let i = 0; i < maxRules; i += 1) {
    const r = rules[i];
    const latest = findLatestSummaryRow_(summarySheet, r.rule_id);
    latestSummaries.push({
      rule_id: r.rule_id,
      title: r.title,
      mode: r.mode,
      verify: r.verify,
      day_date: latest ? latest.day_date : '',
      summary_line: latest ? latest.summary_line : ''
    });
  }

  const activeRule = findRuleRow_(rulesSheet, targetRuleId);
  const activeLatest = findLatestSummaryRow_(summarySheet, targetRuleId);
  const activeSummary = (activeRule || activeLatest)
    ? {
      rule_id: (activeLatest && activeLatest.rule_id) || (activeRule && activeRule.rule_id) || targetRuleId,
      day_date: activeLatest ? activeLatest.day_date : '',
      summary_line: activeLatest ? activeLatest.summary_line : '',
      note: activeLatest ? activeLatest.note : (activeRule ? activeRule.note : ''),
      mode: activeRule ? activeRule.mode : 'auto',
      verify: activeRule ? (activeRule.verify || '2/2') : '2/2'
    }
    : null;

  const allProjectsRaw = listAllProjects_(projectsSheet);
  const projects = allProjectsRaw.map((p) => ({
    project_id: p.project_id,
    name: p.name,
    kind: p.kind,
    allowed_actions: p.allowed_actions,
    status: p.status,
    note: p.note
  }));

  const projectSummaries = [];
  for (let j = 0; j < allProjectsRaw.length; j += 1) {
    const proj = allProjectsRaw[j];
    if (proj.status !== 'active') continue;
    if (parseAllowedActions_(proj.allowed_actions).indexOf('read') === -1) continue;
    try {
      const s = buildProjectReadOnlySummary_(proj);
      projectSummaries.push({
        project_id: s.project_id,
        name: s.name,
        kind: s.kind,
        status: s.status,
        read_only: s.read_only,
        allowed_actions: s.allowed_actions,
        headline: s.headline,
        row_count: s.row_count,
        paid_count: s.paid_count != null ? s.paid_count : undefined,
        unpaid_count: s.unpaid_count != null ? s.unpaid_count : undefined,
        planned_total: s.planned_total != null ? s.planned_total : undefined,
        paid_total: s.paid_total != null ? s.paid_total : undefined,
        remaining_total: s.remaining_total != null ? s.remaining_total : undefined,
        next_unpaid: s.next_unpaid || []
      });
    } catch (projErr) {
      projectSummaries.push({
        project_id: proj.project_id,
        name: proj.name,
        status: proj.status,
        ok: false,
        error: projErr && projErr.message ? projErr.message : String(projErr)
      });
    }
  }

  const parts = [`${todayDisplay}`];
  if (activeSummary) {
    parts.push(`${activeSummary.rule_id}: ${activeSummary.mode} · ${activeSummary.verify}`);
  } else {
    parts.push(`${targetRuleId}: kayıt yok`);
  }
  const primaryProjectSummary = projectSummaries.find((ps) => ps.project_id === targetProjectId && ps.ok !== false)
    || projectSummaries.find((ps) => ps.ok !== false);
  if (primaryProjectSummary && primaryProjectSummary.headline) {
    parts.push(`${primaryProjectSummary.name}: ${primaryProjectSummary.headline}`);
  }

  return {
    today_iso: todayIso,
    today_display: todayDisplay,
    timezone: APP_TIMEZONE,
    active_rule_id: targetRuleId,
    active_project_id: targetProjectId,
    headline: parts.join(' | '),
    active_summary: activeSummary,
    rules,
    latest_summaries: latestSummaries,
    projects,
    project_summaries: projectSummaries,
    generated_at: nowIsoTs_(now)
  };
}

function handleUndo_(payload, sourceTs) {
  const ruleId = String((payload && payload.rule_id) || 'R-001').trim() || 'R-001';
  const effectiveNote = String((payload && payload.note) || ('undo:' + sourceTs)).trim();
  const dayDate = todayIsoDate_();
  const dryRun = Boolean(
    payload && (payload.dry_run === true || String(payload.dry_run || '').toLowerCase() === 'true')
  );

  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const rule = findRuleRow_(rulesSheet, ruleId);
    if (!rule) {
      return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: ruleId });
    }

    const summaryLine = `${dayDate} · ${rule.rule_id} geri alındı (Soğumada · 0/2).`;
    if (dryRun) {
      return jsonResponse_({
        ok: true,
        action: 'undo',
        dry_run: true,
        rule_id: rule.rule_id,
        summary: {
          rule_id: rule.rule_id,
          day_date: dayDate,
          summary_line: summaryLine,
          note: effectiveNote,
          mode: 'snoozed',
          verify: '0/2'
        }
      });
    }

    const nextUndoCount = rule.undo_count + 1;
    writeRuleRow_(rulesSheet, rule.rowIndex, [
      rule.rule_id,
      rule.title,
      'snoozed',
      '0/2',
      nextUndoCount,
      rule.last_run_at,
      sourceTs,
      effectiveNote
    ]);

    const rowIndex = appendSummaryRow_(summarySheet, dayDate, rule.rule_id, summaryLine, effectiveNote);
    SpreadsheetApp.flush();

    return jsonResponse_({
      ok: true,
      action: 'undo',
      rule_id: rule.rule_id,
      row_index: rowIndex,
      summary: {
        rule_id: rule.rule_id,
        day_date: dayDate,
        summary_line: summaryLine,
        note: effectiveNote,
        mode: 'snoozed',
        verify: '0/2'
      }
    });
  });
}

function sanitizeProposedAction_(rawProposal, defaults = {}) {
  if (!rawProposal || typeof rawProposal !== 'object' || Array.isArray(rawProposal)) {
    return null;
  }

  const action = String(rawProposal.action || '').trim().toLowerCase();
  if (ALLOWED_PROPOSED_ACTIONS.indexOf(action) === -1) {
    return null;
  }

  const baseParams = (
    rawProposal.params &&
    typeof rawProposal.params === 'object' &&
    !Array.isArray(rawProposal.params)
  )
    ? Object.assign({}, rawProposal.params)
    : {};

  const skipKeys = { action: true, params: true, summary: true, label: true, preview: true, proposal_id: true, requires_confirmation: true };
  Object.keys(rawProposal).forEach((key) => {
    if (!skipKeys[key] && baseParams[key] === undefined) {
      baseParams[key] = rawProposal[key];
    }
  });

  const defaultRuleId = String(defaults.activeRuleId || 'R-001').trim() || 'R-001';
  const defaultProjectId = String(defaults.activeProjectId || DEFAULT_BUDGET_PROJECT.project_id).trim()
    || DEFAULT_BUDGET_PROJECT.project_id;
  const fallbackTodayIso = todayIsoDate_();

  let params = null;
  let defaultLabel = action;
  let defaultSummary = '';

  if (action === 'append_payment') {
    const odemeKalemi = String(baseParams.odeme_kalemi || baseParams.item || '').trim();
    const rawAmount = baseParams.planlanan_tutar != null && String(baseParams.planlanan_tutar).trim() !== ''
      ? baseParams.planlanan_tutar
      : baseParams.tutar;
    const parsedAmount = parseMoneyAmount_(rawAmount);
    if (!odemeKalemi || isNaN(parsedAmount) || parsedAmount <= 0) {
      return null;
    }

    const rawDate = String(baseParams.tarih || baseParams.son_odeme_tarihi || '').trim();
    const effectiveDate = rawDate || fallbackTodayIso;
    let durumKodu = String(baseParams.durum_kodu || 'Y').trim().toUpperCase() || 'Y';
    if (ALLOWED_PAYMENT_STATUS_CODES.indexOf(durumKodu) === -1) {
      durumKodu = 'Y';
    }
    const projectId = String(baseParams.project_id || defaultProjectId).trim() || defaultProjectId;
    const grup = String(baseParams.grup || '').trim() || 'DİĞER';
    const kategori = String(baseParams.kategori || '').trim() || 'Diğer';
    const aciklama = String(baseParams.aciklama || baseParams.note || '').trim();
    const odendi = baseParams.odendi === true || String(baseParams.odendi || '').toLowerCase() === 'true';

    params = {
      project_id: projectId,
      odeme_kalemi: odemeKalemi,
      planlanan_tutar: parsedAmount,
      tutar: parsedAmount,
      tarih: effectiveDate,
      grup,
      kategori,
      durum_kodu: durumKodu,
      aciklama,
      odendi
    };
    if (baseParams.odenen_tutar != null && String(baseParams.odenen_tutar).trim() !== '') {
      params.odenen_tutar = baseParams.odenen_tutar;
    }
    defaultLabel = 'Ödeme Ekle';
    defaultSummary = `${odemeKalemi} · ₺${parsedAmount} (${effectiveDate})`;
  } else if (action === 'upsert_rule') {
    const ruleId = String(baseParams.rule_id || '').trim();
    if (!ruleId) return null;
    const mode = String(baseParams.mode || 'auto').trim().toLowerCase() || 'auto';
    if (ALLOWED_MODES.indexOf(mode) === -1) return null;
    const verify = String(baseParams.verify || '').trim() || (mode === 'snoozed' ? '0/2' : '2/2');
    params = {
      rule_id: ruleId,
      title: String(baseParams.title || '').trim(),
      mode,
      verify
    };
    if (baseParams.note != null && String(baseParams.note).trim() !== '') {
      params.note = String(baseParams.note).trim();
    }
    defaultLabel = 'Kural Ekle / Güncelle';
    defaultSummary = `${ruleId} · ${mode} · ${verify}`;
  } else if (action === 'run_summary') {
    const ruleId = String(baseParams.rule_id || defaultRuleId).trim() || defaultRuleId;
    params = { rule_id: ruleId };
    defaultLabel = '18:30 Özeti Al';
    defaultSummary = `${ruleId} için 18:30 özetini çalıştır`;
  } else if (action === 'reset_rule_test') {
    const ruleId = String(baseParams.rule_id || defaultRuleId).trim() || defaultRuleId;
    params = { rule_id: ruleId };
    defaultLabel = 'Test Temizle & Aktifleştir';
    defaultSummary = `${ruleId} test satırlarını temizle ve auto 2/2 yap`;
  } else if (action === 'export_snapshot') {
    const projectId = String(baseParams.project_id || defaultProjectId).trim() || defaultProjectId;
    const rawFormat = String(baseParams.format || 'json').trim().toLowerCase();
    const format = rawFormat === 'csv' ? 'csv' : 'json';
    params = { project_id: projectId, format };
    defaultLabel = 'Drive Snapshot';
    defaultSummary = `${projectId} · ${format.toUpperCase()} snapshot`;
  } else if (action === 'undo') {
    const ruleId = String(baseParams.rule_id || defaultRuleId).trim() || defaultRuleId;
    params = { rule_id: ruleId };
    if (baseParams.note != null && String(baseParams.note).trim() !== '') {
      params.note = String(baseParams.note).trim();
    }
    defaultLabel = 'Kuralı Geri Al';
    defaultSummary = `${ruleId} geri al (snoozed · 0/2)`;
  }

  if (!params) return null;
  const label = String(rawProposal.label || defaultLabel).trim() || defaultLabel;
  const summary = String(rawProposal.summary || defaultSummary).trim() || defaultSummary;
  return { action, label, summary, params };
}

function dispatchProposedAction_(normalizedAction, sourceTs, dryRun) {
  const isDryRun = Boolean(dryRun);
  const runTs = String(sourceTs || nowIsoTs_()).trim() || nowIsoTs_();

  return withScriptLock_(() => {
    try {
      const action = normalizedAction.action;
      const p = Object.assign({}, normalizedAction.params, { dry_run: isDryRun });
      let textOutput = null;

      if (action === 'append_payment') {
        textOutput = handleAppendPayment_(p);
      } else if (action === 'upsert_rule') {
        textOutput = handleUpsertRule_(p, runTs);
      } else if (action === 'run_summary') {
        textOutput = handleRunSummary_(p.rule_id, runTs, isDryRun);
      } else if (action === 'reset_rule_test') {
        textOutput = handleResetRuleTest_(p.rule_id, isDryRun);
      } else if (action === 'export_snapshot') {
        textOutput = handleExportSnapshot_(p);
      } else if (action === 'undo') {
        textOutput = handleUndo_(p, runTs);
      } else {
        return { ok: false, error: 'unsupported_proposed_action', action };
      }

      return parseHandlerResponse_(textOutput);
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : String(err)
      };
    }
  });
}

function stripJsonCodeFence_(text) {
  const trimmed = String(text || '').trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
  return trimmed;
}

function callGeminiForAskCs_(query, briefing) {
  const { apiKey, model } = getGeminiConfig_();
  if (!apiKey) {
    throw new Error('gemini_api_key_missing');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const systemText = [
    'Sen CS. (JARVIS katmanı) için Türkçe çalışan kişisel operasyon asistanısın.',
    'Sadece sana verilen JSON briefing verilerine dayanarak kısa, net, eyleme dönük Türkçe yorum üret.',
    'Özet Panel formüllerine ASLA dokunma ve böyle bir işlem önerme. Ödemeler yalnızca Aylık Ödemeler sayfasına append_payment ile eklenir.',
    `Kullanıcı tarih belirtmezse her zaman Europe/Istanbul bugününü kullan: ${briefing.today_iso}.`,
    `proposed_action.action sadece şu listeden biri olabilir: ${ALLOWED_PROPOSED_ACTIONS.join(', ')}.`,
    'Kullanıcı yalnızca bilgi, özet veya yorum istiyorsa proposed_action değerini null döndür.',
    'Bir projeye yazma işlemi önerirken o projenin briefing.projects içindeki allowed_actions listesinde ilgili iznin olduğundan ve status değerinin active olduğundan emin ol.',
    'Her zaman yalnızca geçerli JSON döndür. Şema:',
    '{"commentary":"string","briefing_highlights":["string"],"proposed_action":null|{"action":"string","label":"string","summary":"string","params":{}}}'
  ].join('\n');

  const userPayload = {
    query,
    today_iso: briefing.today_iso,
    timezone: briefing.timezone,
    briefing: {
      today_iso: briefing.today_iso,
      today_display: briefing.today_display,
      active_rule_id: briefing.active_rule_id,
      active_project_id: briefing.active_project_id,
      headline: briefing.headline,
      active_summary: briefing.active_summary,
      rules: briefing.rules,
      latest_summaries: briefing.latest_summaries,
      projects: briefing.projects,
      project_summaries: briefing.project_summaries
    }
  };

  const requestBody = {
    system_instruction: {
      parts: [{ text: systemText }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: JSON.stringify(userPayload) }]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  };

  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify(requestBody),
    muteHttpExceptions: true
  });

  const statusCode = response.getResponseCode();
  const rawBody = response.getContentText();
  if (statusCode < 200 || statusCode >= 300) {
    let detail = rawBody.slice(0, 240);
    try {
      const errJson = JSON.parse(rawBody);
      if (errJson && errJson.error && errJson.error.message) {
        detail = String(errJson.error.message);
      }
    } catch (ignore) {
      // keep raw snippet
    }
    throw new Error(`gemini_http_${statusCode}: ${detail}`);
  }

  const parsedEnvelope = JSON.parse(rawBody);
  const candidate = parsedEnvelope && parsedEnvelope.candidates && parsedEnvelope.candidates[0];
  const parts = candidate && candidate.content && candidate.content.parts;
  let text = '';
  if (Array.isArray(parts)) {
    for (let i = 0; i < parts.length; i += 1) {
      if (parts[i] && typeof parts[i].text === 'string') {
        text += parts[i].text;
      }
    }
  }
  if (!text.trim()) {
    throw new Error('gemini_empty_response');
  }

  let parsedOutput;
  try {
    parsedOutput = JSON.parse(stripJsonCodeFence_(text));
  } catch (parseErr) {
    throw new Error('gemini_invalid_json_output');
  }

  const commentary = String((parsedOutput && parsedOutput.commentary) || '').trim()
    || 'Güncel durum incelendi.';
  const rawHighlights = parsedOutput && Array.isArray(parsedOutput.briefing_highlights)
    ? parsedOutput.briefing_highlights
    : [];
  const briefingHighlights = rawHighlights
    .map((item) => String(item == null ? '' : item).trim())
    .filter(Boolean)
    .slice(0, 5);
  const proposedAction = parsedOutput && parsedOutput.proposed_action && typeof parsedOutput.proposed_action === 'object'
    ? parsedOutput.proposed_action
    : null;

  return {
    commentary,
    briefing_highlights: briefingHighlights,
    proposed_action: proposedAction,
    model
  };
}

function handleAskCs_(payload, sourceTs) {
  const query = String((payload && (payload.query || payload.prompt || payload.text)) || '').trim();
  if (!query) {
    return jsonResponse_({ ok: false, error: 'query_required' });
  }

  const activeRuleId = String((payload && payload.rule_id) || 'R-001').trim() || 'R-001';
  const activeProjectId = String((payload && payload.project_id) || DEFAULT_BUDGET_PROJECT.project_id).trim()
    || DEFAULT_BUDGET_PROJECT.project_id;

  const briefing = buildCsBriefing_(activeRuleId, activeProjectId);
  const { apiKey } = getGeminiConfig_();
  if (!apiKey) {
    return jsonResponse_({
      ok: false,
      error: 'gemini_api_key_missing',
      briefing
    });
  }

  const geminiResult = callGeminiForAskCs_(query, briefing);
  let commentary = geminiResult.commentary;
  let finalProposal = null;
  let blockedProposal = null;

  if (geminiResult.proposed_action) {
    const normalized = sanitizeProposedAction_(geminiResult.proposed_action, {
      activeRuleId,
      activeProjectId
    });
    if (!normalized) {
      const rawAct = String(geminiResult.proposed_action.action || 'unknown').trim() || 'unknown';
      blockedProposal = { action: rawAct, error: 'invalid_proposed_action' };
      commentary += ' (Önerilen işlem doğrulanamadığı için engellendi.)';
    } else {
      const preview = dispatchProposedAction_(normalized, sourceTs, true);
      if (preview && preview.ok === true) {
        finalProposal = {
          proposal_id: 'prop_' + Date.now(),
          action: normalized.action,
          label: normalized.label,
          summary: normalized.summary,
          params: normalized.params,
          preview,
          requires_confirmation: true
        };
      } else {
        const errText = (preview && preview.error) || 'preview_failed';
        blockedProposal = { action: normalized.action, error: errText };
        commentary += ` (Önerilen işlem önizlemeden geçemedi: ${errText})`;
      }
    }
  }

  return jsonResponse_({
    ok: true,
    action: 'ask_cs',
    query,
    model: geminiResult.model,
    briefing,
    commentary,
    briefing_highlights: geminiResult.briefing_highlights,
    proposed_action: finalProposal,
    blocked_proposal: blockedProposal
  });
}

function handleConfirmProposedAction_(payload, sourceTs) {
  const activeRuleId = String((payload && payload.rule_id) || 'R-001').trim() || 'R-001';
  const activeProjectId = String((payload && payload.project_id) || DEFAULT_BUDGET_PROJECT.project_id).trim()
    || DEFAULT_BUDGET_PROJECT.project_id;
  const rawProposal = payload && (payload.proposed_action || payload.proposal);
  const normalized = sanitizeProposedAction_(rawProposal, {
    activeRuleId,
    activeProjectId
  });
  if (!normalized) {
    return jsonResponse_({ ok: false, error: 'invalid_proposed_action' });
  }

  const dryRun = Boolean(
    payload && (payload.dry_run === true || String(payload.dry_run || '').toLowerCase() === 'true')
  );

  const result = withScriptLock_(() => dispatchProposedAction_(normalized, sourceTs, dryRun));
  if (!result || result.ok !== true) {
    return jsonResponse_({
      ok: false,
      action: 'confirm_proposed_action',
      executed_action: normalized.action,
      error: (result && result.error) || 'execution_failed',
      result
    });
  }

  return jsonResponse_({
    ok: true,
    action: 'confirm_proposed_action',
    dry_run: dryRun,
    executed_action: normalized.action,
    label: normalized.label,
    result,
    briefing: dryRun ? null : buildCsBriefing_(activeRuleId, activeProjectId)
  });
}

function doPost(e) {
  try {
    const rawBody = e && e.postData && typeof e.postData.contents === 'string'
      ? e.postData.contents
      : '';
    if (!rawBody.trim()) {
      return jsonResponse_({ ok: false, error: 'invalid_json' });
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'invalid_json' });
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return jsonResponse_({ ok: false, error: 'invalid_json' });
    }

    const action = String(payload.action || '').trim().toLowerCase();
    const sourceTs = String(payload.source_ts || nowIsoTs_()).trim() || nowIsoTs_();

    if (action === 'ask_cs') {
      return handleAskCs_(payload, sourceTs);
    }
    if (action === 'confirm_proposed_action') {
      return handleConfirmProposedAction_(payload, sourceTs);
    }
    if (action === 'upsert_rule') {
      return handleUpsertRule_(payload, sourceTs);
    }
    if (action === 'run_summary') {
      return handleRunSummary_(payload.rule_id, sourceTs, payload.dry_run);
    }
    if (action === 'reset_rule_test') {
      return handleResetRuleTest_(payload.rule_id, payload.dry_run);
    }
    if (action === 'register_project') {
      return handleRegisterProject_(payload, sourceTs);
    }
    if (action === 'append_payment') {
      return handleAppendPayment_(payload);
    }
    if (action === 'export_snapshot') {
      return handleExportSnapshot_(payload);
    }
    if (action !== 'undo') {
      return jsonResponse_({ ok: false, error: 'unsupported_action', action });
    }

    return handleUndo_(payload, sourceTs);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function runDaily1830Summary_() {
  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const lastRow = rulesSheet.getLastRow();
    const dayDate = todayIsoDate_();
    const runTs = nowIsoTs_();
    const dailyNote = `daily_1830:${runTs}`;
    const items = [];

    if (lastRow < 2) {
      return { ok: true, day_date: dayDate, run_ts: runTs, processed: 0, items };
    }

    const range = rulesSheet.getRange(2, 1, lastRow - 1, RULES_HEADERS.length);
    const values = range.getValues();
    const displayValues = range.getDisplayValues();

    for (let i = 0; i < values.length; i += 1) {
      const row = values[i];
      const rowDisplay = displayValues[i];
      const ruleId = String(row[0] == null ? '' : row[0]).trim();
      if (!ruleId) continue;

      const rule = {
        rule_id: ruleId,
        title: String(row[1] == null ? '' : row[1]).trim(),
        mode: String(row[2] == null ? 'auto' : row[2]).trim().toLowerCase() || 'auto',
        verify: normalizeVerifyText_(row[3], rowDisplay[3]),
        undo_count: Number(row[4]) || 0,
        last_undo_at: String(rowDisplay[6] || row[6] || '').trim(),
        note: String(row[7] == null ? '' : row[7]).trim()
      };

      const { nextMode, nextVerify, summaryLine } = evaluateDailyRuleTransition_(rule, dayDate);
      const rowIndex = i + 2;
      writeRuleRow_(rulesSheet, rowIndex, [
        rule.rule_id,
        rule.title,
        nextMode,
        nextVerify,
        rule.undo_count,
        runTs,
        rule.last_undo_at,
        rule.note
      ]);

      const summaryRowIndex = appendSummaryRow_(summarySheet, dayDate, rule.rule_id, summaryLine, dailyNote);
      items.push({
        rule_id: rule.rule_id,
        mode: nextMode,
        verify: nextVerify,
        day_date: dayDate,
        summary_line: summaryLine,
        summary_row_index: summaryRowIndex
      });
    }

    SpreadsheetApp.flush();
    return {
      ok: true,
      day_date: dayDate,
      run_ts: runTs,
      processed: items.length,
      items
    };
  });
}

function reactivateRule_(ruleId = 'R-001') {
  const targetRuleId = String(ruleId || 'R-001').trim() || 'R-001';
  return withScriptLock_(() => {
    const { rulesSheet } = ensureSheets_();
    const rule = findRuleRow_(rulesSheet, targetRuleId);
    if (!rule) {
      throw new Error('rule_not_found: ' + targetRuleId);
    }

    const reactivatedAt = nowIsoTs_();
    writeRuleRow_(rulesSheet, rule.rowIndex, [
      rule.rule_id,
      rule.title,
      'auto',
      '2/2',
      rule.undo_count,
      rule.last_run_at,
      rule.last_undo_at,
      `reactivated:${reactivatedAt}`
    ]);
    SpreadsheetApp.flush();

    return {
      ok: true,
      rule_id: rule.rule_id,
      mode: 'auto',
      verify: '2/2',
      reactivated_at: reactivatedAt
    };
  });
}

function testAndCleanupUndo_(ruleId = 'R-001') {
  const normalizedRuleId = String(ruleId || 'R-001').trim() || 'R-001';
  const testNote = `undo_test:${normalizedRuleId}:${todayIsoDate_()}`;

  let preTestUndoCount = 0;
  let preTestLastUndoAt = '';
  let postAttempted = false;
  let validationError = null;
  let deletedSummaryRow = false;
  let reactivated = null;

  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const initialRule = findRuleRow_(rulesSheet, normalizedRuleId);
    if (!initialRule) {
      throw new Error('rule_not_found: ' + normalizedRuleId);
    }

    preTestUndoCount = initialRule.undo_count;
    preTestLastUndoAt = initialRule.last_undo_at;

    try {
      postAttempted = true;
      const postRes = doPost({
        postData: {
          type: 'text/plain',
          contents: JSON.stringify({
            rule_id: normalizedRuleId,
            action: 'undo',
            source_ts: nowIsoTs_(),
            note: testNote
          })
        }
      });

      const postJson = JSON.parse(postRes.getContent());
      if (postJson.ok !== true) {
        throw new Error('undo_test_failed_ok: ' + JSON.stringify(postJson));
      }
      if (postJson.action !== 'undo') {
        throw new Error('undo_test_failed_action: ' + String(postJson.action));
      }
      if (postJson.rule_id !== normalizedRuleId) {
        throw new Error('undo_test_failed_rule_id: ' + String(postJson.rule_id));
      }
      if (!postJson.summary || postJson.summary.mode !== 'snoozed') {
        throw new Error('undo_test_failed_mode: ' + JSON.stringify(postJson.summary));
      }
      if (postJson.summary.verify !== '0/2') {
        throw new Error('undo_test_failed_verify: ' + String(postJson.summary.verify));
      }
      if (postJson.summary.note !== testNote) {
        throw new Error('undo_test_failed_note: ' + String(postJson.summary.note));
      }
    } catch (err) {
      validationError = err;
    } finally {
      if (postAttempted) {
        const lastRow = summarySheet.getLastRow();
        if (lastRow > 1) {
          const lastRowValues = summarySheet
            .getRange(lastRow, 1, 1, SUMMARY_HEADERS.length)
            .getValues()[0];
          const lastRuleId = String(lastRowValues[1] == null ? '' : lastRowValues[1]).trim();
          const lastNote = String(lastRowValues[3] == null ? '' : lastRowValues[3]).trim();
          if (lastRuleId === normalizedRuleId && lastNote === testNote) {
            summarySheet.deleteRow(lastRow);
            deletedSummaryRow = true;
          }
        }

        const currentRule = findRuleRow_(rulesSheet, normalizedRuleId);
        if (currentRule) {
          writeRuleRow_(rulesSheet, currentRule.rowIndex, [
            currentRule.rule_id,
            currentRule.title,
            currentRule.mode,
            currentRule.verify,
            preTestUndoCount,
            currentRule.last_run_at,
            preTestLastUndoAt,
            currentRule.note
          ]);
        }

        SpreadsheetApp.flush();
        reactivated = reactivateRule_(normalizedRuleId);
      }
    }

    if (validationError) {
      throw validationError;
    }

    const result = {
      ok: true,
      rule_id: normalizedRuleId,
      test_note: testNote,
      doPost_verified: true,
      deleted_summary_row: deletedSummaryRow,
      reactivated
    };
    Logger.log(JSON.stringify(result));
    return result;
  });
}

function setupCsSheets() {
  return withScriptLock_(() => {
    const { rulesSheet, summarySheet, projectsSheet } = ensureSheets_();
    SpreadsheetApp.flush();
    return {
      ok: true,
      rules_sheet: rulesSheet.getName(),
      summary_sheet: summarySheet.getName(),
      projects_sheet: projectsSheet.getName()
    };
  });
}

function testProjectBridgeDryRun() {
  return withScriptLock_(() => {
    ensureSheets_();

    const projectsRes = JSON.parse(doGet({ parameter: { action: 'projects' } }).getContent());
    if (!projectsRes.ok || !Array.isArray(projectsRes.projects) || projectsRes.projects.length === 0) {
      throw new Error('projects_get_failed: ' + JSON.stringify(projectsRes));
    }

    const blockedRes = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'append_payment',
          project_id: 'unknown-project-check',
          odeme_kalemi: 'Engellenmeli',
          tutar: 100,
          dry_run: true
        })
      }
    }).getContent());
    if (blockedRes.ok !== false || String(blockedRes.error || '').indexOf('project_not_registered') !== 0) {
      throw new Error('allowlist_check_failed: ' + JSON.stringify(blockedRes));
    }

    const paymentDryRun = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'append_payment',
          project_id: DEFAULT_BUDGET_PROJECT.project_id,
          odeme_kalemi: 'Dry-Run Kontrol',
          tutar: '1.250,50',
          dry_run: true
        })
      }
    }).getContent());
    if (!paymentDryRun.ok || !paymentDryRun.dry_run) {
      throw new Error('append_payment_dry_run_failed: ' + JSON.stringify(paymentDryRun));
    }

    const snapshotDryRun = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'export_snapshot',
          project_id: DEFAULT_BUDGET_PROJECT.project_id,
          format: 'json',
          dry_run: true
        })
      }
    }).getContent());
    if (!snapshotDryRun.ok || !snapshotDryRun.dry_run) {
      throw new Error('export_snapshot_dry_run_failed: ' + JSON.stringify(snapshotDryRun));
    }

    const projectSummaryRes = JSON.parse(doGet({ parameter: { action: 'project_summary' } }).getContent());
    if (!projectSummaryRes.ok || !Array.isArray(projectSummaryRes.summaries) || projectSummaryRes.summaries.length === 0) {
      throw new Error('project_summary_get_failed: ' + JSON.stringify(projectSummaryRes));
    }

    const upsertDryRun = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'upsert_rule',
          rule_id: 'R-001',
          mode: 'auto',
          verify: '2/2',
          dry_run: true
        })
      }
    }).getContent());
    if (!upsertDryRun.ok || !upsertDryRun.dry_run) {
      throw new Error('upsert_rule_dry_run_failed: ' + JSON.stringify(upsertDryRun));
    }

    const runSummaryDryRun = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'run_summary',
          rule_id: 'R-001',
          dry_run: true
        })
      }
    }).getContent());
    if (!runSummaryDryRun.ok || !runSummaryDryRun.dry_run) {
      throw new Error('run_summary_dry_run_failed: ' + JSON.stringify(runSummaryDryRun));
    }

    const result = {
      ok: true,
      projects_count: projectsRes.projects.length,
      allowlist_blocked_error: blockedRes.error,
      project_summary_count: projectSummaryRes.summaries.length,
      project_summary_first: projectSummaryRes.summaries[0],
      upsert_dry_run: upsertDryRun,
      run_summary_dry_run: runSummaryDryRun,
      append_payment_dry_run: paymentDryRun,
      export_snapshot_dry_run: snapshotDryRun
    };
    Logger.log(JSON.stringify(result));
    return result;
  });
}

function testJarvisLayerDryRun() {
  return withScriptLock_(() => {
    ensureSheets_();
    const expectedToday = todayIsoDate_();

    const briefingRes = JSON.parse(doGet({
      parameter: {
        action: 'briefing',
        rule_id: 'R-001',
        project_id: DEFAULT_BUDGET_PROJECT.project_id
      }
    }).getContent());
    if (!briefingRes.ok || !briefingRes.briefing || briefingRes.briefing.today_iso !== expectedToday) {
      throw new Error('briefing_get_failed: ' + JSON.stringify(briefingRes));
    }

    const paymentConfirmDry = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'confirm_proposed_action',
          dry_run: true,
          proposed_action: {
            action: 'append_payment',
            params: {
              project_id: DEFAULT_BUDGET_PROJECT.project_id,
              odeme_kalemi: 'JARVIS Dry-Run Kontrol',
              tutar: '250,00'
            }
          }
        })
      }
    }).getContent());
    if (
      !paymentConfirmDry.ok ||
      !paymentConfirmDry.dry_run ||
      !paymentConfirmDry.result ||
      !paymentConfirmDry.result.payment ||
      paymentConfirmDry.result.payment.son_odeme_tarihi !== expectedToday
    ) {
      throw new Error('jarvis_payment_dry_run_failed: ' + JSON.stringify(paymentConfirmDry));
    }

    const runSummaryConfirmDry = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'confirm_proposed_action',
          dry_run: true,
          proposed_action: {
            action: 'run_summary',
            params: { rule_id: 'R-001' }
          }
        })
      }
    }).getContent());
    if (!runSummaryConfirmDry.ok || !runSummaryConfirmDry.dry_run || !runSummaryConfirmDry.result.ok) {
      throw new Error('jarvis_run_summary_dry_run_failed: ' + JSON.stringify(runSummaryConfirmDry));
    }

    const blockedProjectRes = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'confirm_proposed_action',
          dry_run: true,
          proposed_action: {
            action: 'append_payment',
            params: {
              project_id: 'unregistered-jarvis-check',
              odeme_kalemi: 'Engellenmeli',
              tutar: 100
            }
          }
        })
      }
    }).getContent());
    if (blockedProjectRes.ok !== false || String(blockedProjectRes.error || '').indexOf('project_not_registered') !== 0) {
      throw new Error('jarvis_allowlist_block_failed: ' + JSON.stringify(blockedProjectRes));
    }

    const blockedActionRes = JSON.parse(doPost({
      postData: {
        type: 'text/plain',
        contents: JSON.stringify({
          action: 'confirm_proposed_action',
          dry_run: true,
          proposed_action: {
            action: 'delete_all_sheets',
            params: {}
          }
        })
      }
    }).getContent());
    if (blockedActionRes.ok !== false || blockedActionRes.error !== 'invalid_proposed_action') {
      throw new Error('jarvis_action_block_failed: ' + JSON.stringify(blockedActionRes));
    }

    const result = {
      ok: true,
      today_iso: expectedToday,
      gemini_key_configured: Boolean(getGeminiConfig_().apiKey),
      briefing_headline: briefingRes.briefing.headline,
      payment_confirm_dry_run: paymentConfirmDry.result,
      run_summary_confirm_dry_run: runSummaryConfirmDry.result,
      blocked_project_error: blockedProjectRes.error,
      blocked_action_error: blockedActionRes.error
    };
    Logger.log(JSON.stringify(result));
    return result;
  });
}

function runDaily1830Summary() {
  return runDaily1830Summary_();
}

function testAndCleanupUndo() {
  return testAndCleanupUndo_('R-001');
}

function setupDaily1830Trigger() {
  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i += 1) {
    if (existing[i].getHandlerFunction() === 'runDaily1830Summary') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  const trigger = ScriptApp.newTrigger('runDaily1830Summary')
    .timeBased()
    .everyDays(1)
    .atHour(18)
    .nearMinute(30)
    .inTimezone(APP_TIMEZONE)
    .create();

  return {
    ok: true,
    trigger_id: trigger.getUniqueId(),
    handler: 'runDaily1830Summary',
    timezone: APP_TIMEZONE,
    schedule: 'daily 18:30'
  };
}
