const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { BRAND_COLOR, DEFAULT_PANEL_EMBED } = require('./ticketStore');

const STYLE_MAP = {
  primary: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
};

function resolveButtonStyle(style, fallback = ButtonStyle.Primary) {
  if (typeof style === 'number') return style;
  const key = String(style || '').trim().toLowerCase();
  return STYLE_MAP[key] || fallback;
}

function resolveColor(input, fallback = BRAND_COLOR) {
  if (input === null || input === undefined || input === '') return fallback;
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.max(0, Math.min(0xffffff, Math.floor(input)));
  }
  let str = String(input).trim();
  if (!str) return fallback;
  if (str.startsWith('#')) str = str.slice(1);
  else if (str.toLowerCase().startsWith('0x')) str = str.slice(2);
  if (/^[0-9a-fA-F]{3}$/.test(str)) {
    str = str
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(str)) return fallback;
  return parseInt(str, 16);
}

function formatHexColor(color, fallback = BRAND_COLOR) {
  const num = resolveColor(color, fallback);
  return `#${num.toString(16).padStart(6, '0')}`;
}

function parseEmoji(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // <a:name:1234567890> or <:name:1234567890>
  const customMatch = trimmed.match(/^<(a?):([a-zA-Z0-9_]{1,32}):(\d{16,22})>$/);
  if (customMatch) {
    return { animated: customMatch[1] === 'a', name: customMatch[2], id: customMatch[3] };
  }

  // a:name:1234567890 or name:1234567890
  const shortMatch = trimmed.match(/^(?:(a):)?([a-zA-Z0-9_]{1,32}):(\d{16,22})$/);
  if (shortMatch) {
    return { animated: shortMatch[1] === 'a', name: shortMatch[2], id: shortMatch[3] };
  }

  // Bare snowflake ID
  if (/^\d{16,22}$/.test(trimmed)) {
    return { id: trimmed };
  }

  // Reject plain ASCII words so invalid input never throws in discord.js
  if (/^[a-zA-Z0-9_\s-]+$/.test(trimmed)) return null;

  return trimmed;
}

function isValidUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeChannelSegment(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function formatChannelName(format, { number, user, categoryName }) {
  const padded = String(number || 1).padStart(4, '0');
  const username = sanitizeChannelSegment(user?.username || 'user') || 'user';
  const catSlug = sanitizeChannelSegment(categoryName || 'ticket') || 'ticket';
  const template = String(format || 'ticket-{number}').trim() || 'ticket-{number}';

  const replaced = template
    .replace(/\{number\}/gi, padded)
    .replace(/\{username\}/gi, username)
    .replace(/\{user\}/gi, username)
    .replace(/\{category\}/gi, catSlug);

  const cleaned = sanitizeChannelSegment(replaced);
  return (cleaned || `ticket-${padded}`).slice(0, 100);
}

function buildPanelEmbed(panel) {
  if (panel?.embedJson) {
    try {
      const parsed = JSON.parse(panel.embedJson);
      const embedData = parsed?.embeds?.[0] || parsed;
      return EmbedBuilder.from(embedData);
    } catch {
      // Fall back to structured embed if stored JSON is malformed
    }
  }

  const e = { ...DEFAULT_PANEL_EMBED, ...(panel?.embed || {}) };
  const embed = new EmbedBuilder().setColor(resolveColor(e.color, BRAND_COLOR));

  if (e.title) embed.setTitle(String(e.title).slice(0, 256));
  if (e.description) embed.setDescription(String(e.description).slice(0, 4096));
  if (e.authorName) {
    const author = { name: String(e.authorName).slice(0, 256) };
    if (isValidUrl(e.authorIcon)) author.iconURL = e.authorIcon.trim();
    embed.setAuthor(author);
  }
  if (e.footer) {
    const footer = { text: String(e.footer).slice(0, 2048) };
    if (isValidUrl(e.footerIcon)) footer.iconURL = e.footerIcon.trim();
    embed.setFooter(footer);
  }
  if (isValidUrl(e.thumbnail)) embed.setThumbnail(e.thumbnail.trim());
  if (isValidUrl(e.image)) embed.setImage(e.image.trim());
  if (Array.isArray(e.fields) && e.fields.length) {
    embed.addFields(
      e.fields.slice(0, 25).map((f) => ({
        name: String(f.name || '\u200b').slice(0, 256),
        value: String(f.value || '\u200b').slice(0, 1024),
        inline: Boolean(f.inline),
      }))
    );
  }
  if (e.timestamp) embed.setTimestamp();

  // Discord rejects completely empty embeds
  const json = embed.toJSON();
  if (!json.title && !json.description && (!json.fields || !json.fields.length) && !json.image) {
    embed.setDescription(DEFAULT_PANEL_EMBED.description);
  }

  return embed;
}

function getPanelCategories(panel, allCategories) {
  const enabledCategories = (allCategories || []).filter((c) => c.enabled !== false);
  const linkedIds = Array.isArray(panel?.categoryIds) ? panel.categoryIds : [];
  if (!linkedIds.length) return enabledCategories.slice(0, 25);

  const byId = new Map(enabledCategories.map((c) => [c.id, c]));
  const ordered = [];
  for (const id of linkedIds) {
    const cat = byId.get(id);
    if (cat) ordered.push(cat);
  }
  return ordered.slice(0, 25);
}

function buildPanelComponents(panel, allCategories) {
  const categories = getPanelCategories(panel, allCategories);
  if (!categories.length) return [];

  if (panel.mode === 'select') {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`rticket:open_select:${panel.id}`)
      .setPlaceholder(String(panel.selectPlaceholder || 'Select a ticket category...').slice(0, 150))
      .setMinValues(1)
      .setMaxValues(1);

    for (const cat of categories.slice(0, 25)) {
      const option = {
        label: String(cat.buttonLabel || cat.name).slice(0, 100),
        value: cat.id,
      };
      if (cat.description) option.description = String(cat.description).slice(0, 100);
      const emoji = parseEmoji(cat.emoji);
      if (emoji) {
        option.emoji = emoji;
      }
      menu.addOptions(option);
    }

    return [new ActionRowBuilder().addComponents(menu)];
  }

  // Buttons mode: up to 5 rows of 5 buttons (25 max)
  const rows = [];
  for (let i = 0; i < categories.length && rows.length < 5; i += 5) {
    const row = new ActionRowBuilder();
    for (const cat of categories.slice(i, i + 5)) {
      const btn = new ButtonBuilder()
        .setCustomId(`rticket:open:${panel.id}:${cat.id}`)
        .setLabel(String(cat.buttonLabel || cat.name).slice(0, 80))
        .setStyle(resolveButtonStyle(cat.buttonStyle || panel.buttonStyle, ButtonStyle.Primary));
      const emoji = parseEmoji(cat.emoji);
      if (emoji) {
        try {
          btn.setEmoji(emoji);
        } catch {
          // Skip invalid emoji gracefully
        }
      }
      row.addComponents(btn);
    }
    rows.push(row);
  }
  return rows;
}

function buildPanelPayload(panel, allCategories) {
  const embed = buildPanelEmbed(panel);
  const components = buildPanelComponents(panel, allCategories);
  return {
    content: panel?.content ? String(panel.content).slice(0, 2000) : null,
    embeds: [embed],
    components,
  };
}

function buildIntakeModal({ panelId, category, forUserId, prefilledSubject = null }) {
  const modal = new ModalBuilder()
    .setCustomId(`rticket:modal_form:${panelId || 'cmd'}:${category.id}:${forUserId || 'self'}`)
    .setTitle(String(category.name || 'Open Ticket').slice(0, 45));

  const questions = (category.questions || []).slice(0, 5);
  questions.forEach((q, idx) => {
    const input = new TextInputBuilder()
      .setCustomId(`q_${idx}`)
      .setLabel(String(q.label || `Question ${idx + 1}`).slice(0, 45))
      .setStyle(q.style === 'short' ? TextInputStyle.Short : TextInputStyle.Paragraph)
      .setRequired(q.required !== false)
      .setMaxLength(1024);

    if (q.placeholder) {
      input.setPlaceholder(String(q.placeholder).slice(0, 100));
    }
    if (idx === 0 && prefilledSubject) {
      input.setValue(String(prefilledSubject).slice(0, 1024));
    }

    modal.addComponents(new ActionRowBuilder().addComponents(input));
  });

  return modal;
}

module.exports = {
  resolveButtonStyle,
  resolveColor,
  formatHexColor,
  parseEmoji,
  isValidUrl,
  formatChannelName,
  buildPanelEmbed,
  getPanelCategories,
  buildPanelComponents,
  buildPanelPayload,
  buildIntakeModal,
};
