async function parseJsonResponseSafe_(res) {
  const text = await res.text();
  const trimmed = text.trim();
  if (trimmed.startsWith('<')) {
    throw new Error('non_json_html_response: ' + trimmed.slice(0, 120));
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error('json_parse_failed: ' + trimmed.slice(0, 120));
  }
}

export function renderRuleStatusBadge(badgeEl, summary = {}) {
  if (!badgeEl) return;
  const mode = String(summary.mode || 'auto').toLowerCase();
  const verify = String(summary.verify || '').trim();
  badgeEl.dataset.state = mode;

  if (mode === 'auto' && (!verify || verify === '2/2')) {
    badgeEl.hidden = true;
    badgeEl.textContent = '';
    return;
  }

  badgeEl.hidden = false;
  if (mode === 'snoozed') {
    badgeEl.textContent = `Soğumada · ${verify || '0/2'}`;
  } else {
    badgeEl.textContent = verify ? `${mode} · ${verify}` : mode;
  }
}

export async function loadLatest1830Summary({ webAppUrl, ruleId = 'R-001', cardEl, badgeEl, undoBtnEl }) {
  const url = new URL(webAppUrl);
  url.searchParams.set('rule_id', ruleId);
  const res = await fetch(url.toString(), { method: 'GET', cache: 'no-store' });
  const data = await parseJsonResponseSafe_(res);
  if (!data.ok) throw new Error(data.error || 'load_failed');

  const summary = data.summary || {};
  if (cardEl) {
    cardEl.textContent = summary.summary_line || 'Kayıt bulunamadı.';
  }
  if (undoBtnEl) {
    undoBtnEl.dataset.ruleId = summary.rule_id || ruleId;
    if (summary.day_date) undoBtnEl.dataset.dayDate = summary.day_date;
  }
  renderRuleStatusBadge(badgeEl, summary);
  return data;
}

export async function postCsAction({ webAppUrl, payload = {} }) {
  const body = {
    ...payload,
    source_ts: payload.source_ts || new Date().toISOString()
  };
  const res = await fetch(webAppUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  });
  const data = await parseJsonResponseSafe_(res);
  if (!data.ok) throw new Error(data.error || 'action_failed');
  return data;
}

export function upsertRule({ webAppUrl, ruleId, title = '', mode = 'auto', verify = '2/2' }) {
  return postCsAction({
    webAppUrl,
    payload: {
      action: 'upsert_rule',
      rule_id: ruleId,
      title,
      mode,
      verify
    }
  });
}

export function runSummaryNow({ webAppUrl, ruleId }) {
  return postCsAction({
    webAppUrl,
    payload: {
      action: 'run_summary',
      rule_id: ruleId
    }
  });
}

export function resetRuleTest({ webAppUrl, ruleId }) {
  return postCsAction({
    webAppUrl,
    payload: {
      action: 'reset_rule_test',
      rule_id: ruleId
    }
  });
}

export function syncRuleSelectOptions(selectEl, rules = []) {
  if (!selectEl || !Array.isArray(rules)) return;
  const existing = new Set(Array.from(selectEl.options, (opt) => opt.value));
  for (const rule of rules) {
    const id = String((rule && rule.rule_id) || '').trim();
    if (!id || existing.has(id)) continue;
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = id;
    selectEl.appendChild(opt);
    existing.add(id);
  }
}

export function bindUndo1830Button({ webAppUrl, undoBtnEl, onAfterUndo }) {
  if (!undoBtnEl) return () => {};
  const handler = async () => {
    const ruleId = undoBtnEl.dataset.ruleId || 'R-001';
    undoBtnEl.disabled = true;
    try {
      const res = await fetch(webAppUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          rule_id: ruleId,
          action: 'undo',
          source_ts: new Date().toISOString()
        })
      });
      const data = await parseJsonResponseSafe_(res);
      if (!data.ok) throw new Error(data.error || 'undo_failed');
      if (typeof onAfterUndo === 'function') {
        await onAfterUndo(data);
      }
    } finally {
      undoBtnEl.disabled = false;
    }
  };
  undoBtnEl.addEventListener('click', handler);
  return () => undoBtnEl.removeEventListener('click', handler);
}

export function initCs1830Card({ webAppUrl, ruleId = 'R-001', cardEl, badgeEl, undoBtnEl }) {
  let destroyed = false;
  let lastVisibilitySync = 0;

  if (undoBtnEl) undoBtnEl.dataset.ruleId = ruleId;

  const refresh = async () => {
    if (destroyed) return;
    try {
      return await loadLatest1830Summary({ webAppUrl, ruleId, cardEl, badgeEl, undoBtnEl });
    } catch (err) {
      if (cardEl && !destroyed) cardEl.textContent = `Hata: ${err.message}`;
    }
  };

  const unbindUndo = bindUndo1830Button({
    webAppUrl,
    undoBtnEl,
    onAfterUndo: async () => {
      await refresh();
    }
  });

  const onVisibilityChange = () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastVisibilitySync < 30000) return;
    lastVisibilitySync = now;
    refresh();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  refresh();

  return {
    refresh,
    destroy() {
      destroyed = true;
      unbindUndo();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}

export function initCsSetupPanel({
  webAppUrl,
  getRuleId,
  selectEl,
  cardEl,
  badgeEl,
  undoBtnEl,
  onRefresh,
  statusEl,
  formEl,
  ruleIdInputEl,
  titleInputEl,
  modeSelectEl,
  verifyInputEl,
  runSummaryBtnEl,
  resetTestBtnEl,
  checkStatusBtnEl
}) {
  const cleanups = [];

  const setStatus = (text, kind = 'info') => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
  };

  const withBusy = async (el, fn) => {
    if (el) el.disabled = true;
    try {
      return await fn();
    } finally {
      if (el) el.disabled = false;
    }
  };

  const currentRuleId = () => (typeof getRuleId === 'function' ? getRuleId() : 'R-001') || 'R-001';

  if (formEl) {
    const submitBtn = formEl.querySelector('button[type="submit"]');
    const onSubmit = async (event) => {
      event.preventDefault();
      const ruleId = String(ruleIdInputEl ? ruleIdInputEl.value : '').trim();
      const title = String(titleInputEl ? titleInputEl.value : '').trim();
      const mode = String(modeSelectEl ? modeSelectEl.value : 'auto').trim() || 'auto';
      const verify = String(verifyInputEl ? verifyInputEl.value : '2/2').trim() || '2/2';
      if (!ruleId) {
        setStatus('Hata: rule_id zorunludur.', 'error');
        return;
      }

      setStatus(`Kaydediliyor (${ruleId})…`, 'info');
      await withBusy(submitBtn, async () => {
        try {
          const data = await upsertRule({ webAppUrl, ruleId, title, mode, verify });
          syncRuleSelectOptions(selectEl, data.rules || [{ rule_id: ruleId }]);
          if (selectEl && selectEl.value !== ruleId) {
            selectEl.value = ruleId;
            selectEl.dispatchEvent(new Event('change'));
          } else if (typeof onRefresh === 'function') {
            await onRefresh();
          }
          const opLabel = data.operation === 'inserted' ? 'eklendi' : 'güncellendi';
          setStatus(`Kural ${opLabel}: ${data.rule.rule_id} · ${data.rule.mode} · ${data.rule.verify}`, 'ok');
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    formEl.addEventListener('submit', onSubmit);
    cleanups.push(() => formEl.removeEventListener('submit', onSubmit));
  }

  if (runSummaryBtnEl) {
    const onRunSummary = async () => {
      const ruleId = currentRuleId();
      setStatus(`${ruleId} için 18:30 özeti alınıyor…`, 'info');
      await withBusy(runSummaryBtnEl, async () => {
        try {
          const data = await runSummaryNow({ webAppUrl, ruleId });
          if (typeof onRefresh === 'function') {
            await onRefresh();
          }
          const summary = data.summary || {};
          setStatus(`Özet mühürlendi: ${summary.rule_id || ruleId} · ${summary.mode || 'auto'} · ${summary.verify || '2/2'}`, 'ok');
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    runSummaryBtnEl.addEventListener('click', onRunSummary);
    cleanups.push(() => runSummaryBtnEl.removeEventListener('click', onRunSummary));
  }

  if (resetTestBtnEl) {
    const onResetTest = async () => {
      const ruleId = currentRuleId();
      setStatus(`${ruleId} test kayıtları temizleniyor…`, 'info');
      await withBusy(resetTestBtnEl, async () => {
        try {
          const data = await resetRuleTest({ webAppUrl, ruleId });
          if (typeof onRefresh === 'function') {
            await onRefresh();
          }
          const deleted = Number(data.deleted_rows) || 0;
          setStatus(`Temizlendi ve aktifleştirildi: ${data.rule_id} · auto · 2/2 (silinen satır: ${deleted})`, 'ok');
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    resetTestBtnEl.addEventListener('click', onResetTest);
    cleanups.push(() => resetTestBtnEl.removeEventListener('click', onResetTest));
  }

  if (checkStatusBtnEl) {
    const onCheckStatus = async () => {
      const ruleId = currentRuleId();
      setStatus(`Bağlantı kontrol ediliyor (${ruleId})…`, 'info');
      await withBusy(checkStatusBtnEl, async () => {
        try {
          const data = await loadLatest1830Summary({ webAppUrl, ruleId, cardEl, badgeEl, undoBtnEl });
          syncRuleSelectOptions(selectEl, data.rules || []);
          const summary = data.summary || {};
          setStatus(
            `Bağlantı OK · ${summary.rule_id || ruleId} · ${summary.mode || 'auto'} · ${summary.verify || '2/2'}`,
            'ok'
          );
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    checkStatusBtnEl.addEventListener('click', onCheckStatus);
    cleanups.push(() => checkStatusBtnEl.removeEventListener('click', onCheckStatus));
  }

  return {
    destroy() {
      while (cleanups.length > 0) {
        cleanups.pop()();
      }
    }
  };
}
