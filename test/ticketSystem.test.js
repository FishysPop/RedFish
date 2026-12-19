const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// Lightweight fallback stubs only when discord.js / mongoose are not installed in the test environment
function ensureModuleStubs() {
  let hasDjs = false;
  let hasMongoose = false;
  try {
    require.resolve('discord.js');
    hasDjs = true;
  } catch {}
  try {
    require.resolve('mongoose');
    hasMongoose = true;
  } catch {}

  if (hasDjs && hasMongoose) return;

  const origLoad = Module._load;

  class MockEmbedBuilder {
    constructor(data = {}) {
      this.data = { fields: [], ...data };
    }
    static from(obj) {
      return new MockEmbedBuilder(obj);
    }
    setColor(c) { this.data.color = c; return this; }
    setTitle(t) { this.data.title = t; return this; }
    setDescription(d) { this.data.description = d; return this; }
    setAuthor(a) { this.data.author = a; return this; }
    setFooter(f) { this.data.footer = f; return this; }
    setThumbnail(u) { this.data.thumbnail = { url: u }; return this; }
    setImage(u) { this.data.image = { url: u }; return this; }
    setTimestamp(ts) { this.data.timestamp = ts || Date.now(); return this; }
    addFields(...args) {
      const flat = args.flat();
      this.data.fields.push(...flat);
      return this;
    }
    toJSON() { return { ...this.data }; }
  }

  class MockActionRowBuilder {
    constructor() { this.components = []; }
    addComponents(...items) { this.components.push(...items.flat()); return this; }
  }

  class MockButtonBuilder {
    constructor() { this.data = {}; }
    setCustomId(v) { this.data.custom_id = v; return this; }
    setLabel(v) { this.data.label = v; return this; }
    setStyle(v) { this.data.style = v; return this; }
    setEmoji(v) { this.data.emoji = v; return this; }
    setDisabled(v) { this.data.disabled = Boolean(v); return this; }
  }

  class MockSelectBuilder {
    constructor() { this.data = { options: [] }; }
    setCustomId(v) { this.data.custom_id = v; return this; }
    setPlaceholder(v) { this.data.placeholder = v; return this; }
    setMinValues(v) { this.data.min_values = v; return this; }
    setMaxValues(v) { this.data.max_values = v; return this; }
    setChannelTypes(...t) { this.data.channel_types = t; return this; }
    addOptions(...o) { this.data.options.push(...o.flat()); return this; }
  }

  class MockModalBuilder {
    constructor() { this.data = {}; this.components = []; }
    setCustomId(v) { this.data.custom_id = v; return this; }
    setTitle(v) { this.data.title = v; return this; }
    addComponents(...c) { this.components.push(...c.flat()); return this; }
  }

  class MockTextInputBuilder {
    constructor() { this.data = {}; }
    setCustomId(v) { this.data.custom_id = v; return this; }
    setLabel(v) { this.data.label = v; return this; }
    setStyle(v) { this.data.style = v; return this; }
    setRequired(v) { this.data.required = Boolean(v); return this; }
    setMaxLength(v) { this.data.max_length = v; return this; }
    setPlaceholder(v) { this.data.placeholder = v; return this; }
    setValue(v) { this.data.value = v; return this; }
  }

  class MockAttachmentBuilder {
    constructor(buf, opts = {}) {
      this.attachment = buf;
      this.name = opts.name;
    }
  }

  const djsStub = {
    EmbedBuilder: MockEmbedBuilder,
    ActionRowBuilder: MockActionRowBuilder,
    ButtonBuilder: MockButtonBuilder,
    ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4 },
    StringSelectMenuBuilder: MockSelectBuilder,
    RoleSelectMenuBuilder: MockSelectBuilder,
    ChannelSelectMenuBuilder: MockSelectBuilder,
    UserSelectMenuBuilder: MockSelectBuilder,
    ModalBuilder: MockModalBuilder,
    TextInputBuilder: MockTextInputBuilder,
    TextInputStyle: { Short: 1, Paragraph: 2 },
    AttachmentBuilder: MockAttachmentBuilder,
    ChannelType: { GuildText: 0, GuildCategory: 4, GuildAnnouncement: 5 },
    MessageFlags: { Ephemeral: 64 },
    GatewayIntentBits: {
      Guilds: 1 << 0,
      GuildMessages: 1 << 9,
      MessageContent: 1 << 15,
    },
    PermissionsBitField: {
      Flags: {
        Administrator: 1n << 3n,
        ManageChannels: 1n << 4n,
        ManageGuild: 1n << 5n,
        ViewChannel: 1n << 10n,
        SendMessages: 1n << 11n,
        ManageMessages: 1n << 13n,
        EmbedLinks: 1n << 14n,
        AttachFiles: 1n << 15n,
        ReadMessageHistory: 1n << 16n,
        AddReactions: 1n << 6n,
        ManageRoles: 1n << 28n,
      },
    },
  };

  class MockSchema {
    constructor(def) { this.def = def; }
    index() {}
  }
  MockSchema.Types = { Mixed: Object };

  const mongooseStub = {
    Schema: MockSchema,
    model: (name) => ({ modelName: name }),
  };

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'discord.js' && !hasDjs) return djsStub;
    if (request === 'mongoose' && !hasMongoose) return mongooseStub;
    return origLoad.apply(this, arguments);
  };
}

ensureModuleStubs();

const { ChannelType, PermissionsBitField, GatewayIntentBits } = require('discord.js');
const store = require('../src/utils/ticketStore');
const panels = require('../src/utils/ticketPanels');
const transcript = require('../src/utils/ticketTranscript');
const manager = require('../src/utils/ticketManager');
const setupPanel = require('../src/utils/ticketSetupPanel');

// In-memory Mongoose-compatible model mock
function createInMemoryModel(initial = []) {
  const rows = initial.map((r) => structuredClone(r));

  function matches(doc, filter) {
    for (const [k, v] of Object.entries(filter || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$in' in v) {
          if (!v.$in.includes(doc[k])) return false;
          continue;
        }
      }
      if (doc[k] !== v) return false;
    }
    return true;
  }

  function applyUpdate(doc, update) {
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        doc[k] = structuredClone(v);
      }
    }
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        doc[k] = Number(doc[k] || 0) + Number(v);
      }
    }
    if (update.$push) {
      for (const [k, v] of Object.entries(update.$push)) {
        if (!Array.isArray(doc[k])) doc[k] = [];
        doc[k].push(structuredClone(v));
      }
    }
  }

  return {
    rows,
    async findOne(filter) {
      const found = rows.find((r) => matches(r, filter));
      return found ? structuredClone(found) : null;
    },
    find(filter) {
      const matched = rows.filter((r) => matches(r, filter)).map((r) => structuredClone(r));
      const chain = {
        sort(spec) {
          const [[field, dir]] = Object.entries(spec);
          matched.sort((a, b) => ((a[field] || 0) - (b[field] || 0)) * dir);
          return chain;
        },
        limit(n) {
          return Promise.resolve(matched.slice(0, n));
        },
        lean() {
          return Promise.resolve(matched);
        },
        then(resolve, reject) {
          return Promise.resolve(matched).then(resolve, reject);
        },
      };
      return chain;
    },
    async create(doc) {
      const copy = structuredClone(doc);
      rows.push(copy);
      return structuredClone(copy);
    },
    async findOneAndUpdate(filter, update, opts = {}) {
      let found = rows.find((r) => matches(r, filter));
      if (!found && opts.upsert) {
        found = { ...filter };
        rows.push(found);
      }
      if (!found) return null;
      applyUpdate(found, update);
      return structuredClone(found);
    },
    async findOneAndDelete(filter) {
      const idx = rows.findIndex((r) => matches(r, filter));
      if (idx === -1) return null;
      const [removed] = rows.splice(idx, 1);
      return structuredClone(removed);
    },
    async exists(filter) {
      return rows.some((r) => matches(r, filter)) ? { _id: '1' } : null;
    },
    async countDocuments(filter) {
      return rows.filter((r) => matches(r, filter)).length;
    },
  };
}

class MockCollection extends Map {
  find(fn) {
    for (const v of this.values()) {
      if (fn(v)) return v;
    }
    return undefined;
  }
}

function createMockGuild({
  id = 'guild_1',
  name = 'RedFish Community',
  readMessageHistory = false,
  messageContentIntent = false,
} = {}) {
  const createdChannels = new MockCollection();
  const createdRoles = new MockCollection();
  const sentDms = [];
  let idSeq = 1000;
  let guild;

  function makeChannel({ id: cid, name: cname, type = ChannelType.GuildText, parentId = null }) {
    const sentMessages = [];
    const editedMessages = [];
    const overwrites = new Map();
    const mockHistory = [];
    const ch = {
      id: cid,
      name: cname,
      type,
      parentId,
      deleted: false,
      get guild() {
        return guild;
      },
      isTextBased: () => type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement,
      permissionsFor: () => ({
        has: (flag) => {
          if (flag === PermissionsBitField.Flags.ReadMessageHistory) return readMessageHistory;
          return true;
        },
      }),
      sentMessages,
      editedMessages,
      overwrites,
      mockHistory,
      permissionOverwrites: {
        async edit(targetId, perms) {
          overwrites.set(targetId, { ...(overwrites.get(targetId) || {}), ...perms });
        },
        async delete(targetId) {
          overwrites.delete(targetId);
        },
        async set(list) {
          overwrites.clear();
          for (const item of list) overwrites.set(item.id, item);
        },
      },
      messages: {
        async edit(msgId, payload) {
          editedMessages.push({ msgId, payload });
          return { id: msgId, ...payload };
        },
        async fetch() {
          if (!readMessageHistory) {
            throw new Error('READ_MESSAGE_HISTORY_FORBIDDEN: channel.messages.fetch must never be called without perms');
          }
          const col = new MockCollection(mockHistory.map((m) => [m.id, m]));
          col.last = () => mockHistory[mockHistory.length - 1];
          return col;
        },
      },
      async send(payload) {
        const msg = { id: `msg_${++idSeq}`, ...payload };
        sentMessages.push(msg);
        return msg;
      },
      async setParent(pid) {
        ch.parentId = pid;
        return ch;
      },
      async setName(n) {
        ch.name = n;
        return ch;
      },
      async delete() {
        ch.deleted = true;
      },
    };
    createdChannels.set(cid, ch);
    return ch;
  }

  const staffRole = { id: 'role_staff', name: 'Support Team' };
  createdRoles.set(staffRole.id, staffRole);

  const openCat = makeChannel({ id: 'cat_open', name: 'Tickets', type: ChannelType.GuildCategory });
  const closedCat = makeChannel({ id: 'cat_closed', name: 'Closed Tickets', type: ChannelType.GuildCategory });
  const panelChan = makeChannel({ id: 'chan_panel', name: 'support', type: ChannelType.GuildText });
  const transcriptChan = makeChannel({ id: 'chan_transcripts', name: 'ticket-transcripts', type: ChannelType.GuildText });
  const logChan = makeChannel({ id: 'chan_logs', name: 'ticket-logs', type: ChannelType.GuildText });

  guild = {
    id,
    name,
    iconURL: () => 'https://cdn.example.com/icon.png',
    members: {
      me: {
        id: 'bot_1',
        permissions: {
          has: (flag) => {
            if (flag === PermissionsBitField.Flags.ReadMessageHistory) return readMessageHistory;
            return true;
          },
        },
        permissionsIn: () => ({
          has: (flag) => {
            if (flag === PermissionsBitField.Flags.ReadMessageHistory) return readMessageHistory;
            return true;
          },
        }),
      },
      cache: new Map(),
      async fetch(uid) {
        return {
          id: uid,
          user: { id: uid, username: `user_${uid}` },
          roles: { cache: new Map() },
          permissions: { has: () => false },
        };
      },
    },
    roles: {
      cache: createdRoles,
      async fetch(rid) {
        return createdRoles.get(rid) || null;
      },
      async create({ name: rname }) {
        const r = { id: `role_${++idSeq}`, name: rname };
        createdRoles.set(r.id, r);
        return r;
      },
    },
    channels: {
      cache: createdChannels,
      async fetch(cid) {
        return createdChannels.get(cid) || null;
      },
      async create(opts) {
        return makeChannel({
          id: `chan_${++idSeq}`,
          name: opts.name,
          type: opts.type,
          parentId: opts.parent || null,
        });
      },
    },
    client: {
      options: {
        intents: messageContentIntent
          ? [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
          : [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
      },
      users: {
        async fetch(uid) {
          return {
            id: uid,
            username: `user_${uid}`,
            async send(payload) {
              sentDms.push({ uid, payload });
              return { id: `dm_${++idSeq}` };
            },
          };
        },
      },
      guilds: {
        cache: new Map(),
        async fetch() { return guild; },
      },
    },
    _helpers: { openCat, closedCat, panelChan, transcriptChan, logChan, sentDms },
  };

  guild.client.guilds.cache.set(guild.id, guild);
  return guild;
}

function makeMember({ id, username = 'tester', isAdmin = false, roles = [] }) {
  const roleMap = new Map(roles.map((r) => [r, { id: r }]));
  return {
    id,
    user: { id, username },
    roles: { cache: roleMap },
    permissions: {
      has: (flag) =>
        isAdmin &&
        (flag === PermissionsBitField.Flags.Administrator ||
          flag === PermissionsBitField.Flags.ManageGuild),
    },
  };
}

describe('RedFish Upgraded Ticket System', () => {
  let configModel;
  let recordModel;
  let legacyModel;

  beforeEach(() => {
    configModel = createInMemoryModel();
    recordModel = createInMemoryModel();
    legacyModel = createInMemoryModel();
    store.__setModels({
      TicketConfig: configModel,
      TicketRecord: recordModel,
      LegacyTicket: legacyModel,
    });
  });

  test('auto-migrates legacy RedFish Ticket model into TicketConfig seamlessly', async () => {
    legacyModel.rows.push({
      guildId: 'legacy_guild',
      category: 'old_cat_123',
      ticketNumber: 42,
      role: 'old_role_456',
    });

    const doc = await store.getGuildDoc('legacy_guild');
    assert.equal(doc.ticketCounter, 41);
    assert.deepEqual(doc.config.staffRoleIds, ['old_role_456']);
    assert.equal(doc.config.defaultCategoryChannelId, 'old_cat_123');
    assert.equal(doc.categories.length, 1);
    assert.equal(doc.panels.length, 1);
  });

  test('resilient emoji, color, channel naming, and 45-char intake modal builders', () => {
    assert.equal(panels.resolveColor('#e66229'), 0xe66229);
    assert.equal(panels.resolveColor('#f0a'), 0xff00aa);
    assert.equal(panels.resolveColor('invalid', 0x123456), 0x123456);

    assert.deepEqual(panels.parseEmoji('<a:fire:123456789012345678>'), {
      animated: true,
      name: 'fire',
      id: '123456789012345678',
    });
    assert.equal(panels.parseEmoji('🎫'), '🎫');
    assert.equal(panels.parseEmoji('not_an_emoji'), null);

    assert.equal(
      panels.formatChannelName('{category}-{user}-{number}', {
        number: 7,
        user: { username: 'Fishy Pop!' },
        categoryName: 'Report an Issue',
      }),
      'report-an-issue-fishy-pop-0007'
    );

    const modal = panels.buildIntakeModal({
      panelId: 'panel_1',
      category: {
        id: 'cat_1',
        name: 'A'.repeat(60),
        questions: [
          { label: 'Q'.repeat(80), style: 'short', required: false },
        ],
      },
      forUserId: 'u_1',
      prefilledSubject: 'Billing question',
    });
    assert.equal(modal.data.title.length, 45);
    const input = modal.components[0].components[0];
    assert.equal(input.data.label.length, 45);
    assert.equal(input.data.required, false);
    assert.equal(input.data.value, 'Billing question');
  });

  test('multi-panel creation does NOT auto-link new categories into unrelated panels', async () => {
    const c1 = await store.createCategory('g1', { name: 'General' });
    await store.createPanel('g1', { name: 'Support Panel', categoryIds: [c1.id] });
    await store.createPanel('g1', { name: 'Staff Apps', categoryIds: [] });

    const c2 = await store.createCategory('g1', { name: 'App Review' });
    const allPanels = await store.listPanels('g1');
    assert.deepEqual(allPanels[0].categoryIds, [c1.id]);
    assert.ok(!allPanels[0].categoryIds.includes(c2.id));
  });

  test('HTML Transcript parser escapes XSS, protects code blocks & URLs, and renders grouped messages', () => {
    const md = transcript.parseDiscordMarkdown(
      'Check `my_var_name` and https://example.com/some_path_here plus **bold** ||secret|| <script>alert(1)</script>'
    );
    assert.ok(!md.includes('<script>alert(1)</script>'));
    assert.ok(md.includes('<code>') || md.includes('inline-code'));
    assert.ok(md.includes('my_var_name')); // underscores inside inline code not mangled
    assert.ok(md.includes('https://example.com/some_path_here')); // underscores inside URL not mangled
    assert.ok(md.includes('<strong>bold</strong>'));
    assert.ok(md.includes('class="spoiler"'));

    const html = transcript.generateTranscriptHtml(
      {
        number: 12,
        channelName: 'support-0012',
        categoryName: 'General Support',
        openerId: 'u1',
        openerTag: 'alice',
        status: 'locked',
        createdAt: Date.now() - 60_000,
        closedAt: Date.now(),
        closeReason: 'Resolved',
        answers: [{ question: 'Issue?', answer: 'Need help' }],
      },
      [
        {
          id: 'm1',
          author: { id: 'u1', username: 'alice', bot: false },
          content: 'Hello **world**!',
          createdTimestamp: Date.now() - 30_000,
          embeds: [],
          attachments: new Map(),
        },
      ],
      { guildName: 'RedFish' }
    );
    assert.ok(html.includes('Hello <strong>world</strong>!'));
    assert.ok(html.includes('RedFish Ticket Transcript'));
  });

  test('streamlined controls include transcript (not summary) and all 16 new Fill emojis parse cleanly', async () => {
    assert.deepEqual(store.CONTROL_KEYS, ['claim', 'addUser', 'addStaff', 'removeUser', 'transcript', 'close']);
    const emojis = require('../src/utils/ticketEmojis');
    for (const key of [
      'ticket', 'settings', 'generalSupport', 'serverSupport', 'reportIssue',
      'claim', 'unclaim', 'addUser', 'addStaff', 'removeUser',
      'transcript', 'close', 'reopen', 'delete', 'statusOpen', 'statusLocked', 'statusClosed',
    ]) {
      assert.ok(typeof emojis[key] === 'string' && emojis[key].length > 0, `Missing emoji key ${key}`);
      const parsed = panels.parseEmoji(emojis[key]);
      assert.ok(parsed && typeof parsed === 'object' && parsed.id && parsed.name, `Custom emoji ${key} failed parseEmoji`);
    }

    // Verify stale deleted Duotone IDs stored in MongoDB auto-heal to the new Fill emojis
    configModel.rows.push({
      guildId: 'stale_emoji_guild',
      enabled: true,
      ticketCounter: 5,
      config: {
        controls: {
          claim: { enabled: true, label: 'Claim', emoji: '<:handwavingduotone128:1583634907526332507>', style: 'success' },
          addUser: { enabled: true, label: 'Add User', emoji: '<:userplusduotone128:1583634815553380513>', style: 'secondary' },
          close: { enabled: true, label: 'Close', emoji: '<:lockduotone128:1583634756753428530>', style: 'danger' },
        },
      },
      categories: [
        { id: 'c1', name: 'General', emoji: '<:rf_general:1583634194322685962>', enabled: true },
      ],
      panels: [
        { id: 'p1', name: 'Support', embed: { description: '# <:rf_ticket:1583634065930723408> Support' } },
      ],
    });
    const healed = await store.getGuildDoc('stale_emoji_guild');
    assert.equal(healed.config.controls.claim.emoji, emojis.claim);
    assert.equal(healed.config.controls.addUser.emoji, emojis.addUser);
    assert.equal(healed.config.controls.close.emoji, emojis.close);
    assert.equal(healed.categories[0].emoji, emojis.generalSupport);
    assert.ok(healed.panels[0].embed.description.includes(emojis.ticket));
  });

  test('WITHOUT read perms / MessageContent intent: hides Transcript button and makes ZERO messages.fetch calls', async () => {
    const guild = createMockGuild({ readMessageHistory: false, messageContentIntent: false });
    const { panelChan, transcriptChan, logChan, closedCat, sentDms } = guild._helpers;

    const quick = await manager.runQuickSetup(guild, {
      channel: panelChan,
      mode: 'select',
      botUserId: 'bot_1',
    });
    assert.equal(quick.categories.length, 3);
    assert.ok(quick.published);

    await store.updateGuildConfig(guild.id, {
      staffRoleIds: ['role_staff'],
      transcriptChannelId: transcriptChan.id,
      logChannelId: logChan.id,
      closedCategoryChannelId: closedCat.id,
      closeAction: 'lock',
      claimProtection: true,
      dmTranscript: true,
    });

    const refreshed = await manager.refreshPanel(guild, quick.panel.id);
    assert.equal(refreshed, true);
    assert.equal(panelChan.editedMessages.length, 1);

    const doc = await store.getGuildDoc(guild.id);
    const category = doc.categories[0];

    const opener = { id: 'u_opener', username: 'alice' };
    const { ticket, channel } = await manager.openTicket({
      guild,
      openerUser: opener,
      category,
      panelId: quick.panel.id,
      answers: [{ question: 'How can we help?', answer: 'Music bot question' }],
    });
    assert.equal(ticket.number, 1);
    assert.equal(store.isTrackedOpenChannel(channel.id), true);

    // Verify Transcript button was automatically hidden!
    const welcomeButtons = channel.sentMessages[0].components.flatMap((r) => r.components);
    assert.ok(!welcomeButtons.some((b) => String(b.data.custom_id).includes(':transcript:')));

    // Enforce maxOpenPerUser = 1
    await assert.rejects(
      () => manager.openTicket({ guild, openerUser: opener, category }),
      /maximum number of open tickets/
    );

    const staff1 = makeMember({ id: 'u_staff1', username: 'mod1', roles: ['role_staff'] });
    const staff2 = makeMember({ id: 'u_staff2', username: 'mod2', roles: ['role_staff'] });
    const admin = makeMember({ id: 'u_admin', username: 'admin', isAdmin: true });

    const claimRes = await manager.claimTicket({
      guild,
      channel,
      ticket,
      member: staff1,
      config: doc.config,
      category,
    });
    assert.equal(claimRes.claimed, true);

    await assert.rejects(
      () =>
        manager.claimTicket({
          guild,
          channel,
          ticket: claimRes.ticket,
          member: staff2,
          config: doc.config,
          category,
        }),
      /already claimed/
    );

    const addRes = await manager.addUsersToTicket({
      guild,
      channel,
      ticket: claimRes.ticket,
      actorMember: staff1,
      targetUserIds: ['u_friend'],
      config: doc.config,
      category,
      asStaff: false,
    });

    // Close without perms: ZERO messages.fetch calls, 0 transcript posts, 0 transcript DMs, still logs to audit log
    const closed = await manager.closeTicket({
      guild,
      channel,
      ticket: addRes.ticket,
      actorUser: staff1.user,
      actorMember: staff1,
      reason: 'All sorted!',
      config: doc.config,
      category,
    });
    assert.equal(closed.status, 'locked');
    assert.equal(channel.parentId, closedCat.id);
    assert.equal(channel.overwrites.get('u_opener').SendMessages, false);
    assert.equal(channel.overwrites.get('u_friend').SendMessages, false);
    assert.equal(transcriptChan.sentMessages.length, 0);
    assert.equal(sentDms.length, 0);
    assert.ok(logChan.sentMessages.length >= 1);

    const reopened = await manager.reopenTicket({
      guild,
      channel,
      ticket: closed,
      actorMember: admin,
      config: doc.config,
      category,
    });
    assert.equal(reopened.status, 'open');
    assert.equal(channel.overwrites.get('u_opener').SendMessages, true);
    assert.equal(channel.overwrites.get('u_friend').SendMessages, true);

    const dash = await setupPanel.buildSetupDashboard(guild);
    assert.equal(dash.embeds.length, 1);
    const embedStudio = await setupPanel.buildEmbedEditor(guild, quick.panel.id);
    assert.equal(embedStudio.embeds.length, 2);

    await store.addCanned(guild.id, 'greeting', 'Hello! How can our team help today?');
    await manager.sendCannedReply({
      guild,
      channel,
      ticket: reopened,
      actorMember: staff1,
      cannedName: 'greeting',
      config: doc.config,
      category,
    });
    assert.ok(channel.sentMessages.some((m) => m.content === 'Hello! How can our team help today?'));

    await store.addBlacklist(guild.id, 'u_banned', 'Spamming tickets', admin.id);
    await assert.rejects(
      () =>
        manager.openTicket({
          guild,
          openerUser: { id: 'u_banned', username: 'spammer' },
          category,
        }),
      /Spamming tickets/
    );

    await store.updateGuildConfig(guild.id, { autoCloseHours: 1, closeAction: 'lock' });
    await store.updateTicketRecord(guild.id, reopened.ticketId, {
      lastActivity: Date.now() - 2 * 3600 * 1000,
    });
    const autoClosed = await manager.runAutoClose(guild.client);
    assert.equal(autoClosed, 1);
  });

  test('WITH ReadMessageHistory + MessageContent intent: shows Transcript button and generates HTML transcript on close', async () => {
    const guild = createMockGuild({
      id: 'guild_transcripts',
      readMessageHistory: true,
      messageContentIntent: true,
    });
    const { panelChan, transcriptChan, logChan, sentDms } = guild._helpers;

    await manager.runQuickSetup(guild, { channel: panelChan, mode: 'buttons', botUserId: 'bot_1' });
    await store.updateGuildConfig(guild.id, {
      staffRoleIds: ['role_staff'],
      transcriptChannelId: transcriptChan.id,
      logChannelId: logChan.id,
      closeAction: 'lock',
      dmTranscript: true,
    });

    const doc = await store.getGuildDoc(guild.id);
    const category = doc.categories[0];
    const opener = { id: 'u_opener', username: 'alice' };
    const staff1 = makeMember({ id: 'u_staff1', username: 'mod1', roles: ['role_staff'] });

    const { ticket, channel } = await manager.openTicket({ guild, openerUser: opener, category });

    // Transcript button IS shown when permissions + intent are present
    const welcomeButtons = channel.sentMessages[0].components.flatMap((r) => r.components);
    assert.ok(welcomeButtons.some((b) => String(b.data.custom_id).includes(':transcript:')));

    channel.mockHistory.push({
      id: 'msg_hist_1',
      author: { id: 'u_opener', username: 'alice', bot: false },
      content: 'Hi staff, can you help me?',
      createdTimestamp: Date.now() - 10_000,
      embeds: [],
      attachments: new Map(),
    });

    await manager.closeTicket({
      guild,
      channel,
      ticket,
      actorUser: staff1.user,
      actorMember: staff1,
      reason: 'Fixed!',
      config: doc.config,
      category,
    });

    assert.equal(transcriptChan.sentMessages.length, 1);
    assert.equal(sentDms.length, 1);
    const html = transcriptChan.sentMessages[0].files[0].attachment.toString('utf8');
    assert.ok(html.includes('Hi staff, can you help me?'));
    assert.equal(transcriptChan.sentMessages[0].files[0].name, 'transcript-0001.html');
  });
});
