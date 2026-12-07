// =========================================================================
// МУЛЬТИПЛЕЕР (4-СТОРОННИЙ КООПЕРАТИВ: СЕВЕР / ВОСТОК / ЮГ / ЗАПАД, WebRTC PeerJS)
// =========================================================================
import { state, trebuchetShots } from './config.js';
import { sfx } from './audio.js';

export const net = {
  role: 'SOLO', // 'SOLO' | 'HOST' | 'CLIENT'
  mySide: 'north',
  roomCode: '',
  peer: null,
  hostConn: null,
  clients: new Map(), // peerId -> { conn, side, name, possessedId }
  sides: { north: null, east: null, south: null, west: null },
  syncTimer: 0,
  connectTimeout: null,
  remoteLerpTargets: new Map(), // id -> { pos, yaw }
  remotePeers: [],
  clientTrebMeshes: []
};

let ctx = null;

export function bindCoopContext(gameCtx) {
  ctx = gameCtx;
  // Автозаполнение ?room=ZG-XXXX из URL-приглашения
  try {
    const roomParam = new URLSearchParams(window.location.search).get('room');
    const input = document.getElementById('coop-room-input');
    if (roomParam && input) {
      input.value = roomParam.trim().toUpperCase();
    }
  } catch (e) {}

  const advBtn = document.getElementById('btn-coop-adv-toggle');
  const advBox = document.getElementById('coop-adv-box');
  if (advBtn && advBox) {
    advBtn.onclick = () => advBox.classList.toggle('hidden');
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
  const opts = {
    debug: 1,
    config: { iceServers: getIceServers() }
  };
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

export function renderCoopSlots() {
  const wrap = document.getElementById('coop-slots');
  if (!wrap) return;
  const sideNames = { north: 'Северная стена', east: 'Восточная стена', south: 'Южная стена', west: 'Западная стена' };
  wrap.innerHTML = ['north', 'east', 'south', 'west'].map(sid => {
    const occupant = net.sides[sid];
    const isMe = (net.role !== 'SOLO' && net.mySide === sid);
    const badge = occupant
      ? `<span class="text-emerald-300 font-bold">${occupant}${isMe ? ' (Вы)' : ''}</span>`
      : `<span class="text-stone-500">Свободно (ИИ)</span>`;
    return `<div class="flex items-center justify-between bg-black/50 px-3 py-1.5 rounded-lg border border-stone-800 text-xs">
      <span class="text-amber-200 font-semibold">${sideNames[sid]}</span>
      ${badge}
    </div>`;
  }).join('');

  const btnText = document.getElementById('btn-coop-label');
  if (btnText) {
    if (net.role === 'SOLO') btnText.textContent = 'Кооп';
    else {
      const count = Object.values(net.sides).filter(Boolean).length;
      btnText.textContent = `Кооп (${count}/4)`;
    }
  }
  const copyBtn = document.getElementById('btn-coop-copy');
  if (copyBtn) copyBtn.disabled = !(net.role === 'HOST' && net.roomCode);
}

function attachIceDiagnostics(conn, label) {
  try {
    const pc = conn.peerConnection;
    if (!pc) return;
    pc.oniceconnectionstatechange = () => {
      const st = pc.iceConnectionState;
      if (st === 'failed') {
        setNetStatus(`${label}: WebRTC NAT заблокировал прямое P2P-соединение. Укажите TURN-сервер в ⚙️ или проверьте сеть.`, 'text-red-400');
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
  net.sides = { north: null, east: null, south: null, west: null };
  net.sides[net.mySide] = ctx.getPlayerName();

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
      const info = net.clients.get(conn.peer);
      if (info && net.sides[info.side] === info.name) net.sides[info.side] = null;
      net.clients.delete(conn.peer);
      broadcastCoop({ type: 'ROSTER', sides: net.sides });
      renderCoopSlots();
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
    setNetStatus(`Ошибка сети: ${err.type || err.message}`, 'text-red-400');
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

  const peer = createPeerInstance();
  net.peer = peer;

  net.connectTimeout = setTimeout(() => {
    if (net.role === 'CLIENT' && (!net.hostConn || !net.hostConn.open)) {
      setNetStatus('Не удалось установить P2P-канал за 12с. Проверьте код комнаты или добавьте TURN в ⚙️.', 'text-red-400');
    }
  }, 12000);

  peer.on('open', () => {
    const conn = peer.connect(code, { reliable: true });
    net.hostConn = conn;
    attachIceDiagnostics(conn, 'Хост');

    conn.on('open', () => {
      clearTimeout(net.connectTimeout);
      conn.send({ type: 'JOIN', name: ctx.getPlayerName(), side: wantedSide });
    });
    conn.on('data', msg => handleClientReceive(msg));
    conn.on('close', () => {
      clearTimeout(net.connectTimeout);
      setNetStatus('Соединение с хостом потеряно', 'text-red-400');
      net.role = 'SOLO';
      renderCoopSlots();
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
  if (net.hostConn) { try { net.hostConn.close(); } catch (e) {} net.hostConn = null; }
  net.clients.forEach(c => { try { c.conn.close(); } catch (e) {} });
  net.clients.clear();
  if (net.peer) { try { net.peer.destroy(); } catch (e) {} net.peer = null; }
  net.role = 'SOLO';
  net.roomCode = '';
  net.sides = { north: null, east: null, south: null, west: null };
  net.remotePeers = [];
  net.remoteLerpTargets.clear();
  setNetStatus('Одиночная игра (офлайн)', 'text-stone-400');
  renderCoopSlots();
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

function handleHostReceive(conn, msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'JOIN') {
    let assigned = msg.side;
    if (net.sides[assigned]) {
      assigned = ['north', 'east', 'south', 'west'].find(s => !net.sides[s]) || null;
    }
    if (!assigned) {
      conn.send({ type: 'REJECT', reason: 'Все 4 стороны уже заняты!' });
      return;
    }
    const pName = (msg.name || 'Союзник').slice(0, 18);
    net.sides[assigned] = pName;
    net.clients.set(conn.peer, { conn, side: assigned, name: pName, possessedId: null });
    conn.send({ type: 'WELCOME', side: assigned, sides: net.sides });
    broadcastCoop({ type: 'ROSTER', sides: net.sides });
    // Немедленно шлём первый снапшот новому игроку
    conn.send(buildHostSnapshot());
    renderCoopSlots();
    ctx.spawnFloatingText(ctx.walls[assigned].pos.clone().add(new THREE.Vector3(0, 6, 0)), `🤝 ${pName} защищает ${ctx.walls[assigned].name}!`, '#34d399', '16px');
    return;
  }

  const clientInfo = net.clients.get(conn.peer);
  if (!clientInfo) return;

  if (msg.type === 'CMD_START_WAVE') {
    if (!state.waveActive && !state.gameOver) ctx.startWave();
  } else if (msg.type === 'CMD_UPGRADE') {
    if (msg.target === 'smithy') ctx.upgradeSmithy();
    else if (msg.target === 'armory') ctx.upgradeArmory();
    else if (msg.target === 'eco') ctx.upgradeEco();
    else if (msg.target === 'med') ctx.upgradeMed();
    else if (msg.target === 'keep') ctx.repairKeep();
    else if (msg.target === 'all_walls') ctx.repairAllWalls();
  } else if (msg.type === 'CMD_HIRE') {
    const wId = msg.wallId || clientInfo.side;
    if (msg.unitClass === 'archer' && state.wood >= 25 && state.gold >= 12 && ctx.hireDefender(wId, 'archer')) {
      state.wood -= 25; state.gold -= 12; sfx.build(); ctx.updateUI();
    } else if (msg.unitClass === 'swordsman' && state.wood >= 15 && state.gold >= 18 && ctx.hireDefender(wId, 'swordsman')) {
      state.wood -= 15; state.gold -= 18; sfx.build(); ctx.updateUI();
    } else if (msg.unitClass === 'spearman' && state.wood >= 20 && state.gold >= 24 && ctx.hireDefender(wId, 'spearman')) {
      state.wood -= 20; state.gold -= 24; sfx.build(); ctx.updateUI();
    } else if (msg.unitClass === 'voivode') {
      const hasVoivode = ctx.defenders.some(d => d.unitClass === 'voivode' && d.hp > 0);
      if (!hasVoivode && state.gold >= 140 && ctx.hireDefender(wId, 'voivode')) {
        state.gold -= 140; sfx.rankUp(); ctx.updateUI();
      }
    }
  } else if (msg.type === 'CMD_WALL') {
    if (msg.action === 'repair') ctx.repairWall(msg.wallId);
    else if (msg.action === 'upgrade') ctx.upgradeWall(msg.wallId);
    else if (msg.action === 'spikes') ctx.buildWallSpikes(msg.wallId);
    else if (msg.action === 'ballista') ctx.buildWallBallista(msg.wallId, !msg.towerId, msg.towerId || null);
    else if (msg.action === 'sortie') ctx.launchSortie(msg.wallId);
    else if (msg.action === 'volley') ctx.triggerArrowVolley(msg.wallId);
  } else if (msg.type === 'CMD_ORDER') {
    const targets = ctx.defenders.filter(d => d.hp > 0 && msg.ids.includes(d.id));
    targets.forEach(d => { d.order = msg.order; });
  } else if (msg.type === 'CMD_MOVE') {
    const selected = ctx.defenders.filter(d => d.hp > 0 && msg.ids.includes(d.id));
    selected.forEach(d => {
      const tp = new THREE.Vector3(msg.x, msg.y, msg.z);
      ctx.resolveEntityCollisions(tp, 0.55, false);
      d.targetPos.copy(tp);
      d.waypoints = ctx.buildDefenderWaypoints(d.pos, tp);
    });
  } else if (msg.type === 'CMD_FPS_CLAIM') {
    const busyByHost = state.possessedDefenderId === msg.id;
    const busyByOther = Array.from(net.clients.entries()).some(([pid, c]) => pid !== conn.peer && c.possessedId === msg.id);
    if (!busyByHost && !busyByOther) {
      clientInfo.possessedId = msg.id;
    }
  } else if (msg.type === 'CMD_FPS_RELEASE') {
    clientInfo.possessedId = null;
  } else if (msg.type === 'CMD_FPS_SYNC') {
    clientInfo.possessedId = msg.id;
    const d = ctx.defenders.find(u => u.id === msg.id && u.hp > 0);
    if (d) {
      d.pos.set(msg.x, msg.y, msg.z);
      d.yaw = msg.yaw;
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
    if (state.inMenu) {
      ctx.startGameFromMenu();
    }
    ctx.selectWall(msg.side);
    setNetStatus(`Подключено! Ваша зона: ${ctx.walls[msg.side].name}`, 'text-emerald-400');
    renderCoopSlots();
    const wallCamAngles = { north: 0, east: -Math.PI / 2, south: Math.PI, west: Math.PI / 2 };
    ctx.rtsCam.angle = wallCamAngles[msg.side] || 0;
  } else if (msg.type === 'ROSTER') {
    net.sides = msg.sides;
    renderCoopSlots();
  } else if (msg.type === 'WAVE_REPORT') {
    state.waveKills = msg.waveKills || 0;
    state.waveHeadshots = msg.waveHeadshots || 0;
    state.waveFallen = msg.waveFallen || [];
    ctx.showWaveReport(msg.clearedWave, msg.rw, msg.rs, msg.rg);
  } else if (msg.type === 'SNAPSHOT') {
    applyHostSnapshot(msg);
  }
}

function buildHostSnapshot() {
  return {
    type: 'SNAPSHOT',
    s: {
      wave: state.wave,
      waveActive: state.waveActive,
      wood: state.wood,
      stone: state.stone,
      gold: state.gold,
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
      gameOver: state.gameOver
    },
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
      id: d.id, n: d.name, c: d.unitClass, w: d.wallId, x: +d.pos.x.toFixed(2), y: +d.pos.y.toFixed(2), z: +d.pos.z.toFixed(2),
      yaw: +d.yaw.toFixed(2), hp: Math.round(d.hp), mhp: d.maxHp, xp: d.xp, o: d.order
    })),
    e: ctx.enemies.filter(e => e.hp > 0).map(e => ({
      id: e.id, s: e.sideId, t: e.type, x: +e.pos.x.toFixed(2), y: +e.pos.y.toFixed(2), z: +e.pos.z.toFixed(2),
      yaw: +e.yaw.toFixed(2), hp: Math.round(e.hp), mhp: e.maxHp
    }))
  };
}

function applyHostSnapshot(snap) {
  const wasGameOver = state.gameOver;
  Object.assign(state, snap.s);
  if (state.gameOver && !wasGameOver) {
    state.gameOver = false;
    ctx.triggerGameOver();
  }
  net.remotePeers = (snap.peers || []).filter(p => p.defId !== state.possessedDefenderId);

  // Переиспользуем меши камней требушета без утечки геометрии и материалов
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
      const model = ctx.createStickmanModel(true, sd.c, state.armoryLvl, state.smithyLvl);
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
        id: sd.id, name: sd.n, unitClass: sd.c, wallId: sd.w,
        pos: new THREE.Vector3(sd.x, sd.y, sd.z), targetPos: new THREE.Vector3(sd.x, sd.y, sd.z),
        yaw: sd.yaw, hp: sd.hp, maxHp: sd.mhp, shieldHp: maxSh, maxShieldHp: maxSh,
        xp: sd.xp, order: sd.o, stridePhase: 0, model, hitMesh, badgeEl,
        hpFillEl: badgeEl.querySelector('.stick-hp-fill')
      };
      ctx.defenders.push(def);
    } else {
      def.hp = sd.hp; def.maxHp = sd.mhp; def.xp = sd.xp; def.order = sd.o; def.wallId = sd.w;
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
        hp: se.hp, maxHp: se.mhp, stridePhase: 0, model: modelObj, badgeEl,
        hpFillEl: badgeEl.querySelector('.stick-hp-fill')
      };
      ctx.enemies.push(en);
    } else {
      en.hp = se.hp; en.maxHp = se.mhp;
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
    net.syncTimer += dt;
    if (net.syncTimer >= 0.065 && net.clients.size > 0) {
      net.syncTimer = 0;
      broadcastCoop(buildHostSnapshot());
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
            yaw: +ctx.fpsCtrl.yaw.toFixed(2)
          });
        }
      }
    }
  }
}
