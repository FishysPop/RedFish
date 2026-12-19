const {
  PermissionsBitField,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require("discord.js");
const Giveaway = require("../../models/Giveaway");
const ticketStore = require("../../utils/ticketStore");
const ticketManager = require("../../utils/ticketManager");
const { buildIntakeModal } = require("../../utils/ticketPanels");

module.exports = async (interaction, client, handler) => {
  if (interaction.isButton()) {
    const buttonname = interaction.customId;
    const usera = interaction.user;
    const player = client.manager.players.get(interaction.guildId);
    try {
      const executePlayerActionWithRetry = async (actionFn) => {
        try {
          return await actionFn();
        } catch (err) {
          const nodeId = player?.node?.id || 'Unknown';
          console.warn(`[Buttons] Action failed on Node [${nodeId}]: ${err.message}. Attempting node failover...`);
          if (err?.message?.includes("Node Request resulted into an error") || err?.message?.includes("not connected")) {
            const availableNodes = Array.from(client.manager.nodeManager.nodes.values()).filter(n => n.connected && !n.isDemoted && n.id !== nodeId);
            if (availableNodes.length > 0) {
              const targetNode = availableNodes[Math.floor(Math.random() * availableNodes.length)];
              await player.changeNode(targetNode).catch(() => {});
              return await actionFn();
            }
          }
          throw err;
        }
      };

      switch (buttonname) {
        case "Pause":
          if (!player) {
            interaction.reply({
              content: `The bot is not in a voice channel`,
              flags: MessageFlags.Ephemeral,
            });
          } else {
            if (!player.paused) {
              await executePlayerActionWithRetry(() => player.pause());
              const PlayerPauseEmbed = new EmbedBuilder()
                .setColor("#e66229")
                .setDescription(`${usera} has paused the queue.`);
              interaction.reply({ embeds: [PlayerPauseEmbed] });
            } else {
              await executePlayerActionWithRetry(() => player.resume());
              const PlayerResumedEmbed = new EmbedBuilder()
                .setColor("#e66229")
                .setDescription(`${usera} has resumed the queue.`);
              interaction.reply({ embeds: [PlayerResumedEmbed] });
            }
          }

          break;
        case "Skip":
          if (!player || (!player.queue.current && !player.queue.tracks.length)) {
            interaction.reply({
              content: `There is no music playing to skip.`,
              flags: MessageFlags.Ephemeral,
            });
          } else {
            await executePlayerActionWithRetry(() => player.skip(0, false)).catch(() => null);
            const PlayerSkipEmbed = new EmbedBuilder()
              .setColor("#e66229")
              .setDescription(`${usera} has skipped a song.`);
              interaction.reply({ embeds: [PlayerSkipEmbed] });
          }

          break;
        case "Stop":
          try {
            if (!player) return interaction.reply({ content: `The bot is not in a voice channel`, flags: MessageFlags.Ephemeral });
            player.destroy().catch(() => null);
            const PlayerStopEmbed = new EmbedBuilder()
              .setColor("#e66229")
              .setDescription(`${usera} has disconnected the bot.`);
            interaction.reply({ embeds: [PlayerStopEmbed] });
          } catch {
            interaction.reply({
              content: `The bot is not in a voice channel`,
              flags: MessageFlags.Ephemeral,
            });
          }

          break;
        case "Loop":
          try {
            if (!player) {
              return interaction.reply({
                content: `There is no music playing`,
                flags: MessageFlags.Ephemeral,
              });
            }
            if (player.repeatMode === "queue") {
              await executePlayerActionWithRetry(() => player.setRepeatMode("off"));
              const PlayerLoopEmbed2 = new EmbedBuilder()
                .setColor("#e66229")
                .setDescription(`${usera} has unlooped the queue.`);
              interaction.reply({ embeds: [PlayerLoopEmbed2] });
            } else {
              await executePlayerActionWithRetry(() => player.setRepeatMode("queue"));
              const PlayerLoopEmbed = new EmbedBuilder()
                .setColor("#e66229")
                .setDescription(`${usera} has looped the queue.`);
              interaction.reply({ embeds: [PlayerLoopEmbed] });
            }
          } catch (err) {
            const nodeId = player?.node?.id || 'Unknown';
            console.error(`Error setting loop mode on Node [${nodeId}]:`, err);
            interaction.reply({
              content: `Error changing loop mode`,
              flags: MessageFlags.Ephemeral,
            });
          }

          break;
        case "Shuffle":
          try {
            player.queue.shuffle();
            const PlayerShuffleEmbed = new EmbedBuilder()
              .setColor("#e66229")
              .setDescription(`${usera} has shuffled the queue.`);
            interaction.reply({ embeds: [PlayerShuffleEmbed] });
          } catch {
            interaction.reply({
              content: `There is no music playing`,
              flags: MessageFlags.Ephemeral,
            });
          }

          break;
        // --- Legacy Ticket Button Compatibility (safely delegated to upgraded ticketManager) ---
        case "Ticket": {
          const doc = await ticketStore.getGuildDoc(interaction.guild.id, { createIfMissing: false });
          if (!doc || doc.enabled === false) {
            return await interaction.reply({
              content: "Tickets are currently disabled on this server. An admin can run `/ticket quick-setup` or `/ticket setup`.",
              flags: MessageFlags.Ephemeral,
            });
          }
          const category = doc.categories.find((c) => c.enabled !== false);
          if (!category) {
            return await interaction.reply({
              content: "No active ticket categories are configured. Ask an admin to run `/ticket setup`.",
              flags: MessageFlags.Ephemeral,
            });
          }
          if ((category.questions || []).length > 0) {
            return await interaction.showModal(
              buildIntakeModal({ panelId: doc.panels[0]?.id || null, category, forUserId: interaction.user.id })
            );
          }
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          try {
            const { channel } = await ticketManager.openTicket({
              guild: interaction.guild,
              openerUser: interaction.user,
              category,
              panelId: doc.panels[0]?.id || null,
            });
            return await interaction.editReply({ content: `✅ Ticket created: <#${channel.id}>` });
          } catch (err) {
            return await interaction.editReply({ content: `❌ ${err.message || "Could not create ticket."}` });
          }
        }
        case "delete": {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const doc = await ticketStore.getGuildDoc(interaction.guild.id, { createIfMissing: false });
          if (!doc) {
            return await interaction.editReply({ content: "❌ Ticket system is not configured on this server." });
          }
          const record = await ticketStore.getTicketByChannel(interaction.guild.id, interaction.channelId);
          const category = record ? doc.categories.find((c) => c.id === record.categoryId) || null : null;

          // Security fix: require staff/admin permission and verify this is actually a ticket channel
          const isAllowed = record
            ? ticketManager.canManageTicket(interaction.member, record, doc.config, category)
            : ticketManager.isStaffFor(interaction.member, doc.config);
          if (!isAllowed) {
            return await interaction.editReply({ content: "❌ Only ticket staff or administrators can delete ticket channels." });
          }
          if (!record && !interaction.channel.name.startsWith("ticket-")) {
            return await interaction.editReply({ content: "❌ This channel is not a recognized ticket channel." });
          }
          if (record) {
            await ticketManager.closeTicket({
              guild: interaction.guild,
              channel: interaction.channel,
              ticket: record,
              actorUser: interaction.user,
              actorMember: interaction.member,
              reason: "Deleted via legacy button",
              config: doc.config,
              category,
              forceDelete: true,
            });
            return await interaction.editReply({ content: "🗑️ Deleting ticket channel in 3 seconds..." });
          }
          if (!interaction.guild.members.me.permissions.has(PermissionsBitField.Flags.ManageChannels)) {
            return await interaction.editReply({ content: "❌ I need the **Manage Channels** permission." });
          }
          await interaction.editReply({ content: "🗑️ Deleting legacy ticket channel in 3 seconds..." });
          setTimeout(() => interaction.channel.delete().catch(() => {}), 3000);
          break;
        }
        case "archive": {
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const doc = await ticketStore.getGuildDoc(interaction.guild.id, { createIfMissing: false });
          if (!doc) {
            return await interaction.editReply({ content: "❌ Ticket system is not configured on this server." });
          }
          const record = await ticketStore.getTicketByChannel(interaction.guild.id, interaction.channelId);
          const category = record ? doc.categories.find((c) => c.id === record.categoryId) || null : null;

          const isAllowed = record
            ? ticketManager.canCloseTicket(interaction.member, record, doc.config, category)
            : ticketManager.isStaffFor(interaction.member, doc.config);
          if (!isAllowed) {
            return await interaction.editReply({ content: "❌ You do not have permission to archive this ticket." });
          }
          if (record) {
            await ticketManager.closeTicket({
              guild: interaction.guild,
              channel: interaction.channel,
              ticket: record,
              actorUser: interaction.user,
              actorMember: interaction.member,
              reason: "Archived via legacy button",
              config: { ...doc.config, closeAction: "lock" },
              category,
            });
            return await interaction.editReply({ content: "🔒 Ticket archived." });
          }
          if (!interaction.channel.name.startsWith("ticket-")) {
            return await interaction.editReply({ content: "❌ This channel is not a recognized ticket channel." });
          }
          const staffRoleId = doc.config.staffRoleIds[0];
          const overwrites = [
            { id: interaction.guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
            { id: client.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
          ];
          if (staffRoleId) {
            overwrites.push({ id: staffRoleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] });
          }
          await interaction.channel.permissionOverwrites.set(overwrites);
          if (!interaction.channel.name.startsWith("closed-")) {
            await interaction.channel.setName(`closed-${interaction.channel.name}`.slice(0, 100)).catch(() => {});
          }
          await interaction.editReply({ content: "🔒 **Ticket Archived**" });
          break;
        }
        case "giveawayEnter":
          const giveaway = await Giveaway.findOne({
            messageId: interaction.message.id,
          });
          if (!giveaway) {
            interaction.reply({
              content: `This giveaway has ended or doesnt exist create a new one with **/giveaway create**`,
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          if (giveaway.requiredRole !== "null") {
            const roleRequired = giveaway.requiredRole;
            if (!interaction.member.roles.cache.has(roleRequired)) {
              interaction.reply({
                content: `You do not have the required role to enter this giveaway`,
                flags: MessageFlags.Ephemeral,
              });
              return;
            }
          }
          const existingEntry = giveaway.entriesArray.includes(
            interaction.user.id
          );
          if (existingEntry) {
            interaction.reply({
              content: "You have left the giveaway",
              flags: MessageFlags.Ephemeral,
            });
            await Giveaway.updateOne(
              { _id: giveaway._id },
              { $pull: { entriesArray: interaction.user.id } }
            ).catch((error) => {
              console.error(
                "Error occurred while removing entry from giveaway:",
                error
              );
            });
          } else {
            interaction.reply({
              content: "You have entered the giveaway",
              flags: MessageFlags.Ephemeral,
            });
            giveaway.entriesArray.push(interaction.user.id);
            await giveaway.save().catch((error) => {
              console.log("error while saving giveaway entries:", error);
            });
          }
          const updatedGiveaway = await Giveaway.findById(giveaway._id);
          const date = new Date(updatedGiveaway.giveawayEnd);
          const unixTimestamp = Math.floor(date.getTime() / 1000);
          const timestamp = `<t:${unixTimestamp}:R>`;
          const discordIdCount = updatedGiveaway.entriesArray.length;
          const giveawayEmbed = new EmbedBuilder()
            .setColor("#e66229")
            .setTitle(updatedGiveaway.messageTitle)
            .setDescription(
              `Winners: ${updatedGiveaway.winners}\nEntries: ${discordIdCount}\n Ends In: ${timestamp}`
            )
            .setFooter({ text: `Click The Button Below To Enter` });
          const giveawayEnterButton = new ButtonBuilder()
            .setCustomId("giveawayEnter")
            .setEmoji("🎉")
            .setStyle(ButtonStyle.Success);
          const row = new ActionRowBuilder().addComponents(giveawayEnterButton);
          const message = await interaction.channel.messages.fetch(
            updatedGiveaway.messageId
          );
          message
            .edit({
              embeds: [giveawayEmbed],
              components: [row],
            })
            .catch((err) => {
              console.log(
                "error while sending message for giveaway enter:",
                err
              );
            });
        default:
          break;
      }
    } catch (error) {
      console.error(`Error with buttons [${buttonname}] on Node [${player?.node?.id || 'N/A'}]:`, error);
    }
  }
};
