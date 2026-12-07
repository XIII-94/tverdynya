// =========================================================================
// МУЛЬТИПЛЕЕР (4-СТОРОННИЙ КООПЕРАТИВ: ФРАКЦИИ, 2x2, ГОЛОСОВАНИЕ 3 ИГРОКОВ, КАЗНА)
// =========================================================================
import { state, trebuchetShots, SIDE_COLORS } from './config.js';
import { sfx } from './audio.js';

export const net = {
  role: 'SOLO', // 'SOLO' | 'HOST' | 'CLIENT'
  mySide: 'north',
  roomCode: '',
  peer: null,
  hostConn: null,
  clients: new Map(), // peerId -> { conn, side, name, possessedId }
  players: [], // [{ id: 'HOST'|peerId, name, primarySide }]
  wallets: {}, // primarySide -> { wood, stone, gold }
  wallAssignment: { north: 'north', east: 'east', south: 'south', west: 'west' }, // wallId -> ownerKey ('north'|...|'BOT')
  fourthWallId: null,
  votes: {}, // playerId -> 'BOT' | playerPrimarySide
  readyMap: {}, // 'HOST' | peerId -> boolean
  sides: { north: null, east: null, south: null, west: null },
  syncTimer: 0,
  connectTimeout: null,
  remoteLerpTargets: new Map(),
  remotePeers: [],
  clientTrebMeshes: []
};

let ctx = null;

// Локальный транспорт через BroadcastChannel (мгновенный коннект для 2 вкладок одного браузера)
let hostBc = null;
const bcPeers = new Map(); // remoteId -> LocalBcConn
let clientBc = null;

class LocalBcConn {
  constructor(channel, localId, remoteId) {
    this.channel = channel;
    this.localId = localId;
    this.peer = remoteId;
    this.open = true;
    this._handlers = { data: [], close: [], open: [], error: [] };
  }
  on(ev, fn) {
    if (this._handlers[ev]) this._handlers[ev].push(fn);
  }
  emit(ev, arg) {
    (this._handlers[ev] || []).forEach(fn => { try { fn(arg); } catch (e) {} });
  }
  send(payload) {
    if (!this.open) return;
    try {
      this.channel.postMessage({ _bc: 'DATA', from: this.localId, to: this.peer, payload });
    } catch (e) {}
  }
  close() {
    if (!this.open) return;
    this.open = false;
    try {
      this.channel.postMessage({ _bc: 'BYE', from: this.localId, to: this.peer });
    } catch (e) {}
    this.emit('close');
  }
}

function closeBroadcastChannels() {
  bcPeers.forEach(c => { c.open = false; });
  bcPeers.clear();
  if (hostBc) { try { hostBc.close(); } catch (e) {} hostBc = null; }
  if (clientBc) { try { clientBc.close(); } catch (e) {} clientBc = null; }
}



export function recomputeReadyStateOnHost() {
  if (net.role !== 'HOST') return;
  const ids = ['HOST', ...Array.from(net.clients.keys())];
  let cnt = 0;
  ids.forEach(id => { if (net.readyMap[id]) cnt++; });
  state.readyCount = cnt;
  state.totalPlayers = ids.length;
  state.amIReady = Boolean(net.readyMap['HOST']);
  if (cnt === ids.length && ids.length > 0 && !state.waveActive && !state.gameOver) {
    if (state.waveCountdown <= 0) {
      state.waveCountdown = 5.0;
      sfx.horn();
    }
  } else {
    state.waveCountdown = 0;
  }
}

export function togglePlayerReady() {
  if (net.role === 'SOLO') return;
  if (state.waveActive || state.gameOver) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_TOGGLE_READY' });
    return;
  }
  net.readyMap['HOST'] = !net.readyMap['HOST'];
  recomputeReadyStateOnHost();
  ctx.updateUI();
}

export function getMyControlledWalls() {
  if (net.role === 'SOLO') return ['north', 'east', 'south', 'west'];
  return state.myWalls || [net.mySide];
}

export function canControlWall(wallId) {
  if (net.role === 'SOLO') return true;
  return getMyControlledWalls().includes(wallId);
}


export function isRemotePossessed(defId) {
  if (net.role === 'HOST') {
    for (const c of net.clients.values()) {
      if (c.possessedId === defId) return true;
    }
    return false;
  }
  return Boolean(net.remotePeers && net.remotePeers.some(p => p.defId === defId));
}

export function canControlDefender(def) {
  if (!def) return false;
  if (net.role === 'SOLO') return true;
  const owner = def.ownerSide || def.wallId;
  return getMyControlledWalls().includes(owner) || owner === net.mySide;
}

function getAllPlayersOnHost() {
  const list = [{ id: 'HOST', name: ctx.getPlayerName(), primarySide: net.mySide }];
  net.clients.forEach((c, pid) => {
    list.push({ id: pid, name: c.name, primarySide: c.side });
  });
  return list;
}

function recomputeWallAssignmentsOnHost() {
  const players = getAllPlayersOnHost();
  net.players = players;
  const order = ['north', 'east', 'south', 'west'];
  net.fourthWallId = null;
  const assign = {};
  const names = { north: null, east: null, south: null, west: null };

  if (players.length === 1) {
    order.forEach(w => { assign[w] = net.mySide; names[w] = players[0].name; });
  } else if (players.length === 2) {
    // 2 игрока -> по 2 смежные стены каждому!
    const p1 = players[0];
    const p2 = players[1];
    const idx1 = order.indexOf(p1.primarySide);
    const p1Second = order[(idx1 + 1) % 4];
    const p1Walls = [p1.primarySide, p1Second];
    order.forEach(w => {
      if (p1Walls.includes(w)) {
        assign[w] = p1.primarySide;
        names[w] = p1.name;
      } else {
        assign[w] = p2.primarySide;
        names[w] = p2.name;
      }
    });
  } else if (players.length === 3) {
    // 3 игрока -> каждому по 1 стене, 4-я распределяется голосованием (игрок или BOT)
    const taken = new Set(players.map(p => p.primarySide));
    const fourth = order.find(w => !taken.has(w)) || 'west';
    net.fourthWallId = fourth;
    players.forEach(p => {
      assign[p.primarySide] = p.primarySide;
      names[p.primarySide] = p.name;
    });
    const winner = resolveFourthWallWinner(players);
    assign[fourth] = winner;
    if (winner === 'BOT') {
      names[fourth] = '🤖 ИИ-Наместник';
    } else {
      const wp = players.find(p => p.primarySide === winner);
      names[fourth] = wp ? `${wp.name} (доп.)` : '🤖 ИИ-Наместник';
    }
  } else {
    players.forEach(p => {
      assign[p.primarySide] = p.primarySide;
      names[p.primarySide] = p.name;
    });
  }

  net.wallAssignment = assign;
  net.sides = names;
  applyAssignmentToLocalState(assign, names);

  // Обновляем ownerSide у уже существующих защитников (например, стартовых 24)
  ctx.defenders.forEach(d => {
    if (d.hp > 0) {
      d.ownerSide = assign[d.wallId] || d.wallId;
      ctx.updateDefenderFactionColor(d);
    }
  });
}

function resolveFourthWallWinner(players) {
  const counts = { BOT: 0 };
  players.forEach(p => { counts[p.primarySide] = 0; });
  Object.values(net.votes).forEach(v => {
    if (v in counts) counts[v]++;
  });
  let bestKey = 'BOT';
  let bestVal = -1;
  Object.entries(counts).forEach(([k, v]) => {
    if (v > bestVal) { bestVal = v; bestKey = k; }
  });
  return bestVal > 0 ? bestKey : 'BOT';
}

function applyAssignmentToLocalState(assign, names) {
  state.wallOwners = { ...names };
  state.myWalls = Object.keys(assign).filter(w => assign[w] === net.mySide);
  state.botWalls = Object.keys(assign).filter(w => assign[w] === 'BOT');
}

export function ensureHostWallets() {
  const players = getAllPlayersOnHost();
  players.forEach(p => {
    if (!net.wallets[p.primarySide]) {
      net.wallets[p.primarySide] = { wood: 260, stone: 170, gold: 210 };
    }
  });
}

export function getWalletForSide(wallId) {
  if (net.role === 'SOLO') return state;
  const ownerKey = net.wallAssignment[wallId] || wallId;
  if (ownerKey === 'BOT') return null;
  ensureHostWallets();
  return net.wallets[ownerKey] || state;
}

export function syncHostPersonalHud() {
  if (net.role !== 'HOST') return;
  ensureHostWallets();
  const w = net.wallets[net.mySide];
  if (w) {
    state.wood = w.wood;
    state.stone = w.stone;
    state.gold = w.gold;
  }
}


export function launchCoopMatchFromHost() {
  if (net.role !== 'HOST') return;
  recomputeWallAssignmentsOnHost();
  ensureHostWallets();
  syncHostPersonalHud();
  document.getElementById('coop-modal')?.classList.add('hidden');
  if (state.inMenu) ctx.startGameFromMenu();
  ctx.selectWall(net.mySide);
  const wallCamAngles = { north: 0, east: -Math.PI / 2, south: Math.PI, west: Math.PI / 2 };
  ctx.rtsCam.angle = wallCamAngles[net.mySide] || 0;
  broadcastCoop({
    type: 'START_COOP_GAME',
    assign: net.wallAssignment,
    names: net.sides,
    players: net.players,
    fourthWallId: net.fourthWallId,
    votes: net.votes
  });
  if (net.clients.size > 0) sendSnapshotToAllClients();
  ctx.updateUI();
}

export function bindCoopContext(gameCtx) {
  ctx = gameCtx;
  try {
    const roomParam = new URLSearchParams(window.location.search).get('room');
    const input = document.getElementById('coop-room-input');
    if (roomParam && input) {
      input.value = roomParam.trim().toUpperCase();
      document.getElementById('coop-modal')?.classList.remove('hidden');
      setNetStatus(`Код комнаты ${input.value} подставлен — выберите стену и нажмите «Войти»`, 'text-amber-300');
    }
  } catch (e) {}

  const advBtn = document.getElementById('btn-coop-adv-toggle');
  const advBox = document.getElementById('coop-adv-box');
  if (advBtn && advBox) advBtn.onclick = () => advBox.classList.toggle('hidden');

  const startCoopBtn = document.getElementById('btn-coop-start');
  if (startCoopBtn) {
    startCoopBtn.onclick = () => launchCoopMatchFromHost();
  }

  const copyBtn = document.getElementById('btn-coop-copy');
  if (copyBtn) {
    copyBtn.onclick = () => {
      if (!net.roomCode) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(net.roomCode)}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
          copyBtn.textContent = '✅ Ссылка скопирована!';
          setTimeout(() => { copyBtn.textContent = '📋 Скопировать ссылку-приглашение'; }, 2000);
        }).catch(() => {});
      }
    };
  }
}

function getIceServers() {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.services.mozilla.com' }
  ];
  const turnUrl = (document.getElementById('coop-turn-url')?.value || '').trim();
  const turnUser = (document.getElementById('coop-turn-user')?.value || '').trim();
  const turnPass = (document.getElementById('coop-turn-pass')?.value || '').trim();
  if (turnUrl) {
    const entry = { urls: turnUrl };
    if (turnUser) entry.username = turnUser;
    if (turnPass) entry.credential = turnPass;
    iceServers.push(entry);
  }
  return iceServers;
}

function createPeerInstance(customId = undefined) {
  const opts = { debug: 1, config: { iceServers: getIceServers() } };
  return customId ? new Peer(customId, opts) : new Peer(opts);
}

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'ZG-';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

export function setNetStatus(text, colorCls = 'text-stone-300') {
  const el = document.getElementById('coop-status');
  if (el) {
    el.textContent = text;
    el.className = `text-xs font-semibold ${colorCls}`;
  }
}

function castVote(choice) {
  if (net.role === 'HOST') {
    net.votes['HOST'] = choice;
    recomputeWallAssignmentsOnHost();
    broadcastRoster();
    renderCoopSlots();
  } else if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_VOTE_4TH', choice });
  }
}

function broadcastRoster() {
  broadcastCoop({
    type: 'ROSTER',
    sides: net.sides,
    assign: net.wallAssignment,
    players: net.players,
    fourthWallId: net.fourthWallId,
    votes: net.votes
  });
}

export function renderCoopSlots() {
  const wrap = document.getElementById('coop-slots');
  if (!wrap) return;
  const sideNames = { north: 'Северная стена', east: 'Восточная стена', south: 'Южная стена', west: 'Западная стена' };
  wrap.innerHTML = ['north', 'east', 'south', 'west'].map(sid => {
    const occupant = net.sides[sid];
    const ownerKey = net.wallAssignment[sid];
    const isMe = (net.role !== 'SOLO' && ownerKey === net.mySide);
    const colInfo = SIDE_COLORS[ownerKey === 'BOT' ? 'bot' : (ownerKey || sid)] || SIDE_COLORS.bot;
    const badge = occupant
      ? `<span class="${colInfo.badge} font-bold">${colInfo.dot} ${occupant}${isMe ? ' (Вы)' : ''}</span>`
      : `<span class="text-stone-500">Свободно</span>`;
    return `<div class="flex items-center justify-between bg-black/50 px-3 py-1.5 rounded-lg border border-stone-800 text-xs">
      <span class="text-amber-200 font-semibold">${sideNames[sid]}</span>
      ${badge}
    </div>`;
  }).join('');

  // Блок голосования за 4-ю стену при 3 игроках
  const voteBox = document.getElementById('coop-vote-box');
  const voteOpts = document.getElementById('coop-vote-options');
  const voteWallEl = document.getElementById('coop-vote-wall-name');
  if (voteBox && voteOpts) {
    if (net.role !== 'SOLO' && net.players.length === 3 && net.fourthWallId) {
      voteBox.classList.remove('hidden');
      if (voteWallEl) voteWallEl.textContent = sideNames[net.fourthWallId] || net.fourthWallId;
      const myVoteId = net.role === 'HOST' ? 'HOST' : net.peer?.id;
      const myChoice = net.votes[myVoteId];
      const candidates = [
        ...net.players.map(p => ({ key: p.primarySide, label: `${SIDE_COLORS[p.primarySide]?.dot || ''} ${p.name}` })),
        { key: 'BOT', label: '🤖 ИИ-Наместник (бот)' }
      ];
      voteOpts.innerHTML = candidates.map(c => {
        const cnt = Object.values(net.votes).filter(v => v === c.key).length;
        const active = myChoice === c.key ? 'active-order' : '';
        return `<button data-vote="${c.key}" class="coop-vote-btn btn-slavic rounded-lg py-1.5 px-2 text-[11px] font-semibold cursor-pointer ${active}">${c.label} (${cnt})</button>`;
      }).join('');
      voteOpts.querySelectorAll('.coop-vote-btn').forEach(btn => {
        btn.onclick = () => castVote(btn.dataset.vote);
      });
    } else {
      voteBox.classList.add('hidden');
    }
  }

  const btnText = document.getElementById('btn-coop-label');
  if (btnText) {
    if (net.role === 'SOLO') btnText.textContent = 'Кооп';
    else btnText.textContent = `Кооп (${Math.max(1, net.players.length)}/4)`;
  }
  const copyBtn = document.getElementById('btn-coop-copy');
  if (copyBtn) copyBtn.disabled = !(net.role === 'HOST' && net.roomCode);

  const startBtn = document.getElementById('btn-coop-start');
  const waitHint = document.getElementById('coop-wait-hint');
  if (startBtn) {
    if (net.role === 'HOST') {
      startBtn.classList.remove('hidden');
      startBtn.textContent = state.inMenu ? '⚔️ НАЧАТЬ ОБОРОНУ ВМЕСТЕ' : '▶ ВЕРНУТЬСЯ В БОЙ';
    } else {
      startBtn.classList.add('hidden');
    }
  }
  if (waitHint) {
    waitHint.classList.toggle('hidden', !(net.role === 'CLIENT' && state.inMenu));
  }
}

function attachIceDiagnostics(conn, label) {
  try {
    const pc = conn.peerConnection;
    if (!pc) return;
    pc.oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      if (st === 'failed') {
        setNetStatus(`${label}: WebRTC NAT заблокировал P2P. Укажите TURN в ⚙️.`, 'text-red-400');
      } else if (st === 'disconnected') {
        setNetStatus(`${label}: связь нестабильна (переподключение...)`, 'text-amber-300');
      }
    };
  } catch (e) {}
}

export function startCoopHost(retryCount = 0) {
  if (typeof Peer === 'undefined') {
    setNetStatus('PeerJS не загрузился (проверьте интернет или сборку)', 'text-red-400');
    return;
  }
  disconnectCoop();
  const sideSel = document.getElementById('coop-side-select')?.value || 'north';
  net.mySide = sideSel;
  net.roomCode = genRoomCode();
  net.role = 'HOST';
  net.wallets = {};
  net.votes = {};
  net.readyMap = {};
  ensureHostWallets();
  recomputeWallAssignmentsOnHost();

  // Запускаем локальный BroadcastChannel сразу (работает даже без PeerJS в 2 вкладках)
  if (typeof BroadcastChannel !== 'undefined') {
    const hostId = 'BC_HOST_' + net.roomCode;
    hostBc = new BroadcastChannel('tverdynya_room_' + net.roomCode);
    hostBc.onmessage = (ev) => {
      const m = ev.data;
      if (!m || !m._bc) return;
      if (m._bc === 'SYN' && m.from) {
        let conn = bcPeers.get(m.from);
        if (!conn) {
          conn = new LocalBcConn(hostBc, hostId, m.from);
          bcPeers.set(m.from, conn);
          conn.on('close', () => {
            bcPeers.delete(m.from);
            net.clients.delete(conn.peer);
            delete net.votes[conn.peer];
            delete net.readyMap[conn.peer];
            recomputeReadyStateOnHost();
            recomputeWallAssignmentsOnHost();
            broadcastRoster();
            renderCoopSlots();
            ctx.updateUI();
          });
        }
        hostBc.postMessage({ _bc: 'ACK', from: hostId, to: m.from });
      } else if (m._bc === 'DATA' && m.to === hostId) {
        const conn = bcPeers.get(m.from);
        if (conn) handleHostReceive(conn, m.payload);
      } else if (m._bc === 'BYE' && m.to === hostId) {
        const conn = bcPeers.get(m.from);
        if (conn) { conn.open = false; conn.emit('close'); }
      }
    };
  }

  setNetStatus(`Создание комнаты ${net.roomCode}...`, 'text-amber-300');
  const peer = createPeerInstance(net.roomCode);
  net.peer = peer;

  net.connectTimeout = setTimeout(() => {
    if (net.role === 'HOST' && !peer.open) {
      setNetStatus('Таймаут сигнального сервера PeerJS. Попробуйте ещё раз.', 'text-red-400');
    }
  }, 12000);

  peer.on('open', id => {
    clearTimeout(net.connectTimeout);
    setNetStatus(`Комната открыта! Код: ${id} (вы — ${ctx.walls[net.mySide].name})`, 'text-emerald-400');
    const inp = document.getElementById('coop-room-input');
    if (inp) inp.value = id;
    renderCoopSlots();
  });

  peer.on('connection', conn => {
    attachIceDiagnostics(conn, 'Игрок');
    conn.on('data', msg => handleHostReceive(conn, msg));
    conn.on('close', () => {
      net.clients.delete(conn.peer);
      delete net.votes[conn.peer];
      delete net.readyMap[conn.peer];
      recomputeReadyStateOnHost();
      recomputeWallAssignmentsOnHost();
      broadcastRoster();
      renderCoopSlots();
      ctx.updateUI();
    });
    conn.on('error', () => {});
  });

  peer.on('disconnected', () => {
    if (net.role === 'HOST' && !peer.destroyed) {
      try { peer.reconnect(); } catch (e) {}
    }
  });

  peer.on('error', err => {
    clearTimeout(net.connectTimeout);
    if (err.type === 'unavailable-id' && retryCount < 3) {
      startCoopHost(retryCount + 1);
      return;
    }
    setNetStatus(hostBc ? `Комната ${net.roomCode} (локальный режим вкладок; PeerJS: ${err.type || err.message})` : `Ошибка сети: ${err.type || err.message}`, hostBc ? 'text-amber-300' : 'text-red-400');
  });
  renderCoopSlots();
}

export function joinCoopRoom() {
  if (typeof Peer === 'undefined') {
    setNetStatus('PeerJS не загрузился (проверьте интернет или сборку)', 'text-red-400');
    return;
  }
  const code = (document.getElementById('coop-room-input')?.value || '').trim().toUpperCase();
  if (!code) {
    setNetStatus('Введите код комнаты (например ZG-XXXX)', 'text-amber-300');
    return;
  }
  disconnectCoop();
  const wantedSide = document.getElementById('coop-side-select')?.value || 'east';
  net.role = 'CLIENT';
  net.roomCode = code;
  setNetStatus(`Подключение к ${code}...`, 'text-amber-300');

  let connectedVia = null;
  if (typeof BroadcastChannel !== 'undefined') {
    const localId = 'BC_CL_' + Math.random().toString(36).slice(2, 8);
    clientBc = new BroadcastChannel('tverdynya_room_' + code);
    clientBc.onmessage = (ev) => {
      const m = ev.data;
      if (!m || !m._bc || m.to !== localId) return;
      if (m._bc === 'ACK' && !connectedVia) {
        connectedVia = 'BC';
        clearTimeout(net.connectTimeout);
        const bcConn = new LocalBcConn(clientBc, localId, m.from);
        net.hostConn = bcConn;
        bcConn.send({ type: 'JOIN', name: ctx.getPlayerName(), side: wantedSide });
      } else if (m._bc === 'DATA' && connectedVia === 'BC') {
        handleClientReceive(m.payload);
      } else if (m._bc === 'BYE' && connectedVia === 'BC') {
        setNetStatus('Соединение с хостом потеряно', 'text-red-400');
        net.role = 'SOLO';
        state.myWalls = ['north', 'east', 'south', 'west'];
        state.botWalls = [];
        renderCoopSlots();
        ctx.updateUI();
      }
    };
    clientBc.postMessage({ _bc: 'SYN', from: localId });
  }

  const peer = createPeerInstance();
  net.peer = peer;

  net.connectTimeout = setTimeout(() => {
    if (net.role === 'CLIENT' && !connectedVia && (!net.hostConn || !net.hostConn.open)) {
      setNetStatus('Не удалось установить P2P-канал за 12с. Проверьте код или добавьте TURN в ⚙️.', 'text-red-400');
    }
  }, 12000);

  peer.on('open', () => {
    if (connectedVia === 'BC') return;
    const conn = peer.connect(code, { reliable: true });
    if (connectedVia === 'BC') { try { conn.close(); } catch (e) {} return; }
    net.hostConn = conn;
    attachIceDiagnostics(conn, 'Хост');

    conn.on('open', () => {
      if (connectedVia === 'BC') { try { conn.close(); } catch (e) {} return; }
      connectedVia = 'PEER';
      if (clientBc) { try { clientBc.close(); } catch (e) {} clientBc = null; }
      clearTimeout(net.connectTimeout);
      conn.send({ type: 'JOIN', name: ctx.getPlayerName(), side: wantedSide });
    });
    conn.on('data', msg => handleClientReceive(msg));
    conn.on('close', () => {
      clearTimeout(net.connectTimeout);
      setNetStatus('Соединение с хостом потеряно', 'text-red-400');
      net.role = 'SOLO';
      state.myWalls = ['north', 'east', 'south', 'west'];
      state.botWalls = [];
      renderCoopSlots();
      ctx.updateUI();
    });
    conn.on('error', err => {
      clearTimeout(net.connectTimeout);
      setNetStatus(`Ошибка канала: ${err.type || err.message}`, 'text-red-400');
    });
  });

  peer.on('error', err => {
    clearTimeout(net.connectTimeout);
    const msg = err.type === 'peer-unavailable'
      ? `Комната ${code} не найдена или хост вышел`
      : `Ошибка подключения: ${err.type || err.message}`;
    setNetStatus(msg, 'text-red-400');
  });
}

export function disconnectCoop() {
  clearTimeout(net.connectTimeout);
  closeBroadcastChannels();
  if (net.hostConn) { try { net.hostConn.close(); } catch (e) {} net.hostConn = null; }
  net.clients.forEach(c => { try { c.conn.close(); } catch (e) {} });
  net.clients.clear();
  if (net.peer) { try { net.peer.destroy(); } catch (e) {} net.peer = null; }
  net.role = 'SOLO';
  net.roomCode = '';
  net.players = [];
  net.wallets = {};
  net.votes = {};
  net.readyMap = {};
  net.fourthWallId = null;
  net.wallAssignment = { north: 'north', east: 'east', south: 'south', west: 'west' };
  net.sides = { north: null, east: null, south: null, west: null };
  net.remotePeers = [];
  net.remoteLerpTargets.clear();
  state.myWalls = ['north', 'east', 'south', 'west'];
  state.botWalls = [];
  state.wallOwners = { north: null, east: null, south: null, west: null };
  setNetStatus('Одиночная игра (офлайн)', 'text-stone-400');
  renderCoopSlots();
  if (ctx) ctx.updateUI();
}

export function broadcastCoop(payload) {
  net.clients.forEach(c => {
    if (c.conn && c.conn.open) {
      try { c.conn.send(payload); } catch (e) {}
    }
  });
}

export function sendToHost(payload) {
  if (net.role === 'CLIENT' && net.hostConn && net.hostConn.open) {
    try { net.hostConn.send(payload); } catch (e) {}
  }
}

function sendSnapshotToAllClients() {
  syncHostPersonalHud();
  net.clients.forEach(c => {
    if (c.conn && c.conn.open) {
      try { c.conn.send(buildHostSnapshot(c.side)); } catch (e) {}
    }
  });
}


function canClientControlDef(clientInfo, def) {
  if (!clientInfo || !def) return false;
  const owner = def.ownerSide || def.wallId;
  if (owner === clientInfo.side) return true;
  return net.wallAssignment[def.wallId] === clientInfo.side;
}

function handleHostReceive(conn, msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'JOIN') {
    const taken = new Set([net.mySide, ...Array.from(net.clients.values()).map(c => c.side)]);
    let assigned = msg.side;
    if (taken.has(assigned)) {
      assigned = ['north', 'east', 'south', 'west'].find(s => !taken.has(s)) || null;
    }
    if (!assigned) {
      conn.send({ type: 'REJECT', reason: 'Все 4 места уже заняты!' });
      return;
    }
    const pName = (msg.name || 'Союзник').slice(0, 18);
    net.clients.set(conn.peer, { conn, side: assigned, name: pName, possessedId: null });
    ensureHostWallets();
    recomputeWallAssignmentsOnHost();

    conn.send({
      type: 'WELCOME',
      side: assigned,
      sides: net.sides,
      assign: net.wallAssignment,
      players: net.players,
      fourthWallId: net.fourthWallId,
      votes: net.votes,
      inMenu: state.inMenu
    });
    broadcastRoster();
    conn.send(buildHostSnapshot(assigned));
    renderCoopSlots();
    ctx.updateUI();
    ctx.spawnFloatingText(ctx.walls[assigned].pos.clone().add(new THREE.Vector3(0, 6, 0)), `🤝 ${pName} вступил в оборону!`, '#34d399', '16px');
    return;
  }

  const clientInfo = net.clients.get(conn.peer);
  if (!clientInfo) return;
  const clientOwnedWalls = Object.keys(net.wallAssignment).filter(w => net.wallAssignment[w] === clientInfo.side);

  if (msg.type === 'CMD_VOTE_4TH') {
    net.votes[conn.peer] = msg.choice;
    recomputeWallAssignmentsOnHost();
    broadcastRoster();
    renderCoopSlots();
  } else if (msg.type === 'CMD_TOGGLE_READY') {
    if (!state.waveActive && !state.gameOver) {
      net.readyMap[conn.peer] = !net.readyMap[conn.peer];
      recomputeReadyStateOnHost();
      ctx.updateUI();
    }
  } else if (msg.type === 'CMD_START_WAVE') {
    if (!state.waveActive && !state.gameOver) ctx.startWave();
  } else if (msg.type === 'CMD_DONATE') {
    const w = net.wallets[clientInfo.side];
    if (w && w.wood >= 25 && w.stone >= 20 && w.gold >= 25) {
      w.wood -= 25; w.stone -= 20; w.gold -= 25;
      state.treasury.wood += 25; state.treasury.stone += 20; state.treasury.gold += 25;
      sfx.build();
      ctx.spawnFloatingText(new THREE.Vector3(0, 8.5, 0), `💰 ${clientInfo.name} пополнил казну Детинца!`, '#fbbf24', '15px');
      ctx.updateUI();
    }
  } else if (msg.type === 'CMD_PING_HELP') {
    if (clientOwnedWalls.includes(msg.wallId)) {
      ctx.triggerHelpPing(msg.wallId, clientInfo.name);
    }
  } else if (msg.type === 'CMD_UPGRADE') {
    if (msg.target === 'smithy') ctx.upgradeSmithy();
    else if (msg.target === 'armory') ctx.upgradeArmory();
    else if (msg.target === 'eco') ctx.upgradeEco();
    else if (msg.target === 'med') ctx.upgradeMed();
    else if (msg.target === 'keep') ctx.repairKeep();
    else if (msg.target === 'all_walls') {
      ctx.repairAllWallsForOwner(clientInfo.side);
    }
  } else if (msg.type === 'CMD_HIRE') {
    const wId = msg.wallId || clientInfo.side;
    if (!clientOwnedWalls.includes(wId)) return;
    const w = net.wallets[clientInfo.side];
    if (!w) return;
    if (msg.unitClass === 'archer' && w.wood >= 25 && w.gold >= 12 && ctx.hireDefender(wId, 'archer', clientInfo.side)) {
      w.wood -= 25; w.gold -= 12; sfx.build(); ctx.updateUI();
    } else if (msg.unitClass === 'swordsman' && w.wood >= 15 && w.gold >= 18 && ctx.hireDefender(wId, 'swordsman', clientInfo.side)) {
      w.wood -= 15; w.gold -= 18; sfx.build(); ctx.updateUI();
    } else if (msg.unitClass === 'spearman' && w.wood >= 20 && w.gold >= 24 && ctx.hireDefender(wId, 'spearman', clientInfo.side)) {
      w.wood -= 20; w.gold -= 24; sfx.build(); ctx.updateUI();
    } else if (msg.unitClass === 'voivode') {
      const hasVoivode = ctx.defenders.some(d => d.unitClass === 'voivode' && d.hp > 0 && d.ownerSide === clientInfo.side);
      if (!hasVoivode && w.gold >= 140 && ctx.hireDefender(wId, 'voivode', clientInfo.side)) {
        w.gold -= 140; sfx.rankUp(); ctx.updateUI();
      }
    }
  } else if (msg.type === 'CMD_WALL') {
    if (msg.wallId && !clientOwnedWalls.includes(msg.wallId)) return;
    if (msg.action === 'repair') ctx.repairWall(msg.wallId);
    else if (msg.action === 'upgrade') ctx.upgradeWall(msg.wallId);
    else if (msg.action === 'spikes') ctx.buildWallSpikes(msg.wallId);
    else if (msg.action === 'ballista') ctx.buildWallBallista(msg.wallId, !msg.towerId, msg.towerId || null, clientInfo.side);
    else if (msg.action === 'sortie') ctx.launchSortie(msg.wallId);
    else if (msg.action === 'volley') ctx.triggerArrowVolley(msg.wallId);
  } else if (msg.type === 'CMD_ORDER') {
    const targets = ctx.defenders.filter(d => d.hp > 0 && msg.ids.includes(d.id) && canClientControlDef(clientInfo, d));
    targets.forEach(d => { d.order = msg.order; });
  } else if (msg.type === 'CMD_MOVE') {
    const selected = ctx.defenders.filter(d => d.hp > 0 && msg.ids.includes(d.id) && canClientControlDef(clientInfo, d));
    selected.forEach(d => {
      const tp = new THREE.Vector3(msg.x, msg.y, msg.z);
      ctx.resolveEntityCollisions(tp, 0.55, false);
      d.targetPos.copy(tp);
      d.waypoints = ctx.buildDefenderWaypoints(d.pos, tp);
    });
  } else if (msg.type === 'CMD_FPS_CLAIM') {
    const d = ctx.defenders.find(u => u.id === msg.id && u.hp > 0);
    if (!d || !canClientControlDef(clientInfo, d)) return;
    const busyByHost = state.possessedDefenderId === msg.id;
    const busyByOther = Array.from(net.clients.entries()).some(([pid, c]) => pid !== conn.peer && c.possessedId === msg.id);
    if (!busyByHost && !busyByOther) clientInfo.possessedId = msg.id;
  } else if (msg.type === 'CMD_FPS_RELEASE') {
    clientInfo.possessedId = null;
  } else if (msg.type === 'CMD_FPS_SYNC') {
    const d = ctx.defenders.find(u => u.id === msg.id && u.hp > 0);
    if (d && canClientControlDef(clientInfo, d)) {
      clientInfo.possessedId = msg.id;
      d.pos.set(msg.x, msg.y, msg.z);
      d.yaw = msg.yaw;
      d.isBlocking = Boolean(msg.blk);
      if (msg.atk) d.attackTimer = d.attackDuration;
      d.targetPos.copy(d.pos);
      d.waypoints = [d.pos.clone()];
    }
  } else if (msg.type === 'CMD_FPS_ARROW') {
    const d = ctx.defenders.find(u => u.id === msg.id && u.hp > 0);
    ctx.fireArrow(new THREE.Vector3(msg.ox, msg.oy, msg.oz), new THREE.Vector3(msg.vx, msg.vy, msg.vz), true, msg.dmg, d || null, msg.bolt);
  } else if (msg.type === 'CMD_FPS_MELEE') {
    const d = ctx.defenders.find(u => u.id === msg.id && u.hp > 0);
    if (!d) return;
    const fwd = new THREE.Vector3(msg.fx, 0, msg.fz).normalize();
    const reach = msg.reach || 4.2;
    ctx.enemies.forEach(e => {
      if (e.hp > 0 && e.pos.distanceTo(d.pos) < reach) {
        const toE = e.pos.clone().sub(d.pos).setY(0).normalize();
        if (fwd.dot(toE) > 0.38) {
          const antiSiege = (d.unitClass === 'spearman' && (e.type === 'ram' || e.type === 'siegetower')) ? 2.2 : 1.0;
          ctx.damageEnemy(e, Math.round(msg.dmg * antiSiege), msg.isHead, d, false, fwd, msg.wType);
        }
      }
    });
  }
}

function handleClientReceive(msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'REJECT') {
    setNetStatus(msg.reason, 'text-red-400');
    disconnectCoop();
  } else if (msg.type === 'WELCOME') {
    net.mySide = msg.side;
    net.sides = msg.sides;
    net.players = msg.players || [];
    net.fourthWallId = msg.fourthWallId || null;
    net.votes = msg.votes || {};
    if (msg.assign) {
      net.wallAssignment = msg.assign;
      applyAssignmentToLocalState(msg.assign, msg.sides);
    }
    ctx.selectWall(msg.side);
    setNetStatus(`Подключено! Ваша зона: ${ctx.walls[msg.side].name}`, 'text-emerald-400');
    const wallCamAngles = { north: 0, east: -Math.PI / 2, south: Math.PI, west: Math.PI / 2 };
    ctx.rtsCam.angle = wallCamAngles[msg.side] || 0;
    if (!msg.inMenu) {
      document.getElementById('coop-modal')?.classList.add('hidden');
      if (state.inMenu) ctx.startGameFromMenu();
    }
    renderCoopSlots();
    ctx.updateUI();
  } else if (msg.type === 'START_COOP_GAME') {
    if (msg.assign) {
      net.wallAssignment = msg.assign;
      net.sides = msg.names || net.sides;
      applyAssignmentToLocalState(msg.assign, net.sides);
    }
    document.getElementById('coop-modal')?.classList.add('hidden');
    if (state.inMenu) ctx.startGameFromMenu();
    ctx.selectWall(net.mySide);
    const wallCamAngles = { north: 0, east: -Math.PI / 2, south: Math.PI, west: Math.PI / 2 };
    ctx.rtsCam.angle = wallCamAngles[net.mySide] || 0;
    renderCoopSlots();
    ctx.updateUI();
  } else if (msg.type === 'ROSTER') {
    net.sides = msg.sides;
    net.players = msg.players || net.players;
    net.fourthWallId = msg.fourthWallId || null;
    net.votes = msg.votes || {};
    if (msg.assign) {
      net.wallAssignment = msg.assign;
      applyAssignmentToLocalState(msg.assign, msg.sides);
    }
    renderCoopSlots();
    ctx.updateUI();
  } else if (msg.type === 'WAVE_REPORT') {
    state.waveKills = msg.waveKills || 0;
    state.waveHeadshots = msg.waveHeadshots || 0;
    state.waveFallen = msg.waveFallen || [];
    ctx.showWaveReport(msg.clearedWave, msg.rw, msg.rs, msg.rg);
  } else if (msg.type === 'ARROW_SPAWN') {
    if (msg.ownerId !== state.possessedDefenderId) {
      const ownerDef = msg.ownerId ? ctx.defenders.find(d => d.id === msg.ownerId) : null;
      ctx.fireArrow(
        new THREE.Vector3(msg.ox, msg.oy, msg.oz),
        new THREE.Vector3(msg.vx, msg.vy, msg.vz),
        msg.isAlly, msg.dmg, ownerDef || null, msg.bolt
      );
    }
  } else if (msg.type === 'SNAPSHOT') {
    applyHostSnapshot(msg);
  }
}

function buildHostSnapshot(targetSide) {
  const wallet = net.wallets[targetSide] || { wood: state.wood, stone: state.stone, gold: state.gold };
  return {
    type: 'SNAPSHOT',
    s: {
      wave: state.wave,
      waveActive: state.waveActive,
      wood: wallet.wood,
      stone: wallet.stone,
      gold: wallet.gold,
      treasury: state.treasury,
      kills: state.kills,
      waveKills: state.waveKills,
      waveHeadshots: state.waveHeadshots,
      keepHp: state.keepHp,
      nextWaveSides: state.nextWaveSides,
      smithyLvl: state.smithyLvl,
      armoryLvl: state.armoryLvl,
      ecoLvl: state.ecoLvl,
      medLvl: state.medLvl,
      paused: state.paused,
      gameSpeed: state.gameSpeed,
      gameOver: state.gameOver,
      helpPings: state.helpPings,
      waveCountdown: +state.waveCountdown.toFixed(1),
      readyCount: state.readyCount,
      totalPlayers: state.totalPlayers,
      amIReady: Boolean(net.readyMap[
        (Array.from(net.clients.values()).find(c => c.side === targetSide)?.conn.peer) || ''
      ])
    },
    assign: net.wallAssignment,
    names: net.sides,
    peers: [
      ...(state.possessedDefenderId ? [{ name: ctx.getPlayerName(), side: net.mySide, defId: state.possessedDefenderId }] : []),
      ...Array.from(net.clients.values()).filter(c => c.possessedId).map(c => ({ name: c.name, side: c.side, defId: c.possessedId }))
    ],
    trebs: trebuchetShots.map(ts => ({
      rx: +ts.rockMesh.position.x.toFixed(1), ry: +ts.rockMesh.position.y.toFixed(1), rz: +ts.rockMesh.position.z.toFixed(1),
      tx: +ts.target.x.toFixed(1), ty: +ts.target.y.toFixed(1), tz: +ts.target.z.toFixed(1)
    })),
    w: Object.fromEntries(Object.entries(ctx.walls).map(([k, v]) => [k, {
      hp: Math.round(v.hp), maxHp: v.maxHp, level: v.level, hasBallista: v.hasBallista,
      spikes: Math.round(v.spikesHp), sortie: Math.ceil(v.sortieCooldown), volley: Math.ceil(v.volleyCooldown)
    }])),
    t: Object.fromEntries(Object.entries(ctx.towers).map(([k, v]) => [k, { hasBallista: v.hasBallista }])),
    l: ctx.ladders.map(l => ({ id: l.id, s: l.sideId, x: +l.pos.x.toFixed(2), z: +l.pos.z.toFixed(2), p: +l.progress.toFixed(2), r: l.isRaised })),
    d: ctx.defenders.filter(d => d.hp > 0).map(d => ({
      id: d.id, n: d.name, c: d.unitClass, w: d.wallId, ow: d.ownerSide || d.wallId,
      x: +d.pos.x.toFixed(2), y: +d.pos.y.toFixed(2), z: +d.pos.z.toFixed(2),
      yaw: +d.yaw.toFixed(2), hp: Math.round(d.hp), mhp: d.maxHp, xp: d.xp, o: d.order, atk: d.attackTimer > 0 ? 1 : 0, blk: d.isBlocking ? 1 : 0
    })),
    e: ctx.enemies.filter(e => e.hp > 0).map(e => ({
      id: e.id, s: e.sideId, t: e.type, x: +e.pos.x.toFixed(2), y: +e.pos.y.toFixed(2), z: +e.pos.z.toFixed(2),
      yaw: +e.yaw.toFixed(2), hp: Math.round(e.hp), mhp: e.maxHp, atk: e.attackTimer > 0 ? 1 : 0, blk: e.isBlocking ? 1 : 0
    }))
  };
}

function applyHostSnapshot(snap) {
  const wasGameOver = state.gameOver;
  Object.assign(state, snap.s);
  if (snap.assign) {
    net.wallAssignment = snap.assign;
    net.sides = snap.names || net.sides;
    applyAssignmentToLocalState(snap.assign, net.sides);
  }
  if (state.gameOver && !wasGameOver) {
    state.gameOver = false;
    ctx.triggerGameOver();
  }
  net.remotePeers = (snap.peers || []).filter(p => p.defId !== state.possessedDefenderId);

  const trebs = Array.isArray(snap.trebs) ? snap.trebs : [];
  while (net.clientTrebMeshes.length < trebs.length) {
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.65, 0),
      new THREE.MeshStandardMaterial({ color: 0x44403c, emissive: 0xea580c, emissiveIntensity: 1.2 })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.8, 2.4, 24),
      new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.7 })
    );
    ring.rotation.x = -Math.PI / 2;
    ctx.scene.add(rock);
    ctx.scene.add(ring);
    net.clientTrebMeshes.push({ rock, ring });
  }
  for (let i = 0; i < net.clientTrebMeshes.length; i++) {
    const item = net.clientTrebMeshes[i];
    if (i < trebs.length) {
      const t = trebs[i];
      item.rock.visible = true;
      item.ring.visible = true;
      item.rock.position.set(t.rx, t.ry, t.rz);
      item.ring.position.set(t.tx, t.ty + 0.08, t.tz);
    } else {
      item.rock.visible = false;
      item.ring.visible = false;
    }
  }

  Object.entries(snap.w).forEach(([k, v]) => {
    const w = ctx.walls[k];
    if (!w) return;
    w.hp = v.hp;
    w.maxHp = v.maxHp;
    if (w.level !== v.level) {
      w.level = v.level;
      w.wallMat.color.setHex(v.level === 1 ? 0x8a603c : (v.level === 2 ? 0x855834 : 0xd6d3d1));
    }
    w.hasBallista = v.hasBallista;
    w.ballistaGroup.visible = v.hasBallista;
    w.spikesHp = v.spikes || 0;
    w.spikesGroup.visible = (w.spikesHp > 0);
    w.sortieCooldown = v.sortie || 0;
    w.volleyCooldown = v.volley || 0;
    ctx.updateWallBreachVisual(w, true);
  });

  if (Array.isArray(snap.l)) {
    const seenLadIds = new Set();
    snap.l.forEach(sl => {
      seenLadIds.add(sl.id);
      let lad = ctx.ladders.find(x => x.id === sl.id);
      if (!lad) {
        const w = ctx.walls[sl.s];
        const mesh = ctx.createLadderMesh();
        mesh.position.set(sl.x, 0, sl.z);
        mesh.rotation.order = 'YXZ';
        mesh.rotation.y = w ? w.rotY : 0;
        ctx.scene.add(mesh);
        lad = { id: sl.id, sideId: sl.s, pos: new THREE.Vector3(sl.x, 0, sl.z), mesh, progress: sl.p, isRaised: sl.r };
        ctx.ladders.push(lad);
      }
      lad.progress = sl.p;
      lad.isRaised = sl.r;
      lad.mesh.rotation.x = -Math.PI / 2.05 + lad.progress * (Math.PI / 2.05 + 0.32);
    });
    for (let i = ctx.ladders.length - 1; i >= 0; i--) {
      if (!seenLadIds.has(ctx.ladders[i].id)) {
        ctx.scene.remove(ctx.ladders[i].mesh);
        ctx.ladders.splice(i, 1);
      }
    }
  }

  Object.entries(snap.t).forEach(([k, v]) => {
    if (ctx.towers[k]) {
      ctx.towers[k].hasBallista = v.hasBallista;
      ctx.towers[k].ballistaGroup.visible = v.hasBallista;
    }
  });

  const seenDefIds = new Set();
  snap.d.forEach(sd => {
    seenDefIds.add(sd.id);
    let def = ctx.defenders.find(u => u.id === sd.id);
    if (!def) {
      const model = ctx.createStickmanModel(true, sd.c, state.armoryLvl, state.smithyLvl, sd.ow);
      model.root.position.set(sd.x, sd.y, sd.z);
      ctx.scene.add(model.root);
      const hitMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 2.5, 8), new THREE.MeshBasicMaterial({ visible: false }));
      hitMesh.position.y = 1.2;
      hitMesh.userData = { type: 'defender', defenderId: sd.id };
      model.root.add(hitMesh);
      ctx.clickableMeshes.push(hitMesh);
      const badgeEl = document.createElement('div');
      badgeEl.className = 'unit-badge';
      badgeEl.innerHTML = `<div class="text-[10px] font-bold text-sky-200 drop-shadow mb-0.5">${sd.n}</div><div class="stick-hp-bar"><div class="stick-hp-fill" style="width:100%"></div></div>`;
      ctx.markersContainer.appendChild(badgeEl);
      const maxSh = Math.round(140 * (1 + (state.armoryLvl - 1) * 0.45));
      def = {
        id: sd.id, name: sd.n, unitClass: sd.c, wallId: sd.w, ownerSide: sd.ow,
        pos: new THREE.Vector3(sd.x, sd.y, sd.z), targetPos: new THREE.Vector3(sd.x, sd.y, sd.z),
        yaw: sd.yaw, hp: sd.hp, maxHp: sd.mhp, shieldHp: maxSh, maxShieldHp: maxSh,
        xp: sd.xp, order: sd.o, stridePhase: 0, attackTimer: 0, attackDuration: 0.52, attackDir: 'UP', hitFlinch: 0, isBlocking: false, inCombat: false, waypoints: [], knockVel: new THREE.Vector3(), model, hitMesh, badgeEl,
        hpFillEl: badgeEl.querySelector('.stick-hp-fill')
      };
      ctx.defenders.push(def);
    } else {
      def.hp = sd.hp; def.maxHp = sd.mhp; def.xp = sd.xp; def.order = sd.o; def.wallId = sd.w;
      def.isBlocking = Boolean(sd.blk);
      if (sd.atk && (!def.attackTimer || def.attackTimer <= 0)) def.attackTimer = def.attackDuration || 0.52;
      if (def.ownerSide !== sd.ow) {
        def.ownerSide = sd.ow;
        ctx.updateDefenderFactionColor(def);
      }
      if (def.id !== state.possessedDefenderId) {
        net.remoteLerpTargets.set('d_' + sd.id, { pos: new THREE.Vector3(sd.x, sd.y, sd.z), yaw: sd.yaw });
      }
    }
  });
  for (let i = ctx.defenders.length - 1; i >= 0; i--) {
    if (!seenDefIds.has(ctx.defenders[i].id)) {
      const deadDef = ctx.defenders[i];
      if (state.possessedDefenderId === deadDef.id) ctx.exitFirstPerson();
      const cmIdx = ctx.clickableMeshes.indexOf(deadDef.hitMesh);
      if (cmIdx !== -1) ctx.clickableMeshes.splice(cmIdx, 1);
      deadDef.badgeEl.remove();
      ctx.scene.remove(deadDef.model.root);
      ctx.defenders.splice(i, 1);
    }
  }
  Object.values(ctx.walls).forEach(w => { w.occupants.fill(null); });
  ctx.defenders.forEach(d => {
    const w = ctx.walls[d.wallId];
    if (w) {
      const freeIdx = w.occupants.findIndex(o => o === null);
      if (freeIdx !== -1) w.occupants[freeIdx] = d;
    }
  });

  const seenEnIds = new Set();
  snap.e.forEach(se => {
    seenEnIds.add(se.id);
    let en = ctx.enemies.find(u => u.id === se.id);
    if (!en) {
      const modelObj = se.t === 'ram' ? ctx.createRamModel() : (se.t === 'siegetower' ? ctx.createSiegeTowerModel() : ctx.createStickmanModel(false, se.t));
      modelObj.root.position.set(se.x, se.y, se.z);
      ctx.scene.add(modelObj.root);
      const badgeEl = document.createElement('div');
      badgeEl.className = 'unit-badge';
      badgeEl.innerHTML = `<div class="stick-hp-bar"><div class="stick-hp-fill" style="width:100%"></div></div>`;
      ctx.markersContainer.appendChild(badgeEl);
      en = {
        id: se.id, sideId: se.s, type: se.t,
        pos: new THREE.Vector3(se.x, se.y, se.z), yaw: se.yaw,
        hp: se.hp, maxHp: se.mhp, stridePhase: 0, attackTimer: 0, attackDuration: 0.56, attackDir: 'UP', hitFlinch: 0, isBlocking: false, inCombat: false, model: modelObj, badgeEl,
        hpFillEl: badgeEl.querySelector('.stick-hp-fill')
      };
      ctx.enemies.push(en);
    } else {
      en.hp = se.hp; en.maxHp = se.mhp;
      en.isBlocking = Boolean(se.blk);
      if (se.atk && (!en.attackTimer || en.attackTimer <= 0)) en.attackTimer = en.attackDuration || 0.56;
      net.remoteLerpTargets.set('e_' + se.id, { pos: new THREE.Vector3(se.x, se.y, se.z), yaw: se.yaw });
    }
  });
  for (let i = ctx.enemies.length - 1; i >= 0; i--) {
    if (!seenEnIds.has(ctx.enemies[i].id)) {
      ctx.enemies[i].badgeEl.remove();
      ctx.scene.remove(ctx.enemies[i].model.root);
      ctx.enemies.splice(i, 1);
    }
  }
  ctx.updateUI();
}

function updateNetClientInterpolation(dt, elapsed) {
  ctx.defenders.forEach(d => {
    if (d.id === state.possessedDefenderId) return;
    const t = net.remoteLerpTargets.get('d_' + d.id);
    if (t) {
      const spd = d.pos.distanceTo(t.pos) / Math.max(dt, 0.016);
      d.pos.lerp(t.pos, Math.min(1, dt * 12));
      d.yaw = ctx.lerpAngle(d.yaw, t.yaw, Math.min(1, dt * 12));
      d.model.root.position.copy(d.pos);
      d.model.root.rotation.y = d.yaw;
      ctx.animateStickman(d, Math.min(6, spd * 0.2), dt, elapsed);
    }
  });
  ctx.enemies.forEach(e => {
    const t = net.remoteLerpTargets.get('e_' + e.id);
    if (t) {
      const spd = e.pos.distanceTo(t.pos) / Math.max(dt, 0.016);
      e.pos.lerp(t.pos, Math.min(1, dt * 12));
      e.yaw = ctx.lerpAngle(e.yaw, t.yaw, Math.min(1, dt * 12));
      e.model.root.position.copy(e.pos);
      e.model.root.rotation.y = e.yaw;
      if (e.type !== 'ram' && e.type !== 'siegetower') ctx.animateStickman(e, Math.min(5, spd * 0.2), dt, elapsed);
    }
  });
}

export function netTick(dt, elapsed) {
  if (net.role === 'HOST') {
    syncHostPersonalHud();
    if (state.waveCountdown > 0 && !state.waveActive && !state.gameOver) {
      state.waveCountdown = Math.max(0, state.waveCountdown - dt);
      if (state.waveCountdown <= 0) {
        net.readyMap = {};
        state.readyCount = 0;
        state.amIReady = false;
        ctx.startWave(true);
      }
    }
    net.syncTimer += dt;
    if (net.syncTimer >= 0.065 && net.clients.size > 0) {
      net.syncTimer = 0;
      net.txCount = (net.txCount || 0) + 1;
      sendSnapshotToAllClients();
    }
  } else if (net.role === 'CLIENT') {
    updateNetClientInterpolation(dt, elapsed);
    if (state.mode === 'FPS' && state.possessedDefenderId) {
      const def = ctx.defenders.find(d => d.id === state.possessedDefenderId);
      if (def && def.hp > 0) {
        net.syncTimer += dt;
        if (net.syncTimer >= 0.05) {
          net.syncTimer = 0;
          sendToHost({
            type: 'CMD_FPS_SYNC',
            id: def.id,
            x: +def.pos.x.toFixed(2),
            y: +def.pos.y.toFixed(2),
            z: +def.pos.z.toFixed(2),
            yaw: +ctx.fpsCtrl.yaw.toFixed(2),
            blk: ctx.fpsCtrl.isBlocking ? 1 : 0,
            atk: ctx.fpsCtrl.swingAnim > 0.6 ? 1 : 0
          });
        }
      }
    }
  }
}
