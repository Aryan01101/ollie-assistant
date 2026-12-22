// window.ollie for the three windows: one invoke per main-process handler, plus two push channels.
const { contextBridge, ipcRenderer } = require('electron');

const CALLS = ['getState', 'submit', 'chat', 'answerCard', 'stop', 'retry', 'openPath', 'search', 'runResult',
  'hideBar', 'petAction', 'saveSettings', 'setPetInteractive', 'mailEnable', 'mailSignIn', 'mailSignOut', 'getHub',
  // v2: each stream lists its own handler names between its markers
  // <mind>
  'getMind', 'mindThink', 'goalSave',
  // </mind>
  // <knows>
  'getKnows', 'knowsAction', 'ownerSave',
  // </knows>
  // <coach>
  'getCoach', 'commitmentAdd', 'commitmentSet', 'focusStart', 'focusEnd', 'coachStandDown', 'coachSetStopPhrase', 'coachSave',
  // </coach>
  // <scout>
  'getScout', 'scoutRun', 'oppAction', 'outboxAction',
  // </scout>
  // <upgrade>
  'getUpgrade', 'wishAdd', 'wishAction', 'upgradeAction',
  // </upgrade>
  // <fleet>
  'getFleet', 'fleetAction',
  // </fleet>
  // <ideas>
  'getIdeas', 'ideaAdd', 'ideaAction', 'track', 'getModels',
  // </ideas>
  // <github>
  'getGithub', 'githubRefresh', 'projectNew', 'projectPublish', 'openUrl',
  // </github>
  // <projects>
  'getProjects', 'projectAction',
  // </projects>
  // <remote>
  'getRemote', 'copyRemoteToken',
  // </remote>
  // <config>
  'getConfig', 'getPlugins',
  // </config>
  // <dayplan>
  'getDayPlan', 'dayAction', 'calendarSignIn', 'calendarSignOut',
  // </dayplan>
  // <levels>
  'getLevels', 'claimAdd',
  // </levels>
  // <bar>
  'barAsk',
  // </bar>
];

contextBridge.exposeInMainWorld('ollie', {
  ...Object.fromEntries(CALLS.map((c) => [c, (...args) => ipcRenderer.invoke(c, ...args)])),
  petMove: (dx, dy) => ipcRenderer.send('pet:move', dx, dy), // fire-and-forget: many per drag
  onChange: (cb) => { ipcRenderer.on('change', () => cb()); },
  onPetState: (cb) => { ipcRenderer.on('petState', (_e, s) => cb(s)); },
  onCompanionTab: (cb) => { ipcRenderer.on('companionTab', (_e, t) => cb(t)); }, // pet double-click / nudge bubble: open on Now
  onBarContext: (cb) => { ipcRenderer.on('barContext', (_e, t) => cb(t)); }, // the window title when the quick bar opened
  // <visuals>
  onPetCursor: (cb) => { ipcRenderer.on('petCursor', (_e, p) => cb(p)); },
  // </visuals>
});
