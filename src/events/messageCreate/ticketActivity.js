const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');

// Throttle DB lastActivity writes to at most once every 60 seconds per channel
const lastWriteByChannel = new Map();
const THROTTLE_MS = 60_000;

/**
 * Tracks lastActivity (for auto-close) and firstResponseAt (for analytics)
 * using ONLY message metadata (channelId, guildId, author.id) — NEVER reads message.content.
 * Uses an O(1) in-memory open ticket channel Set so non-ticket messages incur zero DB overhead.
 */
module.exports = async (message) => {
  if (!message || !message.guildId || !message.author || message.author.bot) return;
  if (!store.isTrackedOpenChannel(message.channelId)) return;

  try {
    const now = Date.now();
    const lastWrite = lastWriteByChannel.get(message.channelId) || 0;
    const ticket = await store.getTicketByChannel(message.guildId, message.channelId);
    if (!ticket || ticket.status !== 'open') {
      store.untrackOpenChannel(message.channelId);
      lastWriteByChannel.delete(message.channelId);
      return;
    }

    const needsFirstResponse = !ticket.firstResponseAt && message.author.id !== ticket.openerId;
    if (!needsFirstResponse && now - lastWrite < THROTTLE_MS) return;

    const patch = { lastActivity: now };
    if (needsFirstResponse) {
      const doc = await store.getGuildDoc(message.guildId, { createIfMissing: false });
      const category = doc?.categories?.find((c) => c.id === ticket.categoryId) || null;
      if (doc && manager.canManageTicket(message.member, ticket, doc.config, category)) {
        patch.firstResponseAt = now;
      }
    }

    lastWriteByChannel.set(message.channelId, now);
    await store.updateTicketRecord(message.guildId, ticket.ticketId, patch);
  } catch (err) {
    console.error('[TicketActivity] Error:', err);
  }
};
