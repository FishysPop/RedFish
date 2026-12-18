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

const { ChannelType, PermissionsBitField } = require('discord.js');
const store = require('../src/utils/ticketStore');
const panels = require('../src/utils/ticketPanels');
const summary = require('../src/utils/ticketSummary');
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

function createMockGuild({ id = 'guild_1', name = 'RedFish Community' } = {}) {
  const createdChannels = new MockCollection();
  const createdRoles = new MockCollection();
  const sentDms = [];
  let idSeq = 1000;

  function makeChannel({ id: cid, name: cname, type = ChannelType.GuildText, parentId = null }) {
    const sentMessages = [];
    const editedMessages = [];
    const overwrites = new Map();
    const ch = {
      id: cid,
      name: cname,
      type,
      parentId,
      deleted: false,
      isTextBased: () => type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement,
      sentMessages,
      editedMessages,
      overwrites,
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
          throw new Error('READ_MESSAGE_HISTORY_FORBIDDEN: channel.messages.fetch must never be called');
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
  const summaryChan = makeChannel({ id: 'chan_summary', name: 'ticket-summaries', type: ChannelType.GuildText });
  const logChan = makeChannel({ id: 'chan_logs', name: 'ticket-logs', type: ChannelType.GuildText });

  const guild = {
    id,
    name,
    iconURL: () => 'https://cdn.example.com/icon.png',
    members: {
      me: {
        id: 'bot_1',
        permissions: { has: () => true },
        permissionsIn: () => ({ has: () => true }),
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
    _helpers: { openCat, closedCat, panelChan, summaryChan, logChan, sentDms },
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

  test('HTML Ticket Summary escapes XSS, separates staff notes from opener copy, and needs zero message content', () => {
    const ticket = {
      ticketId: 'ticket_1',
      number: 12,
      channelName: 'support-0012',
      categoryName: 'General Support',
      openerId: 'user_1',
      openerTag: '<script>alert(1)</script>',
      status: 'locked',
      priority: 'high',
      claimedBy: 'staff_1',
      createdAt: Date.now() - 120_000,
      firstResponseAt: Date.now() - 90_000,
      closedAt: Date.now(),
      closeReason: 'Resolved cleanly',
      participants: ['user_1', 'user_2'],
      staffIds: ['staff_2'],
      answers: [{ question: 'Issue?', answer: 'Need <b>help</b>' }],
      notes: [{ authorId: 'staff_1', authorName: 'Mod', text: 'SECRET_STAFF_NOTE', at: Date.now() }],
      events: [
        { type: 'opened', actorId: 'user_1', actorName: 'Fishy', detail: 'Opened', at: Date.now() - 120_000 },
        { type: 'note', actorId: 'staff_1', actorName: 'Mod', detail: 'Added internal note', at: Date.now() - 60_000 },
      ],
      feedback: { rating: 5, comment: 'Super fast!', by: 'user_1', at: Date.now() },
    };

    const staffHtml = summary.generateTicketSummaryHtml(ticket, {
      guildName: 'RedFish',
      includeStaffNotes: true,
    });
    const memberHtml = summary.generateTicketSummaryHtml(ticket, {
      guildName: 'RedFish',
      includeStaffNotes: false,
    });

    assert.ok(!staffHtml.includes('<script>alert(1)</script>'));
    assert.ok(staffHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(staffHtml.includes('SECRET_STAFF_NOTE'));
    assert.ok(!memberHtml.includes('SECRET_STAFF_NOTE'));
    assert.ok(memberHtml.includes('★★★★★ (5/5)'));
    assert.ok(memberHtml.includes('no message content permission required'));
  });

  test('full end-to-end lifecycle works with ZERO channel.messages.fetch calls (no ReadMessageHistory)', async () => {
    const guild = createMockGuild();
    const { panelChan, summaryChan, logChan, closedCat, sentDms } = guild._helpers;

    // 1. Quick setup
    const quick = await manager.runQuickSetup(guild, {
      channel: panelChan,
      mode: 'select',
      botUserId: 'bot_1',
    });
    assert.equal(quick.categories.length, 3);
    assert.ok(quick.published);
    assert.equal(panelChan.sentMessages.length, 1);

    // Configure summary/log/closed category + staff role
    await store.updateGuildConfig(guild.id, {
      staffRoleIds: ['role_staff'],
      summaryChannelId: summaryChan.id,
      logChannelId: logChan.id,
      closedCategoryChannelId: closedCat.id,
      closeAction: 'lock',
      claimProtection: true,
      dmSummary: true,
      feedbackEnabled: true,
    });

    // Live panel refresh uses PATCH (messages.edit), NEVER messages.fetch!
    const refreshed = await manager.refreshPanel(guild, quick.panel.id);
    assert.equal(refreshed, true);
    assert.equal(panelChan.editedMessages.length, 1);

    const doc = await store.getGuildDoc(guild.id);
    const category = doc.categories[0];

    // 2. Open ticket
    const opener = { id: 'u_opener', username: 'alice' };
    const { ticket, channel } = await manager.openTicket({
      guild,
      openerUser: opener,
      category,
      panelId: quick.panel.id,
      answers: [{ question: 'How can we help?', answer: 'Music bot question' }],
    });
    assert.equal(ticket.number, 1);
    assert.equal(channel.sentMessages.length, 1);
    assert.equal(store.isTrackedOpenChannel(channel.id), true);

    // Enforce maxOpenPerUser = 1
    await assert.rejects(
      () => manager.openTicket({ guild, openerUser: opener, category }),
      /maximum number of open tickets/
    );

    // 3. Claim + Claim takeover protection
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
    assert.equal(claimRes.ticket.claimedBy, 'u_staff1');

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

    // 4. Add participant + add ad-hoc staff + internal note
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
    assert.ok(addRes.ticket.participants.includes('u_friend'));

    const noted = await manager.addInternalNote({
      guild,
      channel,
      ticket: addRes.ticket,
      actorMember: staff1,
      text: 'Verified user details privately',
      config: doc.config,
      category,
    });
    assert.equal(noted.notes.length, 1);

    // 5. Close in LOCK mode -> locks BOTH opener AND added participant, moves to closedCat, DMs opener without notes, sends staff copy with notes
    const closed = await manager.closeTicket({
      guild,
      channel,
      ticket: noted,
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
    assert.equal(summaryChan.sentMessages.length, 1);
    assert.equal(sentDms.length, 2); // 1 summary DM + 1 CSAT rating DM

    // Verify opener DM HTML stripped internal staff note while staff channel HTML kept it
    const staffHtml = summaryChan.sentMessages[0].files[0].attachment.toString('utf8');
    const openerHtml = sentDms[0].payload.files[0].attachment.toString('utf8');
    assert.ok(staffHtml.includes('Verified user details privately'));
    assert.ok(!openerHtml.includes('Verified user details privately'));

    // 6. Reopen restores BOTH opener AND added participant and moves back to openCat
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

    // 7. Record CSAT Feedback & check analytics
    await manager.recordFeedback({
      client: guild.client,
      guildId: guild.id,
      ticketId: reopened.ticketId,
      user: opener,
      rating: 5,
      comment: 'Awesome support!',
    });

    const stats = await store.getStats(guild.id);
    assert.equal(stats.total, 1);
    assert.equal(stats.avgRating, 5);
    assert.equal(stats.ratingCount, 1);

    // 8. Dashboard & Dual-Embed Preview build cleanly
    const dash = await setupPanel.buildSetupDashboard(guild);
    assert.equal(dash.embeds.length, 1);
    const embedStudio = await setupPanel.buildEmbedEditor(guild, quick.panel.id);
    assert.equal(embedStudio.embeds.length, 2); // Settings + Live Preview

    // 9. Canned response works and updates firstResponseAt / audit timeline
    await store.addCanned(guild.id, 'greeting', 'Hello! How can our team help today?');
    const afterCanned = await manager.sendCannedReply({
      guild,
      channel,
      ticket: reopened,
      actorMember: staff1,
      cannedName: 'greeting',
      config: doc.config,
      category,
    });
    assert.ok(channel.sentMessages.some((m) => m.content === 'Hello! How can our team help today?'));
    assert.ok(afterCanned.events.some((e) => e.type === 'canned'));

    // 10. Blacklist blocks opening tickets with custom reason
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

    // 11. Inactivity auto-close closes stale tickets cleanly
    await store.updateGuildConfig(guild.id, { autoCloseHours: 1, closeAction: 'lock' });
    await store.updateTicketRecord(guild.id, reopened.ticketId, {
      lastActivity: Date.now() - 2 * 3600 * 1000,
    });
    const autoClosed = await manager.runAutoClose(guild.client);
    assert.equal(autoClosed, 1);
    const postAuto = await store.getTicketById(guild.id, reopened.ticketId);
    assert.equal(postAuto.status, 'locked');
    assert.match(postAuto.closeReason, /Auto-closed after 1 hour/);
  });
});
