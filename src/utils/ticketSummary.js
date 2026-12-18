const { AttachmentBuilder } = require('discord.js');

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'N/A';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (mins) parts.push(`${mins}m`);
  if (!parts.length) parts.push(`${secs}s`);
  return parts.join(' ');
}

const EVENT_BADGE = {
  opened: { label: 'OPENED', cls: 'ev-green' },
  claimed: { label: 'CLAIMED', cls: 'ev-green' },
  unclaimed: { label: 'UNCLAIMED', cls: 'ev-muted' },
  user_added: { label: 'USER ADDED', cls: 'ev-blurple' },
  staff_added: { label: 'STAFF ADDED', cls: 'ev-blurple' },
  user_removed: { label: 'USER REMOVED', cls: 'ev-amber' },
  priority: { label: 'PRIORITY', cls: 'ev-amber' },
  renamed: { label: 'RENAMED', cls: 'ev-blurple' },
  note: { label: 'INTERNAL NOTE', cls: 'ev-muted' },
  canned: { label: 'CANNED REPLY', cls: 'ev-blurple' },
  locked: { label: 'LOCKED', cls: 'ev-red' },
  closed: { label: 'CLOSED', cls: 'ev-red' },
  reopened: { label: 'REOPENED', cls: 'ev-green' },
  feedback: { label: 'FEEDBACK', cls: 'ev-gold' },
};

function renderStars(rating) {
  const n = Math.max(0, Math.min(5, Number(rating || 0)));
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

/**
 * Generates a self-contained, zero-dependency Discord-styled HTML Ticket Summary & Audit Report.
 * Designed specifically to work WITHOUT MessageContent / ReadMessageHistory permissions:
 * relies exclusively on interaction-captured metadata, intake form Q&A, audit timeline,
 * participant records, CSAT feedback, and (for staff copies) internal notes.
 */
function generateTicketSummaryHtml(ticket, { guildName = 'Discord Server', guildIconUrl = null, includeStaffNotes = false } = {}) {
  const paddedNum = String(ticket.number || 0).padStart(4, '0');
  const status = String(ticket.status || 'open').toUpperCase();
  const statusCls =
    ticket.status === 'open' ? 'pill-green' : ticket.status === 'locked' ? 'pill-amber' : 'pill-red';
  const priority = String(ticket.priority || 'normal').toUpperCase();
  const prioCls =
    ticket.priority === 'urgent'
      ? 'pill-red'
      : ticket.priority === 'high'
      ? 'pill-amber'
      : ticket.priority === 'low'
      ? 'pill-green'
      : 'pill-blurple';

  const durationMs =
    ticket.closedAt && ticket.createdAt ? ticket.closedAt - ticket.createdAt : Date.now() - (ticket.createdAt || Date.now());
  const firstRespMs =
    ticket.firstResponseAt && ticket.createdAt ? ticket.firstResponseAt - ticket.createdAt : null;

  const answersHtml = (ticket.answers || []).length
    ? ticket.answers
        .map(
          (qa) => `
          <div class="qa-card">
            <div class="qa-q">${escapeHtml(qa.question)}</div>
            <div class="qa-a">${escapeHtml(qa.answer).replace(/\n/g, '<br>')}</div>
          </div>`
        )
        .join('')
    : '<p class="muted">No intake form questions were submitted for this ticket.</p>';

  const filteredEvents = (ticket.events || []).filter(
    (ev) => includeStaffNotes || ev.type !== 'note'
  );

  const eventsHtml = filteredEvents.length
    ? filteredEvents
        .map((ev) => {
          const badge = EVENT_BADGE[ev.type] || { label: String(ev.type || 'EVENT').toUpperCase(), cls: 'ev-muted' };
          const iso = new Date(ev.at || Date.now()).toISOString();
          const searchBlob = `${badge.label} ${ev.actorName || ''} ${ev.detail || ''}`.toLowerCase();
          return `
          <div class="timeline-item" data-search="${escapeHtml(searchBlob)}">
            <div class="timeline-head">
              <span class="ev-badge ${badge.cls}">${escapeHtml(badge.label)}</span>
              <span class="actor">${escapeHtml(ev.actorName || 'System')}</span>
              <time class="ts" datetime="${escapeHtml(iso)}">${escapeHtml(iso)}</time>
            </div>
            <div class="timeline-body">${escapeHtml(ev.detail || '')}</div>
          </div>`;
        })
        .join('')
    : '<p class="muted">No timeline events recorded.</p>';

  const notesSectionHtml = includeStaffNotes
    ? `
      <section class="panel-section">
        <h2>Staff Internal Notes (${(ticket.notes || []).length})</h2>
        ${
          (ticket.notes || []).length
            ? ticket.notes
                .map((n) => {
                  const iso = new Date(n.at || Date.now()).toISOString();
                  return `
                  <div class="note-card" data-search="${escapeHtml(`${n.authorName} ${n.text}`).toLowerCase()}">
                    <div class="note-head">
                      <span class="actor">${escapeHtml(n.authorName)}</span>
                      <time class="ts" datetime="${escapeHtml(iso)}">${escapeHtml(iso)}</time>
                    </div>
                    <div class="note-body">${escapeHtml(n.text).replace(/\n/g, '<br>')}</div>
                  </div>`;
                })
                .join('')
            : '<p class="muted">No internal notes were added to this ticket.</p>'
        }
      </section>`
    : '';

  const feedbackHtml = ticket.feedback
    ? `
      <div class="meta-block">
        <div class="meta-label">Customer Feedback</div>
        <div class="stars">${escapeHtml(renderStars(ticket.feedback.rating))} (${escapeHtml(ticket.feedback.rating)}/5)</div>
        ${ticket.feedback.comment ? `<div class="feedback-comment">"${escapeHtml(ticket.feedback.comment)}"</div>` : ''}
      </div>`
    : '';

  const participants = Array.isArray(ticket.participants) ? ticket.participants : [];
  const staffIds = Array.isArray(ticket.staffIds) ? ticket.staffIds : [];

  const guildAvatar = guildIconUrl
    ? `<img class="guild-icon" src="${escapeHtml(guildIconUrl)}" alt="">`
    : `<div class="guild-icon fallback">${escapeHtml(guildName.slice(0, 2).toUpperCase())}</div>`;

  const createdIso = new Date(ticket.createdAt || Date.now()).toISOString();
  const closedIso = ticket.closedAt ? new Date(ticket.closedAt).toISOString() : null;
  const exportedIso = new Date().toISOString();

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Ticket #${escapeHtml(paddedNum)} — ${escapeHtml(guildName)}</title>
<style>
  :root[data-theme="dark"] {
    --bg-main: #313338;
    --bg-side: #2b2d31;
    --bg-card: #1e1f22;
    --border: #3f4147;
    --text: #f2f3f5;
    --text-muted: #949ba4;
    --accent: #e66229;
    --blurple: #5865f2;
    --green: #23a55a;
    --amber: #f0b232;
    --red: #f23f43;
  }
  :root[data-theme="light"] {
    --bg-main: #ffffff;
    --bg-side: #f2f3f5;
    --bg-card: #e3e5e8;
    --border: #d4d7dc;
    --text: #060607;
    --text-muted: #4e5058;
    --accent: #e66229;
    --blurple: #5865f2;
    --green: #1a8f4c;
    --amber: #c98a10;
    --red: #d92d31;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "gg sans", "Segoe UI", system-ui, -apple-system, sans-serif;
    background: var(--bg-main);
    color: var(--text);
    display: flex;
    min-height: 100vh;
  }
  .sidebar {
    width: 320px;
    flex-shrink: 0;
    background: var(--bg-side);
    border-right: 1px solid var(--border);
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .guild-icon {
    width: 44px; height: 44px; border-radius: 12px; object-fit: cover;
    display: flex; align-items: center; justify-content: center;
    background: var(--accent); color: #fff; font-weight: 700;
  }
  .brand-title { font-size: 16px; font-weight: 700; line-height: 1.25; }
  .brand-sub { font-size: 12px; color: var(--text-muted); }
  .pill-row { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill {
    font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px;
    letter-spacing: 0.04em; color: #fff;
  }
  .pill-green { background: var(--green); }
  .pill-amber { background: var(--amber); color: #111; }
  .pill-red { background: var(--red); }
  .pill-blurple { background: var(--blurple); }
  .meta-grid { display: grid; grid-template-columns: 1fr; gap: 10px; }
  .meta-block {
    background: var(--bg-card); border: 1px solid var(--border);
    border-radius: 10px; padding: 10px 12px;
  }
  .meta-label { font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin-bottom: 4px; }
  .meta-val { font-size: 13px; word-break: break-word; }
  .stars { color: #ffc000; font-size: 15px; font-weight: 700; }
  .feedback-comment { margin-top: 6px; font-size: 13px; color: var(--text-muted); font-style: italic; }
  .main {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .topbar {
    position: sticky; top: 0; z-index: 10;
    background: var(--bg-side); border-bottom: 1px solid var(--border);
    padding: 14px 24px; display: flex; flex-wrap: wrap; align-items: center;
    justify-content: space-between; gap: 12px;
  }
  .topbar h1 { margin: 0; font-size: 18px; display: flex; align-items: center; gap: 8px; }
  .accent-bar { width: 4px; height: 20px; border-radius: 4px; background: var(--accent); display: inline-block; }
  .toolbar { display: flex; align-items: center; gap: 10px; }
  .search-input {
    background: var(--bg-card); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 7px 12px; font-size: 13px; width: 240px;
  }
  .btn {
    background: var(--bg-card); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); }
  .content { padding: 24px; max-width: 960px; width: 100%; display: flex; flex-direction: column; gap: 22px; }
  .panel-section {
    background: var(--bg-side); border: 1px solid var(--border);
    border-radius: 12px; padding: 18px 20px;
  }
  .panel-section h2 {
    margin: 0 0 14px 0; font-size: 14px; text-transform: uppercase;
    letter-spacing: 0.05em; color: var(--text-muted);
  }
  .qa-card, .note-card, .timeline-item {
    background: var(--bg-card); border: 1px solid var(--border);
    border-radius: 10px; padding: 12px 14px; margin-bottom: 10px;
  }
  .qa-q { font-size: 12px; font-weight: 700; color: var(--accent); margin-bottom: 6px; }
  .qa-a, .timeline-body, .note-body { font-size: 14px; line-height: 1.5; }
  .timeline-head, .note-head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; flex-wrap: wrap; }
  .ev-badge { font-size: 10px; font-weight: 800; padding: 3px 8px; border-radius: 6px; color: #fff; }
  .ev-green { background: var(--green); }
  .ev-blurple { background: var(--blurple); }
  .ev-amber { background: var(--amber); color: #111; }
  .ev-red { background: var(--red); }
  .ev-gold { background: #e66229; }
  .ev-muted { background: #4e5058; }
  .actor { font-weight: 700; font-size: 13px; }
  .ts { font-size: 12px; color: var(--text-muted); margin-left: auto; }
  .muted { color: var(--text-muted); font-size: 13px; margin: 0; }
  .footer-note {
    font-size: 12px; color: var(--text-muted); padding-top: 8px;
    border-top: 1px solid var(--border);
  }
  .hidden { display: none !important; }
  @media (max-width: 860px) {
    body { flex-direction: column; }
    .sidebar { width: 100%; border-right: none; border-bottom: 1px solid var(--border); }
    .search-input { width: 160px; }
  }
</style>
</head>
<body>
  <aside class="sidebar">
    <div class="brand">
      ${guildAvatar}
      <div>
        <div class="brand-title">${escapeHtml(guildName)}</div>
        <div class="brand-sub">RedFish Ticket Summary</div>
      </div>
    </div>
    <div class="pill-row">
      <span class="pill ${statusCls}">${escapeHtml(status)}</span>
      <span class="pill ${prioCls}">PRIORITY: ${escapeHtml(priority)}</span>
    </div>
    <div class="meta-grid">
      <div class="meta-block">
        <div class="meta-label">Ticket</div>
        <div class="meta-val">#${escapeHtml(paddedNum)} • ${escapeHtml(ticket.categoryName || 'Support')}</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Opened By</div>
        <div class="meta-val">${escapeHtml(ticket.openerTag || ticket.openerId)} (${escapeHtml(ticket.openerId)})</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Claimed By</div>
        <div class="meta-val">${ticket.claimedBy ? escapeHtml(ticket.claimedBy) : 'Unclaimed'}</div>
      </div>
      ${
        ticket.subject
          ? `<div class="meta-block"><div class="meta-label">Subject</div><div class="meta-val">${escapeHtml(ticket.subject)}</div></div>`
          : ''
      }
      <div class="meta-block">
        <div class="meta-label">Opened At</div>
        <div class="meta-val"><time class="ts-inline" datetime="${escapeHtml(createdIso)}">${escapeHtml(createdIso)}</time></div>
      </div>
      ${
        closedIso
          ? `<div class="meta-block"><div class="meta-label">Closed At</div><div class="meta-val"><time class="ts-inline" datetime="${escapeHtml(closedIso)}">${escapeHtml(closedIso)}</time></div></div>`
          : ''
      }
      <div class="meta-block">
        <div class="meta-label">Timing</div>
        <div class="meta-val">First Response: ${escapeHtml(firstRespMs != null ? formatDuration(firstRespMs) : 'N/A')} • Duration: ${escapeHtml(formatDuration(durationMs))}</div>
      </div>
      ${
        ticket.closeReason
          ? `<div class="meta-block"><div class="meta-label">Close Reason</div><div class="meta-val">${escapeHtml(ticket.closeReason)}</div></div>`
          : ''
      }
      <div class="meta-block">
        <div class="meta-label">Participants & Ad-Hoc Staff</div>
        <div class="meta-val">Users: ${participants.length} • Ad-hoc Staff: ${staffIds.length}</div>
      </div>
      ${feedbackHtml}
    </div>
  </aside>
  <main class="main">
    <header class="topbar">
      <h1><span class="accent-bar"></span> #${escapeHtml(ticket.channelName || `ticket-${paddedNum}`)}</h1>
      <div class="toolbar">
        <input id="search" class="search-input" type="search" placeholder="Filter timeline events..." aria-label="Filter timeline">
        <span id="matchCount" class="muted"></span>
        <button id="themeBtn" class="btn" type="button">Toggle Theme</button>
      </div>
    </header>
    <div class="content">
      <section class="panel-section">
        <h2>Intake Form Responses</h2>
        ${answersHtml}
      </section>
      ${notesSectionHtml}
      <section class="panel-section">
        <h2>Activity & Audit Timeline (${filteredEvents.length})</h2>
        ${eventsHtml}
      </section>
      <div class="footer-note">
        Generated by RedFish Tickets on <time class="ts-inline" datetime="${escapeHtml(exportedIso)}">${escapeHtml(exportedIso)}</time>.
        Interaction-based Ticket Summary &amp; Audit Report (${includeStaffNotes ? 'Staff Copy' : 'Member Copy'} — no message content permission required).
      </div>
    </div>
  </main>
<script>
  document.querySelectorAll('time[datetime]').forEach(function (el) {
    var d = new Date(el.getAttribute('datetime'));
    if (!isNaN(d.getTime())) el.textContent = d.toLocaleString();
  });
  var themeBtn = document.getElementById('themeBtn');
  themeBtn.addEventListener('click', function () {
    var root = document.documentElement;
    root.setAttribute('data-theme', root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });
  var search = document.getElementById('search');
  var matchCount = document.getElementById('matchCount');
  var items = Array.prototype.slice.call(document.querySelectorAll('[data-search]'));
  search.addEventListener('input', function () {
    var q = search.value.trim().toLowerCase();
    var shown = 0;
    items.forEach(function (item) {
      var match = !q || item.getAttribute('data-search').indexOf(q) !== -1;
      item.classList.toggle('hidden', !match);
      if (match) shown++;
    });
    matchCount.textContent = q ? shown + ' match(es)' : '';
  });
</script>
</body>
</html>`;
}

function createSummaryAttachment(ticket, options = {}) {
  const html = generateTicketSummaryHtml(ticket, options);
  const padded = String(ticket.number || 0).padStart(4, '0');
  const suffix = options.includeStaffNotes ? 'staff' : 'summary';
  return new AttachmentBuilder(Buffer.from(html, 'utf8'), {
    name: `ticket-${padded}-${suffix}.html`,
  });
}

module.exports = {
  escapeHtml,
  formatDuration,
  generateTicketSummaryHtml,
  createSummaryAttachment,
};
