const store = require('../../utils/ticketStore');

// Throttle DB lastActivity writes to at most once every 60 seconds per channel
const lastWriteByChannel = new Map();
const THROTTLE_MS = 60_000;

/**
 * Tracks lastActivity (for inactivity auto-close) using ONLY message metadata
 * (channelId, guildId, author.bot) — NEVER reads message.content.
 * Uses an O(1) in-memory open ticket channel Set so non-ticket messages incur zero DB overhead.
 */
module.exports = async (message) => {
  if (!message || !message.guildId || !message.author || message.author.bot) return;
  if (!store.isTrackedOpenChannel(message.channelId)) return;

  try {
    const now = Date.now();
    const lastWrite = lastWriteByChannel.get(message.channelId) || 0;
    if (now - lastWrite < THROTTLE_MS) return;

    const ticket = await store.getTicketByChannel(message.guildId, message.channelId);
    if (!ticket || ticket.status !== 'open') {
      store.untrackOpenChannel(message.channelId);
      lastWriteByChannel.delete(message.channelId);
      return;
    }

    lastWriteByChannel.set(message.channelId, now);
    await store.updateTicketRecord(message.guildId, ticket.ticketId, { lastActivity: now });
  } catch (err) {
    console.error('[TicketActivity] Error:', err);
  }
};
