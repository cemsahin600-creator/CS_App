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

export async function loadProjectSummary({ webAppUrl, projectId = '' }) {
  const url = new URL(webAppUrl);
  url.searchParams.set('action', 'project_summary');
  const trimmed = String(projectId || '').trim();
  if (trimmed) url.searchParams.set('project_id', trimmed);
  const res = await fetch(url.toString(), { method: 'GET', cache: 'no-store' });
  const data = await parseJsonResponseSafe_(res);
  if (!data.ok) throw new Error(data.error || 'project_summary_failed');
  return data;
}

export function parseQuickCommand(rawText, { activeRuleId = 'R-001', activeProjectId = 'butce-2027' } = {}) {
  const raw = String(rawText || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: 'Komut boş. Örnek: ödeme Elektrik 450 KK kat:Fatura | özet R-001 | kural R-003 auto 2/2 | snapshot csv | proje özet'
    };
  }

  const lower = raw.toLocaleLowerCase('tr-TR');

  const extractTag = (src, keys) => {
    for (const key of keys) {
      const re = new RegExp(`(?:^|\\s)${key}:(?:"([^"]+)"|'([^']+)'|(\\S+))`, 'i');
      const m = src.match(re);
      if (m) {
        return {
          value: (m[1] || m[2] || m[3] || '').trim(),
          rest: src.replace(m[0], ' ').replace(/\s+/g, ' ').trim()
        };
      }
    }
    return { value: '', rest: src };
  };

  if (/^(proje|projeler)\b/.test(lower)) {
    const tokens = raw.split(/\s+/).slice(1).filter((t) => {
      const tl = t.toLocaleLowerCase('tr-TR');
      return tl !== 'özet' && tl !== 'ozet' && tl !== 'durum';
    });
    return {
      ok: true,
      kind: 'read',
      label: 'Proje Özeti',
      projectId: tokens[0] || ''
    };
  }

  if (/^(snapshot|çıktı|cikti|dışa|disa)\b/.test(lower)) {
    const format = /\bcsv\b/i.test(raw) ? 'csv' : 'json';
    const projTag = extractTag(raw, ['proje', 'project']);
    const afterCmd = projTag.rest.split(/\s+/).slice(1).filter((t) => !/^(csv|json)$/i.test(t));
    return {
      ok: true,
      kind: 'write',
      label: 'Snapshot',
      payload: {
        action: 'export_snapshot',
        project_id: projTag.value || afterCmd[0] || activeProjectId || 'butce-2027',
        format
      }
    };
  }

  if (/^(temizle|reset|sıfırla|sifirla)\b/.test(lower)) {
    const ruleMatch = raw.match(/\b(R-\d+)\b/i);
    return {
      ok: true,
      kind: 'write',
      label: 'Test Temizle',
      payload: {
        action: 'reset_rule_test',
        rule_id: ruleMatch ? ruleMatch[1].toUpperCase() : (activeRuleId || 'R-001')
      }
    };
  }

  if (/^(özet|ozet|18:30)\b/.test(lower)) {
    const ruleMatch = raw.match(/\b(R-\d+)\b/i);
    return {
      ok: true,
      kind: 'write',
      label: '18:30 Özet',
      payload: {
        action: 'run_summary',
        rule_id: ruleMatch ? ruleMatch[1].toUpperCase() : (activeRuleId || 'R-001')
      }
    };
  }

  if (/^(kural|rule)\b/.test(lower) || /^R-\d+\b/i.test(raw)) {
    let rest = raw.replace(/^(kural|rule)\s+/i, '').trim();
    const ruleMatch = rest.match(/\b(R-\d+)\b/i);
    const ruleId = ruleMatch ? ruleMatch[1].toUpperCase() : (activeRuleId || 'R-001');
    if (ruleMatch) rest = rest.replace(ruleMatch[0], ' ').replace(/\s+/g, ' ').trim();

    const modeMatch = rest.match(/\b(auto|snoozed|paused)\b/i);
    const mode = modeMatch ? modeMatch[1].toLowerCase() : 'auto';
    if (modeMatch) rest = rest.replace(modeMatch[0], ' ').replace(/\s+/g, ' ').trim();

    const verifyMatch = rest.match(/\b(\d+\/\d+)\b/);
    const verify = verifyMatch ? verifyMatch[1] : (mode === 'snoozed' ? '0/2' : '2/2');
    if (verifyMatch) rest = rest.replace(verifyMatch[0], ' ').replace(/\s+/g, ' ').trim();

    return {
      ok: true,
      kind: 'write',
      label: 'Kural',
      payload: {
        action: 'upsert_rule',
        rule_id: ruleId,
        title: rest,
        mode,
        verify
      }
    };
  }

  if (/^(ödeme|odeme)\b/.test(lower)) {
    let rest = raw.replace(/^(ödeme|odeme)\s+/i, '').trim();
    const proj = extractTag(rest, ['proje', 'project']);
    rest = proj.rest;
    const grp = extractTag(rest, ['grup', 'group']);
    rest = grp.rest;
    const kat = extractTag(rest, ['kat', 'kategori', 'cat']);
    rest = kat.rest;
    const drm = extractTag(rest, ['durum', 'kod']);
    rest = drm.rest;
    const trh = extractTag(rest, ['tarih', 'date']);
    rest = trh.rest;
    const nt = extractTag(rest, ['not', 'açıklama', 'aciklama']);
    rest = nt.rest;

    let tarih = trh.value;
    if (!tarih) {
      const dateMatch = rest.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4})\b/);
      if (dateMatch) {
        tarih = dateMatch[1];
        rest = rest.replace(dateMatch[0], ' ').replace(/\s+/g, ' ').trim();
      }
    }

    let durumKodu = (drm.value || '').toUpperCase();
    if (!durumKodu) {
      const codeMatch = rest.match(/(?:^|\s)(KK|Y|N)(?=\s|$)/i);
      if (codeMatch) {
        durumKodu = codeMatch[1].toUpperCase();
        rest = rest.replace(codeMatch[0], ' ').replace(/\s+/g, ' ').trim();
      }
    }
    if (!durumKodu) durumKodu = 'Y';

    const amountMatch = rest.match(/₺?\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})|\d+(?:[.,]\d{1,2})?)(?=\s|$)/);
    if (!amountMatch) {
      return {
        ok: false,
        error: 'Ödeme tutarı bulunamadı. Örnek: ödeme Elektrik Faturası 450,50 KK kat:Fatura'
      };
    }
    const tutar = amountMatch[1];
    const odemeKalemi = rest.replace(amountMatch[0], ' ').replace(/\s+/g, ' ').trim();
    if (!odemeKalemi) {
      return {
        ok: false,
        error: 'Ödeme kalemi boş olamaz. Örnek: ödeme Elektrik 450'
      };
    }

    return {
      ok: true,
      kind: 'write',
      label: 'Ödeme',
      payload: {
        action: 'append_payment',
        project_id: proj.value || activeProjectId || 'butce-2027',
        odeme_kalemi: odemeKalemi,
        tutar,
        tarih,
        grup: grp.value,
        kategori: kat.value,
        durum_kodu: durumKodu,
        aciklama: nt.value
      }
    };
  }

  return {
    ok: false,
    error: 'Komut tanınmadı. Başlangıçlar: ödeme, kural, özet, temizle, snapshot, proje özet'
  };
}

export function createRecentOutputsStore({
  listEl,
  clearBtnEl,
  storageKey = 'cs_recent_outputs_v1',
  maxItems = 12
}) {
  let items = [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) items = parsed.slice(0, maxItems);
    }
  } catch (err) {
    items = [];
  }

  const persist = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch (err) {
      // ignore storage quota errors
    }
  };

  const render = () => {
    if (!listEl) return;
    listEl.textContent = '';
    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'cs-recent-empty';
      li.textContent = 'Henüz kayıt yok.';
      listEl.appendChild(li);
      return;
    }
    for (const entry of items) {
      const li = document.createElement('li');
      li.className = 'cs-recent-item';
      li.dataset.kind = entry.kind || 'info';

      const head = document.createElement('span');
      head.className = 'cs-recent-head';
      head.textContent = `${entry.time || ''} · ${entry.tag || 'İşlem'}`;

      const body = document.createElement('span');
      body.className = 'cs-recent-text';
      body.textContent = entry.text || '';

      li.appendChild(head);
      li.appendChild(body);

      if (entry.url) {
        const a = document.createElement('a');
        a.href = entry.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'cs-status-link';
        a.textContent = entry.urlLabel || "Drive'da aç";
        li.appendChild(a);
      }

      listEl.appendChild(li);
    }
  };

  const push = ({ tag = 'İşlem', text = '', url = '', urlLabel = '', kind = 'ok' }) => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    items.unshift({
      time: `${hh}:${mm}`,
      tag: String(tag),
      text: String(text),
      url: url ? String(url) : '',
      urlLabel: urlLabel ? String(urlLabel) : '',
      kind
    });
    if (items.length > maxItems) items = items.slice(0, maxItems);
    persist();
    render();
  };

  const clear = () => {
    items = [];
    persist();
    render();
  };

  const onClearClick = () => clear();
  if (clearBtnEl) clearBtnEl.addEventListener('click', onClearClick);

  render();

  return {
    push,
    clear,
    destroy() {
      if (clearBtnEl) clearBtnEl.removeEventListener('click', onClearClick);
    }
  };
}

export function initCsCommandBar({
  webAppUrl,
  getRuleId,
  getProjectId,
  selectEl,
  onRefreshCard,
  onRefreshProjects,
  onLogOutput,
  formEl,
  inputEl,
  previewBtnEl,
  previewBoxEl,
  previewTextEl,
  confirmBtnEl,
  cancelBtnEl,
  statusEl
}) {
  const cleanups = [];
  let pendingCommand = null;

  const setStatus = (text, kind = 'info') => {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
  };

  const clearPreview = () => {
    pendingCommand = null;
    if (previewBoxEl) previewBoxEl.hidden = true;
    if (previewTextEl) previewTextEl.textContent = '';
  };

  const withBusy = async (el, fn) => {
    if (el) el.disabled = true;
    try {
      return await fn();
    } finally {
      if (el) el.disabled = false;
    }
  };

  const formatDryRunPreview = (data) => {
    if (data.action === 'append_payment') {
      const p = data.payment || {};
      return `ÖDEME ÖNİZLEME (satır ${data.target_row}): ${p.odeme_id} · ${p.ay} (${p.ay_no}) · ${p.grup} · ${p.kategori} · ${p.durum_kodu} · ${p.odeme_kalemi} · ₺${p.planlanan_tutar} · Tarih: ${p.son_odeme_tarihi_display}`;
    }
    if (data.action === 'upsert_rule') {
      const r = data.rule || {};
      const op = data.operation === 'inserted' ? 'YENİ' : 'GÜNCELLE';
      return `KURAL ÖNİZLEME (${op}): ${r.rule_id} · ${r.title || r.rule_id} · ${r.mode} · ${r.verify}`;
    }
    if (data.action === 'run_summary') {
      const s = data.summary || {};
      return `18:30 ÖZET ÖNİZLEME: ${s.summary_line || s.rule_id} (${s.mode} · ${s.verify})`;
    }
    if (data.action === 'reset_rule_test') {
      return `TEMİZLEME ÖNİZLEME: ${data.rule_id} · Silinecek test satırı: ${data.would_delete_rows} · Sonuç: auto · 2/2`;
    }
    if (data.action === 'export_snapshot') {
      const count = data.stats && data.stats.row_count != null ? data.stats.row_count : '-';
      return `SNAPSHOT ÖNİZLEME: ${data.file_name} → ${data.folder_name} (${count} satır · ${String(data.format || 'json').toUpperCase()})`;
    }
    return JSON.stringify(data);
  };

  const logOutput = (entry) => {
    if (typeof onLogOutput === 'function') onLogOutput(entry);
  };

  if (inputEl) {
    const onInput = () => {
      if (pendingCommand) clearPreview();
    };
    inputEl.addEventListener('input', onInput);
    cleanups.push(() => inputEl.removeEventListener('input', onInput));
  }

  if (formEl) {
    const onSubmit = async (event) => {
      event.preventDefault();
      clearPreview();
      const raw = String(inputEl ? inputEl.value : '').trim();
      const parsed = parseQuickCommand(raw, {
        activeRuleId: typeof getRuleId === 'function' ? getRuleId() : 'R-001',
        activeProjectId: typeof getProjectId === 'function' ? getProjectId() : 'butce-2027'
      });
      if (!parsed.ok) {
        setStatus(`Hata: ${parsed.error}`, 'error');
        return;
      }

      if (parsed.kind === 'read') {
        setStatus('Salt-okunur proje özeti alınıyor…', 'info');
        await withBusy(previewBtnEl, async () => {
          try {
            const data = await loadProjectSummary({ webAppUrl, projectId: parsed.projectId });
            const list = data.summary ? [data.summary] : (data.summaries || []);
            const text = list.length > 0
              ? list.map((s) => (s.ok === false ? `${s.project_id}: Hata (${s.error})` : `${s.name}: ${s.headline}`)).join(' | ')
              : 'Aktif proje özeti bulunamadı.';
            setStatus(text, 'ok');
            logOutput({ tag: 'Proje Özeti', text, kind: 'read' });
          } catch (err) {
            setStatus(`Hata: ${err.message}`, 'error');
          }
        });
        return;
      }

      setStatus('Sunucudan dry_run önizlemesi alınıyor…', 'info');
      await withBusy(previewBtnEl, async () => {
        try {
          const preview = await postCsAction({
            webAppUrl,
            payload: { ...parsed.payload, dry_run: true }
          });
          pendingCommand = parsed;
          if (previewTextEl) previewTextEl.textContent = formatDryRunPreview(preview);
          if (previewBoxEl) previewBoxEl.hidden = false;
          setStatus('Önizleme hazır. Yazma için Onayla düğmesine basın.', 'info');
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    formEl.addEventListener('submit', onSubmit);
    cleanups.push(() => formEl.removeEventListener('submit', onSubmit));
  }

  if (cancelBtnEl) {
    const onCancel = () => {
      clearPreview();
      setStatus('Önizleme iptal edildi (yazma yapılmadı).', 'info');
    };
    cancelBtnEl.addEventListener('click', onCancel);
    cleanups.push(() => cancelBtnEl.removeEventListener('click', onCancel));
  }

  if (confirmBtnEl) {
    const onConfirm = async () => {
      if (!pendingCommand) return;
      const execCmd = pendingCommand;
      setStatus('İşlem uygulanıyor…', 'info');
      await withBusy(confirmBtnEl, async () => {
        try {
          const data = await postCsAction({
            webAppUrl,
            payload: { ...execCmd.payload, dry_run: false }
          });
          clearPreview();
          if (inputEl) inputEl.value = '';

          if (data.action === 'append_payment') {
            const p = data.payment || {};
            const text = `${p.odeme_id} · ${p.odeme_kalemi} · ₺${p.planlanan_tutar} (satır ${data.row_index})`;
            setStatus(`Ödeme eklendi: ${text}`, 'ok');
            logOutput({ tag: 'Ödeme', text, kind: 'ok' });
          } else if (data.action === 'upsert_rule') {
            syncRuleSelectOptions(selectEl, data.rules || []);
            const r = data.rule || {};
            const text = `${r.rule_id} · ${r.mode} · ${r.verify}`;
            setStatus(`Kural kaydedildi: ${text}`, 'ok');
            logOutput({ tag: 'Kural', text, kind: 'ok' });
            if (typeof onRefreshCard === 'function') await onRefreshCard();
          } else if (data.action === 'run_summary') {
            const s = data.summary || {};
            const text = s.summary_line || `${s.rule_id} özet mühürlendi`;
            setStatus(text, 'ok');
            logOutput({ tag: '18:30 Özet', text, kind: 'ok' });
            if (typeof onRefreshCard === 'function') await onRefreshCard();
          } else if (data.action === 'reset_rule_test') {
            const text = `${data.rule_id} · auto · 2/2 (silinen: ${data.deleted_rows || 0})`;
            setStatus(`Temizlendi: ${text}`, 'ok');
            logOutput({ tag: 'Test Temizle', text, kind: 'ok' });
            if (typeof onRefreshCard === 'function') await onRefreshCard();
          } else if (data.action === 'export_snapshot') {
            const count = data.stats && data.stats.row_count != null ? data.stats.row_count : '-';
            const text = `${data.file_name} (${data.folder_name} · ${count} satır)`;
            setStatus(`Özet oluşturuldu: ${text}`, 'ok');
            logOutput({ tag: 'Snapshot', text, url: data.file_url, urlLabel: "Drive'da aç", kind: 'ok' });
          }
          if (data.action === 'register_project' && typeof onRefreshProjects === 'function') {
            await onRefreshProjects(false);
          }
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    confirmBtnEl.addEventListener('click', onConfirm);
    cleanups.push(() => confirmBtnEl.removeEventListener('click', onConfirm));
  }

  return {
    destroy() {
      while (cleanups.length > 0) {
        cleanups.pop()();
      }
    }
  };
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

export function initCs1830Card({ webAppUrl, ruleId = 'R-001', cardEl, badgeEl, undoBtnEl, onLogOutput }) {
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
    onAfterUndo: async (data) => {
      if (typeof onLogOutput === 'function') {
        const s = (data && data.summary) || {};
        onLogOutput({ tag: 'Geri Al', text: s.summary_line || `${ruleId} → Soğumada · 0/2`, kind: 'ok' });
      }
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
  onLogOutput,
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

  const logOutput = (entry) => {
    if (typeof onLogOutput === 'function') onLogOutput(entry);
  };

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
          const text = `Kural ${opLabel}: ${data.rule.rule_id} · ${data.rule.mode} · ${data.rule.verify}`;
          setStatus(text, 'ok');
          logOutput({ tag: 'Kural', text, kind: 'ok' });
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
          const text = `Özet mühürlendi: ${summary.rule_id || ruleId} · ${summary.mode || 'auto'} · ${summary.verify || '2/2'}`;
          setStatus(text, 'ok');
          logOutput({ tag: '18:30 Özet', text: summary.summary_line || text, kind: 'ok' });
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
          const text = `Temizlendi ve aktifleştirildi: ${data.rule_id} · auto · 2/2 (silinen satır: ${deleted})`;
          setStatus(text, 'ok');
          logOutput({ tag: 'Test Temizle', text, kind: 'ok' });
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
  summaryBtnEl,
  summaryListEl,
  projectListEl,
  statusEl,
  onLogOutput,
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

  const logOutput = (entry) => {
    if (typeof onLogOutput === 'function') onLogOutput(entry);
  };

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

  if (summaryBtnEl) {
    const onSummaryClick = async () => {
      setStatus('Aktif proje özetleri (salt-okunur) okunuyor…', 'info');
      await withBusy(summaryBtnEl, async () => {
        try {
          const data = await loadProjectSummary({ webAppUrl });
          const summaries = data.summaries || [];
          if (summaryListEl) {
            summaryListEl.textContent = '';
            for (const s of summaries) {
              const li = document.createElement('li');
              li.className = 'cs-project-item';
              const title = document.createElement('strong');
              title.textContent = `${s.name || s.project_id} (${s.read_only ? 'salt-okunur' : 'okuma+yazma'})`;
              const meta = document.createElement('span');
              meta.className = 'cs-project-meta';
              meta.textContent = s.ok === false ? `Hata: ${s.error}` : s.headline;
              li.appendChild(title);
              li.appendChild(meta);
              summaryListEl.appendChild(li);
            }
          }
          setStatus(`Salt-okunur özetler hazır: ${summaries.length} aktif proje`, 'ok');
          const summaryText = summaries
            .map((s) => (s.ok === false ? `${s.project_id}: Hata` : `${s.project_id}: ${s.headline}`))
            .join(' | ');
          logOutput({ tag: 'Proje Özeti', text: summaryText || 'Aktif proje yok.', kind: 'read' });
        } catch (err) {
          setStatus(`Hata: ${err.message}`, 'error');
        }
      });
    };
    summaryBtnEl.addEventListener('click', onSummaryClick);
    cleanups.push(() => summaryBtnEl.removeEventListener('click', onSummaryClick));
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
          const text = `${prefix}: ${p.odeme_id} · ${p.ay} (${p.ay_no}) · ${p.grup} · ${p.kategori} · ${p.durum_kodu} · ${p.odeme_kalemi} · ₺${p.planlanan_tutar} (satır: ${rowNo})`;
          setStatus(text, 'ok');
          if (!data.dry_run) {
            logOutput({ tag: 'Ödeme', text: `${p.odeme_id} · ${p.odeme_kalemi} · ₺${p.planlanan_tutar} (satır ${rowNo})`, kind: 'ok' });
            if (paymentFormEl) {
              paymentFormEl.reset();
              if (payStatusCodeEl) payStatusCodeEl.value = 'Y';
            }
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
          const text = `${data.file_name} (${data.folder_name} · ${count} satır)`;
          setStatus(
            `Özet oluşturuldu: ${text}`,
            'ok',
            data.file_url ? { url: data.file_url, label: "Drive'da aç" } : null
          );
          logOutput({ tag: 'Snapshot', text, url: data.file_url || '', urlLabel: "Drive'da aç", kind: 'ok' });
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
      const allowedActions = String(regActionsEl ? regActionsEl.value : 'read').trim() || 'read';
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
          const text = `Proje ${opLabel}: ${data.project_id} · ${data.project.status}`;
          setStatus(text, 'ok');
          logOutput({ tag: 'Proje', text, kind: 'ok' });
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
