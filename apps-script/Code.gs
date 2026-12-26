const APP_TIMEZONE = 'Europe/Istanbul';
const LOCK_WAIT_MS = 10000;
const SHEET_RULES = 'Kural_Defteri';
const SHEET_SUMMARY = '18:30_Ozet';
const ALLOWED_MODES = ['auto', 'snoozed', 'paused'];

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

const DEFAULT_RULES = [
  ['R-001', 'Kural 1', 'auto', '2/2', 0, '', '', ''],
  ['R-002', 'Kural 2', 'auto', '2/2', 0, '', '', '']
];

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

  return { ss, rulesSheet, summarySheet };
}

function getSheetsForRead_() {
  const ss = getSpreadsheet_();
  const rulesSheet = ss.getSheetByName(SHEET_RULES);
  const summarySheet = ss.getSheetByName(SHEET_SUMMARY);
  if (
    rulesSheet &&
    summarySheet &&
    rulesSheet.getLastRow() >= 1 &&
    summarySheet.getLastRow() >= 1
  ) {
    return { ss, rulesSheet, summarySheet };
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

function doGet(e) {
  try {
    const ruleId = String((e && e.parameter && e.parameter.rule_id) || 'R-001').trim() || 'R-001';
    const { rulesSheet, summarySheet } = getSheetsForRead_();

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

  return withScriptLock_(() => {
    const { rulesSheet } = ensureSheets_();
    const existing = findRuleRow_(rulesSheet, ruleId);
    let rowIndex;
    let operation;
    let finalTitle;

    if (existing) {
      operation = 'updated';
      rowIndex = existing.rowIndex;
      finalTitle = rawTitle || existing.title || ruleId;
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
      operation = 'inserted';
      rowIndex = rulesSheet.getLastRow() + 1;
      finalTitle = rawTitle || ruleId;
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

function handleRunSummary_(ruleId, sourceTs) {
  const targetRuleId = String(ruleId || 'R-001').trim() || 'R-001';
  const dayDate = todayIsoDate_();
  const runTs = String(sourceTs || nowIsoTs_()).trim() || nowIsoTs_();
  const manualNote = `manual_1830:${runTs}`;

  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const rule = findRuleRow_(rulesSheet, targetRuleId);
    if (!rule) {
      return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: targetRuleId });
    }

    const { nextMode, nextVerify, summaryLine } = evaluateDailyRuleTransition_(rule, dayDate);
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

function handleResetRuleTest_(ruleId) {
  const targetRuleId = String(ruleId || 'R-001').trim() || 'R-001';

  return withScriptLock_(() => {
    const { rulesSheet, summarySheet } = ensureSheets_();
    const rule = findRuleRow_(rulesSheet, targetRuleId);
    if (!rule) {
      return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: targetRuleId });
    }

    let deletedRows = 0;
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
          summarySheet.deleteRow(i + 2);
          deletedRows += 1;
        }
      }
    }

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

    if (action === 'upsert_rule') {
      return handleUpsertRule_(payload, sourceTs);
    }
    if (action === 'run_summary') {
      return handleRunSummary_(payload.rule_id, sourceTs);
    }
    if (action === 'reset_rule_test') {
      return handleResetRuleTest_(payload.rule_id);
    }
    if (action !== 'undo') {
      return jsonResponse_({ ok: false, error: 'unsupported_action', action });
    }

    const ruleId = String(payload.rule_id || 'R-001').trim() || 'R-001';
    const effectiveNote = String(payload.note || ('undo:' + sourceTs)).trim();
    const dayDate = todayIsoDate_();

    return withScriptLock_(() => {
      const { rulesSheet, summarySheet } = ensureSheets_();
      const rule = findRuleRow_(rulesSheet, ruleId);
      if (!rule) {
        return jsonResponse_({ ok: false, error: 'rule_not_found', rule_id: ruleId });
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

      const summaryLine = `${dayDate} · ${rule.rule_id} geri alındı (Soğumada · 0/2).`;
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
    const { rulesSheet, summarySheet } = ensureSheets_();
    SpreadsheetApp.flush();
    return {
      ok: true,
      rules_sheet: rulesSheet.getName(),
      summary_sheet: summarySheet.getName()
    };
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
