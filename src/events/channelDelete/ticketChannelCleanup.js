const { EmbedBuilder } = require('discord.js');
const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');

module.exports = async (channel) => {
  if (!channel || !channel.guild) return;
  try {
    const ticket = await store.getTicketByChannel(channel.guild.id, channel.id);
    if (!ticket || ticket.status === 'closed') return;

    const now = Date.now();
    await store.updateTicketRecord(
      channel.guild.id,
      ticket.ticketId,
      {
        status: 'closed',
        closedAt: now,
        closeReason: 'Channel was manually deleted',
        lastActivity: now,
      },
      {
        type: 'closed',
        actorId: null,
        actorName: 'System',
        detail: 'Ticket channel was manually deleted',
        at: now,
      }
    );

    const config = await store.getGuildConfig(channel.guild.id);
    const padded = String(ticket.number).padStart(4, '0');
    await manager.sendAuditLog(
      channel.guild,
      config,
      new EmbedBuilder()
        .setColor(manager.COLORS.amber)
        .setTitle(`Ticket Channel Manually Deleted • #${padded}`)
        .setDescription(
          [
            `> **Channel:** \`#${channel.name}\``,
            `> **Opened By:** <@${ticket.openerId}>`,
            '> **Action:** Ticket record automatically marked as closed.',
          ].join('\n')
        )
        .setTimestamp(now)
    );
  } catch (err) {
    console.error('[TicketChannelCleanup] Error:', err);
  }
};
