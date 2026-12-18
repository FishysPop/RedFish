const {
  SlashCommandBuilder,
  PermissionsBitField,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');
const { resolveColor, formatHexColor } = require('../../utils/ticketPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticketconfig')
    .setDescription('Power-user configuration for RedFish tickets (staff, controls, canned, blacklist, categories)')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('View full server ticket configuration and control buttons')
    )
    .addSubcommand((sub) =>
      sub
        .setName('controls')
        .setDescription('Customize an in-ticket control button')
        .addStringOption((opt) =>
          opt
            .setName('button')
            .setDescription('Which control button to customize')
            .addChoices(
              { name: 'Claim / Unclaim', value: 'claim' },
              { name: 'Add User', value: 'addUser' },
              { name: 'Add Ad-Hoc Staff', value: 'addStaff' },
              { name: 'Remove User', value: 'removeUser' },
              { name: 'Priority', value: 'priority' },
              { name: 'Rename', value: 'rename' },
              { name: 'Internal Note', value: 'note' },
              { name: 'HTML Summary', value: 'summary' },
              { name: 'Close', value: 'close' }
            )
            .setRequired(true)
        )
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Show or hide this button'))
        .addStringOption((opt) => opt.setName('label').setDescription('Custom button label'))
        .addStringOption((opt) => opt.setName('emoji').setDescription('Custom emoji (or "none" to clear)'))
        .addStringOption((opt) =>
          opt
            .setName('style')
            .setDescription('Button color style')
            .addChoices(
              { name: 'Primary (Blurple)', value: 'primary' },
              { name: 'Secondary (Gray)', value: 'secondary' },
              { name: 'Success (Green)', value: 'success' },
              { name: 'Danger (Red)', value: 'danger' }
            )
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('staff')
        .setDescription('Manage global ticket staff roles')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Add a global staff role')
            .addRoleOption((opt) => opt.setName('role').setDescription('Staff role').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Remove a global staff role')
            .addRoleOption((opt) => opt.setName('role').setDescription('Staff role').setRequired(true))
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List global staff roles'))
    )
    .addSubcommandGroup((group) =>
      group
        .setName('blacklist')
        .setDescription('Block or unblock users from opening tickets')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Blacklist a user from opening tickets')
            .addUserOption((opt) => opt.setName('user').setDescription('User to blacklist').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason (optional)'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Remove a user from the ticket blacklist')
            .addUserOption((opt) => opt.setName('user').setDescription('User to unblock').setRequired(true))
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List blacklisted users'))
    )
    .addSubcommandGroup((group) =>
      group
        .setName('canned')
        .setDescription('Manage reusable canned staff replies')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Create a canned response')
            .addStringOption((opt) => opt.setName('name').setDescription('Short trigger name').setRequired(true))
            .addStringOption((opt) => opt.setName('content').setDescription('Response text (max 2000 chars)').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Delete a canned response')
            .addStringOption((opt) =>
              opt.setName('name').setDescription('Canned response name').setAutocomplete(true).setRequired(true)
            )
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List all canned responses'))
    )
    .addSubcommandGroup((group) =>
      group
        .setName('category')
        .setDescription('Create or edit ticket categories via slash command')
        .addSubcommand((sub) =>
          sub
            .setName('create')
            .setDescription('Create a new ticket category')
            .addStringOption((opt) => opt.setName('name').setDescription('Category name').setRequired(true))
            .addStringOption((opt) => opt.setName('description').setDescription('Dropdown description'))
            .addStringOption((opt) => opt.setName('emoji').setDescription('Emoji'))
            .addStringOption((opt) => opt.setName('naming').setDescription('Naming format e.g. support-{number}'))
            .addChannelOption((opt) =>
              opt
                .setName('parent')
                .setDescription('Discord category for tickets')
                .addChannelTypes(ChannelType.GuildCategory)
            )
            .addRoleOption((opt) => opt.setName('support-role').setDescription('Dedicated support role'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('edit')
            .setDescription('Edit an existing ticket category')
            .addStringOption((opt) =>
              opt.setName('category').setDescription('Category to edit').setAutocomplete(true).setRequired(true)
            )
            .addStringOption((opt) => opt.setName('name').setDescription('New name'))
            .addStringOption((opt) => opt.setName('description').setDescription('New description'))
            .addStringOption((opt) => opt.setName('emoji').setDescription('Emoji'))
            .addStringOption((opt) => opt.setName('color').setDescription('Hex color e.g. #e66229'))
            .addStringOption((opt) => opt.setName('welcome-title').setDescription('Custom welcome embed title'))
            .addStringOption((opt) => opt.setName('welcome-message').setDescription('Custom welcome embed message'))
            .addStringOption((opt) => opt.setName('naming').setDescription('Channel naming format'))
            .addChannelOption((opt) =>
              opt
                .setName('parent')
                .setDescription('Open Discord category')
                .addChannelTypes(ChannelType.GuildCategory)
            )
            .addChannelOption((opt) =>
              opt
                .setName('closed-parent')
                .setDescription('Closed/Archive Discord category')
                .addChannelTypes(ChannelType.GuildCategory)
            )
            .addBooleanOption((opt) => opt.setName('ping-staff').setDescription('Ping staff roles on ticket open'))
            .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable category'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('delete')
            .setDescription('Delete a ticket category')
            .addStringOption((opt) =>
              opt.setName('category').setDescription('Category to delete').setAutocomplete(true).setRequired(true)
            )
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('List all configured ticket categories'))
    ),

  autocompleteRun: async (interaction) => {
    if (!interaction.inGuild()) return;
    const focused = interaction.options.getFocused(true);
    const val = String(focused.value || '').toLowerCase();

    if (focused.name === 'category') {
      const cats = await store.listCategories(interaction.guildId);
      return interaction.respond(
        cats
          .filter((c) => c.name.toLowerCase().includes(val))
          .slice(0, 25)
          .map((c) => ({ name: c.name.slice(0, 100), value: c.id }))
      );
    }
    if (focused.name === 'name') {
      const canned = await store.listCanned(interaction.guildId);
      return interaction.respond(
        canned
          .filter((c) => c.name.toLowerCase().includes(val))
          .slice(0, 25)
          .map((c) => ({ name: c.name.slice(0, 100), value: c.name.slice(0, 100) }))
      );
    }
  },

  run: async ({ interaction }) => {
    if (!interaction.inGuild()) {
      return interaction.reply({ content: 'Server-only command.', flags: MessageFlags.Ephemeral });
    }
    if (!manager.isTicketAdmin(interaction.member)) {
      return interaction.reply({
        content: '❌ You need **Manage Server** or **Administrator** permission.',
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guild = interaction.guild;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    try {
      if (!group && sub === 'view') {
        const doc = await store.getGuildDoc(guild.id);
        const c = doc.config;
        const controls = store.normalizeControls(c.controls);
        const ctrlLines = store.CONTROL_KEYS.map(
          (k) => `\`${controls[k].enabled ? 'ON ' : 'OFF'}\` ${controls[k].label} (${controls[k].style})`
        ).join('\n');

        const embed = new EmbedBuilder()
          .setColor(manager.COLORS.brand)
          .setTitle(`${guild.name.toUpperCase()} — TICKET CONFIGURATION`)
          .setDescription(
            [
              `> **Status:** \`${doc.enabled ? 'ENABLED' : 'DISABLED'}\``,
              `> **Staff Roles:** ${c.staffRoleIds.length ? c.staffRoleIds.map((id) => `<@&${id}>`).join(', ') : 'None'}`,
              `> **Open Category:** ${c.defaultCategoryChannelId ? `<#${c.defaultCategoryChannelId}>` : 'Root'} • **Closed Category:** ${
                c.closedCategoryChannelId ? `<#${c.closedCategoryChannelId}>` : 'None'
              }`,
              `> **Summary Channel:** ${c.summaryChannelId ? `<#${c.summaryChannelId}>` : 'Not set'} • **Audit Log:** ${
                c.logChannelId ? `<#${c.logChannelId}>` : 'Not set'
              }`,
              `> **Limits:** Max Open \`${c.maxOpenPerUser || 'Unlimited'}\` • Auto-Close \`${
                c.autoCloseHours ? `${c.autoCloseHours}h` : 'OFF'
              }\` • On Close \`${c.closeAction.toUpperCase()}\``,
              `> **Totals:** \`${doc.categories.length}\` categories • \`${doc.panels.length}\` panels • \`${doc.canned.length}\` canned • \`${doc.blacklist.length}\` blacklisted`,
            ].join('\n')
          )
          .addFields({ name: 'In-Ticket Control Buttons', value: ctrlLines });
        return interaction.editReply({ embeds: [embed] });
      }

      if (!group && sub === 'controls') {
        const key = interaction.options.getString('button');
        const patch = {};
        const enabled = interaction.options.getBoolean('enabled');
        const label = interaction.options.getString('label');
        const emoji = interaction.options.getString('emoji');
        const style = interaction.options.getString('style');
        if (enabled !== null) patch.enabled = enabled;
        if (label !== null) patch.label = label.slice(0, 80);
        if (emoji !== null) patch.emoji = emoji.toLowerCase() === 'none' ? null : emoji;
        if (style !== null) patch.style = style;

        const updated = await store.updateControl(guild.id, key, patch);
        return interaction.editReply({
          content: `✅ Updated **${key}** button: \`${updated.enabled ? 'ENABLED' : 'DISABLED'}\` • Label: \`${
            updated.label
          }\` • Style: \`${updated.style}\``,
        });
      }

      if (group === 'staff') {
        const config = await store.getGuildConfig(guild.id);
        if (sub === 'add') {
          const role = interaction.options.getRole('role');
          const next = [...new Set([...config.staffRoleIds, role.id])];
          await store.updateGuildConfig(guild.id, { staffRoleIds: next });
          return interaction.editReply({ content: `✅ Added <@&${role.id}> to global ticket staff roles.` });
        }
        if (sub === 'remove') {
          const role = interaction.options.getRole('role');
          const next = config.staffRoleIds.filter((id) => id !== role.id);
          await store.updateGuildConfig(guild.id, { staffRoleIds: next });
          return interaction.editReply({ content: `✅ Removed <@&${role.id}> from global ticket staff roles.` });
        }
        return interaction.editReply({
          content: config.staffRoleIds.length
            ? `**Global Ticket Staff Roles:** ${config.staffRoleIds.map((id) => `<@&${id}>`).join(', ')}`
            : 'No global staff roles configured.',
        });
      }

      if (group === 'blacklist') {
        if (sub === 'add') {
          const user = interaction.options.getUser('user');
          const reason = interaction.options.getString('reason');
          await store.addBlacklist(guild.id, user.id, reason, interaction.user.id);
          return interaction.editReply({
            content: `✅ Blacklisted <@${user.id}> from opening tickets.${reason ? ` Reason: ${reason}` : ''}`,
          });
        }
        if (sub === 'remove') {
          const user = interaction.options.getUser('user');
          const removed = await store.removeBlacklist(guild.id, user.id);
          return interaction.editReply({
            content: removed ? `✅ Removed <@${user.id}> from the blacklist.` : 'That user is not blacklisted.',
          });
        }
        const list = await store.listBlacklist(guild.id);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(manager.COLORS.dark)
              .setTitle(`TICKET BLACKLIST (${list.length})`)
              .setDescription(
                list.length
                  ? list.map((b) => `> <@${b.userId}> — ${b.reason || '*No reason*'}`).join('\n')
                  : 'No users are blacklisted.'
              ),
          ],
        });
      }

      if (group === 'canned') {
        if (sub === 'add') {
          const name = interaction.options.getString('name');
          const content = interaction.options.getString('content');
          const created = await store.addCanned(guild.id, name, content);
          return interaction.editReply({ content: `✅ Saved canned response **${created.name}**. Use it with \`/ticket reply\`.` });
        }
        if (sub === 'remove') {
          const name = interaction.options.getString('name');
          const removed = await store.removeCanned(guild.id, name);
          return interaction.editReply({
            content: removed ? `✅ Removed canned response **${removed.name}**.` : 'Canned response not found.',
          });
        }
        const list = await store.listCanned(guild.id);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(manager.COLORS.dark)
              .setTitle(`CANNED RESPONSES (${list.length})`)
              .setDescription(
                list.length
                  ? list.map((c) => `> **${c.name}** — ${c.content.slice(0, 80)}${c.content.length > 80 ? '…' : ''}`).join('\n')
                  : 'No canned responses configured yet. Add one with `/ticketconfig canned add`.'
              ),
          ],
        });
      }

      if (group === 'category') {
        if (sub === 'create') {
          const role = interaction.options.getRole('support-role');
          const parent = interaction.options.getChannel('parent');
          const created = await store.createCategory(guild.id, {
            name: interaction.options.getString('name'),
            description: interaction.options.getString('description') || '',
            emoji: interaction.options.getString('emoji') || null,
            namingFormat: interaction.options.getString('naming') || 'ticket-{number}',
            categoryChannelId: parent?.id || null,
            supportRoleIds: role ? [role.id] : [],
          });
          await manager.refreshPanelsForCategory(guild, created.id);
          return interaction.editReply({ content: `✅ Created category **${created.name}** (\`${created.namingFormat}\`).` });
        }

        if (sub === 'edit') {
          const target = interaction.options.getString('category');
          const patch = {};
          const name = interaction.options.getString('name');
          const description = interaction.options.getString('description');
          const emoji = interaction.options.getString('emoji');
          const color = interaction.options.getString('color');
          const welcomeTitle = interaction.options.getString('welcome-title');
          const welcomeMessage = interaction.options.getString('welcome-message');
          const naming = interaction.options.getString('naming');
          const parent = interaction.options.getChannel('parent');
          const closedParent = interaction.options.getChannel('closed-parent');
          const pingStaff = interaction.options.getBoolean('ping-staff');
          const enabled = interaction.options.getBoolean('enabled');

          if (name !== null) patch.name = name;
          if (description !== null) patch.description = description;
          if (emoji !== null) patch.emoji = emoji.toLowerCase() === 'none' ? null : emoji;
          if (color !== null) patch.color = resolveColor(color, store.BRAND_COLOR);
          if (welcomeTitle !== null) patch.welcomeTitle = welcomeTitle;
          if (welcomeMessage !== null) patch.welcomeMessage = welcomeMessage;
          if (naming !== null) patch.namingFormat = naming;
          if (parent !== null) patch.categoryChannelId = parent.id;
          if (closedParent !== null) patch.closedCategoryChannelId = closedParent.id;
          if (pingStaff !== null) patch.pingStaff = pingStaff;
          if (enabled !== null) patch.enabled = enabled;

          const updated = await store.updateCategory(guild.id, target, patch);
          await manager.refreshPanelsForCategory(guild, updated.id);
          return interaction.editReply({
            content: `✅ Updated category **${updated.name}** (Color: \`${formatHexColor(updated.color)}\`). Live panels refreshed.`,
          });
        }

        if (sub === 'delete') {
          const target = interaction.options.getString('category');
          const deleted = await store.deleteCategory(guild.id, target);
          if (!deleted) return interaction.editReply({ content: '❌ Category not found.' });
          const panels = await store.listPanels(guild.id);
          await Promise.all(panels.map((p) => manager.refreshPanel(guild, p.id).catch(() => {})));
          return interaction.editReply({ content: `✅ Deleted category **${deleted.name}**.` });
        }

        const list = await store.listCategories(guild.id);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(manager.COLORS.dark)
              .setTitle(`TICKET CATEGORIES (${list.length})`)
              .setDescription(
                list.length
                  ? list
                      .map(
                        (c) =>
                          `> ${c.enabled === false ? '`OFF`' : '`ON `'} ${c.emoji ? `${c.emoji} ` : ''}**${c.name}** — \`${
                            c.namingFormat
                          }\` • Qs: \`${(c.questions || []).length}\``
                      )
                      .join('\n')
                  : 'No categories configured yet.'
              ),
          ],
        });
      }
    } catch (err) {
      return interaction.editReply({ content: `❌ ${err.message || 'Failed to update configuration.'}` });
    }
  },
};
