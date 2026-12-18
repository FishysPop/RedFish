const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
} = require('discord.js');
const store = require('./ticketStore');
const { buildPanelEmbed, formatHexColor } = require('./ticketPanels');

const THEME_COLOR = store.BRAND_COLOR; // #e66229
const DANGER_COLOR = 0xf23f43;

const BUTTON_STYLE_CYCLE = ['primary', 'secondary', 'success', 'danger'];

const CONTROL_LABELS = {
  claim: 'Claim / Unclaim',
  addUser: 'Add User',
  addStaff: 'Add Ad-Hoc Staff',
  removeUser: 'Remove User',
  priority: 'Priority Picker',
  rename: 'Rename Ticket',
  note: 'Internal Staff Note',
  summary: 'HTML Summary Export',
  close: 'Close Ticket',
};

function btn(customId, label, style = ButtonStyle.Secondary, disabled = false) {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(label)
    .setStyle(style)
    .setDisabled(disabled);
}

function truncated(value, max = 55) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return 'Not set';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function buildRoleSelect(customId, placeholder, maxValues = 10) {
  return new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .setMinValues(0)
      .setMaxValues(maxValues)
  );
}

function buildChannelSelect(customId, placeholder, channelTypes, maxValues = 1) {
  return new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .setChannelTypes(...channelTypes)
      .setMinValues(0)
      .setMaxValues(maxValues)
  );
}

// --- 1. Main Dashboard ---

async function buildSetupDashboard(guild) {
  const doc = await store.getGuildDoc(guild.id, { createIfMissing: true });
  const { config, categories, panels } = doc;

  const staffText = config.staffRoleIds.length
    ? config.staffRoleIds.map((id) => `<@&${id}>`).join(', ')
    : 'None configured';

  const openCatText = config.defaultCategoryChannelId ? `<#${config.defaultCategoryChannelId}>` : 'Server root';
  const closedCatText = config.closedCategoryChannelId ? `<#${config.closedCategoryChannelId}>` : 'None';
  const summaryText = config.summaryChannelId ? `<#${config.summaryChannelId}>` : 'Not set';
  const logText = config.logChannelId ? `<#${config.logChannelId}>` : 'Not set';

  const maxOpenText = config.maxOpenPerUser > 0 ? String(config.maxOpenPerUser) : 'Unlimited';
  const autoCloseText = config.autoCloseHours > 0 ? `${config.autoCloseHours}h` : 'OFF';
  const closeActionText = config.closeAction === 'delete' ? 'DELETE' : 'LOCK';

  const catSummary = categories.length
    ? categories
        .slice(0, 3)
        .map((c) => `\`${c.name}\``)
        .join(', ') + (categories.length > 3 ? `, +${categories.length - 3} more` : '')
    : 'None';

  const publishedPanels = panels.filter((p) => p.channelId && p.messageId).length;
  const panelSummary = panels.length
    ? `\`${panels.length} panel(s)\` • \`${publishedPanels} live\``
    : '`None created yet`';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('REDFISH TICKETS — CONFIGURATION DASHBOARD')
    .setDescription(
      [
        '**ACTIVE SERVER SETTINGS & TICKET CONTROLS**',
        `> **Status:** \`${doc.enabled ? 'ENABLED' : 'DISABLED'}\` • **Staff Roles:** ${staffText}`,
        `> **Ticket Categories:** Open: ${openCatText} • Closed: ${closedCatText}`,
        `> **Logging & Summaries:** Summaries: ${summaryText} • Audit Logs: ${logText}`,
        `> **Limits & Lifecycle:** Max Open: \`${maxOpenText}\` • Auto-Close: \`${autoCloseText}\` • On Close: \`${closeActionText}\``,
        `> **Member Options:** DM Summary: \`${config.dmSummary ? 'ON' : 'OFF'}\` • Feedback: \`${
          config.feedbackEnabled ? 'ON' : 'OFF'
        }\` • Opener Close: \`${config.allowOpenerClose ? 'ON' : 'OFF'}\``,
        `> **Categories:** \`${categories.length} configured\` (${catSummary})`,
        `> **Panels:** ${panelSummary}`,
        '',
        '-# Need a fast start? Click **Quick Setup** for instant defaults, then **Deploy Panel**.',
      ].join('\n')
    )
    .setFooter({ text: 'RedFish Tickets • 100% interaction-based (no message content intent required)' });

  const hasSetup = categories.length > 0 && panels.length > 0;

  const row1 = new ActionRowBuilder().addComponents(
    btn('rtsetup:nav:staff', 'Staff & Roles', ButtonStyle.Primary),
    btn('rtsetup:nav:channels', 'Channels & Logs', ButtonStyle.Primary),
    btn('rtsetup:nav:categories', 'Categories', ButtonStyle.Primary),
    btn('rtsetup:nav:panels', 'Panel Builder', ButtonStyle.Primary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    btn('rtsetup:nav:controls', 'Ticket Controls', ButtonStyle.Primary),
    btn('rtsetup:nav:limits', 'Limits & Options', ButtonStyle.Primary),
    btn('rtsetup:quick_setup', 'Quick Setup', ButtonStyle.Success, hasSetup)
  );

  const row3 = new ActionRowBuilder().addComponents(
    btn('rtsetup:nav:deploy', 'Deploy Panel', ButtonStyle.Success, !panels.length),
    btn('rtsetup:nav:home', 'Refresh', ButtonStyle.Secondary),
    btn('rtsetup:close', 'Close', ButtonStyle.Danger)
  );

  return { content: null, embeds: [embed], components: [row1, row2, row3] };
}

// --- 2. Staff & Roles ---

async function buildStaffView(guild) {
  const config = await store.getGuildConfig(guild.id);
  const staffText = config.staffRoleIds.length
    ? config.staffRoleIds.map((id) => `<@&${id}>`).join(', ')
    : 'None configured';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('STAFF & ROLES CONFIGURATION')
    .setDescription(
      [
        '**MANAGE GLOBAL TICKET STAFF ROLES**',
        `> **Staff Roles:** ${staffText}`,
        '> **Permissions:** Global staff can view, claim, manage, note, and close all tickets.',
        `> **Configured:** \`${config.staffRoleIds.length} role(s)\``,
        '',
        'Pick roles below to replace the global staff list (per-category roles can also be set under **Categories**).',
      ].join('\n')
    );

  const row1 = new ActionRowBuilder().addComponents(
    btn('rtsetup:staff:clear', 'Clear Staff Roles', ButtonStyle.Danger, !config.staffRoleIds.length),
    btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)
  );

  const selectRow = buildRoleSelect('rtsetup:select:staff', 'Select global ticket staff roles...', 10);
  return { content: null, embeds: [embed], components: [row1, selectRow] };
}

// --- 3. Channels, Categories & Logs ---

async function buildChannelsView(guild) {
  const config = await store.getGuildConfig(guild.id);
  const openCat = config.defaultCategoryChannelId ? `<#${config.defaultCategoryChannelId}>` : 'Server root';
  const closedCat = config.closedCategoryChannelId ? `<#${config.closedCategoryChannelId}>` : 'Not set';
  const summaryChan = config.summaryChannelId ? `<#${config.summaryChannelId}>` : 'Not set';
  const logChan = config.logChannelId ? `<#${config.logChannelId}>` : 'Not set';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('CHANNELS, ROUTING & AUDIT LOGS')
    .setDescription(
      [
        '**DEFAULT TICKET ROUTING & LOGGING CHANNELS**',
        `> **Default Open Category:** ${openCat}`,
        `> **Closed / Archive Category:** ${closedCat} *(used when On Close = LOCK)*`,
        `> **Summary Archive Channel:** ${summaryChan} *(receives HTML Ticket Summaries)*`,
        `> **Audit Log Channel:** ${logChan} *(receives open/claim/close/feedback logs)*`,
        '',
        'Select channels below. Use **Clear** buttons to remove any configured channel.',
      ].join('\n')
    );

  const row1 = new ActionRowBuilder().addComponents(
    btn('rtsetup:chan:clear_open', 'Clear Open Cat', ButtonStyle.Secondary, !config.defaultCategoryChannelId),
    btn('rtsetup:chan:clear_closed', 'Clear Closed Cat', ButtonStyle.Secondary, !config.closedCategoryChannelId),
    btn('rtsetup:chan:clear_summary', 'Clear Summaries', ButtonStyle.Secondary, !config.summaryChannelId),
    btn('rtsetup:chan:clear_logs', 'Clear Logs', ButtonStyle.Secondary, !config.logChannelId),
    btn('rtsetup:nav:home', 'Back', ButtonStyle.Secondary)
  );

  const selOpen = buildChannelSelect(
    'rtsetup:select:open_cat',
    'Select default Discord Category for open tickets...',
    [ChannelType.GuildCategory],
    1
  );
  const selClosed = buildChannelSelect(
    'rtsetup:select:closed_cat',
    'Select Discord Category for locked/archived tickets...',
    [ChannelType.GuildCategory],
    1
  );
  const selSummary = buildChannelSelect(
    'rtsetup:select:summary_chan',
    'Select channel for closed-ticket HTML summaries...',
    [ChannelType.GuildText, ChannelType.GuildAnnouncement],
    1
  );
  const selLogs = buildChannelSelect(
    'rtsetup:select:log_chan',
    'Select channel for live ticket audit logs...',
    [ChannelType.GuildText, ChannelType.GuildAnnouncement],
    1
  );

  return { content: null, embeds: [embed], components: [row1, selOpen, selClosed, selSummary, selLogs] };
}

// --- 4. Categories List & Category Editor ---

async function buildCategoriesView(guild) {
  const categories = await store.listCategories(guild.id);

  const lines = categories.length
    ? categories
        .slice(0, 12)
        .map((c) => {
          const status = c.enabled === false ? '`OFF`' : '`ON`';
          const chan = c.categoryChannelId ? `<#${c.categoryChannelId}>` : 'Default';
          const qCount = (c.questions || []).length;
          return `> ${status} ${c.emoji ? `${c.emoji} ` : ''}**${c.name}** — \`${c.namingFormat}\` • Cat: ${chan} • Qs: \`${qCount}\``;
        })
        .join('\n')
    : '> No categories configured yet. Click **Add Category** or **Load Defaults**.';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('TICKET CATEGORIES & INTAKE FORMS')
    .setDescription(
      [
        '**CONFIGURE TICKET TYPES, ROUTING, APPEARANCE & QUESTIONS**',
        lines,
        `> **Total:** \`${categories.length} / 25\``,
        '',
        'Select a category below to customize its routing, welcome embed, emoji, limits, or intake questions.',
      ].join('\n')
    );

  const row1 = new ActionRowBuilder().addComponents(
    btn('rtsetup:cat:add', 'Add Category', ButtonStyle.Success, categories.length >= 25),
    btn('rtsetup:cat:defaults', 'Load Defaults', ButtonStyle.Secondary, categories.length >= 3),
    btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)
  );

  const components = [row1];
  if (categories.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId('rtsetup:select:cat_edit')
      .setPlaceholder('Select a category to edit...')
      .setMinValues(1)
      .setMaxValues(1);
    for (const c of categories.slice(0, 25)) {
      const opt = { label: String(c.name).slice(0, 100), value: c.id };
      if (c.description) opt.description = String(c.description).slice(0, 100);
      menu.addOptions(opt);
    }
    components.push(new ActionRowBuilder().addComponents(menu));
  }

  return { content: null, embeds: [embed], components };
}

async function buildCategoryEditor(guild, categoryId) {
  const cat = await store.getCategory(guild.id, categoryId);
  if (!cat) return buildCategoriesView(guild);

  const statusText = cat.enabled === false ? 'DISABLED' : 'ENABLED';
  const openChan = cat.categoryChannelId ? `<#${cat.categoryChannelId}>` : 'Guild Default';
  const rolesText = (cat.supportRoleIds || []).length
    ? cat.supportRoleIds.map((id) => `<@&${id}>`).join(', ')
    : 'Global Staff';
  const maxOpenText = cat.maxOpenPerUser != null ? String(cat.maxOpenPerUser) : 'Guild Default';
  const autoCloseText = cat.autoCloseHours != null ? `${cat.autoCloseHours}h` : 'Guild Default';

  const embed = new EmbedBuilder()
    .setColor(cat.color != null ? cat.color : THEME_COLOR)
    .setTitle(`CATEGORY: ${cat.name.toUpperCase()}`)
    .setDescription(
      [
        '**ROUTING, APPEARANCE, WELCOME CARD & INTAKE FORM**',
        `> **Status:** \`${statusText}\` • **Naming:** \`${cat.namingFormat}\``,
        `> **Description:** ${cat.description || 'None'}`,
        `> **Emoji / Label / Style:** ${cat.emoji || 'None'} • \`${cat.buttonLabel || cat.name}\` • \`${String(
          cat.buttonStyle || 'primary'
        ).toUpperCase()}\``,
        `> **Accent Color:** \`${formatHexColor(cat.color)}\` • **Ping Staff:** \`${
          cat.pingStaff !== false ? 'ON' : 'OFF'
        }\``,
        `> **Welcome Title:** ${truncated(cat.welcomeTitle, 45)}`,
        `> **Welcome Message:** ${truncated(cat.welcomeMessage, 60)}`,
        `> **Open Category:** ${openChan} • **Support Roles:** ${rolesText}`,
        `> **Overrides:** Max Open: \`${maxOpenText}\` • Auto-Close: \`${autoCloseText}\` • Priority: \`${String(
          cat.defaultPriority || 'normal'
        ).toUpperCase()}\``,
        `> **Intake Questions:** \`${(cat.questions || []).length} / 5 configured\``,
      ].join('\n')
    );

  const row1 = new ActionRowBuilder().addComponents(
    btn(
      `rtsetup:cat:toggle:${cat.id}`,
      `Status: ${statusText}`,
      cat.enabled === false ? ButtonStyle.Secondary : ButtonStyle.Success
    ),
    btn(`rtsetup:cat:edit_basic:${cat.id}`, 'Name & Format', ButtonStyle.Primary),
    btn(`rtsetup:cat:edit_look:${cat.id}`, 'Appearance & Welcome', ButtonStyle.Primary),
    btn(`rtsetup:cat:edit_questions:${cat.id}`, 'Intake Questions', ButtonStyle.Primary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    btn(`rtsetup:cat:toggle_ping:${cat.id}`, `Ping Staff: ${cat.pingStaff !== false ? 'ON' : 'OFF'}`, ButtonStyle.Secondary),
    btn(`rtsetup:cat:edit_overrides:${cat.id}`, 'Limits & Priority', ButtonStyle.Secondary),
    btn(`rtsetup:cat:clear_roles:${cat.id}`, 'Clear Roles', ButtonStyle.Secondary, !(cat.supportRoleIds || []).length),
    btn(`rtsetup:cat:delete_prompt:${cat.id}`, 'Delete', ButtonStyle.Danger),
    btn('rtsetup:nav:categories', 'Back', ButtonStyle.Secondary)
  );

  const selParent = buildChannelSelect(
    `rtsetup:select:cat_parent:${cat.id}`,
    'Select parent Discord Category for this ticket type...',
    [ChannelType.GuildCategory],
    1
  );

  const selRoles = buildRoleSelect(
    `rtsetup:select:cat_roles:${cat.id}`,
    'Select dedicated support roles for this category...',
    10
  );

  return { content: null, embeds: [embed], components: [row1, row2, selParent, selRoles] };
}

function buildCategoryDeleteConfirm(category) {
  return {
    content: null,
    embeds: [
      new EmbedBuilder()
        .setColor(DANGER_COLOR)
        .setTitle('DELETE CATEGORY')
        .setDescription(
          `Are you sure you want to delete **${category.name}**?\nExisting ticket channels are not affected, but this category will be removed from all panels.`
        ),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        btn(`rtsetup:cat:delete_confirm:${category.id}`, 'Confirm Delete', ButtonStyle.Danger),
        btn(`rtsetup:cat:view:${category.id}`, 'Cancel', ButtonStyle.Secondary)
      ),
    ],
  };
}

// --- 5. Multi-Panel Builder & Dual-Embed Live Preview ---

async function buildPanelBuilder(guild, selectedPanelId = null) {
  const panels = await store.listPanels(guild.id);
  const categories = await store.listCategories(guild.id);

  if (!panels.length) {
    return {
      content: null,
      embeds: [
        new EmbedBuilder()
          .setColor(THEME_COLOR)
          .setTitle('PANEL BUILDER & APPEARANCE')
          .setDescription(
            [
              '**CREATE & CUSTOMIZE MULTIPLE TICKET PANELS**',
              '> **Panels:** `None created yet`',
              '',
              'Click **Create Panel** to build a new ticket panel, or run **Quick Setup** for instant defaults.',
            ].join('\n')
          ),
      ],
      components: [
        new ActionRowBuilder().addComponents(
          btn('rtsetup:quick_setup', 'Quick Setup', ButtonStyle.Success),
          btn('rtsetup:panel:create', 'Create Panel', ButtonStyle.Primary),
          btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)
        ),
      ],
    };
  }

  const panel = panels.find((p) => p.id === selectedPanelId) || panels[0];
  const linkedCount = (panel.categoryIds || []).length;
  const activeCount = linkedCount
    ? categories.filter((c) => c.enabled !== false && panel.categoryIds.includes(c.id)).length
    : categories.filter((c) => c.enabled !== false).length;

  const modeText = panel.mode === 'buttons' ? 'BUTTONS' : 'DROPDOWN';
  const styleText = String(panel.buttonStyle || 'primary').toUpperCase();
  const pubText = panel.channelId ? `<#${panel.channelId}>` : 'Not published yet';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle(`PANEL BUILDER — ${panel.name.toUpperCase()}`)
    .setDescription(
      [
        '**MULTI-PANEL VISUALS, MODE, CATEGORY LINKING & DEPLOYMENT**',
        `> **Active Panel:** **${panel.name}** (\`${panels.length} total\`)`,
        `> **Published In:** ${pubText}`,
        `> **Selector Mode:** \`${modeText}\` • **Default Button Style:** \`${styleText}\``,
        `> **Dropdown Placeholder:** ${truncated(panel.selectPlaceholder, 50)}`,
        `> **Linked Categories:** \`${activeCount} active\` ${linkedCount ? '(custom subset)' : '(all enabled)'}`,
        `> **Embed Color:** \`${formatHexColor(panel.embed?.color)}\` • **Custom JSON:** \`${
          panel.embedJson ? 'ACTIVE' : 'OFF'
        }\``,
        '',
        'Edit appearance, link specific categories, preview live, or pick a channel below to deploy/update.',
      ].join('\n')
    );

  const components = [];

  // Multi-panel switcher dropdown (fixes KLORD single-panel GUI limitation!)
  if (panels.length > 1) {
    const switcher = new StringSelectMenuBuilder()
      .setCustomId('rtsetup:select:panel_switch')
      .setPlaceholder('Switch active panel to edit...')
      .setMinValues(1)
      .setMaxValues(1);
    for (const p of panels.slice(0, 25)) {
      switcher.addOptions({
        label: String(p.name).slice(0, 100),
        value: p.id,
        default: p.id === panel.id,
        description: p.channelId ? 'Published' : 'Draft',
      });
    }
    components.push(new ActionRowBuilder().addComponents(switcher));
  }

  components.push(
    new ActionRowBuilder().addComponents(
      btn(`rtsetup:panel:embed_editor:${panel.id}`, 'Embed Studio (Live Preview)', ButtonStyle.Primary),
      btn(`rtsetup:panel:link_cats:${panel.id}`, 'Link Categories', ButtonStyle.Primary),
      btn(`rtsetup:panel:toggle_mode:${panel.id}`, `Mode: ${modeText}`, ButtonStyle.Secondary),
      btn(`rtsetup:panel:cycle_style:${panel.id}`, `Style: ${styleText}`, ButtonStyle.Secondary)
    )
  );

  components.push(
    new ActionRowBuilder().addComponents(
      btn(`rtsetup:panel:rename:${panel.id}`, 'Rename / Placeholder', ButtonStyle.Secondary),
      btn(`rtsetup:panel:header:${panel.id}`, 'Header Text', ButtonStyle.Secondary),
      btn(`rtsetup:panel:preview:${panel.id}`, 'Preview Panel', ButtonStyle.Secondary),
      btn('rtsetup:panel:create', 'New Panel', ButtonStyle.Success, panels.length >= 25)
    )
  );

  components.push(
    new ActionRowBuilder().addComponents(
      btn(`rtsetup:panel:delete_prompt:${panel.id}`, 'Delete Panel', ButtonStyle.Danger),
      btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)
    )
  );

  components.push(
    buildChannelSelect(
      `rtsetup:select:panel_deploy:${panel.id}`,
      `Deploy "${panel.name}" to a channel...`,
      [ChannelType.GuildText, ChannelType.GuildAnnouncement],
      1
    )
  );

  return { content: null, embeds: [embed], components };
}

async function buildEmbedEditor(guild, panelId) {
  const panel = await store.getPanel(guild.id, panelId);
  if (!panel) return buildPanelBuilder(guild);

  const e = panel.embed || {};
  const settingsEmbed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle(`EMBED STUDIO — ${panel.name.toUpperCase()}`)
    .setDescription(
      [
        '**LIVE DUAL-EMBED PREVIEW (BELOW)**',
        `> **Title:** ${truncated(e.title, 45)}`,
        `> **Description:** ${truncated(e.description, 50)}`,
        `> **Color:** \`${formatHexColor(e.color)}\` • **Timestamp:** \`${e.timestamp ? 'ON' : 'OFF'}\``,
        `> **Author:** ${truncated(e.authorName, 35)} • **Footer:** ${truncated(e.footer, 35)}`,
        `> **Banner:** \`${e.image ? 'SET' : 'NONE'}\` • **Thumbnail:** \`${e.thumbnail ? 'SET' : 'NONE'}\``,
        `> **Fields:** \`${(e.fields || []).length} / 25\` • **Raw JSON:** \`${panel.embedJson ? 'ACTIVE' : 'OFF'}\``,
      ].join('\n')
    );

  const row1 = new ActionRowBuilder().addComponents(
    btn(`rtsetup:embed:text:${panel.id}`, 'Title, Desc & Color', ButtonStyle.Primary),
    btn(`rtsetup:embed:author_footer:${panel.id}`, 'Author & Footer', ButtonStyle.Secondary),
    btn(`rtsetup:embed:media:${panel.id}`, 'Banner & Thumbnail', ButtonStyle.Secondary),
    btn(`rtsetup:embed:fields:${panel.id}`, 'Fields', ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    btn(
      `rtsetup:embed:timestamp:${panel.id}`,
      `Timestamp: ${e.timestamp ? 'ON' : 'OFF'}`,
      e.timestamp ? ButtonStyle.Primary : ButtonStyle.Secondary
    ),
    btn(`rtsetup:embed:json:${panel.id}`, panel.embedJson ? 'Clear Raw JSON' : 'Import Embed JSON', ButtonStyle.Secondary),
    btn(`rtsetup:embed:reset:${panel.id}`, 'Reset Visuals', ButtonStyle.Danger),
    btn(`rtsetup:panel:view:${panel.id}`, 'Back to Panel', ButtonStyle.Secondary)
  );

  return {
    content: null,
    embeds: [settingsEmbed, buildPanelEmbed(panel)],
    components: [row1, row2],
  };
}

async function buildEmbedFieldsEditor(guild, panelId) {
  const panel = await store.getPanel(guild.id, panelId);
  if (!panel) return buildPanelBuilder(guild);

  const fields = Array.isArray(panel.embed?.fields) ? panel.embed.fields : [];
  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle(`EMBED FIELDS — ${panel.name.toUpperCase()}`)
    .setDescription(
      fields.length
        ? `**${fields.length} field(s) configured.** Select a field below to remove it, or click **Add Field**.`
        : 'No embed fields configured yet. Click **Add Field** to add a structured block.'
    );

  fields.slice(0, 25).forEach((f, idx) => {
    embed.addFields({
      name: `${idx + 1}. ${truncated(f.name, 40)}`,
      value: truncated(f.value, 80),
      inline: Boolean(f.inline),
    });
  });

  const components = [];
  if (fields.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`rtsetup:select:field_remove:${panel.id}`)
      .setPlaceholder('Select a field to remove...')
      .setMinValues(1)
      .setMaxValues(1);
    fields.slice(0, 25).forEach((f, idx) => {
      menu.addOptions({ label: truncated(f.name || `Field ${idx + 1}`, 100), value: String(idx) });
    });
    components.push(new ActionRowBuilder().addComponents(menu));
  }

  components.push(
    new ActionRowBuilder().addComponents(
      btn(`rtsetup:embed:field_add:${panel.id}`, 'Add Field', ButtonStyle.Success, fields.length >= 25),
      btn(`rtsetup:embed:field_clear:${panel.id}`, 'Clear All', ButtonStyle.Danger, !fields.length),
      btn(`rtsetup:panel:embed_editor:${panel.id}`, 'Back to Embed Studio', ButtonStyle.Secondary)
    )
  );

  return { content: null, embeds: [embed], components };
}

async function buildPanelCategoriesView(guild, panelId) {
  const panel = await store.getPanel(guild.id, panelId);
  if (!panel) return buildPanelBuilder(guild);
  const allCategories = await store.listCategories(guild.id);
  const linked = panel.categoryIds || [];

  const listText = allCategories.length
    ? allCategories
        .map((c) => {
          const isLinked = !linked.length || linked.includes(c.id);
          return `> ${isLinked ? '`SHOWN`' : '`HIDDEN`'} — **${c.name}**`;
        })
        .join('\n')
    : '> No categories exist yet.';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle(`LINK CATEGORIES — ${panel.name.toUpperCase()}`)
    .setDescription(
      [
        '**SELECT WHICH CATEGORIES APPEAR ON THIS PANEL**',
        listText,
        '',
        '-# Tip: Leaving no categories explicitly selected automatically displays all enabled categories.',
      ].join('\n')
    );

  const components = [];
  if (allCategories.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`rtsetup:select:panel_cats:${panel.id}`)
      .setPlaceholder('Choose categories for this panel...')
      .setMinValues(0)
      .setMaxValues(Math.min(allCategories.length, 25));
    for (const c of allCategories.slice(0, 25)) {
      menu.addOptions({
        label: String(c.name).slice(0, 100),
        value: c.id,
        default: linked.includes(c.id),
        description: c.description ? String(c.description).slice(0, 100) : undefined,
      });
    }
    components.push(new ActionRowBuilder().addComponents(menu));
  }

  components.push(
    new ActionRowBuilder().addComponents(
      btn(`rtsetup:panel:view:${panel.id}`, 'Back to Panel', ButtonStyle.Secondary)
    )
  );

  return { content: null, embeds: [embed], components };
}

function buildPanelDeleteConfirm(panel) {
  return {
    content: null,
    embeds: [
      new EmbedBuilder()
        .setColor(DANGER_COLOR)
        .setTitle('DELETE PANEL')
        .setDescription(
          `Delete panel **${panel.name}**? The published Discord message is not automatically deleted.`
        ),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        btn(`rtsetup:panel:delete_confirm:${panel.id}`, 'Confirm Delete', ButtonStyle.Danger),
        btn(`rtsetup:panel:view:${panel.id}`, 'Cancel', ButtonStyle.Secondary)
      ),
    ],
  };
}

async function buildDeployQuickView(guild) {
  const panels = await store.listPanels(guild.id);
  if (!panels.length) return buildPanelBuilder(guild);
  const panel = panels[0];

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('DEPLOY TICKET PANEL')
    .setDescription(
      [
        `**DEPLOY "${panel.name.toUpperCase()}"**`,
        '> Pick a text or announcement channel below to publish (or update) this panel immediately.',
        panels.length > 1
          ? `-# You have ${panels.length} panels — switch panels inside **Panel Builder** to deploy another one.`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    );

  return {
    content: null,
    embeds: [embed],
    components: [
      buildChannelSelect(
        `rtsetup:select:panel_deploy:${panel.id}`,
        'Select channel to deploy panel...',
        [ChannelType.GuildText, ChannelType.GuildAnnouncement],
        1
      ),
      new ActionRowBuilder().addComponents(btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)),
    ],
  };
}

// --- 6. In-Ticket Controls Editor (NEW in GUI — improves on KLORD!) ---

async function buildControlsView(guild) {
  const config = await store.getGuildConfig(guild.id);
  const controls = store.normalizeControls(config.controls);

  const lines = store.CONTROL_KEYS.map((key) => {
    const c = controls[key];
    return `> ${c.enabled ? '`ON `' : '`OFF`'} — **${CONTROL_LABELS[key]}**: ${c.emoji ? `${c.emoji} ` : ''}\`${
      c.label
    }\` (${String(c.style).toUpperCase()})`;
  });

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('IN-TICKET CONTROLS & QUICK ACTIONS')
    .setDescription(
      [
        '**CUSTOMIZE BUTTONS SHOWN INSIDE OPEN TICKETS**',
        ...lines,
        `> ${config.inlineUserSelect ? '`ON `' : '`OFF`'} — **Inline Quick-Add User Dropdown** *(Nexis-style 2-click member add)*`,
        '',
        'Use the dropdowns below to toggle buttons ON/OFF or customize a button’s label, emoji, and color.',
      ].join('\n')
    );

  const toggleMenu = new StringSelectMenuBuilder()
    .setCustomId('rtsetup:select:ctrl_toggle')
    .setPlaceholder('Toggle a control button ON / OFF...')
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      store.CONTROL_KEYS.map((key) => ({
        label: `${controls[key].enabled ? 'Disable' : 'Enable'} ${CONTROL_LABELS[key]}`,
        value: key,
        description: `Currently: ${controls[key].enabled ? 'ENABLED' : 'DISABLED'} (${controls[key].label})`,
      }))
    );

  const editMenu = new StringSelectMenuBuilder()
    .setCustomId('rtsetup:select:ctrl_edit')
    .setPlaceholder('Customize a button label, emoji, or style...')
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      store.CONTROL_KEYS.map((key) => ({
        label: `Edit ${CONTROL_LABELS[key]}`,
        value: key,
        description: `Label: ${controls[key].label} • Style: ${controls[key].style}`,
      }))
    );

  const row3 = new ActionRowBuilder().addComponents(
    btn(
      'rtsetup:ctrl:toggle_inline_user',
      `Inline User Picker: ${config.inlineUserSelect ? 'ON' : 'OFF'}`,
      config.inlineUserSelect ? ButtonStyle.Primary : ButtonStyle.Secondary
    ),
    btn('rtsetup:ctrl:reset', 'Reset Defaults', ButtonStyle.Danger),
    btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)
  );

  return {
    content: null,
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(toggleMenu),
      new ActionRowBuilder().addComponents(editMenu),
      row3,
    ],
  };
}

// --- 7. Limits, Permissions & Automation ---

async function buildLimitsView(guild) {
  const config = await store.getGuildConfig(guild.id);
  const maxOpenText = config.maxOpenPerUser > 0 ? `${config.maxOpenPerUser} per user` : 'Unlimited';
  const autoCloseText = config.autoCloseHours > 0 ? `${config.autoCloseHours} hours` : 'DISABLED';

  const embed = new EmbedBuilder()
    .setColor(THEME_COLOR)
    .setTitle('LIMITS, PERMISSIONS & AUTOMATION')
    .setDescription(
      [
        '**CAPACITY, SECURITY, CLOSING & FEEDBACK SETTINGS**',
        `> **Max Open Tickets:** \`${maxOpenText}\``,
        `> **Inactivity Auto-Close:** \`${autoCloseText}\``,
        `> **On Close Action:** \`${config.closeAction === 'delete' ? 'DELETE CHANNEL' : 'LOCK & ARCHIVE'}\``,
        `> **Allow Opener to Close:** \`${config.allowOpenerClose ? 'ENABLED' : 'STAFF ONLY'}\``,
        `> **Claim Takeover Protection:** \`${config.claimProtection ? 'ENABLED' : 'OFF'}\``,
        `> **DM Summary on Close:** \`${config.dmSummary ? 'ENABLED' : 'DISABLED'}\``,
        `> **CSAT Feedback Rating (1–5★):** \`${config.feedbackEnabled ? 'ENABLED' : 'DISABLED'}\``,
      ].join('\n')
    );

  const row1 = new ActionRowBuilder().addComponents(
    btn('rtsetup:limits:modal', 'Edit Max Open & Auto-Close', ButtonStyle.Primary),
    btn(
      'rtsetup:limits:close_action',
      `On Close: ${config.closeAction === 'delete' ? 'DELETE' : 'LOCK'}`,
      ButtonStyle.Primary
    ),
    btn(
      'rtsetup:limits:opener_close',
      `Opener Close: ${config.allowOpenerClose ? 'ON' : 'OFF'}`,
      config.allowOpenerClose ? ButtonStyle.Primary : ButtonStyle.Secondary
    )
  );

  const row2 = new ActionRowBuilder().addComponents(
    btn(
      'rtsetup:limits:claim_protect',
      `Claim Lock: ${config.claimProtection ? 'ON' : 'OFF'}`,
      config.claimProtection ? ButtonStyle.Primary : ButtonStyle.Secondary
    ),
    btn(
      'rtsetup:limits:dm_summary',
      `DM Summary: ${config.dmSummary ? 'ON' : 'OFF'}`,
      config.dmSummary ? ButtonStyle.Primary : ButtonStyle.Secondary
    ),
    btn(
      'rtsetup:limits:feedback',
      `Feedback: ${config.feedbackEnabled ? 'ON' : 'OFF'}`,
      config.feedbackEnabled ? ButtonStyle.Primary : ButtonStyle.Secondary
    ),
    btn('rtsetup:nav:home', 'Back to Dashboard', ButtonStyle.Secondary)
  );

  return { content: null, embeds: [embed], components: [row1, row2] };
}

module.exports = {
  THEME_COLOR,
  DANGER_COLOR,
  BUTTON_STYLE_CYCLE,
  CONTROL_LABELS,
  buildSetupDashboard,
  buildStaffView,
  buildChannelsView,
  buildCategoriesView,
  buildCategoryEditor,
  buildCategoryDeleteConfirm,
  buildPanelBuilder,
  buildEmbedEditor,
  buildEmbedFieldsEditor,
  buildPanelCategoriesView,
  buildPanelDeleteConfirm,
  buildDeployQuickView,
  buildControlsView,
  buildLimitsView,
};
