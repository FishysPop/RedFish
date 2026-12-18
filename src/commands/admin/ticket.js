const {
  SlashCommandBuilder,
  PermissionsBitField,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags,
} = require('discord.js');
const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');
const setup = require('../../utils/ticketSetupPanel');
const { buildIntakeModal } = require('../../utils/ticketPanels');
const { createSummaryAttachment } = require('../../utils/ticketSummary');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage, customize, and use the RedFish support ticket system')
    .addSubcommand((sub) =>
      sub
        .setName('quick-setup')
        .setDescription('Instant 1-command setup with professional defaults and a live ticket panel')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel where the ticket panel will be posted')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
        )
        .addRoleOption((opt) =>
          opt
            .setName('staff-role')
            .setDescription('Existing staff role (leave blank to auto-create "Ticket Staff")')
            .setRequired(false)
        )
        .addChannelOption((opt) =>
          opt
            .setName('category')
            .setDescription('Existing Discord category (leave blank to auto-create "Tickets")')
            .addChannelTypes(ChannelType.GuildCategory)
            .setRequired(false)
        )
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('How users pick a ticket type on the panel')
            .addChoices(
              { name: 'Dropdown Menu (Default)', value: 'select' },
              { name: 'Buttons', value: 'buttons' }
            )
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Open the interactive visual Ticket Configuration Dashboard')
    )
    .addSubcommand((sub) =>
      sub
        .setName('open')
        .setDescription('Open a new support ticket')
        .addStringOption((opt) =>
          opt
            .setName('category')
            .setDescription('Ticket category')
            .setAutocomplete(true)
            .setRequired(false)
        )
        .addStringOption((opt) =>
          opt.setName('subject').setDescription('Short summary of your issue').setRequired(false)
        )
        .addUserOption((opt) =>
          opt
            .setName('for')
            .setDescription('(Staff) Open a ticket on behalf of another member')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('close')
        .setDescription('Close the current ticket')
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Reason for closing').setRequired(false)
        )
        .addBooleanOption((opt) =>
          opt
            .setName('delete')
            .setDescription('(Staff) Permanently delete the channel even if Lock mode is enabled')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('reopen').setDescription('(Staff) Reopen a locked ticket')
    )
    .addSubcommand((sub) =>
      sub.setName('claim').setDescription('(Staff) Claim or unclaim the current ticket')
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('(Staff) Add a member to the current ticket')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to add').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('addstaff')
        .setDescription('(Staff) Grant a member ad-hoc staff rights for this ticket only')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to add as ticket staff').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('(Staff) Remove a participant from the current ticket')
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Member to remove').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription('(Staff) Rename the current ticket channel')
        .addStringOption((opt) =>
          opt.setName('name').setDescription('New channel name').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('priority')
        .setDescription('(Staff) Change the priority of the current ticket')
        .addStringOption((opt) =>
          opt
            .setName('level')
            .setDescription('Priority level')
            .addChoices(
              { name: '🟢 Low', value: 'low' },
              { name: '🔵 Normal', value: 'normal' },
              { name: '🟠 High', value: 'high' },
              { name: '🔴 Urgent', value: 'urgent' }
            )
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('note')
        .setDescription('(Staff) Add a private internal staff note to this ticket')
        .addStringOption((opt) =>
          opt.setName('text').setDescription('Internal note text').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('reply')
        .setDescription('(Staff) Send a saved canned response into this ticket')
        .addStringOption((opt) =>
          opt
            .setName('name')
            .setDescription('Canned response name')
            .setAutocomplete(true)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('info').setDescription('View details, answers, and notes for the current ticket')
    )
    .addSubcommand((sub) =>
      sub
        .setName('summary')
        .setDescription('Export an interactive HTML Ticket Summary & Audit Report')
    )
    .addSubcommand((sub) =>
      sub
        .setName('archive')
        .setDescription('(Staff) Search archived tickets or download a ticket summary')
        .addStringOption((opt) =>
          opt
            .setName('ticket')
            .setDescription('Ticket number or ID (e.g. 0004)')
            .setAutocomplete(true)
            .setRequired(false)
        )
        .addUserOption((opt) =>
          opt.setName('user').setDescription('Filter by ticket opener').setRequired(false)
        )
        .addStringOption((opt) =>
          opt.setName('query').setDescription('Search keyword').setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('stats').setDescription('(Staff) View server ticket analytics & CSAT scores')
    )
    .addSubcommand((sub) =>
      sub
        .setName('disable')
        .setDescription('(Admin) Disable the ticket system on this server')
    ),

  autocompleteRun: async (interaction) => {
    if (!interaction.inGuild()) return;
    const focused = interaction.options.getFocused(true);
    const val = String(focused.value || '').toLowerCase();

    if (focused.name === 'category') {
      const cats = await store.listCategories(interaction.guildId);
      const choices = cats
        .filter((c) => c.enabled !== false && c.name.toLowerCase().includes(val))
        .slice(0, 25)
        .map((c) => ({ name: c.name.slice(0, 100), value: c.id }));
      return interaction.respond(choices);
    }

    if (focused.name === 'name') {
      const canned = await store.listCanned(interaction.guildId);
      const choices = canned
        .filter((c) => c.name.toLowerCase().includes(val))
        .slice(0, 25)
        .map((c) => ({ name: c.name.slice(0, 100), value: c.name.slice(0, 100) }));
      return interaction.respond(choices);
    }

    if (focused.name === 'ticket') {
      const archived = await store.searchArchivedTickets(interaction.guildId, { query: val, limit: 25 });
      const choices = archived.map((t) => ({
        name: `#${String(t.number).padStart(4, '0')} • ${t.openerTag} (${t.categoryName})`.slice(0, 100),
        value: String(t.number),
      }));
      return interaction.respond(choices);
    }
  },

  run: async ({ interaction, client }) => {
    if (!interaction.inGuild()) {
      return interaction.reply({
        content: 'You can only run this command inside a server.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;

    try {
      // --- ADMIN: /ticket quick-setup ---
      if (sub === 'quick-setup') {
        if (!manager.isTicketAdmin(interaction.member)) {
          return interaction.reply({
            content: '❌ You need **Manage Server** or **Administrator** permission to set up tickets.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const me = guild.members.me;
        const channel = interaction.options.getChannel('channel');
        if (!me.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
          return interaction.reply({
            content: '❌ I need the **Manage Channels** permission to create ticket channels.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const chanPerms = me.permissionsIn(channel);
        if (
          !chanPerms.has(PermissionsBitField.Flags.ViewChannel) ||
          !chanPerms.has(PermissionsBitField.Flags.SendMessages) ||
          !chanPerms.has(PermissionsBitField.Flags.EmbedLinks)
        ) {
          return interaction.reply({
            content: `❌ I need **View Channel**, **Send Messages**, and **Embed Links** permissions in <#${channel.id}>.`,
            flags: MessageFlags.Ephemeral,
          });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const staffRole = interaction.options.getRole('staff-role');
        const openCategory = interaction.options.getChannel('category');
        const mode = interaction.options.getString('mode') || 'select';

        const result = await manager.runQuickSetup(guild, {
          channel,
          staffRole,
          openCategory,
          mode,
          botUserId: client.user.id,
        });

        const doc = await store.getGuildDoc(guild.id);
        const staffText = doc.config.staffRoleIds.length
          ? doc.config.staffRoleIds.map((id) => `<@&${id}>`).join(', ')
          : 'None *(assign one in Customize Dashboard)*';
        const catText = doc.config.defaultCategoryChannelId
          ? `<#${doc.config.defaultCategoryChannelId}>`
          : 'Server root';

        const doneEmbed = new EmbedBuilder()
          .setColor(manager.COLORS.green)
          .setTitle('REDFISH TICKETS — QUICK SETUP COMPLETE')
          .setDescription(
            [
              `Your ticket panel is now **live** in <#${channel.id}>!`,
              '',
              `> **Staff Role(s):** ${staffText}`,
              `> **Ticket Category:** ${catText}`,
              `> **Ticket Types Ready:** \`${doc.categories.length} categories\` (${doc.categories
                .slice(0, 4)
                .map((c) => c.name)
                .join(', ')})`,
              `> **Panel Mode:** \`${mode === 'buttons' ? 'BUTTONS' : 'DROPDOWN'}\``,
              result.role ? `> **Auto-Created Role:** <@&${result.role.id}>` : null,
              result.category ? `> **Auto-Created Category:** <#${result.category.id}>` : null,
              '',
              'Want to customize embeds, forms, controls, logging, or multiple panels? Click **Open Dashboard** below or run `/ticket setup` anytime!',
            ]
              .filter(Boolean)
              .join('\n')
          );

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('rtsetup:nav:home')
            .setLabel('Open Configuration Dashboard')
            .setEmoji('⚙️')
            .setStyle(ButtonStyle.Primary)
        );

        return interaction.editReply({ embeds: [doneEmbed], components: [row] });
      }

      // --- ADMIN: /ticket setup ---
      if (sub === 'setup') {
        if (!manager.isTicketAdmin(interaction.member)) {
          return interaction.reply({
            content: '❌ You need **Manage Server** or **Administrator** permission to open the Ticket Dashboard.',
            flags: MessageFlags.Ephemeral,
          });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const payload = await setup.buildSetupDashboard(guild);
        return interaction.editReply(payload);
      }

      // --- ADMIN: /ticket disable ---
      if (sub === 'disable') {
        if (!manager.isTicketAdmin(interaction.member)) {
          return interaction.reply({
            content: '❌ Only administrators can disable the ticket system.',
            flags: MessageFlags.Ephemeral,
          });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const disabled = await store.disableGuildTickets(guild.id);
        return interaction.editReply({
          content: disabled
            ? '✅ Ticket system has been **disabled** on this server (your saved panels & categories are preserved if you re-enable with `/ticket setup` or `/ticket quick-setup`).'
            : 'Ticket system is not currently configured on this server.',
        });
      }

      // --- USER/STAFF: /ticket open ---
      if (sub === 'open') {
        const doc = await store.getGuildDoc(guild.id, { createIfMissing: false });
        if (!doc || doc.enabled === false || !doc.categories.some((c) => c.enabled !== false)) {
          return interaction.reply({
            content: '❌ Tickets are not set up on this server yet. Ask an admin to run `/ticket quick-setup`.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const catQuery = interaction.options.getString('category');
        const subject = interaction.options.getString('subject');
        const targetUser = interaction.options.getUser('for');

        if (targetUser && targetUser.id !== interaction.user.id && !manager.isStaffFor(interaction.member, doc.config)) {
          return interaction.reply({
            content: '❌ Only ticket staff can open tickets on behalf of another member.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const openerUser = targetUser || interaction.user;

        if (!catQuery) {
          const enabledCats = doc.categories.filter((c) => c.enabled !== false);
          if (enabledCats.length === 1) {
            const onlyCat = enabledCats[0];
            if ((onlyCat.questions || []).length > 0) {
              return interaction.showModal(
                buildIntakeModal({
                  panelId: null,
                  category: onlyCat,
                  forUserId: openerUser.id,
                  prefilledSubject: subject,
                })
              );
            }
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const { channel } = await manager.openTicket({
              guild,
              openerUser,
              category: onlyCat,
              subject,
              openedByUser: interaction.user,
            });
            return interaction.editReply({ content: `✅ Ticket created: <#${channel.id}>` });
          }

          const menu = new StringSelectMenuBuilder()
            .setCustomId(`rticket:user_open:${openerUser.id}`)
            .setPlaceholder('Select a ticket category...')
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
              enabledCats.slice(0, 25).map((c) => ({
                label: String(c.name).slice(0, 100),
                value: c.id,
                description: c.description ? String(c.description).slice(0, 100) : undefined,
              }))
            );
          return interaction.reply({
            content: '🎫 Choose a category to open your ticket:',
            components: [new ActionRowBuilder().addComponents(menu)],
            flags: MessageFlags.Ephemeral,
          });
        }

        const category = await store.getCategory(guild.id, catQuery);
        if (!category || category.enabled === false) {
          return interaction.reply({
            content: '❌ That ticket category was not found or is disabled.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if ((category.questions || []).length > 0) {
          return interaction.showModal(
            buildIntakeModal({
              panelId: null,
              category,
              forUserId: openerUser.id,
              prefilledSubject: subject,
            })
          );
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { channel } = await manager.openTicket({
          guild,
          openerUser,
          category,
          subject,
          openedByUser: interaction.user,
        });
        return interaction.editReply({ content: `✅ Ticket created: <#${channel.id}>` });
      }

      // --- STAFF: /ticket archive & /ticket stats (can be run anywhere in guild) ---
      if (sub === 'archive') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const config = await store.getGuildConfig(guild.id);
        if (!manager.isStaffFor(interaction.member, config)) {
          return interaction.editReply({ content: '❌ Only ticket staff can search ticket archives.' });
        }

        const ticketQuery = interaction.options.getString('ticket');
        if (ticketQuery) {
          const record = await store.getTicketByNumberOrId(guild.id, ticketQuery);
          if (!record) return interaction.editReply({ content: `❌ Ticket "${ticketQuery}" not found.` });
          const attachment = createSummaryAttachment(record, {
            guildName: guild.name,
            guildIconUrl: guild.iconURL({ extension: 'png', size: 128 }),
            includeStaffNotes: true,
          });
          return interaction.editReply({
            content: `📄 Summary for Ticket **#${String(record.number).padStart(4, '0')}** (${record.categoryName}):`,
            files: [attachment],
          });
        }

        const filterUser = interaction.options.getUser('user');
        const query = interaction.options.getString('query');
        const matches = await store.searchArchivedTickets(guild.id, {
          userId: filterUser?.id || null,
          query,
          limit: 10,
        });

        if (!matches.length) {
          return interaction.editReply({ content: 'No archived tickets matched your filter.' });
        }

        const lines = matches.map((t) => {
          const num = String(t.number).padStart(4, '0');
          const ts = t.closedAt ? `<t:${Math.floor(t.closedAt / 1000)}:R>` : 'N/A';
          return `> **#${num}** • \`${t.categoryName}\` • <@${t.openerId}> • Closed ${ts}${
            t.closeReason ? ` — *${t.closeReason.slice(0, 60)}*` : ''
          }`;
        });

        const embed = new EmbedBuilder()
          .setColor(manager.COLORS.dark)
          .setTitle(`TICKET ARCHIVE (${matches.length} RESULT${matches.length === 1 ? '' : 'S'})`)
          .setDescription(lines.join('\n'));

        const rows = [];
        for (let i = 0; i < matches.length && rows.length < 2; i += 5) {
          const row = new ActionRowBuilder();
          for (const t of matches.slice(i, i + 5)) {
            row.addComponents(
              new ButtonBuilder()
                .setCustomId(`rticket:archive_dl:${t.ticketId}`)
                .setLabel(`#${String(t.number).padStart(4, '0')}`)
                .setEmoji('📄')
                .setStyle(ButtonStyle.Secondary)
            );
          }
          rows.push(row);
        }

        return interaction.editReply({ embeds: [embed], components: rows });
      }

      if (sub === 'stats') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const config = await store.getGuildConfig(guild.id);
        if (!manager.isStaffFor(interaction.member, config)) {
          return interaction.editReply({ content: '❌ Only ticket staff can view ticket analytics.' });
        }
        const stats = await store.getStats(guild.id);
        return interaction.editReply({ embeds: [manager.buildStatsEmbed(guild, stats)] });
      }

      // --- IN-TICKET COMMANDS ---
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const ticket = await store.getTicketByChannel(guild.id, interaction.channelId);
      if (!ticket) {
        return interaction.editReply({ content: '❌ This command can only be used inside a ticket channel.' });
      }

      const doc = await store.getGuildDoc(guild.id);
      const config = doc.config;
      const category = doc.categories.find((c) => c.id === ticket.categoryId) || null;

      if (sub === 'close') {
        const reason = interaction.options.getString('reason');
        const forceDelete = Boolean(interaction.options.getBoolean('delete'));
        if (forceDelete && !manager.canManageTicket(interaction.member, ticket, config, category)) {
          return interaction.editReply({ content: '❌ Only staff can force-delete a ticket channel.' });
        }
        await manager.closeTicket({
          guild,
          channel: interaction.channel,
          ticket,
          actorUser: interaction.user,
          actorMember: interaction.member,
          reason,
          config,
          category,
          forceDelete,
        });
        return interaction.editReply({
          content:
            forceDelete || config.closeAction === 'delete'
              ? '✅ Ticket closed. Channel will be deleted in 3 seconds.'
              : '🔒 Ticket locked and archived.',
        });
      }

      if (sub === 'reopen') {
        await manager.reopenTicket({
          guild,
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

      if (sub === 'claim') {
        const { claimed } = await manager.claimTicket({
          guild,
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
        return interaction.editReply({ content: claimed ? '✅ Ticket claimed.' : '✅ Ticket unclaimed.' });
      }

      if (sub === 'add' || sub === 'addstaff') {
        const target = interaction.options.getUser('user');
        const asStaff = sub === 'addstaff';
        await manager.addUsersToTicket({
          guild,
          channel: interaction.channel,
          ticket,
          actorMember: interaction.member,
          targetUserIds: [target.id],
          config,
          category,
          asStaff,
        });
        await interaction.channel.send({
          content: `${asStaff ? '🛡️' : '➕'} <@${target.id}> was added ${
            asStaff ? 'as ad-hoc ticket staff ' : ''
          }by <@${interaction.user.id}>.`,
        });
        return interaction.editReply({ content: `✅ Added <@${target.id}>.` });
      }

      if (sub === 'remove') {
        const target = interaction.options.getUser('user');
        await manager.removeUserFromTicket({
          guild,
          channel: interaction.channel,
          ticket,
          actorMember: interaction.member,
          targetUserId: target.id,
          config,
          category,
        });
        await interaction.channel.send({
          content: `➖ <@${target.id}> was removed from this ticket by <@${interaction.user.id}>.`,
        });
        return interaction.editReply({ content: `✅ Removed <@${target.id}>.` });
      }

      if (sub === 'rename') {
        const newName = interaction.options.getString('name');
        const updated = await manager.renameTicket({
          guild,
          channel: interaction.channel,
          ticket,
          actorMember: interaction.member,
          newName,
          config,
          category,
        });
        return interaction.editReply({ content: `✅ Renamed ticket channel to **#${updated.channelName}**.` });
      }

      if (sub === 'priority') {
        const level = interaction.options.getString('level');
        await manager.setTicketPriority({
          guild,
          channel: interaction.channel,
          ticket,
          actorMember: interaction.member,
          priority: level,
          config,
          category,
        });
        const meta = manager.PRIORITY_META[level];
        await interaction.channel.send({
          embeds: [
            new EmbedBuilder()
              .setColor(meta.color)
              .setDescription(`${meta.emoji} Priority set to **${meta.label}** by <@${interaction.user.id}>.`),
          ],
        });
        return interaction.editReply({ content: `✅ Priority set to **${meta.label}**.` });
      }

      if (sub === 'note') {
        const text = interaction.options.getString('text');
        await manager.addInternalNote({
          guild,
          channel: interaction.channel,
          ticket,
          actorMember: interaction.member,
          text,
          config,
          category,
        });
        return interaction.editReply({ content: '📝 Private staff note added.' });
      }

      if (sub === 'reply') {
        const cannedName = interaction.options.getString('name');
        await manager.sendCannedReply({
          guild,
          channel: interaction.channel,
          ticket,
          actorMember: interaction.member,
          cannedName,
          config,
          category,
        });
        return interaction.editReply({ content: `✅ Sent canned response **${cannedName}**.` });
      }

      if (sub === 'summary') {
        const isStaff = manager.canManageTicket(interaction.member, ticket, config, category);
        if (!isStaff && ticket.openerId !== interaction.user.id) {
          return interaction.editReply({ content: '❌ You do not have permission to export this summary.' });
        }
        const attachment = createSummaryAttachment(ticket, {
          guildName: guild.name,
          guildIconUrl: guild.iconURL({ extension: 'png', size: 128 }),
          includeStaffNotes: isStaff,
        });
        return interaction.editReply({
          content: `📄 Interactive HTML Summary for Ticket **#${String(ticket.number).padStart(4, '0')}**:`,
          files: [attachment],
        });
      }

      if (sub === 'info') {
        const isStaff = manager.canManageTicket(interaction.member, ticket, config, category);
        const padded = String(ticket.number).padStart(4, '0');
        const prio = manager.PRIORITY_META[ticket.priority] || manager.PRIORITY_META.normal;
        const infoEmbed = new EmbedBuilder()
          .setColor(prio.color)
          .setTitle(`TICKET INFO • #${padded}`)
          .setDescription(
            [
              `> **Status:** \`${ticket.status.toUpperCase()}\` • **Category:** \`${ticket.categoryName}\``,
              `> **Priority:** ${prio.emoji} \`${prio.label.toUpperCase()}\``,
              `> **Opener:** <@${ticket.openerId}> • **Claimed By:** ${
                ticket.claimedBy ? `<@${ticket.claimedBy}>` : '`Unclaimed`'
              }`,
              `> **Created:** <t:${Math.floor(ticket.createdAt / 1000)}:F>`,
              `> **Last Activity:** <t:${Math.floor((ticket.lastActivity || ticket.createdAt) / 1000)}:R>`,
              ticket.subject ? `> **Subject:** ${ticket.subject}` : null,
              ticket.staffIds?.length
                ? `> **Ad-Hoc Staff:** ${ticket.staffIds.map((id) => `<@${id}>`).join(', ')}`
                : null,
            ]
              .filter(Boolean)
              .join('\n')
          );

        if (isStaff && (ticket.notes || []).length) {
          infoEmbed.addFields({
            name: `Private Staff Notes (${ticket.notes.length})`,
            value: ticket.notes
              .slice(-5)
              .map((n) => `• **${n.authorName}** (<t:${Math.floor(n.at / 1000)}:R>): ${n.text}`)
              .join('\n')
              .slice(0, 1024),
          });
        }

        return interaction.editReply({ embeds: [infoEmbed] });
      }
    } catch (err) {
      console.error(`[TicketCommand] /ticket ${sub} error:`, err);
      const msg = `❌ ${err.message || 'An unexpected error occurred.'}`;
      if (interaction.deferred) return interaction.editReply({ content: msg }).catch(() => {});
      if (interaction.replied) return interaction.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      return interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  },
};
