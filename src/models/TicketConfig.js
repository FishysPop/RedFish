const { Schema, model } = require('mongoose');

const embedFieldSchema = new Schema(
  {
    name: { type: String, required: true },
    value: { type: String, required: true },
    inline: { type: Boolean, default: false },
  },
  { _id: false }
);

const panelEmbedSchema = new Schema(
  {
    title: { type: String, default: null },
    description: { type: String, default: null },
    color: { type: Number, default: 0xe66229 },
    thumbnail: { type: String, default: null },
    image: { type: String, default: null },
    footer: { type: String, default: null },
    footerIcon: { type: String, default: null },
    authorName: { type: String, default: null },
    authorIcon: { type: String, default: null },
    fields: { type: [embedFieldSchema], default: [] },
    timestamp: { type: Boolean, default: false },
  },
  { _id: false }
);

const panelSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    mode: { type: String, enum: ['buttons', 'select'], default: 'select' },
    buttonStyle: {
      type: String,
      enum: ['primary', 'secondary', 'success', 'danger'],
      default: 'primary',
    },
    selectPlaceholder: { type: String, default: 'Select a ticket category...' },
    content: { type: String, default: null },
    embed: { type: panelEmbedSchema, default: () => ({}) },
    embedJson: { type: String, default: null },
    categoryIds: { type: [String], default: [] },
    channelId: { type: String, default: null },
    messageId: { type: String, default: null },
  },
  { _id: false }
);

const questionSchema = new Schema(
  {
    label: { type: String, required: true },
    placeholder: { type: String, default: null },
    required: { type: Boolean, default: true },
    style: { type: String, enum: ['short', 'paragraph'], default: 'paragraph' },
  },
  { _id: false }
);

const categorySchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    emoji: { type: String, default: null },
    buttonLabel: { type: String, default: null },
    buttonStyle: {
      type: String,
      enum: ['primary', 'secondary', 'success', 'danger'],
      default: 'primary',
    },
    categoryChannelId: { type: String, default: null },
    closedCategoryChannelId: { type: String, default: null },
    supportRoleIds: { type: [String], default: [] },
    mentionRoleIds: { type: [String], default: [] },
    namingFormat: { type: String, default: 'ticket-{number}' },
    welcomeTitle: { type: String, default: null },
    welcomeMessage: { type: String, default: null },
    color: { type: Number, default: 0xe66229 },
    questions: { type: [questionSchema], default: [] },
    maxOpenPerUser: { type: Number, default: null },
    autoCloseHours: { type: Number, default: null },
    defaultPriority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
    },
    pingStaff: { type: Boolean, default: true },
    enabled: { type: Boolean, default: true },
  },
  { _id: false }
);

const controlButtonSchema = new Schema(
  {
    enabled: { type: Boolean, default: true },
    label: { type: String, default: '' },
    emoji: { type: String, default: null },
    style: {
      type: String,
      enum: ['primary', 'secondary', 'success', 'danger'],
      default: 'secondary',
    },
    unclaimLabel: { type: String, default: null },
    unclaimEmoji: { type: String, default: null },
  },
  { _id: false }
);

const cannedSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    content: { type: String, required: true },
  },
  { _id: false }
);

const blacklistSchema = new Schema(
  {
    userId: { type: String, required: true },
    reason: { type: String, default: null },
    addedBy: { type: String, default: null },
    addedAt: { type: Number, default: () => Date.now() },
  },
  { _id: false }
);

const ticketConfigSchema = new Schema(
  {
    guildId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    ticketCounter: {
      type: Number,
      default: 0,
    },
    config: {
      staffRoleIds: { type: [String], default: [] },
      defaultCategoryChannelId: { type: String, default: null },
      closedCategoryChannelId: { type: String, default: null },
      logChannelId: { type: String, default: null },
      summaryChannelId: { type: String, default: null },
      maxOpenPerUser: { type: Number, default: 1 },
      autoCloseHours: { type: Number, default: 0 },
      closeAction: { type: String, enum: ['lock', 'delete'], default: 'lock' },
      allowOpenerClose: { type: Boolean, default: true },
      claimProtection: { type: Boolean, default: true },
      dmSummary: { type: Boolean, default: true },
      feedbackEnabled: { type: Boolean, default: true },
      inlineUserSelect: { type: Boolean, default: false },
      controls: {
        type: Schema.Types.Mixed,
        default: () => ({}),
      },
    },
    panels: { type: [panelSchema], default: [] },
    categories: { type: [categorySchema], default: [] },
    canned: { type: [cannedSchema], default: [] },
    blacklist: { type: [blacklistSchema], default: [] },
  },
  { timestamps: true }
);

module.exports = model('TicketConfig', ticketConfigSchema);
