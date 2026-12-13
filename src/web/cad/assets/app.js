import { focusCadMapMarker, renderCadMap } from './map.js?v=3.5.0';
import { getPlayerSnapshot, matchesPlayer, projectCadPosition } from './mapModel.js';
import { renderMdt, refreshMdt, clearMdt } from './mdt.js?v=3.5.0';

const loginView = document.querySelector('#loginView');
const appView = document.querySelector('#appView');
const loginError = document.querySelector('#loginError');
const appNotice = document.querySelector('#appNotice');
const cadViews = document.querySelector('#cadViews');
const guildSelect = document.querySelector('#serverSelect');
const avatar = document.querySelector('#userAvatar');
const initials = document.querySelector('#userInitials');
const views = ['dispatch', 'mdt', 'map', 'erlc', 'settings'];

let currentUser = null;
let currentGuild = null;
let currentData = null;
let currentView = 'dispatch';
let lastRefreshAttempt = 0;
const entryParams = new URLSearchParams(location.search);
const navigationKey = 'aether-cad-navigation';
let navigation = {};
try {
  if (['map', 'mdt'].includes(entryParams.get('view'))) {
    sessionStorage.setItem(navigationKey, JSON.stringify({
      view: entryParams.get('view'), guild: entryParams.get('guild'), focus: entryParams.get('focus'),
    }));
  }
  navigation = JSON.parse(sessionStorage.getItem(navigationKey) || '{}');
} catch { /* Storage is optional. */ }
let guilds = [];
let currentCallFilter = 'active';
let refreshController = null;
let settingsDirty = false;
let settingsRevision = null;
let roleRequest = null;
let rolesReady = false;
const settingsForm = document.querySelector('#settingsForm');
function lockSettings(locked) {
  for (const field of settingsForm.elements) {
    if (field.id !== 'reloadSettings') field.disabled = locked;
  }
}
function resetSettings() {
  roleRequest = null;
  rolesReady = settingsDirty = false;
  settingsRevision = null;
  settingsForm.reset();
  for (const selector of ['#dispatchRoles', '#commandRoles']) document.querySelector(selector).replaceChildren();
  lockSettings(true);
}
let unitDirty = false;

function showNotice(message, isError = false) {
  delete appNotice.dataset.refreshError;
  appNotice.textContent = message;
  appNotice.classList.toggle('error', isError);
  appNotice.hidden = !message;
}

function setNavStatus(state) {
  const labels = { live: 'LIVE', stale: 'STALE', offline: 'OFFLINE', idle: 'NO DATA', error: 'ERROR' };
  const dot = document.querySelector('#navStatusDot');
  dot.className = `live-dot ${state}`;
  document.querySelector('#navStatusLabel').textContent = labels[state] || labels.idle;
}

async function api(path, options = {}) {
  const timeout = AbortSignal.timeout(12_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    signal,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error || `Request failed (${response.status}).`), { status: response.status });
  if (response.status !== 204 && data === null) throw new Error('CAD received an invalid response. Try refreshing.');
  return data;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function formatTime(timestamp) {
  if (!timestamp) return '—';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(timestamp);
}

function formatDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '—';
  const totalMinutes = Math.floor(durationMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function setView(name) {
  currentView = name;
  for (const view of views) {
    document.querySelector(`#view-${view}`).hidden = view !== name;
    const tab = document.querySelector(`[data-view="${view}"]`);
    tab.classList.toggle('active', view === name);
    if (name === view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

function showLogin(error) {
  appView.hidden = true;
  loginView.hidden = false;
  if (error) {
    const explanations = {
      not_configured: 'CAD OAuth is not fully configured on Wispbyte. Check CLIENT_ID, CAD_DISCORD_CLIENT_SECRET, CAD_SESSION_SECRET and CAD_REDIRECT_URI.',
      state: 'The login state cookie expired or did not match. Restart here on the same browser and hostname; avoid switching between domains mid-login.',
      credentials: 'Discord rejected the CAD authorization. Verify the Wispbyte CAD OAuth client secret belongs to the same Discord application and the registered callback matches this domain.',
      account: 'Discord login succeeded but the CAD could not read your account or guilds. Start again and confirm the requested permissions.',
      denied: 'Discord authorization was cancelled. You can safely try again.',
      session_expired: 'Your CAD session expired. Sign in again to continue.',
      login_failed: 'CAD sign-in could not finish. Check the bot console for a non-sensitive OAuth error category and retry.'
    };
    loginError.textContent = explanations[error] || explanations.login_failed;
    loginError.classList.add('error');
    loginError.hidden = false;
  }
  if (error === 'not_configured') {
    document.querySelector('#loginButton').hidden = true;
    document.querySelector('#setupNotice').hidden = false;
  }
}

function renderGuildOptions() {
  guildSelect.replaceChildren(...guilds.map((guild) => {
    const option = document.createElement('option');
    option.value = guild.id;
    option.textContent = guild.name;
    return option;
  }));
  if (currentGuild) guildSelect.value = currentGuild;
}

function renderCalls(calls) {
  const activeCalls = calls.filter((call) => call.status !== 'closed');
  const units = new Map((currentData?.state.units || []).map(unit => [unit.userId, unit]));
  const unitName = id => units.get(id)?.callsign || units.get(id)?.username || 'Unlisted unit';
  document.querySelector('#urgentCallCount').textContent = activeCalls.filter((call) => call.priority === 'urgent').length;
  const query = document.querySelector('#callSearch').value.trim().toLowerCase();
  const filteredCalls = calls.filter((call) => {
    if (currentCallFilter === 'active' && call.status === 'closed') return false;
    if (currentCallFilter === 'urgent' && (call.status === 'closed' || call.priority !== 'urgent')) return false;
    if (currentCallFilter === 'mine' && (call.status === 'closed' || !call.assignedUnitIds?.includes(currentUser.id))) return false;
    if (!['active', 'urgent', 'mine'].includes(currentCallFilter) && call.status !== currentCallFilter) return false;
    if (!query) return true;
    const assigned = call.assignedUnitIds || [];
    return [call.id, call.title, call.location, call.details, call.createdByName, ...assigned, ...assigned.map(unitName)]
      .some((value) => String(value || '').toLowerCase().includes(query));
  }).sort((left, right) => {
    if (left.priority !== right.priority) return left.priority === 'urgent' ? -1 : 1;
    return right.createdAt - left.createdAt;
  });
  document.querySelector('#openCallCount').textContent = activeCalls.length;
  document.querySelector('#callQueueCount').textContent = filteredCalls.length;
  const list = document.querySelector('#callsList');
  if (!filteredCalls.length) {
    const message = query ? 'No calls match this search.' : currentCallFilter === 'mine'
      ? 'Your unit has no active assignments.' : 'No calls in this view.';
    list.innerHTML = `<p class="empty-state">${message}</p>`;
    return;
  }
  list.innerHTML = filteredCalls.map((call) => {
    const assigned = call.assignedUnitIds || [];
    const isMyCall = Boolean(currentUser && assigned.includes(currentUser.id));
    const active = call.status !== 'closed';
    const onMap = active && projectCadPosition(call.positionX, call.positionZ, currentData.mapTransform);
    const source = call.source === 'erlc_911' ? 'ER:LC 911' : call.source === 'discord_911'
      ? 'Discord 911' : call.source === 'cad_panic' ? 'Officer panic' : 'CAD dispatch';
    return `
    <article class="call-row ${call.priority === 'urgent' ? 'urgent' : ''} ${!active ? 'closed' : ''}">
      <span class="call-bar" aria-hidden="true"></span>
      <div class="call-main">
        <div class="call-overline">
          <span class="call-ref">CASE ${escapeHtml(String(call.id || '').slice(0, 8).toUpperCase())}</span>
          <span class="call-source">${source}</span>
          <span class="call-priority ${call.priority === 'urgent' ? 'high' : 'normal'}">${call.priority === 'urgent' ? 'HIGH PRIORITY' : 'ROUTINE'}</span>
        </div>
        <h3 class="call-title">${escapeHtml(call.title)}</h3>
        <div class="call-meta">
          <span>${escapeHtml(call.location)}</span>
          <span>${formatTime(call.createdAt)}</span>
          <span class="call-status">${escapeHtml(call.status === 'assigned' ? 'Assigned' : call.status)}</span>
          <span>${assigned.length} unit${assigned.length === 1 ? '' : 's'}</span>
        </div>
        ${call.details ? `<p class="call-details">${escapeHtml(call.details)}</p>` : ''}
        ${assigned.length ? `<p class="call-responders">Assigned to ${escapeHtml(assigned.map(unitName).join(', '))}</p>` : ''}
      </div>
      <div class="call-actions">
        ${onMap ? mapButton('call', call.id, call.title) : ''}
        ${active && !isMyCall ? `<button class="mini-button" type="button" data-action="assign-me" data-id="${escapeHtml(call.id)}">${call.status === 'assigned' ? 'Join response' : 'Respond'}</button>` : ''}
        ${active && isMyCall ? '<span class="assigned-me">✓ Your unit assigned</span>' : ''}
        ${!active ? `<button class="mini-button" type="button" data-action="reopen-call" data-id="${escapeHtml(call.id)}">Reopen</button>` : `<button class="mini-button close-call" type="button" data-action="close-call" data-id="${escapeHtml(call.id)}">Close</button>`}
      </div>
    </article>`;
  }).join('');
}

function renderUnits(units) {
  const active = units.filter(unit => ['available', 'busy', 'on_scene'].includes(unit.status));
  document.querySelector('#unitCount').textContent = active.length;
  const list = document.querySelector('#unitsList');
  if (!units.length) {
    list.innerHTML = '<p class="empty-state">No units signed in.</p>';
    if (!unitDirty) {
      document.querySelector('#callsignInput').value = '';
      document.querySelector('#unitStatusSelect').value = 'available';
    }
    return;
  }
  list.innerHTML = units.slice().sort((left, right) => (left.callsign || left.username).localeCompare(right.callsign || right.username)).map((unit) => `
    <div class="unit-row"><div><span class="unit-name">${escapeHtml(unit.username)}</span><span class="unit-callsign">${escapeHtml(unit.callsign || 'No callsign')}</span></div><span class="unit-status ${escapeHtml(unit.status || 'off_duty')}">${escapeHtml((unit.status || 'off_duty').replace('_', ' '))}</span></div>`).join('');
  const ownUnit = units.find((unit) => unit.userId === currentUser.id);
  if (!unitDirty) {
    document.querySelector('#callsignInput').value = ownUnit?.callsign || '';
    document.querySelector('#unitStatusSelect').value = ownUnit?.status || 'available';
  }
}

function mapButton(type, id, label) {
  return `<button class="mini-button map-jump" type="button" data-map-key="${type}:${escapeHtml(id)}" aria-label="Show ${escapeHtml(label)} on map">Map</button>`;
}

function renderPlayers(state, tracking) {
  const { playerSyncAt: syncedAt, staff = [], playerEvents: events = [] } = state;
  const { status, players } = getPlayerSnapshot(state);
  const feedDelayed = Boolean(tracking?.message && !['current', 'waiting', 'offline'].includes(tracking.status));
  const isFresh = status === 'current' && !feedDelayed;
  const statusLabel = status === 'offline' ? 'Offline' : isFresh ? 'Live tracking'
    : ['current', 'delayed'].includes(status) ? 'Last known roster'
      : status === 'expired' ? 'Snapshot expired' : 'Waiting for sync';
  const showCounts = ['current', 'delayed', 'offline'].includes(status);
  const onlineStaff = players.filter((player) => player.isStaff).length;
  setNavStatus(status === 'offline' ? 'offline' : isFresh ? 'live' : status === 'waiting' && !feedDelayed ? 'idle' : 'stale');
  document.querySelector('#playerCount').textContent = showCounts ? players.length : '—';
  document.querySelector('#onlinePlayerCount').textContent = showCounts ? players.length : '—';
  document.querySelector('#onlineStaffCount').textContent = showCounts ? onlineStaff : '—';
  document.querySelector('#playerSyncTime').textContent = syncedAt ? formatTime(syncedAt) : 'Not synced';
  document.querySelector('#serverLinkStatus').innerHTML = `<i class="status-dot ${status === 'offline' ? 'offline' : isFresh ? 'ready' : ''}"></i> ${statusLabel}`;
  const notice = document.querySelector('#trackingNotice');
  const retry = tracking?.retryAt > Date.now() && tracking.status !== 'unconfigured' ? ` Next check after ${formatTime(tracking.retryAt)}.` : '';
  const note = tracking?.status !== 'current' && tracking?.message ? tracking.message + retry : '';
  if (notice.textContent !== note) notice.textContent = note;
  notice.hidden = !note;
  const table = document.querySelector('#playersTable');
  const query = document.querySelector('#rosterSearch').value;
  const filter = document.querySelector('#rosterFilter').value;
  const mapPosition = player => projectCadPosition(player.locationX, player.locationZ, currentData.mapTransform);
  const visible = players.filter(player => {
    if (!matchesPlayer(player, query)) return false;
    if (filter === 'staff') return player.isStaff;
    if (filter === 'wanted') return player.wantedStars > 0;
    if (filter === 'located') return Boolean(mapPosition(player));
    return true;
  });
  document.querySelector('#rosterCount').textContent = showCounts
    ? visible.length === players.length ? String(players.length) : `${visible.length} of ${players.length}`
    : '—';
  if (!players.length) {
    const empty = {
      offline: 'The private server is offline.',
      current: 'No players were present at the last check.',
      delayed: 'No players were present at the last check.',
      expired: 'Player locations are hidden until a fresh roster arrives.',
      waiting: 'Waiting for the first ER:LC sync.',
    };
    table.innerHTML = `<tr><td colspan="6" class="empty-state">${empty[status]}</td></tr>`;
  } else if (!visible.length) {
    table.innerHTML = '<tr><td colspan="6" class="empty-state">No players match these filters.</td></tr>';
  } else {
    table.innerHTML = visible.sort((left, right) => {
      if (left.isStaff !== right.isStaff) return left.isStaff ? -1 : 1;
      return left.player.localeCompare(right.player);
    }).map((player) => {
      const robloxId = String(player.robloxId || '');
      const playerName = escapeHtml(player.player || 'Unknown player');
      const profile = /^\d+$/.test(robloxId)
        ? `<a class="player-profile" href="https://www.roblox.com/users/${encodeURIComponent(robloxId)}/profile" target="_blank" rel="noopener noreferrer">${playerName}</a>`
        : `<strong>${playerName}</strong>`;
      const staffBadge = player.isStaff ? `<span class="staff-badge">${escapeHtml(player.staffRole || 'Staff')}</span>` : '';
      const sessionDuration = Date.now() - (player.firstSeenAt || syncedAt || Date.now());
      const coordinates = Number.isFinite(player.locationX) && Number.isFinite(player.locationZ)
        ? `X ${player.locationX.toFixed(0)} / Z ${player.locationZ.toFixed(0)}`
        : '';
      const locate = currentData.permissions.dispatch && mapPosition(player)
        ? mapButton('player', player.robloxId || player.player, player.player) : '';
      return `<tr class="${player.isStaff ? 'player-is-staff' : ''}">
        <td>${profile}${staffBadge}<small class="player-id">${robloxId ? `ID ${escapeHtml(robloxId)}` : ''}</small></td>
        <td><strong>${escapeHtml(player.team || 'Unknown')}</strong><small class="player-permission">${escapeHtml(player.permission || 'Normal')}</small></td>
        <td>${escapeHtml(player.callsign || '—')}</td>
        <td>${escapeHtml(player.location || 'Location unavailable')}<small class="player-coordinates">${coordinates}</small>${locate}</td>
        <td>${formatDuration(sessionDuration)}</td>
        <td class="${player.wantedStars > 0 ? 'wanted' : ''}">${player.wantedStars > 0 ? `${escapeHtml(player.wantedStars)} ★` : '—'}</td>
      </tr>`;
    }).join('');
  }

  const staffList = document.querySelector('#staffRosterList');
  if (!staff.length) {
    staffList.innerHTML = '<p class="empty-state">No configured ER:LC staff found.</p>';
  } else {
    staffList.innerHTML = staff.slice().sort((left, right) => left.role.localeCompare(right.role) || left.username.localeCompare(right.username)).map((member) => `
      <div class="staff-row"><div><strong>${escapeHtml(member.username)}</strong><small>${escapeHtml(member.robloxId)}</small></div><span class="staff-badge">${escapeHtml(member.role)}</span></div>`).join('');
  }

  const activityList = document.querySelector('#playerActivityList');
  const recentEvents = events.slice().sort((left, right) => right.at - left.at).slice(0, 24);
  if (!recentEvents.length) {
    activityList.innerHTML = '<p class="empty-state">Join and leave events will appear here.</p>';
  } else {
    activityList.innerHTML = recentEvents.map((event) => {
      const joined = event.type === 'joined';
      const action = joined ? 'Joined' : 'Left';
      const detail = joined ? (event.team || 'Entered server') : `Session ${formatDuration(event.durationMs)}`;
      return `<div class="activity-event ${joined ? 'joined' : 'left'}">
        <span class="activity-mark" aria-hidden="true">${joined ? '+' : '−'}</span>
        <div class="activity-copy"><strong>${escapeHtml(event.player)}</strong><small>${action} · ${escapeHtml(detail)}</small></div>
        <time>${formatTime(event.at)}</time>
      </div>`;
    }).join('');
  }
}

function renderDispatchActivity(entries) {
  const list = document.querySelector('#dispatchActivityList');
  if (!list) return;
  const actions = {
    'call.created': 'Call created',
    'call.updated': 'Incident updated',
    'call.closed': 'Call closed',
    'call.unit_assigned': 'Officer assigned',
    '911.discord_reported': 'Discord 911 received',
    '911.ingame_imported': 'ER:LC 911 imported',
  };
  const items = (Array.isArray(entries) ? entries : []).filter(item => actions[item.action]).slice(0, 20);
  if (!items.length) {
    list.innerHTML = '<p class="empty-state">No dispatch events have been recorded for this server yet.</p>';
    return;
  }
  list.innerHTML = items.map(item => `
    <div class="dispatch-history-event">
      <span class="dispatch-history-mark" aria-hidden="true"></span>
      <div class="dispatch-history-info">
        <strong>${actions[item.action]}</strong>
        <small>${escapeHtml(item.actorName || 'CAD')}
          ${item.callId ? ' · Case ' + escapeHtml(item.callId) : ''}
        </small>
      </div>
      <time>${formatTime(item.at)}</time>
    </div>`).join('');
}

function renderSettings(data) {
  const section = document.querySelector('#settingsFormSection');
  const readOnly = document.querySelector('#settingsReadOnly');
  section.hidden = !data.permissions.manager;
  readOnly.hidden = data.permissions.manager;
  document.querySelector('#commandSection').hidden = !data.permissions.commands;
  if (!data.permissions.manager) { resetSettings(); return; }
  if (settingsDirty) return;
  settingsRevision = data.config?.revision;

  const selectedMode = ['discord','web','hybrid'].includes(data.config?.experienceMode)
    ? data.config.experienceMode : 'hybrid';
  for (const radio of document.querySelectorAll('input[name="cadExperience"]')) {
    radio.checked = radio.value === selectedMode;
  }
  const selectedDispatch = new Set(data.config?.dispatchRoleIds || []);
  const selectedCommand = new Set(data.config?.commandRoleIds || []);
  for (const [selectId, selected] of [['dispatchRoles', selectedDispatch], ['commandRoles', selectedCommand]]) {
    const select = document.querySelector(`#${selectId}`);
    for (const option of select.options) option.selected = selected.has(option.value);
  }
}

function renderData(data) {
  currentData = data;
  const mode = ['discord','web','hybrid'].includes(data.cadExperienceMode) ? data.cadExperienceMode : 'hybrid';
  document.querySelector('#cadModeIndicator').textContent = {discord:'Discord first',web:'Web CAD',hybrid:'Hybrid'}[mode];
  document.querySelector('#footerServer').textContent = data.guild.name;
  const dispatchNav = document.querySelector('[data-view="dispatch"]');
  dispatchNav.hidden = !data.permissions.dispatch;
  document.querySelector('[data-view="mdt"]').hidden = !data.permissions.dispatch;
  document.querySelector('[data-view="map"]').hidden = !data.permissions.dispatch;
  document.querySelector('[data-view="erlc"]').hidden = !data.permissions.dispatch && !data.permissions.commands;
  document.querySelector('[data-view="settings"]').hidden = !data.permissions.manager;
  document.querySelector('#newCallButton').hidden = !data.permissions.dispatch;
  document.querySelector('#unitForm').hidden = !data.permissions.dispatch;
  document.querySelector('#syncPlayersButton').hidden = !data.permissions.dispatch;
  renderCalls(data.state.calls || []);
  renderDispatchActivity(data.dispatchActivity || []);
  renderUnits(data.state.units || []);
  renderPlayers(data.state, data.tracking);
  renderSettings(data);
  if (data.permissions.dispatch) {
    renderCadMap(data);
    if (currentView === 'map' && navigation.guild === data.guild.id && /^\d{1,20}$/.test(navigation.focus || '') && focusCadMapMarker('player:' + navigation.focus)) navigation.focus = null;
    renderMdt({ ...data, currentUserId: currentUser?.id });
  } else {
    renderCadMap(null);
    clearMdt();
    document.querySelector('#callDialog').close();
  }
  document.querySelector('#syncIndicator').classList.add('ready');
  document.querySelector('#syncIndicator').classList.remove('error');
  document.querySelector('#lastUpdateLabel').textContent = `Updated ${formatTime(Date.now())}`;
  if (!data.permissions.dispatch && data.permissions.commands) setView('erlc');
  if (data.permissions.manager && !data.permissions.dispatch && !data.permissions.commands) setView('settings');
  if (!data.permissions.manager && currentView === 'settings' && data.permissions.dispatch) setView('dispatch');
  if (currentView === 'settings' && !roleRequest) void loadRoles();
  cadViews.hidden = false;
}

async function loadGuildData() {
  if (!guildSelect.value) return;
  currentGuild = guildSelect.value;
  currentData = null;
  cadViews.hidden = true;
  renderCadMap(null);
  clearMdt();
  document.querySelector('#callDialog').close();
  document.querySelector('#callForm').reset();
  document.querySelector('#commandInput').value = '';
  document.querySelector('#rosterSearch').value = '';
  document.querySelector('#rosterFilter').value = 'all';
  document.querySelector('#callSearch').value = '';
  setCallFilter('active');
  resetSettings();
  unitDirty = false;
  const guild = guilds.find((item) => item.id === currentGuild);
  document.querySelector('#footerServer').textContent = guild?.name || 'CAD';
  showNotice('Loading server…');
  await refreshData({ supersede: true });
}

function guildDataPath(id) {
  const live = ['map', 'erlc'].includes(currentView) || (navigation.focus && navigation.guild === id);
  return `/cad/api/guilds/${encodeURIComponent(id)}${live ? '?tracking=1' : ''}`;
}

async function refreshData({ supersede = false } = {}) {
  if ((!supersede && refreshController) || !currentGuild) return;
  refreshController?.abort();
  const controller = new AbortController();
  refreshController = controller;
  lastRefreshAttempt = Date.now();
  const requestGuild = currentGuild;
  const refreshButton = document.querySelector('#refreshButton');
  refreshButton.disabled = true;
  try {
    const data = await api(guildDataPath(requestGuild), { signal: controller.signal });
    if (refreshController !== controller) return;
    const wasLoading = !currentData;
    renderData(data);
    if (wasLoading || appNotice.dataset.refreshError) showNotice('');
    delete appNotice.dataset.refreshError;
  } catch (error) {
    if (refreshController !== controller) return;
    if ([401, 403].includes(error.status)) {
      currentData = null;
      cadViews.hidden = true;
      document.querySelector('#callDialog').close();
      renderCadMap(null);
      clearMdt();
      resetSettings();
      if (error.status === 401) {
        currentGuild = null;
        showLogin('session_expired');
        return;
      }
    } else if (currentData) {
      renderPlayers(currentData.state, currentData.tracking);
      if (currentData.permissions.dispatch) {
        renderCadMap(currentData);
        renderMdt({ ...currentData, currentUserId: currentUser?.id });
      }
    }
    document.querySelector('#syncIndicator').classList.add('error');
    document.querySelector('#syncIndicator').classList.remove('ready');
    document.querySelector('#lastUpdateLabel').textContent = 'Refresh failed';
    setNavStatus('error');
    showNotice(error.name === 'TimeoutError' ? 'CAD did not respond in time. Try refreshing.' : error.message, true);
    appNotice.dataset.refreshError = 'true';
  } finally {
    if (refreshController === controller) {
      refreshController = null;
      refreshButton.disabled = false;
    }
  }
}

async function handleAction(action) {
  const guildId = currentData?.guild.id;
  const target = action.target.closest('[data-action]');
  if (!guildId || !target || target.disabled) return;
  const callId = target.dataset.id;
  const path = `/cad/api/guilds/${guildId}/calls/${callId}`;
  target.disabled = true;
  try {
    if (target.dataset.action === 'close-call') {
      await api(path, { method: 'PATCH', body: JSON.stringify({ status: 'closed' }) });
    } else if (target.dataset.action === 'assign-me') {
      const units = currentData.state.units || [];
      if (!units.some(unit => unit.userId === currentUser.id && unit.status && unit.status !== 'off_duty')) {
        throw new Error('Set an on-duty status before assigning yourself to a call.');
      }
      await api(path, {
        method: 'PATCH',
        body: JSON.stringify({ addAssignedUnitId: currentUser.id }),
      });
    } else if (target.dataset.action === 'reopen-call') {
      await api(path, { method: 'PATCH', body: JSON.stringify({ status: 'open' }) });
    }
    if (guildId === currentGuild) await refreshData({ supersede: true });
  } catch (error) {
    if (guildId === currentGuild) showNotice(error.message, true);
  } finally {
    target.disabled = false;
  }
}

async function initialize() {
  document.querySelector('#todayLabel').textContent = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date()).toUpperCase();
  try {
    const session = await api('/cad/api/session');
    currentUser = session.user;
    document.querySelector('#userName').textContent = currentUser.username;
    initials.textContent = currentUser.username.slice(0, 1).toUpperCase();
    if (currentUser.avatar) {
      avatar.src = `https://cdn.discordapp.com/avatars/${encodeURIComponent(currentUser.id)}/${encodeURIComponent(currentUser.avatar)}.png?size=64`;
      avatar.hidden = false;
      initials.hidden = true;
    }
    const guildData = await api('/cad/api/guilds');
    guilds = guildData.guilds;
    appView.hidden = false;
    loginView.hidden = true;
    renderGuildOptions();
    if (!guilds.length) {
      showNotice('No bot-enabled Discord servers currently grant your account CAD access.', true);
      guildSelect.disabled = true;
      return;
    }
    guildSelect.value = guilds.some(guild => guild.id === navigation.guild) ? navigation.guild : guilds[0].id;
    try { sessionStorage.removeItem(navigationKey); } catch { /* Storage is optional. */ }
    await loadGuildData();
    if (['map', 'mdt'].includes(navigation.view) && currentData?.permissions.dispatch) {
      setView(navigation.view);
      if (navigation.view === 'map') {
        if (currentGuild === navigation.guild && /^\d{1,20}$/.test(navigation.focus || '') && focusCadMapMarker('player:' + navigation.focus)) navigation.focus = null;
        void refreshData();
      }
    }
  } catch (error) {
    if (/sign in with discord/i.test(error.message)) {
      showLogin(new URLSearchParams(location.search).get('authError'));
      return;
    }
    showLogin();
    loginError.textContent = error.message;
    loginError.hidden = false;
  }
}

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => { setView(button.dataset.view); if (button.dataset.view === 'mdt') void refreshMdt(); if (['map','erlc'].includes(button.dataset.view)) void refreshData(); }));
guildSelect.addEventListener('change', loadGuildData);
document.querySelector('#logoutButton').addEventListener('click', async () => {
  try { await api('/cad/api/logout', { method: 'POST' }); } finally { location.assign('/cad/'); }
});
document.querySelector('#newCallButton').addEventListener('click', () => document.querySelector('#callDialog').showModal());
document.querySelector('#closeDialogButton').addEventListener('click', () => document.querySelector('#callDialog').close());
document.querySelector('#cancelCallButton').addEventListener('click', () => document.querySelector('#callDialog').close());
document.querySelector('#callForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const guildId = currentData?.guild.id;
  if (!guildId || button.disabled) return;
  button.disabled = true;
  try {
    await api(`/cad/api/guilds/${guildId}/calls`, {
      method: 'POST',
      body: JSON.stringify({
        title: document.querySelector('#callTitle').value,
        location: document.querySelector('#callLocation').value,
        details: document.querySelector('#callDetails').value,
        priority: document.querySelector('#callPriority').value,
      }),
    });
    if (guildId !== currentGuild) return;
    document.querySelector('#callDialog').close();
    form.reset();
    await refreshData({ supersede: true });
  } catch (error) {
    if (guildId === currentGuild) showNotice(error.message, true);
  } finally {
    button.disabled = false;
  }
});
document.querySelector('#callsList').addEventListener('click', handleAction);
cadViews.addEventListener('click', event => {
  const target = event.target.closest('[data-map-key]');
  if (!target || !currentData?.permissions.dispatch) return;
  const previousView = currentView;
  setView('map');
  if (!focusCadMapMarker(target.dataset.mapKey)) {
    setView(previousView);
    showNotice('That position is no longer available. Refresh the roster or call queue.', true);
    return;
  }
  navigation.focus = null;
  showNotice('');
  void refreshData();
});
for (const id of ['rosterSearch', 'rosterFilter']) {
  document.getElementById(id).addEventListener('input', () => {
    if (currentData) renderPlayers(currentData.state, currentData.tracking);
  });
}
document.querySelector('#callSearch').addEventListener('input', () => renderCalls(currentData?.state.calls || []));
function setCallFilter(filter) {
  currentCallFilter = filter;
  for (const filterButton of document.querySelectorAll('.filter-button')) {
    const active = filterButton.dataset.filter === filter;
    filterButton.classList.toggle('active', active);
    filterButton.setAttribute('aria-pressed', String(active));
  }
}
document.querySelector('#callFilters').addEventListener('click', (event) => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  setCallFilter(button.dataset.filter);
  renderCalls(currentData?.state.calls || []);
});
document.querySelector('#refreshButton').addEventListener('click', refreshData);
document.querySelector('#unitForm').addEventListener('input', () => { unitDirty = true; });
document.querySelector('#unitForm').addEventListener('change', () => { unitDirty = true; });
document.querySelector('#unitForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const guildId = currentData?.guild.id;
  if (!guildId) return;
  try {
    await api(`/cad/api/guilds/${guildId}/units/me`, {
      method: 'PUT',
      body: JSON.stringify({ callsign: document.querySelector('#callsignInput').value, status: document.querySelector('#unitStatusSelect').value }),
    });
    if (guildId !== currentGuild) return;
    unitDirty = false;
    await refreshData({ supersede: true });
  } catch (error) { if (guildId === currentGuild) showNotice(error.message, true); }
});
document.querySelector('#syncPlayersButton').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const guildId = currentData?.guild.id;
  if (!guildId) return;
  button.disabled = true;
  try {
    const { count, tracking } = await api(`/cad/api/guilds/${guildId}/sync-players`, { method: 'POST', body: '{}' });
    if (guildId !== currentGuild) return;
    await refreshData({ supersede: true });
    if (guildId === currentGuild && currentData) {
      const message = tracking?.message || (Number.isInteger(count)
        ? `Roster updated. ${count} ${count === 1 ? 'player' : 'players'} at the last check.`
        : 'Showing the latest roster. ER:LC updates are already scheduled.');
      showNotice(message);
    }
  } catch (error) { if (guildId === currentGuild) showNotice(error.message, true); }
  finally { button.disabled = false; }
});
document.querySelector('#commandForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const guildId = currentData?.guild.id;
  const button = event.currentTarget.querySelector('[type="submit"]');
  if (!guildId || button.disabled) return;
  const input = document.querySelector('#commandInput');
  const command = input.value;
  button.disabled = true;
  try {
    const result = await api(`/cad/api/guilds/${guildId}/commands`, { method: 'POST', body: JSON.stringify({ command }) });
    if (guildId !== currentGuild) return;
    if (input.value === command) input.value = '';
    showNotice(result.audited === false ? 'ER:LC accepted the command. CAD could not write its audit entry.' : 'ER:LC command sent.');
  } catch (error) {
    if (guildId === currentGuild) showNotice(error.name === 'TimeoutError'
      ? 'CAD could not confirm the command. Check in-game before retrying.' : error.message, true);
  } finally {
    button.disabled = false;
  }
});
document.querySelector('#settingsForm').addEventListener('change', () => { settingsDirty = true; });
document.querySelector('#settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const guildId = currentData?.guild.id;
  if (!guildId || !currentData.permissions.manager || !rolesReady || !settingsRevision || event.currentTarget.querySelector('[type="submit"]').disabled) return;
  const request = roleRequest;
  lockSettings(true);
  document.querySelector('#reloadSettings').disabled = true;
  const selectedValues = (selector) => [...document.querySelector(selector).selectedOptions].map((option) => option.value);
  try {
    const result = await api(`/cad/api/guilds/${guildId}/settings`, {
      method: 'PUT',
      body: JSON.stringify({
        dispatchRoleIds: selectedValues('#dispatchRoles'),
        commandRoleIds: selectedValues('#commandRoles'),
        revision: settingsRevision,
        experienceMode: document.querySelector('input[name="cadExperience"]:checked')?.value || 'hybrid',
      }),
    });
    if (guildId !== currentGuild || request !== roleRequest || !currentData) return;
    currentData.config = result.config;
    settingsRevision = result.config.revision;
    settingsDirty = false;
    showNotice('CAD experience and role access saved. Your Discord commands and web CAD continue sharing one database.');
    await refreshData({ supersede: true });
  } catch (error) { if (request === roleRequest) showNotice(error.message, true); }
  finally {
    if (request === roleRequest) lockSettings(false);
    document.querySelector('#reloadSettings').disabled = false;
  }
});

async function loadRoles() {
  const guildId = currentData?.guild.id;
  if (!guildId || !currentData.permissions.manager || roleRequest) return;
  const request = roleRequest = {};
  lockSettings(true);
  try {
    const { roles } = await api(`/cad/api/guilds/${guildId}/roles`);
    if (request !== roleRequest || guildId !== currentGuild || !currentData?.permissions.manager) return;
    for (const selector of ['#dispatchRoles', '#commandRoles']) {
      const select = document.querySelector(selector);
      select.replaceChildren(...roles.map((role) => {
        const option = document.createElement('option');
        option.value = role.id;
        option.textContent = role.name;
        return option;
      }));
    }
    renderSettings(currentData);
    rolesReady = true;
    lockSettings(false);
  } catch (error) {
    if (request !== roleRequest) return;
    roleRequest = null;
    showNotice(error.message + ' Reload settings to try again.', true);
  }
}

document.querySelector('#reloadSettings').addEventListener('click', async () => {
  if (settingsDirty && !window.confirm('Discard your unsaved changes and reload access settings?')) return;
  resetSettings();
  showNotice('');
  await refreshData({ supersede: true });
});
document.querySelector('[data-view="settings"]').addEventListener('click', loadRoles);
setInterval(() => {
  const interval = ['map', 'erlc'].includes(currentView) ? 10_000 : 15_000;
  if (!appView.hidden && document.visibilityState === 'visible' && Date.now() - lastRefreshAttempt >= interval - 200) refreshData();
}, 5_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !appView.hidden) refreshData();
});
initialize();
