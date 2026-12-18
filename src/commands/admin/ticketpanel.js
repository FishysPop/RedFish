const {
  SlashCommandBuilder,
  PermissionsBitField,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');
const { resolveColor, buildPanelPayload } = require('../../utils/ticketPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticketpanel')
    .setDescription('Create, customize, link, preview, and deploy multiple ticket panels')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Create a new named ticket panel')
        .addStringOption((opt) => opt.setName('name').setDescription('Panel name').setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('Selector style')
            .addChoices({ name: 'Dropdown Menu', value: 'select' }, { name: 'Buttons', value: 'buttons' })
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('edit')
        .setDescription('Edit panel title, description, color, images, placeholder, or header text')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel to edit').setAutocomplete(true).setRequired(true)
        )
        .addStringOption((opt) => opt.setName('title').setDescription('Embed title'))
        .addStringOption((opt) => opt.setName('description').setDescription('Embed description'))
        .addStringOption((opt) => opt.setName('color').setDescription('Hex color e.g. #e66229'))
        .addStringOption((opt) => opt.setName('banner').setDescription('Banner image URL'))
        .addStringOption((opt) => opt.setName('thumbnail').setDescription('Thumbnail image URL'))
        .addStringOption((opt) => opt.setName('footer').setDescription('Footer text'))
        .addStringOption((opt) => opt.setName('placeholder').setDescription('Dropdown placeholder text'))
        .addStringOption((opt) => opt.setName('header').setDescription('Plain text above embed'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('mode')
        .setDescription('Switch panel between Buttons and Dropdown mode')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel name').setAutocomplete(true).setRequired(true)
        )
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('Interaction mode')
            .addChoices({ name: 'Dropdown Menu', value: 'select' }, { name: 'Buttons', value: 'buttons' })
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('add-category')
        .setDescription('Link a ticket category to a panel')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel name').setAutocomplete(true).setRequired(true)
        )
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Category to link').setAutocomplete(true).setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove-category')
        .setDescription('Unlink a ticket category from a panel')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel name').setAutocomplete(true).setRequired(true)
        )
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Category to unlink').setAutocomplete(true).setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('publish')
        .setDescription('Publish (or update in-place) a ticket panel to a channel')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel to publish').setAutocomplete(true).setRequired(true)
        )
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Target text or announcement channel')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('preview')
        .setDescription('Preview how a panel looks ephemerally')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel to preview').setAutocomplete(true).setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('embed-json')
        .setDescription('Set raw Discord Embed JSON on a panel (pass "clear" to remove)')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel name').setAutocomplete(true).setRequired(true)
        )
        .addStringOption((opt) => opt.setName('json').setDescription('Raw JSON string or "clear"').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('add-field')
        .setDescription('Add a field to a panel embed')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel name').setAutocomplete(true).setRequired(true)
        )
        .addStringOption((opt) => opt.setName('name').setDescription('Field title').setRequired(true))
        .addStringOption((opt) => opt.setName('value').setDescription('Field value').setRequired(true))
        .addBooleanOption((opt) => opt.setName('inline').setDescription('Display inline?'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('clear-fields')
        .setDescription('Remove all custom fields from a panel embed')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel name').setAutocomplete(true).setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('Delete a ticket panel configuration')
        .addStringOption((opt) =>
          opt.setName('panel').setDescription('Panel to delete').setAutocomplete(true).setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List all configured ticket panels')),

  autocompleteRun: async (interaction) => {
    if (!interaction.inGuild()) return;
    const focused = interaction.options.getFocused(true);
    const val = String(focused.value || '').toLowerCase();

    if (focused.name === 'panel') {
      const panels = await store.listPanels(interaction.guildId);
      return interaction.respond(
        panels
          .filter((p) => p.name.toLowerCase().includes(val))
          .slice(0, 25)
          .map((p) => ({ name: p.name.slice(0, 100), value: p.id }))
      );
    }
    if (focused.name === 'category') {
      const cats = await store.listCategories(interaction.guildId);
      return interaction.respond(
        cats
          .filter((c) => c.name.toLowerCase().includes(val))
          .slice(0, 25)
          .map((c) => ({ name: c.name.slice(0, 100), value: c.id }))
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
    const sub = interaction.options.getSubcommand();

    try {
      if (sub === 'create') {
        const panel = await store.createPanel(guild.id, {
          name: interaction.options.getString('name'),
          mode: interaction.options.getString('mode') || 'select',
        });
        return interaction.editReply({
          content: `✅ Created panel **${panel.name}** (\`${panel.mode === 'buttons' ? 'BUTTONS' : 'DROPDOWN'}\`). Publish it with \`/ticketpanel publish\` or customize in \`/ticket setup\`.`,
        });
      }

      if (sub === 'list') {
        const panels = await store.listPanels(guild.id);
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(manager.COLORS.dark)
              .setTitle(`TICKET PANELS (${panels.length})`)
              .setDescription(
                panels.length
                  ? panels
                      .map(
                        (p) =>
                          `> **${p.name}** — Mode: \`${p.mode === 'buttons' ? 'BUTTONS' : 'DROPDOWN'}\` • ${
                            p.channelId ? `Live in <#${p.channelId}>` : 'Not published'
                          }`
                      )
                      .join('\n')
                  : 'No panels created yet.'
              ),
          ],
        });
      }

      const panelRef = interaction.options.getString('panel');
      const panel = await store.getPanel(guild.id, panelRef);
      if (!panel) return interaction.editReply({ content: '❌ Panel not found.' });

      if (sub === 'edit') {
        const patch = {};
        const embedPatch = {};
        const title = interaction.options.getString('title');
        const description = interaction.options.getString('description');
        const color = interaction.options.getString('color');
        const banner = interaction.options.getString('banner');
        const thumbnail = interaction.options.getString('thumbnail');
        const footer = interaction.options.getString('footer');
        const placeholder = interaction.options.getString('placeholder');
        const header = interaction.options.getString('header');

        if (title !== null) embedPatch.title = title;
        if (description !== null) embedPatch.description = description;
        if (color !== null) embedPatch.color = resolveColor(color, store.BRAND_COLOR);
        if (banner !== null) embedPatch.image = banner;
        if (thumbnail !== null) embedPatch.thumbnail = thumbnail;
        if (footer !== null) embedPatch.footer = footer;
        if (Object.keys(embedPatch).length) patch.embed = embedPatch;
        if (placeholder !== null) patch.selectPlaceholder = placeholder;
        if (header !== null) patch.content = header;

        await store.updatePanel(guild.id, panel.id, patch);
        await manager.refreshPanel(guild, panel.id);
        return interaction.editReply({ content: `✅ Updated panel **${panel.name}** and refreshed any live message.` });
      }

      if (sub === 'mode') {
        const mode = interaction.options.getString('mode');
        await store.updatePanel(guild.id, panel.id, { mode });
        await manager.refreshPanel(guild, panel.id);
        return interaction.editReply({
          content: `✅ Switched **${panel.name}** to \`${mode === 'buttons' ? 'BUTTONS' : 'DROPDOWN'}\` mode.`,
        });
      }

      if (sub === 'add-category' || sub === 'remove-category') {
        const cat = await store.getCategory(guild.id, interaction.options.getString('category'));
        if (!cat) return interaction.editReply({ content: '❌ Category not found.' });
        const current = Array.isArray(panel.categoryIds) ? panel.categoryIds : [];
        const next =
          sub === 'add-category'
            ? [...new Set([...current, cat.id])]
            : current.filter((id) => id !== cat.id);
        await store.updatePanel(guild.id, panel.id, { categoryIds: next });
        await manager.refreshPanel(guild, panel.id);
        return interaction.editReply({
          content:
            sub === 'add-category'
              ? `✅ Linked **${cat.name}** to **${panel.name}**.`
              : `✅ Unlinked **${cat.name}** from **${panel.name}**.`,
        });
      }

      if (sub === 'publish') {
        const channel = interaction.options.getChannel('channel');
        const { updated } = await manager.publishPanel(guild, panel.id, channel);
        return interaction.editReply({
          content: updated
            ? `✅ Updated existing live panel **${panel.name}** in <#${channel.id}>.`
            : `✅ Published panel **${panel.name}** to <#${channel.id}>.`,
        });
      }

      if (sub === 'preview') {
        const categories = await store.listCategories(guild.id);
        const payload = buildPanelPayload(panel, categories);
        return interaction.editReply({
          content: payload.content || '*Panel Preview:*',
          embeds: payload.embeds,
          components: payload.components,
        });
      }

      if (sub === 'embed-json') {
        const raw = interaction.options.getString('json').trim();
        if (raw.toLowerCase() === 'clear') {
          await store.updatePanel(guild.id, panel.id, { embedJson: null });
          await manager.refreshPanel(guild, panel.id);
          return interaction.editReply({ content: `✅ Cleared custom Embed JSON on **${panel.name}**.` });
        }
        try {
          JSON.parse(raw);
        } catch {
          return interaction.editReply({ content: '❌ Invalid JSON syntax.' });
        }
        await store.updatePanel(guild.id, panel.id, { embedJson: raw });
        await manager.refreshPanel(guild, panel.id);
        return interaction.editReply({ content: `✅ Applied custom Embed JSON to **${panel.name}**.` });
      }

      if (sub === 'add-field') {
        const fields = [
          ...(panel.embed?.fields || []),
          {
            name: interaction.options.getString('name'),
            value: interaction.options.getString('value'),
            inline: Boolean(interaction.options.getBoolean('inline')),
          },
        ].slice(0, 25);
        await store.updatePanel(guild.id, panel.id, { embed: { fields } });
        await manager.refreshPanel(guild, panel.id);
        return interaction.editReply({ content: `✅ Added field to **${panel.name}** (${fields.length} total).` });
      }

      if (sub === 'clear-fields') {
        await store.updatePanel(guild.id, panel.id, { embed: { fields: [] } });
        await manager.refreshPanel(guild, panel.id);
        return interaction.editReply({ content: `✅ Cleared all embed fields on **${panel.name}**.` });
      }

      if (sub === 'delete') {
        await store.deletePanel(guild.id, panel.id);
        return interaction.editReply({ content: `✅ Deleted panel **${panel.name}**.` });
      }
    } catch (err) {
      return interaction.editReply({ content: `❌ ${err.message || 'Panel operation failed.'}` });
    }
  },
};
