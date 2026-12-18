const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  StringSelectMenuBuilder,
  MessageFlags,
} = require('discord.js');
const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');
const { buildIntakeModal, buildPanelPayload } = require('../../utils/ticketPanels');
const { createSummaryAttachment } = require('../../utils/ticketSummary');

async function safeError(interaction, message) {
  const payload = {
    content: `❌ ${message}`,
    flags: MessageFlags.Ephemeral,
  };
  if (interaction.deferred) {
    return interaction.editReply({ content: `❌ ${message}` }).catch(() => {});
  }
  if (interaction.replied) {
    return interaction.followUp(payload).catch(() => {});
  }
  return interaction.reply(payload).catch(() => {});
}

async function resolveTicketContext(interaction, ticketId) {
  const guildId = interaction.guildId;
  const ticket = ticketId
    ? await store.getTicketById(guildId, ticketId)
    : await store.getTicketByChannel(guildId, interaction.channelId);
  if (!ticket) {
    throw new Error('Could not find a ticket record for this channel.');
  }
  const doc = await store.getGuildDoc(guildId, { createIfMissing: true });
  const category = doc.categories.find((c) => c.id === ticket.categoryId) || null;
  return { ticket, config: doc.config, category };
}

async function beginOpenFlow(interaction, { panelId, categoryId, forUserId = null, prefilledSubject = null }) {
  const guild = interaction.guild;
  const category = await store.getCategory(guild.id, categoryId);
  if (!category || category.enabled === false) {
    return safeError(interaction, 'That ticket category is no longer available.');
  }

  // If the category has intake questions, show modal BEFORE deferring
  if (Array.isArray(category.questions) && category.questions.length > 0) {
    const modal = buildIntakeModal({
      panelId,
      category,
      forUserId: forUserId || interaction.user.id,
      prefilledSubject,
    });
    return interaction.showModal(modal);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const openerUser =
    forUserId && forUserId !== interaction.user.id
      ? await interaction.client.users.fetch(forUserId).catch(() => interaction.user)
      : interaction.user;

  const { channel } = await manager.openTicket({
    guild,
    openerUser,
    category,
    panelId,
    subject: prefilledSubject,
    answers: [],
    openedByUser: interaction.user,
  });

  return interaction.editReply({
    content: `✅ Your ticket has been created: <#${channel.id}>`,
  });
}

module.exports = async (interaction, client) => {
  const id = interaction.customId;
  if (!id || !id.startsWith('rticket:')) return;

  try {
    const parts = id.split(':');
    const action = parts[1];

    // --- 1. DM CSAT Feedback Rating (works outside guild!) ---
    if (interaction.isButton() && action === 'rate') {
      const [, , guildId, ticketId, ratingStr] = parts;
      const rating = parseInt(ratingStr, 10);
      await interaction.deferUpdate();
      const updated = await manager.recordFeedback({
        client,
        guildId,
        ticketId,
        user: interaction.user,
        rating,
      });
      const padded = String(updated.number).padStart(4, '0');
      const stars = '★'.repeat(rating) + '☆'.repeat(5 - rating);

      const thanksEmbed = new EmbedBuilder()
        .setColor(rating >= 4 ? manager.COLORS.green : rating === 3 ? manager.COLORS.amber : manager.COLORS.red)
        .setTitle(`Thank You for Your Feedback • #${padded}`)
        .setDescription(`You rated your support experience **${stars} (${rating}/5)**.\nWant to share a short comment? Click the button below (optional).`);

      const commentRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`rticket:rate_comment:${guildId}:${ticketId}`)
          .setLabel('Add Optional Comment')
          .setEmoji('💬')
          .setStyle(ButtonStyle.Secondary)
      );

      return interaction.editReply({ embeds: [thanksEmbed], components: [commentRow] });
    }

    if (interaction.isButton() && action === 'rate_comment') {
      const [, , guildId, ticketId] = parts;
      const modal = new ModalBuilder()
        .setCustomId(`rticket:modal_rate:${guildId}:${ticketId}`)
        .setTitle('Optional Feedback Comment');
      modal.addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('comment')
            .setLabel('Share any comments about your experience')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(500)
        )
      );
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && action === 'modal_rate') {
      const [, , guildId, ticketId] = parts;
      const comment = interaction.fields.getTextInputValue('comment').trim();
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const existing = await store.getTicketById(guildId, ticketId);
      const rating = existing?.feedback?.rating || 5;
      await manager.recordFeedback({
        client,
        guildId,
        ticketId,
        user: interaction.user,
        rating,
        comment,
      });
      return interaction.editReply({ content: '✅ Your feedback comment has been recorded. Thank you!' });
    }

    if (!interaction.inGuild()) return;

    // --- 2. Opening Tickets from Panel Button / Panel Select / User Open Select ---
    if (interaction.isButton() && action === 'open') {
      const [, , panelId, categoryId] = parts;
      return await beginOpenFlow(interaction, { panelId, categoryId });
    }

    if (interaction.isStringSelectMenu() && action === 'open_select') {
      const [, , panelId] = parts;
      const categoryId = interaction.values[0];

      // Nexis-style auto-reset of panel dropdown so user can re-select smoothly
      const panel = await store.getPanel(interaction.guildId, panelId);
      if (panel) {
        const categories = await store.listCategories(interaction.guildId);
        const resetPayload = buildPanelPayload(panel, categories);
        interaction.message.edit({ components: resetPayload.components }).catch(() => {});
      }

      return await beginOpenFlow(interaction, { panelId, categoryId });
    }

    if (interaction.isStringSelectMenu() && action === 'user_open') {
      const [, , forUserId] = parts;
      const categoryId = interaction.values[0];
      return await beginOpenFlow(interaction, { panelId: null, categoryId, forUserId });
    }

    if (interaction.isModalSubmit() && action === 'modal_form') {
      const [, , panelId, categoryId, forUserId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const category = await store.getCategory(interaction.guildId, categoryId);
      if (!category || category.enabled === false) {
        return interaction.editReply({ content: '❌ That ticket category is no longer available.' });
      }

      const questions = (category.questions || []).slice(0, 5);
      const answers = questions.map((q, idx) => ({
        question: q.label,
        answer: interaction.fields.getTextInputValue(`q_${idx}`) || '—',
      }));

      const openerUser =
        forUserId && forUserId !== 'self' && forUserId !== interaction.user.id
          ? await client.users.fetch(forUserId).catch(() => interaction.user)
          : interaction.user;

      const { channel } = await manager.openTicket({
        guild: interaction.guild,
        openerUser,
        category,
        panelId: panelId === 'cmd' ? null : panelId,
        subject: answers[0]?.answer?.slice(0, 120) || null,
        answers,
        openedByUser: interaction.user,
      });

      return interaction.editReply({ content: `✅ Your ticket has been created: <#${channel.id}>` });
    }

    // --- 3. Archive Summary Download Button ---
    if (interaction.isButton() && action === 'archive_dl') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const config = await store.getGuildConfig(interaction.guildId);
      if (!manager.isStaffFor(interaction.member, config)) {
        return interaction.editReply({ content: '❌ Only ticket staff can download archived summaries.' });
      }
      const ticket = await store.getTicketById(interaction.guildId, ticketId);
      if (!ticket) return interaction.editReply({ content: '❌ Archived ticket not found.' });
      const attachment = createSummaryAttachment(ticket, {
        guildName: interaction.guild.name,
        guildIconUrl: interaction.guild.iconURL({ extension: 'png', size: 128 }),
        includeStaffNotes: true,
      });
      return interaction.editReply({
        content: `📄 Ticket Summary for **#${String(ticket.number).padStart(4, '0')}**:`,
        files: [attachment],
      });
    }

    // --- 4. Nexis-style Inline Quick-Add User Dropdown ---
    if (interaction.isUserSelectMenu() && action === 'inline_add') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const { added } = await manager.addUsersToTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        targetUserIds: interaction.values,
        config,
        category,
        asStaff: false,
      });
      await interaction.channel.send({
        content: `➕ ${added.map((m) => `<@${m.id}>`).join(', ')} added to this ticket by <@${interaction.user.id}>.`,
      });
      return interaction.editReply({ content: `✅ Added ${added.map((m) => m.user.username).join(', ')}.` });
    }

    // --- 5. Locked Ticket Quick Buttons (Reopen, Delete, Summary) ---
    if (interaction.isButton() && action === 'reopen') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      await manager.reopenTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        config,
        category,
      });
      await interaction.channel.send({
        embeds: [
          new EmbedBuilder()
            .setColor(manager.COLORS.green)
            .setDescription(`🔓 Ticket reopened by <@${interaction.user.id}>.`),
        ],
      });
      return interaction.editReply({ content: '✅ Ticket reopened.' });
    }

    if (interaction.isButton() && action === 'delete') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      await manager.deleteLockedTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        config,
        category,
      });
      await interaction.channel.send({
        embeds: [
          new EmbedBuilder()
            .setColor(manager.COLORS.red)
            .setDescription(`🗑️ Channel scheduled for deletion in **3 seconds** by <@${interaction.user.id}>.`),
        ],
      });
      return interaction.editReply({ content: '🗑️ Deleting ticket channel in 3 seconds...' });
    }

    if (interaction.isButton() && action === 'summary') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const isStaff = manager.canManageTicket(interaction.member, ticket, config, category);
      if (!isStaff && ticket.openerId !== interaction.user.id) {
        return interaction.editReply({ content: '❌ You do not have permission to view this summary.' });
      }
      const attachment = createSummaryAttachment(ticket, {
        guildName: interaction.guild.name,
        guildIconUrl: interaction.guild.iconURL({ extension: 'png', size: 128 }),
        includeStaffNotes: isStaff,
      });
      return interaction.editReply({
        content: `📄 Interactive HTML Summary for Ticket **#${String(ticket.number).padStart(4, '0')}**:`,
        files: [attachment],
      });
    }

    // --- 6. Customizable In-Ticket Control Buttons ---
    if (interaction.isButton() && action === 'ctrl') {
      const [, , key, ticketId] = parts;
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);

      if (key === 'claim') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { claimed } = await manager.claimTicket({
          guild: interaction.guild,
          channel: interaction.channel,
          ticket,
          member: interaction.member,
          config,
          category,
        });
        await interaction.channel.send({
          embeds: [
            new EmbedBuilder()
              .setColor(claimed ? manager.COLORS.green : manager.COLORS.muted)
              .setDescription(
                claimed
                  ? `✋ <@${interaction.user.id}> has **claimed** this ticket.`
                  : `↩️ <@${interaction.user.id}> has **unclaimed** this ticket.`
              ),
          ],
        });
        return interaction.editReply({ content: claimed ? '✅ You claimed this ticket.' : '✅ Ticket unclaimed.' });
      }

      if (key === 'addUser' || key === 'addStaff') {
        if (!manager.canManageTicket(interaction.member, ticket, config, category)) {
          return safeError(interaction, 'Only ticket staff can add users.');
        }
        const isStaffAdd = key === 'addStaff';
        const menu = new UserSelectMenuBuilder()
          .setCustomId(`rticket:${isStaffAdd ? 'sel_addstaff' : 'sel_adduser'}:${ticket.ticketId}`)
          .setPlaceholder(isStaffAdd ? 'Select user(s) to grant ad-hoc ticket staff...' : 'Select user(s) to add to this ticket...')
          .setMinValues(1)
          .setMaxValues(5);
        return interaction.reply({
          content: isStaffAdd
            ? '🛡️ Select up to 5 members to add as **ad-hoc staff** on this ticket:'
            : '➕ Select up to 5 members to add to this ticket:',
          components: [new ActionRowBuilder().addComponents(menu)],
          flags: MessageFlags.Ephemeral,
        });
      }

      if (key === 'removeUser') {
        if (!manager.canManageTicket(interaction.member, ticket, config, category)) {
          return safeError(interaction, 'Only ticket staff can remove users.');
        }
        const removable = (ticket.participants || []).filter((uid) => uid !== ticket.openerId);
        if (!removable.length) {
          return safeError(interaction, 'There are no additional participants to remove.');
        }
        const menu = new StringSelectMenuBuilder()
          .setCustomId(`rticket:sel_removeuser:${ticket.ticketId}`)
          .setPlaceholder('Select a participant to remove...')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            removable.slice(0, 25).map((uid) => {
              const cached = interaction.guild.members.cache.get(uid);
              return {
                label: cached ? cached.user.username : `User ${uid}`,
                value: uid,
                description: (ticket.staffIds || []).includes(uid) ? 'Ad-hoc Ticket Staff' : 'Participant',
              };
            })
          );
        return interaction.reply({
          content: '➖ Select a participant to remove from this ticket:',
          components: [new ActionRowBuilder().addComponents(menu)],
          flags: MessageFlags.Ephemeral,
        });
      }

      if (key === 'priority') {
        if (!manager.canManageTicket(interaction.member, ticket, config, category)) {
          return safeError(interaction, 'Only ticket staff can change priority.');
        }
        const menu = new StringSelectMenuBuilder()
          .setCustomId(`rticket:sel_priority:${ticket.ticketId}`)
          .setPlaceholder('Choose ticket priority...')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            Object.entries(manager.PRIORITY_META).map(([val, meta]) => ({
              label: meta.label,
              value: val,
              emoji: meta.emoji,
              default: ticket.priority === val,
            }))
          );
        return interaction.reply({
          content: '🏷️ Select a priority level for this ticket:',
          components: [new ActionRowBuilder().addComponents(menu)],
          flags: MessageFlags.Ephemeral,
        });
      }

      if (key === 'rename') {
        if (!manager.canManageTicket(interaction.member, ticket, config, category)) {
          return safeError(interaction, 'Only ticket staff can rename tickets.');
        }
        const modal = new ModalBuilder()
          .setCustomId(`rticket:modal_rename:${ticket.ticketId}`)
          .setTitle('Rename Ticket Channel');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('name')
              .setLabel('New channel name')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMaxLength(80)
              .setValue(interaction.channel.name.slice(0, 80))
          )
        );
        return interaction.showModal(modal);
      }

      if (key === 'note') {
        if (!manager.canManageTicket(interaction.member, ticket, config, category)) {
          return safeError(interaction, 'Only ticket staff can add internal notes.');
        }
        const modal = new ModalBuilder()
          .setCustomId(`rticket:modal_note:${ticket.ticketId}`)
          .setTitle('Add Private Staff Note');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('note')
              .setLabel('Internal note (never shown to opener)')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true)
              .setMaxLength(1000)
          )
        );
        return interaction.showModal(modal);
      }

      if (key === 'summary') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const isStaff = manager.canManageTicket(interaction.member, ticket, config, category);
        if (!isStaff && ticket.openerId !== interaction.user.id) {
          return interaction.editReply({ content: '❌ You do not have permission to export this summary.' });
        }
        const attachment = createSummaryAttachment(ticket, {
          guildName: interaction.guild.name,
          guildIconUrl: interaction.guild.iconURL({ extension: 'png', size: 128 }),
          includeStaffNotes: isStaff,
        });
        return interaction.editReply({
          content: `📄 Interactive HTML Summary for Ticket **#${String(ticket.number).padStart(4, '0')}**:`,
          files: [attachment],
        });
      }

      if (key === 'close') {
        if (!manager.canCloseTicket(interaction.member, ticket, config, category)) {
          return safeError(interaction, 'You do not have permission to close this ticket.');
        }
        const modal = new ModalBuilder()
          .setCustomId(`rticket:modal_close:${ticket.ticketId}`)
          .setTitle('Close Ticket');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('reason')
              .setLabel('Close reason (optional)')
              .setPlaceholder('Resolved, duplicate, inactive, etc.')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(false)
              .setMaxLength(400)
          )
        );
        return interaction.showModal(modal);
      }
    }

    // --- 7. In-Ticket Select Menu & Modal Submissions ---
    if (interaction.isUserSelectMenu() && (action === 'sel_adduser' || action === 'sel_addstaff')) {
      const [, , ticketId] = parts;
      const asStaff = action === 'sel_addstaff';
      await interaction.deferUpdate();
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const { added } = await manager.addUsersToTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        targetUserIds: interaction.values,
        config,
        category,
        asStaff,
      });
      await interaction.channel.send({
        content: `${asStaff ? '🛡️' : '➕'} ${added.map((m) => `<@${m.id}>`).join(', ')} added ${
          asStaff ? 'as ad-hoc ticket staff ' : ''
        }by <@${interaction.user.id}>.`,
      });
      return interaction.editReply({
        content: `✅ Added ${added.map((m) => m.user.username).join(', ')}.`,
        components: [],
      });
    }

    if (interaction.isStringSelectMenu() && action === 'sel_removeuser') {
      const [, , ticketId] = parts;
      await interaction.deferUpdate();
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const targetUserId = interaction.values[0];
      await manager.removeUserFromTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        targetUserId,
        config,
        category,
      });
      await interaction.channel.send({
        content: `➖ <@${targetUserId}> was removed from this ticket by <@${interaction.user.id}>.`,
      });
      return interaction.editReply({ content: `✅ Removed <@${targetUserId}>.`, components: [] });
    }

    if (interaction.isStringSelectMenu() && action === 'sel_priority') {
      const [, , ticketId] = parts;
      await interaction.deferUpdate();
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const priority = interaction.values[0];
      await manager.setTicketPriority({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        priority,
        config,
        category,
      });
      const meta = manager.PRIORITY_META[priority];
      await interaction.channel.send({
        embeds: [
          new EmbedBuilder()
            .setColor(meta.color)
            .setDescription(`${meta.emoji} Priority set to **${meta.label}** by <@${interaction.user.id}>.`),
        ],
      });
      return interaction.editReply({ content: `✅ Priority updated to **${meta.label}**.`, components: [] });
    }

    if (interaction.isModalSubmit() && action === 'modal_rename') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const newName = interaction.fields.getTextInputValue('name');
      const updated = await manager.renameTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        newName,
        config,
        category,
      });
      return interaction.editReply({ content: `✅ Renamed channel to **#${updated.channelName}**.` });
    }

    if (interaction.isModalSubmit() && action === 'modal_note') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const text = interaction.fields.getTextInputValue('note');
      await manager.addInternalNote({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorMember: interaction.member,
        text,
        config,
        category,
      });
      return interaction.editReply({
        content: '📝 Internal staff note saved (visible to staff via `/ticket info` and staff HTML summaries).',
      });
    }

    if (interaction.isModalSubmit() && action === 'modal_close') {
      const [, , ticketId] = parts;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { ticket, config, category } = await resolveTicketContext(interaction, ticketId);
      const reason = interaction.fields.getTextInputValue('reason');
      await manager.closeTicket({
        guild: interaction.guild,
        channel: interaction.channel,
        ticket,
        actorUser: interaction.user,
        actorMember: interaction.member,
        reason,
        config,
        category,
      });
      return interaction.editReply({
        content:
          config.closeAction === 'delete'
            ? '✅ Ticket closed. Channel will be deleted in 3 seconds.'
            : '🔒 Ticket locked and archived.',
      });
    }
  } catch (err) {
    console.error(`[TicketRuntime] Error handling ${id}:`, err);
    return safeError(interaction, err.message || 'An unexpected error occurred.');
  }
};
