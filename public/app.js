const tokenInput = document.querySelector('#token');
const saved = localStorage.getItem('perms2-admin-token');
if (saved) tokenInput.value = saved;
const message = (text, error = false) => { const el = document.querySelector('#message'); el.textContent = text; el.style.color = error ? '#ff8f8f' : '#f3c969'; };
const headers = () => ({ 'x-admin-token': tokenInput.value });
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const command = async (serverId, type, plugin) => {
  const response = await fetch(`/api/v1/servers/${encodeURIComponent(serverId)}/command`, { method:'POST', headers:{...headers(), 'content-type':'application/json'}, body:JSON.stringify({ type, plugin }) });
  if (!response.ok) throw new Error((await response.json()).error || 'Befehl fehlgeschlagen');
  message(`${type} für ${plugin} wurde gesendet.`); load();
};

const deleteServer = async serverId => {
  if (!window.confirm('Diesen Server aus der Übersicht löschen? Er erscheint beim nächsten Start wieder.')) return;
  const response = await fetch(`/api/v1/servers/${encodeURIComponent(serverId)}`, { method:'DELETE', headers:headers() });
  if (!response.ok) throw new Error((await response.json()).error || 'Server konnte nicht gelöscht werden');
  message('Server wurde aus der Übersicht entfernt.'); load();
};

const renderPlugin = (server, plugin) => {
  const name = typeof plugin === 'string' ? plugin : plugin.name;
  const enabled = typeof plugin === 'string' ? true : plugin.enabled !== false;
  const desired = typeof plugin === 'string' ? null : plugin.desired;
  return `<div class="plugin"><span class="plugin-name"><span class="plugin-state ${enabled ? 'on' : 'off'}">●</span> ${escapeHtml(name)} <small class="muted">${desired === false ? ' (dauerhaft gestoppt)' : ''}</small></span><div class="actions"><button class="secondary" data-action="PLUGIN_ENABLE" data-server="${escapeHtml(server.id)}" data-plugin="${escapeHtml(name)}">Start</button><button class="secondary" data-action="PLUGIN_DISABLE" data-server="${escapeHtml(server.id)}" data-plugin="${escapeHtml(name)}">Stop</button></div></div>`;
};

const renderServer = server => `<article class="card server collapsed" data-server-card="${escapeHtml(server.id)}"><div class="server-header"><button class="server-toggle" data-toggle-server="${escapeHtml(server.id)}" aria-expanded="false" title="Server öffnen"><span class="arrow">▸</span><span><h2>${escapeHtml(server.name)}</h2><span class="status ${server.online ? '' : 'offline'}">● ${server.online ? 'Online' : 'Offline'}</span></span></button><button class="danger" data-delete-server="${escapeHtml(server.id)}">Löschen</button></div><div class="server-details"><p class="muted">${server.plugins.length} Plugins · zuletzt gesehen ${new Date(server.lastSeen).toLocaleString('de-DE')}</p>${server.plugins.map(plugin => renderPlugin(server, plugin)).join('')}</div></article>`;

const load = async () => {
  if (!tokenInput.value) return message('Bitte zuerst das Admin-Token eintragen.', true);
  try {
    const response = await fetch('/api/v1/servers', { headers: headers() });
    if (!response.ok) throw new Error('Token falsch oder Backend nicht erreichbar');
    const data = await response.json();
    document.querySelector('#servers').innerHTML = data.servers.map(renderServer).join('') || '<div class="card"><p>Noch kein Manager-Plugin verbunden.</p></div>';
  } catch (error) { message(error.message, true); }
};

document.querySelector('#saveToken').onclick = async event => { const button = event.currentTarget; button.disabled = true; localStorage.setItem('perms2-admin-token', tokenInput.value); await load(); window.setTimeout(() => window.location.reload(), 250); };
document.querySelector('#refresh').onclick = load;
document.querySelector('#servers').onclick = event => {
  const toggle = event.target.closest('[data-toggle-server]');
  if (toggle) {
    const card = toggle.closest('[data-server-card]');
    const collapsed = card.classList.toggle('collapsed');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    return;
  }
  const deleteButton = event.target.closest('[data-delete-server]');
  if (deleteButton) { deleteServer(deleteButton.dataset.deleteServer).catch(error => message(error.message, true)); return; }
  const button = event.target.closest('button[data-action]');
  if (button) command(button.dataset.server, button.dataset.action, button.dataset.plugin).catch(error => message(error.message, true));
};
if (saved) load();
