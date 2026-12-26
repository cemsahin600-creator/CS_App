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

export async function loadProjects({ webAppUrl }) {
  const url = new URL(webAppUrl);
  url.searchParams.set('action', 'projects');
  const res = await fetch(url.toString(), { method: 'GET', cache: 'no-store' });
  const data = await parseJsonResponseSafe_(res);
  if (!data.ok) throw new Error(data.error || 'projects_load_failed');
  return data;
}

export function registerProject({
  webAppUrl,
  projectId,
  name = '',
  kind = 'sheet',
  sheetId = '',
  folderId = '',
  allowedActions = 'read,export_snapshot',
  status = 'active',
  note = ''
}) {
  return postCsAction({
    webAppUrl,
    payload: {
      action: 'register_project',
      project_id: projectId,
      name,
      kind,
      sheet_id: sheetId,
      folder_id: folderId,
      allowed_actions: allowedActions,
      status,
      note
    }
  });
}

export function appendPayment({
  webAppUrl,
  projectId = 'butce-2027',
  odemeKalemi,
  tutar,
  tarih = '',
  grup = '',
  kategori = '',
  durumKodu = 'Y',
  aciklama = '',
  dryRun = false
}) {
  return postCsAction({
    webAppUrl,
    payload: {
      action: 'append_payment',
      project_id: projectId,
      odeme_kalemi: odemeKalemi,
      tutar,
      tarih,
      grup,
      kategori,
      durum_kodu: durumKodu,
      aciklama,
      dry_run: Boolean(dryRun)
    }
  });
}

export function exportProjectSnapshot({
  webAppUrl,
  projectId = 'butce-2027',
  format = 'json',
  dryRun = false
}) {
  return postCsAction({
    webAppUrl,
    payload: {
      action: 'export_snapshot',
      project_id: projectId,
      format,
      dry_run: Boolean(dryRun)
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

export function initCsProjectsBridge({
  webAppUrl,
  projectSelectEl,
  refreshProjectsBtnEl,
  projectListEl,
  statusEl,
  paymentFormEl,
  payItemEl,
  payAmountEl,
  payDateEl,
  payGroupEl,
  payCategoryEl,
  payStatusCodeEl,
  payNoteEl,
  payDryRunEl,
  exportFormatEl,
  exportSnapshotBtnEl,
  registerFormEl,
  regProjectIdEl,
  regNameEl,
  regKindEl,
  regSheetIdEl,
  regFolderIdEl,
  regActionsEl,
  regStatusEl,
  regNoteEl
}) {
  const cleanups = [];

  const setStatus = (text, kind = 'info', linkInfo = null) => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
    if (linkInfo && linkInfo.url) {
      const sep = document.createTextNode(' · ');
      const a = document.createElement('a');
      a.href = linkInfo.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = linkInfo.label || 'Dosyayı aç';
      a.className = 'cs-status-link';
      statusEl.appendChild(sep);
      statusEl.appendChild(a);
    }
  };

  const withBusy = async (el, fn) => {
    if (el) el.disabled = true;
    try {
      return await fn();
    } finally {
      if (el) el.disabled = false;
    }
  };

  const renderProjects = (projects = []) => {
    if (projectSelectEl) {
      const prev = projectSelectEl.value;
      projectSelectEl.textContent = '';
      for (const proj of projects) {
        const opt = document.createElement('option');
        opt.value = proj.project_id;
        opt.textContent = `${proj.name} (${proj.project_id})`;
        projectSelectEl.appendChild(opt);
      }
      if (projects.some((p) => p.project_id === prev)) {
        projectSelectEl.value = prev;
      } else if (projects.some((p) => p.project_id === 'butce-2027')) {
        projectSelectEl.value = 'butce-2027';
      }
    }

    if (projectListEl) {
      projectListEl.textContent = '';
      if (projects.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'Kayıtlı proje yok.';
        projectListEl.appendChild(li);
        return;
      }
      for (const proj of projects) {
        const li = document.createElement('li');
        li.className = 'cs-project-item';
        const title = document.createElement('strong');
        title.textContent = proj.name;
        const meta = document.createElement('span');
        meta.className = 'cs-project-meta';
        meta.textContent = `${proj.project_id} · ${proj.status} · [${proj.allowed_actions || '-'}]`;
        li.appendChild(title);
        li.appendChild(meta);
        projectListEl.appendChild(li);
      }
    }
  };

  const refreshProjects = async (announce = false) => {
    if (announce) setStatus('Projeler yükleniyor…', 'info');
    try {
      const data = await loadProjects({ webAppUrl });
      const projects = data.projects || [];
      renderProjects(projects);
      if (announce) {
        setStatus(`Projeler yüklendi: ${projects.length} kayıt`, 'ok');
      }
      return data;
    } catch (err) {
      setStatus(`Hata: ${err.message}`, 'error');
    }
  };

  if (refreshProjectsBtnEl) {
    const onRefreshClick = async () => {
      await withBusy(refreshProjectsBtnEl, async () => {
        await refreshProjects(true);
      });
    };
    refreshProjectsBtnEl.addEventListener('click', onRefreshClick);
    cleanups.push(() => refreshProjectsBtnEl.removeEventListener('click', onRefreshClick));
  }

  if (paymentFormEl) {
    const submitBtn = paymentFormEl.querySelector('button[type="submit"]');
    const onPaySubmit = async (event) => {
      event.preventDefault();
      const projectId = (projectSelectEl && projectSelectEl.value) || 'butce-2027';
      const odemeKalemi = String(payItemEl ? payItemEl.value : '').trim();
      const tutar = String(payAmountEl ? payAmountEl.value : '').trim();
      const tarih = String(payDateEl ? payDateEl.value : '').trim();
      const grup = String(payGroupEl ? payGroupEl.value : '').trim();
      const kategori = String(payCategoryEl ? payCategoryEl.value : '').trim();
      const durumKodu = String(payStatusCodeEl ? payStatusCodeEl.value : 'Y').trim() || 'Y';
      const aciklama = String(payNoteEl ? payNoteEl.value : '').trim();
      const dryRun = Boolean(payDryRunEl && payDryRunEl.checked);

      if (!odemeKalemi || !tutar) {
        setStatus('Hata: Ödeme Kalemi ve Tutar zorunludur.', 'error');
        return;
      }

      setStatus(dryRun ? 'Ödeme önizlemesi hesaplanıyor…' : 'Ödeme kaydediliyor…', 'info');
      await withBusy(submitBtn, async () => {
        try {
          const data = await appendPayment({
            webAppUrl,
            projectId,
            odemeKalemi,
            tutar,
            tarih,
            grup,
            kategori,
            durumKodu,
            aciklama,
            dryRun
          });
          const p = data.payment || {};
          const rowNo = data.row_index || data.target_row || '-';
          const prefix = data.dry_run ? 'Önizleme (dry_run · yazılmadı)' : 'Ödeme eklendi';
          setStatus(
            `${prefix}: ${p.odeme_id} · ${p.ay} (${p.ay_no}) · ${p.grup} · ${p.kategori} · ${p.durum_kodu} · ${p.odeme_kalemi} · ₺${p.planlanan_tutar} (satır: ${rowNo})`,
            'ok'
          );
          if (!data.dry_run && paymentFormEl) {
            paymentFormEl.reset();
            if (payStatusCodeEl) payStatusCodeEl.value = 'Y';
          }
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    paymentFormEl.addEventListener('submit', onPaySubmit);
    cleanups.push(() => paymentFormEl.removeEventListener('submit', onPaySubmit));
  }

  if (exportSnapshotBtnEl) {
    const onExportClick = async () => {
      const projectId = (projectSelectEl && projectSelectEl.value) || 'butce-2027';
      const format = String(exportFormatEl ? exportFormatEl.value : 'json').trim() || 'json';
      setStatus(`Özet çıktısı hazırlanıyor (${projectId} · ${format.toUpperCase()})…`, 'info');
      await withBusy(exportSnapshotBtnEl, async () => {
        try {
          const data = await exportProjectSnapshot({ webAppUrl, projectId, format });
          const count = data.stats && data.stats.row_count != null ? data.stats.row_count : '-';
          setStatus(
            `Özet oluşturuldu: ${data.file_name} (${data.folder_name} · ${count} satır)`,
            'ok',
            data.file_url ? { url: data.file_url, label: "Drive'da aç" } : null
          );
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    exportSnapshotBtnEl.addEventListener('click', onExportClick);
    cleanups.push(() => exportSnapshotBtnEl.removeEventListener('click', onExportClick));
  }

  if (registerFormEl) {
    const submitBtn = registerFormEl.querySelector('button[type="submit"]');
    const onRegSubmit = async (event) => {
      event.preventDefault();
      const projectId = String(regProjectIdEl ? regProjectIdEl.value : '').trim();
      const name = String(regNameEl ? regNameEl.value : '').trim();
      const kind = String(regKindEl ? regKindEl.value : 'sheet').trim() || 'sheet';
      const sheetId = String(regSheetIdEl ? regSheetIdEl.value : '').trim();
      const folderId = String(regFolderIdEl ? regFolderIdEl.value : '').trim();
      const allowedActions = String(regActionsEl ? regActionsEl.value : 'read,export_snapshot').trim();
      const status = String(regStatusEl ? regStatusEl.value : 'active').trim() || 'active';
      const note = String(regNoteEl ? regNoteEl.value : '').trim();

      if (!projectId) {
        setStatus('Hata: project_id zorunludur.', 'error');
        return;
      }

      setStatus(`Proje kaydediliyor (${projectId})…`, 'info');
      await withBusy(submitBtn, async () => {
        try {
          const data = await registerProject({
            webAppUrl,
            projectId,
            name,
            kind,
            sheetId,
            folderId,
            allowedActions,
            status,
            note
          });
          renderProjects(data.projects || []);
          if (projectSelectEl) projectSelectEl.value = data.project_id;
          const opLabel = data.operation === 'inserted' ? 'eklendi' : 'güncellendi';
          setStatus(`Proje ${opLabel}: ${data.project_id} · ${data.project.status}`, 'ok');
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    registerFormEl.addEventListener('submit', onRegSubmit);
    cleanups.push(() => registerFormEl.removeEventListener('submit', onRegSubmit));
  }

  refreshProjects(false);

  return {
    refreshProjects,
    destroy() {
      while (cleanups.length > 0) {
        cleanups.pop()();
      }
    }
  };
}
