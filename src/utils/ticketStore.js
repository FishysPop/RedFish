const crypto = require('node:crypto');
const TicketConfig = require('../models/TicketConfig');
const TicketRecord = require('../models/TicketRecord');
const LegacyTicket = require('../models/Ticket');

const BRAND_COLOR = 0xe66229;

const DEFAULT_CONTROLS = {
  claim: {
    enabled: true,
    label: 'Claim',
    emoji: '✋',
    style: 'success',
    unclaimLabel: 'Unclaim',
    unclaimEmoji: '↩️',
  },
  addUser: {
    enabled: true,
    label: 'Add User',
    emoji: '➕',
    style: 'secondary',
  },
  addStaff: {
    enabled: false,
    label: 'Add Staff',
    emoji: '🛡️',
    style: 'secondary',
  },
  removeUser: {
    enabled: false,
    label: 'Remove User',
    emoji: '➖',
    style: 'secondary',
  },
  priority: {
    enabled: true,
    label: 'Priority',
    emoji: '🏷️',
    style: 'secondary',
  },
  rename: {
    enabled: false,
    label: 'Rename',
    emoji: '✏️',
    style: 'secondary',
  },
  note: {
    enabled: true,
    label: 'Note',
    emoji: '📝',
    style: 'secondary',
  },
  summary: {
    enabled: true,
    label: 'Summary',
    emoji: '📄',
    style: 'secondary',
  },
  close: {
    enabled: true,
    label: 'Close',
    emoji: '🔒',
    style: 'danger',
  },
};

const CONTROL_KEYS = Object.keys(DEFAULT_CONTROLS);

const DEFAULT_PANEL_EMBED = {
  title: null,
  description: [
    '# 🎫 Support Tickets',
    '### Select an option below to open a private ticket with our team.',
    '-# Please include as much detail as possible so staff can help you quickly.',
  ].join('\n'),
  color: BRAND_COLOR,
  thumbnail: null,
  image: null,
  footer: 'Powered by RedFish Tickets',
  footerIcon: null,
  authorName: null,
  authorIcon: null,
  fields: [],
  timestamp: false,
};

const DEFAULT_CATEGORIES = [
  {
    name: 'General Support',
    description: 'Questions, guidance, and general assistance',
    emoji: '💬',
    buttonStyle: 'primary',
    namingFormat: 'support-{number}',
    welcomeTitle: 'General Support Ticket',
    welcomeMessage:
      'Thanks for reaching out! Please describe your question or issue below and a staff member will be with you shortly.',
    color: BRAND_COLOR,
    defaultPriority: 'normal',
    pingStaff: true,
    questions: [
      {
        label: 'How can we help you today?',
        placeholder: 'Briefly explain your question or issue...',
        required: true,
        style: 'paragraph',
      },
    ],
  },
  {
    name: 'Server Support',
    description: 'Help with roles, channels, or server issues',
    emoji: '🛠️',
    buttonStyle: 'secondary',
    namingFormat: 'server-{number}',
    welcomeTitle: 'Server Support Ticket',
    welcomeMessage:
      'Please share any relevant details (channels, roles, or screenshots) so our team can assist you quickly.',
    color: 0x5865f2,
    defaultPriority: 'normal',
    pingStaff: true,
    questions: [
      {
        label: 'What issue are you experiencing?',
        placeholder: 'Describe the server issue and where it happens...',
        required: true,
        style: 'paragraph',
      },
    ],
  },
  {
    name: 'Report an Issue',
    description: 'Report a user, rule violation, or bug',
    emoji: '🚨',
    buttonStyle: 'danger',
    namingFormat: 'report-{number}',
    welcomeTitle: 'Report Ticket',
    welcomeMessage:
      'Thank you for helping keep the community safe. Please provide any extra context or evidence below.',
    color: 0xf23f43,
    defaultPriority: 'high',
    pingStaff: true,
    questions: [
      {
        label: 'Who or what are you reporting?',
        placeholder: 'Username / ID or bug location',
        required: true,
        style: 'short',
      },
      {
        label: 'Details & Evidence',
        placeholder: 'Explain what happened and include links or context...',
        required: true,
        style: 'paragraph',
      },
    ],
  },
];

let models = {
  TicketConfig,
  TicketRecord,
  LegacyTicket,
};

// O(1) in-memory index of open ticket channel IDs on this cluster so messageCreate
// never queries MongoDB for non-ticket channels.
const openTicketChannels = new Set();

function __setModels(customModels) {
  models = { ...models, ...customModels };
}

function generateId(prefix) {
  const rand = crypto.randomBytes(4).toString('hex');
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

function cloneDefaultControls() {
  const copy = {};
  for (const key of CONTROL_KEYS) {
    copy[key] = { ...DEFAULT_CONTROLS[key] };
  }
  return copy;
}

function normalizeControls(raw) {
  const normalized = cloneDefaultControls();
  if (!raw || typeof raw !== 'object') return normalized;
  for (const key of CONTROL_KEYS) {
    if (raw[key] && typeof raw[key] === 'object') {
      normalized[key] = { ...normalized[key], ...raw[key] };
    }
  }
  return normalized;
}

function normalizeConfigObject(raw) {
  const c = raw || {};
  return {
    staffRoleIds: Array.isArray(c.staffRoleIds) ? [...new Set(c.staffRoleIds.filter(Boolean))] : [],
    defaultCategoryChannelId: c.defaultCategoryChannelId || null,
    closedCategoryChannelId: c.closedCategoryChannelId || null,
    logChannelId: c.logChannelId || null,
    summaryChannelId: c.summaryChannelId || null,
    maxOpenPerUser: Number.isFinite(Number(c.maxOpenPerUser)) ? Number(c.maxOpenPerUser) : 1,
    autoCloseHours: Number.isFinite(Number(c.autoCloseHours)) ? Number(c.autoCloseHours) : 0,
    closeAction: c.closeAction === 'delete' ? 'delete' : 'lock',
    allowOpenerClose: c.allowOpenerClose !== false,
    claimProtection: c.claimProtection !== false,
    dmSummary: c.dmSummary !== false,
    feedbackEnabled: c.feedbackEnabled !== false,
    inlineUserSelect: Boolean(c.inlineUserSelect),
    controls: normalizeControls(c.controls),
  };
}

function toPlainGuildDoc(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  obj.config = normalizeConfigObject(obj.config);
  obj.panels = Array.isArray(obj.panels) ? obj.panels : [];
  obj.categories = Array.isArray(obj.categories) ? obj.categories : [];
  obj.canned = Array.isArray(obj.canned) ? obj.canned : [];
  obj.blacklist = Array.isArray(obj.blacklist) ? obj.blacklist : [];
  obj.ticketCounter = Number(obj.ticketCounter || 0);
  obj.enabled = obj.enabled !== false;
  return obj;
}

async function getGuildDoc(guildId, { createIfMissing = true } = {}) {
  let doc = await models.TicketConfig.findOne({ guildId });
  if (doc) {
    return toPlainGuildDoc(doc);
  }

  // Seamlessly migrate legacy Ticket doc if one exists for this guild
  const legacy = await models.LegacyTicket.findOne({ guildId }).catch(() => null);
  if (legacy) {
    const defaultCatId = generateId('cat');
    const defaultPanelId = generateId('panel');
    const migrated = await models.TicketConfig.create({
      guildId,
      enabled: true,
      ticketCounter: Math.max(0, Number(legacy.ticketNumber || 1) - 1),
      config: {
        ...normalizeConfigObject({}),
        staffRoleIds: legacy.role ? [String(legacy.role)] : [],
        defaultCategoryChannelId: legacy.category ? String(legacy.category) : null,
      },
      categories: [
        {
          id: defaultCatId,
          name: 'General Support',
          description: 'Migrated from legacy RedFish ticket setup',
          emoji: '🎫',
          buttonLabel: 'Open Ticket',
          buttonStyle: 'primary',
          categoryChannelId: legacy.category ? String(legacy.category) : null,
          supportRoleIds: legacy.role ? [String(legacy.role)] : [],
          namingFormat: 'ticket-{number}',
          welcomeTitle: 'Support Ticket',
          welcomeMessage:
            'Thank you for opening a ticket! Please describe how our team can assist you.',
          color: BRAND_COLOR,
          questions: [],
          defaultPriority: 'normal',
          pingStaff: true,
          enabled: true,
        },
      ],
      panels: [
        {
          id: defaultPanelId,
          name: 'Support Panel',
          mode: 'buttons',
          buttonStyle: 'primary',
          selectPlaceholder: 'Select a ticket category...',
          embed: { ...DEFAULT_PANEL_EMBED },
          categoryIds: [defaultCatId],
        },
      ],
    });
    return toPlainGuildDoc(migrated);
  }

  if (!createIfMissing) return null;

  doc = await models.TicketConfig.create({
    guildId,
    enabled: true,
    ticketCounter: 0,
    config: normalizeConfigObject({}),
    panels: [],
    categories: [],
    canned: [],
    blacklist: [],
  });
  return toPlainGuildDoc(doc);
}

async function getGuildConfig(guildId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  return doc.config;
}

async function updateGuildConfig(guildId, patch) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const merged = normalizeConfigObject({ ...doc.config, ...patch });
  if (patch.controls) {
    merged.controls = normalizeControls({ ...doc.config.controls, ...patch.controls });
  }
  const updated = await models.TicketConfig.findOneAndUpdate(
    { guildId },
    { $set: { config: merged, enabled: true } },
    { new: true, upsert: true }
  );
  return toPlainGuildDoc(updated).config;
}

async function updateControl(guildId, key, patch) {
  if (!CONTROL_KEYS.includes(key)) {
    throw new Error(`Unknown control button "${key}".`);
  }
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const controls = normalizeControls(doc.config.controls);
  controls[key] = { ...controls[key], ...patch };
  await updateGuildConfig(guildId, { controls });
  return controls[key];
}

async function disableGuildTickets(guildId) {
  const existed = await models.TicketConfig.exists({ guildId });
  const legacyExisted = await models.LegacyTicket.exists({ guildId }).catch(() => null);
  if (!existed && !legacyExisted) return false;
  if (existed) {
    await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { enabled: false } });
  }
  if (legacyExisted) {
    await models.LegacyTicket.findOneAndDelete({ guildId }).catch(() => {});
  }
  return true;
}

async function resetGuildTickets(guildId) {
  await models.TicketConfig.findOneAndDelete({ guildId });
  await models.LegacyTicket.findOneAndDelete({ guildId }).catch(() => {});
  return true;
}

async function nextTicketNumber(guildId) {
  await getGuildDoc(guildId, { createIfMissing: true });
  const updated = await models.TicketConfig.findOneAndUpdate(
    { guildId },
    { $inc: { ticketCounter: 1 } },
    { new: true }
  );
  return Number(updated?.ticketCounter || 1);
}

// --- Categories ---

async function listCategories(guildId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  return doc.categories;
}

async function getCategory(guildId, idOrName) {
  if (!idOrName) return null;
  const categories = await listCategories(guildId);
  const needle = String(idOrName).trim().toLowerCase();
  return (
    categories.find((c) => c.id === idOrName) ||
    categories.find((c) => String(c.name).trim().toLowerCase() === needle) ||
    null
  );
}

async function createCategory(guildId, input) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Category name is required.');
  if (doc.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`A category named "${name}" already exists.`);
  }
  if (doc.categories.length >= 25) {
    throw new Error('Maximum of 25 categories per server reached.');
  }

  const category = {
    id: generateId('cat'),
    name: name.slice(0, 80),
    description: String(input.description || '').trim().slice(0, 100),
    emoji: input.emoji || null,
    buttonLabel: input.buttonLabel ? String(input.buttonLabel).trim().slice(0, 80) : null,
    buttonStyle: ['primary', 'secondary', 'success', 'danger'].includes(input.buttonStyle)
      ? input.buttonStyle
      : 'primary',
    categoryChannelId: input.categoryChannelId || doc.config.defaultCategoryChannelId || null,
    closedCategoryChannelId: input.closedCategoryChannelId || null,
    supportRoleIds: Array.isArray(input.supportRoleIds) ? [...new Set(input.supportRoleIds)] : [],
    mentionRoleIds: Array.isArray(input.mentionRoleIds) ? [...new Set(input.mentionRoleIds)] : [],
    namingFormat: String(input.namingFormat || 'ticket-{number}').trim().slice(0, 64) || 'ticket-{number}',
    welcomeTitle: input.welcomeTitle ? String(input.welcomeTitle).trim().slice(0, 128) : null,
    welcomeMessage: input.welcomeMessage ? String(input.welcomeMessage).trim().slice(0, 2000) : null,
    color: Number.isFinite(Number(input.color)) ? Number(input.color) : BRAND_COLOR,
    questions: sanitizeQuestions(input.questions),
    maxOpenPerUser:
      input.maxOpenPerUser === null || input.maxOpenPerUser === undefined
        ? null
        : Math.max(0, Math.min(25, Number(input.maxOpenPerUser))),
    autoCloseHours:
      input.autoCloseHours === null || input.autoCloseHours === undefined
        ? null
        : Math.max(0, Math.min(720, Number(input.autoCloseHours))),
    defaultPriority: ['low', 'normal', 'high', 'urgent'].includes(input.defaultPriority)
      ? input.defaultPriority
      : 'normal',
    pingStaff: input.pingStaff !== false,
    enabled: input.enabled !== false,
  };

  const categories = [...doc.categories, category];
  const panels = doc.panels.map((p) => ({ ...p }));

  // Only auto-link if the guild has a single default panel (fixes KLORD's multi-panel auto-link bug)
  if (panels.length === 1 && input.autoLink !== false) {
    const existingIds = Array.isArray(panels[0].categoryIds) ? panels[0].categoryIds : [];
    if (!existingIds.includes(category.id)) {
      panels[0].categoryIds = [...existingIds, category.id];
    }
  }

  await models.TicketConfig.findOneAndUpdate(
    { guildId },
    { $set: { categories, panels, enabled: true } }
  );
  return category;
}

function sanitizeQuestions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((q) => q && String(q.label || '').trim())
    .slice(0, 5)
    .map((q) => ({
      // Enforce Discord's 45-character modal TextInput label limit cleanly
      label: String(q.label).trim().slice(0, 45),
      placeholder: q.placeholder ? String(q.placeholder).trim().slice(0, 100) : null,
      required: q.required !== false,
      style: q.style === 'short' ? 'short' : 'paragraph',
    }));
}

async function updateCategory(guildId, idOrName, patch) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const target = await getCategory(guildId, idOrName);
  if (!target) throw new Error('Category not found.');

  if (patch.name) {
    const nextName = String(patch.name).trim();
    if (!nextName) throw new Error('Category name cannot be empty.');
    if (
      doc.categories.some(
        (c) => c.id !== target.id && c.name.toLowerCase() === nextName.toLowerCase()
      )
    ) {
      throw new Error(`A category named "${nextName}" already exists.`);
    }
  }

  const updatedCategories = doc.categories.map((c) => {
    if (c.id !== target.id) return c;
    const next = { ...c, ...patch };
    if (patch.name !== undefined) next.name = String(patch.name).trim().slice(0, 80);
    if (patch.description !== undefined) next.description = String(patch.description || '').trim().slice(0, 100);
    if (patch.namingFormat !== undefined) {
      next.namingFormat = String(patch.namingFormat || 'ticket-{number}').trim().slice(0, 64) || 'ticket-{number}';
    }
    if (patch.questions !== undefined) next.questions = sanitizeQuestions(patch.questions);
    if (patch.supportRoleIds !== undefined) next.supportRoleIds = [...new Set(patch.supportRoleIds.filter(Boolean))];
    if (patch.mentionRoleIds !== undefined) next.mentionRoleIds = [...new Set(patch.mentionRoleIds.filter(Boolean))];
    return next;
  });

  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { categories: updatedCategories } });
  return updatedCategories.find((c) => c.id === target.id);
}

async function deleteCategory(guildId, idOrName) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const target = await getCategory(guildId, idOrName);
  if (!target) return null;

  const categories = doc.categories.filter((c) => c.id !== target.id);
  const panels = doc.panels.map((p) => ({
    ...p,
    categoryIds: (p.categoryIds || []).filter((id) => id !== target.id),
  }));

  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { categories, panels } });
  return target;
}

// --- Panels ---

async function listPanels(guildId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  return doc.panels;
}

async function getPanel(guildId, idOrName) {
  if (!idOrName) return null;
  const panels = await listPanels(guildId);
  const needle = String(idOrName).trim().toLowerCase();
  return (
    panels.find((p) => p.id === idOrName) ||
    panels.find((p) => String(p.name).trim().toLowerCase() === needle) ||
    null
  );
}

async function createPanel(guildId, input) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const name = String(input.name || 'Support Panel').trim();
  if (!name) throw new Error('Panel name is required.');
  if (doc.panels.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`A panel named "${name}" already exists.`);
  }
  if (doc.panels.length >= 25) {
    throw new Error('Maximum of 25 panels per server reached.');
  }

  const embed = { ...DEFAULT_PANEL_EMBED, ...(input.embed || {}) };
  const defaultCatIds = Array.isArray(input.categoryIds)
    ? input.categoryIds
    : doc.categories.filter((c) => c.enabled !== false).map((c) => c.id);

  const panel = {
    id: generateId('panel'),
    name: name.slice(0, 80),
    mode: input.mode === 'buttons' ? 'buttons' : 'select',
    buttonStyle: ['primary', 'secondary', 'success', 'danger'].includes(input.buttonStyle)
      ? input.buttonStyle
      : 'primary',
    selectPlaceholder: String(input.selectPlaceholder || 'Select a ticket category...').slice(0, 150),
    content: input.content ? String(input.content).slice(0, 2000) : null,
    embed,
    embedJson: input.embedJson || null,
    categoryIds: [...new Set(defaultCatIds)],
    channelId: input.channelId || null,
    messageId: input.messageId || null,
  };

  const panels = [...doc.panels, panel];
  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { panels, enabled: true } });
  return panel;
}

async function updatePanel(guildId, idOrName, patch) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const target = await getPanel(guildId, idOrName);
  if (!target) throw new Error('Panel not found.');

  if (patch.name) {
    const nextName = String(patch.name).trim();
    if (!nextName) throw new Error('Panel name cannot be empty.');
    if (
      doc.panels.some((p) => p.id !== target.id && p.name.toLowerCase() === nextName.toLowerCase())
    ) {
      throw new Error(`A panel named "${nextName}" already exists.`);
    }
  }

  const panels = doc.panels.map((p) => {
    if (p.id !== target.id) return p;
    const next = { ...p, ...patch };
    if (patch.embed) {
      next.embed = { ...DEFAULT_PANEL_EMBED, ...(p.embed || {}), ...patch.embed };
    }
    if (patch.categoryIds !== undefined) {
      next.categoryIds = [...new Set(patch.categoryIds.filter(Boolean))];
    }
    return next;
  });

  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { panels } });
  return panels.find((p) => p.id === target.id);
}

async function deletePanel(guildId, idOrName) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const target = await getPanel(guildId, idOrName);
  if (!target) return null;
  const panels = doc.panels.filter((p) => p.id !== target.id);
  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { panels } });
  return target;
}

// --- Canned Responses ---

async function listCanned(guildId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  return doc.canned;
}

async function getCanned(guildId, nameOrId) {
  if (!nameOrId) return null;
  const list = await listCanned(guildId);
  const needle = String(nameOrId).trim().toLowerCase();
  return (
    list.find((c) => c.id === nameOrId) ||
    list.find((c) => c.name.toLowerCase() === needle) ||
    null
  );
}

async function addCanned(guildId, name, content) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const cleanName = String(name || '').trim().slice(0, 60);
  const cleanContent = String(content || '').trim().slice(0, 2000);
  if (!cleanName || !cleanContent) throw new Error('Both name and content are required.');
  if (doc.canned.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`A canned response named "${cleanName}" already exists.`);
  }
  if (doc.canned.length >= 50) throw new Error('Maximum of 50 canned responses reached.');
  const entry = { id: generateId('can'), name: cleanName, content: cleanContent };
  await models.TicketConfig.findOneAndUpdate(
    { guildId },
    { $set: { canned: [...doc.canned, entry] } }
  );
  return entry;
}

async function removeCanned(guildId, nameOrId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const target = await getCanned(guildId, nameOrId);
  if (!target) return null;
  const canned = doc.canned.filter((c) => c.id !== target.id);
  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { canned } });
  return target;
}

// --- Blacklist ---

async function listBlacklist(guildId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  return doc.blacklist;
}

async function getBlacklistEntry(guildId, userId) {
  const list = await listBlacklist(guildId);
  return list.find((b) => b.userId === userId) || null;
}

async function addBlacklist(guildId, userId, reason, addedBy) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const filtered = doc.blacklist.filter((b) => b.userId !== userId);
  const entry = {
    userId,
    reason: reason ? String(reason).trim().slice(0, 300) : null,
    addedBy: addedBy || null,
    addedAt: Date.now(),
  };
  await models.TicketConfig.findOneAndUpdate(
    { guildId },
    { $set: { blacklist: [...filtered, entry] } }
  );
  return entry;
}

async function removeBlacklist(guildId, userId) {
  const doc = await getGuildDoc(guildId, { createIfMissing: true });
  const existed = doc.blacklist.find((b) => b.userId === userId);
  if (!existed) return null;
  const blacklist = doc.blacklist.filter((b) => b.userId !== userId);
  await models.TicketConfig.findOneAndUpdate({ guildId }, { $set: { blacklist } });
  return existed;
}

// --- Ticket Records ---

function toPlainTicket(doc) {
  if (!doc) return null;
  return typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
}

function trackOpenChannel(channelId) {
  if (channelId) openTicketChannels.add(channelId);
}

function untrackOpenChannel(channelId) {
  if (channelId) openTicketChannels.delete(channelId);
}

function isTrackedOpenChannel(channelId) {
  return openTicketChannels.has(channelId);
}

async function primeOpenTicketCache(guildIds) {
  const filter = Array.isArray(guildIds) && guildIds.length
    ? { guildId: { $in: guildIds }, status: 'open' }
    : { status: 'open' };
  const docs = await models.TicketRecord.find(filter, { channelId: 1 }).lean();
  for (const d of docs) {
    if (d.channelId) openTicketChannels.add(d.channelId);
  }
  return docs.length;
}

async function createTicketRecord(data) {
  const now = Date.now();
  const payload = {
    ticketId: data.ticketId || generateId('ticket'),
    guildId: data.guildId,
    number: data.number,
    channelId: data.channelId,
    channelName: data.channelName || '',
    panelId: data.panelId || null,
    categoryId: data.categoryId || null,
    categoryName: data.categoryName || 'Support',
    openerId: data.openerId,
    openerTag: data.openerTag || 'Unknown User',
    subject: data.subject || null,
    answers: Array.isArray(data.answers) ? data.answers : [],
    status: 'open',
    priority: data.priority || 'normal',
    claimedBy: null,
    participants: [...new Set([data.openerId, ...(data.participants || [])].filter(Boolean))],
    staffIds: Array.isArray(data.staffIds) ? [...new Set(data.staffIds)] : [],
    welcomeMessageId: data.welcomeMessageId || null,
    createdAt: now,
    lastActivity: now,
    firstResponseAt: null,
    closedAt: null,
    closedBy: null,
    closeReason: null,
    notes: [],
    events: [
      {
        type: 'opened',
        actorId: data.openerId,
        actorName: data.openerTag || 'User',
        detail: `Opened ticket #${String(data.number).padStart(4, '0')} in ${data.categoryName || 'Support'}`,
        at: now,
      },
    ],
    feedback: null,
  };
  const created = await models.TicketRecord.create(payload);
  trackOpenChannel(payload.channelId);
  return toPlainTicket(created);
}

async function getTicketByChannel(guildId, channelId) {
  const doc = await models.TicketRecord.findOne({ guildId, channelId });
  return toPlainTicket(doc);
}

async function getTicketById(guildId, ticketId) {
  const doc = await models.TicketRecord.findOne({ guildId, ticketId });
  return toPlainTicket(doc);
}

async function getTicketByNumberOrId(guildId, query) {
  const raw = String(query || '').trim().replace(/^#/, '');
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const byNum = await models.TicketRecord.findOne({ guildId, number: parseInt(raw, 10) });
    if (byNum) return toPlainTicket(byNum);
  }
  const byId = await models.TicketRecord.findOne({ guildId, ticketId: raw });
  return toPlainTicket(byId);
}

async function countOpenTickets(guildId, userId, categoryId = null) {
  const filter = { guildId, openerId: userId, status: 'open' };
  if (categoryId) filter.categoryId = categoryId;
  return models.TicketRecord.countDocuments(filter);
}

async function listOpenTicketsForGuilds(guildIds) {
  const filter = Array.isArray(guildIds) && guildIds.length
    ? { guildId: { $in: guildIds }, status: 'open' }
    : { status: 'open' };
  const docs = await models.TicketRecord.find(filter);
  return docs.map(toPlainTicket);
}

async function updateTicketRecord(guildId, ticketId, patch, event = null) {
  const update = { $set: { ...patch } };
  if (event) {
    update.$push = {
      events: {
        type: event.type || 'info',
        actorId: event.actorId || null,
        actorName: event.actorName || 'System',
        detail: String(event.detail || '').slice(0, 500),
        at: event.at || Date.now(),
      },
    };
  }
  const updated = await models.TicketRecord.findOneAndUpdate(
    { guildId, ticketId },
    update,
    { new: true }
  );
  if (!updated) return null;
  const plain = toPlainTicket(updated);
  if (plain.status === 'open') trackOpenChannel(plain.channelId);
  else untrackOpenChannel(plain.channelId);
  return plain;
}

async function appendTicketNote(guildId, ticketId, note) {
  const entry = {
    authorId: note.authorId,
    authorName: note.authorName,
    text: String(note.text || '').trim().slice(0, 1000),
    at: Date.now(),
  };
  const updated = await models.TicketRecord.findOneAndUpdate(
    { guildId, ticketId },
    {
      $push: {
        notes: entry,
        events: {
          type: 'note',
          actorId: entry.authorId,
          actorName: entry.authorName,
          detail: 'Added an internal staff note',
          at: entry.at,
        },
      },
      $set: { lastActivity: entry.at },
    },
    { new: true }
  );
  return toPlainTicket(updated);
}

async function setTicketFeedback(guildId, ticketId, feedback) {
  const entry = {
    rating: Math.max(1, Math.min(5, Number(feedback.rating))),
    comment: feedback.comment ? String(feedback.comment).trim().slice(0, 500) : null,
    by: feedback.by,
    at: Date.now(),
  };
  const updated = await models.TicketRecord.findOneAndUpdate(
    { guildId, ticketId },
    {
      $set: { feedback: entry },
      $push: {
        events: {
          type: 'feedback',
          actorId: entry.by,
          actorName: feedback.byName || 'Ticket Opener',
          detail: `Submitted ${entry.rating}/5 star rating${entry.comment ? `: "${entry.comment.slice(0, 120)}"` : ''}`,
          at: entry.at,
        },
      },
    },
    { new: true }
  );
  return toPlainTicket(updated);
}

async function searchArchivedTickets(guildId, { userId = null, query = null, limit = 10 } = {}) {
  const filter = { guildId, status: { $in: ['closed', 'locked'] } };
  if (userId) filter.openerId = userId;
  const docs = await models.TicketRecord.find(filter)
    .sort({ closedAt: -1, createdAt: -1 })
    .limit(100);
  let results = docs.map(toPlainTicket);
  if (query) {
    const q = String(query).trim().toLowerCase();
    results = results.filter((t) => {
      const numStr = String(t.number).padStart(4, '0');
      return (
        numStr.includes(q) ||
        String(t.number) === q ||
        String(t.openerTag || '').toLowerCase().includes(q) ||
        String(t.categoryName || '').toLowerCase().includes(q) ||
        String(t.subject || '').toLowerCase().includes(q) ||
        String(t.closeReason || '').toLowerCase().includes(q)
      );
    });
  }
  return results.slice(0, limit);
}

async function getStats(guildId) {
  const docs = await models.TicketRecord.find({ guildId });
  const tickets = docs.map(toPlainTicket);
  const total = tickets.length;
  let open = 0;
  let locked = 0;
  let closed = 0;
  let claimed = 0;
  const byCategory = {};
  const byPriority = { low: 0, normal: 0, high: 0, urgent: 0 };
  let firstResponseSum = 0;
  let firstResponseCount = 0;
  let resolutionSum = 0;
  let resolutionCount = 0;
  let ratingSum = 0;
  let ratingCount = 0;

  for (const t of tickets) {
    if (t.status === 'open') open += 1;
    else if (t.status === 'locked') locked += 1;
    else closed += 1;

    if (t.claimedBy) claimed += 1;

    const cat = t.categoryName || 'Uncategorized';
    byCategory[cat] = (byCategory[cat] || 0) + 1;

    const prio = byPriority[t.priority] !== undefined ? t.priority : 'normal';
    byPriority[prio] += 1;

    if (t.firstResponseAt && t.createdAt && t.firstResponseAt >= t.createdAt) {
      firstResponseSum += t.firstResponseAt - t.createdAt;
      firstResponseCount += 1;
    }
    if (t.closedAt && t.createdAt && t.closedAt >= t.createdAt) {
      resolutionSum += t.closedAt - t.createdAt;
      resolutionCount += 1;
    }
    if (t.feedback && Number.isFinite(t.feedback.rating)) {
      ratingSum += t.feedback.rating;
      ratingCount += 1;
    }
  }

  return {
    total,
    open,
    locked,
    closed,
    claimed,
    avgFirstResponseMs: firstResponseCount ? Math.round(firstResponseSum / firstResponseCount) : null,
    avgResolutionMs: resolutionCount ? Math.round(resolutionSum / resolutionCount) : null,
    avgRating: ratingCount ? Number((ratingSum / ratingCount).toFixed(2)) : null,
    ratingCount,
    byCategory,
    byPriority,
  };
}

module.exports = {
  BRAND_COLOR,
  DEFAULT_CONTROLS,
  CONTROL_KEYS,
  DEFAULT_PANEL_EMBED,
  DEFAULT_CATEGORIES,
  generateId,
  normalizeControls,
  normalizeConfigObject,
  sanitizeQuestions,
  getGuildDoc,
  getGuildConfig,
  updateGuildConfig,
  updateControl,
  disableGuildTickets,
  resetGuildTickets,
  nextTicketNumber,
  listCategories,
  getCategory,
  createCategory,
  updateCategory,
  deleteCategory,
  listPanels,
  getPanel,
  createPanel,
  updatePanel,
  deletePanel,
  listCanned,
  getCanned,
  addCanned,
  removeCanned,
  listBlacklist,
  getBlacklistEntry,
  addBlacklist,
  removeBlacklist,
  trackOpenChannel,
  untrackOpenChannel,
  isTrackedOpenChannel,
  primeOpenTicketCache,
  createTicketRecord,
  getTicketByChannel,
  getTicketById,
  getTicketByNumberOrId,
  countOpenTickets,
  listOpenTicketsForGuilds,
  updateTicketRecord,
  appendTicketNote,
  setTicketFeedback,
  searchArchivedTickets,
  getStats,
  __setModels,
};
