const { Schema, model } = require('mongoose');

const answerSchema = new Schema(
  {
    question: { type: String, required: true },
    answer: { type: String, required: true },
  },
  { _id: false }
);

const noteSchema = new Schema(
  {
    authorId: { type: String, required: true },
    authorName: { type: String, required: true },
    text: { type: String, required: true },
    at: { type: Number, default: () => Date.now() },
  },
  { _id: false }
);

const eventSchema = new Schema(
  {
    type: { type: String, required: true },
    actorId: { type: String, default: null },
    actorName: { type: String, default: 'System' },
    detail: { type: String, default: '' },
    at: { type: Number, default: () => Date.now() },
  },
  { _id: false }
);

const feedbackSchema = new Schema(
  {
    rating: { type: Number, min: 1, max: 5, required: true },
    comment: { type: String, default: null },
    by: { type: String, required: true },
    at: { type: Number, default: () => Date.now() },
  },
  { _id: false }
);

const ticketRecordSchema = new Schema(
  {
    ticketId: { type: String, required: true, unique: true, index: true },
    guildId: { type: String, required: true, index: true },
    number: { type: Number, required: true },
    channelId: { type: String, required: true, index: true },
    channelName: { type: String, default: '' },
    panelId: { type: String, default: null },
    categoryId: { type: String, default: null },
    categoryName: { type: String, default: 'Support' },
    openerId: { type: String, required: true, index: true },
    openerTag: { type: String, default: 'Unknown User' },
    subject: { type: String, default: null },
    answers: { type: [answerSchema], default: [] },
    status: {
      type: String,
      enum: ['open', 'locked', 'closed'],
      default: 'open',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
    },
    claimedBy: { type: String, default: null },
    participants: { type: [String], default: [] },
    staffIds: { type: [String], default: [] },
    welcomeMessageId: { type: String, default: null },
    createdAt: { type: Number, default: () => Date.now() },
    lastActivity: { type: Number, default: () => Date.now() },
    firstResponseAt: { type: Number, default: null },
    closedAt: { type: Number, default: null },
    closedBy: { type: String, default: null },
    closeReason: { type: String, default: null },
    notes: { type: [noteSchema], default: [] },
    events: { type: [eventSchema], default: [] },
    feedback: { type: feedbackSchema, default: null },
  },
  { minimize: false }
);

ticketRecordSchema.index({ guildId: 1, channelId: 1 });
ticketRecordSchema.index({ guildId: 1, number: 1 });
ticketRecordSchema.index({ guildId: 1, status: 1, lastActivity: 1 });
ticketRecordSchema.index({ guildId: 1, openerId: 1, status: 1 });

module.exports = model('TicketRecord', ticketRecordSchema);
