/**
 * Centralized custom Application Emoji configuration for the RedFish Ticket System.
 */
const EMOJIS = {
  // Brand & Panel
  ticket: '<:ticketfill:1583639885162741900>',
  settings: '<:gearsixfill:1583640272624156712>',

  // Default Categories
  generalSupport: '<:chatcircledotsfill:1583639896940085338>',
  serverSupport: '<:wrenchfill:1583639908168241242>',
  reportIssue: '<:shieldwarningfill:1583639924970623087>',

  // In-Ticket Controls
  claim: '<:handwavingfill:1583639961192894604>',
  unclaim: '<:arrowuupleftfill:1583639973331206214>',
  addUser: '<:userplusfill:1583639984135602257>',
  addStaff: '<:shieldplusfill:1583640185407537293>',
  removeUser: '<:userminusfill:1583640213891186778>',
  transcript: '<:filetextfill:1583640226625224785>',
  close: '<:lockfill:1583640236800348228>',
  reopen: '<:lockopenfill:1583640247370125482>',
  delete: '<:trashfill:1583640262008242397>',

  // Status Indicators
  statusOpen: '<:radiobuttonfill:1583640284405960714>',
  statusLocked: '<:lockfill:1583640236800348228>',
  statusClosed: '<:folderlockfill:1583640541462134916>',
};

// Map deleted earlier Duotone emoji IDs to the current solid-white Fill emojis
// so existing MongoDB TicketConfig records auto-heal without manual reset.
const DEPRECATED_EMOJI_ID_MAP = {
  '1583634065930723408': EMOJIS.ticket,
  '1583634652512653363': EMOJIS.settings,
  '1583634194322685962': EMOJIS.generalSupport,
  '1583634370349240391': EMOJIS.serverSupport,
  '1583634928955031644': EMOJIS.reportIssue,
  '1583634907526332507': EMOJIS.claim,
  '1583634868376707103': EMOJIS.unclaim,
  '1583634815553380513': EMOJIS.addUser,
  '1583634802316410910': EMOJIS.addStaff,
  '1583634790534357206': EMOJIS.removeUser,
  '1583634777117032500': EMOJIS.transcript,
  '1583634756753428530': EMOJIS.close,
  '1583634718404907058': EMOJIS.reopen,
  '1583634667888971878': EMOJIS.delete,
  '1583634639828815945': EMOJIS.statusOpen,
  '1583634626906423366': EMOJIS.statusClosed,
};

function replaceDeprecatedEmoji(raw) {
  if (!raw || typeof raw !== 'string') return raw;
  let result = raw;
  for (const [oldId, replacement] of Object.entries(DEPRECATED_EMOJI_ID_MAP)) {
    if (result.includes(oldId)) {
      result = result.replace(new RegExp(`<a?:[a-zA-Z0-9_]+:${oldId}>`, 'g'), replacement);
      if (result === oldId) result = replacement;
    }
  }
  return result;
}

module.exports = {
  ...EMOJIS,
  DEPRECATED_EMOJI_ID_MAP,
  replaceDeprecatedEmoji,
};
