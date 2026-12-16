export const BUILTIN_SCRIPTS = [
  {
    id: 'tb',
    name: 'Trouble Brewing',
    author: 'The Pandemonium Institute',
    raw: [
      { id: '_meta', name: 'Trouble Brewing', author: 'The Pandemonium Institute' },
      'washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller',
      'undertaker', 'monk', 'ravenkeeper', 'virgin', 'slayer', 'soldier', 'mayor',
      'butler', 'drunk', 'recluse', 'saint',
      'poisoner', 'spy', 'scarletwoman', 'baron',
      'imp',
      'beggar', 'bureaucrat', 'gunslinger', 'scapegoat', 'thief'
    ]
  },
  {
    id: 'bmr',
    name: 'Bad Moon Rising',
    author: 'The Pandemonium Institute',
    raw: [
      { id: '_meta', name: 'Bad Moon Rising', author: 'The Pandemonium Institute' },
      'grandmother', 'sailor', 'chambermaid', 'exorcist', 'innkeeper', 'gambler',
      'gossip', 'courtier', 'professor', 'minstrel', 'tealady', 'pacifist', 'fool',
      'goon', 'lunatic', 'tinker', 'moonchild',
      'godfather', 'devilsadvocate', 'assassin', 'mastermind',
      'zombuul', 'pukka', 'shabaloth', 'po',
      'apprentice', 'bishop', 'judge', 'matron', 'voudon'
    ]
  },
  {
    id: 'snv',
    name: 'Sects & Violets',
    author: 'The Pandemonium Institute',
    raw: [
      { id: '_meta', name: 'Sects & Violets', author: 'The Pandemonium Institute' },
      'clockmaker', 'dreamer', 'snakecharmer', 'mathematician', 'flowergirl',
      'towncrier', 'oracle', 'savant', 'seamstress', 'philosopher', 'artist',
      'juggler', 'sage',
      'mutant', 'sweetheart', 'barber', 'klutz',
      'eviltwin', 'witch', 'cerenovus', 'pithag',
      'fanggu', 'vigormortis', 'nodashii', 'vortox',
      'barista', 'bonecollector', 'butcher', 'deviant', 'harlot'
    ]
  }
];

export const CUSTOM_SVG_ICONS = [
  { id: 'svg_disguise', label: 'Disguise', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 10c4-4 16-4 20 0"/><path d="M5 10v3a3 3 0 0 0 6 0v-2h2v2a3 3 0 0 0 6 0v-3"/><path d="M8 19c2 1 6 1 8 0"/></svg>' },
  { id: 'svg_skull', label: 'Skull', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="10" r="7"/><path d="M9 17v3h6v-3"/><circle cx="9.5" cy="10" r="1.2" fill="currentColor"/><circle cx="14.5" cy="10" r="1.2" fill="currentColor"/></svg>' },
  { id: 'svg_potion', label: 'Potion', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 3h6M10 3v5l-5 8a3 3 0 0 0 2.5 4.5h9A3 3 0 0 0 19 16l-5-8V3"/></svg>' },
  { id: 'svg_eye', label: 'Eye', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' },
  { id: 'svg_crown', label: 'Crown', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 18h18l-2-10-4 4-3-6-3 6-4-4-2 10z"/></svg>' },
  { id: 'svg_dagger', label: 'Dagger', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.5 3.5L20.5 9.5 9 21H3v-6L14.5 3.5z"/><path d="M11 7l6 6"/></svg>' },
  { id: 'svg_shield', label: 'Shield', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/></svg>' },
  { id: 'svg_warn', label: 'Alert', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3L2 20h20L12 3z"/><path d="M12 10v4"/><circle cx="12" cy="17" r="1" fill="currentColor"/></svg>' },
  { id: 'svg_lock', label: 'Lock', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' },
  { id: 'svg_question', label: 'Mystery', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 9a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.7V15"/><circle cx="12" cy="18.5" r="1" fill="currentColor"/></svg>' },
  { id: 'svg_star', label: 'Star', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15 9 22 9.5 16.5 14 18.2 21 12 17.3 5.8 21 7.5 14 2 9.5 9 9"/></svg>' },
  { id: 'svg_heart', label: 'Heart', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-8-5.3-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.7-8 11-8 11z"/></svg>' },
  { id: 'svg_moon', label: 'Moon', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>' },
  { id: 'svg_flame', label: 'Flame', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2s5 5 5 10a5 5 0 1 1-10 0c0-2.5 1.5-5 2.5-6.5.5 2 2 2.5 2.5 1.5z"/></svg>' },
  { id: 'svg_gavel', label: 'Gavel', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 4l6 6-3 3-6-6 3-3zM4 20l8-8M2 21h8"/></svg>' },
  { id: 'svg_link', label: 'Pair', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.5-1.5"/></svg>' }
];

export const EMOJI_CATEGORIES = {
  Suspicion: ['🎭', '🕵️', '👀', '❓', '❗', '🤞', '🤫', '🗣️', '💬', '🧠'],
  Status: ['☠️', '🧪', '🍷', '🛡️', '👑', '🔥', '⛓️', '⚡', '🎯', '💤'],
  Votes: ['✋', '🗳️', '⚖️', '🪓', '🔔', '⏳', '💎', '🪙', '🚩', '✅']
};

export const REMINDER_COLORS = [
  '#eab308', '#3b82f6', '#ef4444', '#22c55e', '#a855f7', '#ec4899', '#06b6d4', '#f97316', '#64748b'
];