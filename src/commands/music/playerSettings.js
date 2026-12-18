const { SlashCommandBuilder,PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle ,StringSelectMenuBuilder, StringSelectMenuOptionBuilder, MessageFlags} = require('discord.js');
const User = require("../../models/UserPlayerSettings");
const GuildSettings = require("../../models/GuildSettings");
const axios = require('axios');
const { isNodeAvailable, migratePlayerNode } = require('../../utils/nodeFallbackHelper');
require("dotenv").config();



module.exports = {
  data: new SlashCommandBuilder()
  .setName('player-settings')
  .setDescription('Customise the music player to your liking'),


  run: async ({ interaction, client, handler }) => {
    try {
        if (!interaction.inGuild()) {
            interaction.reply({content: "You can only run this command in a server.", flags: MessageFlags.Ephemeral});
           return;
          }   
       await interaction.deferReply({ flags: MessageFlags.Ephemeral });
       const userId = interaction.user.id;
       const hasAdmin = interaction.member.permissions.has(PermissionsBitField.Flags.Administrator);
       const voteUnavailable = "Couldn't verify your vote with Top.gg. Please try again later.";
       const voted = await checkVote();
       let user = await User.findOne({ userId });
       const cachedVote = user?.lastVote && Math.abs(new Date().setHours(0, 0, 0, 0) -
         new Date(user.lastVote).setHours(0, 0, 0, 0)) < 3 * 86400000;
       if (voted === null && !cachedVote) return interaction.editReply(voteUnavailable);

       let hasVoted = voted || cachedVote;
       if (!user) {
         user = new User({
           userId,
           lastVote: voted ? new Date() : null,
           defaultSearchEngine: "tidal",
           TidalNativePlay: true,
         });
         await user.save();
       } else if (voted) {
         user.lastVote = new Date();
         await user.save();
       }

    const capitalizeSearchEngine = (searchEngine) => {
      return { "youtube": "YouTube", "soundcloud": "SoundCloud", "deezer": "Deezer", "qobuz": "Qobuz", "tidal": "Tidal" }[searchEngine] || searchEngine.charAt(0).toUpperCase() + searchEngine.slice(1);
    };
    const formatNowPlaying = (searchEngine) => {
      return { "noMessage": "Disabled", "deleteAfter": "Deletes After Song Finishes", "default": "Default" }[searchEngine] || searchEngine.charAt(0).toUpperCase() + searchEngine.slice(1);
    };

    let embed, row, row2, row3, row4, row5, guildSettings;

    const generateUI = async () => {
      row = new ActionRowBuilder();
      row2 = row3 = row4 = row5 = null;
      embed = new EmbedBuilder().setColor("#e66229");

      if (hasVoted) {
        embed.setTitle("Player Settings")
          .setDescription("Welcome to Player Settings! Here, you can customize your music experience.\n\n**Important:** The bot uses the settings of the person who starts the music queue (the first person to use `/play`).")
          .setFooter({ text: "More Settings Coming Soon!" });

        embed.addFields({ name: "User Settings", value: `Spotify Native Play: ${user.SpotifyNativePlay ? "Enabled" : "Disabled"} (Broken)\nTidal Native Play: ${user.TidalNativePlay ? "Enabled" : "Disabled"} (Broken)\nConverting Links: ${user.convertLinks ? "Enabled" : "Disabled"} (Converts Youtube Links To Another Platform)\nTips: ${user.hideTips ? "Hidden" : "Visible"}\nDefault Search engine: ${capitalizeSearchEngine(user.defaultSearchEngine)}` });
        row.addComponents(
          new ButtonBuilder().setCustomId('spotifyNativePlayButton').setLabel(user.SpotifyNativePlay ? "Disable Spotify Native" : "Enable Spotify Native").setStyle(user.SpotifyNativePlay ? ButtonStyle.Danger : ButtonStyle.Success),
          new ButtonBuilder().setCustomId('tidalNativePlayButton').setLabel(user.TidalNativePlay ? "Disable Tidal Native" : "Enable Tidal Native").setStyle(user.TidalNativePlay ? ButtonStyle.Danger : ButtonStyle.Success),
          new ButtonBuilder().setCustomId('convertLinksButton').setLabel(user.convertLinks ? "Disable Converting links" : "Enable Converting links").setStyle(user.convertLinks ? ButtonStyle.Danger : ButtonStyle.Success),
          new ButtonBuilder().setCustomId('hideTipsButton').setLabel(user.hideTips ? "Show Tips" : "Hide Tips").setStyle(user.hideTips ? ButtonStyle.Danger : ButtonStyle.Success)
        );

        row2 = new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder().setCustomId('defaultSearchEngineSelectMenu').setPlaceholder('Default Search engine.').addOptions(
            new StringSelectMenuOptionBuilder().setLabel('YouTube').setValue('youtube'),
            new StringSelectMenuOptionBuilder().setLabel('Spotify').setValue('spotify'),
            new StringSelectMenuOptionBuilder().setLabel('SoundCloud').setValue('soundcloud'),
            new StringSelectMenuOptionBuilder().setLabel('Deezer').setValue('deezer'),
            new StringSelectMenuOptionBuilder().setLabel('Qobuz').setValue('qobuz'),
            new StringSelectMenuOptionBuilder().setLabel('Tidal').setValue('tidal'),
          ).setMaxValues(1)
        );

        if (hasAdmin) {
          guildSettings = await GuildSettings.findOne({ guildId: interaction.guildId }) || await GuildSettings.create({ guildId: interaction.guildId, levels: false, defaultVolume: 30, playerMessages: "default", preferredNode: null });
          if (!guildSettings.defaultVolume) { guildSettings.defaultVolume = 30; await guildSettings.save(); }
          if (!guildSettings.playerMessages) { guildSettings.playerMessages = "default"; await guildSettings.save(); }

          embed.addFields({ name: "Server Settings", value: `Default volume: ${guildSettings.defaultVolume}%\n Now Playing Message: ${formatNowPlaying(guildSettings.playerMessages)}\nPrefered Node: ${guildSettings.preferredNode ? guildSettings.preferredNode : "None"}` });
          row3 = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder().setCustomId('adminVolumeSelectMenu').setPlaceholder('Server volume.').addOptions(
              { label: '10%', value: '10' }, { label: '20%', value: '20' }, { label: '30%', value: '30' }, { label: '40%', value: '40' }, { label: '50%', value: '50' },
              { label: '60%', value: '60' }, { label: '70%', value: '70' }, { label: '80%', value: '80' }, { label: '90%', value: '90' }, { label: '100%', value: '100' },
              { label: '125% (May Distort Audio)', value: '125' }, { label: '150% (May Distort Audio)', value: '150' }
            ).setMaxValues(1)
          );
          row4 = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder().setCustomId('adminPlayerMessageSelectMenu').setPlaceholder('Now Playing Message.').addOptions(
              { label: 'Disabled', value: 'noMessage' }, { label: 'Delete After Finish', value: 'deleteAfter' }, { label: 'Default', value: 'default' }
            ).setMaxValues(1)
          );
          const nodesArray = client.manager?.nodeManager?.nodes ? Array.from(client.manager.nodeManager.nodes.values()) : [];
          const preferedNodeSelectMenu = new StringSelectMenuBuilder().setCustomId('preferedNodeSelectMenu').setPlaceholder('Prefered Node');
          preferedNodeSelectMenu.addOptions(
            new StringSelectMenuOptionBuilder()
              .setLabel('None (Automatic)')
              .setValue('none')
              .setDefault(!guildSettings.preferredNode)
          );
          for (const node of nodesArray) {
            const isSelected = guildSettings.preferredNode === node.id;
            const statusSuffix = !node.connected ? ' (Offline)' : (node.isDemoted ? ' (Demoted)' : '');
            preferedNodeSelectMenu.addOptions(
              new StringSelectMenuOptionBuilder()
                .setLabel(`${node.id}${statusSuffix}`.substring(0, 100))
                .setValue(node.id)
                .setDefault(isSelected)
            );
          }
          row5 = new ActionRowBuilder().addComponents(preferedNodeSelectMenu);
        }
      } else {
        embed.setTitle("Player Settings").setDescription("You need to vote to access player settings.");
        row.addComponents(
          new ButtonBuilder().setLabel("Vote").setStyle(ButtonStyle.Link).setURL(`https://top.gg/bot/${client.user.id}/vote`),
          new ButtonBuilder().setCustomId("reloadButton").setEmoji("<:restart:1278452014807912539>").setStyle(ButtonStyle.Secondary)
        );
      }
    };

    await generateUI();
    const message = await interaction.editReply({
      embeds: [embed],
      components: [row, row2, row3, row4, row5].filter(Boolean),
      withResponse: true,
      flags: MessageFlags.Ephemeral
    });

      const collector = message.createMessageComponentCollector({
        idle: 60000,
      });
  
      collector.on("collect", async (i) => {
        if (i.user.id !== interaction.user.id) return i.reply({content: "This is not your settings", flags: MessageFlags.Ephemeral});
        await i.deferUpdate();

        if (i.customId === "reloadButton") {
          const voted = await checkVote();
          if (voted === null) return i.followUp({ content: voteUnavailable, flags: MessageFlags.Ephemeral });
          if (voted) {
            hasVoted = true;
            user.lastVote = new Date();
            await user.save();
            await generateUI();
            return interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral});
          } else {
            return i.followUp({ content: "You haven't voted yet! If you just voted, wait a few seconds and try again.", flags: MessageFlags.Ephemeral });
          }
        }

        switch (i.customId) {
          case "spotifyNativePlayButton":
            user.SpotifyNativePlay = !user.SpotifyNativePlay;
            await user.save();
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral });
          break;
          case "tidalNativePlayButton":
            user.TidalNativePlay = !user.TidalNativePlay;
            await user.save();
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral });
          break;
          case "convertLinksButton":
            user.convertLinks = !user.convertLinks;
            await user.save();
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral });
            break;
          case "hideTipsButton":
            user.hideTips = !user.hideTips;
            await user.save();
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral });
            break;
          case "adminVolumeSelectMenu":
            guildSettings.defaultVolume = i.values[0]
            await guildSettings.save()
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral })
          break;
          case "defaultSearchEngineSelectMenu":
            user.defaultSearchEngine = i.values[0];
            await user.save();
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral })
          break;
          case "adminPlayerMessageSelectMenu":
            guildSettings.playerMessages = i.values[0];
            await guildSettings.save();
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral })
          break;
          case "preferedNodeSelectMenu":
            guildSettings.preferredNode = i.values[0] === 'none' ? null : i.values[0];
            await guildSettings.save();
            if (client.manager) {
              const activePlayer = client.manager.getPlayer(interaction.guildId);
              if (activePlayer && guildSettings.preferredNode) {
                const targetNode = client.manager.nodeManager?.nodes?.get(guildSettings.preferredNode);
                if (targetNode && isNodeAvailable(targetNode)) {
                  await migratePlayerNode(activePlayer, targetNode, client).catch(() => {});
                }
              }
            }
            await generateUI();
            interaction.editReply({ embeds: [embed], components: [row, row2, row3, row4, row5].filter(Boolean), withResponse: true, flags: MessageFlags.Ephemeral });
          break;
        }
      });

      collector.on("end", () => {
        interaction.editReply({ components: [], flags: MessageFlags.Ephemeral});
      });
          
  } catch (error) {
   console.log("error while running playerSettings",error)   
   interaction.editReply("Seems something went wrong, please try again later").catch(null)
  }

  async function checkVote() {
    if (!client.topgg) return true;

    try {
      const { data } = await axios.get(`https://top.gg/api/bots/${client.user.id}/check`, {
        params: { userId: interaction.user.id },
        headers: { Authorization: process.env.TOP_GG },
        family: 4,
        timeout: 5000
      });
      return Boolean(data.voted);
    } catch (error) {
      const status = error.response?.status;
      if (status === 404 && error.response.data?.message === 'User not found.') return false;
      console.error("Top.gg vote check failed:", status ?? error.code ?? "unknown error");
      return null;
    }
  }
  },
  // devOnly: Boolean,
  //testOnly: true,
  //deleted: true,
};
