const {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} = require('discord.js');
const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');
const setup = require('../../utils/ticketSetupPanel');
const { resolveColor, buildPanelPayload, formatHexColor } = require('../../utils/ticketPanels');

async function replyOrUpdate(interaction, payload) {
  if (interaction.isModalSubmit()) {
    if (interaction.message && typeof interaction.update === 'function') {
      try {
        return await interaction.update(payload);
      } catch {
        // Fall back to ephemeral reply if modal wasn't triggered from an updatable message
      }
    }
    return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
  }
  return interaction.update(payload);
}

async function safeSetupError(interaction, msg) {
  const payload = { content: `❌ ${msg}`, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) {
    return interaction.followUp(payload).catch(() => {});
  }
  return interaction.reply(payload).catch(() => {});
}

function textInput(id, label, style, { required = false, value = '', placeholder = '', maxLength = 1000 } = {}) {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label.slice(0, 45))
    .setStyle(style)
    .setRequired(required)
    .setMaxLength(maxLength);
  if (value) input.setValue(String(value).slice(0, maxLength));
  if (placeholder) input.setPlaceholder(placeholder.slice(0, 100));
  return new ActionRowBuilder().addComponents(input);
}

module.exports = async (interaction) => {
  const id = interaction.customId;
  if (!id || !id.startsWith('rtsetup:')) return;
  if (!interaction.inGuild()) return;

  if (!manager.isTicketAdmin(interaction.member)) {
    return safeSetupError(interaction, 'Only server administrators (Manage Server / Administrator) can edit ticket settings.');
  }

  const guild = interaction.guild;
  const parts = id.split(':');
  const section = parts[1];
  const action = parts[2];
  const targetId = parts[3];

  try {
    // --- Navigation ---
    if (interaction.isButton() && section === 'nav') {
      if (action === 'home') return replyOrUpdate(interaction, await setup.buildSetupDashboard(guild));
      if (action === 'staff') return replyOrUpdate(interaction, await setup.buildStaffView(guild));
      if (action === 'channels') return replyOrUpdate(interaction, await setup.buildChannelsView(guild));
      if (action === 'categories') return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
      if (action === 'panels') return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
      if (action === 'controls') return replyOrUpdate(interaction, await setup.buildControlsView(guild));
      if (action === 'limits') return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      if (action === 'deploy') return replyOrUpdate(interaction, await setup.buildDeployQuickView(guild));
    }

    if (interaction.isButton() && section === 'close') {
      return interaction.update({ content: '✅ Setup dashboard closed.', embeds: [], components: [] });
    }

    // --- 1-Click Quick Setup from Dashboard ---
    if (interaction.isButton() && section === 'quick_setup') {
      await interaction.deferUpdate();
      await manager.runQuickSetup(guild, { botUserId: interaction.client.user.id });
      return interaction.editReply(await setup.buildSetupDashboard(guild));
    }

    // --- Staff & Roles ---
    if (interaction.isButton() && section === 'staff' && action === 'clear') {
      await store.updateGuildConfig(guild.id, { staffRoleIds: [] });
      return replyOrUpdate(interaction, await setup.buildStaffView(guild));
    }

    if (interaction.isRoleSelectMenu() && section === 'select' && action === 'staff') {
      await store.updateGuildConfig(guild.id, { staffRoleIds: interaction.values });
      return replyOrUpdate(interaction, await setup.buildStaffView(guild));
    }

    // --- Channels & Routing ---
    if (interaction.isButton() && section === 'chan') {
      if (action === 'clear_open') await store.updateGuildConfig(guild.id, { defaultCategoryChannelId: null });
      if (action === 'clear_closed') await store.updateGuildConfig(guild.id, { closedCategoryChannelId: null });
      if (action === 'clear_summary') await store.updateGuildConfig(guild.id, { summaryChannelId: null });
      if (action === 'clear_logs') await store.updateGuildConfig(guild.id, { logChannelId: null });
      return replyOrUpdate(interaction, await setup.buildChannelsView(guild));
    }

    if (interaction.isChannelSelectMenu() && section === 'select') {
      const picked = interaction.values[0] || null;
      if (action === 'open_cat') {
        await store.updateGuildConfig(guild.id, { defaultCategoryChannelId: picked });
        return replyOrUpdate(interaction, await setup.buildChannelsView(guild));
      }
      if (action === 'closed_cat') {
        await store.updateGuildConfig(guild.id, { closedCategoryChannelId: picked });
        return replyOrUpdate(interaction, await setup.buildChannelsView(guild));
      }
      if (action === 'summary_chan') {
        await store.updateGuildConfig(guild.id, { summaryChannelId: picked });
        return replyOrUpdate(interaction, await setup.buildChannelsView(guild));
      }
      if (action === 'log_chan') {
        await store.updateGuildConfig(guild.id, { logChannelId: picked });
        return replyOrUpdate(interaction, await setup.buildChannelsView(guild));
      }
      if (action === 'cat_parent') {
        await store.updateCategory(guild.id, targetId, { categoryChannelId: picked });
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }
      if (action === 'panel_deploy') {
        if (!picked) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, targetId));
        const targetChannel = await guild.channels.fetch(picked).catch(() => null);
        if (!targetChannel || !targetChannel.isTextBased()) {
          return safeSetupError(interaction, 'Selected channel is not accessible.');
        }
        await interaction.deferUpdate();
        const { updated } = await manager.publishPanel(guild, targetId, targetChannel);
        await interaction.editReply(await setup.buildPanelBuilder(guild, targetId));
        return interaction.followUp({
          content: updated
            ? `✅ Updated live panel in <#${targetChannel.id}>.`
            : `✅ Deployed ticket panel to <#${targetChannel.id}>.`,
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    // --- Categories ---
    if (interaction.isStringSelectMenu() && section === 'select' && action === 'cat_edit') {
      return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, interaction.values[0]));
    }

    if (interaction.isRoleSelectMenu() && section === 'select' && action === 'cat_roles') {
      await store.updateCategory(guild.id, targetId, { supportRoleIds: interaction.values });
      return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
    }

    if (interaction.isButton() && section === 'cat') {
      if (action === 'add') {
        const modal = new ModalBuilder().setCustomId('rtsetup:modal:cat_add').setTitle('Add Ticket Category');
        modal.addComponents(
          textInput('name', 'Category Name', TextInputStyle.Short, { required: true, placeholder: 'e.g. Billing Support', maxLength: 80 }),
          textInput('description', 'Short Description (shown in dropdown)', TextInputStyle.Short, { placeholder: 'Questions about invoices or orders', maxLength: 100 }),
          textInput('naming', 'Channel Naming Format', TextInputStyle.Short, { value: 'ticket-{number}', placeholder: '{number}, {user}, {category}', maxLength: 64 }),
          textInput('emoji', 'Emoji (optional)', TextInputStyle.Short, { placeholder: '💬 or <:name:id>', maxLength: 64 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'defaults') {
        const config = await store.getGuildConfig(guild.id);
        for (const def of store.DEFAULT_CATEGORIES) {
          if (await store.getCategory(guild.id, def.name)) continue;
          await store.createCategory(guild.id, { ...def, categoryChannelId: config.defaultCategoryChannelId });
        }
        const panels = await store.listPanels(guild.id);
        await Promise.all(panels.map((p) => manager.refreshPanel(guild, p.id).catch(() => {})));
        return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
      }

      if (action === 'view') {
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }

      if (action === 'toggle') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        await store.updateCategory(guild.id, cat.id, { enabled: cat.enabled === false });
        await manager.refreshPanelsForCategory(guild, cat.id);
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, cat.id));
      }

      if (action === 'toggle_ping') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        await store.updateCategory(guild.id, cat.id, { pingStaff: cat.pingStaff === false });
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, cat.id));
      }

      if (action === 'clear_roles') {
        await store.updateCategory(guild.id, targetId, { supportRoleIds: [] });
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }

      if (action === 'edit_basic') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:cat_basic:${cat.id}`)
          .setTitle(`Edit ${cat.name.slice(0, 35)}`);
        modal.addComponents(
          textInput('name', 'Category Name', TextInputStyle.Short, { required: true, value: cat.name, maxLength: 80 }),
          textInput('description', 'Description', TextInputStyle.Short, { value: cat.description || '', maxLength: 100 }),
          textInput('naming', 'Channel Naming Format', TextInputStyle.Short, { value: cat.namingFormat || 'ticket-{number}', maxLength: 64 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'edit_look') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:cat_look:${cat.id}`)
          .setTitle('Category Appearance & Welcome');
        modal.addComponents(
          textInput('emoji', 'Emoji (Unicode or <:name:id>)', TextInputStyle.Short, { value: cat.emoji || '', maxLength: 64 }),
          textInput('label_style', 'Button Label | Style (primary/success/danger)', TextInputStyle.Short, {
            value: `${cat.buttonLabel || cat.name} | ${cat.buttonStyle || 'primary'}`,
            maxLength: 100,
          }),
          textInput('color', 'Accent Hex Color', TextInputStyle.Short, { value: formatHexColor(cat.color), maxLength: 16 }),
          textInput('welcome_title', 'Welcome Embed Title', TextInputStyle.Short, { value: cat.welcomeTitle || '', maxLength: 128 }),
          textInput('welcome_msg', 'Welcome Embed Message', TextInputStyle.Paragraph, { value: cat.welcomeMessage || '', maxLength: 1500 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'edit_questions') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        const qs = cat.questions || [];
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:cat_questions:${cat.id}`)
          .setTitle('Intake Questions (Max 45 chars each)');
        for (let i = 0; i < 5; i += 1) {
          const existing = qs[i];
          const val = existing
            ? `${existing.label}${existing.style === 'short' ? ' [short]' : ''}${existing.required === false ? ' [optional]' : ''}`
            : '';
          modal.addComponents(
            textInput(`q_${i}`, `Question ${i + 1} (blank = remove)`, TextInputStyle.Short, {
              value: val,
              placeholder: 'Add [short] or [optional] at the end if desired',
              maxLength: 70,
            })
          );
        }
        return interaction.showModal(modal);
      }

      if (action === 'edit_overrides') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:cat_overrides:${cat.id}`)
          .setTitle('Category Limits & Priority');
        modal.addComponents(
          textInput('max_open', 'Max Open Per User (blank = guild default)', TextInputStyle.Short, {
            value: cat.maxOpenPerUser != null ? String(cat.maxOpenPerUser) : '',
            placeholder: '0 = unlimited, 1-25',
            maxLength: 5,
          }),
          textInput('auto_close', 'Auto-Close Hours (blank = guild default)', TextInputStyle.Short, {
            value: cat.autoCloseHours != null ? String(cat.autoCloseHours) : '',
            placeholder: '0 = off, 1-720',
            maxLength: 5,
          }),
          textInput('priority', 'Default Priority (low / normal / high / urgent)', TextInputStyle.Short, {
            value: cat.defaultPriority || 'normal',
            maxLength: 16,
          })
        );
        return interaction.showModal(modal);
      }

      if (action === 'delete_prompt') {
        const cat = await store.getCategory(guild.id, targetId);
        if (!cat) return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
        return replyOrUpdate(interaction, setup.buildCategoryDeleteConfirm(cat));
      }

      if (action === 'delete_confirm') {
        await store.deleteCategory(guild.id, targetId);
        const panels = await store.listPanels(guild.id);
        await Promise.all(panels.map((p) => manager.refreshPanel(guild, p.id).catch(() => {})));
        return replyOrUpdate(interaction, await setup.buildCategoriesView(guild));
      }
    }

    // --- Panels ---
    if (interaction.isStringSelectMenu() && section === 'select') {
      if (action === 'panel_switch') {
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, interaction.values[0]));
      }
      if (action === 'panel_cats') {
        await store.updatePanel(guild.id, targetId, { categoryIds: interaction.values });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildPanelCategoriesView(guild, targetId));
      }
      if (action === 'field_remove') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        const idx = parseInt(interaction.values[0], 10);
        const fields = [...(panel.embed?.fields || [])];
        if (idx >= 0 && idx < fields.length) fields.splice(idx, 1);
        await store.updatePanel(guild.id, panel.id, { embed: { fields } });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildEmbedFieldsEditor(guild, panel.id));
      }
      if (action === 'ctrl_toggle') {
        const key = interaction.values[0];
        const config = await store.getGuildConfig(guild.id);
        const current = store.normalizeControls(config.controls)[key];
        await store.updateControl(guild.id, key, { enabled: !current.enabled });
        return replyOrUpdate(interaction, await setup.buildControlsView(guild));
      }
      if (action === 'ctrl_edit') {
        const key = interaction.values[0];
        const config = await store.getGuildConfig(guild.id);
        const current = store.normalizeControls(config.controls)[key];
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:ctrl_edit:${key}`)
          .setTitle(`Customize ${setup.CONTROL_LABELS[key] || key}`);
        modal.addComponents(
          textInput('label', 'Button Label', TextInputStyle.Short, { required: true, value: current.label, maxLength: 80 }),
          textInput('emoji', 'Emoji (blank = none)', TextInputStyle.Short, { value: current.emoji || '', maxLength: 64 }),
          textInput('style', 'Style (primary / secondary / success / danger)', TextInputStyle.Short, { value: current.style || 'secondary', maxLength: 16 })
        );
        return interaction.showModal(modal);
      }
    }

    if (interaction.isButton() && section === 'panel') {
      if (action === 'create') {
        const modal = new ModalBuilder().setCustomId('rtsetup:modal:panel_create').setTitle('Create Ticket Panel');
        modal.addComponents(
          textInput('name', 'Panel Name', TextInputStyle.Short, { required: true, placeholder: 'e.g. Applications Panel', maxLength: 80 }),
          textInput('mode', 'Selector Mode (dropdown or buttons)', TextInputStyle.Short, { value: 'dropdown', maxLength: 16 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'view') return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, targetId));
      if (action === 'embed_editor') return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, targetId));
      if (action === 'link_cats') return replyOrUpdate(interaction, await setup.buildPanelCategoriesView(guild, targetId));

      if (action === 'toggle_mode') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        await store.updatePanel(guild.id, panel.id, { mode: panel.mode === 'buttons' ? 'select' : 'buttons' });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, panel.id));
      }

      if (action === 'cycle_style') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        const idx = setup.BUTTON_STYLE_CYCLE.indexOf(panel.buttonStyle || 'primary');
        const nextStyle = setup.BUTTON_STYLE_CYCLE[(idx + 1) % setup.BUTTON_STYLE_CYCLE.length];
        await store.updatePanel(guild.id, panel.id, { buttonStyle: nextStyle });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, panel.id));
      }

      if (action === 'rename') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:panel_rename:${panel.id}`)
          .setTitle('Panel Name & Dropdown Placeholder');
        modal.addComponents(
          textInput('name', 'Panel Name', TextInputStyle.Short, { required: true, value: panel.name, maxLength: 80 }),
          textInput('placeholder', 'Dropdown Placeholder Text', TextInputStyle.Short, { value: panel.selectPlaceholder || '', maxLength: 150 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'header') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        const modal = new ModalBuilder()
          .setCustomId(`rtsetup:modal:panel_header:${panel.id}`)
          .setTitle('Plain Text Above Embed');
        modal.addComponents(
          textInput('content', 'Header Message (blank = none)', TextInputStyle.Paragraph, { value: panel.content || '', maxLength: 2000 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'preview') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return safeSetupError(interaction, 'Panel not found.');
        const categories = await store.listCategories(guild.id);
        const payload = buildPanelPayload(panel, categories);
        return interaction.reply({
          content: payload.content || '*Live Panel Preview (buttons/dropdowns below are interactive):*',
          embeds: payload.embeds,
          components: payload.components,
          flags: MessageFlags.Ephemeral,
        });
      }

      if (action === 'delete_prompt') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        return replyOrUpdate(interaction, setup.buildPanelDeleteConfirm(panel));
      }

      if (action === 'delete_confirm') {
        await store.deletePanel(guild.id, targetId);
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
      }
    }

    // --- Embed Studio ---
    if (interaction.isButton() && section === 'embed') {
      const panel = await store.getPanel(guild.id, targetId);
      if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
      const e = panel.embed || {};

      if (action === 'text') {
        const modal = new ModalBuilder().setCustomId(`rtsetup:modal:embed_text:${panel.id}`).setTitle('Embed Text & Color');
        modal.addComponents(
          textInput('title', 'Title (blank = none)', TextInputStyle.Short, { value: e.title || '', maxLength: 256 }),
          textInput('description', 'Description (supports Markdown #, ###, -#)', TextInputStyle.Paragraph, { value: e.description || '', maxLength: 3500 }),
          textInput('color', 'Hex Color (e.g. #e66229)', TextInputStyle.Short, { value: formatHexColor(e.color), maxLength: 16 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'author_footer') {
        const modal = new ModalBuilder().setCustomId(`rtsetup:modal:embed_af:${panel.id}`).setTitle('Author & Footer');
        modal.addComponents(
          textInput('author_name', 'Author Name', TextInputStyle.Short, { value: e.authorName || '', maxLength: 256 }),
          textInput('author_icon', 'Author Icon URL (https://...)', TextInputStyle.Short, { value: e.authorIcon || '', maxLength: 500 }),
          textInput('footer', 'Footer Text', TextInputStyle.Short, { value: e.footer || '', maxLength: 500 }),
          textInput('footer_icon', 'Footer Icon URL (https://...)', TextInputStyle.Short, { value: e.footerIcon || '', maxLength: 500 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'media') {
        const modal = new ModalBuilder().setCustomId(`rtsetup:modal:embed_media:${panel.id}`).setTitle('Banner & Thumbnail URLs');
        modal.addComponents(
          textInput('image', 'Banner Image URL (blank = clear)', TextInputStyle.Short, { value: e.image || '', maxLength: 500 }),
          textInput('thumbnail', 'Thumbnail Image URL (blank = clear)', TextInputStyle.Short, { value: e.thumbnail || '', maxLength: 500 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'fields') return replyOrUpdate(interaction, await setup.buildEmbedFieldsEditor(guild, panel.id));

      if (action === 'field_add') {
        const modal = new ModalBuilder().setCustomId(`rtsetup:modal:field_add:${panel.id}`).setTitle('Add Embed Field');
        modal.addComponents(
          textInput('name', 'Field Title', TextInputStyle.Short, { required: true, maxLength: 256 }),
          textInput('value', 'Field Content', TextInputStyle.Paragraph, { required: true, maxLength: 1024 }),
          textInput('inline', 'Inline? (yes / no)', TextInputStyle.Short, { value: 'no', maxLength: 8 })
        );
        return interaction.showModal(modal);
      }

      if (action === 'field_clear') {
        await store.updatePanel(guild.id, panel.id, { embed: { fields: [] } });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildEmbedFieldsEditor(guild, panel.id));
      }

      if (action === 'timestamp') {
        await store.updatePanel(guild.id, panel.id, { embed: { timestamp: !e.timestamp } });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, panel.id));
      }

      if (action === 'json') {
        if (panel.embedJson) {
          await store.updatePanel(guild.id, panel.id, { embedJson: null });
          await manager.refreshPanel(guild, panel.id);
          return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, panel.id));
        }
        const modal = new ModalBuilder().setCustomId(`rtsetup:modal:embed_json:${panel.id}`).setTitle('Import Raw Discord Embed JSON');
        modal.addComponents(
          textInput('json', 'Paste Discord Embed JSON', TextInputStyle.Paragraph, {
            required: true,
            placeholder: '{"title":"Support","description":"Click below","color":15098409}',
            maxLength: 3900,
          })
        );
        return interaction.showModal(modal);
      }

      if (action === 'reset') {
        await store.updatePanel(guild.id, panel.id, {
          embed: { ...store.DEFAULT_PANEL_EMBED },
          embedJson: null,
          content: null,
        });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, panel.id));
      }
    }

    // --- In-Ticket Controls Buttons ---
    if (interaction.isButton() && section === 'ctrl') {
      if (action === 'toggle_inline_user') {
        const config = await store.getGuildConfig(guild.id);
        await store.updateGuildConfig(guild.id, { inlineUserSelect: !config.inlineUserSelect });
        return replyOrUpdate(interaction, await setup.buildControlsView(guild));
      }
      if (action === 'reset') {
        await store.updateGuildConfig(guild.id, {
          controls: store.normalizeControls({}),
          inlineUserSelect: false,
        });
        return replyOrUpdate(interaction, await setup.buildControlsView(guild));
      }
    }

    // --- Limits & Automation ---
    if (interaction.isButton() && section === 'limits') {
      const config = await store.getGuildConfig(guild.id);
      if (action === 'modal') {
        const modal = new ModalBuilder().setCustomId('rtsetup:modal:limits').setTitle('Ticket Limits & Auto-Close');
        modal.addComponents(
          textInput('max_open', 'Max Open Tickets Per User (0 = unlimited)', TextInputStyle.Short, {
            required: true,
            value: String(config.maxOpenPerUser ?? 1),
            maxLength: 4,
          }),
          textInput('auto_close', 'Inactivity Auto-Close Hours (0 = disabled)', TextInputStyle.Short, {
            required: true,
            value: String(config.autoCloseHours ?? 0),
            maxLength: 4,
          })
        );
        return interaction.showModal(modal);
      }
      if (action === 'close_action') {
        await store.updateGuildConfig(guild.id, {
          closeAction: config.closeAction === 'delete' ? 'lock' : 'delete',
        });
        return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      }
      if (action === 'opener_close') {
        await store.updateGuildConfig(guild.id, { allowOpenerClose: !config.allowOpenerClose });
        return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      }
      if (action === 'claim_protect') {
        await store.updateGuildConfig(guild.id, { claimProtection: !config.claimProtection });
        return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      }
      if (action === 'dm_summary') {
        await store.updateGuildConfig(guild.id, { dmSummary: !config.dmSummary });
        return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      }
      if (action === 'feedback') {
        await store.updateGuildConfig(guild.id, { feedbackEnabled: !config.feedbackEnabled });
        return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      }
    }

    // --- Modal Submissions ---
    if (interaction.isModalSubmit() && section === 'modal') {
      if (action === 'cat_add') {
        const name = interaction.fields.getTextInputValue('name').trim();
        const description = interaction.fields.getTextInputValue('description').trim();
        const namingFormat = interaction.fields.getTextInputValue('naming').trim() || 'ticket-{number}';
        const emoji = interaction.fields.getTextInputValue('emoji').trim() || null;
        const created = await store.createCategory(guild.id, { name, description, namingFormat, emoji });
        await manager.refreshPanelsForCategory(guild, created.id);
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, created.id));
      }

      if (action === 'cat_basic') {
        const name = interaction.fields.getTextInputValue('name').trim();
        const description = interaction.fields.getTextInputValue('description').trim();
        const namingFormat = interaction.fields.getTextInputValue('naming').trim() || 'ticket-{number}';
        await store.updateCategory(guild.id, targetId, { name, description, namingFormat });
        await manager.refreshPanelsForCategory(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }

      if (action === 'cat_look') {
        const emoji = interaction.fields.getTextInputValue('emoji').trim() || null;
        const labelStyleRaw = interaction.fields.getTextInputValue('label_style').trim();
        const [rawLabel, rawStyle] = labelStyleRaw.split('|').map((s) => s.trim());
        const styleClean = ['primary', 'secondary', 'success', 'danger'].includes((rawStyle || '').toLowerCase())
          ? rawStyle.toLowerCase()
          : 'primary';
        const color = resolveColor(interaction.fields.getTextInputValue('color'), store.BRAND_COLOR);
        const welcomeTitle = interaction.fields.getTextInputValue('welcome_title').trim() || null;
        const welcomeMessage = interaction.fields.getTextInputValue('welcome_msg').trim() || null;

        await store.updateCategory(guild.id, targetId, {
          emoji,
          buttonLabel: rawLabel || null,
          buttonStyle: styleClean,
          color,
          welcomeTitle,
          welcomeMessage,
        });
        await manager.refreshPanelsForCategory(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }

      if (action === 'cat_questions') {
        const questions = [];
        for (let i = 0; i < 5; i += 1) {
          let raw = interaction.fields.getTextInputValue(`q_${i}`).trim();
          if (!raw) continue;
          const isShort = /\[short\]/i.test(raw);
          const isOptional = /\[optional\]/i.test(raw);
          raw = raw.replace(/\[short\]|\[optional\]/gi, '').trim();
          if (!raw) continue;
          questions.push({
            label: raw.slice(0, 45),
            style: isShort ? 'short' : 'paragraph',
            required: !isOptional,
          });
        }
        await store.updateCategory(guild.id, targetId, { questions });
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }

      if (action === 'cat_overrides') {
        const maxRaw = interaction.fields.getTextInputValue('max_open').trim();
        const autoRaw = interaction.fields.getTextInputValue('auto_close').trim();
        const prioRaw = interaction.fields.getTextInputValue('priority').trim().toLowerCase();

        const maxOpenPerUser = maxRaw === '' ? null : Math.max(0, Math.min(25, parseInt(maxRaw, 10) || 0));
        const autoCloseHours = autoRaw === '' ? null : Math.max(0, Math.min(720, parseInt(autoRaw, 10) || 0));
        const defaultPriority = ['low', 'normal', 'high', 'urgent'].includes(prioRaw) ? prioRaw : 'normal';

        await store.updateCategory(guild.id, targetId, { maxOpenPerUser, autoCloseHours, defaultPriority });
        return replyOrUpdate(interaction, await setup.buildCategoryEditor(guild, targetId));
      }

      if (action === 'panel_create') {
        const name = interaction.fields.getTextInputValue('name').trim();
        const modeRaw = interaction.fields.getTextInputValue('mode').trim().toLowerCase();
        const panel = await store.createPanel(guild.id, {
          name,
          mode: modeRaw === 'buttons' ? 'buttons' : 'select',
        });
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, panel.id));
      }

      if (action === 'panel_rename') {
        const name = interaction.fields.getTextInputValue('name').trim();
        const selectPlaceholder = interaction.fields.getTextInputValue('placeholder').trim() || 'Select a ticket category...';
        await store.updatePanel(guild.id, targetId, { name, selectPlaceholder });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, targetId));
      }

      if (action === 'panel_header') {
        const content = interaction.fields.getTextInputValue('content').trim() || null;
        await store.updatePanel(guild.id, targetId, { content });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild, targetId));
      }

      if (action === 'embed_text') {
        const title = interaction.fields.getTextInputValue('title').trim() || null;
        const description = interaction.fields.getTextInputValue('description').trim() || null;
        const color = resolveColor(interaction.fields.getTextInputValue('color'), store.BRAND_COLOR);
        await store.updatePanel(guild.id, targetId, { embed: { title, description, color } });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, targetId));
      }

      if (action === 'embed_af') {
        const authorName = interaction.fields.getTextInputValue('author_name').trim() || null;
        const authorIcon = interaction.fields.getTextInputValue('author_icon').trim() || null;
        const footer = interaction.fields.getTextInputValue('footer').trim() || null;
        const footerIcon = interaction.fields.getTextInputValue('footer_icon').trim() || null;
        await store.updatePanel(guild.id, targetId, { embed: { authorName, authorIcon, footer, footerIcon } });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, targetId));
      }

      if (action === 'embed_media') {
        const image = interaction.fields.getTextInputValue('image').trim() || null;
        const thumbnail = interaction.fields.getTextInputValue('thumbnail').trim() || null;
        await store.updatePanel(guild.id, targetId, { embed: { image, thumbnail } });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, targetId));
      }

      if (action === 'field_add') {
        const panel = await store.getPanel(guild.id, targetId);
        if (!panel) return replyOrUpdate(interaction, await setup.buildPanelBuilder(guild));
        const name = interaction.fields.getTextInputValue('name').trim();
        const value = interaction.fields.getTextInputValue('value').trim();
        const inline = /^y(es)?|true|1$/i.test(interaction.fields.getTextInputValue('inline').trim());
        const fields = [...(panel.embed?.fields || []), { name, value, inline }].slice(0, 25);
        await store.updatePanel(guild.id, panel.id, { embed: { fields } });
        await manager.refreshPanel(guild, panel.id);
        return replyOrUpdate(interaction, await setup.buildEmbedFieldsEditor(guild, panel.id));
      }

      if (action === 'embed_json') {
        const raw = interaction.fields.getTextInputValue('json').trim();
        try {
          JSON.parse(raw);
        } catch {
          return safeSetupError(interaction, 'Invalid JSON syntax. Please check your embed JSON and try again.');
        }
        await store.updatePanel(guild.id, targetId, { embedJson: raw });
        await manager.refreshPanel(guild, targetId);
        return replyOrUpdate(interaction, await setup.buildEmbedEditor(guild, targetId));
      }

      if (action === 'ctrl_edit') {
        const label = interaction.fields.getTextInputValue('label').trim().slice(0, 80);
        const emoji = interaction.fields.getTextInputValue('emoji').trim() || null;
        const rawStyle = interaction.fields.getTextInputValue('style').trim().toLowerCase();
        const style = ['primary', 'secondary', 'success', 'danger'].includes(rawStyle) ? rawStyle : 'secondary';
        await store.updateControl(guild.id, targetId, { label, emoji, style });
        return replyOrUpdate(interaction, await setup.buildControlsView(guild));
      }

      if (action === 'limits') {
        const maxOpenPerUser = Math.max(
          0,
          Math.min(25, parseInt(interaction.fields.getTextInputValue('max_open').trim(), 10) || 0)
        );
        const autoCloseHours = Math.max(
          0,
          Math.min(720, parseInt(interaction.fields.getTextInputValue('auto_close').trim(), 10) || 0)
        );
        await store.updateGuildConfig(guild.id, { maxOpenPerUser, autoCloseHours });
        return replyOrUpdate(interaction, await setup.buildLimitsView(guild));
      }
    }
  } catch (err) {
    console.error(`[TicketSetup] Error handling ${id}:`, err);
    return safeSetupError(interaction, err.message || 'Failed to save setting.');
  }
};
