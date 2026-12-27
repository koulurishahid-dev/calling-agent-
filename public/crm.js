const statusNames = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', converted: 'Converted', closed: 'Closed' };
let leads = [];
let telecallers = [];
let settings = {};
let activeLead = null;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cleanUrl = value => {
  const str = String(value ?? '').trim();
  return (!str || str.toLowerCase() === 'null' || str.toLowerCase() === 'undefined') ? '' : str;
};
const displayDate = value => { if (!value) return '—'; const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };

async function loadLeads() {
  const response = await fetch('/api/leads');
  if (!response.ok) throw new Error('Could not load leads');
  leads = await response.json();
  renderLeads();
}

async function loadTelecallers() {
  const response = await fetch('/api/telecallers');
  if (!response.ok) throw new Error('Could not load telecallers');
  telecallers = await response.json();
  renderTelecallers();
  syncAssignedOptions();
}

function syncAssignedOptions(selectedValue = '') {
  const select = document.querySelector('#detail-assigned');
  const names = [...new Set(telecallers.map(t => t.name))];
  if (selectedValue && !names.includes(selectedValue)) names.unshift(selectedValue);
  select.innerHTML = '<option value="">Unassigned</option>' + names.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  select.value = selectedValue || '';
}

function renderLeads() {
  document.querySelector('#all-count').textContent = leads.length;
  document.querySelector('#side-count').textContent = leads.length;
  document.querySelector('#new-count').textContent = leads.filter(x => ['new', 'contacted'].includes(x.status || 'new')).length;
  document.querySelector('#converted-count').textContent = leads.filter(x => x.status === 'converted').length;
  const query = document.querySelector('#search').value.toLowerCase();
  const filter = document.querySelector('#status-filter').value;
  const rows = leads
    .filter(lead => [lead.caller, lead.assignedTo, ...Object.values(lead.answers || {})].join(' ').toLowerCase().includes(query) && (filter === 'all' || (lead.status || 'new') === filter))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const tbody = document.querySelector('#lead-rows');
  document.querySelector('#empty').hidden = leads.length > 0;
  tbody.innerHTML = rows.map(lead => {
    const name = lead.answers?.name || lead.answers?.full_name || 'Caller';
    const request = lead.answers?.request || lead.answers?.service || lead.answers?.interest || '—';
    const status = lead.status || 'new';
    const assigned = lead.assignedTo || '—';
    return `<tr><td><span class="lead-name">${escapeHtml(name)}</span><span class="lead-sub">${escapeHtml(lead.id || 'Lead')}</span></td><td>${escapeHtml(lead.caller || lead.answers?.phone || '—')}</td><td>${escapeHtml(request)}</td><td>${escapeHtml(assigned)}</td><td>${escapeHtml(displayDate(lead.createdAt))}</td><td><span class="status status-${escapeHtml(status)}">${escapeHtml(statusNames[status] || 'New')}</span></td><td><button class="row-open" data-open="${escapeHtml(lead.id)}">View</button></td></tr>`;
  }).join('');
  if (leads.length && !rows.length) tbody.innerHTML = '<tr><td colspan="7" class="empty">No leads match these filters.</td></tr>';
  tbody.querySelectorAll('[data-open]').forEach(button => button.addEventListener('click', () => openDetail(button.dataset.open)));
}

function renderTelecallers() {
  const activeCount = telecallers.filter(t => t.active !== false).length;
  document.querySelector('#side-tc-count').textContent = activeCount;
  document.querySelector('#tc-summary').textContent = `${activeCount} active of ${telecallers.length} total`;
  const tbody = document.querySelector('#tc-rows');
  if (!telecallers.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty">No telecallers added yet. Add your first telecaller above.</td></tr>';
    return;
  }
  tbody.innerHTML = telecallers.map(agent => {
    const langs = (agent.languages || []).join(', ') || '—';
    const isActive = agent.active !== false;
    return `<tr>
      <td><span class="lead-name">${escapeHtml(agent.name)}</span></td>
      <td>${escapeHtml(agent.phone)}</td>
      <td style="text-transform:capitalize">${escapeHtml(langs)}</td>
      <td><span class="status ${isActive ? 'status-qualified' : 'status-closed'}">${isActive ? 'Active' : 'Paused'}</span></td>
      <td class="tc-row-actions">
        <button class="row-open" data-toggle-tc="${escapeHtml(agent.id)}" data-active="${isActive ? '1' : '0'}">${isActive ? 'Pause' : 'Activate'}</button>
        <button class="row-delete" data-delete-tc="${escapeHtml(agent.id)}">Remove</button>
      </td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-toggle-tc]').forEach(btn => btn.addEventListener('click', async () => {
    const nextActive = btn.dataset.active !== '1';
    const res = await fetch(`/api/telecallers/${encodeURIComponent(btn.dataset.toggleTc)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: nextActive })
    });
    if (res.ok) await loadTelecallers();
  }));

  tbody.querySelectorAll('[data-delete-tc]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Remove this telecaller from routing?')) return;
    const res = await fetch(`/api/telecallers/${encodeURIComponent(btn.dataset.deleteTc)}`, { method: 'DELETE' });
    if (res.ok) await loadTelecallers();
  }));
}

async function loadSettings() {
  const response = await fetch('/api/settings');
  if (!response.ok) throw new Error('Could not load settings');
  settings = await response.json();
  document.querySelector('#set-business').value = settings.businessName || '';
  document.querySelector('#set-caller-id').value = settings.exotelCallerId || '';
  document.querySelector('#set-hours-start').value = settings.officeHoursStart || '09:30';
  document.querySelector('#set-hours-end').value = settings.officeHoursEnd || '19:00';
  document.querySelector('#set-greeting').value = settings.greeting || '';
  document.querySelector('#set-closed').value = settings.closedMessage || '';
  document.querySelector('#set-callback').value = settings.callbackMessage || '';
  const badge = document.querySelector('#exotel-badge');
  badge.textContent = settings.exotelConfigured ? 'Exotel API connected' : 'Exotel API not configured';
  badge.className = `status ${settings.exotelConfigured ? 'status-qualified' : 'status-closed'}`;
  document.querySelector('#open-status').textContent = settings.currentlyOpen ? 'Open (office hours)' : 'Closed (after hours)';
  if (settings.businessName) {
    const profileName = document.querySelector('.profile span:last-child');
    if (profileName) profileName.textContent = settings.businessName;
  }
}

function switchView(view) {
  const views = { leads: 'Leads', telecallers: 'Telecallers', settings: 'Settings' };
  Object.keys(views).forEach(key => {
    document.querySelector(`#view-${key}`).hidden = key !== view;
    document.querySelector(`#nav-${key}`).classList.toggle('active', key === view);
  });
  document.querySelector('#crumb-page').textContent = views[view] || 'Leads';
}

function openDetail(id) {
  activeLead = leads.find(lead => lead.id === id);
  if (!activeLead) return;
  const recordingUrl = cleanUrl(activeLead.recordingUrl);
  const proxyRecordingUrl = recordingUrl ? `/api/leads/${encodeURIComponent(activeLead.id)}/recording` : '';
  document.querySelector('#detail-title').textContent = activeLead.answers?.name || 'Caller lead';
  document.querySelector('#detail-subtitle').textContent = `Received ${displayDate(activeLead.createdAt)}${activeLead.updatedAt ? ` · Updated ${displayDate(activeLead.updatedAt)}` : ''}`;
  document.querySelector('#detail-fields').innerHTML =
    Object.entries(activeLead.answers || {}).map(([key, value]) => `<div class="detail-item"><div class="detail-key">${escapeHtml(key.replaceAll('_', ' '))}</div><div class="detail-value">${escapeHtml(value)}</div></div>`).join('') +
    (activeLead.caller ? `<div class="detail-item"><div class="detail-key">Caller number</div><div class="detail-value">${escapeHtml(activeLead.caller)}</div></div>` : '') +
    (activeLead.source ? `<div class="detail-item"><div class="detail-key">Source</div><div class="detail-value">${escapeHtml(activeLead.source)}</div></div>` : '') +
    (activeLead.lastCallbackAt ? `<div class="detail-item"><div class="detail-key">Last callback</div><div class="detail-value">${escapeHtml(displayDate(activeLead.lastCallbackAt))}</div></div>` : '') +
    (proxyRecordingUrl ? `<div class="detail-item"><div class="detail-key">Recording</div><div class="detail-value"><audio controls preload="none" src="${escapeHtml(proxyRecordingUrl)}" style="width:100%;margin-top:4px"></audio><div style="margin-top:4px"><a href="${escapeHtml(proxyRecordingUrl)}" target="_blank" rel="noopener noreferrer">Open recording</a></div></div></div>` : '');
  document.querySelector('#detail-status').value = activeLead.status || 'new';
  syncAssignedOptions(activeLead.assignedTo || '');
  document.querySelector('#detail-notes').value = activeLead.notes || '';
  document.querySelector('#save-message').textContent = '';
  document.querySelector('#callback-message').textContent = '';
  document.querySelector('#callback-btn').disabled = !activeLead.caller;
  document.querySelector('#detail-backdrop').hidden = false;
}

document.querySelector('#nav-leads').addEventListener('click', () => switchView('leads'));
document.querySelector('#nav-telecallers').addEventListener('click', () => switchView('telecallers'));
document.querySelector('#nav-settings').addEventListener('click', () => switchView('settings'));
document.querySelector('#search').addEventListener('input', renderLeads);
document.querySelector('#status-filter').addEventListener('change', renderLeads);
document.querySelector('#refresh').addEventListener('click', () => loadLeads().catch(() => alert('Could not refresh leads. Check that the call agent is running.')));
document.querySelector('#close-detail').addEventListener('click', () => document.querySelector('#detail-backdrop').hidden = true);
document.querySelector('#detail-backdrop').addEventListener('click', event => { if (event.target.id === 'detail-backdrop') event.currentTarget.hidden = true; });
document.querySelector('#save-detail').addEventListener('click', async () => {
  if (!activeLead) return;
  const msg = document.querySelector('#save-message');
  try {
    const response = await fetch(`/api/leads/${encodeURIComponent(activeLead.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: document.querySelector('#detail-status').value,
        assignedTo: document.querySelector('#detail-assigned').value,
        notes: document.querySelector('#detail-notes').value
      })
    });
    if (!response.ok) { msg.textContent = 'Could not save changes.'; return; }
    const updated = await response.json();
    leads = leads.map(lead => lead.id === updated.id ? updated : lead);
    renderLeads();
    msg.textContent = 'Changes saved.';
  } catch {
    msg.textContent = 'Network error — could not save changes.';
  }
});

document.querySelector('#tc-form').addEventListener('submit', async event => {
  event.preventDefault();
  const msg = document.querySelector('#tc-message');
  const name = document.querySelector('#tc-name').value.trim();
  const phone = document.querySelector('#tc-phone').value.trim();
  const languages = [...document.querySelectorAll('input[name="tc-lang"]:checked')].map(el => el.value);
  if (!languages.length) { msg.textContent = 'Select at least one language.'; return; }
  try {
    const res = await fetch('/api/telecallers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, phone, languages })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      msg.textContent = err.error || 'Could not add telecaller.';
      return;
    }
    document.querySelector('#tc-form').reset();
    document.querySelectorAll('input[name="tc-lang"]').forEach(el => { el.checked = true; });
    msg.textContent = 'Telecaller added.';
    await loadTelecallers();
  } catch {
    msg.textContent = 'Network error — could not add telecaller.';
  }
});

document.querySelector('#callback-btn').addEventListener('click', async () => {
  if (!activeLead) return;
  const btn = document.querySelector('#callback-btn');
  const msg = document.querySelector('#callback-message');
  btn.disabled = true;
  msg.textContent = 'Connecting call via Exotel…';
  try {
    const res = await fetch(`/api/leads/${encodeURIComponent(activeLead.id)}/callback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentName: document.querySelector('#detail-assigned').value })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      msg.textContent = data.error || 'Could not start callback.';
      btn.disabled = false;
      return;
    }
    if (data.lead) {
      activeLead = data.lead;
      leads = leads.map(item => item.id === data.lead.id ? data.lead : item);
      document.querySelector('#detail-status').value = data.lead.status || 'contacted';
      syncAssignedOptions(data.lead.assignedTo || '');
      renderLeads();
    }
    msg.textContent = 'Calling your telecaller now — they will be connected to the customer.';
  } catch {
    msg.textContent = 'Network error — could not reach server.';
  } finally {
    btn.disabled = false;
  }
});

document.querySelector('#settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  const msg = document.querySelector('#settings-message');
  try {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessName: document.querySelector('#set-business').value,
        exotelCallerId: document.querySelector('#set-caller-id').value,
        officeHoursStart: document.querySelector('#set-hours-start').value,
        officeHoursEnd: document.querySelector('#set-hours-end').value,
        greeting: document.querySelector('#set-greeting').value,
        closedMessage: document.querySelector('#set-closed').value,
        callbackMessage: document.querySelector('#set-callback').value
      })
    });
    if (!res.ok) { msg.textContent = 'Could not save settings.'; return; }
    msg.textContent = 'Settings saved.';
    await loadSettings();
  } catch {
    msg.textContent = 'Network error — could not save settings.';
  }
});

document.querySelector('#route-url').textContent = `${window.location.origin}/exotel/route`;
document.querySelector('#greeting-url').textContent = `${window.location.origin}/exotel/greeting`;

Promise.all([
  loadLeads().catch(() => { document.querySelector('#lead-rows').innerHTML = '<tr><td colspan="7" class="empty">Could not connect to the lead service.</td></tr>'; }),
  loadTelecallers().catch(() => {}),
  loadSettings().catch(() => {})
]);

// Auto-refresh leads every 15 seconds while tab is visible and modal is closed
setInterval(() => {
  if (document.hidden || !document.querySelector('#detail-backdrop').hidden) return;
  loadLeads().catch(() => {});
}, 15000);
