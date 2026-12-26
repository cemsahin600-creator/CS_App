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
