const { AttachmentBuilder, GatewayIntentBits, PermissionsBitField } = require('discord.js');

const MAX_FETCH_MESSAGES = 5000;
const GROUP_WINDOW_MS = 5 * 60 * 1000;

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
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

function hasMessageContentIntent(client) {
  const intents = client?.options?.intents;
  if (!intents) return false;
  if (typeof intents.has === 'function') {
    return intents.has(GatewayIntentBits.MessageContent);
  }
  if (Array.isArray(intents)) {
    return intents.includes(GatewayIntentBits.MessageContent);
  }
  return Boolean(Number(intents) & Number(GatewayIntentBits.MessageContent));
}

/**
 * Checks whether the bot actually has permissions AND intent to read channel message history
 * and generate real chat transcripts. Returns false when MessageContent intent or
 * ReadMessageHistory/ViewChannel permission is missing so no messages.fetch() calls are made.
 */
function canGenerateTranscript(guild, channel) {
  if (!guild || !channel) return false;
  if (!hasMessageContentIntent(guild.client)) return false;

  const me = guild.members?.me;
  if (!me) return false;

  const perms =
    typeof channel.permissionsFor === 'function'
      ? channel.permissionsFor(me)
      : typeof me.permissionsIn === 'function'
      ? me.permissionsIn(channel)
      : me.permissions;

  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionsBitField.Flags.ViewChannel) &&
    perms.has(PermissionsBitField.Flags.ReadMessageHistory)
  );
}

/**
 * Protected Discord Markdown parser:
 * Tokenizes code blocks, inline code, and URLs BEFORE running bold/italic/underline regexes
 * so underscores in code or URLs never get mangled.
 */
function parseDiscordMarkdown(rawText, guild = null) {
  if (!rawText) return '';
  const placeholders = [];
  const stash = (html) => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\u0000TKN${idx}\u0000`;
  };

  let text = escapeHtml(rawText);

  // 1. Fenced code blocks
  text = text.replace(/```(?:[a-zA-Z0-9_+-]+)?\n?([\s\S]*?)```/g, (_, code) =>
    stash(`<pre class="codeblock"><code>${code.replace(/^\n|\n$/g, '')}</code></pre>`)
  );

  // 2. Inline code
  text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code class="inline-code">${code}</code>`));

  // 3. Bare URLs (protect before italic/underline regexes)
  text = text.replace(/(https?:\/\/[^\s<]+)/g, (url) =>
    stash(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)
  );

  // 4. Custom Discord emojis (&lt;a:name:id&gt; or &lt;:name:id&gt;) — .gif for animated
  text = text.replace(/&lt;(a?):([a-zA-Z0-9_]+):(\d{16,22})&gt;/g, (_, anim, name, id) => {
    const ext = anim ? 'gif' : 'png';
    return stash(
      `<img class="emoji" src="https://cdn.discordapp.com/emojis/${id}.${ext}?size=48" alt=":${name}:" title=":${name}:">`
    );
  });

  // 5. Mentions (users, roles, channels)
  text = text.replace(/&lt;@!?(\d{16,22})&gt;/g, (_, uid) => {
    const member = guild?.members?.cache?.get?.(uid);
    const label = member ? `@${escapeHtml(member.displayName || member.user?.username || uid)}` : `@${uid}`;
    return stash(`<span class="mention">${label}</span>`);
  });
  text = text.replace(/&lt;@&amp;(\d{16,22})&gt;/g, (_, rid) => {
    const role = guild?.roles?.cache?.get?.(rid);
    const label = role ? `@${escapeHtml(role.name)}` : `@role`;
    return stash(`<span class="mention role-mention">${label}</span>`);
  });
  text = text.replace(/&lt;#(\d{16,22})&gt;/g, (_, cid) => {
    const ch = guild?.channels?.cache?.get?.(cid);
    const label = ch ? `#${escapeHtml(ch.name)}` : `#channel`;
    return stash(`<span class="mention">${label}</span>`);
  });

  // 6. Spoilers (interactive click-to-reveal)
  text = text.replace(/\|\|([\s\S]+?)\|\|/g, (_, inner) =>
    stash(`<span class="spoiler" onclick="this.classList.toggle('revealed')">${inner}</span>`)
  );

  // 7. Formatting
  text = text.replace(/\*\*\*([\s\S]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([\s\S]+?)__/g, '<u>$1</u>');
  text = text.replace(/~~([\s\S]+?)~~/g, '<del>$1</del>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  text = text.replace(/(?<!_)_([^_\n]+)_(?!_)/g, '<em>$1</em>');

  // 8. Blockquotes
  text = text.replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>');

  // 9. Line breaks
  text = text.replace(/\n/g, '<br>');

  // Restore tokens
  return text.replace(/\u0000TKN(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] || '');
}

function renderEmbed(embed, guild) {
  const colorHex =
    typeof embed.color === 'number'
      ? `#${embed.color.toString(16).padStart(6, '0')}`
      : '#4f545c';

  const authorHtml = embed.author?.name
    ? `<div class="embed-author">
        ${embed.author.iconURL ? `<img src="${escapeHtml(embed.author.iconURL)}" alt="">` : ''}
        <span>${escapeHtml(embed.author.name)}</span>
       </div>`
    : '';

  const titleHtml = embed.title
    ? `<div class="embed-title">${
        embed.url
          ? `<a href="${escapeHtml(embed.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(embed.title)}</a>`
          : escapeHtml(embed.title)
      }</div>`
    : '';

  const descHtml = embed.description
    ? `<div class="embed-desc">${parseDiscordMarkdown(embed.description, guild)}</div>`
    : '';

  const fieldsHtml = Array.isArray(embed.fields) && embed.fields.length
    ? `<div class="embed-fields">${embed.fields
        .map(
          (f) => `<div class="embed-field ${f.inline ? 'inline' : ''}">
            <div class="embed-field-name">${escapeHtml(f.name)}</div>
            <div class="embed-field-val">${parseDiscordMarkdown(f.value, guild)}</div>
          </div>`
        )
        .join('')}</div>`
    : '';

  const imgHtml = embed.image?.url
    ? `<img class="embed-image zoomable" src="${escapeHtml(embed.image.url)}" alt="">`
    : '';

  const thumbHtml = embed.thumbnail?.url
    ? `<img class="embed-thumb" src="${escapeHtml(embed.thumbnail.url)}" alt="">`
    : '';

  const footerHtml = embed.footer?.text
    ? `<div class="embed-footer">
        ${embed.footer.iconURL ? `<img src="${escapeHtml(embed.footer.iconURL)}" alt="">` : ''}
        <span>${escapeHtml(embed.footer.text)}</span>
       </div>`
    : '';

  return `<div class="embed" style="border-left-color: ${escapeHtml(colorHex)};">
    <div class="embed-inner">
      <div class="embed-main">${authorHtml}${titleHtml}${descHtml}${fieldsHtml}${imgHtml}${footerHtml}</div>
      ${thumbHtml}
    </div>
  </div>`;
}

function renderAttachment(att) {
  const url = escapeHtml(att.url || '');
  const name = escapeHtml(att.name || 'attachment');
  const lower = String(att.name || att.url || '').toLowerCase();
  const ctype = String(att.contentType || '').toLowerCase();

  if (ctype.startsWith('image/') || /\.(png|jpe?g|gif|webp)(\?|$)/.test(lower)) {
    return `<div class="att-wrap"><img class="att-img zoomable" src="${url}" alt="${name}"></div>`;
  }
  if (ctype.startsWith('video/') || /\.(mp4|webm|mov)(\?|$)/.test(lower)) {
    return `<div class="att-wrap"><video class="att-video" controls src="${url}"></video></div>`;
  }
  if (ctype.startsWith('audio/') || /\.(mp3|wav|ogg)(\?|$)/.test(lower)) {
    return `<div class="att-wrap"><audio controls src="${url}"></audio></div>`;
  }
  return `<div class="att-card"><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a> <span class="muted">(${escapeHtml(formatBytes(att.size))})</span></div>`;
}

async function fetchAllMessages(channel, maxMessages = MAX_FETCH_MESSAGES) {
  const collected = [];
  let lastId = undefined;

  while (collected.length < maxMessages) {
    const batch = await channel.messages.fetch({
      limit: Math.min(100, maxMessages - collected.length),
      ...(lastId ? { before: lastId } : {}),
    });
    if (!batch || batch.size === 0) break;
    for (const msg of batch.values()) {
      collected.push(msg);
    }
    if (batch.size < 100) break;
    lastId = batch.last().id;
  }

  collected.sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));
  return collected;
}

function generateTranscriptHtml(ticket, messages, { guild = null, guildName = 'Discord Server', guildIconUrl = null } = {}) {
  const padded = String(ticket.number || 0).padStart(4, '0');
  const status = String(ticket.status || 'open').toUpperCase();
  const statusCls =
    ticket.status === 'open' ? 'pill-green' : ticket.status === 'locked' ? 'pill-amber' : 'pill-red';

  const durationMs =
    ticket.closedAt && ticket.createdAt
      ? ticket.closedAt - ticket.createdAt
      : Date.now() - (ticket.createdAt || Date.now());

  const messageMap = new Map(messages.map((m) => [m.id, m]));
  let prevAuthorId = null;
  let prevTimestamp = 0;

  const messagesHtml = messages.length
    ? messages
        .map((m) => {
          const author = m.author || { id: '0', username: 'Unknown', bot: false };
          const member = m.member || guild?.members?.cache?.get?.(author.id);
          const displayName = member?.displayName || author.globalName || author.username || 'Unknown';
          const roleColor =
            member?.displayHexColor && member.displayHexColor !== '#000000'
              ? member.displayHexColor
              : null;
          const avatarUrl =
            typeof author.displayAvatarURL === 'function'
              ? author.displayAvatarURL({ extension: 'png', size: 64 })
              : null;

          const ts = m.createdTimestamp || Date.now();
          const iso = new Date(ts).toISOString();
          const refId = m.reference?.messageId;
          const refMsg = refId ? messageMap.get(refId) : null;

          const grouped =
            !refMsg &&
            prevAuthorId === author.id &&
            ts - prevTimestamp < GROUP_WINDOW_MS;
          prevAuthorId = author.id;
          prevTimestamp = ts;

          const replyHtml = refMsg
            ? `<div class="reply-ref">↩ <strong>${escapeHtml(refMsg.author?.username || 'User')}</strong>: ${escapeHtml(
                String(refMsg.content || '[embed/attachment]').slice(0, 90)
              )}</div>`
            : '';

          const contentHtml = m.content
            ? `<div class="msg-text">${parseDiscordMarkdown(m.content, guild)}</div>`
            : '';

          const embedsHtml = Array.isArray(m.embeds) && m.embeds.length
            ? m.embeds.map((e) => renderEmbed(e, guild)).join('')
            : '';

          const attachments = m.attachments ? Array.from(m.attachments.values ? m.attachments.values() : m.attachments) : [];
          const attHtml = attachments.map(renderAttachment).join('');

          const reactions = m.reactions?.cache ? Array.from(m.reactions.cache.values()) : [];
          const reactHtml = reactions.length
            ? `<div class="reactions">${reactions
                .map((r) => `<span class="reaction">${escapeHtml(r.emoji?.name || '')} ${r.count || 1}</span>`)
                .join('')}</div>`
            : '';

          const searchBlob = `${displayName} ${m.content || ''} ${attachments.map((a) => a.name).join(' ')}`.toLowerCase();

          if (grouped) {
            return `<div class="msg msg-grouped" data-search="${escapeHtml(searchBlob)}">
              <div class="msg-gutter"><time class="ts-mini" datetime="${escapeHtml(iso)}"></time></div>
              <div class="msg-body">${contentHtml}${embedsHtml}${attHtml}${reactHtml}</div>
            </div>`;
          }

          return `<div class="msg" data-search="${escapeHtml(searchBlob)}">
            ${
              avatarUrl
                ? `<img class="avatar" src="${escapeHtml(avatarUrl)}" alt="">`
                : `<div class="avatar fallback">${escapeHtml(displayName.slice(0, 2).toUpperCase())}</div>`
            }
            <div class="msg-body">
              ${replyHtml}
              <div class="msg-head">
                <span class="author" ${roleColor ? `style="color:${escapeHtml(roleColor)}"` : ''}>${escapeHtml(displayName)}</span>
                ${author.bot ? '<span class="bot-tag">APP</span>' : ''}
                <time class="ts" datetime="${escapeHtml(iso)}">${escapeHtml(iso)}</time>
              </div>
              ${contentHtml}${embedsHtml}${attHtml}${reactHtml}
            </div>
          </div>`;
        })
        .join('')
    : '<p class="muted" style="padding:20px;">No messages were recorded in this channel.</p>';

  const qaHtml = (ticket.answers || []).length
    ? `<div class="meta-block">
        <div class="meta-label">Intake Form Answers</div>
        ${ticket.answers
          .map(
            (qa) => `<div class="qa-row"><strong>${escapeHtml(qa.question)}</strong><div>${escapeHtml(qa.answer)}</div></div>`
          )
          .join('')}
      </div>`
    : '';

  const guildAvatar = guildIconUrl
    ? `<img class="guild-icon" src="${escapeHtml(guildIconUrl)}" alt="">`
    : `<div class="guild-icon fallback">${escapeHtml(guildName.slice(0, 2).toUpperCase())}</div>`;

  const createdIso = new Date(ticket.createdAt || Date.now()).toISOString();
  const closedIso = ticket.closedAt ? new Date(ticket.closedAt).toISOString() : null;

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Transcript • Ticket #${escapeHtml(padded)} — ${escapeHtml(guildName)}</title>
<style>
  :root[data-theme="dark"] {
    --bg-main: #313338; --bg-side: #2b2d31; --bg-card: #1e1f22; --bg-hover: #2e3035;
    --border: #3f4147; --text: #dbdee1; --text-strong: #f2f3f5; --text-muted: #949ba4;
    --accent: #e66229; --blurple: #5865f2; --green: #23a55a; --amber: #f0b232; --red: #f23f43;
  }
  :root[data-theme="light"] {
    --bg-main: #ffffff; --bg-side: #f2f3f5; --bg-card: #e3e5e8; --bg-hover: #f7f8f9;
    --border: #d4d7dc; --text: #2e3338; --text-strong: #060607; --text-muted: #5c6068;
    --accent: #e66229; --blurple: #5865f2; --green: #1a8f4c; --amber: #c98a10; --red: #d92d31;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "gg sans", "Segoe UI", system-ui, sans-serif; background: var(--bg-main); color: var(--text); display: flex; min-height: 100vh; }
  a { color: #00a8fc; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .sidebar { width: 310px; flex-shrink: 0; background: var(--bg-side); border-right: 1px solid var(--border); padding: 18px; display: flex; flex-direction: column; gap: 12px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .guild-icon { width: 42px; height: 42px; border-radius: 12px; object-fit: cover; display: flex; align-items: center; justify-content: center; background: var(--accent); color: #fff; font-weight: 700; }
  .brand-title { font-weight: 700; color: var(--text-strong); font-size: 15px; }
  .brand-sub { font-size: 12px; color: var(--text-muted); }
  .pill { display: inline-block; font-size: 11px; font-weight: 700; padding: 3px 10px; border-radius: 999px; color: #fff; }
  .pill-green { background: var(--green); } .pill-amber { background: var(--amber); color: #111; } .pill-red { background: var(--red); }
  .meta-block { background: var(--bg-card); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; font-size: 13px; }
  .meta-label { font-size: 11px; text-transform: uppercase; color: var(--text-muted); font-weight: 700; margin-bottom: 4px; }
  .qa-row { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
  .main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .topbar { position: sticky; top: 0; z-index: 10; background: var(--bg-side); border-bottom: 1px solid var(--border); padding: 12px 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
  .topbar h1 { margin: 0; font-size: 16px; color: var(--text-strong); display: flex; align-items: center; gap: 8px; }
  .accent-bar { width: 4px; height: 18px; border-radius: 4px; background: var(--accent); }
  .toolbar { display: flex; align-items: center; gap: 8px; }
  .search { background: var(--bg-card); color: var(--text-strong); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 13px; width: 220px; }
  .btn { background: var(--bg-card); color: var(--text-strong); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
  .messages { padding: 16px 0; display: flex; flex-direction: column; }
  .msg { display: flex; gap: 14px; padding: 6px 20px; }
  .msg:hover { background: var(--bg-hover); }
  .msg-grouped { padding-top: 2px; padding-bottom: 2px; }
  .msg-gutter { width: 40px; flex-shrink: 0; text-align: right; font-size: 10px; color: var(--text-muted); padding-top: 4px; }
  .avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: var(--blurple); color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; }
  .msg-body { flex: 1; min-width: 0; }
  .msg-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; }
  .author { font-weight: 600; color: var(--text-strong); font-size: 15px; }
  .bot-tag { background: var(--blurple); color: #fff; font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px; }
  .ts { font-size: 12px; color: var(--text-muted); }
  .msg-text { font-size: 15px; line-height: 1.4; word-wrap: break-word; }
  .reply-ref { font-size: 12px; color: var(--text-muted); margin-bottom: 4px; }
  .codeblock { background: var(--bg-card); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; overflow-x: auto; font-family: monospace; font-size: 13px; margin: 4px 0; }
  .inline-code { background: var(--bg-card); padding: 1px 5px; border-radius: 4px; font-family: monospace; font-size: 13px; }
  .mention { background: rgba(88, 101, 242, 0.28); color: #c9cdfb; padding: 0 3px; border-radius: 3px; font-weight: 500; }
  .spoiler { background: #1e1f22; color: transparent; border-radius: 4px; padding: 0 4px; cursor: pointer; }
  .spoiler.revealed { color: var(--text); background: rgba(255,255,255,0.08); }
  blockquote { margin: 4px 0; padding-left: 10px; border-left: 3px solid var(--border); }
  .emoji { width: 22px; height: 22px; vertical-align: -5px; }
  .embed { background: var(--bg-side); border-left: 4px solid var(--accent); border-radius: 4px; padding: 10px 14px; margin-top: 6px; max-width: 540px; }
  .embed-inner { display: flex; gap: 12px; }
  .embed-main { flex: 1; min-width: 0; }
  .embed-author { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; margin-bottom: 4px; }
  .embed-author img { width: 20px; height: 20px; border-radius: 50%; }
  .embed-title { font-weight: 700; color: var(--text-strong); margin-bottom: 4px; }
  .embed-desc { font-size: 14px; line-height: 1.4; }
  .embed-fields { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 8px; }
  .embed-field { grid-column: 1 / -1; } .embed-field.inline { grid-column: auto; }
  .embed-field-name { font-size: 12px; font-weight: 700; color: var(--text-strong); }
  .embed-field-val { font-size: 13px; }
  .embed-image, .att-img { max-width: 400px; max-height: 300px; border-radius: 6px; margin-top: 6px; cursor: zoom-in; display: block; }
  .embed-thumb { width: 72px; height: 72px; border-radius: 6px; object-fit: cover; flex-shrink: 0; }
  .embed-footer { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-muted); margin-top: 8px; }
  .embed-footer img { width: 16px; height: 16px; border-radius: 50%; }
  .att-video { max-width: 420px; border-radius: 6px; margin-top: 6px; }
  .att-card { display: inline-block; background: var(--bg-side); border: 1px solid var(--border); border-radius: 6px; padding: 8px 12px; margin-top: 6px; font-size: 13px; }
  .reactions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .reaction { background: var(--bg-side); border: 1px solid var(--border); border-radius: 6px; padding: 2px 7px; font-size: 12px; }
  .muted { color: var(--text-muted); font-size: 12px; }
  .hidden { display: none !important; }
  #lightbox { position: fixed; inset: 0; background: rgba(0,0,0,0.85); display: none; align-items: center; justify-content: center; z-index: 99; cursor: zoom-out; }
  #lightbox img { max-width: 92vw; max-height: 92vh; border-radius: 8px; }
  @media (max-width: 860px) { body { flex-direction: column; } .sidebar { width: 100%; border-right: none; border-bottom: 1px solid var(--border); } }
</style>
</head>
<body>
  <aside class="sidebar">
    <div class="brand">
      ${guildAvatar}
      <div>
        <div class="brand-title">${escapeHtml(guildName)}</div>
        <div class="brand-sub">RedFish Ticket Transcript</div>
      </div>
    </div>
    <div><span class="pill ${statusCls}">${escapeHtml(status)}</span></div>
    <div class="meta-block"><div class="meta-label">Ticket</div>#${escapeHtml(padded)} • ${escapeHtml(ticket.categoryName || 'Support')}</div>
    <div class="meta-block"><div class="meta-label">Opened By</div>${escapeHtml(ticket.openerTag || ticket.openerId)} (${escapeHtml(ticket.openerId)})</div>
    <div class="meta-block"><div class="meta-label">Claimed By</div>${ticket.claimedBy ? escapeHtml(ticket.claimedBy) : 'Unclaimed'}</div>
    <div class="meta-block"><div class="meta-label">Messages &amp; Duration</div>${messages.length} message(s) • ${escapeHtml(formatDuration(durationMs))}</div>
    <div class="meta-block"><div class="meta-label">Opened At</div><time datetime="${escapeHtml(createdIso)}">${escapeHtml(createdIso)}</time></div>
    ${closedIso ? `<div class="meta-block"><div class="meta-label">Closed At</div><time datetime="${escapeHtml(closedIso)}">${escapeHtml(closedIso)}</time></div>` : ''}
    ${ticket.closeReason ? `<div class="meta-block"><div class="meta-label">Close Reason</div>${escapeHtml(ticket.closeReason)}</div>` : ''}
    ${qaHtml}
  </aside>
  <main class="main">
    <header class="topbar">
      <h1><span class="accent-bar"></span> #${escapeHtml(ticket.channelName || `ticket-${padded}`)}</h1>
      <div class="toolbar">
        <input id="search" class="search" type="search" placeholder="Search messages...">
        <span id="matchCount" class="muted"></span>
        <button id="themeBtn" class="btn" type="button">Toggle Theme</button>
      </div>
    </header>
    <div class="messages">${messagesHtml}</div>
  </main>
  <div id="lightbox" onclick="this.style.display='none'"><img id="lightboxImg" src="" alt=""></div>
<script>
  document.querySelectorAll('time[datetime]').forEach(function (el) {
    var d = new Date(el.getAttribute('datetime'));
    if (!isNaN(d.getTime())) el.textContent = el.classList.contains('ts-mini') ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString();
  });
  document.getElementById('themeBtn').addEventListener('click', function () {
    var r = document.documentElement;
    r.setAttribute('data-theme', r.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });
  var search = document.getElementById('search'), matchCount = document.getElementById('matchCount');
  var items = Array.prototype.slice.call(document.querySelectorAll('.msg'));
  search.addEventListener('input', function () {
    var q = search.value.trim().toLowerCase(), shown = 0;
    items.forEach(function (it) {
      var m = !q || (it.getAttribute('data-search') || '').indexOf(q) !== -1;
      it.classList.toggle('hidden', !m);
      if (m) shown++;
    });
    matchCount.textContent = q ? shown + ' match(es)' : '';
  });
  document.querySelectorAll('.zoomable').forEach(function (img) {
    img.addEventListener('click', function () {
      document.getElementById('lightboxImg').src = img.src;
      document.getElementById('lightbox').style.display = 'flex';
    });
  });
</script>
</body>
</html>`;
}

async function createTranscriptAttachment(ticket, channel, guild) {
  if (!canGenerateTranscript(guild, channel)) return null;
  const messages = await fetchAllMessages(channel, MAX_FETCH_MESSAGES);
  const guildIconUrl =
    typeof guild.iconURL === 'function' ? guild.iconURL({ extension: 'png', size: 128 }) : null;
  const html = generateTranscriptHtml(ticket, messages, {
    guild,
    guildName: guild.name,
    guildIconUrl,
  });
  const padded = String(ticket.number || 0).padStart(4, '0');
  return {
    attachment: new AttachmentBuilder(Buffer.from(html, 'utf8'), {
      name: `transcript-${padded}.html`,
    }),
    messageCount: messages.length,
  };
}

module.exports = {
  escapeHtml,
  formatDuration,
  hasMessageContentIntent,
  canGenerateTranscript,
  parseDiscordMarkdown,
  fetchAllMessages,
  generateTranscriptHtml,
  createTranscriptAttachment,
};
