const store = require('../../utils/ticketStore');
const manager = require('../../utils/ticketManager');

const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

module.exports = (client) => {
  const start = async () => {
    try {
      const guildIds = Array.from(client.guilds.cache.keys());
      await store.primeOpenTicketCache(guildIds);
    } catch (err) {
      console.error('[TicketAutoClose] Failed to prime open ticket cache:', err);
    }

    setInterval(() => {
      manager.runAutoClose(client).catch((err) => {
        console.error('[TicketAutoClose] Auto-close sweep failed:', err);
      });
    }, CHECK_INTERVAL_MS);
  };

  if (client.isReady && client.isReady()) {
    start();
  } else {
    client.once('clientReady', start);
  }
};
