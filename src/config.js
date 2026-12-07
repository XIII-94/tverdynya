export const RANKS = [
  { name: 'Ополченец', minXp: 0,   atkSpeed: 1.0,  dmgMult: 1.0,  color: '#94a3b8' },
  { name: 'Ратник',    minXp: 100, atkSpeed: 1.25, dmgMult: 1.15, color: '#38bdf8' },
  { name: 'Витязь',    minXp: 260, atkSpeed: 1.55, dmgMult: 1.35, color: '#fbbf24' },
  { name: 'Богатырь',  minXp: 500, atkSpeed: 1.95, dmgMult: 1.65, color: '#f43f5e' }
];

export const SLAVIC_NAMES = [
  'Добрыня', 'Воислав', 'Ратибор', 'Мстислав', 'Святозар', 'Любомир',
  'Ярополк', 'Всеволод', 'Гостомысл', 'Пересвет', 'Ослябя', 'Твердислав',
  'Борислав', 'Световид', 'Будимир', 'Вышеслав', 'Ростислав', 'Изяслав',
  'Путята', 'Збыслав', 'Микула', 'Радимир', 'Велимир', 'Олег'
];

export const ORDER_LABELS = {
  HOLD: 'Держать строй',
  FIRE: 'Вольный бой',
  CHARGE: 'Натиск!'
};

export const WALL_CONFIGS = {
  north: { id: 'north', name: 'Северная стена', dir: new THREE.Vector3(0, 0, -1), pos: new THREE.Vector3(0, 0, -18), rotY: 0 },
  south: { id: 'south', name: 'Южная стена',    dir: new THREE.Vector3(0, 0, 1),  pos: new THREE.Vector3(0, 0, 18),  rotY: Math.PI },
  east:  { id: 'east',  name: 'Восточная стена',dir: new THREE.Vector3(1, 0, 0),  pos: new THREE.Vector3(18, 0, 0),  rotY: -Math.PI / 2 },
  west:  { id: 'west',  name: 'Западная стена', dir: new THREE.Vector3(-1, 0, 0), pos: new THREE.Vector3(-18, 0, 0), rotY: Math.PI / 2 }
};

export const TOWER_CONFIGS = [
  { id: 'nw', name: 'СЗ башня', x: -18, z: -18 },
  { id: 'ne', name: 'СВ башня', x: 18,  z: -18 },
  { id: 'se', name: 'ЮВ башня', x: 18,  z: 18 },
  { id: 'sw', name: 'ЮЗ башня', x: -18, z: 18 }
];

export const WEATHER_MODES = [
  { id: 'SUNSET', label: '🌅 Закат',    bg: 0x261a16, fog: 0.0052, sunPos: [52, 32, 30],  sunCol: 0xffa86a, sunInt: 1.42, hemiSky: 0xffb38a, hemiGnd: 0x261d17, hemiInt: 0.78 },
  { id: 'CLEAR',  label: '☀️ Ясно',     bg: 0x223644, fog: 0.0038, sunPos: [38, 64, 28],  sunCol: 0xfff1dc, sunInt: 1.35, hemiSky: 0xbbe0ff, hemiGnd: 0x2d2a22, hemiInt: 0.92 },
  { id: 'RAIN',   label: '🌧️ Гроза',    bg: 0x131b22, fog: 0.0085, sunPos: [26, 48, 20],  sunCol: 0x8ea4b8, sunInt: 0.65, hemiSky: 0x64788c, hemiGnd: 0x161a1d, hemiInt: 0.62 },
  { id: 'SNOW',   label: '❄️ Снегопад', bg: 0x222c36, fog: 0.0078, sunPos: [30, 50, 24],  sunCol: 0xdbeafe, sunInt: 0.95, hemiSky: 0xcbd5e1, hemiGnd: 0x2a3138, hemiInt: 0.85 },
  { id: 'NIGHT',  label: '🌙 Ночь',     bg: 0x090d16, fog: 0.0068, sunPos: [-35, 52, -25], sunCol: 0x8ba8d8, sunInt: 0.55, hemiSky: 0x334766, hemiGnd: 0x0f1218, hemiInt: 0.45 }
];

export const state = {
  mode: 'RTS', // 'RTS' | 'FPS'
  wave: 1,
  waveActive: false,
  wood: 420,
  stone: 280,
  gold: 340,
  kills: 0,
  waveKills: 0,
  waveHeadshots: 0,
  waveFallen: [],
  smithyLvl: 1,
  armoryLvl: 1,
  ecoLvl: 1,
  medLvl: 1,
  selectedWallId: 'north',
  selectedTowerId: null,
  selectedDefenderIds: [],
  possessedDefenderId: null,
  manningBallistaWallId: null,
  squadOrder: 'HOLD',
  warCryTimer: 0,
  voivodeCryCooldown: 0,
  nextWaveSides: ['north'],
  keepHp: 1000,
  maxKeepHp: 1000,
  paused: false,
  gameSpeed: 1,
  formation: 'LINE',
  inMenu: true,
  difficultyMult: 1.0,
  gameOver: false,
  treasury: { wood: 160, stone: 130, gold: 180 },
  myWalls: ['north', 'east', 'south', 'west'],
  botWalls: [],
  wallOwners: { north: null, east: null, south: null, west: null },
  helpPings: [],
  waveCountdown: 0,
  readyCount: 0,
  totalPlayers: 1,
  amIReady: false
};

export const spawnQueue = [];
let spawnTimer = 0;
export const trebuchetShots = [];
export let trebuchetTimer = 9.0;
export function setTrebuchetTimer(v) { trebuchetTimer = v; }


export const SIDE_COLORS = {
  north: { name: 'Синяя',      hex: 0x3b82f6, css: '#60a5fa', badge: 'text-sky-300',     dot: '🔵' },
  east:  { name: 'Изумрудная', hex: 0x22c55e, css: '#4ade80', badge: 'text-emerald-300', dot: '🟢' },
  south: { name: 'Золотая',    hex: 0xeab308, css: '#facc15', badge: 'text-amber-300',   dot: '🟡' },
  west:  { name: 'Пурпурная',  hex: 0xa855f7, css: '#c084fc', badge: 'text-purple-300',  dot: '🟣' },
  bot:   { name: 'ИИ-Наместник', hex: 0x64748b, css: '#94a3b8', badge: 'text-stone-400', dot: '🤖' }
};
