const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  UserSelectMenuBuilder,
  ChannelType,
  PermissionsBitField,
} = require('discord.js');
const store = require('./ticketStore');
const {
  resolveButtonStyle,
  resolveColor,
  parseEmoji,
  formatChannelName,
  buildPanelPayload,
} = require('./ticketPanels');
const { createSummaryAttachment, formatDuration } = require('./ticketSummary');

const COLORS = {
  brand: store.BRAND_COLOR, // #e66229
  blurple: 0x5865f2,
  green: 0x23a55a,
  amber: 0xf0b232,
  red: 0xf23f43,
  dark: 0x2b2d31,
  muted: 0x949ba4,
};

const PRIORITY_META = {
  low: { label: 'Low', emoji: '🟢', color: COLORS.green },
  normal: { label: 'Normal', emoji: '🔵', color: COLORS.blurple },
  high: { label: 'High', emoji: '🟠', color: COLORS.amber },
  urgent: { label: 'Urgent', emoji: '🔴', color: COLORS.red },
};

// --- Permissions ---

function isTicketAdmin(member) {
  if (!member) return false;
  if (process.env.OWNER_ID && member.id === process.env.OWNER_ID) return true;
  const perms = member.permissions;
  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionsBitField.Flags.Administrator) ||
    perms.has(PermissionsBitField.Flags.ManageGuild)
  );
}

function getAllowedStaffRoleIds(config, category) {
  return [
    ...new Set([
      ...((config && config.staffRoleIds) || []),
      ...((category && category.supportRoleIds) || []),
    ]),
  ];
}

function isStaffFor(member, config, category = null) {
  if (!member) return false;
  if (isTicketAdmin(member)) return true;
  const roleIds = getAllowedStaffRoleIds(config, category);
  if (!roleIds.length || !member.roles?.cache) return false;
  return roleIds.some((id) => member.roles.cache.has(id));
}

function canManageTicket(member, ticket, config, category = null) {
  if (!member || !ticket) return false;
  if (isStaffFor(member, config, category)) return true;
  return Array.isArray(ticket.staffIds) && ticket.staffIds.includes(member.id);
}

function canCloseTicket(member, ticket, config, category = null) {
  if (!member || !ticket) return false;
  if (canManageTicket(member, ticket, config, category)) return true;
  if (config?.allowOpenerClose !== false && ticket.openerId === member.id) return true;
  return false;
}

// --- Audit Logging ---

async function sendAuditLog(guild, config, embed) {
  if (!guild || !config?.logChannelId) return null;
  try {
    const channel = await guild.channels.fetch(config.logChannelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return null;
    return await channel.send({ embeds: [embed] }).catch(() => null);
  } catch {
    return null;
  }
}

// --- Live Panel Publishing & In-Place Refresh (Zero ReadMessageHistory required) ---

async function publishPanel(guild, panelIdOrName, targetChannel) {
  const panel = await store.getPanel(guild.id, panelIdOrName);
  if (!panel) throw new Error('Panel not found.');
  const categories = await store.listCategories(guild.id);
  const payload = buildPanelPayload(panel, categories);

  // If already published in the same channel, edit in-place directly via PATCH (no messages.fetch GET)
  if (panel.channelId === targetChannel.id && panel.messageId) {
    try {
      const edited = await targetChannel.messages.edit(panel.messageId, payload);
      return { panel, message: edited, updated: true };
    } catch {
      // Message was deleted or inaccessible — publish fresh below
    }
  }

  const sent = await targetChannel.send(payload);
  const updatedPanel = await store.updatePanel(guild.id, panel.id, {
    channelId: targetChannel.id,
    messageId: sent.id,
  });
  return { panel: updatedPanel, message: sent, updated: false };
}

async function refreshPanel(guild, panelIdOrName) {
  const panel = await store.getPanel(guild.id, panelIdOrName);
  if (!panel || !panel.channelId || !panel.messageId) return false;
  try {
    const channel = await guild.channels.fetch(panel.channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return false;
    const categories = await store.listCategories(guild.id);
    const payload = buildPanelPayload(panel, categories);
    // Uses direct PATCH via channel.messages.edit — works without ReadMessageHistory!
    await channel.messages.edit(panel.messageId, payload);
    return true;
  } catch {
    return false;
  }
}

async function refreshPanelsForCategory(guild, categoryId) {
  const panels = await store.listPanels(guild.id);
  const relevant = panels.filter(
    (p) =>
      p.channelId &&
      p.messageId &&
      (!p.categoryIds?.length || p.categoryIds.includes(categoryId))
  );
  await Promise.all(relevant.map((p) => refreshPanel(guild, p.id).catch(() => false)));
}

// --- Quick Setup (1-command or 1-click instant professional setup) ---

async function runQuickSetup(guild, { channel = null, staffRole = null, openCategory = null, mode = 'select', botUserId = null } = {}) {
  const me = guild.members.me;
  const createdResources = { role: null, category: null, categories: [], panel: null, published: null };

  const currentDoc = await store.getGuildDoc(guild.id, { createIfMissing: true });
  const configPatch = {};

  // 1. Resolve or auto-create Staff Role
  let resolvedRoleId = staffRole?.id || currentDoc.config.staffRoleIds[0] || null;
  if (!resolvedRoleId) {
    const existingRole = guild.roles.cache.find((r) => r.name.toLowerCase() === 'ticket staff');
    if (existingRole) {
      resolvedRoleId = existingRole.id;
    } else if (me?.permissions?.has(PermissionsBitField.Flags.ManageRoles)) {
      const createdRole = await guild.roles
        .create({ name: 'Ticket Staff', reason: 'RedFish Tickets Quick Setup' })
        .catch(() => null);
      if (createdRole) {
        resolvedRoleId = createdRole.id;
        createdResources.role = createdRole;
      }
    }
  }
  if (resolvedRoleId) {
    configPatch.staffRoleIds = [...new Set([...currentDoc.config.staffRoleIds, resolvedRoleId])];
  }

  // 2. Resolve or auto-create Default Open Category
  let resolvedOpenCatId = openCategory?.id || currentDoc.config.defaultCategoryChannelId || null;
  if (!resolvedOpenCatId) {
    const existingCat = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === 'tickets'
    );
    if (existingCat) {
      resolvedOpenCatId = existingCat.id;
    } else if (me?.permissions?.has(PermissionsBitField.Flags.ManageChannels)) {
      const overwrites = [
        { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
      ];
      if (botUserId || me?.id) {
        overwrites.push({
          id: botUserId || me.id,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ManageChannels,
            PermissionsBitField.Flags.EmbedLinks,
            PermissionsBitField.Flags.AttachFiles,
          ],
        });
      }
      if (resolvedRoleId) {
        overwrites.push({
          id: resolvedRoleId,
          allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages],
        });
      }
      const createdCat = await guild.channels
        .create({
          name: 'Tickets',
          type: ChannelType.GuildCategory,
          permissionOverwrites: overwrites,
          reason: 'RedFish Tickets Quick Setup',
        })
        .catch(() => null);
      if (createdCat) {
        resolvedOpenCatId = createdCat.id;
        createdResources.category = createdCat;
      }
    }
  }
  if (resolvedOpenCatId) {
    configPatch.defaultCategoryChannelId = resolvedOpenCatId;
  }

  if (Object.keys(configPatch).length) {
    await store.updateGuildConfig(guild.id, configPatch);
  }

  // 3. Seed 3 professional default categories if none exist yet
  let categories = await store.listCategories(guild.id);
  if (!categories.length) {
    for (const def of store.DEFAULT_CATEGORIES) {
      const cat = await store.createCategory(guild.id, {
        ...def,
        categoryChannelId: resolvedOpenCatId,
        autoLink: false,
      });
      createdResources.categories.push(cat);
    }
    categories = await store.listCategories(guild.id);
  }

  // 4. Create default Support Panel if none exists yet
  let panels = await store.listPanels(guild.id);
  let panel = panels[0] || null;
  if (!panel) {
    panel = await store.createPanel(guild.id, {
      name: 'Support Panel',
      mode: mode === 'buttons' ? 'buttons' : 'select',
      buttonStyle: 'primary',
      selectPlaceholder: 'Select a support category to open a ticket...',
      embed: { ...store.DEFAULT_PANEL_EMBED },
      categoryIds: categories.filter((c) => c.enabled !== false).map((c) => c.id),
    });
    createdResources.panel = panel;
  }

  // 5. Publish immediately if a channel was provided
  if (channel && panel) {
    createdResources.published = await publishPanel(guild, panel.id, channel);
  }

  return createdResources;
}

// --- Welcome Card & Customizable Control Buttons ---

function buildWelcomeEmbed(ticket, category) {
  const padded = String(ticket.number || 0).padStart(4, '0');
  const prio = PRIORITY_META[ticket.priority] || PRIORITY_META.normal;
  const accent = category?.color != null ? resolveColor(category.color, COLORS.brand) : prio.color;

  const title = category?.welcomeTitle
    ? `${category.welcomeTitle} • #${padded}`
    : `${ticket.categoryName || 'Support'} Ticket • #${padded}`;

  const intro =
    category?.welcomeMessage ||
    'Thank you for opening a ticket! Please describe your request below and a staff member will assist you shortly.';

  const statusLabel =
    ticket.status === 'locked'
      ? '🔒 Locked'
      : ticket.status === 'closed'
      ? '📁 Closed'
      : '🟢 Open';

  const summaryLines = [
    intro,
    '',
    '**TICKET DETAILS**',
    `> **Opened By:** <@${ticket.openerId}>`,
    `> **Category:** \`${ticket.categoryName || 'Support'}\` • **Status:** ${statusLabel}`,
    `> **Priority:** ${prio.emoji} \`${prio.label.toUpperCase()}\` • **Claimed By:** ${
      ticket.claimedBy ? `<@${ticket.claimedBy}>` : '`Unclaimed`'
    }`,
    `> **Opened:** <t:${Math.floor((ticket.createdAt || Date.now()) / 1000)}:R>`,
  ];

  if (ticket.subject) {
    summaryLines.push(`> **Subject:** ${ticket.subject}`);
  }

  const extraParticipants = (ticket.participants || []).filter((id) => id !== ticket.openerId);
  if (extraParticipants.length) {
    summaryLines.push(`> **Participants:** ${extraParticipants.map((id) => `<@${id}>`).join(', ')}`);
  }
  if ((ticket.staffIds || []).length) {
    summaryLines.push(`> **Added Staff:** ${ticket.staffIds.map((id) => `<@${id}>`).join(', ')}`);
  }

  const embed = new EmbedBuilder()
    .setColor(accent)
    .setTitle(title.slice(0, 256))
    .setDescription(summaryLines.join('\n').slice(0, 4096))
    .setFooter({ text: `Ticket #${padded} • RedFish Support` })
    .setTimestamp(ticket.createdAt || Date.now());

  if (Array.isArray(ticket.answers) && ticket.answers.length) {
    embed.addFields(
      ticket.answers.slice(0, 5).map((qa) => ({
        name: String(qa.question || 'Response').slice(0, 256),
        value: String(qa.answer || '—').slice(0, 1024),
        inline: false,
      }))
    );
  }

  return embed;
}

function buildTicketControlRows(ticket, config) {
  const controls = store.normalizeControls(config?.controls);
  const rows = [];

  // Optional Nexis-inspired inline UserSelectMenu for instant 2-click member adding
  if (config?.inlineUserSelect && ticket.status === 'open') {
    const userMenu = new UserSelectMenuBuilder()
      .setCustomId(`rticket:inline_add:${ticket.ticketId}`)
      .setPlaceholder('Quick-add a user to this ticket (Staff)...')
      .setMinValues(1)
      .setMaxValues(1);
    rows.push(new ActionRowBuilder().addComponents(userMenu));
  }

  if (ticket.status === 'locked') {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`rticket:reopen:${ticket.ticketId}`)
          .setLabel('Reopen Ticket')
          .setEmoji('🔓')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`rticket:summary:${ticket.ticketId}`)
          .setLabel('Summary')
          .setEmoji('📄')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`rticket:delete:${ticket.ticketId}`)
          .setLabel('Delete Ticket')
          .setEmoji('🗑️')
          .setStyle(ButtonStyle.Danger)
      )
    );
    return rows;
  }

  const order = ['claim', 'addUser', 'addStaff', 'removeUser', 'priority', 'rename', 'note', 'summary', 'close'];
  const buttons = [];

  for (const key of order) {
    const cfg = controls[key];
    if (!cfg || !cfg.enabled) continue;

    let label = cfg.label || store.DEFAULT_CONTROLS[key].label;
    let emojiRaw = cfg.emoji;
    let style = resolveButtonStyle(cfg.style, ButtonStyle.Secondary);

    if (key === 'claim' && ticket.claimedBy) {
      label = cfg.unclaimLabel || 'Unclaim';
      emojiRaw = cfg.unclaimEmoji || '↩️';
      style = ButtonStyle.Secondary;
    }

    const btn = new ButtonBuilder()
      .setCustomId(`rticket:ctrl:${key}:${ticket.ticketId}`)
      .setLabel(String(label).slice(0, 80))
      .setStyle(style);

    const parsedEmoji = parseEmoji(emojiRaw);
    if (parsedEmoji) {
      try {
        btn.setEmoji(parsedEmoji);
      } catch {
        // Ignore invalid emoji
      }
    }
    buttons.push(btn);
  }

  for (let i = 0; i < buttons.length && rows.length < 5; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
  }

  return rows;
}

async function updateWelcomeMessage(channel, ticket, config, category = null) {
  if (!channel || !ticket?.welcomeMessageId) return false;
  try {
    const embed = buildWelcomeEmbed(ticket, category);
    const components = buildTicketControlRows(ticket, config);
    // Uses direct PATCH via channel.messages.edit — works without ReadMessageHistory!
    await channel.messages.edit(ticket.welcomeMessageId, {
      embeds: [embed],
      components,
    });
    return true;
  } catch {
    return false;
  }
}

// --- Ticket Opening ---

async function openTicket({
  guild,
  openerUser,
  category,
  panelId = null,
  subject = null,
  answers = [],
  openedByUser = null,
}) {
  const doc = await store.getGuildDoc(guild.id, { createIfMissing: true });
  if (doc.enabled === false) {
    throw new Error('The ticket system is currently disabled on this server.');
  }
  const config = doc.config;

  // Blacklist check
  const bl = await store.getBlacklistEntry(guild.id, openerUser.id);
  if (bl) {
    throw new Error(
      `You are not permitted to open tickets on this server.${bl.reason ? ` Reason: ${bl.reason}` : ''}`
    );
  }

  if (!category || category.enabled === false) {
    throw new Error('That ticket category is currently unavailable.');
  }

  // Open limits check: check category limit if overridden, else global limit
  const effectiveLimit =
    category.maxOpenPerUser !== null && category.maxOpenPerUser !== undefined
      ? Number(category.maxOpenPerUser)
      : Number(config.maxOpenPerUser || 0);

  if (effectiveLimit > 0) {
    const openCount =
      category.maxOpenPerUser !== null && category.maxOpenPerUser !== undefined
        ? await store.countOpenTickets(guild.id, openerUser.id, category.id)
        : await store.countOpenTickets(guild.id, openerUser.id);

    if (openCount >= effectiveLimit) {
      throw new Error(
        `You already have the maximum number of open tickets (${effectiveLimit}). Please close an existing ticket first.`
      );
    }
  }

  const me = guild.members.me;
  if (!me?.permissions?.has(PermissionsBitField.Flags.ManageChannels)) {
    throw new Error('I need the **Manage Channels** permission to create ticket channels.');
  }

  // Resolve parent category (category override -> guild default -> null)
  const parentId = category.categoryChannelId || config.defaultCategoryChannelId || null;
  let validParentId = null;
  if (parentId) {
    const parentChan = await guild.channels.fetch(parentId).catch(() => null);
    if (parentChan && parentChan.type === ChannelType.GuildCategory) {
      validParentId = parentChan.id;
    }
  }

  // Atomic ticket number allocation
  const number = await store.nextTicketNumber(guild.id);
  const channelName = formatChannelName(category.namingFormat, {
    number,
    user: openerUser,
    categoryName: category.name,
  });

  // Build permission overwrites (bot does NOT require ReadMessageHistory!)
  const staffRoles = getAllowedStaffRoleIds(config, category);
  const overwrites = [
    {
      id: guild.id,
      deny: [PermissionsBitField.Flags.ViewChannel],
    },
    {
      id: openerUser.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks,
        PermissionsBitField.Flags.AddReactions,
      ],
    },
    {
      id: me.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.EmbedLinks,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.ManageChannels,
        PermissionsBitField.Flags.ManageMessages,
      ],
    },
  ];

  for (const roleId of staffRoles) {
    const roleExists = guild.roles.cache.has(roleId) || (await guild.roles.fetch(roleId).catch(() => null));
    if (roleExists) {
      overwrites.push({
        id: roleId,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.AttachFiles,
          PermissionsBitField.Flags.EmbedLinks,
          PermissionsBitField.Flags.ManageMessages,
        ],
      });
    }
  }

  const padded = String(number).padStart(4, '0');
  const channel = await guild.channels.create({
    name: channelName,
    type: ChannelType.GuildText,
    parent: validParentId || undefined,
    topic: `Ticket #${padded} • ${category.name} • Opened by ${openerUser.username}`,
    permissionOverwrites: overwrites,
    reason: `Ticket #${padded} opened by ${openerUser.username}`,
  });

  let ticket = await store.createTicketRecord({
    guildId: guild.id,
    number,
    channelId: channel.id,
    channelName: channel.name,
    panelId,
    categoryId: category.id,
    categoryName: category.name,
    openerId: openerUser.id,
    openerTag: openerUser.username,
    subject: subject || null,
    answers,
    priority: category.defaultPriority || 'normal',
  });

  const mentionRoleIds = [
    ...new Set([
      ...(category.pingStaff !== false ? staffRoles : []),
      ...(category.mentionRoleIds || []),
    ]),
  ];

  const mentionParts = [`<@${openerUser.id}>`, ...mentionRoleIds.map((id) => `<@&${id}>`)];
  const welcomeEmbed = buildWelcomeEmbed(ticket, category);
  const controlRows = buildTicketControlRows(ticket, config);

  const welcomeMsg = await channel.send({
    content: mentionParts.join(' '),
    embeds: [welcomeEmbed],
    components: controlRows,
    allowedMentions: {
      users: [openerUser.id],
      roles: mentionRoleIds,
      repliedUser: false,
    },
  });

  ticket = await store.updateTicketRecord(guild.id, ticket.ticketId, {
    welcomeMessageId: welcomeMsg.id,
  });

  if (openedByUser && openedByUser.id !== openerUser.id) {
    ticket = await store.updateTicketRecord(
      guild.id,
      ticket.ticketId,
      {},
      {
        type: 'opened',
        actorId: openedByUser.id,
        actorName: openedByUser.username,
        detail: `Opened on behalf of ${openerUser.username}`,
      }
    );
  }

  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.green)
      .setTitle(`Ticket Opened • #${padded}`)
      .setDescription(
        [
          `> **Channel:** <#${channel.id}> (\`${channel.name}\`)`,
          `> **Opened By:** <@${openerUser.id}>`,
          `> **Category:** \`${category.name}\``,
          `> **Priority:** \`${(ticket.priority || 'normal').toUpperCase()}\``,
          subject ? `> **Subject:** ${subject}` : null,
        ]
          .filter(Boolean)
          .join('\n')
      )
      .setTimestamp()
  );

  return { ticket, channel };
}

// --- Active Ticket Operations ---

async function claimTicket({ guild, channel, ticket, member, config, category }) {
  if (!canManageTicket(member, ticket, config, category)) {
    throw new Error('Only ticket staff can claim or unclaim tickets.');
  }

  const now = Date.now();
  const padded = String(ticket.number).padStart(4, '0');

  if (ticket.claimedBy === member.id) {
    const updated = await store.updateTicketRecord(
      guild.id,
      ticket.ticketId,
      { claimedBy: null, lastActivity: now },
      {
        type: 'unclaimed',
        actorId: member.id,
        actorName: member.user.username,
        detail: `${member.user.username} unclaimed the ticket`,
      }
    );
    await updateWelcomeMessage(channel, updated, config, category);
    await sendAuditLog(
      guild,
      config,
      new EmbedBuilder()
        .setColor(COLORS.muted)
        .setTitle(`Ticket Unclaimed • #${padded}`)
        .setDescription(`> **Channel:** <#${channel.id}>\n> **Staff:** <@${member.id}>`)
        .setTimestamp()
    );
    return { ticket: updated, claimed: false };
  }

  // Claim takeover protection (fixes KLORD silent claim-stealing bug)
  if (ticket.claimedBy && config.claimProtection !== false && !isTicketAdmin(member)) {
    throw new Error(
      `This ticket is already claimed by <@${ticket.claimedBy}>. Ask them to unclaim it or have an admin override.`
    );
  }

  const patch = { claimedBy: member.id, lastActivity: now };
  if (!ticket.firstResponseAt && member.id !== ticket.openerId) {
    patch.firstResponseAt = now;
  }

  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    patch,
    {
      type: 'claimed',
      actorId: member.id,
      actorName: member.user.username,
      detail: ticket.claimedBy
        ? `${member.user.username} took over claim from ${ticket.claimedBy}`
        : `${member.user.username} claimed the ticket`,
    }
  );
  await updateWelcomeMessage(channel, updated, config, category);
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.green)
      .setTitle(`Ticket Claimed • #${padded}`)
      .setDescription(`> **Channel:** <#${channel.id}>\n> **Claimed By:** <@${member.id}>`)
      .setTimestamp()
  );
  return { ticket: updated, claimed: true };
}

async function addUsersToTicket({ guild, channel, ticket, actorMember, targetUserIds, config, category, asStaff = false }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can add users to tickets.');
  }

  const added = [];
  for (const userId of targetUserIds) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) continue;
    await channel.permissionOverwrites.edit(member.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
      EmbedLinks: true,
      ...(asStaff ? { ManageMessages: true } : {}),
    });
    added.push(member);
  }

  if (!added.length) throw new Error('Could not find the selected user(s) in this server.');

  const participants = [...new Set([...(ticket.participants || []), ...added.map((m) => m.id)])];
  const staffIds = asStaff
    ? [...new Set([...(ticket.staffIds || []), ...added.map((m) => m.id)])]
    : ticket.staffIds || [];

  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    { participants, staffIds, lastActivity: Date.now() },
    {
      type: asStaff ? 'staff_added' : 'user_added',
      actorId: actorMember.id,
      actorName: actorMember.user.username,
      detail: `Added ${asStaff ? 'ad-hoc staff' : 'user(s)'}: ${added.map((m) => m.user.username).join(', ')}`,
    }
  );

  await updateWelcomeMessage(channel, updated, config, category);
  const padded = String(ticket.number).padStart(4, '0');
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.blurple)
      .setTitle(`${asStaff ? 'Ticket Staff Added' : 'User Added'} • #${padded}`)
      .setDescription(
        `> **Channel:** <#${channel.id}>\n> **By:** <@${actorMember.id}>\n> **Added:** ${added
          .map((m) => `<@${m.id}>`)
          .join(', ')}`
      )
      .setTimestamp()
  );

  return { ticket: updated, added };
}

async function removeUserFromTicket({ guild, channel, ticket, actorMember, targetUserId, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can remove users from tickets.');
  }
  if (targetUserId === ticket.openerId) {
    throw new Error('You cannot remove the ticket opener.');
  }

  await channel.permissionOverwrites.delete(targetUserId).catch(() => {});

  const participants = (ticket.participants || []).filter((id) => id !== targetUserId);
  const staffIds = (ticket.staffIds || []).filter((id) => id !== targetUserId);

  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    { participants, staffIds, lastActivity: Date.now() },
    {
      type: 'user_removed',
      actorId: actorMember.id,
      actorName: actorMember.user.username,
      detail: `Removed user ${targetUserId} from ticket`,
    }
  );

  await updateWelcomeMessage(channel, updated, config, category);
  const padded = String(ticket.number).padStart(4, '0');
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.amber)
      .setTitle(`User Removed • #${padded}`)
      .setDescription(
        `> **Channel:** <#${channel.id}>\n> **By:** <@${actorMember.id}>\n> **Removed:** <@${targetUserId}>`
      )
      .setTimestamp()
  );

  return updated;
}

async function setTicketPriority({ guild, channel, ticket, actorMember, priority, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can change ticket priority.');
  }
  if (!PRIORITY_META[priority]) {
    throw new Error('Invalid priority level.');
  }

  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    { priority, lastActivity: Date.now() },
    {
      type: 'priority',
      actorId: actorMember.id,
      actorName: actorMember.user.username,
      detail: `Priority changed to ${PRIORITY_META[priority].label}`,
    }
  );

  await updateWelcomeMessage(channel, updated, config, category);
  const padded = String(ticket.number).padStart(4, '0');
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(PRIORITY_META[priority].color)
      .setTitle(`Priority Updated • #${padded}`)
      .setDescription(
        `> **Channel:** <#${channel.id}>\n> **By:** <@${actorMember.id}>\n> **Priority:** ${PRIORITY_META[priority].emoji} \`${PRIORITY_META[priority].label.toUpperCase()}\``
      )
      .setTimestamp()
  );

  return updated;
}

async function renameTicket({ guild, channel, ticket, actorMember, newName, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can rename tickets.');
  }
  const sanitized = formatChannelName(newName, {
    number: ticket.number,
    user: { username: ticket.openerTag },
    categoryName: ticket.categoryName,
  });

  await channel.setName(sanitized, `Renamed by ${actorMember.user.username}`);
  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    { channelName: sanitized, lastActivity: Date.now() },
    {
      type: 'renamed',
      actorId: actorMember.id,
      actorName: actorMember.user.username,
      detail: `Renamed channel to #${sanitized}`,
    }
  );

  const padded = String(ticket.number).padStart(4, '0');
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.blurple)
      .setTitle(`Ticket Renamed • #${padded}`)
      .setDescription(
        `> **Channel:** <#${channel.id}>\n> **By:** <@${actorMember.id}>\n> **New Name:** \`${sanitized}\``
      )
      .setTimestamp()
  );

  return updated;
}

async function addInternalNote({ guild, channel, ticket, actorMember, text, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can add internal notes.');
  }
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Note text cannot be empty.');

  const updated = await store.appendTicketNote(guild.id, ticket.ticketId, {
    authorId: actorMember.id,
    authorName: actorMember.user.username,
    text: clean,
  });

  const padded = String(ticket.number).padStart(4, '0');
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.muted)
      .setTitle(`Internal Note Added • #${padded}`)
      .setDescription(
        `> **Channel:** <#${channel.id}>\n> **Author:** <@${actorMember.id}>\n> **Note:** ${clean.slice(0, 900)}`
      )
      .setTimestamp()
  );

  return updated;
}

async function sendCannedReply({ guild, channel, ticket, actorMember, cannedName, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can send canned responses.');
  }
  const canned = await store.getCanned(guild.id, cannedName);
  if (!canned) throw new Error(`Canned response "${cannedName}" not found.`);

  await channel.send({ content: canned.content });
  const now = Date.now();
  const patch = { lastActivity: now };
  if (!ticket.firstResponseAt && actorMember.id !== ticket.openerId) {
    patch.firstResponseAt = now;
  }

  return store.updateTicketRecord(guild.id, ticket.ticketId, patch, {
    type: 'canned',
    actorId: actorMember.id,
    actorName: actorMember.user.username,
    detail: `Sent canned response "${canned.name}"`,
  });
}

// --- Closing, Archiving, Deleting & Reopening ---

function buildFeedbackRow(guildId, ticketId) {
  const styles = [
    ButtonStyle.Danger,
    ButtonStyle.Danger,
    ButtonStyle.Secondary,
    ButtonStyle.Success,
    ButtonStyle.Success,
  ];
  const row = new ActionRowBuilder();
  for (let rating = 1; rating <= 5; rating += 1) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`rticket:rate:${guildId}:${ticketId}:${rating}`)
        .setLabel(`${rating} ★`)
        .setStyle(styles[rating - 1])
    );
  }
  return row;
}

async function closeTicket({
  guild,
  channel,
  ticket,
  actorUser,
  actorMember = null,
  reason = null,
  config,
  category = null,
  forceDelete = false,
  isAutoClose = false,
}) {
  if (!isAutoClose && actorMember && !canCloseTicket(actorMember, ticket, config, category)) {
    throw new Error('You do not have permission to close this ticket.');
  }
  if (ticket.status === 'closed') {
    throw new Error('This ticket is already closed.');
  }

  const now = Date.now();
  const padded = String(ticket.number).padStart(4, '0');
  const isOpener = actorUser && actorUser.id === ticket.openerId;
  const finalReason =
    String(reason || '').trim() ||
    (isAutoClose
      ? 'Auto-closed due to inactivity'
      : isOpener
      ? 'Closed by the ticket opener'
      : 'Closed by staff');

  const shouldDelete = forceDelete || config.closeAction === 'delete';
  const nextStatus = shouldDelete ? 'closed' : 'locked';

  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    {
      status: nextStatus,
      closedAt: now,
      closedBy: actorUser?.id || 'system',
      closeReason: finalReason,
      lastActivity: now,
    },
    {
      type: shouldDelete ? 'closed' : 'locked',
      actorId: actorUser?.id || null,
      actorName: actorUser?.username || 'System',
      detail: finalReason,
    }
  );

  const guildIconUrl = typeof guild.iconURL === 'function' ? guild.iconURL({ extension: 'png', size: 128 }) : null;

  // Generate interaction-based HTML Ticket Summaries (staff copy includes internal notes; member copy strips them)
  const staffSummaryAttachment = createSummaryAttachment(updated, {
    guildName: guild.name,
    guildIconUrl,
    includeStaffNotes: true,
  });

  // 1. Send staff summary to Summary/Archive Channel
  if (config.summaryChannelId) {
    const sumChan = await guild.channels.fetch(config.summaryChannelId).catch(() => null);
    if (sumChan && sumChan.isTextBased()) {
      const sumEmbed = new EmbedBuilder()
        .setColor(shouldDelete ? COLORS.red : COLORS.blurple)
        .setTitle(`Ticket Summary • #${padded}`)
        .setDescription(
          [
            `> **Ticket:** \`#${padded}\` (${updated.categoryName || 'Support'})`,
            `> **Opened By:** <@${updated.openerId}>`,
            `> **Closed By:** ${actorUser ? `<@${actorUser.id}>` : '`Auto-Close`'}`,
            `> **Claimed By:** ${updated.claimedBy ? `<@${updated.claimedBy}>` : '`Unclaimed`'}`,
            `> **Reason:** ${finalReason}`,
            `> **Duration:** \`${formatDuration(now - (updated.createdAt || now))}\``,
          ].join('\n')
        )
        .setFooter({ text: 'RedFish Ticket Summary (Staff Copy)' })
        .setTimestamp(now);
      await sumChan.send({ embeds: [sumEmbed], files: [staffSummaryAttachment] }).catch(() => {});
    }
  }

  // 2. Log to Audit Log Channel
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.red)
      .setTitle(`Ticket ${shouldDelete ? 'Closed & Deleted' : 'Locked / Archived'} • #${padded}`)
      .setDescription(
        [
          `> **Channel:** \`#${channel.name}\``,
          `> **Opened By:** <@${updated.openerId}>`,
          `> **Closed By:** ${actorUser ? `<@${actorUser.id}>` : '`Auto-Close`'}`,
          `> **Reason:** ${finalReason}`,
        ].join('\n')
      )
      .setTimestamp(now)
  );

  // 3. DM Opener (Summary copy without internal notes + optional 1–5★ CSAT feedback buttons)
  const shouldNotifyOpener = !isOpener || isAutoClose;
  if (shouldNotifyOpener && (config.dmSummary || config.feedbackEnabled)) {
    const openerUser = await guild.client.users.fetch(updated.openerId).catch(() => null);
    if (openerUser) {
      if (config.dmSummary) {
        const memberSummaryAttachment = createSummaryAttachment(updated, {
          guildName: guild.name,
          guildIconUrl,
          includeStaffNotes: false,
        });
        const dmEmbed = new EmbedBuilder()
          .setColor(COLORS.brand)
          .setTitle(`Ticket #${padded} Closed — ${guild.name}`)
          .setDescription(
            [
              `Your **${updated.categoryName || 'Support'}** ticket has been closed.`,
              `> **Reason:** ${finalReason}`,
              `> **Duration:** \`${formatDuration(now - (updated.createdAt || now))}\``,
              '',
              'Attached is a copy of your ticket summary for your records.',
            ].join('\n')
          )
          .setTimestamp(now);
        await openerUser.send({ embeds: [dmEmbed], files: [memberSummaryAttachment] }).catch(() => {});
      }

      if (config.feedbackEnabled) {
        const fbEmbed = new EmbedBuilder()
          .setColor(COLORS.brand)
          .setTitle(`Rate Your Support Experience • #${padded}`)
          .setDescription(
            `How satisfied were you with the support you received in **${guild.name}**?\nClick a star rating below!`
          )
          .setFooter({ text: `Ticket #${padded} • Optional feedback` });
        await openerUser
          .send({
            embeds: [fbEmbed],
            components: [buildFeedbackRow(guild.id, updated.ticketId)],
          })
          .catch(() => {});
      }
    }
  }

  // 4. Channel Disposition: Lock/Archive vs Delete
  if (shouldDelete) {
    const closedEmbed = new EmbedBuilder()
      .setColor(COLORS.dark)
      .setTitle(`Ticket #${padded} Closed`)
      .setDescription(`> **Closed By:** ${actorUser ? `<@${actorUser.id}>` : '`Auto-Close`'}\n> **Reason:** ${finalReason}\n\nThis channel will be deleted in **3 seconds**.`)
      .setTimestamp(now);
    await channel.send({ embeds: [closedEmbed] }).catch(() => {});
    setTimeout(() => {
      channel.delete(`Ticket #${padded} closed: ${finalReason}`).catch(() => {});
    }, 3000);
  } else {
    // LOCK / ARCHIVE MODE:
    // Lock ALL non-staff participants (fixes KLORD bug where added users could keep messaging!)
    const nonStaffParticipants = [...new Set([updated.openerId, ...(updated.participants || [])])].filter(
      (id) => !(updated.staffIds || []).includes(id)
    );

    for (const userId of nonStaffParticipants) {
      await channel.permissionOverwrites
        .edit(userId, { ViewChannel: true, SendMessages: false })
        .catch(() => {});
    }

    // Optionally move to Closed Discord Category (from Nexis_Bot!)
    const closedCatId = category?.closedCategoryChannelId || config.closedCategoryChannelId || null;
    if (closedCatId && channel.parentId !== closedCatId) {
      const closedCat = await guild.channels.fetch(closedCatId).catch(() => null);
      if (closedCat && closedCat.type === ChannelType.GuildCategory) {
        await channel.setParent(closedCat.id, { lockPermissions: false }).catch(() => {});
      }
    }

    // Prefix channel name with closed- once (fixes RedFish repeated "Archived" bug)
    if (!channel.name.startsWith('closed-')) {
      const lockedName = `closed-${channel.name}`.slice(0, 100);
      await channel.setName(lockedName).catch(() => {});
      await store.updateTicketRecord(guild.id, updated.ticketId, { channelName: lockedName });
    }

    await updateWelcomeMessage(channel, updated, config, category);

    const lockEmbed = new EmbedBuilder()
      .setColor(COLORS.dark)
      .setTitle(`🔒 Ticket #${padded} Locked`)
      .setDescription(
        [
          `> **Closed By:** ${actorUser ? `<@${actorUser.id}>` : '`Auto-Close`'}`,
          `> **Reason:** ${finalReason}`,
          '',
          'Staff can **Reopen** this ticket or permanently **Delete** the channel below.',
        ].join('\n')
      )
      .setTimestamp(now);

    const lockRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`rticket:reopen:${updated.ticketId}`)
        .setLabel('Reopen Ticket')
        .setEmoji('🔓')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`rticket:delete:${updated.ticketId}`)
        .setLabel('Delete Ticket')
        .setEmoji('🗑️')
        .setStyle(ButtonStyle.Danger)
    );
    await channel.send({ embeds: [lockEmbed], components: [lockRow] }).catch(() => {});
  }

  return updated;
}

async function deleteLockedTicket({ guild, channel, ticket, actorMember, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can permanently delete ticket channels.');
  }
  const padded = String(ticket.number).padStart(4, '0');
  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    { status: 'closed', closedAt: ticket.closedAt || Date.now(), closedBy: actorMember.id },
    {
      type: 'closed',
      actorId: actorMember.id,
      actorName: actorMember.user.username,
      detail: 'Permanently deleted ticket channel',
    }
  );

  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.red)
      .setTitle(`Ticket Channel Deleted • #${padded}`)
      .setDescription(`> **Channel:** \`#${channel.name}\`\n> **Deleted By:** <@${actorMember.id}>`)
      .setTimestamp()
  );

  setTimeout(() => {
    channel.delete(`Ticket #${padded} deleted by ${actorMember.user.username}`).catch(() => {});
  }, 3000);

  return updated;
}

async function reopenTicket({ guild, channel, ticket, actorMember, config, category }) {
  if (!canManageTicket(actorMember, ticket, config, category)) {
    throw new Error('Only ticket staff can reopen tickets.');
  }
  if (ticket.status === 'open') {
    throw new Error('This ticket is already open.');
  }

  // Restore ALL participants (opener + added users)
  const allParticipants = [...new Set([ticket.openerId, ...(ticket.participants || [])])];
  for (const userId of allParticipants) {
    await channel.permissionOverwrites
      .edit(userId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true,
        EmbedLinks: true,
      })
      .catch(() => {});
  }

  // Move back to Open Category if configured
  const openCatId = category?.categoryChannelId || config.defaultCategoryChannelId || null;
  if (openCatId && channel.parentId !== openCatId) {
    const openCat = await guild.channels.fetch(openCatId).catch(() => null);
    if (openCat && openCat.type === ChannelType.GuildCategory) {
      await channel.setParent(openCat.id, { lockPermissions: false }).catch(() => {});
    }
  }

  let restoredName = channel.name;
  if (channel.name.startsWith('closed-')) {
    restoredName = channel.name.slice('closed-'.length) || `ticket-${String(ticket.number).padStart(4, '0')}`;
    await channel.setName(restoredName).catch(() => {});
  }

  const now = Date.now();
  const updated = await store.updateTicketRecord(
    guild.id,
    ticket.ticketId,
    {
      status: 'open',
      channelName: restoredName,
      closedAt: null,
      closedBy: null,
      closeReason: null,
      lastActivity: now,
    },
    {
      type: 'reopened',
      actorId: actorMember.id,
      actorName: actorMember.user.username,
      detail: `${actorMember.user.username} reopened the ticket`,
    }
  );

  await updateWelcomeMessage(channel, updated, config, category);

  const padded = String(ticket.number).padStart(4, '0');
  await sendAuditLog(
    guild,
    config,
    new EmbedBuilder()
      .setColor(COLORS.green)
      .setTitle(`Ticket Reopened • #${padded}`)
      .setDescription(`> **Channel:** <#${channel.id}>\n> **Reopened By:** <@${actorMember.id}>`)
      .setTimestamp(now)
  );

  return updated;
}

async function recordFeedback({ client, guildId, ticketId, user, rating, comment = null }) {
  const ticket = await store.getTicketById(guildId, ticketId);
  if (!ticket) throw new Error('Ticket record not found.');
  if (ticket.openerId !== user.id) {
    throw new Error('Only the ticket opener can submit feedback for this ticket.');
  }

  const updated = await store.setTicketFeedback(guildId, ticketId, {
    rating,
    comment,
    by: user.id,
    byName: user.username,
  });

  const guild = client.guilds.cache.get(guildId) || (await client.guilds.fetch(guildId).catch(() => null));
  if (guild) {
    const config = await store.getGuildConfig(guildId);
    const padded = String(ticket.number).padStart(4, '0');
    const stars = '★'.repeat(rating) + '☆'.repeat(5 - rating);
    const color = rating >= 4 ? COLORS.green : rating === 3 ? COLORS.amber : COLORS.red;
    await sendAuditLog(
      guild,
      config,
      new EmbedBuilder()
        .setColor(color)
        .setTitle(`Ticket Feedback Received • #${padded}`)
        .setDescription(
          [
            `> **Member:** <@${user.id}>`,
            `> **Rating:** ${stars} (\`${rating}/5\`)`,
            comment ? `> **Comment:** ${comment}` : null,
          ]
            .filter(Boolean)
            .join('\n')
        )
        .setTimestamp()
    );
  }

  return updated;
}

// --- Stats Embed ---

function buildStatsEmbed(guild, stats) {
  const catLines = Object.entries(stats.byCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, count]) => `> • **${name}:** \`${count}\``)
    .join('\n');

  const prioLine = `🟢 Low: \`${stats.byPriority.low}\` • 🔵 Normal: \`${stats.byPriority.normal}\` • 🟠 High: \`${stats.byPriority.high}\` • 🔴 Urgent: \`${stats.byPriority.urgent}\``;
  const ratingLine = stats.avgRating
    ? `\`${stats.avgRating} / 5.0\` (${stats.ratingCount} response${stats.ratingCount === 1 ? '' : 's'})`
    : '`No ratings yet`';

  return new EmbedBuilder()
    .setColor(COLORS.brand)
    .setTitle(`${guild.name.toUpperCase()} — TICKET ANALYTICS`)
    .setDescription(
      [
        '**OVERVIEW**',
        `> **Total:** \`${stats.total}\` • **Open:** \`${stats.open}\` • **Locked:** \`${stats.locked}\` • **Closed:** \`${stats.closed}\``,
        `> **Claimed:** \`${stats.claimed}\``,
        '',
        '**PERFORMANCE & SATISFACTION**',
        `> **Avg First Response:** \`${formatDuration(stats.avgFirstResponseMs)}\``,
        `> **Avg Resolution Time:** \`${formatDuration(stats.avgResolutionMs)}\``,
        `> **CSAT Rating:** ${ratingLine}`,
        '',
        '**BY PRIORITY**',
        `> ${prioLine}`,
        '',
        '**TOP CATEGORIES**',
        catLines || '> No ticket data yet.',
      ].join('\n')
    )
    .setTimestamp();
}

// --- Multi-Cluster Safe Auto-Close Loop ---

let autoCloseRunning = false;

async function runAutoClose(client) {
  if (autoCloseRunning) return 0;
  autoCloseRunning = true;
  let closedCount = 0;

  try {
    const localGuildIds = Array.from(client.guilds.cache.keys());
    if (!localGuildIds.length) return 0;

    const openTickets = await store.listOpenTicketsForGuilds(localGuildIds);
    const now = Date.now();
    const guildDocCache = new Map();

    for (const ticket of openTickets) {
      const guild = client.guilds.cache.get(ticket.guildId);
      if (!guild) continue;

      if (!guildDocCache.has(ticket.guildId)) {
        guildDocCache.set(ticket.guildId, await store.getGuildDoc(ticket.guildId, { createIfMissing: false }));
      }
      const doc = guildDocCache.get(ticket.guildId);
      if (!doc || doc.enabled === false) continue;

      const category = doc.categories.find((c) => c.id === ticket.categoryId) || null;
      const hours =
        category?.autoCloseHours !== null && category?.autoCloseHours !== undefined
          ? Number(category.autoCloseHours)
          : Number(doc.config.autoCloseHours || 0);

      if (!hours || hours <= 0) continue;

      const lastActive = ticket.lastActivity || ticket.createdAt || now;
      if (now - lastActive < hours * 3600 * 1000) continue;

      const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
      if (!channel) {
        await store.updateTicketRecord(ticket.guildId, ticket.ticketId, {
          status: 'closed',
          closedAt: now,
          closeReason: 'Channel no longer exists',
        });
        continue;
      }

      await closeTicket({
        guild,
        channel,
        ticket,
        actorUser: null,
        reason: `Auto-closed after ${hours} hour(s) of inactivity`,
        config: doc.config,
        category,
        isAutoClose: true,
      }).catch(() => {});
      closedCount += 1;
    }
  } finally {
    autoCloseRunning = false;
  }

  return closedCount;
}

module.exports = {
  COLORS,
  PRIORITY_META,
  isTicketAdmin,
  isStaffFor,
  canManageTicket,
  canCloseTicket,
  sendAuditLog,
  publishPanel,
  refreshPanel,
  refreshPanelsForCategory,
  runQuickSetup,
  buildWelcomeEmbed,
  buildTicketControlRows,
  updateWelcomeMessage,
  openTicket,
  claimTicket,
  addUsersToTicket,
  removeUserFromTicket,
  setTicketPriority,
  renameTicket,
  addInternalNote,
  sendCannedReply,
  closeTicket,
  deleteLockedTicket,
  reopenTicket,
  recordFeedback,
  buildStatsEmbed,
  runAutoClose,
};
