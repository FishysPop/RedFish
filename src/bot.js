require("dotenv").config();
const { Client, GatewayIntentBits, Collection, Options } = require("discord.js");
const mongoose = require("mongoose");
const { CommandHandler } = require('djs-commander');
const fs = require('fs');
const Topgg = require("@top-gg/sdk");
const { ClusterClient, getInfo } = require('discord-hybrid-sharding');
const AnalyticsModel = require("./models/Analytics"); 
const GuildAnalyticsModel = require("./models/GuildAnalytics"); 
const cacheManager = require('./utils/cacheManager');
const { Client: YTIClient } = require("youtubei");


const path = require('path');

const clientOptions = {
  shards: getInfo().SHARD_LIST,
  shardCount: getInfo().TOTAL_SHARDS,
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildModeration,
    ...(process.env.MESSAGE_CONTENT_INTENT === 'true' ? [GatewayIntentBits.MessageContent] : []),
  ],
  sweepers: {
    ...Options.defaultSweeperSettings,
    messages: {
      interval: 3600, // Every hour
      lifetime: 1800, // Remove messages older than 30 minutes
    },
    users: {
      interval: 3600, // Every hour
      filter: () => user => user.id !== client.user.id,
    },
  },
};

const client = new Client(clientOptions);
client.cluster = new ClusterClient(client);
client.cacheManager = cacheManager;
cacheManager.initializeCacheManager(client); 


if (process.env.LAVALINK === 'true') {
  const { applyLavalinkPatches } = require("./utils/lavalinkPatch");
  applyLavalinkPatches();
  const { LavalinkManager } = require("lavalink-client");
  const lavaNodes = [];
  const lavaURI = process.env.LAVALINK_URI; 
  if (lavaURI) {
    const nodes = lavaURI.split(';');
    nodes.forEach((nodeStr, index) => {
      const colonIdx = nodeStr.indexOf(':');
      const atIdx = nodeStr.indexOf('@', colonIdx);
      if (colonIdx !== -1 && atIdx !== -1) {
        const ip = nodeStr.substring(0, colonIdx);
        const port = parseInt(nodeStr.substring(colonIdx + 1, atIdx), 10);
        const password = nodeStr.substring(atIdx + 1);
        lavaNodes.push({
          id: `${process.env.NAME || 'node'}_${index + 1}`,
          host: ip,
          port,
          authorization: password,
          secure: false,
          autoChecks: {
            sourcesValidations: false
          }
        });
      } else {
        console.warn(`Invalid Lavalink node configuration: ${nodeStr}`);
      }
    });
  } else {
    console.warn('No Lavalink node configuration found. eg LAVALINK_URI = YOUR_IP:PORT@PASSWORD');
  }

  client.manager = new LavalinkManager({
    nodes: lavaNodes,
    sendToShard: (guildId, payload) => {
      const guild = client.guilds.cache.get(guildId);
      if (guild) guild.shard.send(payload);
    },
    client: {
      id: process.env.CLIENT_ID || "1050000000000000000",
      username: "RedFish",
    },
    autoMove: true,
    autoSkipOnResolveError: true,
    playerOptions: {
      defaultSearchPlatform: "ytmsearch",
      onEmptyQueue: {
      },
      onDisconnect: {
        destroy: true,
        autoReconnect: true,
      },
    },
  });
  client.manager.client = client;

  client.once("ready", () => {
    client.manager.options.client.id = client.user.id;
    client.manager.options.client.username = client.user.username;
    client.manager.init(client.user.id);
    const handleExcessiveLavalinkErrors = require('./utils/handleExcessiveLavaErrors');
    if (typeof handleExcessiveLavalinkErrors.syncDemotedNodesFromCluster0 === 'function') {
      handleExcessiveLavalinkErrors.syncDemotedNodesFromCluster0(client);
    }
  });

  client.on("raw", (d) => client.manager.sendRawData(d).catch(() => {}));
  require('./events/lavaEvents/lavaEvents.js')(client);
  const playCommand = require('./commands/music/play.js');
  const playnextCommand = require('./commands/music/playnext.js');
  client.commands = new Collection();
  client.commands.set('play', playCommand);
  client.commands.set('playnext', playnextCommand);
}

if (process.env.LAVALINK !== 'true') {
  throw new Error('You need to enable Lavalink for the bot to work. Please set LAVALINK=true in your environment variables.');
}

// Register ticket commands with autocomplete support on client.commands
client.commands = client.commands || new Collection();
client.commands.set('ticket', require('./commands/admin/ticket.js'));
client.commands.set('ticketconfig', require('./commands/admin/ticketconfig.js'));
client.commands.set('ticketpanel', require('./commands/admin/ticketpanel.js'));

client.totalTracksPlayed = 0;
client.playerType = 'lavalink';
client.userInteractions = new Map();
const interactionCleanupInterval = 60000; 

setInterval(() => {
  const now = Date.now();
  client.userInteractions.forEach((timestamp, userId) => {
    if (now - timestamp > 60000) { 
      client.userInteractions.delete(userId);
    }
  });
}, interactionCleanupInterval);
console.log("Player Type:",client.playerType);
require('./events/errors/handleErrors.js')(client);

if (process.env.TOP_GG) {
  client.topgg = new Topgg.Api(process.env.TOP_GG);
} else {
  console.log("Top.gg Disabled")
}
const ytiClient = new YTIClient();
client.ytiClient = ytiClient;

new CommandHandler({
  client,
  commandsPath: path.join(__dirname, 'commands'),
  eventsPath: path.join(__dirname, 'events'),
  //testServer: process.env.GUILD_ID,
});


(async () => {
  try {
    mongoose.set("strictQuery", false);
    const maxPoolSize = parseInt(process.env.MONGO_MAX_POOL_SIZE, 10) || 10;
    const minPoolSize = parseInt(process.env.MONGO_MIN_POOL_SIZE, 10) || 2;
    await mongoose.connect(process.env.MONGODB_URI, {
      maxPoolSize,
      minPoolSize,
      maxIdleTimeMS: 30000,
      serverSelectionTimeoutMS: 10000
    });
    console.log("Connected to DB.");

    const gracefulDbShutdown = async () => {
      try {
        if (mongoose.connection.readyState !== 0) {
          await mongoose.connection.close(false);
        }
      } catch (err) {
        console.error('[Bot] Error closing Mongoose connection:', err);
      }
    };
    process.once('SIGINT', gracefulDbShutdown);
    process.once('SIGTERM', gracefulDbShutdown);
    if (process.env.DEBUG === 'true') {
      console.debug('[Bot] Cluster client info:', {
        clusterId: client.cluster?.id,
        hasCluster: !!client.cluster,
        shardList: getInfo().SHARD_LIST,
        totalShards: getInfo().TOTAL_SHARDS
      });
    }

    // Start the analytics processor on all clusters.
    // The processor will handle its role (main/secondary) internally.
    const { startAnalyticsProcessor } = require('./utils/cacheManager');
    if (process.env.DEBUG === 'true') {
      console.debug('[Bot] Starting analytics processor');
    }
    startAnalyticsProcessor(AnalyticsModel, GuildAnalyticsModel);
    require('./events/giveawayEvents/checkGiveaway.js')(client);
    require('./events/ticketEvents/checkAutoClose.js')(client);
    client.login(process.env.TOKEN); 
  } catch (error) {
    console.log(`Error: ${error}`);
  }
})();

process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;

  if (process.env.DEBUG === 'true') {
    console.debug('[Bot] Received IPC message:', {
      messageType: message.type,
      clusterId: client.cluster?.id,
      isMainCluster: client.cluster?.id === 0,
      messageKeys: Object.keys(message)
    });
  }
});

module.exports = client;
