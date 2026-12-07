import { sfx } from './audio.js';
import { currentLang, t, setCurrentLang } from './i18n.js';
import {
  RANKS, SLAVIC_NAMES, SIDE_COLORS, WALL_CONFIGS, TOWER_CONFIGS, WEATHER_MODES,
  state, spawnQueue, trebuchetShots, trebuchetTimer, setTrebuchetTimer
} from './config.js';
import {
  safeStorageGet, safeStorageSet, isPlatformConnected,
  initPlatformBridge, submitPlatformScore, setupIframeGuards
} from './vkplay.js';
import {
  net, bindCoopContext, renderCoopSlots, startCoopHost, joinCoopRoom,
  disconnectCoop, broadcastCoop, sendToHost, netTick,
  canControlWall, canControlDefender, isRemotePossessed, getWalletForSide, getMyControlledWalls, syncHostPersonalHud, togglePlayerReady, launchCoopMatchFromHost
} from './coop.js';

const LANG_STORAGE_KEY = 'tverdynya_lang_v1';
// =========================================================================
// THREE.JS СЦЕНА, ДЕТАЛИЗИРОВАННЫЕ ТЕКСТУРЫ, ЧАСТИЦЫ, СВЕТ И НОЧНЫЕ ОСАДЫ
// =========================================================================
const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputEncoding = THREE.sRGBEncoding;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x231a18);
scene.fog = new THREE.FogExp2(0x231a18, 0.0055);

const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.2, 360);

const hemiLight = new THREE.HemisphereLight(0xffb894, 0x1c1714, 0.52);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xffbc82, 1.65);
dirLight.position.set(48, 36, 32);
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 2048;
dirLight.shadow.mapSize.height = 2048;
dirLight.shadow.bias = -0.00035;
dirLight.shadow.normalBias = 0.035;
dirLight.shadow.camera.near = 8;
dirLight.shadow.camera.far = 175;
const SHADOW_EXT = 66;
dirLight.shadow.camera.left = -SHADOW_EXT;
dirLight.shadow.camera.right = SHADOW_EXT;
dirLight.shadow.camera.top = SHADOW_EXT;
dirLight.shadow.camera.bottom = -SHADOW_EXT;
scene.add(dirLight);

const rimLight = new THREE.DirectionalLight(0x64748b, 0.38);
rimLight.position.set(-40, 28, -36);
scene.add(rimLight);

let weatherIdx = 0;
let manualWeatherLock = false;
let lightningTimer = 5.0;

// 3D Дождь
const rainCount = 1400;
const rainPositions = new Float32Array(rainCount * 6);
for (let i = 0; i < rainCount; i++) {
  const rx = (Math.random() - 0.5) * 115;
  const ry = Math.random() * 48;
  const rz = (Math.random() - 0.5) * 115;
  rainPositions[i * 6] = rx; rainPositions[i * 6 + 1] = ry; rainPositions[i * 6 + 2] = rz;
  rainPositions[i * 6 + 3] = rx - 0.25; rainPositions[i * 6 + 4] = ry - 1.45; rainPositions[i * 6 + 5] = rz - 0.15;
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.48 }));
rainLines.visible = false;
scene.add(rainLines);

// 3D Снег
const snowCount = 1100;
const snowPositions = new Float32Array(snowCount * 3);
for (let i = 0; i < snowCount; i++) {
  snowPositions[i * 3] = (Math.random() - 0.5) * 115;
  snowPositions[i * 3 + 1] = Math.random() * 45;
  snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 115;
}
const snowGeo = new THREE.BufferGeometry();
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
const snowPoints = new THREE.Points(snowGeo, new THREE.PointsMaterial({ color: 0xf1f5f9, size: 0.35, transparent: true, opacity: 0.85 }));
snowPoints.visible = false;
scene.add(snowPoints);

// Звёзды и луна для ночных осад
const starCount = 420;
const starPositions = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {
  const theta = Math.random() * Math.PI * 2;
  const phi = Math.random() * Math.PI * 0.44;
  const r = 175;
  starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
  starPositions[i * 3 + 1] = r * Math.cos(phi) + 10;
  starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
const starPoints = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xe2e8f0, size: 0.9, transparent: true, opacity: 0.92 }));
starPoints.visible = false;
scene.add(starPoints);

const moonMesh = new THREE.Mesh(
  new THREE.SphereGeometry(5.5, 16, 16),
  new THREE.MeshBasicMaterial({ color: 0xdbeafe })
);
moonMesh.position.set(-72, 92, -55);
moonMesh.visible = false;
scene.add(moonMesh);

// Огненные угли у земли и факелов (низкие и тёпло-оранжевые, чтобы не путались со снегом)
const emberCount = 90;
const emberPositions = new Float32Array(emberCount * 3);
for (let i = 0; i < emberCount; i++) {
  emberPositions[i * 3] = (Math.random() - 0.5) * 34;
  emberPositions[i * 3 + 1] = 0.3 + Math.random() * 6.0;
  emberPositions[i * 3 + 2] = (Math.random() - 0.5) * 34;
}
const emberGeo = new THREE.BufferGeometry();
emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
const emberPoints = new THREE.Points(emberGeo, new THREE.PointsMaterial({ color: 0xff5a1f, size: 0.16, transparent: true, opacity: 0.65 }));
scene.add(emberPoints);

// Динамические точечные огни крепости (мерцают, усиливаются в ночную осаду)
const torchLights = [];
function registerTorchLight(x, y, z, color = 0xff8c2b, baseInt = 0.85, distance = 18) {
  const pl = new THREE.PointLight(color, baseInt, distance, 1.6);
  pl.position.set(x, y, z);
  scene.add(pl);
  torchLights.push({ light: pl, baseInt, phase: Math.random() * 12 });
  return pl;
}

registerTorchLight(0, 4.5, 5.5, 0xffaa44, 0.95, 24);      // Крыльцо терема
registerTorchLight(-6.5, 2.4, -6.5, 0xff5511, 0.9, 16);   // Горн кузницы
registerTorchLight(-17.5, 5.2, -17.5, 0xff8822, 0.8, 22); // СЗ башня
registerTorchLight(17.5, 5.2, -17.5, 0xff8822, 0.8, 22);  // СВ башня
registerTorchLight(17.5, 5.2, 17.5, 0xff8822, 0.8, 22);   // ЮВ башня
registerTorchLight(-17.5, 5.2, 17.5, 0xff8822, 0.8, 22);  // ЮЗ башня

function applyWeather(idx, isManual = false) {
  if (isManual) manualWeatherLock = true;
  weatherIdx = idx % WEATHER_MODES.length;
  const w = WEATHER_MODES[weatherIdx];
  scene.background.setHex(w.bg);
  scene.fog.color.setHex(w.bg);
  scene.fog.density = w.fog;
  dirLight.position.set(w.sunPos[0], w.sunPos[1], w.sunPos[2]);
  dirLight.color.setHex(w.sunCol);
  dirLight.intensity = w.sunInt;
  hemiLight.color.setHex(w.hemiSky);
  hemiLight.groundColor.setHex(w.hemiGnd);
  hemiLight.intensity = w.hemiInt;

  const isNight = (w.id === 'NIGHT');
  rimLight.color.setHex(isNight ? 0x60a5fa : 0x64748b);
  rimLight.intensity = isNight ? 0.55 : 0.35;
  renderer.toneMappingExposure = isNight ? 1.24 : 1.08;

  rainLines.visible = (w.id === 'RAIN');
  snowPoints.visible = (w.id === 'SNOW');
  starPoints.visible = isNight;
  moonMesh.visible = isNight;

  torchLights.forEach(tl => {
    tl.nightBoost = isNight ? 2.15 : (w.id === 'RAIN' ? 1.55 : 1.0);
  });

  const btn = document.getElementById('btn-weather');
  if (btn) btn.textContent = t('w' + weatherIdx);
}

const walkableMeshes = [];
const clickableMeshes = [];
const animatedProps = [];

// Высокодетализированные процедурные текстуры 256x256
function makeProcTex(type, repX = 1, repY = 1) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');

  if (type === 'stone') {
    ctx.fillStyle = '#3f3b37'; // Швы раствора
    ctx.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 8; row++) {
      const y = row * 32;
      const off = (row % 2) * 32;
      for (let col = -1; col < 5; col++) {
        const x = col * 64 + off;
        const v = 86 + Math.floor(Math.random() * 34);
        ctx.fillStyle = `rgb(${v + 6}, ${v + 2}, ${v - 4})`;
        ctx.fillRect(x + 2, y + 2, 60, 28);
        // Внутренний блик и скол
        ctx.fillStyle = `rgba(255,255,255,0.08)`;
        ctx.fillRect(x + 3, y + 3, 58, 4);
        ctx.fillStyle = `rgba(0,0,0,0.14)`;
        ctx.fillRect(x + 3, y + 26, 58, 3);
        // Микро-трещины
        if (Math.random() < 0.45) {
          ctx.strokeStyle = 'rgba(25,22,20,0.45)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x + 12 + Math.random() * 30, y + 4);
          ctx.lineTo(x + 18 + Math.random() * 25, y + 18);
          ctx.stroke();
        }
        // Редкий мох
        if (Math.random() < 0.18) {
          ctx.fillStyle = 'rgba(54, 83, 20, 0.38)';
          ctx.fillRect(x + 4, y + 22, 16, 7);
        }
      }
    }
  } else if (type === 'wood') {
    ctx.fillStyle = '#4a2e18';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 16; i++) {
      const y = i * 16;
      const v = (i % 2 === 0) ? 12 : -8;
      ctx.fillStyle = `rgb(${102 + v}, ${66 + v}, ${36 + v})`;
      ctx.fillRect(0, y + 1, 256, 14);
      // Волокна древесины
      ctx.strokeStyle = 'rgba(30,15,5,0.28)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 3; g++) {
        ctx.beginPath();
        ctx.moveTo(0, y + 4 + g * 4);
        ctx.bezierCurveTo(85, y + 2 + Math.random() * 6, 170, y + 4 + Math.random() * 6, 256, y + 4 + g * 4);
        ctx.stroke();
      }
      // Шляпки гвоздей
      ctx.fillStyle = '#18181b';
      ctx.fillRect(16, y + 6, 3, 3);
      ctx.fillRect(236, y + 6, 3, 3);
    }
  } else if (type === 'cobble') {
    ctx.fillStyle = '#2d2822';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      for (let x = 0; x < 256; x += 16) {
        const v = 64 + Math.floor(Math.random() * 32);
        const rx = x + 1 + ((y / 16) % 2) * 5;
        ctx.fillStyle = `rgb(${v + 8}, ${v + 4}, ${v - 2})`;
        ctx.beginPath();
        ctx.roundRect(rx % 244, y + 1, 13, 13, 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect((rx % 244) + 2, y + 2, 9, 2);
      }
    }
  } else if (type === 'grass') {
    ctx.fillStyle = '#1d4428';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 650; i++) {
      const gx = Math.random() * 256;
      const gy = Math.random() * 256;
      ctx.fillStyle = Math.random() < 0.7 ? 'rgba(34, 94, 48, 0.45)' : 'rgba(113, 98, 44, 0.32)';
      ctx.fillRect(gx, gy, 2 + Math.random() * 3, 4 + Math.random() * 5);
    }
  } else if (type === 'dirt') {
    ctx.fillStyle = '#332a21';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const dx = Math.random() * 256;
      const dy = Math.random() * 256;
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(22,18,14,0.4)' : 'rgba(82,68,52,0.35)';
      ctx.fillRect(dx, dy, 3 + Math.random() * 5, 2 + Math.random() * 4);
    }
  } else if (type === 'allyArmor') {
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      for (let x = 0; x < 256; x += 16) {
        const off = (y / 16) % 2 ? 8 : 0;
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath();
        ctx.arc((x + off) % 256, y + 8, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.arc((x + off) % 256, y + 8, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 248);
  } else if (type === 'orcArmor') {
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = Math.random() < 0.6 ? 'rgba(63,63,70,0.45)' : 'rgba(124,45,18,0.28)';
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 8 + Math.random() * 18, 4 + Math.random() * 10);
    }
    for (let y = 16; y < 256; y += 32) {
      ctx.fillStyle = '#52525b';
      for (let x = 16; x < 256; x += 32) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Белый знак Урук-хая / боевая отметина
    ctx.fillStyle = 'rgba(226, 232, 240, 0.5)';
    ctx.fillRect(108, 70, 40, 90);
    ctx.fillRect(96, 52, 12, 34);
    ctx.fillRect(114, 42, 12, 42);
    ctx.fillRect(132, 46, 12, 38);
    ctx.fillRect(148, 62, 10, 28);
  } else if (type === 'allyShield') {
    ctx.fillStyle = '#1e3a8a';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 18;
    ctx.strokeRect(10, 10, 236, 236);
    // Золотое солнце / древо Гондора
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(128, 128, 42, 0, Math.PI * 2);
    ctx.fill();
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(ang) * 46, 128 + Math.sin(ang) * 46);
      ctx.lineTo(128 + Math.cos(ang + 0.14) * 86, 128 + Math.sin(ang + 0.14) * 86);
      ctx.lineTo(128 + Math.cos(ang - 0.14) * 86, 128 + Math.sin(ang - 0.14) * 86);
      ctx.fill();
    }
  } else if (type === 'hordeShield') {
    ctx.fillStyle = '#271412';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = 'rgba(127, 29, 29, 0.35)';
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 14, 6);
    }
    ctx.strokeStyle = '#52525b';
    ctx.lineWidth = 16;
    ctx.strokeRect(8, 8, 240, 240);
    // Багровое Око / метка Мордора
    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.ellipse(128, 128, 56, 28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.ellipse(128, 128, 34, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#09090b';
    ctx.fillRect(122, 102, 12, 52);
  } else if (type === 'bark') {
    ctx.fillStyle = '#362214';
    ctx.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 6) {
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(20,12,6,0.45)' : 'rgba(85,56,34,0.35)';
      ctx.fillRect(x, 0, 3 + Math.random() * 4, 256);
    }
  } else if (type === 'foliage') {
    ctx.fillStyle = '#1b3d22';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      const fx = Math.random() * 256, fy = Math.random() * 256;
      const g = 45 + Math.floor(Math.random() * 45);
      ctx.fillStyle = `rgba(${Math.floor(g*0.45)}, ${g}, ${Math.floor(g*0.42)}, 0.65)`;
      ctx.beginPath();
      ctx.arc(fx, fy, 2 + Math.random() * 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'water') {
    ctx.fillStyle = '#153b4f';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(147, 197, 253, 0.14)' : 'rgba(10, 30, 42, 0.25)';
      ctx.fillRect(Math.random() * 256, Math.random() * 256, 18 + Math.random() * 32, 2);
    }
  } else if (type === 'roof') {
    ctx.fillStyle = '#4a1d0f';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      for (let x = 0; x < 256; x += 16) {
        const v = 86 + Math.floor(Math.random() * 28);
        ctx.fillStyle = `rgb(${v + 20}, ${Math.floor(v * 0.45)}, ${Math.floor(v * 0.22)})`;
        ctx.beginPath();
        ctx.roundRect(x + 1, y + 1, 14, 14, 3);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  return tex;
}

const stoneTex = makeProcTex('stone', 4, 2);
const woodTex = makeProcTex('wood', 3, 2);
const cobbleTex = makeProcTex('cobble', 6, 6);
const grassTex = makeProcTex('grass', 28, 28);
const dirtTex = makeProcTex('dirt', 8, 8);
const roofTex = makeProcTex('roof', 3, 3);
const barkTex = makeProcTex('bark', 2, 2);
const foliageTex = makeProcTex('foliage', 2, 2);
const waterTex = makeProcTex('water', 3, 3);
const allyArmorTex = makeProcTex('allyArmor', 1, 1);
const orcArmorTex = makeProcTex('orcArmor', 1, 1);
const allyShieldTex = makeProcTex('allyShield', 1, 1);
const hordeShieldTex = makeProcTex('hordeShield', 1, 1);

function getTerrainHeight(x, z) {
  const r = Math.hypot(x, z);
  if (r <= 58) return 0;
  const blend = Math.min(1, (r - 58) / 48);
  const smooth = blend * blend * (3 - 2 * blend);
  // Плавные естественные холмы и хребты (без угловатых пирамид)
  const h1 = Math.sin(x * 0.032 + 0.5) * Math.cos(z * 0.028 - 0.3) * 14;
  const h2 = Math.sin((x + z) * 0.055) * 6.5;
  const h3 = Math.cos(x * 0.09 - z * 0.07) * 2.8;
  const baseRise = Math.max(0, (r - 78) * 0.16);
  return Math.max(0, (baseRise + h1 + h2 + h3 + 8) * smooth);
}

const groundGeo = new THREE.PlaneGeometry(420, 420, 96, 96);
groundGeo.rotateX(-Math.PI / 2);
const gPos = groundGeo.attributes.position;
const gColors = new Float32Array(gPos.count * 3);
const cLow = new THREE.Color(0x285430);
const cMid = new THREE.Color(0x3b5e34);
const cRock = new THREE.Color(0x57534e);
const tmpCol = new THREE.Color();

for (let i = 0; i < gPos.count; i++) {
  const vx = gPos.getX(i);
  const vz = gPos.getZ(i);
  const vy = getTerrainHeight(vx, vz);
  gPos.setY(i, vy);
  if (vy < 4) {
    tmpCol.copy(cLow).lerp(cMid, vy / 4);
  } else if (vy < 14) {
    tmpCol.copy(cMid).lerp(cRock, (vy - 4) / 10);
  } else {
    tmpCol.copy(cRock);
  }
  gColors[i * 3] = tmpCol.r;
  gColors[i * 3 + 1] = tmpCol.g;
  gColors[i * 3 + 2] = tmpCol.b;
}
groundGeo.setAttribute('color', new THREE.BufferAttribute(gColors, 3));
groundGeo.computeVertexNormals();

const ground = new THREE.Mesh(
  groundGeo,
  new THREE.MeshStandardMaterial({ map: grassTex, vertexColors: true, roughness: 0.94 })
);
ground.receiveShadow = true;
scene.add(ground);

const dirtAlphaCanvas = document.createElement('canvas');
dirtAlphaCanvas.width = 256; dirtAlphaCanvas.height = 256;
const dCtx = dirtAlphaCanvas.getContext('2d');
const dGrad = dCtx.createRadialGradient(128, 128, 36, 128, 128, 126);
dGrad.addColorStop(0, '#ffffff');
dGrad.addColorStop(0.58, '#d4d4d4');
dGrad.addColorStop(1, '#000000');
dCtx.fillStyle = dGrad;
dCtx.fillRect(0, 0, 256, 256);
const dirtAlphaTex = new THREE.CanvasTexture(dirtAlphaCanvas);

const dirtRing = new THREE.Mesh(
  new THREE.PlaneGeometry(102, 102),
  new THREE.MeshStandardMaterial({ map: dirtTex, alphaMap: dirtAlphaTex, transparent: true, roughness: 0.96 })
);
dirtRing.rotation.x = -Math.PI / 2;
dirtRing.position.y = 0.02;
dirtRing.receiveShadow = true;
scene.add(dirtRing);

const yard = new THREE.Mesh(
  new THREE.PlaneGeometry(34, 34),
  new THREE.MeshStandardMaterial({ map: dirtTex, color: 0xa89f91, roughness: 0.92 })
);
yard.rotation.x = -Math.PI / 2;
yard.position.y = 0.04;
yard.receiveShadow = true;
yard.userData = { walkType: 'yard' };
scene.add(yard);
walkableMeshes.push(yard);

const walls = {};
const towers = {};

function addTorch(parent, x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const bracket = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.04, 0.55, 6),
    new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.7 })
  );
  bracket.rotation.x = 0.35;
  g.add(bracket);
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.46, 6),
    new THREE.MeshBasicMaterial({ color: 0xff8800 })
  );
  flame.position.set(0, 0.32, 0.1);
  g.add(flame);
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  core.position.set(0, 0.24, 0.1);
  g.add(core);
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff7700, transparent: true, opacity: 0.22 })
  );
  halo.position.set(0, 0.3, 0.1);
  g.add(halo);
  parent.add(g);
  animatedProps.push({ type: 'flame', mesh: flame, baseScale: 1, phase: Math.random() * 10 });
}

function addBanner(parent, x, y, z, colorHex = 0xb91c1c, height = 2.6) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.055, height, 6),
    new THREE.MeshStandardMaterial({ color: 0x5c4028 })
  );
  pole.position.y = height / 2;
  g.add(pole);
  const tip = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.8 })
  );
  tip.position.y = height;
  g.add(tip);
  const cloth = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 1.15, 0.7),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.7 })
  );
  cloth.position.set(0, height - 0.65, 0.38);
  cloth.castShadow = true;
  g.add(cloth);
  parent.add(g);
  animatedProps.push({ type: 'flag', mesh: cloth, phase: Math.random() * 10 });
}

// Угловые башни с рельефными текстурами
TOWER_CONFIGS.forEach((cfg, idx) => {
  const towerGroup = new THREE.Group();
  towerGroup.position.set(cfg.x, 0, cfg.z);

  const tStoneMat = new THREE.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneTex, bumpScale: 0.08, color: 0xa8a29e, roughness: 0.88 });
  const tWoodMat = new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodTex, bumpScale: 0.05, color: 0xa16207, roughness: 0.85 });

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.1, 1.2, 8), tStoneMat);
  plinth.position.y = 0.6;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  towerGroup.add(plinth);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.75, 3.85, 2.4, 8), tStoneMat);
  base.position.y = 2.4;
  base.castShadow = true;
  base.receiveShadow = true;
  base.userData = { type: 'tower', towerId: cfg.id };
  towerGroup.add(base);
  clickableMeshes.push(base);

  const topDeck = new THREE.Mesh(new THREE.CylinderGeometry(4.1, 3.85, 0.4, 8), tWoodMat);
  topDeck.position.y = 3.6;
  topDeck.receiveShadow = true;
  topDeck.userData = { walkType: 'tower', towerId: cfg.id, type: 'tower' };
  towerGroup.add(topDeck);
  walkableMeshes.push(topDeck);
  clickableMeshes.push(topDeck);

  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2;
    const mx = Math.sin(ang) * 3.75;
    const mz = Math.cos(ang) * 3.75;
    const towardCenterX = Math.sign(-cfg.x);
    const towardCenterZ = Math.sign(-cfg.z);
    if (mx * towardCenterX > 0.4 || mz * towardCenterZ > 0.4) continue;
    const merlon = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.05, 0.5), tStoneMat);
    merlon.position.set(mx, 4.35, mz);
    merlon.rotation.y = ang;
    merlon.castShadow = true;
    towerGroup.add(merlon);
  }

  addBanner(towerGroup, Math.sign(cfg.x) * 2.6, 3.8, Math.sign(cfg.z) * 2.6, idx % 2 === 0 ? 0x1d4ed8 : 0xb91c1c, 2.6);
  addTorch(towerGroup, Math.sign(-cfg.x) * 2.4, 3.8, Math.sign(-cfg.z) * 2.4);

  const selectRing = new THREE.Mesh(
    new THREE.RingGeometry(4.1, 4.6, 16),
    new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
  );
  selectRing.rotation.x = -Math.PI / 2;
  selectRing.position.y = 0.16;
  selectRing.visible = false;
  towerGroup.add(selectRing);

  const ballistaGroup = new THREE.Group();
  ballistaGroup.position.set(0, 3.85, 0);
  ballistaGroup.visible = false;
  const bBase = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.8, 0.7, 8), new THREE.MeshStandardMaterial({ color: 0x3f2a18 }));
  ballistaGroup.add(bBase);
  const bStock = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 2.2), new THREE.MeshStandardMaterial({ color: 0x78350f }));
  bStock.position.y = 0.45;
  ballistaGroup.add(bStock);
  const bArms = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.16, 0.22), new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7 }));
  bArms.position.set(0, 0.5, -0.85);
  ballistaGroup.add(bArms);
  towerGroup.add(ballistaGroup);

  scene.add(towerGroup);
  towers[cfg.id] = {
    ...cfg,
    pos: new THREE.Vector3(cfg.x, 0, cfg.z),
    group: towerGroup,
    selectRing,
    ballistaGroup,
    hasBallista: false,
    ballistaCooldown: 0
  };
});

// 4 стены
Object.values(WALL_CONFIGS).forEach(cfg => {
  const group = new THREE.Group();
  group.position.copy(cfg.pos);
  group.rotation.y = cfg.rotY;
  scene.add(group);

  const wallMat = new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodTex, bumpScale: 0.06, color: 0x8a603c, roughness: 0.85 });
  const stoneTrimMat = new THREE.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneTex, bumpScale: 0.08, color: 0x9ca3af, roughness: 0.9 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x3b2616, roughness: 0.9 });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(31.2, 0.85, 2.9), stoneTrimMat);
  plinth.position.y = 0.42;
  plinth.receiveShadow = true;
  group.add(plinth);

  const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(31, 4.0, 2.4), wallMat);
  wallMesh.position.y = 2.4;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.userData = { type: 'wall', wallId: cfg.id };
  group.add(wallMesh);
  clickableMeshes.push(wallMesh);

  const belt = new THREE.Mesh(new THREE.BoxGeometry(31.1, 0.25, 2.58), darkWoodMat);
  belt.position.y = 3.55;
  group.add(belt);

  for (let x = -12; x <= 12; x += 6) {
    const buttress = new THREE.Mesh(new THREE.BoxGeometry(0.55, 4.2, 2.75), darkWoodMat);
    buttress.position.set(x, 2.1, 0);
    buttress.castShadow = true;
    group.add(buttress);
  }

  const walkway = new THREE.Mesh(
    new THREE.BoxGeometry(31, 0.4, 3.6),
    new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodTex, bumpScale: 0.04, color: 0x69472c, roughness: 0.9 })
  );
  walkway.position.set(0, 3.6, 1.7);
  walkway.receiveShadow = true;
  walkway.userData = { walkType: 'wall', wallId: cfg.id };
  group.add(walkway);
  walkableMeshes.push(walkway);

  for (let x = -12; x <= 12; x += 4) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 3.5, 6), darkWoodMat);
    post.position.set(x, 1.75, 3.1);
    post.castShadow = true;
    group.add(post);
  }

  [-14, -7, -3.5, 0, 3.5, 7, 10.5, 14].forEach(rx => {
    const rPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.85, 0.14), darkWoodMat);
    rPost.position.set(rx, 4.2, 3.35);
    group.add(rPost);
  });
  const railBarRight = new THREE.Mesh(new THREE.BoxGeometry(21.5, 0.12, 0.12), darkWoodMat);
  railBarRight.position.set(3.2, 4.55, 3.35);
  group.add(railBarRight);

  const ramp = new THREE.Mesh(
    new THREE.BoxGeometry(2.8, 0.3, 7.6),
    new THREE.MeshStandardMaterial({ map: woodTex, color: 0x6b472b, roughness: 0.9 })
  );
  ramp.position.set(-11.5, 1.85, 6.4);
  ramp.rotation.x = 0.52;
  ramp.receiveShadow = true;
  ramp.castShadow = true;
  group.add(ramp);

  for (let x = -13.5; x <= 13.5; x += 3.0) {
    const merlon = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.15, 0.55), wallMat);
    merlon.position.set(x, 4.95, -0.95);
    merlon.castShadow = true;
    group.add(merlon);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.16, 0.7), darkWoodMat);
    cap.position.set(x, 5.55, -0.95);
    group.add(cap);
  }

  [-7.5, 7.5].forEach(px => {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.65, 0.7), darkWoodMat);
    crate.position.set(px, 4.12, 2.75);
    crate.castShadow = true;
    group.add(crate);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.35, 0.85, 10), new THREE.MeshStandardMaterial({ color: 0x78350f }));
    barrel.position.set(px + 0.9, 4.22, 2.8);
    barrel.castShadow = true;
    group.add(barrel);
  });

  addTorch(group, -6, 4.2, 1.0);
  addTorch(group, 6, 4.2, 1.0);
  addBanner(group, -14.2, 4.4, -0.95, 0x1d4ed8, 2.1);
  addBanner(group, 14.2, 4.4, -0.95, 0x1d4ed8, 2.1);

  // Вылазные ворота на каждой стене (на южной — парадные, на остальных — боевые)
  const gateArch = new THREE.Mesh(
    new THREE.BoxGeometry(cfg.id === 'south' ? 5.6 : 4.0, cfg.id === 'south' ? 5.4 : 3.5, 2.75),
    stoneTrimMat
  );
  gateArch.position.set(0, cfg.id === 'south' ? 2.7 : 1.75, 0);
  gateArch.castShadow = true;
  group.add(gateArch);

  const gateDoor = new THREE.Mesh(
    new THREE.BoxGeometry(cfg.id === 'south' ? 3.4 : 2.5, cfg.id === 'south' ? 3.8 : 3.2, 2.98),
    new THREE.MeshStandardMaterial({ map: woodTex, color: 0x291a0d, roughness: 0.9 })
  );
  gateDoor.position.set(0, cfg.id === 'south' ? 1.9 : 1.6, 0);
  group.add(gateDoor);

  for (let gy = 0.8; gy <= 2.8; gy += 1.0) {
    const ironBar = new THREE.Mesh(
      new THREE.BoxGeometry(cfg.id === 'south' ? 3.46 : 2.56, 0.14, 3.04),
      new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.85 })
    );
    ironBar.position.set(0, gy, 0);
    gateDoor.add(ironBar);
  }


  const threatArrow = new THREE.Mesh(
    new THREE.ConeGeometry(0.95, 2.3, 4),
    new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xdc2626, emissiveIntensity: 0.75, roughness: 0.4 })
  );
  threatArrow.position.set(0, 2.4, -5.2);
  threatArrow.rotation.x = Math.PI / 2;
  threatArrow.visible = false;
  group.add(threatArrow);

  const selectOutline = new THREE.Mesh(
    new THREE.BoxGeometry(31.6, 0.25, 5.6),
    new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.45 })
  );
  selectOutline.position.set(0, 0.15, 0.8);
  selectOutline.visible = (cfg.id === state.selectedWallId);
  group.add(selectOutline);

  const ballistaGroup = new THREE.Group();
  ballistaGroup.position.set(0, 4.3, -0.2);
  ballistaGroup.visible = false;
  const bBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 0.8, 0.7, 8),
    new THREE.MeshStandardMaterial({ color: 0x3f2a18 })
  );
  ballistaGroup.add(bBase);
  const bStock = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.28, 2.2),
    new THREE.MeshStandardMaterial({ color: 0x78350f })
  );
  bStock.position.y = 0.45;
  ballistaGroup.add(bStock);
  const bArms = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 0.16, 0.22),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7 })
  );
  bArms.position.set(0, 0.5, -0.85);
  ballistaGroup.add(bArms);
  group.add(ballistaGroup);

  const localSlots = [
    ...[-13, -10.5, -8, -5.5, -3, -0.5, 2, 4.5, 7, 9.5, 12, 13.5].map(lx => new THREE.Vector3(lx, 3.8, 1.65)),
    ...[-11, -6.5, -2, 2.5, 7, 11.5].map(lx => new THREE.Vector3(lx, 0.05, 5.2))
  ];

  const spikesGroup = new THREE.Group();
  spikesGroup.visible = false;
  const stakeMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x78350f, roughness: 0.85 });
  for (let sx = -13.5; sx <= 13.5; sx += 1.5) {
    const stake = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.8, 5), stakeMat);
    stake.position.set(sx, 0.72, -3.5);
    stake.rotation.x = -0.62;
    stake.castShadow = true;
    spikesGroup.add(stake);
  }
  group.add(spikesGroup);

  const breachGroup = new THREE.Group();
  breachGroup.visible = false;
  const rubbleStoneMat = new THREE.MeshStandardMaterial({ map: stoneTex, color: 0x57534e, roughness: 0.95 });
  const rubbleWoodMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x3b2616, roughness: 0.92 });
  for (let r = 0; r < 10; r++) {
    const chunk = new THREE.Mesh(
      r % 2 === 0 ? new THREE.DodecahedronGeometry(0.65 + (r % 3) * 0.22, 0) : new THREE.BoxGeometry(1.5, 0.35, 0.45),
      r % 2 === 0 ? rubbleStoneMat : rubbleWoodMat
    );
    chunk.position.set((r - 4.5) * 1.4 + (Math.random() - 0.5) * 0.6, 0.35 + (r % 3) * 0.25, (Math.random() - 0.5) * 3.4);
    chunk.rotation.set(Math.random() * 2, Math.random() * 3, Math.random() * 2);
    chunk.castShadow = true;
    breachGroup.add(chunk);
  }
  for (let s = 0; s < 3; s++) {
    const smoke = new THREE.Mesh(
      new THREE.SphereGeometry(0.65 + s * 0.2, 7, 7),
      new THREE.MeshBasicMaterial({ color: 0x27272a, transparent: true, opacity: 0.48 })
    );
    smoke.position.set((s - 1) * 2.4, 1.4 + s * 0.7, 0);
    breachGroup.add(smoke);
    animatedProps.push({ type: 'smoke', mesh: smoke, baseY: 1.2, offset: s * 0.65 });
  }
  group.add(breachGroup);

  walls[cfg.id] = {
    ...cfg,
    group,
    gateDoor,
    gateOpenTimer: 0,
    sortieCooldown: 0,
    volleyCooldown: 0,
    spikesGroup,
    spikesHp: 0,
    spikesMaxHp: 450,
    breachGroup,
    isBreached: false,
    wallMesh,
    wallMat,
    selectOutline,
    threatArrow,
    ballistaGroup,
    hasBallista: false,
    ballistaCooldown: 0,
    level: 1,
    hp: 600,
    maxHp: 600,
    localSlots,
    occupants: new Array(18).fill(null)
  };
});

function createCityBuildings() {
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneTex, bumpScale: 0.08, color: 0x9ca3af, roughness: 0.9 });
  const timberMat = new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodTex, bumpScale: 0.05, color: 0x8a603c, roughness: 0.85 });
  const darkTimberMat = new THREE.MeshStandardMaterial({ color: 0x3b2616, roughness: 0.9 });
  const cobbleMat = new THREE.MeshStandardMaterial({ map: cobbleTex, bumpMap: cobbleTex, bumpScale: 0.05, color: 0x948b7e, roughness: 0.92 });
  const roofMat = new THREE.MeshStandardMaterial({ map: roofTex, bumpMap: roofTex, bumpScale: 0.04, roughness: 0.72 });
  const windowGlowMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });

  const pathNS = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.06, 30), cobbleMat);
  pathNS.position.set(0, 0.05, 0);
  pathNS.receiveShadow = true;
  scene.add(pathNS);

  const pathEW = new THREE.Mesh(new THREE.BoxGeometry(30, 0.06, 2.8), cobbleMat);
  pathEW.position.set(0, 0.05, 0);
  pathEW.receiveShadow = true;
  scene.add(pathEW);

  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 5.6, 0.07, 16), cobbleMat);
  plaza.position.set(0, 0.055, 0);
  plaza.receiveShadow = true;
  scene.add(plaza);

  const keepGroup = new THREE.Group();
  keepGroup.position.set(0, 0, 0);

  const keepBase = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.2, 7.2), stoneMat);
  keepBase.position.y = 1.1;
  keepBase.castShadow = true;
  keepBase.receiveShadow = true;
  keepGroup.add(keepBase);

  const porch = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.2, 1.8), darkTimberMat);
  porch.position.set(0, 0.6, 4.3);
  porch.castShadow = true;
  keepGroup.add(porch);
  const porchRoof = new THREE.Mesh(new THREE.ConeGeometry(2.3, 1.5, 4), new THREE.MeshStandardMaterial({ map: roofTex, color: 0x203a68 }));
  porchRoof.position.set(0, 3.1, 4.3);
  porchRoof.rotation.y = Math.PI / 4;
  porchRoof.castShadow = true;
  keepGroup.add(porchRoof);
  [-1.1, 1.1].forEach(px => {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.0, 6), timberMat);
    pillar.position.set(px, 1.8, 4.9);
    keepGroup.add(pillar);
  });

  const keepMid = new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.4, 6.4), timberMat);
  keepMid.position.y = 3.9;
  keepMid.castShadow = true;
  keepGroup.add(keepMid);

  const keepTop = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.4, 4.6), new THREE.MeshStandardMaterial({ map: woodTex, color: 0x69472c, roughness: 0.8 }));
  keepTop.position.y = 6.8;
  keepTop.castShadow = true;
  keepGroup.add(keepTop);

  [[-1.6, 4.1, 3.24], [1.6, 4.1, 3.24], [-1.6, 4.1, -3.24], [1.6, 4.1, -3.24],
   [3.24, 4.1, -1.6], [3.24, 4.1, 1.6], [-3.24, 4.1, -1.6], [-3.24, 4.1, 1.6]].forEach(([wx, wy, wz]) => {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.9, 0.1), windowGlowMat);
    win.position.set(wx, wy, wz);
    if (Math.abs(wx) > 3) win.rotation.y = Math.PI / 2;
    keepGroup.add(win);
  });

  const keepRoof = new THREE.Mesh(
    new THREE.ConeGeometry(4.4, 4.2, 4),
    new THREE.MeshStandardMaterial({ map: roofTex, color: 0x1e345c, roughness: 0.65 })
  );
  keepRoof.position.set(0, 10.1, 0);
  keepRoof.rotation.y = Math.PI / 4;
  keepRoof.castShadow = true;
  keepGroup.add(keepRoof);

  const spire = new THREE.Mesh(
    new THREE.SphereGeometry(0.55, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.85, roughness: 0.2 })
  );
  spire.position.y = 12.4;
  keepGroup.add(spire);

  addBanner(keepGroup, -2.4, 2.2, 4.2, 0xfacc15, 2.5);
  addBanner(keepGroup, 2.4, 2.2, 4.2, 0x1d4ed8, 2.5);
  addTorch(keepGroup, -1.5, 2.1, 3.7);
  addTorch(keepGroup, 1.5, 2.1, 3.7);
  scene.add(keepGroup);

  const smithy = new THREE.Group();
  smithy.position.set(-8.8, 0, -6.5);
  const smBase = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.5, 3.8), stoneMat);
  smBase.position.y = 1.25;
  smBase.castShadow = true;
  smithy.add(smBase);
  const smRoof = new THREE.Mesh(new THREE.ConeGeometry(3.5, 2.2, 4), roofMat);
  smRoof.position.y = 3.6;
  smRoof.rotation.y = Math.PI / 4;
  smRoof.castShadow = true;
  smithy.add(smRoof);
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.2, 0.7), stoneMat);
  chimney.position.set(-1.1, 3.8, -0.8);
  smithy.add(chimney);
  const hearth = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.85, 0.9), new THREE.MeshBasicMaterial({ color: 0xff5500 }));
  hearth.position.set(2.1, 0.65, 0);
  smithy.add(hearth);
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.6, 8), darkTimberMat);
  stump.position.set(2.8, 0.3, 1.1);
  smithy.add(stump);
  const anvil = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.9 }));
  anvil.position.set(2.8, 0.72, 1.1);
  smithy.add(anvil);
  for (let s = 0; s < 3; s++) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.28 + s * 0.1, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x9ca3af, transparent: true, opacity: 0.45 })
    );
    puff.position.set(-1.1, 5.1 + s * 0.65, -0.8);
    smithy.add(puff);
    animatedProps.push({ type: 'smoke', mesh: puff, baseY: 5.0, offset: s * 0.7 });
  }
  scene.add(smithy);

  const armory = new THREE.Group();
  armory.position.set(8.8, 0, -6.5);
  const arBase = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.8, 3.8), new THREE.MeshStandardMaterial({ map: woodTex, color: 0x2b4c78, roughness: 0.85 }));
  arBase.position.y = 1.4;
  arBase.castShadow = true;
  armory.add(arBase);
  const arRoof = new THREE.Mesh(new THREE.ConeGeometry(3.6, 2.2, 4), new THREE.MeshStandardMaterial({ map: roofTex, color: 0x475569, roughness: 0.75 }));
  arRoof.position.y = 3.9;
  arRoof.rotation.y = Math.PI / 4;
  arRoof.castShadow = true;
  armory.add(arRoof);
  [-1.1, 0, 1.1].forEach(sx => {
    const decShield = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.08, 12),
      new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.5 })
    );
    decShield.rotation.x = Math.PI / 2;
    decShield.position.set(sx, 1.7, 1.94);
    armory.add(decShield);
  });
  addTorch(armory, -1.8, 1.8, 1.95);
  scene.add(armory);

  const eco = new THREE.Group();
  eco.position.set(-8.8, 0, 6.5);
  [[-1.8, -1.4], [1.8, -1.4], [-1.8, 1.4], [1.8, 1.4]].forEach(([px, pz]) => {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 2.6, 6), darkTimberMat);
    p.position.set(px, 1.3, pz);
    p.castShadow = true;
    eco.add(p);
  });
  const shedRoof = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.25, 3.6), timberMat);
  shedRoof.position.y = 2.7;
  shedRoof.rotation.z = 0.15;
  shedRoof.castShadow = true;
  eco.add(shedRoof);
  for (let l = 0; l < 3; l++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 2.6, 8), new THREE.MeshStandardMaterial({ map: woodTex, color: 0x78350f }));
    log.rotation.z = Math.PI / 2;
    log.position.set(0, 0.24 + (l === 2 ? 0.38 : 0), l === 2 ? -0.4 : (l === 0 ? -0.65 : -0.15));
    eco.add(log);
  }
  const stBlock1 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.85, 1.0), stoneMat);
  stBlock1.position.set(0.7, 0.42, 0.85);
  eco.add(stBlock1);
  const stBlock2 = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.7, 0.8), stoneMat);
  stBlock2.position.set(-0.7, 0.35, 0.9);
  eco.add(stBlock2);
  scene.add(eco);

  const med = new THREE.Group();
  med.position.set(8.8, 0, 6.5);
  const medBase = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.4, 3.4), new THREE.MeshStandardMaterial({ map: woodTex, color: 0x166534, roughness: 0.85 }));
  medBase.position.y = 1.2;
  medBase.castShadow = true;
  med.add(medBase);
  const medRoof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 2.0, 4), roofMat);
  medRoof.position.y = 3.4;
  medRoof.rotation.y = Math.PI / 4;
  medRoof.castShadow = true;
  med.add(medRoof);
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 1.2), darkTimberMat);
  bed.position.set(0, 0.12, -2.5);
  med.add(bed);
  const herbs = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.25, 0.9), new THREE.MeshStandardMaterial({ color: 0x4ade80 }));
  herbs.position.set(0, 0.28, -2.5);
  med.add(herbs);
  addTorch(med, 1.5, 1.6, -1.75);
  scene.add(med);

  const well = new THREE.Group();
  well.position.set(5.5, 0, 5.5);
  const wellRing = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, 0.8, 12), stoneMat);
  wellRing.position.y = 0.4;
  wellRing.castShadow = true;
  well.add(wellRing);
  [-0.75, 0.75].forEach(wx => {
    const wp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.8, 6), darkTimberMat);
    wp.position.set(wx, 1.3, 0);
    well.add(wp);
  });
  const wellRoof = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.9, 4), timberMat);
  wellRoof.position.y = 2.55;
  wellRoof.rotation.y = Math.PI / 4;
  wellRoof.castShadow = true;
  well.add(wellRoof);
  scene.add(well);

  const cart = new THREE.Group();
  cart.position.set(-4.8, 0, 10.5);
  cart.rotation.y = 0.4;
  const cartBed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.3), timberMat);
  cartBed.position.y = 0.65;
  cartBed.castShadow = true;
  cart.add(cartBed);
  [[-0.7, 0.7], [0.7, 0.7], [-0.7, -0.7], [0.7, -0.7]].forEach(([wx, wz]) => {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.12, 12), darkTimberMat);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(wx, 0.4, wz);
    cart.add(wheel);
  });
  scene.add(cart);

  [[-13.5, -13.5], [13.5, -13.5], [13.5, 13.5]].forEach(([tx, tz]) => {
    const tree = new THREE.Group();
    tree.position.set(tx, 0, tz);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.8, 6), darkTimberMat);
    trunk.position.y = 0.9;
    trunk.castShadow = true;
    tree.add(trunk);
    const crown1 = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.4, 7), new THREE.MeshStandardMaterial({ color: 0x166534 }));
    crown1.position.y = 2.5;
    crown1.castShadow = true;
    tree.add(crown1);
    const crown2 = new THREE.Mesh(new THREE.ConeGeometry(1.0, 2.0, 7), new THREE.MeshStandardMaterial({ color: 0x15803d }));
    crown2.position.y = 3.7;
    crown2.castShadow = true;
    tree.add(crown2);
    scene.add(tree);
  });
}

function createHordeHorizon() {
  const yurtWallMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x5b4634, roughness: 0.9 });
  const yurtRoofMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.85 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x3b2616, roughness: 0.9 });
  const crimsonBannerMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.7 });

  const campCount = 28;
  for (let i = 0; i < campCount; i++) {
    const ang = (i / campCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
    const r = 82 + (i % 3) * 12 + Math.random() * 8;
    const cx = Math.cos(ang) * r;
    const cz = Math.sin(ang) * r;

    const yurt = new THREE.Group();
    yurt.position.set(cx, 0, cz);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.5, 1.8, 10), yurtWallMat);
    wall.position.y = 0.9;
    yurt.add(wall);
    const dome = new THREE.Mesh(new THREE.ConeGeometry(2.65, 1.6, 10), yurtRoofMat);
    dome.position.y = 2.6;
    yurt.add(dome);
    scene.add(yurt);

    if (i % 2 === 0) {
      const fx = cx - Math.cos(ang) * 4.5;
      const fz = cz - Math.sin(ang) * 4.5;
      const fire = new THREE.Mesh(
        new THREE.ConeGeometry(0.65, 1.5, 6),
        new THREE.MeshBasicMaterial({ color: 0xff6600 })
      );
      fire.position.set(fx, 0.75, fz);
      scene.add(fire);
      animatedProps.push({ type: 'flame', mesh: fire, baseScale: 1, phase: i * 1.3 });

      const smoke = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 7, 7),
        new THREE.MeshBasicMaterial({ color: 0x52525b, transparent: true, opacity: 0.35 })
      );
      smoke.position.set(fx, 2.2, fz);
      scene.add(smoke);
      animatedProps.push({ type: 'smoke', mesh: smoke, baseY: 2.0, offset: i * 0.4 });
    }

    if (i % 3 === 0) {
      addBanner(scene, cx + 2.5, 0, cz + 2.5, 0x991b1b, 4.4);
    }

    if (i % 5 === 0) {
      const treb = new THREE.Group();
      const tr = 74;
      treb.position.set(Math.cos(ang) * tr, 0, Math.sin(ang) * tr);
      treb.lookAt(0, 0, 0);
      const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.4, 4.8), darkWoodMat);
      base.position.y = 0.2;
      treb.add(base);
      const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.2, 0.45), darkWoodMat);
      frameL.position.set(-1.1, 2.6, 0);
      frameL.rotation.z = -0.22;
      treb.add(frameL);
      const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.2, 0.45), darkWoodMat);
      frameR.position.set(1.1, 2.6, 0);
      frameR.rotation.z = 0.22;
      treb.add(frameR);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, 7.2), darkWoodMat);
      arm.position.set(0, 4.6, -0.5);
      arm.rotation.x = 0.38;
      treb.add(arm);
      scene.add(treb);
    }
  }

  const warriorCount = 420;
  const bodyGeo = new THREE.CylinderGeometry(0.18, 0.24, 1.55, 6);
  const bodyMat = new THREE.MeshStandardMaterial({ map: orcArmorTex, bumpMap: orcArmorTex, bumpScale: 0.05, roughness: 0.72, metalness: 0.35 });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, warriorCount);

  const helmGeo = new THREE.ConeGeometry(0.25, 0.54, 7);
  const helmMat = new THREE.MeshStandardMaterial({ map: orcArmorTex, color: 0x52525b, metalness: 0.65, roughness: 0.35 });
  const helms = new THREE.InstancedMesh(helmGeo, helmMat, warriorCount);

  const spearGeo = new THREE.CylinderGeometry(0.035, 0.035, 3.4, 5);
  const spearMat = new THREE.MeshStandardMaterial({ color: 0x3f2a18 });
  const spears = new THREE.InstancedMesh(spearGeo, spearMat, warriorCount);

  const shieldGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.09, 8);
  const hordeInstShieldMat = new THREE.MeshStandardMaterial({ map: hordeShieldTex, roughness: 0.65, metalness: 0.3 });
  const shields = new THREE.InstancedMesh(shieldGeo, hordeInstShieldMat, warriorCount);

  // Пылающие факелы в строю Орды (эффект армии Урук-хаев в ночи)
  const hordeTorchCount = 70;
  const hTorchGeo = new THREE.ConeGeometry(0.16, 0.45, 5);
  const hTorchMat = new THREE.MeshBasicMaterial({ color: 0xff7700 });
  const hTorches = new THREE.InstancedMesh(hTorchGeo, hTorchMat, hordeTorchCount);

  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  for (let i = 0; i < warriorCount; i++) {
    const ring = i % 3;
    const ang = (i / warriorCount) * Math.PI * 2 + (ring * 0.04) + (Math.random() - 0.5) * 0.03;
    const dist = 66 + ring * 5.2 + (Math.random() - 0.5) * 2.2;
    const wx = Math.cos(ang) * dist;
    const wz = Math.sin(ang) * dist;
    const faceYaw = Math.atan2(-wx, -wz);
    const fx = Math.sin(faceYaw);
    const fz = Math.cos(faceYaw);
    const rx = Math.cos(faceYaw);
    const rz = -Math.sin(faceYaw);
    const hScale = 0.92 + Math.random() * 0.16;

    dummy.position.set(wx, 0.78 * hScale, wz);
    dummy.rotation.set(0, faceYaw, 0);
    dummy.scale.set(1, hScale, 1);
    dummy.updateMatrix();
    bodies.setMatrixAt(i, dummy.matrix);

    dummy.position.set(wx, 1.82 * hScale, wz);
    dummy.rotation.set(0, faceYaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    helms.setMatrixAt(i, dummy.matrix);

    dummy.position.set(wx + rx * 0.34 + fx * 0.12, 1.5, wz + rz * 0.34 + fz * 0.12);
    dummy.rotation.set(0.1, faceYaw, 0);
    dummy.updateMatrix();
    spears.setMatrixAt(i, dummy.matrix);

    dummy.position.set(wx - rx * 0.28 + fx * 0.24, 1.05, wz - rz * 0.28 + fz * 0.24);
    dummy.rotation.set(Math.PI / 2, faceYaw, 0);
    dummy.updateMatrix();
    shields.setMatrixAt(i, dummy.matrix);
  }
  for (let t = 0; t < hordeTorchCount; t++) {
    const ang = (t / hordeTorchCount) * Math.PI * 2 + 0.02;
    const dist = 67 + (t % 3) * 5.2;
    dummy.position.set(Math.cos(ang) * dist, 2.75, Math.sin(ang) * dist);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    hTorches.setMatrixAt(t, dummy.matrix);
  }
  bodies.instanceMatrix.needsUpdate = true;
  helms.instanceMatrix.needsUpdate = true;
  spears.instanceMatrix.needsUpdate = true;
  shields.instanceMatrix.needsUpdate = true;
  hTorches.instanceMatrix.needsUpdate = true;
  scene.add(bodies);
  scene.add(helms);
  scene.add(spears);
  scene.add(shields);
  scene.add(hTorches);
}

function createEnvironmentDetails() {
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneTex, bumpScale: 0.08, color: 0x6b7280, roughness: 0.92 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x3b2616, roughness: 0.9 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.25 });

  // 1. Мощёная дорога от Южных ворот в степь (правильный тайлинг брусчатки)
  const roadTex = cobbleTex.clone();
  roadTex.needsUpdate = true;
  roadTex.repeat.set(2, 16);
  const southRoad = new THREE.Mesh(
    new THREE.PlaneGeometry(4.4, 56),
    new THREE.MeshStandardMaterial({ map: roadTex, color: 0x7d7468, roughness: 0.94 })
  );
  southRoad.rotation.x = -Math.PI / 2;
  southRoad.position.set(0, 0.035, 47);
  southRoad.receiveShadow = true;
  scene.add(southRoad);

  // Живописное степное озеро с каменистым берегом за пределами вытоптанного кольца
  const lakeGroup = new THREE.Group();
  lakeGroup.position.set(-54, 0.04, 40);
  const shore = new THREE.Mesh(
    new THREE.CircleGeometry(14.8, 28),
    new THREE.MeshStandardMaterial({ map: dirtTex, color: 0x6b6052, roughness: 0.95 })
  );
  shore.rotation.x = -Math.PI / 2;
  shore.scale.set(1.25, 0.82, 1);
  lakeGroup.add(shore);

  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(12.8, 28),
    new THREE.MeshStandardMaterial({ map: waterTex, bumpMap: waterTex, bumpScale: 0.03, color: 0x20526b, roughness: 0.12, metalness: 0.35 })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.scale.set(1.22, 0.78, 1);
  lake.position.y = 0.02;
  lake.receiveShadow = true;
  lakeGroup.add(lake);

  // Валуны и камыши по кромке берега
  for (let b = 0; b < 14; b++) {
    const ba = (b / 14) * Math.PI * 2;
    const bx = Math.cos(ba) * 15.2;
    const bz = Math.sin(ba) * 10.2;
    const bRock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.65 + (b % 3) * 0.25, 0), stoneMat);
    bRock.position.set(bx, 0.2, bz);
    bRock.scale.set(1.3, 0.65, 1.0);
    lakeGroup.add(bRock);
  }
  scene.add(lakeGroup);

  // Жаровни вдоль главной площади двора
  [[-3.6, 5.2], [3.6, 5.2], [-3.6, -4.6], [3.6, -4.6]].forEach(([bx, bz]) => {
    const brazier = new THREE.Group();
    brazier.position.set(bx, 0, bz);
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 1.05, 8), stoneMat);
    stand.position.y = 0.52;
    stand.castShadow = true;
    brazier.add(stand);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.25, 0.35, 8), new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.7 }));
    bowl.position.y = 1.15;
    brazier.add(bowl);
    const fire = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.65, 6), new THREE.MeshBasicMaterial({ color: 0xff7700 }));
    fire.position.y = 1.55;
    brazier.add(fire);
    animatedProps.push({ type: 'flame', mesh: fire, baseScale: 1, phase: bx + bz });
    scene.add(brazier);
  });

  // Стойка с мечами у Бронной
  const rack = new THREE.Group();
  rack.position.set(6.2, 0, -4.4);
  [-0.7, 0.7].forEach(rx => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.3, 0.1), darkWoodMat);
    post.position.set(rx, 0.65, 0);
    rack.add(post);
  });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.1), darkWoodMat);
  bar.position.y = 1.15;
  rack.add(bar);
  [-0.4, 0, 0.4].forEach(sx => {
    const sw = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.0, 0.12), ironMat);
    sw.position.set(sx, 0.65, 0.08);
    rack.add(sw);
  });
  scene.add(rack);

  // Стог сена у Промыслов
  const hay = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6),
    new THREE.MeshStandardMaterial({ color: 0xca8a04, roughness: 0.95 })
  );
  hay.position.set(-12.8, 0, 6.8);
  hay.castShadow = true;
  scene.add(hay);

  const dummy = new THREE.Object3D();

  // 2. Разнообразный хвойный лес (3-ярусные ели с учётом рельефа)
  const pineCount = 135;
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.34, 2.8, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkTex, bumpScale: 0.06, color: 0x6b4c35, roughness: 0.94 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, pineCount);
  const c1 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.85, 3.6, 8), new THREE.MeshStandardMaterial({ map: foliageTex, bumpMap: foliageTex, bumpScale: 0.04, color: 0x2d5434, roughness: 0.92 }), pineCount);
  const c2 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.4, 3.1, 8), new THREE.MeshStandardMaterial({ map: foliageTex, bumpMap: foliageTex, bumpScale: 0.04, color: 0x355e38, roughness: 0.9 }), pineCount);
  const c3 = new THREE.InstancedMesh(new THREE.ConeGeometry(0.95, 2.5, 8), new THREE.MeshStandardMaterial({ map: foliageTex, bumpMap: foliageTex, bumpScale: 0.04, color: 0x3d693e, roughness: 0.88 }), pineCount);

  let placed = 0;
  for (let i = 0; i < 420 && placed < pineCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 46 + Math.random() * 68;
    const tx = Math.cos(ang) * dist;
    const tz = Math.sin(ang) * dist;
    if (Math.abs(tx) < 11 || Math.abs(tz) < 11) continue;
    if (Math.hypot(tx + 54, tz - 40) < 18) continue; // Не ставим в озеро
    const ty = getTerrainHeight(tx, tz);
    const sc = 0.85 + Math.random() * 0.75;
    const tiltX = (Math.random() - 0.5) * 0.08;
    const tiltZ = (Math.random() - 0.5) * 0.08;

    dummy.position.set(tx, ty + 1.35 * sc, tz);
    dummy.rotation.set(tiltX, Math.random() * 6.28, tiltZ);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);

    dummy.position.set(tx, ty + 3.4 * sc, tz);
    dummy.updateMatrix();
    c1.setMatrixAt(placed, dummy.matrix);

    dummy.position.set(tx, ty + 5.1 * sc, tz);
    dummy.updateMatrix();
    c2.setMatrixAt(placed, dummy.matrix);

    dummy.position.set(tx, ty + 6.5 * sc, tz);
    dummy.updateMatrix();
    c3.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  [trunks, c1, c2, c3].forEach(m => { m.count = placed; m.instanceMatrix.needsUpdate = true; m.castShadow = true; scene.add(m); });

  // 3. Лиственные деревья (раскидистые дубы/берёзы)
  const oakCount = 55;
  const oakTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.24, 0.38, 2.6, 7), trunkMat, oakCount);
  const oakCrowns = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(2.1, 1), new THREE.MeshStandardMaterial({ map: foliageTex, bumpMap: foliageTex, bumpScale: 0.05, color: 0x456330, roughness: 0.92 }), oakCount);
  let oakPlaced = 0;
  for (let i = 0; i < 200 && oakPlaced < oakCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 42 + Math.random() * 56;
    const ox = Math.cos(ang) * dist;
    const oz = Math.sin(ang) * dist;
    if (Math.abs(ox) < 10 || Math.abs(oz) < 10) continue;
    if (Math.hypot(ox + 54, oz - 40) < 18) continue;
    const oy = getTerrainHeight(ox, oz);
    const sc = 0.8 + Math.random() * 0.65;
    dummy.position.set(ox, oy + 1.2 * sc, oz);
    dummy.rotation.set(0, Math.random() * 6.28, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    oakTrunks.setMatrixAt(oakPlaced, dummy.matrix);

    dummy.position.set(ox, oy + 3.6 * sc, oz);
    dummy.scale.set(sc * 1.15, sc * 0.88, sc * 1.15);
    dummy.updateMatrix();
    oakCrowns.setMatrixAt(oakPlaced, dummy.matrix);
    oakPlaced++;
  }
  oakTrunks.count = oakPlaced; oakCrowns.count = oakPlaced;
  oakTrunks.instanceMatrix.needsUpdate = true; oakCrowns.instanceMatrix.needsUpdate = true;
  oakTrunks.castShadow = true; oakCrowns.castShadow = true;
  scene.add(oakTrunks); scene.add(oakCrowns);

  // 4. Кустарники и пучки степной травы
  const bushCount = 130;
  const bushes = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.75, 1), new THREE.MeshStandardMaterial({ map: foliageTex, bumpMap: foliageTex, bumpScale: 0.04, color: 0x2f522d, roughness: 0.92 }), bushCount);
  for (let i = 0; i < bushCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 48 + Math.random() * 52;
    const bx = Math.cos(ang) * dist;
    const bz = Math.sin(ang) * dist;
    const by = getTerrainHeight(bx, bz);
    const sc = 0.6 + Math.random() * 0.9;
    dummy.position.set(bx, by + 0.35 * sc, bz);
    dummy.rotation.set(0, Math.random() * 6.28, 0);
    dummy.scale.set(sc * 1.2, sc * 0.75, sc);
    dummy.updateMatrix();
    bushes.setMatrixAt(i, dummy.matrix);
  }
  bushes.instanceMatrix.needsUpdate = true;
  bushes.castShadow = true;
  scene.add(bushes);

  // 5. Валуны и скальные обломки в степи и на склонах
  const rockCount = 95;
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.85, 1), stoneMat, rockCount);
  for (let i = 0; i < rockCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 26 + Math.random() * 72;
    const rx = Math.cos(ang) * dist;
    const rz = Math.sin(ang) * dist;
    const ry = getTerrainHeight(rx, rz);
    const sc = 0.5 + Math.random() * 1.35;
    dummy.position.set(rx, ry + 0.25 * sc, rz);
    dummy.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    dummy.scale.set(sc * 1.25, sc * 0.7, sc);
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
  }
  rocks.instanceMatrix.needsUpdate = true;
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  scene.add(rocks);

  // 5.5 Пучки степной травы и ковыля (320 шт.)
  const tuftCount = 320;
  const tuftGeo = new THREE.ConeGeometry(0.14, 0.72, 4);
  const tuftMat = new THREE.MeshStandardMaterial({ color: 0x4d6b38, roughness: 0.95 });
  const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);
  for (let i = 0; i < tuftCount; i++) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 34 + Math.random() * 64;
    const gx = Math.cos(ang) * dist;
    const gz = Math.sin(ang) * dist;
    if (Math.hypot(gx + 54, gz - 40) < 16) continue;
    const gy = getTerrainHeight(gx, gz);
    const sc = 0.7 + Math.random() * 0.9;
    dummy.position.set(gx, gy + 0.3 * sc, gz);
    dummy.rotation.set((Math.random() - 0.5) * 0.25, Math.random() * 6.28, (Math.random() - 0.5) * 0.25);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    tufts.setMatrixAt(i, dummy.matrix);
  }
  tufts.instanceMatrix.needsUpdate = true;
  scene.add(tufts);

  // 6. Облака высоко в небе
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.38, roughness: 1 });
  for (let c = 0; c < 14; c++) {
    const cg = new THREE.Group();
    const ang = (c / 14) * Math.PI * 2 + Math.random() * 0.3;
    const dist = 70 + Math.random() * 65;
    cg.position.set(Math.cos(ang) * dist, 58 + Math.random() * 20, Math.sin(ang) * dist);
    for (let p = 0; p < 3; p++) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(6 + Math.random() * 4, 1), cloudMat);
      puff.position.set((p - 1) * 7, Math.random() * 1.5, (Math.random() - 0.5) * 4);
      puff.scale.set(1.6, 0.45, 1.1);
      cg.add(puff);
    }
    scene.add(cg);
  }
}

createCityBuildings();
createHordeHorizon();
createEnvironmentDetails();


// =========================================================================
// 3D-МОДЕЛИ ЮНИТОВ, КОЛЛИЗИИ, НАВИГАЦИЯ ПО ПАНДУСАМ И АНИМАЦИЯ
// =========================================================================
const blackBodyMat = new THREE.MeshStandardMaterial({
  color: 0x09090b,
  roughness: 0.45,
  metalness: 0.1
});

function createStickmanModel(isAlly, unitClass, armorLvl = 1, weaponLvl = 1, ownerSide = null) {
  const root = new THREE.Group();
  const scale = unitClass === 'warchief' ? 1.45 : (unitClass === 'voivode' ? 1.2 : (unitClass === 'shield' ? 1.07 : 1.0));
  root.scale.setScalar(scale);

  const factionHex = (isAlly && ownerSide && SIDE_COLORS[ownerSide]) ? SIDE_COLORS[ownerSide].hex : (isAlly ? (unitClass === 'voivode' ? 0xfacc15 : 0x2563eb) : 0xdc2626);
  const baseRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.55, 0.06, 16),
    new THREE.MeshBasicMaterial({
      color: factionHex,
      transparent: true,
      opacity: 0.65
    })
  );
  baseRing.position.y = 0.03;
  root.add(baseRing);

  let selectRing = null;
  if (isAlly) {
    selectRing = new THREE.Mesh(
      new THREE.RingGeometry(0.66, 0.85, 24),
      new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.95 })
    );
    selectRing.rotation.x = -Math.PI / 2;
    selectRing.position.y = 0.06;
    selectRing.visible = false;
    root.add(selectRing);
  }

  const skinMat = isAlly
    ? blackBodyMat
    : new THREE.MeshStandardMaterial({ color: unitClass === 'shaman' ? 0x1f2937 : 0x1c1917, roughness: 0.6 });

  const legGeo = new THREE.CylinderGeometry(0.095, 0.08, 0.86, 8);
  const greaveMat = new THREE.MeshStandardMaterial({
    map: isAlly ? allyArmorTex : orcArmorTex,
    color: isAlly ? 0x94a3b8 : 0x3f3f46,
    metalness: 0.65,
    roughness: 0.35
  });
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.16, 0.85, 0);
  const leftLegMesh = new THREE.Mesh(legGeo, greaveMat);
  leftLegMesh.position.y = -0.42;
  leftLegMesh.castShadow = true;
  leftLeg.add(leftLegMesh);
  root.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.16, 0.85, 0);
  const rightLegMesh = new THREE.Mesh(legGeo, greaveMat);
  rightLegMesh.position.y = -0.42;
  rightLegMesh.castShadow = true;
  rightLeg.add(rightLegMesh);
  root.add(rightLeg);

  // Торс с текстурированной кирасой / кольчугой и поясом
  const armorMat = new THREE.MeshStandardMaterial({
    map: isAlly ? allyArmorTex : orcArmorTex,
    bumpMap: isAlly ? allyArmorTex : orcArmorTex,
    bumpScale: 0.05,
    color: isAlly
      ? (unitClass === 'voivode' ? 0xfbbf24 : (armorLvl >= 3 ? 0xe2e8f0 : 0x94a3b8))
      : (unitClass === 'shaman' ? 0x581c87 : 0x52525b),
    metalness: isAlly ? 0.72 : 0.55,
    roughness: isAlly ? 0.3 : 0.48
  });

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.16, 0.96, 10), armorMat);
  torso.position.y = 1.25;
  torso.castShadow = true;
  root.add(torso);

  // Наплечники (как у рыцарей Гондора и Урук-хаев)
  [-0.25, 0.25].forEach(sx => {
    const pauldron = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65),
      armorMat
    );
    pauldron.position.set(sx, 0.36, 0);
    torso.add(pauldron);
  });

  // Кожаный пояс с пряжкой
  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.175, 0.175, 0.11, 10),
    new THREE.MeshStandardMaterial({ color: 0x3b2616, roughness: 0.8 })
  );
  belt.position.y = -0.34;
  torso.add(belt);

  // Плащ (или колчан лучника)
  const cloakColor = isAlly
    ? (ownerSide && SIDE_COLORS[ownerSide] ? SIDE_COLORS[ownerSide].hex : (unitClass === 'voivode' ? 0xd97706 : 0x1e3a8a))
    : (unitClass === 'shaman' ? 0x6b21a8 : 0x7f1d1d);
  const cloak = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.86, 0.07),
    new THREE.MeshStandardMaterial({ color: cloakColor, roughness: 0.75 })
  );
  cloak.position.set(0, 1.24, 0.19);
  cloak.castShadow = true;
  root.add(cloak);

  if (unitClass === 'archer') {
    const quiver = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.05, 0.55, 8),
      new THREE.MeshStandardMaterial({ color: 0x5c3c22 })
    );
    quiver.position.set(-0.12, 1.42, 0.22);
    quiver.rotation.z = -0.35;
    root.add(quiver);
  }

  // Голова и светящиеся глаза (эффектно в ночной осаде)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 14), skinMat);
  head.position.y = 1.98;
  head.castShadow = true;
  root.add(head);

  const eyeMat = new THREE.MeshBasicMaterial({ color: isAlly ? 0xfef08a : 0xff3300 });
  [-0.08, 0.08].forEach(ex => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), eyeMat);
    eye.position.set(ex, 1.99, -0.22);
    root.add(eye);
  });

  // Шлем (Гондор/Русь vs Урук-хай/Мордор)
  const helmetGroup = new THREE.Group();
  helmetGroup.position.copy(head.position);
  if (isAlly) {
    const helmColor = unitClass === 'voivode' ? 0xfacc15 : (armorLvl === 1 ? 0x94a3b8 : (armorLvl === 2 ? 0xe2e8f0 : 0xfbbf24));
    const helmMat = new THREE.MeshStandardMaterial({ map: allyArmorTex, color: helmColor, metalness: 0.82, roughness: 0.22 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.275, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), helmMat);
    helmetGroup.add(dome);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.38, 0.05, 14), helmMat);
    brim.position.y = 0.02;
    helmetGroup.add(brim);
    // Крылья на шлеме у Воеводы или на 3 ур. брони
    if (armorLvl >= 3 || unitClass === 'voivode') {
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 8), helmMat);
      spire.position.y = 0.38;
      helmetGroup.add(spire);
      [-0.28, 0.28].forEach(wx => {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.14), new THREE.MeshStandardMaterial({ color: 0xfef08a, metalness: 0.6 }));
        wing.position.set(wx, 0.18, 0.04);
        wing.rotation.z = wx < 0 ? 0.35 : -0.35;
        helmetGroup.add(wing);
      });
    }
  } else {
    const enemyHelmMat = new THREE.MeshStandardMaterial({
      map: orcArmorTex,
      color: unitClass === 'shaman' ? 0x7e22ce : 0x52525b,
      metalness: 0.72,
      roughness: 0.35
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.29, 0.5, 8), enemyHelmMat);
    cone.position.y = 0.18;
    helmetGroup.add(cone);
    // Угловатый нащёчник и гребень Урук-хая
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, 0.42), enemyHelmMat);
    crest.position.set(0, 0.28, 0.02);
    helmetGroup.add(crest);
    if (unitClass === 'shield' || unitClass === 'shaman' || unitClass === 'warchief') {
      [-0.22, 0.22].forEach(hx => {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.26, 6), new THREE.MeshStandardMaterial({ color: 0xd6d3d1 }));
        horn.position.set(hx, 0.24, 0);
        horn.rotation.z = hx < 0 ? 0.55 : -0.55;
        helmetGroup.add(horn);
      });
    }
  }
  root.add(helmetGroup);

  // Правая рука + Оружие
  const rightArm = new THREE.Group();
  rightArm.position.set(0.28, 1.62, 0);
  const rArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.75, 8), greaveMat);
  rArmMesh.position.set(0, -0.32, -0.15);
  rArmMesh.rotation.x = Math.PI / 3;
  rightArm.add(rArmMesh);

  const weaponColor = isAlly
    ? (weaponLvl >= 3 ? 0xff6b00 : (weaponLvl === 2 ? 0x38bdf8 : 0xe2e8f0))
    : 0x71717a;
  const weaponMat = new THREE.MeshStandardMaterial({
    color: weaponColor,
    metalness: 0.85,
    roughness: 0.22,
    emissive: (isAlly && weaponLvl >= 3) ? 0xff4500 : 0x000000,
    emissiveIntensity: 0.65
  });

  if (unitClass === 'archer') {
    const bowArc = new THREE.Mesh(
      new THREE.TorusGeometry(0.5, 0.035, 6, 16, Math.PI),
      new THREE.MeshStandardMaterial({ color: isAlly ? 0x78350f : 0x27272a, roughness: 0.6 })
    );
    bowArc.position.set(0, -0.3, -0.55);
    bowArc.rotation.y = Math.PI / 2;
    bowArc.rotation.z = -Math.PI / 2;
    rightArm.add(bowArc);
  } else if (unitClass === 'voivode') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.4, 6), new THREE.MeshStandardMaterial({ color: 0x78350f }));
    shaft.position.set(0, 0.1, -0.55);
    shaft.rotation.x = Math.PI / 4;
    rightArm.add(shaft);
    const axeHead = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.38), weaponMat);
    axeHead.position.set(0, 0.5, -0.9);
    axeHead.rotation.x = Math.PI / 4;
    rightArm.add(axeHead);
  } else if (unitClass === 'shaman') {
    const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 6), new THREE.MeshStandardMaterial({ color: 0x271412 }));
    staff.position.set(0, 0.1, -0.5);
    rightArm.add(staff);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), new THREE.MeshBasicMaterial({ color: 0xff2244 }));
    orb.position.set(0, 0.9, -0.5);
    rightArm.add(orb);
  } else if (unitClass === 'spearman') {
    const pike = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 2.05, 6), new THREE.MeshStandardMaterial({ color: 0x78350f }));
    pike.position.set(0, 0.25, -0.65);
    pike.rotation.x = Math.PI / 3.2;
    rightArm.add(pike);
    const spearTip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.34, 6), weaponMat);
    spearTip.position.set(0, 0.85, -1.35);
    spearTip.rotation.x = Math.PI / 3.2;
    rightArm.add(spearTip);
  } else if (unitClass === 'warchief') {
    const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.45, 6), new THREE.MeshStandardMaterial({ color: 0x271412 }));
    haft.position.set(0, 0.15, -0.6);
    haft.rotation.x = Math.PI / 4;
    rightArm.add(haft);
    const maceHead = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), new THREE.MeshStandardMaterial({ color: 0x991b1b, metalness: 0.85, emissive: 0xdc2626, emissiveIntensity: 0.7 }));
    maceHead.position.set(0, 0.65, -1.05);
    rightArm.add(maceHead);
  } else {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, isAlly ? 0.98 : 0.92, isAlly ? 0.13 : 0.19), weaponMat);
    blade.position.set(0, 0.05, -0.55);
    blade.rotation.x = Math.PI / 4;
    rightArm.add(blade);
  }
  root.add(rightArm);

  // Левая рука + Текстурированный щит (Гондор vs Мордор)
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.28, 1.62, 0);
  const lArmMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.7, 8), greaveMat);
  lArmMesh.position.set(0, -0.3, -0.15);
  lArmMesh.rotation.x = Math.PI / 3;
  leftArm.add(lArmMesh);

  if (unitClass === 'swordsman' || unitClass === 'spearman' || unitClass === 'shield' || unitClass === 'voivode' || unitClass === 'raider' || unitClass === 'warchief') {
    const shieldGroup = new THREE.Group();
    shieldGroup.position.set(-0.1, -0.32, -0.45);
    const shieldMat = new THREE.MeshStandardMaterial({
      map: isAlly ? allyShieldTex : hordeShieldTex,
      bumpMap: isAlly ? allyShieldTex : hordeShieldTex,
      bumpScale: 0.04,
      roughness: 0.55,
      metalness: 0.35
    });
    const shieldGeom = isAlly
      ? new THREE.CylinderGeometry(0.46, 0.46, 0.07, 16)
      : new THREE.BoxGeometry(0.76, 0.95, 0.08);
    const shieldBody = new THREE.Mesh(shieldGeom, shieldMat);
    if (isAlly) shieldBody.rotation.x = Math.PI / 2;
    shieldBody.castShadow = true;
    shieldGroup.add(shieldBody);

    const shieldBoss = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 10, 10),
      new THREE.MeshStandardMaterial({ color: isAlly ? 0xfacc15 : 0x52525b, metalness: 0.85, roughness: 0.2 })
    );
    shieldBoss.position.z = -0.05;
    shieldGroup.add(shieldBoss);
    leftArm.add(shieldGroup);
  }
  root.add(leftArm);

  if (unitClass === 'shaman' || unitClass === 'warchief') {
    const aura = new THREE.Mesh(
      new THREE.RingGeometry(5.6, 6.0, 32),
      new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.5 })
    );
    aura.rotation.x = -Math.PI / 2;
    aura.position.y = 0.08;
    root.add(aura);
  }

  if (unitClass === 'sapper') {
    const keg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.56, 10),
      new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.75 })
    );
    keg.position.set(0, 1.35, -0.45);
    keg.rotation.z = Math.PI / 2;
    keg.castShadow = true;
    root.add(keg);
    const fuse = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffaa00 })
    );
    fuse.position.set(0, 1.72, -0.45);
    root.add(fuse);
  } else if (unitClass === 'horsearcher') {
    const horse = new THREE.Group();
    const horseMat = new THREE.MeshStandardMaterial({ color: 0x2c1d12, roughness: 0.85 });
    const hBody = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.65, 1.65), horseMat);
    hBody.position.set(0, 0.92, 0.05);
    hBody.castShadow = true;
    horse.add(hBody);
    const hNeck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.65, 0.35), horseMat);
    hNeck.position.set(0, 1.35, -0.68);
    hNeck.rotation.x = 0.45;
    horse.add(hNeck);
    const hHead = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 0.52), horseMat);
    hHead.position.set(0, 1.56, -0.95);
    horse.add(hHead);
    [[-0.24, -0.58], [0.24, -0.58], [-0.24, 0.62], [0.24, 0.62]].forEach(([lx, lz]) => {
      const hLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.85, 6), horseMat);
      hLeg.position.set(lx, 0.42, lz);
      horse.add(hLeg);
    });
    root.add(horse);
    torso.position.y += 0.62;
    head.position.y += 0.62;
    helmetGroup.position.y += 0.62;
    cloak.position.y += 0.62;
    rightArm.position.y += 0.62;
    leftArm.position.y += 0.62;
    leftLeg.position.y += 0.4;
    rightLeg.position.y += 0.4;
  }

  return { root, torso, leftLeg, rightLeg, rightArm, leftArm, cloak, helmetGroup, head, baseRing, selectRing };
}

function createRamModel() {
  // Осадный таран в стиле Гронда из «Властелина Колец»
  const group = new THREE.Group();
  const charredWoodMat = new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodTex, bumpScale: 0.07, color: 0x2c1b10, roughness: 0.88 });
  const darkIronMat = new THREE.MeshStandardMaterial({ map: orcArmorTex, color: 0x3f3f46, metalness: 0.82, roughness: 0.35 });

  const roof = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.95, 4.6, 6, 1, false, 0, Math.PI),
    charredWoodMat
  );
  roof.rotation.z = Math.PI / 2;
  roof.rotation.y = Math.PI / 2;
  roof.position.y = 1.25;
  roof.castShadow = true;
  group.add(roof);

  // Железные рёбра жёсткости на крыше
  [-1.4, 0, 1.4].forEach(rz => {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(1.78, 0.08, 6, 12, Math.PI), darkIronMat);
    rib.position.set(0, 1.25, rz);
    rib.rotation.y = Math.PI / 2;
    group.add(rib);
  });

  // Колёса тарана
  [[-1.65, -1.5], [1.65, -1.5], [-1.65, 1.5], [1.65, 1.5]].forEach(([wx, wz]) => {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.25, 12), darkIronMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, 0.55, wz);
    group.add(wheel);
  });

  const log = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.4, 5.5, 10),
    charredWoodMat
  );
  log.rotation.x = Math.PI / 2;
  log.position.set(0, 1.15, 0.5);
  group.add(log);

  // Раскалённая железная голова волка-тарана
  const ramHead = new THREE.Mesh(
    new THREE.ConeGeometry(0.52, 1.05, 8),
    new THREE.MeshStandardMaterial({ color: 0x27272a, metalness: 0.9, roughness: 0.25, emissive: 0xdc2626, emissiveIntensity: 0.95 })
  );
  ramHead.rotation.x = Math.PI / 2;
  ramHead.position.set(0, 1.15, 3.5);
  group.add(ramHead);

  return { root: group, log, ramHead };
}

function createSiegeTowerModel() {
  const group = new THREE.Group();
  const darkWood = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x3b2616, roughness: 0.88 });
  const ironMat = new THREE.MeshStandardMaterial({ map: orcArmorTex, color: 0x3f3f46, metalness: 0.78, roughness: 0.38 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 4.9, 2.8), darkWood);
  body.position.y = 2.75;
  body.castShadow = true;
  group.add(body);

  const frontShield = new THREE.Mesh(new THREE.BoxGeometry(3.0, 4.9, 0.25), ironMat);
  frontShield.position.set(0, 2.75, 1.45);
  group.add(frontShield);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.2, 2.0), darkWood);
  bridge.position.set(0, 4.4, 1.5);
  bridge.rotation.x = -0.3;
  group.add(bridge);

  [[-1.3, -1.1], [1.3, -1.1], [-1.3, 1.1], [1.3, 1.1]].forEach(([wx, wz]) => {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.28, 12), ironMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, 0.55, wz);
    group.add(wheel);
  });
  return { root: group };
}

function createLadderMesh() {
  const g = new THREE.Group();
  const railMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0x451a03, roughness: 0.85 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.8 });
  const leftRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.9, 0.16), railMat);
  leftRail.position.set(-0.42, 2.3, 0);
  g.add(leftRail);
  const rightRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.9, 0.16), railMat);
  rightRail.position.set(0.42, 2.3, 0);
  g.add(rightRail);
  // Железные осадные крюки наверху лестницы
  [-0.42, 0.42].forEach(hx => {
    const hook = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, 0.42), ironMat);
    hook.position.set(hx, 4.75, -0.18);
    g.add(hook);
  });
  for (let y = 0.4; y <= 4.4; y += 0.55) {
    const rung = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.08, 0.1), railMat);
    rung.position.set(0, y, 0);
    g.add(rung);
  }
  return g;
}

const moveMarker = new THREE.Mesh(
  new THREE.RingGeometry(0.55, 0.85, 20),
  new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
);
moveMarker.rotation.x = -Math.PI / 2;
moveMarker.visible = false;
scene.add(moveMarker);
let moveMarkerTimer = 0;

const defenders = [];
const enemies = [];
const ladders = [];
const arrows = [];
const flyingHelmets = [];
const hitSparks = [];
const fallingCorpses = [];
let drumBeatTimer = 0.4;
let drumBeatIndex = 0;
const markersContainer = document.getElementById('overlay-markers');
let nextEntityId = 1;

// Точные коллайдеры построек (с зазорами для свободного прохода, без перекрытия с пандусами)
const BUILDING_COLLIDERS = [
  { minX: -3.65, maxX: 3.65, minZ: -3.65, maxZ: 3.65 },   // Терем (основной сруб)
  { minX: -1.65, maxX: 1.65, minZ: 3.65,  maxZ: 5.25 },   // Крыльцо терема
  { minX: -11.0, maxX: -6.6, minZ: -8.5,  maxZ: -4.5 },   // Кузница
  { minX: 6.6,   maxX: 11.0, minZ: -8.5,  maxZ: -4.5 },   // Бронная
  { minX: -11.0, maxX: -6.6, minZ: 4.7,   maxZ: 8.3 },    // Промыслы
  { minX: 6.8,   maxX: 10.8, minZ: 3.4,   maxZ: 8.2 }     // Лекарня + грядка
];
const CIRCLE_COLLIDERS = [
  { x: 5.5, z: 5.5, r: 0.85 },    // Колодец (отделён от терема чистым зазором)
  { x: -4.8, z: 10.5, r: 1.35 },  // Телега
  { x: -18, z: -18, r: 3.3, isTower: true },
  { x: 18, z: -18, r: 3.3, isTower: true },
  { x: 18, z: 18, r: 3.3, isTower: true },
  { x: -18, z: 18, r: 3.3, isTower: true }
];

// Точки входа/выхода пандусов вынесены из-под коллайдеров зданий
const RAMP_WAYPOINTS = [
  { bot: new THREE.Vector3(-12.2, 0.05, -7.9), top: new THREE.Vector3(-11.5, 3.8, -15.6) }, // Северная стена
  { bot: new THREE.Vector3(12.2, 0.05, 7.9),   top: new THREE.Vector3(11.5, 3.8, 15.6) },   // Южная стена
  { bot: new THREE.Vector3(7.9, 0.05, -12.0),  top: new THREE.Vector3(15.6, 3.8, -11.5) },  // Восточная стена
  { bot: new THREE.Vector3(-7.9, 0.05, 12.0),  top: new THREE.Vector3(-15.6, 3.8, 11.5) }   // Западная стена
];

function isOnAnyRampArea(x, z) {
  return (
    (Math.abs(x + 11.5) < 1.8 && z >= -15.4 && z <= -8.0) ||
    (Math.abs(x - 11.5) < 1.8 && z >= 8.0 && z <= 15.4) ||
    (Math.abs(z + 11.5) < 1.8 && x >= 8.0 && x <= 15.4) ||
    (Math.abs(z - 11.5) < 1.8 && x >= -15.4 && x <= -8.0)
  );
}

function getFloorHeight(x, z, curY = 0) {
  if (Math.abs(x + 11.5) < 1.6 && z >= -15.0 && z <= -8.2) {
    const t = (-8.2 - z) / 6.8;
    return 0.05 + Math.max(0, Math.min(1, t)) * 3.75;
  }
  if (Math.abs(x - 11.5) < 1.6 && z >= 8.2 && z <= 15.0) {
    const t = (z - 8.2) / 6.8;
    return 0.05 + Math.max(0, Math.min(1, t)) * 3.75;
  }
  if (Math.abs(z + 11.5) < 1.6 && x >= 8.2 && x <= 15.0) {
    const t = (x - 8.2) / 6.8;
    return 0.05 + Math.max(0, Math.min(1, t)) * 3.75;
  }
  if (Math.abs(z - 11.5) < 1.6 && x >= -15.0 && x <= -8.2) {
    const t = (-8.2 - x) / 6.8;
    return 0.05 + Math.max(0, Math.min(1, t)) * 3.75;
  }
  const onWallPerimeter = (Math.abs(x) > 14.4 || Math.abs(z) > 14.4) && curY > 2.2;
  return onWallPerimeter ? 3.8 : 0.05;
}

function resolveEntityCollisions(pos, radius = 0.58, isOutside = false, canUseGates = false) {
  for (const c of CIRCLE_COLLIDERS) {
    if (c.isTower && pos.y >= 2.6) continue;
    const dx = pos.x - c.x;
    const dz = pos.z - c.z;
    const dist = Math.hypot(dx, dz);
    const minDist = c.r + radius;
    if (dist < minDist && dist > 0.0001) {
      const push = (minDist - dist) / dist;
      pos.x += dx * push;
      pos.z += dz * push;
    }
  }

  if (pos.y < 2.6 && !isOutside) {
    for (const b of BUILDING_COLLIDERS) {
      const cx = Math.max(b.minX, Math.min(b.maxX, pos.x));
      const cz = Math.max(b.minZ, Math.min(b.maxZ, pos.z));
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist < radius) {
        if (dist > 0.0001) {
          pos.x += (dx / dist) * (radius - dist);
          pos.z += (dz / dist) * (radius - dist);
        } else {
          const dl = Math.abs(pos.x - b.minX);
          const dr = Math.abs(b.maxX - pos.x);
          const dt = Math.abs(pos.z - b.minZ);
          const db = Math.abs(b.maxZ - pos.z);
          const m = Math.min(dl, dr, dt, db);
          if (m === dl) pos.x = b.minX - radius;
          else if (m === dr) pos.x = b.maxX + radius;
          else if (m === dt) pos.z = b.minZ - radius;
          else pos.z = b.maxZ + radius;
        }
      }
    }
  }

  if (pos.y >= 2.6) {
    const inCornerTower = (Math.abs(pos.x) > 14.6 && Math.abs(pos.z) > 14.6);
    const lim = inCornerTower ? 20.2 : 18.4;
    pos.x = Math.max(-lim, Math.min(lim, pos.x));
    pos.z = Math.max(-lim, Math.min(lim, pos.z));
    // Не даём ИИ-юнитам на стене случайно свалиться за внутренний край помоста (кроме пандусов)
    if (!isOnAnyRampArea(pos.x, pos.z) && Math.abs(pos.x) < 14.6 && Math.abs(pos.z) < 14.6) {
      if (Math.abs(pos.x) > Math.abs(pos.z)) {
        pos.x = Math.sign(pos.x || 1) * 14.6;
      } else {
        pos.z = Math.sign(pos.z || 1) * 14.6;
      }
    }
  } else if (!isOutside) {
    const inGateNS = Math.abs(pos.x) < 2.1;
    const inGateEW = Math.abs(pos.z) < 2.1;
    if (walls.north.hp > 0 && pos.z < -16.2 && !(canUseGates && walls.north.gateOpenTimer > 0 && inGateNS)) pos.z = -16.2;
    if (walls.south.hp > 0 && pos.z > 16.2  && !(canUseGates && walls.south.gateOpenTimer > 0 && inGateNS)) pos.z = 16.2;
    if (walls.east.hp > 0  && pos.x > 16.2  && !(canUseGates && walls.east.gateOpenTimer > 0 && inGateEW))  pos.x = 16.2;
    if (walls.west.hp > 0  && pos.x < -16.2 && !(canUseGates && walls.west.gateOpenTimer > 0 && inGateEW))  pos.x = -16.2;
  } else {
    if (Math.abs(pos.x) < 19.6 && Math.abs(pos.z) < 19.6) {
      const inGateNS = Math.abs(pos.x) < 2.1;
      const inGateEW = Math.abs(pos.z) < 2.1;
      if (Math.abs(pos.z) >= Math.abs(pos.x)) {
        const wNS = walls[pos.z < 0 ? 'north' : 'south'];
        if (wNS?.hp > 0 && !(canUseGates && wNS.gateOpenTimer > 0 && inGateNS)) {
          pos.z = (pos.z < 0 ? -1 : 1) * 19.8;
        }
      } else {
        const wEW = walls[pos.x > 0 ? 'east' : 'west'];
        if (wEW?.hp > 0 && !(canUseGates && wEW.gateOpenTimer > 0 && inGateEW)) {
          pos.x = (pos.x < 0 ? -1 : 1) * 19.8;
        }
      }
    }
  }
}

function segmentIntersectsBox(ax, az, bx, bz, box, pad = 0.65) {
  const minX = box.minX - pad, maxX = box.maxX + pad;
  const minZ = box.minZ - pad, maxZ = box.maxZ + pad;
  const dx = bx - ax, dz = bz - az;
  let t0 = 0, t1 = 1;
  const checks = [[-dx, ax - minX], [dx, maxX - ax], [-dz, az - minZ], [dz, maxZ - az]];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-6) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else       { if (r < t0) return false; if (r < t1) t1 = r; }
    }
  }
  return t0 <= t1;
}

function routeYardSegment(a, b, depth = 0) {
  if (depth >= 4) return [b.clone()];
  for (const box of BUILDING_COLLIDERS) {
    if (segmentIntersectsBox(a.x, a.z, b.x, b.z, box, 0.7)) {
      const pad = 1.15;
      const corners = [
        new THREE.Vector3(box.minX - pad, 0.05, box.minZ - pad),
        new THREE.Vector3(box.maxX + pad, 0.05, box.minZ - pad),
        new THREE.Vector3(box.minX - pad, 0.05, box.maxZ + pad),
        new THREE.Vector3(box.maxX + pad, 0.05, box.maxZ + pad)
      ];
      let best = corners[0];
      let bestScore = Infinity;
      for (const c of corners) {
        resolveEntityCollisions(c, 0.55, false);
        if (a.distanceTo(c) < 0.25 || b.distanceTo(c) < 0.25) continue;
        const s = a.distanceTo(c) * 1.001 + c.distanceTo(b);
        if (s < bestScore) { bestScore = s; best = c; }
      }
      return [...routeYardSegment(a, best, depth + 1), ...routeYardSegment(best, b, depth + 1)];
    }
  }
  return [b.clone()];
}

function buildDefenderWaypoints(startPos, finalGoal) {
  const startOutside = Math.max(Math.abs(startPos.x), Math.abs(startPos.z)) > 18.6 && startPos.y < 2.4;
  const goalInside = Math.max(Math.abs(finalGoal.x), Math.abs(finalGoal.z)) <= 18.6;
  if (startOutside && goalInside) {
    let bestWall = walls.north;
    let bestD = Infinity;
    for (const w of Object.values(walls)) {
      const gOut = w.pos.clone().add(w.dir.clone().multiplyScalar(3.4));
      const d = Math.hypot(startPos.x - gOut.x, startPos.z - gOut.z);
      if (d < bestD) { bestD = d; bestWall = w; }
    }
    const gateOut = bestWall.pos.clone().add(bestWall.dir.clone().multiplyScalar(3.4));
    gateOut.y = 0.05;
    const gateIn = bestWall.pos.clone().add(bestWall.dir.clone().multiplyScalar(-3.4));
    gateIn.y = 0.05;
    const innerRoute = finalGoal.y > 2.4
      ? buildDefenderWaypoints(gateIn, finalGoal)
      : routeYardSegment(gateIn, finalGoal);
    return [gateOut, gateIn, ...innerRoute];
  }
  const curOnWall = startPos.y > 2.4;
  const goalOnWall = finalGoal.y > 2.4;
  if (curOnWall === goalOnWall) {
    if (curOnWall) {
      const sameNS = (startPos.z < -14.5 && finalGoal.z < -14.5) || (startPos.z > 14.5 && finalGoal.z > 14.5);
      const sameEW = (startPos.x < -14.5 && finalGoal.x < -14.5) || (startPos.x > 14.5 && finalGoal.x > 14.5);
      if (!sameNS && !sameEW) {
        const c1 = new THREE.Vector3(
          Math.abs(startPos.x) > 14.5 ? Math.sign(startPos.x) * 16.6 : Math.sign(finalGoal.x || 1) * 16.6,
          3.8,
          Math.abs(startPos.z) > 14.5 ? Math.sign(startPos.z) * 16.6 : Math.sign(finalGoal.z || 1) * 16.6
        );
        if (startPos.x * finalGoal.x < -180 || startPos.z * finalGoal.z < -180) {
          const c2 = new THREE.Vector3(
            Math.abs(finalGoal.x) > 14.5 ? Math.sign(finalGoal.x) * 16.6 : c1.x,
            3.8,
            Math.abs(finalGoal.z) > 14.5 ? Math.sign(finalGoal.z) * 16.6 : c1.z
          );
          return [c1, c2, finalGoal.clone()];
        }
        return [c1, finalGoal.clone()];
      }
      return [finalGoal.clone()];
    }
    return routeYardSegment(startPos, finalGoal);
  }

  let bestRamp = RAMP_WAYPOINTS[0];
  let bestDist = Infinity;
  for (const r of RAMP_WAYPOINTS) {
    const d = startPos.distanceTo(curOnWall ? r.top : r.bot) + finalGoal.distanceTo(curOnWall ? r.bot : r.top);
    if (d < bestDist) { bestDist = d; bestRamp = r; }
  }
  if (!curOnWall && goalOnWall) {
    return [...routeYardSegment(startPos, bestRamp.bot), bestRamp.top.clone(), finalGoal.clone()];
  } else {
    return [bestRamp.top.clone(), bestRamp.bot.clone(), ...routeYardSegment(bestRamp.bot, finalGoal)];
  }
}

function moveWithAvoidance(ent, desiredDir, speed, dt, radius = 0.55, isOutside = false, canUseGates = false) {
  if (desiredDir.lengthSq() < 0.0001) return false;
  const dir = desiredDir.clone().setY(0).normalize();
  const stepLen = speed * dt;
  const prev = ent.pos.clone();

  ent.pos.addScaledVector(dir, stepLen);
  resolveEntityCollisions(ent.pos, radius, isOutside, canUseGates);
  const prog = (ent.pos.x - prev.x) * dir.x + (ent.pos.z - prev.z) * dir.z;

  if (prog < stepLen * 0.42) {
    const trySlide = (sign) => {
      ent.pos.copy(prev);
      const perp = new THREE.Vector3(-dir.z * sign, 0, dir.x * sign);
      const slideDir = dir.clone().multiplyScalar(0.22).addScaledVector(perp, 0.975).normalize();
      ent.pos.addScaledVector(slideDir, stepLen);
      resolveEntityCollisions(ent.pos, radius, isOutside, canUseGates);
      return Math.hypot(ent.pos.x - prev.x, ent.pos.z - prev.z);
    };

    const d1 = trySlide(ent.steerSign || 1);
    if (d1 < stepLen * 0.3) {
      ent.steerSign = -(ent.steerSign || 1);
      trySlide(ent.steerSign);
    }

    return true;
  }
  ent.stuckTimer = 0;
  return false;
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function animateStickman(ent, moveSpeed, dt, elapsed) {
  const m = ent.model;
  if (!m || !m.torso) return;
  const moveNorm = Math.min(1, moveSpeed / 5.0);

  if (ent.climbingLadder) {
    ent.stridePhase += dt * 7.5;
    const c = Math.sin(ent.stridePhase);
    m.leftLeg.rotation.x = c * 0.65 - 0.25;
    m.rightLeg.rotation.x = -c * 0.65 - 0.25;
    m.leftArm.rotation.x = -1.4 + c * 0.55;
    m.rightArm.rotation.x = -1.4 - c * 0.55;
    m.torso.rotation.x = 0.18;
    m.root.position.y = ent.pos.y;
    return;
  }

  if (moveNorm > 0.05) {
    ent.stridePhase += moveSpeed * dt * 2.15;
    const sw = Math.sin(ent.stridePhase);
    m.leftLeg.rotation.x = sw * 0.72 * moveNorm;
    m.rightLeg.rotation.x = -sw * 0.72 * moveNorm;
    if (ent.isBlocking) {
      m.leftArm.rotation.x += (-1.25 - m.leftArm.rotation.x) * Math.min(1, dt * 12);
      m.leftArm.rotation.y += (0.52 - m.leftArm.rotation.y) * Math.min(1, dt * 12);
    } else {
      m.leftArm.rotation.x = -sw * 0.48 * moveNorm;
      m.leftArm.rotation.y *= 0.85;
    }
    m.torso.rotation.x = 0.16 * moveNorm;
    m.torso.rotation.y = sw * 0.12 * moveNorm;
    m.root.position.y = ent.pos.y + Math.abs(Math.sin(ent.stridePhase)) * 0.08 * moveNorm;
  } else if (ent.inCombat) {
    m.leftLeg.rotation.x += (-0.22 - m.leftLeg.rotation.x) * Math.min(1, dt * 8);
    m.rightLeg.rotation.x += (0.26 - m.rightLeg.rotation.x) * Math.min(1, dt * 8);
    m.torso.rotation.x = 0.1 + Math.sin(elapsed * 3.0 + ent.id) * 0.03;
    m.torso.rotation.y *= 0.85;
    m.root.position.y = ent.pos.y - 0.04;
    if (ent.isBlocking) {
      m.leftArm.rotation.x += (-1.25 - m.leftArm.rotation.x) * Math.min(1, dt * 12);
      m.leftArm.rotation.y += (0.52 - m.leftArm.rotation.y) * Math.min(1, dt * 12);
    } else {
      m.leftArm.rotation.x += (-0.45 - m.leftArm.rotation.x) * Math.min(1, dt * 8);
      m.leftArm.rotation.y += (0.25 - m.leftArm.rotation.y) * Math.min(1, dt * 8);
    }
  } else {
    m.leftLeg.rotation.x *= 0.82;
    m.rightLeg.rotation.x *= 0.82;
    if (ent.isBlocking) {
      m.leftArm.rotation.x += (-1.25 - m.leftArm.rotation.x) * Math.min(1, dt * 10);
      m.leftArm.rotation.y += (0.52 - m.leftArm.rotation.y) * Math.min(1, dt * 10);
    } else {
      m.leftArm.rotation.x *= 0.85;
      m.leftArm.rotation.y *= 0.85;
    }
    m.torso.rotation.x = Math.sin(elapsed * 2.2 + ent.id) * 0.025;
    m.torso.rotation.y *= 0.85;
    m.root.position.y = ent.pos.y;
  }

  if (ent.attackTimer > 0) {
    ent.attackTimer = Math.max(0, ent.attackTimer - dt);
    const p = 1 - (ent.attackTimer / ent.attackDuration);
    const ad = ent.attackDir || 'UP';
    if (p < 0.34) {
      const k = p / 0.34;
      if (ad === 'LEFT') {
        m.rightArm.rotation.set(-0.3 * k, -0.7 * k, -0.8 * k);
        m.torso.rotation.y = -0.35 * k;
      } else if (ad === 'RIGHT') {
        m.rightArm.rotation.set(-0.3 * k, 0.7 * k, 0.8 * k);
        m.torso.rotation.y = 0.35 * k;
      } else {
        m.rightArm.rotation.set(1.05 * k, 0, -0.2 * k);
        m.torso.rotation.y = -0.25 * k;
      }
    } else if (p < 0.62) {
      const k = (p - 0.34) / 0.28;
      if (ad === 'LEFT') {
        m.rightArm.rotation.set(-0.8 * k, -0.7 + 1.8 * k, -0.8 + 1.5 * k);
        m.torso.rotation.y = -0.35 + 0.85 * k;
      } else if (ad === 'RIGHT') {
        m.rightArm.rotation.set(-0.8 * k, 0.7 - 1.8 * k, 0.8 - 1.5 * k);
        m.torso.rotation.y = 0.35 - 0.85 * k;
      } else {
        m.rightArm.rotation.set(1.05 - 2.75 * k, 0, -0.2 + 0.35 * k);
        m.torso.rotation.y = -0.25 + 0.6 * k;
        m.torso.rotation.x += 0.24 * k;
      }
    } else {
      const k = (p - 0.62) / 0.38;
      m.rightArm.rotation.x += (-0.35 - m.rightArm.rotation.x) * Math.min(1, k * 0.4 + 0.2);
      m.rightArm.rotation.y *= (1 - k);
      m.rightArm.rotation.z *= (1 - k);
    }
  } else {
    m.rightArm.rotation.x += (-0.35 - m.rightArm.rotation.x) * Math.min(1, dt * 8);
    m.rightArm.rotation.y *= 0.85;
    m.rightArm.rotation.z *= 0.85;
  }

  if (ent.hitFlinch > 0) {
    ent.hitFlinch = Math.max(0, ent.hitFlinch - dt * 4.5);
    m.torso.rotation.x -= ent.hitFlinch * 0.45;
    if (m.head) m.head.rotation.x = -ent.hitFlinch * 0.35;
  } else if (m.head) {
    m.head.rotation.x *= 0.85;
  }
}


// =========================================================================
// ИГРОВАЯ ЛОГИКА, ВОЛНЫ, БОЕВАЯ СИСТЕМА, FPS-КОНТРОЛЛЕР И СИМУЛЯЦИЯ
// =========================================================================
function pushKillfeed(text, colorCls = 'text-amber-200') {
  const box = document.getElementById('killfeed-box');
  if (!box) return;
  const row = document.createElement('div');
  row.className = `panel-glass rounded-lg px-2.5 py-1 text-[10px] font-bold ${colorCls} shadow transition-opacity duration-300`;
  row.textContent = text;
  box.appendChild(row);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => { row.style.opacity = '0'; setTimeout(() => row.remove(), 300); }, 3600);
}

function flashFpsDamageVignette() {
  const vig = document.getElementById('fps-damage-vignette');
  if (!vig) return;
  vig.style.opacity = '0.95';
  clearTimeout(vig._t);
  vig._t = setTimeout(() => { vig.style.opacity = '0'; }, 220);
}

function spawnFallingCorpse(mesh, knockDir = null) {
  while (fallingCorpses.length >= 26) {
    const old = fallingCorpses.shift();
    scene.remove(old.mesh);
  }
  const dir = knockDir ? knockDir.clone().setY(0).normalize() : new THREE.Vector3(0, 0, 1);
  fallingCorpses.push({ mesh, prog: 0, life: 3.4, dir });
}

function detonateSapper(enemy, hitWall = null, killerDefender = null) {
  const pos = enemy.pos.clone();
  sfx.explosion();
  spawnDustBurst(pos.clone().add(new THREE.Vector3(0, 1.2, 0)), 0xff6600, 18, 10);
  spawnDustBurst(pos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0x27272a, 12, 8);
  spawnFloatingText(pos.clone().add(new THREE.Vector3(0, 2.8, 0)), t('ftBarrelBoom'), '#f97316', '18px');
  if (hitWall) {
    hitWall.hp = Math.max(0, hitWall.hp - 135);
    updateWallBreachVisual(hitWall);
  } else {
    // Взорвался среди Орды! Наносим AoE-урон всем врагам вокруг
    enemies.forEach(other => {
      if (other !== enemy && other.hp > 0 && other.pos.distanceTo(pos) < 6.8) {
        damageEnemy(other, 135, false, killerDefender, true);
      }
    });
  }
}

function spawnFloatingText(worldPos, text, color = '#fbbf24', size = '15px') {
  const proj = worldPos.clone().project(camera);
  if (proj.z > 1) return;
  const x = (proj.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-proj.y * 0.5 + 0.5) * window.innerHeight;

  const el = document.createElement('div');
  el.className = 'floating-marker';
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.color = color;
  el.style.fontSize = size;
  el.textContent = text;
  markersContainer.appendChild(el);
  setTimeout(() => el.remove(), 1200);
}

function getRankInfo(xp) {
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (xp >= RANKS[i].minXp) idx = i;
  }
  const base = RANKS[idx];
  const locNames = t('ranks');
  return { ...base, name: Array.isArray(locNames) ? (locNames[idx] || base.name) : base.name };
}

function hireDefender(wallId, unitClass, explicitOwner = null) {
  const wall = walls[wallId];
  if (!wall) return null;
  const slotIdx = wall.occupants.findIndex(o => o === null);
  if (slotIdx === -1) return null;

  const id = nextEntityId++;
  const name = unitClass === 'voivode' ? 'Воевода Святослав' : SLAVIC_NAMES[(id * 7) % SLAVIC_NAMES.length];
  const resolvedOwner = explicitOwner || (net.role !== 'SOLO' ? (net.wallAssignment[wallId] || wallId) : wallId);
  const model = createStickmanModel(true, unitClass, state.armoryLvl, state.smithyLvl, resolvedOwner);

  const localPos = wall.localSlots[slotIdx].clone();
  const worldPos = localPos.applyAxisAngle(new THREE.Vector3(0, 1, 0), wall.rotY).add(wall.pos);
  model.root.position.copy(worldPos);
  model.root.rotation.y = wall.rotY;
  scene.add(model.root);

  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 0.65, 2.5, 8),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.y = 1.2;
  hitMesh.userData = { type: 'defender', defenderId: id };
  model.root.add(hitMesh);
  clickableMeshes.push(hitMesh);

  const badgeEl = document.createElement('div');
  badgeEl.className = 'unit-badge';
  badgeEl.innerHTML = `
    <div class="text-[10px] font-bold ${unitClass === 'voivode' ? 'text-yellow-300' : 'text-sky-200'} drop-shadow mb-0.5">${name}</div>
    <div class="stick-hp-bar"><div class="stick-hp-fill" style="width:100%"></div></div>
  `;
  markersContainer.appendChild(badgeEl);

  const baseHp = unitClass === 'voivode' ? 280 : (unitClass === 'spearman' ? 195 : (unitClass === 'swordsman' ? 165 : 100));
  const maxHp = Math.round(baseHp * (1 + (state.armoryLvl - 1) * 0.4));
  const maxShieldHp = Math.round(140 * (1 + (state.armoryLvl - 1) * 0.45));

  const defender = {
    id, name, unitClass, wallId, ownerSide: resolvedOwner, slotIdx,
    homePos: worldPos.clone(),
    targetPos: worldPos.clone(),
    waypoints: [],
    pos: worldPos.clone(),
    yaw: wall.rotY,
    hp: maxHp, maxHp,
    shieldHp: maxShieldHp, maxShieldHp,
    xp: unitClass === 'voivode' ? 260 : 0,
    order: 'HOLD',
    cooldown: Math.random() * 0.7,
    animTime: 0,
    attackTimer: 0,
    attackDuration: 0.52,
    attackDir: 'UP',
    inCombat: false,
    stridePhase: Math.random() * 6.28,
    steerSign: (id % 2 === 0 ? 1 : -1),
    hitFlinch: 0,
    knockVel: new THREE.Vector3(),
    model, hitMesh, badgeEl,
    hpFillEl: badgeEl.querySelector('.stick-hp-fill')
  };

  wall.occupants[slotIdx] = defender;
  defenders.push(defender);
  updateSelectionVisuals();
  updateUI();
  return defender;
}



const TOWER_ADJACENT_WALLS = {
  nw: ['north', 'west'],
  ne: ['north', 'east'],
  se: ['south', 'east'],
  sw: ['south', 'west']
};
function canControlTower(towerId) {
  if (net.role === 'SOLO') return true;
  const adj = TOWER_ADJACENT_WALLS[towerId] || [];
  return adj.some(wid => canControlWall(wid));
}

function updateDefenderFactionColor(def) {
  if (!def || !def.model) return;
  const key = def.ownerSide || def.wallId;
  const hex = (SIDE_COLORS[key] || SIDE_COLORS.north).hex;
  if (def.model.baseRing && def.model.baseRing.material) def.model.baseRing.material.color.setHex(hex);
  if (def.model.cloak && def.model.cloak.material) def.model.cloak.material.color.setHex(hex);
}

function triggerHelpPing(wallId, senderName) {
  const w = walls[wallId];
  if (!w) return;
  state.helpPings = state.helpPings.filter(p => p.wallId !== wallId);
  state.helpPings.push({ wallId, x: w.pos.x, z: w.pos.z, until: performance.now() + 10000 });
  sfx.horn();
  spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 6.2, 0)), `🆘 ${senderName}: ПОДМОГА!`, '#f87171', '18px');
}

function updateSelectionVisuals() {
  defenders.forEach(d => {
    if (d.model.selectRing) {
      d.model.selectRing.visible = state.selectedDefenderIds.includes(d.id) && d.hp > 0;
    }
  });
}

function rebuildDefenderVisuals(def) {
  const oldPos = def.model.root.position.clone();
  const oldRot = def.model.root.rotation.y;
  scene.remove(def.model.root);

  const newModel = createStickmanModel(true, def.unitClass, state.armoryLvl, state.smithyLvl, def.ownerSide || def.wallId);
  newModel.root.position.copy(oldPos);
  newModel.root.rotation.y = oldRot;
  newModel.root.add(def.hitMesh);
  if (state.possessedDefenderId === def.id) newModel.root.visible = false;
  scene.add(newModel.root);
  def.model = newModel;

  const baseHp = def.unitClass === 'voivode' ? 280 : (def.unitClass === 'spearman' ? 195 : (def.unitClass === 'swordsman' ? 165 : 100));
  const ratio = def.hp / def.maxHp;
  def.maxHp = Math.round(baseHp * (1 + (state.armoryLvl - 1) * 0.4));
  def.hp = Math.round(def.maxHp * ratio);
  def.maxShieldHp = Math.round(140 * (1 + (state.armoryLvl - 1) * 0.45));
  def.shieldHp = def.maxShieldHp;
  updateSelectionVisuals();
}

function grantDefenderXp(def, amount) {
  if (!def || def.hp <= 0) return;
  const prevRank = getRankInfo(def.xp);
  def.xp += amount;
  const newRank = getRankInfo(def.xp);

  if (newRank.name !== prevRank.name) {
    sfx.rankUp();
    def.hp = def.maxHp;
    spawnFloatingText(def.pos.clone().add(new THREE.Vector3(0, 2.7, 0)), `★ РАНГ: ${newRank.name.toUpperCase()}!`, newRank.color, '17px');
  } else if (state.possessedDefenderId === def.id) {
    spawnFloatingText(def.pos.clone().add(new THREE.Vector3(0, 2.4, 0)), `+${amount} XP`, '#c084fc', '13px');
  }
  updateUI();
}

function spawnEnemy(sideId, enemyType = 'raider') {
  const wall = walls[sideId];
  const spread = (Math.random() - 0.5) * 30;
  const dist = 58 + Math.random() * 28;

  const spawnPos = wall.dir.clone().multiplyScalar(dist);
  if (sideId === 'north' || sideId === 'south') spawnPos.x += spread;
  else spawnPos.z += spread;

  let modelObj;
  let carriedLadder = null;
  if (enemyType === 'ram') {
    modelObj = createRamModel();
  } else if (enemyType === 'siegetower') {
    modelObj = createSiegeTowerModel();
  } else {
    modelObj = createStickmanModel(false, enemyType);
    if (enemyType === 'ladder') {
      carriedLadder = createLadderMesh();
      carriedLadder.position.set(0.45, 1.4, -0.4);
      carriedLadder.rotation.x = Math.PI / 2.3;
      modelObj.root.add(carriedLadder);
    }
  }
  modelObj.root.position.copy(spawnPos);
  scene.add(modelObj.root);

  const badgeEl = document.createElement('div');
  badgeEl.className = 'unit-badge';
  const label = enemyType === 'ram' ? 'ТАРАН' : (enemyType === 'siegetower' ? 'БАШНЯ' : (enemyType === 'warchief' ? 'ВОЕНАЧАЛЬНИК' : (enemyType === 'shaman' ? 'ШАМАН' : (enemyType === 'sapper' ? t('sapperLbl') : (enemyType === 'horsearcher' ? t('horseLbl') : '')))));
  badgeEl.innerHTML = `
    ${label ? `<div class="text-[9px] font-extrabold text-amber-300 drop-shadow">${label}</div>` : ''}
    <div class="stick-hp-bar"><div class="stick-hp-fill" style="width:100%"></div></div>
  `;
  markersContainer.appendChild(badgeEl);

  const waveScale = (1 + (state.wave - 1) * 0.22) * (state.difficultyMult || 1.0);
  const hpTable = { raider: 85, archer: 65, shield: 145, ladder: 95, shaman: 110, sapper: 58, horsearcher: 95, ram: 420, siegetower: 560, warchief: 680 };
  const spdTable = { raider: 4.8, archer: 4.0, shield: 3.4, ladder: 4.5, shaman: 3.5, sapper: 5.5, horsearcher: 6.6, ram: 2.3, siegetower: 2.0, warchief: 4.2 };
  const dmgTable = { raider: 13, archer: 12, shield: 18, ladder: 13, shaman: 10, sapper: 135, horsearcher: 11, ram: 65, siegetower: 45, warchief: 38 };
  const armorTable = { raider: 0.15, archer: 0.05, shield: 0.36, ladder: 0.12, shaman: 0.12, sapper: 0.05, horsearcher: 0.14, ram: 0.72, siegetower: 0.65, warchief: 0.42 };
  const shieldHpTable = { shield: 135, raider: 55, warchief: 240 };

  const hpScale = enemyType === 'sapper' ? (1 + (state.wave - 1) * 0.12) * (state.difficultyMult || 1.0) : waveScale;
  const maxHp = Math.round((hpTable[enemyType] || 85) * hpScale);
  const maxEnShield = Math.round((shieldHpTable[enemyType] || 0) * waveScale);
  const ladderLanes = [-10.5, 0, 10.5];
  const laneOffset = enemyType === 'ladder'
    ? ladderLanes[(nextEntityId) % 3] + (Math.random() - 0.5) * 2.4
    : ((enemyType === 'ram' || enemyType === 'siegetower')
      ? (Math.random() - 0.5) * 5.0
      : (Math.random() - 0.5) * 24.0);
  enemies.push({
    id: nextEntityId++,
    sideId,
    type: enemyType,
    laneOffset,
    pos: spawnPos,
    hp: maxHp,
    maxHp,
    hasHelmet: (enemyType !== 'ram' && enemyType !== 'siegetower'),
    speed: spdTable[enemyType] || 4.5,
    dmg: Math.round((dmgTable[enemyType] || 13) * waveScale),
    cooldown: 0.5 + Math.random(),
    animTime: Math.random() * 10,
    yaw: wall.rotY + Math.PI,
    attackTimer: 0,
    attackDuration: 0.56,
    attackDir: 'UP',
    inCombat: false,
    stridePhase: Math.random() * 6.28,
    steerSign: (Math.random() < 0.5 ? 1 : -1),
    hitFlinch: 0,
    knockVel: new THREE.Vector3(),
    hasShield: maxEnShield > 0,
    shieldHp: maxEnShield,
    maxShieldHp: maxEnShield,
    armor: armorTable[enemyType] || 0.1,
    isBlocking: false,
    underFireTimer: 0,
    climbingLadder: null,
    climbProgress: 0,
    onWall: false,
    carriedLadder,
    model: modelObj,
    badgeEl,
    hpFillEl: badgeEl.querySelector('.stick-hp-fill')
  });
}

function placeSiegeLadder(sideId, pos) {
  const wall = walls[sideId];
  const sideLadders = ladders.filter(l => l.sideId === sideId);
  if (sideLadders.length >= 3) return null;

  const mesh = createLadderMesh();
  const ladderPos = pos.clone();
  ladderPos.y = 0;
  const baseDist = 19.7;
  const isNS = (sideId === 'north' || sideId === 'south');
  if (isNS) {
    ladderPos.z = sideId === 'north' ? -baseDist : baseDist;
    ladderPos.x = Math.max(-12.5, Math.min(12.5, ladderPos.x));
    if (sideLadders.some(l => Math.abs(l.pos.x - ladderPos.x) < 4.5)) {
      const openLane = [-10.5, 0, 10.5].find(lx => sideLadders.every(l => Math.abs(l.pos.x - lx) >= 4.5));
      if (openLane !== undefined) ladderPos.x = openLane;
    }
  } else {
    ladderPos.x = sideId === 'east' ? baseDist : -baseDist;
    ladderPos.z = Math.max(-12.5, Math.min(12.5, ladderPos.z));
    if (sideLadders.some(l => Math.abs(l.pos.z - ladderPos.z) < 4.5)) {
      const openLane = [-10.5, 0, 10.5].find(lz => sideLadders.every(l => Math.abs(l.pos.z - lz) >= 4.5));
      if (openLane !== undefined) ladderPos.z = openLane;
    }
  }

  mesh.position.copy(ladderPos);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.y = wall.rotY;
  mesh.rotation.x = -Math.PI / 2.05;
  scene.add(mesh);

  const ladder = {
    id: nextEntityId++,
    sideId,
    pos: ladderPos,
    mesh,
    progress: 0.05,
    isRaised: false
  };
  ladders.push(ladder);
  spawnFloatingText(ladderPos.clone().add(new THREE.Vector3(0, 2.2, 0)), t('ftLadderUp'), '#f97316', '15px');
  return ladder;
}

function knockDownLadder(ladder, byDefender = null) {
  const idx = ladders.indexOf(ladder);
  if (idx === -1) return;
  ladders.splice(idx, 1);
  sfx.swordHit();
  spawnFloatingText(ladder.pos.clone().add(new THREE.Vector3(0, 3.8, 0)), t('ftLadderDown'), '#4ade80', '16px');

  enemies.forEach(e => {
    if (e.hp > 0 && e.climbingLadder === ladder) {
      e.climbingLadder = null;
      e.climbProgress = 0;
      e.pos.y = 0.05;
      e.pos.add(walls[ladder.sideId].dir.clone().multiplyScalar(2.0));
      damageEnemy(e, 55, false, byDefender, true);
    }
  });
  scene.remove(ladder.mesh);
}

function fireArrow(origin, velocity, isAlly, damage, ownerDefender = null, isBallistaBolt = false) {
  const arrowGroup = new THREE.Group();
  arrowGroup.position.copy(origin);

  const scale = isBallistaBolt ? 2.1 : 1.0;
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025 * scale, 0.025 * scale, 1.15 * scale, 6),
    new THREE.MeshBasicMaterial({ color: isBallistaBolt ? 0x38bdf8 : ((isAlly && state.smithyLvl >= 3) ? 0xff6b00 : 0xd97706) })
  );
  shaft.rotation.x = Math.PI / 2;
  arrowGroup.add(shaft);

  const tip = new THREE.Mesh(
    new THREE.ConeGeometry(0.06 * scale, 0.22 * scale, 6),
    new THREE.MeshBasicMaterial({ color: (isAlly && state.smithyLvl >= 3) ? 0xfef08a : 0x38bdf8 })
  );
  tip.rotation.x = Math.PI / 2;
  tip.position.z = 0.62 * scale;
  arrowGroup.add(tip);

  const trail = new THREE.Mesh(
    new THREE.PlaneGeometry(0.14 * scale, 2.2 * scale),
    new THREE.MeshBasicMaterial({
      color: isBallistaBolt ? 0x38bdf8 : ((isAlly && state.smithyLvl >= 3) ? 0xff7700 : (isAlly ? 0xbae6fd : 0xfca5a5)),
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide
    })
  );
  trail.rotation.x = Math.PI / 2;
  trail.position.z = -1.1 * scale;
  arrowGroup.add(trail);

  scene.add(arrowGroup);

  if (net.role === 'HOST' && net.clients.size > 0) {
    broadcastCoop({
      type: 'ARROW_SPAWN',
      ox: +origin.x.toFixed(2), oy: +origin.y.toFixed(2), oz: +origin.z.toFixed(2),
      vx: +velocity.x.toFixed(2), vy: +velocity.y.toFixed(2), vz: +velocity.z.toFixed(2),
      isAlly: Boolean(isAlly), dmg: Math.round(damage),
      ownerId: ownerDefender ? ownerDefender.id : null,
      bolt: Boolean(isBallistaBolt)
    });
  }
  if (arrows.length >= 95) { const oldA = arrows.shift(); scene.remove(oldA.mesh); }
  arrows.push({
    mesh: arrowGroup,
    pos: origin.clone(),
    vel: velocity.clone(),
    isAlly,
    damage,
    ownerDefender,
    isBallistaBolt,
    pierceLeft: isBallistaBolt ? 3 : 0,
    stuck: false,
    life: 6.0
  });
}

function knockOffHelmet(enemy) {
  if (!enemy.hasHelmet || !enemy.model.helmetGroup) return;
  enemy.hasHelmet = false;
  const worldPos = new THREE.Vector3();
  enemy.model.helmetGroup.getWorldPosition(worldPos);
  enemy.model.root.remove(enemy.model.helmetGroup);

  enemy.model.helmetGroup.position.copy(worldPos);
  scene.add(enemy.model.helmetGroup);
  flyingHelmets.push({
    mesh: enemy.model.helmetGroup,
    vel: new THREE.Vector3((Math.random() - 0.5) * 6, 7.5, (Math.random() - 0.5) * 6),
    rotVel: new THREE.Vector3(8, 6, 9),
    life: 2.5
  });
}

function spawnHitSparks(pos, colorHex = 0xfbbf24, count = 7) {
  while (hitSparks.length > 72) { const old = hitSparks.shift(); scene.remove(old.mesh); }
  for (let i = 0; i < count; i++) {
    const spark = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.08),
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 })
    );
    spark.position.copy(pos);
    scene.add(spark);
    hitSparks.push({
      mesh: spark,
      vel: new THREE.Vector3((Math.random() - 0.5) * 7, 2.5 + Math.random() * 4.5, (Math.random() - 0.5) * 7),
      life: 0.35 + Math.random() * 0.2
    });
  }
}

function spawnDustBurst(pos, colorHex = 0x9ca3af, count = 10, spread = 5.5) {
  for (let i = 0; i < count; i++) {
    const p = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.18 + Math.random() * 0.16, 0),
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.72 })
    );
    p.position.copy(pos);
    scene.add(p);
    hitSparks.push({
      mesh: p,
      vel: new THREE.Vector3((Math.random() - 0.5) * spread, 1.8 + Math.random() * 4.2, (Math.random() - 0.5) * spread),
      life: 0.55 + Math.random() * 0.35,
      isDust: true
    });
  }
}

function damageEnemy(enemy, amount, isHeadshot = false, killerDefender = null, bypassArmor = false, knockDir = null, dmgType = 'SLASH') {
  if (enemy.hp <= 0) return;

  const enemyFwd = new THREE.Vector3(-Math.sin(enemy.yaw), 0, -Math.cos(enemy.yaw));
  const isBackstab = Boolean(knockDir && enemyFwd.dot(knockDir) > 0.38);

  if (!bypassArmor && !isHeadshot && !isBackstab && enemy.hasShield && enemy.shieldHp > 0 && enemy.isBlocking) {
    const shieldDmg = Math.round(amount * (dmgType === 'BLUNT' || dmgType === 'SIEGE' ? 2.2 : 1.0));
    enemy.shieldHp -= shieldDmg;
    sfx.shieldBlock();
    if (enemy.shieldHp <= 0) {
      enemy.shieldHp = 0;
      enemy.hasShield = false;
      enemy.isBlocking = false;
      spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 2.4, 0)), t('ftShieldBroke'), '#f97316', '15px');
    } else {
      const chip = Math.max(2, Math.round(amount * 0.16));
      enemy.hp = Math.max(1, enemy.hp - chip);
      spawnHitSparks(enemy.pos.clone().add(new THREE.Vector3(0, 1.35, 0)), 0x94a3b8, 5);
      spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 2.1, 0)), `🛡️ -${chip}`, '#94a3b8', '11px');
      return;
    }
  }

  let armorMult = 1.0;
  if (!bypassArmor && !isHeadshot) {
    const effArmor = enemy.armor * (dmgType === 'BLUNT' ? 0.45 : (dmgType === 'PIERCE' ? 0.65 : 1.0));
    armorMult = Math.max(0.22, 1.0 - effArmor);
  }
  if ((enemy.type === 'ram' || enemy.type === 'siegetower') && !bypassArmor && state.smithyLvl < 3 && dmgType !== 'SIEGE') {
    armorMult = 0.36;
  }

  amount = Math.max(3, Math.round(amount * armorMult));

  if (isHeadshot && enemy.type !== 'ram' && enemy.type !== 'siegetower') {
    state.waveHeadshots++;
    if (enemy.hasHelmet) {
      amount = Math.round(amount * 1.55);
      knockOffHelmet(enemy);
      sfx.headshot();
      spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 2.6, 0)), `${t('ftHelmet')} -${amount}`, '#fb923c', '16px');
    } else {
      amount = Math.round(amount * 2.45);
      sfx.headshot();
      spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 2.6, 0)), `${t('ftCrit')} -${amount}`, '#ef4444', '18px');
    }
  } else if (isBackstab && enemy.type !== 'ram') {
    amount = Math.round(amount * 1.4);
    spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 2.3, 0)), `${t('ftFlank')} -${amount}`, '#38bdf8', '14px');
  } else {
    spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `-${amount}`, '#fde047', '13px');
  }

  enemy.hitFlinch = 1.0;
  spawnHitSparks(enemy.pos.clone().add(new THREE.Vector3(0, 1.35, 0)), isHeadshot ? 0xef4444 : 0xfbbf24, isHeadshot ? 12 : 6);
  if (knockDir && enemy.type !== 'ram' && enemy.type !== 'siegetower') {
    enemy.knockVel.addScaledVector(knockDir, isHeadshot ? 6.5 : 4.2);
  }
  enemy.hp -= amount;
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    state.kills++;
    state.waveKills++;
    const kw = enemy.type === 'warchief' ? 80 : (enemy.type === 'ram' || enemy.type === 'siegetower' ? 14 : 2);
    const ks = enemy.type === 'warchief' ? 60 : (enemy.type === 'ram' || enemy.type === 'siegetower' ? 10 : 1);
    const kg = enemy.type === 'warchief' ? 95 : (enemy.type === 'ram' || enemy.type === 'siegetower' ? 14 : (enemy.type === 'shaman' ? 12 : 2));
    if (net.role === 'HOST') {
      const trW = Math.floor(kw * 0.4), trS = Math.floor(ks * 0.4), trG = Math.floor(kg * 0.4);
      state.treasury.wood += trW; state.treasury.stone += trS; state.treasury.gold += trG;
      const wSide = killerDefender ? (killerDefender.ownerSide || killerDefender.wallId) : enemy.sideId;
      const wallet = getWalletForSide(wSide) || net.wallets[net.mySide];
      if (wallet) {
        wallet.wood += (kw - trW); wallet.stone += (ks - trS); wallet.gold += (kg - trG);
      }
      syncHostPersonalHud();
    } else {
      state.wood += kw; state.stone += ks; state.gold += kg;
    }
    if (killerDefender) {
      grantDefenderXp(killerDefender, isHeadshot ? 45 : 30);
      const distM = Math.round(killerDefender.pos.distanceTo(enemy.pos));
      const isPlayer = (killerDefender.id === state.possessedDefenderId);
      if (isPlayer) {
        fpsCtrl.streak = (fpsCtrl.streakTimer > 0 ? (fpsCtrl.streak || 0) : 0) + 1;
        fpsCtrl.streakTimer = 6.5;
        if (fpsCtrl.streak >= 3) {
          spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 3.2, 0)), `${t('ftStreak')} x${fpsCtrl.streak}!`, '#f97316', '16px');
          grantDefenderXp(killerDefender, 15);
        }
        if (isHeadshot && distM >= 28) {
          spawnFloatingText(enemy.pos.clone().add(new THREE.Vector3(0, 3.7, 0)), `${t('ftLongShot')} ${distM}m!`, '#38bdf8', '16px');
        }
        pushKillfeed(`${isHeadshot ? '🎯' : '⚔️'} ${killerDefender.name} → ${enemy.type} (${distM}m)`, isHeadshot ? 'text-amber-300' : 'text-emerald-300');
      } else if (isHeadshot || enemy.type === 'warchief' || enemy.type === 'ram' || enemy.type === 'sapper') {
        pushKillfeed(`${isHeadshot ? '🎯' : '⚔️'} ${killerDefender.name} → ${enemy.type}`, 'text-stone-200');
      }
    }
    enemy.badgeEl.remove();
    if (enemy.type === 'sapper' && !enemy._detonated) {
      enemy._detonated = true;
      detonateSapper(enemy, null, killerDefender);
      scene.remove(enemy.model.root);
    } else if (enemy.type !== 'ram' && enemy.type !== 'siegetower') {
      spawnFallingCorpse(enemy.model.root, knockDir);
    } else {
      scene.remove(enemy.model.root);
    }
  }
}

function clearTrebuchetShots() {
  for (let i = trebuchetShots.length - 1; i >= 0; i--) {
    scene.remove(trebuchetShots[i].ringMesh);
    scene.remove(trebuchetShots[i].rockMesh);
  }
  trebuchetShots.length = 0;
}

function planNextWave() {
  const allSides = ['north', 'east', 'south', 'west'];
  const count = Math.min(4, state.wave);
  const shuffled = allSides.slice().sort(() => Math.random() - 0.5);
  state.nextWaveSides = shuffled.slice(0, count);

  Object.values(walls).forEach(w => {
    w.threatArrow.visible = state.nextWaveSides.includes(w.id);
  });
}

function startWave(forceStart = false) {
  if (net.role !== 'SOLO' && !forceStart) { togglePlayerReady(); return; }
  clearTrebuchetShots();
  if (state.waveActive || state.gameOver) return;
  state.waveActive = true;
  state.waveCountdown = 0;
  state.readyCount = 0;
  state.amIReady = false;
  state.waveKills = 0;
  state.waveHeadshots = 0;
  state.waveFallen = [];
  spawnQueue.length = 0;
  spawnTimer = 0;
  document.getElementById('wave-report-modal').classList.add('hidden');
  advanceTutorial(3);
  sfx.horn();
  if (!manualWeatherLock) {
    if (state.wave % 2 === 0) {
      applyWeather(4, false); // Ночная осада
      spawnFloatingText(new THREE.Vector3(0, 10, 0), t('ftNight'), '#93c5fd', '20px');
    } else if (weatherIdx === 4) {
      applyWeather(0, false); // Рассвет/Закат на нечётной волне
    }
  }

  Object.values(walls).forEach(w => { w.threatArrow.visible = false; });

  const totalEnemies = state.wave === 1 ? 36 : (26 + state.wave * 18);
  const echelon1 = Math.floor(totalEnemies * 0.35);
  const echelon2 = Math.floor(totalEnemies * 0.72);
  for (let i = 0; i < totalEnemies; i++) {
    const side = state.nextWaveSides[i % state.nextWaveSides.length];
    let type = 'raider';
    let delay = 0.25;
    if (i < echelon1) {
      // Эшелон 1: авангард (налётчики и лучники)
      type = (i % 4 === 2) ? 'archer' : (i % 5 === 3 ? 'shield' : 'raider');
      delay = 0.26;
    } else if (i < echelon2) {
      // Эшелон 2: штурм стен (лестничники, щитовики, шаманы)
      type = (i % 4 === 0) ? 'ladder' : ((i % 3 === 1) ? 'shield' : ((i % 5 === 2) ? 'archer' : 'raider'));
      if (state.wave >= 2 && (i === echelon1 + 4 || i === echelon2 - 3)) type = 'shaman';
      delay = (i === echelon1) ? 3.5 : 0.24;
    } else {
      // Эшелон 3: тяжёлый натиск
      type = (i % 4 === 1) ? 'shield' : ((i % 5 === 0) ? 'ladder' : 'raider');
      if (state.wave >= 3 && i === totalEnemies - 4) type = 'shaman';
      delay = (i === echelon2) ? 4.0 : 0.24;
    }
    spawnQueue.push({ side, type, delay });
  }
  if (state.wave >= 2) {
    const sapCount = Math.min(4, state.wave);
    for (let sp = 0; sp < sapCount; sp++) {
      spawnQueue.push({ side: state.nextWaveSides[sp % state.nextWaveSides.length], type: 'sapper', delay: 0.7 });
    }
  }
  if (state.wave >= 4) {
    const haCount = Math.min(6, state.wave - 1);
    for (let ha = 0; ha < haCount; ha++) {
      spawnQueue.push({ side: state.nextWaveSides[ha % state.nextWaveSides.length], type: 'horsearcher', delay: 0.45 });
    }
  }
  const ramCount = state.wave >= 5 ? 3 : (state.wave >= 4 ? 2 : (state.wave >= 3 ? 1 : 0));
  for (let r = 0; r < ramCount; r++) {
    const rSide = state.nextWaveSides[r % state.nextWaveSides.length];
    spawnQueue.push({ side: rSide, type: 'ram', delay: r === 0 ? 1.5 : 0.9 });
  }
  if (state.wave % 3 === 0) {
    const bossSide = state.nextWaveSides[0] || 'north';
    spawnQueue.push({ side: bossSide, type: 'warchief', delay: 1.2 });
    spawnFloatingText(new THREE.Vector3(0, 11, 0), '💀 ВОЕНАЧАЛЬНИК ОРДЫ ИДЁТ НА ШТУРМ!', '#ef4444', '20px');
  }
  if (state.wave >= 4 && state.wave % 2 === 0) {
    const stSide = state.nextWaveSides[state.nextWaveSides.length - 1] || 'south';
    spawnQueue.push({ side: stSide, type: 'siegetower', delay: 1.2 });
    spawnFloatingText(walls[stSide].pos.clone().add(new THREE.Vector3(0, 6.5, 0)), '🗼 ОСАДНАЯ БАШНЯ НАСТУПАЕТ!', '#f97316', '18px');
  }
  updateUI();
}

function upgradeWall(wallId) {
  const w = walls[wallId];
  if (!w || w.level >= 3) return;
  const wallet = getWalletForSide(wallId);
  if (!wallet) return;
  const woodCost = w.level === 1 ? 90 : 160;
  const stoneCost = w.level === 1 ? 60 : 130;
  if (wallet.wood < woodCost || wallet.stone < stoneCost) return;

  wallet.wood -= woodCost;
  wallet.stone -= stoneCost;
  syncHostPersonalHud();
  w.level++;
  w.maxHp = w.level === 2 ? 1050 : 1750;
  w.hp = w.maxHp;

  w.wallMat.color.setHex(w.level === 2 ? 0x855834 : 0xd6d3d1);
  sfx.build();
  spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 5, 0)), `СТЕНА УР. ${w.level}!`, '#fbbf24', '18px');
  updateUI();
}

function updateWallBreachVisual(w, silent = false) {
  if (!w || !w.breachGroup) return;
  if (w.hp <= 0 && !w.isBreached) {
    w.isBreached = true;
    w.wallMesh.scale.y = 0.26;
    w.wallMesh.position.y = 0.62;
    w.breachGroup.visible = true;
    if (w.gateDoor) w.gateDoor.visible = false;
    if (!silent) {
      sfx.ballistaFire();
      spawnDustBurst(w.pos.clone().add(new THREE.Vector3(0, 2.2, 0)), 0x78716c, 16, 10);
      spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 5.4, 0)), `${t('ftBreach')}: ${(t('walls')[w.id] || w.name).toUpperCase()}!`, '#ef4444', '18px');
    }
  } else if (w.hp > 0 && w.isBreached) {
    w.isBreached = false;
    w.wallMesh.scale.y = 1.0;
    w.wallMesh.position.y = 2.4;
    w.breachGroup.visible = false;
    if (w.gateDoor) w.gateDoor.visible = true;
  }
}

function getWavePreviewText(waveNum) {
  const total = waveNum === 1 ? 36 : (26 + waveNum * 18);
  const parts = [`${total} ${t('prevEnemies')}`];
  const rams = (waveNum >= 5 ? 3 : (waveNum >= 4 ? 2 : (waveNum >= 3 ? 1 : 0)));
  if (rams > 0) parts.push(`${rams} ${rams > 1 ? t('prevRams') : t('prevRam')}`);
  if (waveNum >= 2) parts.push(t('prevSappers'));
  if (waveNum >= 4) parts.push(t('prevHorse'));
  if (waveNum >= 4 && waveNum % 2 === 0) parts.push(t('prevTower'));
  if (waveNum % 3 === 0) parts.push(t('prevBoss'));
  if (waveNum >= 3) parts.push(t('prevTreb'));
  if (waveNum % 2 === 0 && !manualWeatherLock) parts.push(t('prevNight'));
  return parts.join(' • ');
}

function refillWallGarrison(wallId) {
  if (!canControlWall(wallId)) return;
  const w = walls[wallId];
  if (!w) return;
  const occCount = w.occupants.filter(o => o !== null).length;
  const targetSlots = occCount < 12 ? 12 : 18;
  const freeSlots = Math.max(0, targetSlots - occCount);
  if (freeSlots === 0) return;

  const pattern = ['archer', 'swordsman', 'spearman'];
  let hired = 0;
  for (let i = 0; i < freeSlots; i++) {
    const cls = pattern[(occCount + i) % pattern.length];
    if (net.role === 'CLIENT') {
      sendToHost({ type: 'CMD_HIRE', wallId, unitClass: cls });
      hired++;
      continue;
    }
    const costs = cls === 'archer' ? [25, 12] : (cls === 'swordsman' ? [15, 18] : [20, 24]);
    const wallet = getWalletForSide(wallId);
    if (wallet && wallet.wood >= costs[0] && wallet.gold >= costs[1] && hireDefender(wallId, cls)) {
      wallet.wood -= costs[0];
      wallet.gold -= costs[1];
      syncHostPersonalHud();
      hired++;
    }
  }
  if (hired > 0) {
    sfx.build();
    spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 5.2, 0)), `${t('ftRefill')}: +${hired}`, '#34d399', '15px');
    updateUI();
  }
}

function repairWall(wallId) {
  const w = walls[wallId];
  const wallet = getWalletForSide(wallId);
  if (!w || !wallet || w.hp >= w.maxHp || wallet.wood < 25 || wallet.stone < 10) return;
  wallet.wood -= 25;
  wallet.stone -= 10;
  syncHostPersonalHud();
  w.hp = Math.min(w.maxHp, w.hp + 260);
  updateWallBreachVisual(w);
  sfx.build();
  updateUI();
}

function buildWallBallista(wallId, forceWall = false, explicitTowerId = null, explicitOwner = null) {
  const targetTowerId = forceWall ? null : (explicitTowerId || state.selectedTowerId);
  const wallet = explicitOwner ? (net.wallets[explicitOwner] || state) : getWalletForSide(wallId);
  if (!wallet) return;
  if (targetTowerId) {
    const t = towers[targetTowerId];
    if (!t || t.hasBallista || wallet.wood < 75 || wallet.stone < 45) return;
    wallet.wood -= 75;
    wallet.stone -= 45;
    syncHostPersonalHud();
    t.hasBallista = true;
    t.ballistaGroup.visible = true;
    sfx.build();
    spawnFloatingText(t.pos.clone().add(new THREE.Vector3(0, 6.2, 0)), '🏹 БАЛЛИСТА НА БАШНЕ!', '#38bdf8', '17px');
    updateUI();
    return;
  }
  const w = walls[wallId];
  if (!w || w.hasBallista || w.level < 2) return;
  if (wallet.wood < 80 || wallet.stone < 50) return;
  wallet.wood -= 80;
  wallet.stone -= 50;
  syncHostPersonalHud();
  w.hasBallista = true;
  w.ballistaGroup.visible = true;
  sfx.build();
  spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 5.5, 0)), '🏹 БАЛЛИСТА УСТАНОВЛЕНА!', '#38bdf8', '17px');
  updateUI();
}

function getTreasuryBank() {
  return net.role === 'SOLO' ? state : state.treasury;
}
function repairKeep() {
  if (net.role === 'CLIENT') { sendToHost({ type: 'CMD_UPGRADE', target: 'keep' }); return; }
  const bank = getTreasuryBank();
  if (state.keepHp >= state.maxKeepHp || bank.wood < 60 || bank.stone < 40) return;
  bank.wood -= 60;
  bank.stone -= 40;
  state.keepHp = Math.min(state.maxKeepHp, state.keepHp + 250);
  sfx.build();
  spawnFloatingText(new THREE.Vector3(0, 9, 0), '🏰 ТЕРЕМ УКРЕПЛЁН! +250 ХП', '#4ade80', '16px');
  updateUI();
}

function buildWallSpikes(wallId) {
  const w = walls[wallId];
  const wallet = getWalletForSide(wallId);
  if (!w || !wallet || w.spikesHp >= w.spikesMaxHp || wallet.wood < 55 || wallet.stone < 25) return;
  wallet.wood -= 55;
  wallet.stone -= 25;
  syncHostPersonalHud();
  w.spikesHp = w.spikesMaxHp;
  w.spikesGroup.visible = true;
  sfx.build();
  spawnFloatingText(w.pos.clone().add(w.dir.clone().multiplyScalar(3.5)).add(new THREE.Vector3(0, 2.5, 0)), '🔱 КОЛЬЯ УСТАНОВЛЕНЫ!', '#a3e635', '16px');
  updateUI();
}

function launchSortie(wallId) {
  const w = walls[wallId];
  if (!w || w.sortieCooldown > 0) return;

  // Берём пехоту ближнего боя с этой стены или рядом с ней во дворе
  const infantry = defenders.filter(d =>
    d.hp > 0 &&
    d.id !== state.possessedDefenderId &&
    d.unitClass !== 'archer' &&
    (d.wallId === wallId || d.pos.distanceTo(w.pos) < 18)
  ).slice(0, 6);

  if (infantry.length === 0) return;

  w.sortieCooldown = 18.0;
  w.gateOpenTimer = 6.0;
  sfx.warCry();
  spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 5.2, 0)), `${t('ftSortie')} (${infantry.length})!`, '#fb7185', '18px');

  const gateOut = w.pos.clone().add(w.dir.clone().multiplyScalar(4.2));
  gateOut.y = 0.05;

  infantry.forEach((def, idx) => {
    const spread = (idx - (infantry.length - 1) / 2) * 1.45;
    const outPos = gateOut.clone();
    if (wallId === 'north' || wallId === 'south') outPos.x += spread;
    else outPos.z += spread;

    def.pos.copy(outPos);
    def.targetPos.copy(outPos);
    def.waypoints = [outPos.clone()];
    def.order = 'CHARGE';
    def.sortieTimer = 14.0;
    def.sortieWallId = wallId;
    def.model.root.position.copy(outPos);
  });
  updateUI();
}


function triggerArrowVolley(wallId) {
  const w = walls[wallId];
  if (!w || w.volleyCooldown > 0) return;
  const archers = defenders.filter(d => d.hp > 0 && d.unitClass === 'archer' && (d.wallId === wallId || d.pos.distanceTo(w.pos) < 18));
  if (archers.length === 0) return;

  // Находим приоритетную цель на этой стороне или ближайшую к стене
  const sideEnemies = enemies.filter(e => e.hp > 0 && e.sideId === wallId);
  const pool = sideEnemies.length > 0 ? sideEnemies : enemies.filter(e => e.hp > 0);
  if (pool.length === 0) return;

  w.volleyCooldown = 18.0;
  sfx.bowShoot();
  setTimeout(() => sfx.bowShoot(), 110);
  spawnFloatingText(w.pos.clone().add(new THREE.Vector3(0, 5.4, 0)), `${t('ftVolley')} (${archers.length})`, '#fbbf24', '18px');

  archers.forEach((def, idx) => {
    const rank = getRankInfo(def.xp);
    const dmg = Math.round(34 * (1 + (state.smithyLvl - 1) * 0.35) * rank.dmgMult);
    for (let k = 0; k < 2; k++) {
      const target = pool[(idx * 2 + k) % pool.length];
      const origin = def.pos.clone().add(new THREE.Vector3(0, 1.85, 0));
      const tPos = target.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.4, 1.2, (Math.random() - 0.5) * 1.4));
      const dist = Math.max(8, origin.distanceTo(tPos));
      const ft = dist / 34;
      const vel = tPos.sub(origin).divideScalar(ft);
      vel.y += 0.5 * 14.0 * ft;
      setTimeout(() => fireArrow(origin, vel, true, dmg, def, false), k * 140 + (idx % 4) * 35);
    }
  });
  updateUI();
}

function repairAllWallsForOwner(ownerKey) {
  let repaired = 0;
  const wallet = net.role === 'SOLO' ? state : (net.wallets[ownerKey] || state);
  const owned = net.role === 'SOLO'
    ? Object.keys(walls)
    : Object.keys(net.wallAssignment).filter(wid => net.wallAssignment[wid] === ownerKey);
  owned.forEach(wid => {
    const w = walls[wid];
    while (w && w.hp < w.maxHp && wallet.wood >= 25 && wallet.stone >= 10) {
      wallet.wood -= 25;
      wallet.stone -= 10;
      w.hp = Math.min(w.maxHp, w.hp + 260);
      updateWallBreachVisual(w);
      repaired++;
    }
  });
  syncHostPersonalHud();
  if (repaired > 0) {
    sfx.build();
    spawnFloatingText(new THREE.Vector3(0, 8, 0), `🔨 +${repaired}`, '#4ade80', '16px');
    updateUI();
  }
}

function repairAllWalls() {
  if (net.role === 'CLIENT') { sendToHost({ type: 'CMD_UPGRADE', target: 'all_walls' }); return; }
  repairAllWallsForOwner(net.mySide);
}


// =========================================================================
// КАМЕРА RTS И КОНТРОЛЛЕР BANNERLORD FPS
// =========================================================================
const rtsCam = {
  angle: 0.65,
  pitch: 0.82,
  dist: 52,
  target: new THREE.Vector3(0, 2, 0),
  isRightDragging: false,
  rightDragMoved: false,
  rightDownX: 0,
  rightDownY: 0,
  lastX: 0,
  lastY: 0,
  isBoxSelecting: false,
  boxStartX: 0,
  boxStartY: 0,
  boxMoved: false
};

function updateRTSCamera() {
  rtsCam.target.y = 2;
  camera.position.set(
    rtsCam.target.x + Math.sin(rtsCam.angle) * Math.cos(rtsCam.pitch) * rtsCam.dist,
    rtsCam.target.y + Math.sin(rtsCam.pitch) * rtsCam.dist,
    rtsCam.target.z + Math.cos(rtsCam.angle) * Math.cos(rtsCam.pitch) * rtsCam.dist
  );
  camera.lookAt(rtsCam.target);
}

const fpsCtrl = {
  yaw: 0,
  pitch: -0.1,
  velX: 0,
  velZ: 0,
  velY: 0,
  bobPhase: 0,
  camRecoilPitch: 0,
  camRecoilRoll: 0,
  camShake: 0,
  onGround: true,
  attackDir: 'UP',
  swingDir: 'UP',
  mouseLeftDown: false,
  isCharging: false,
  chargeProgress: 0,
  bowCooldown: 0,
  bowHoldTime: 0,
  isBlocking: false,
  blockStartTime: 0,
  mouseSens: 1.0,
  swingAnim: 0,
  nearLadder: null,
  nearBallistaWall: null
};

const fpViewGroup = new THREE.Group();
camera.add(fpViewGroup);
scene.add(camera);

const fpBowMesh = new THREE.Group();
const fpBowArc = new THREE.Mesh(
  new THREE.TorusGeometry(0.36, 0.022, 8, 20, Math.PI),
  new THREE.MeshStandardMaterial({ color: 0x78350f })
);
fpBowArc.rotation.z = -Math.PI / 2;
fpBowMesh.add(fpBowArc);
const fpArrow = new THREE.Mesh(
  new THREE.CylinderGeometry(0.012, 0.012, 0.75, 6),
  new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
);
fpArrow.rotation.x = Math.PI / 2;
fpArrow.position.set(0, 0, -0.2);
fpBowMesh.add(fpArrow);
fpBowMesh.position.set(0.28, -0.22, -0.55);
fpViewGroup.add(fpBowMesh);

const fpSwordMesh = new THREE.Group();
const fpBlade = new THREE.Mesh(
  new THREE.BoxGeometry(0.04, 0.78, 0.1),
  new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.2 })
);
fpBlade.position.y = 0.35;
fpSwordMesh.add(fpBlade);
const fpGuard = new THREE.Mesh(
  new THREE.BoxGeometry(0.24, 0.04, 0.06),
  new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.7 })
);
fpSwordMesh.add(fpGuard);
fpSwordMesh.position.set(0.38, -0.35, -0.55);
fpSwordMesh.rotation.x = -0.3;
fpViewGroup.add(fpSwordMesh);

const fpSpearMesh = new THREE.Group();
const fpSpearShaft = new THREE.Mesh(
  new THREE.CylinderGeometry(0.022, 0.026, 1.45, 8),
  new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.75 })
);
fpSpearShaft.rotation.x = Math.PI / 2;
fpSpearShaft.position.z = -0.22;
fpSpearMesh.add(fpSpearShaft);
const fpSpearTip = new THREE.Mesh(
  new THREE.ConeGeometry(0.055, 0.28, 6),
  new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.88, roughness: 0.2 })
);
fpSpearTip.rotation.x = -Math.PI / 2;
fpSpearTip.position.z = -1.02;
fpSpearMesh.add(fpSpearTip);
fpSpearMesh.position.set(0.34, -0.26, -0.35);
fpSpearMesh.visible = false;
fpViewGroup.add(fpSpearMesh);

const fpAxeMesh = new THREE.Group();
const fpAxeHaft = new THREE.Mesh(
  new THREE.CylinderGeometry(0.026, 0.03, 1.05, 8),
  new THREE.MeshStandardMaterial({ color: 0x5c3618, roughness: 0.8 })
);
fpAxeHaft.position.y = 0.22;
fpAxeMesh.add(fpAxeHaft);
const fpAxeBlade = new THREE.Mesh(
  new THREE.BoxGeometry(0.05, 0.34, 0.32),
  new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.85, roughness: 0.22 })
);
fpAxeBlade.position.set(0, 0.58, -0.14);
fpAxeMesh.add(fpAxeBlade);
const fpAxeSpike = new THREE.Mesh(
  new THREE.ConeGeometry(0.04, 0.2, 6),
  new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.2 })
);
fpAxeSpike.position.set(0, 0.82, 0);
fpAxeMesh.add(fpAxeSpike);
fpAxeMesh.position.set(0.4, -0.36, -0.56);
fpAxeMesh.rotation.x = -0.28;
fpAxeMesh.visible = false;
fpViewGroup.add(fpAxeMesh);

function getActiveFpMeleeMesh(def) {
  if (!def) return fpSwordMesh;
  if (def.unitClass === 'voivode') return fpAxeMesh;
  if (def.unitClass === 'spearman') return fpSpearMesh;
  return fpSwordMesh;
}

const fpShieldGroup = new THREE.Group();
const fpShieldMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(0.25, 0.25, 0.04, 16),
  new THREE.MeshStandardMaterial({ map: allyShieldTex, roughness: 0.55, metalness: 0.3 })
);
fpShieldMesh.rotation.x = Math.PI / 2;
fpShieldGroup.add(fpShieldMesh);
fpShieldGroup.position.set(-0.46, -0.44, -0.58);
fpViewGroup.add(fpShieldGroup);
fpViewGroup.visible = false;

function stickArrowInPlayerShield() {
  if (fpShieldGroup.children.length > 6) {
    fpShieldGroup.remove(fpShieldGroup.children[1]);
  }
  const stuckArrow = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.55, 6),
    new THREE.MeshBasicMaterial({ color: 0xd97706 })
  );
  stuckArrow.rotation.x = Math.PI / 2 + (Math.random() - 0.5) * 0.3;
  stuckArrow.rotation.z = (Math.random() - 0.5) * 0.3;
  stuckArrow.position.set((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35, -0.24);
  fpShieldGroup.add(stuckArrow);
}

function enterFirstPerson(defenderId = null) {
  const fallbackId = state.selectedDefenderIds.length > 0 ? state.selectedDefenderIds[0] : null;
  let targetDef = defenders.find(d => d.id === (defenderId || fallbackId) && d.hp > 0 && canControlDefender(d));
  if (!targetDef) targetDef = defenders.find(d => d.hp > 0 && canControlDefender(d) && !net.remotePeers.some(p => p.defId === d.id));
  if (!targetDef) return;

  if (state.paused) {
    state.paused = false;
    const pBtn = document.getElementById('btn-pause');
    if (pBtn) pBtn.textContent = '⏸';
    const sm = document.getElementById('settings-modal');
    if (sm) sm.classList.add('hidden');
  }
  state.mode = 'FPS';
  state.possessedDefenderId = targetDef.id;
  if (net.role === 'CLIENT') sendToHost({ type: 'CMD_FPS_CLAIM', id: targetDef.id });
  state.selectedDefenderIds = [targetDef.id];
  state.manningBallistaWallId = null;

  targetDef.model.root.visible = false;
  targetDef.badgeEl.style.display = 'none';

  fpsCtrl.yaw = targetDef.yaw;
  fpsCtrl.pitch = -0.12;
  camera.position.set(targetDef.pos.x, targetDef.pos.y + 1.85, targetDef.pos.z);
  camera.rotation.set(fpsCtrl.pitch, fpsCtrl.yaw, 0, 'YXZ');
  fpsCtrl.mouseLeftDown = false;
  fpsCtrl.isCharging = false;
  fpsCtrl.chargeProgress = 0;
  fpsCtrl.isBlocking = false;

  while (fpShieldGroup.children.length > 1) {
    fpShieldGroup.remove(fpShieldGroup.children[1]);
  }

  fpViewGroup.visible = true;
  fpBowMesh.visible = (targetDef.unitClass === 'archer');
  fpSwordMesh.visible = (targetDef.unitClass === 'swordsman');
  fpSpearMesh.visible = (targetDef.unitClass === 'spearman');
  fpAxeMesh.visible = (targetDef.unitClass === 'voivode');
  fpShieldGroup.visible = (targetDef.unitClass !== 'archer' && targetDef.shieldHp > 0);

  document.getElementById('rts-hud').classList.add('hidden');
  document.getElementById('single-unit-panel').classList.add('hidden');
  document.getElementById('squad-panel').classList.add('hidden');
  document.getElementById('fps-hud').classList.remove('hidden');
  document.getElementById('mode-icon').textContent = '🦅';
  document.getElementById('mode-text').textContent = t('modeRts');
  document.getElementById('bow-spread-ring').style.display = targetDef.unitClass === 'archer' ? 'block' : 'none';
  document.getElementById('fps-controls-hint').innerHTML = targetDef.unitClass === 'archer'
    ? t('fpsBowHint')
    : t('fpsMeleeHint');

  advanceTutorial(0);
  try { canvas.requestPointerLock?.(); } catch (err) {}
  updateUI();
}

function exitFirstPerson() {
  if (state.mode !== 'FPS') return;
  const def = defenders.find(d => d.id === state.possessedDefenderId);
  if (def && def.hp > 0) {
    def.model.root.visible = true;
    def.badgeEl.style.display = 'flex';
    def.targetPos.copy(def.pos);
    def.waypoints = [def.pos.clone()];
  }
  defenders.forEach(d => { d.followHero = false; });
  state.mode = 'RTS';
  if (net.role === 'CLIENT' && state.possessedDefenderId) sendToHost({ type: 'CMD_FPS_RELEASE', id: state.possessedDefenderId });
  state.possessedDefenderId = null;
  state.manningBallistaWallId = null;
  fpViewGroup.visible = false;

  camera.rotation.order = 'XYZ';
  camera.rotation.set(0, 0, 0);
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock?.();
  }
  document.getElementById('fps-hud').classList.add('hidden');
  document.getElementById('rts-hud').classList.remove('hidden');
  document.getElementById('mode-icon').textContent = '⚔️';
  document.getElementById('mode-text').textContent = t('modeFps');
  updateSelectionVisuals();
  updateUI();
}

function triggerFirstPersonInteract() {
  const def = defenders.find(d => d.id === state.possessedDefenderId);
  if (!def || def.hp <= 0) return;

  if (fpsCtrl.nearLadder) {
    knockDownLadder(fpsCtrl.nearLadder, def);
    grantDefenderXp(def, 25);
    return;
  }

  if (fpsCtrl.nearGateWall) {
    fpsCtrl.nearGateWall.gateOpenTimer = 8.0;
    sfx.build();
    spawnFloatingText(fpsCtrl.nearGateWall.pos.clone().add(new THREE.Vector3(0, 4.2, 0)), t('ftGates'), '#34d399', '15px');
    return;
  }

  if (state.manningBallistaWallId) {
    state.manningBallistaWallId = null;
    fpViewGroup.visible = true;
    spawnFloatingText(def.pos.clone().add(new THREE.Vector3(0, 2.3, 0)), 'Вы оставили баллисту', '#94a3b8', '13px');
    return;
  } else if (fpsCtrl.nearBallistaWall) {
    state.manningBallistaWallId = fpsCtrl.nearBallistaWall.id;
    fpViewGroup.visible = false;
    spawnFloatingText(def.pos.clone().add(new THREE.Vector3(0, 2.3, 0)), '🏹 УПРАВЛЕНИЕ БАЛЛИСТОЙ! (ЛКМ — залп)', '#38bdf8', '15px');
    return;
  }

  if (def.unitClass === 'voivode' && state.voivodeCryCooldown <= 0) {
    state.voivodeCryCooldown = 16.0;
    state.warCryTimer = 8.0;
    sfx.warCry();
    spawnFloatingText(def.pos.clone().add(new THREE.Vector3(0, 2.8, 0)), '👑 БОЕВОЙ КЛИЧ ВОЕВОДЫ! (+Скорость и Лечение)', '#facc15', '18px');
    defenders.forEach(ally => {
      if (ally.hp > 0 && ally.pos.distanceTo(def.pos) < 16) {
        ally.hp = Math.min(ally.maxHp, ally.hp + 45);
      }
    });
    return;
  }

  sfx.swordSwing();
  const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0, fpsCtrl.yaw, 0));
  enemies.forEach(e => {
    if (e.hp > 0 && e.pos.distanceTo(def.pos) < 3.0) {
      const toE = e.pos.clone().sub(def.pos).normalize();
      if (forward.dot(toE) > 0.4) {
        e.pos.addScaledVector(forward, 3.2);
        damageEnemy(e, 14, false, def);
        spawnFloatingText(e.pos.clone().add(new THREE.Vector3(0, 2.0, 0)), t('ftKick'), '#38bdf8', '14px');
      }
    }
  });
}

function releaseFpsAttack() {
  const def = defenders.find(d => d.id === state.possessedDefenderId);
  if (!def || def.hp <= 0) return;

  if (state.manningBallistaWallId) {
    const w = walls[state.manningBallistaWallId];
    if (w && w.ballistaCooldown <= 0) {
      w.ballistaCooldown = 2.2;
      const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(fpsCtrl.pitch, fpsCtrl.yaw, 0, 'YXZ'));
      const origin = camera.position.clone().add(dir.clone().multiplyScalar(1.4));
      const vel = dir.clone().multiplyScalar(72);
      const dmg = Math.round(165 * (1 + (state.smithyLvl - 1) * 0.35));
      if (net.role === 'CLIENT') {
        sendToHost({ type: 'CMD_FPS_ARROW', id: def.id, ox: origin.x, oy: origin.y, oz: origin.z, vx: vel.x, vy: vel.y, vz: vel.z, dmg, bolt: true });
      }
      fireArrow(origin, vel, true, dmg, def, true);
      sfx.ballistaFire();
    }
    fpsCtrl.isCharging = false;
    fpsCtrl.chargeProgress = 0;
    return;
  }

  const rank = getRankInfo(def.xp);
  const dmgMult = (1 + (state.smithyLvl - 1) * 0.35) * rank.dmgMult;

  if (def.unitClass === 'archer') {
    const p = Math.max(0, Math.min(1, fpsCtrl.chargeProgress));
    // При спаме (p < 0.2): дальность резко падает (стрела падает под ноги), урон минимальный (4-7)
    const speed = 10 + Math.pow(p, 1.35) * 64;
    const spreadAmt = (1 - p) * 0.065 + (fpsCtrl.bowHoldTime > 2.2 ? 0.028 : 0);
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(
      fpsCtrl.pitch + (Math.random() - 0.5) * spreadAmt,
      fpsCtrl.yaw + (Math.random() - 0.5) * spreadAmt,
      0, 'YXZ'
    ));
    const origin = camera.position.clone().add(dir.clone().multiplyScalar(0.8));
    const vel = dir.clone().multiplyScalar(speed);
    const dmg = Math.max(4, Math.round((4 + 52 * Math.pow(p, 1.65)) * dmgMult));

    fpsCtrl.bowCooldown = 0.18 / Math.sqrt(rank.atkSpeed); // Быстрое наложение следующей стрелы
    fpsCtrl.bowHoldTime = 0;
    fpsCtrl.camRecoilPitch += 0.028 * Math.max(0.2, p);
    if (net.role === 'CLIENT') {
      sendToHost({ type: 'CMD_FPS_ARROW', id: def.id, ox: origin.x, oy: origin.y, oz: origin.z, vx: vel.x, vy: vel.y, vz: vel.z, dmg, bolt: false });
    }
    fireArrow(origin, vel, true, dmg, def, false);
    sfx.bowShoot();
  } else {
    sfx.swordSwing();
    fpsCtrl.swingAnim = 1.0;
    fpsCtrl.swingDir = fpsCtrl.attackDir;
    fpsCtrl.camRecoilPitch -= 0.03;
    fpsCtrl.camRecoilRoll += (fpsCtrl.swingDir === 'LEFT' ? 0.035 : (fpsCtrl.swingDir === 'RIGHT' ? -0.035 : 0));

    const baseDmg = def.unitClass === 'voivode' ? 66 : (def.unitClass === 'spearman' ? 48 : 46);
    const playerSpeed = Math.hypot(fpsCtrl.velX, fpsCtrl.velZ);
    const speedBonus = 1 + Math.min(0.45, playerSpeed * 0.042);
    const dmg = Math.round(baseDmg * dmgMult * speedBonus);
    const wType = (def.unitClass === 'voivode' || def.unitClass === 'spearman') ? 'BLUNT' : 'SLASH';
    const reach = (def.unitClass === 'voivode' || def.unitClass === 'spearman') ? 4.2 : 3.6;
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(0, fpsCtrl.yaw, 0));
    const isHead = (fpsCtrl.attackDir === 'UP' && Math.random() < 0.45);

    if (net.role === 'CLIENT') {
      sendToHost({ type: 'CMD_FPS_MELEE', id: def.id, fx: forward.x, fz: forward.z, dmg, isHead, wType, reach });
    } else {
      let hitAny = false;
      enemies.forEach(e => {
        if (e.hp <= 0) return;
        const toEnemy = e.pos.clone().sub(def.pos);
        const dist = toEnemy.length();
        if (dist < reach) {
          toEnemy.y = 0;
          toEnemy.normalize();
          if (forward.dot(toEnemy) > 0.42) {
            const antiSiege = (def.unitClass === 'spearman' && (e.type === 'ram' || e.type === 'siegetower')) ? 2.2 : 1.0;
            damageEnemy(e, Math.round(dmg * antiSiege), isHead, def, false, forward, wType);
            hitAny = true;
          }
        }
      });
      if (hitAny) {
        sfx.swordHit();
        fpsCtrl.camShake = 0.06;
      }
    }
  }

  fpsCtrl.isCharging = false;
  fpsCtrl.chargeProgress = 0;
}

function issueOrderToSelected(orderCode) {
  state.squadOrder = orderCode;
  const targets = state.selectedDefenderIds.length > 0
    ? defenders.filter(d => d.hp > 0 && canControlDefender(d) && state.selectedDefenderIds.includes(d.id))
    : defenders.filter(d => d.hp > 0 && canControlDefender(d));

  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_ORDER', ids: targets.map(d => d.id), order: orderCode });
  }
  targets.forEach(d => { d.order = orderCode; d.followHero = false; });
  sfx.order();

  const labelMap = {
    HOLD: t('ftOrdHold'),
    FIRE: t('ftOrdFire'),
    CHARGE: t('ftOrdCharge')
  };
  const colorMap = { HOLD: '#38bdf8', FIRE: '#fbbf24', CHARGE: '#f87171' };
  const anchor = targets[0] ? targets[0].pos.clone().add(new THREE.Vector3(0, 2.6, 0)) : new THREE.Vector3(0, 6, 0);
  spawnFloatingText(anchor, labelMap[orderCode], colorMap[orderCode], '16px');
  updateUI();
}

function issueFollowMe() {
  const hero = defenders.find(d => d.id === state.possessedDefenderId && d.hp > 0)
    || defenders.find(d => state.selectedDefenderIds.includes(d.id) && d.hp > 0);
  if (!hero) return;
  const nearby = defenders
    .filter(d => d.hp > 0 && canControlDefender(d) && d.id !== hero.id && d.pos.distanceTo(hero.pos) < 22)
    .sort((a, b) => a.pos.distanceTo(hero.pos) - b.pos.distanceTo(hero.pos))
    .slice(0, 8);
  if (nearby.length === 0) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_MOVE', ids: nearby.map(d => d.id), x: hero.pos.x, y: hero.pos.y > 2.4 ? 3.8 : 0.05, z: hero.pos.z });
    sendToHost({ type: 'CMD_ORDER', ids: nearby.map(d => d.id), order: 'CHARGE' });
  }
  nearby.forEach(d => {
    d.followHero = true;
    d.order = 'CHARGE';
  });
  sfx.warCry();
  spawnFloatingText(hero.pos.clone().add(new THREE.Vector3(0, 2.7, 0)), `${t('ftFollow')} (${nearby.length})`, '#34d399', '16px');
  updateUI();
}

function moveSelectedToPoint(hitPoint, onWall) {
  const selected = defenders.filter(d => d.hp > 0 && canControlDefender(d) && state.selectedDefenderIds.includes(d.id));
  if (selected.length === 0) return;
  if (net.role === 'CLIENT') {
    const yGoal = (onWall === 'wall' || onWall === 'tower') ? 3.8 : 0.05;
    sendToHost({ type: 'CMD_MOVE', ids: selected.map(d => d.id), x: hitPoint.x, y: yGoal, z: hitPoint.z });
    moveMarker.position.set(hitPoint.x, (onWall ? 3.9 : 0.12), hitPoint.z);
    moveMarker.visible = true;
    moveMarkerTimer = 1.1;
    sfx.order();
    return;
  }

  const count = selected.length;
  const form = state.formation || 'LINE';
  const cols = form === 'SHIELD_WALL' ? Math.min(count, 6) : Math.ceil(Math.sqrt(count));
  const spacing = form === 'SHIELD_WALL' ? 1.25 : 1.85;

  selected.forEach((def, idx) => {
    const tp = hitPoint.clone();
    if (onWall === 'wall') {
      const isNS = Math.abs(hitPoint.z) >= Math.abs(hitPoint.x);
      const col = Math.floor(idx / 2);
      const row = idx % 2;
      const stepAlong = form === 'SHIELD_WALL' ? 1.25 : 1.65;
      const along = (col - (Math.ceil(count / 2) - 1) / 2) * stepAlong;
      const across = (row - 0.5) * 1.45;
      if (isNS) {
        tp.x = Math.max(-14.5, Math.min(14.5, hitPoint.x + along));
        tp.z = (hitPoint.z < 0 ? -16.6 : 16.6) + across * 0.4;
      } else {
        tp.z = Math.max(-14.5, Math.min(14.5, hitPoint.z + along));
        tp.x = (hitPoint.x < 0 ? -16.6 : 16.6) + across * 0.4;
      }
      tp.y = 3.8;
    } else {
      let offsetX = 0, offsetZ = 0;
      if (form === 'WEDGE') {
        const rank = Math.floor((-1 + Math.sqrt(1 + 8 * idx)) / 2);
        const firstInRank = (rank * (rank + 1)) / 2;
        const posInRank = idx - firstInRank;
        offsetX = (posInRank - rank * 0.5) * 1.6;
        offsetZ = rank * 1.5;
      } else {
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        offsetX = (col - (cols - 1) / 2) * spacing;
        offsetZ = (row - (Math.ceil(count / cols) - 1) / 2) * spacing;
      }
      tp.x = Math.max(-19.6, Math.min(19.6, tp.x + offsetX));
      tp.z = Math.max(-19.6, Math.min(19.6, tp.z + offsetZ));
      const isTowerArea = (onWall === 'tower') || (Math.abs(tp.x) > 14.8 && Math.abs(tp.z) > 14.8);
      tp.y = isTowerArea ? 3.8 : 0.05;
    }
    resolveEntityCollisions(tp, 0.55, false);
    def.followHero = false;
    def.targetPos.copy(tp);
    def.waypoints = buildDefenderWaypoints(def.pos, tp);
  });

  moveMarker.position.set(hitPoint.x, (onWall ? 3.9 : 0.12), hitPoint.z);
  moveMarker.visible = true;
  moveMarkerTimer = 1.1;
  sfx.order();
}

function handleDefenderDeath(d) {
  d.hp = 0;
  state.waveFallen.push({
    name: d.name,
    unitClass: d.unitClass,
    rank: getRankInfo(d.xp).name,
    wallName: walls[d.wallId]?.name || 'Крепость'
  });
  const cmIdx = clickableMeshes.indexOf(d.hitMesh);
  if (cmIdx !== -1) clickableMeshes.splice(cmIdx, 1);
  d.badgeEl.remove();
  scene.remove(d.model.root);
  walls[d.wallId].occupants[d.slotIdx] = null;
  if (state.possessedDefenderId === d.id) exitFirstPerson();
  updateSelectionVisuals();
}

function updateFPSPlayer(dt, elapsed) {
    const def = defenders.find(d => d.id === state.possessedDefenderId);
    if (!def || def.hp <= 0) {
      exitFirstPerson();
    } else {
      const rank = getRankInfo(def.xp);

      if (state.manningBallistaWallId) {
        const w = walls[state.manningBallistaWallId];
        const bWorldPos = new THREE.Vector3(0, 5.4, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), w.rotY).add(w.pos);
        camera.position.copy(bWorldPos);
        camera.rotation.set(fpsCtrl.pitch, fpsCtrl.yaw, 0, 'YXZ');
        w.ballistaGroup.rotation.y = fpsCtrl.yaw - w.rotY;
      } else {
        const isSprinting = (keys['ShiftLeft'] || keys['ShiftRight']) && !fpsCtrl.isBlocking && !fpsCtrl.isCharging;
        const maxSpeed = isSprinting ? 11.2 : (fpsCtrl.isBlocking ? 4.8 : 7.6);
        const fwd = new THREE.Vector3(-Math.sin(fpsCtrl.yaw), 0, -Math.cos(fpsCtrl.yaw));
        const rgt = new THREE.Vector3(Math.cos(fpsCtrl.yaw), 0, -Math.sin(fpsCtrl.yaw));
        const inputDir = new THREE.Vector3();
        let strafeSign = 0;
        if (keys['KeyW']) inputDir.add(fwd);
        if (keys['KeyS']) inputDir.sub(fwd);
        if (keys['KeyD']) { inputDir.add(rgt); strafeSign += 1; }
        if (keys['KeyA']) { inputDir.sub(rgt); strafeSign -= 1; }
        if (inputDir.lengthSq() > 0) inputDir.normalize();

        const accel = fpsCtrl.onGround ? 44 : 14;
        const friction = fpsCtrl.onGround ? 9.5 : 2.0;
        fpsCtrl.velX += (inputDir.x * maxSpeed - fpsCtrl.velX) * Math.min(1, accel * dt);
        fpsCtrl.velZ += (inputDir.z * maxSpeed - fpsCtrl.velZ) * Math.min(1, accel * dt);
        if (inputDir.lengthSq() === 0) {
          const damp = Math.exp(-friction * dt);
          fpsCtrl.velX *= damp;
          fpsCtrl.velZ *= damp;
        }

        const wasOutside = Math.max(Math.abs(def.pos.x), Math.abs(def.pos.z)) > 18.4 && def.pos.y < 2.4;
        const lim = (def.pos.y > 2.4) ? 18.6 : 52;
        def.pos.x = Math.max(-lim, Math.min(lim, def.pos.x + fpsCtrl.velX * dt));
        def.pos.z = Math.max(-lim, Math.min(lim, def.pos.z + fpsCtrl.velZ * dt));
        resolveEntityCollisions(def.pos, 0.55, wasOutside, true);

        const floorY = getFloorHeight(def.pos.x, def.pos.z, def.pos.y);

        if (keys['Space'] && fpsCtrl.onGround) {
          fpsCtrl.velY = 7.8;
          fpsCtrl.onGround = false;
        }
        fpsCtrl.velY -= 19.5 * dt;
        def.pos.y += fpsCtrl.velY * dt;
        if (def.pos.y <= floorY) {
          if (!fpsCtrl.onGround && fpsCtrl.velY < -4) fpsCtrl.camShake = 0.035;
          def.pos.y = floorY;
          fpsCtrl.velY = 0;
          fpsCtrl.onGround = true;
        }

        const horizSpeed = Math.hypot(fpsCtrl.velX, fpsCtrl.velZ);
        const speedNorm = Math.min(1.2, horizSpeed / 7.6);
        if (fpsCtrl.onGround && horizSpeed > 0.4) {
          fpsCtrl.bobPhase += horizSpeed * dt * 1.65;
        }
        const bobY = Math.sin(fpsCtrl.bobPhase) * 0.06 * speedNorm;
        const bobX = Math.cos(fpsCtrl.bobPhase * 0.5) * 0.03 * speedNorm;

        fpsCtrl.camRecoilPitch *= Math.exp(-10 * dt);
        fpsCtrl.camRecoilRoll *= Math.exp(-10 * dt);
        fpsCtrl.camShake = Math.max(0, fpsCtrl.camShake - dt * 0.25);
        const shakeX = (Math.random() - 0.5) * fpsCtrl.camShake;
        const shakeY = (Math.random() - 0.5) * fpsCtrl.camShake;

        const targetFov = (def.unitClass === 'archer' && fpsCtrl.isCharging) ? (56 - fpsCtrl.chargeProgress * 9) : (isSprinting ? 61 : 56);
        if (Math.abs(camera.fov - targetFov) > 0.1) {
          camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
          camera.updateProjectionMatrix();
        }

        def.yaw = fpsCtrl.yaw;
        def.isBlocking = fpsCtrl.isBlocking;
        def.model.root.position.copy(def.pos);
        def.model.root.rotation.y = def.yaw;
        camera.position.set(def.pos.x + rgt.x * bobX + shakeX, def.pos.y + 1.85 + bobY + shakeY, def.pos.z + rgt.z * bobX);
        camera.rotation.set(
          fpsCtrl.pitch + fpsCtrl.camRecoilPitch,
          fpsCtrl.yaw,
          fpsCtrl.camRecoilRoll - strafeSign * 0.022 * speedNorm,
          'YXZ'
        );
      }

      fpsCtrl.nearLadder = def.pos.y > 2.4 ? (ladders.find(l => l.pos.distanceTo(def.pos) < 5.4) || null) : null;
      fpsCtrl.nearBallistaWall = def.pos.y > 2.4 ? (Object.values(walls).find(w => w.hasBallista && w.pos.distanceTo(def.pos) < 4.5) || null) : null;
      fpsCtrl.nearGateWall = def.pos.y < 2.4 ? (Object.values(walls).find(w => w.hp > 0 && Math.hypot(def.pos.x - w.pos.x, def.pos.z - w.pos.z) < 4.8) || null) : null;

      const promptEl = document.getElementById('interact-prompt');
      if (fpsCtrl.nearLadder) {
        promptEl.textContent = t('prLadder');
        promptEl.classList.remove('hidden');
      } else if (fpsCtrl.nearGateWall && fpsCtrl.nearGateWall.gateOpenTimer <= 0) {
        promptEl.textContent = t('prGate');
        promptEl.classList.remove('hidden');
      } else if (state.manningBallistaWallId) {
        promptEl.textContent = t('prBallistaOn');
        promptEl.classList.remove('hidden');
      } else if (fpsCtrl.nearBallistaWall) {
        promptEl.textContent = t('prBallistaSit');
        promptEl.classList.remove('hidden');
      } else if (def.unitClass === 'voivode' && state.voivodeCryCooldown <= 0) {
        promptEl.textContent = t('prCry');
        promptEl.classList.remove('hidden');
      } else {
        promptEl.classList.add('hidden');
      }

      if (fpsCtrl.bowCooldown > 0) fpsCtrl.bowCooldown = Math.max(0, fpsCtrl.bowCooldown - dt);
      if (def.unitClass === 'archer') {
        fpArrow.visible = (fpsCtrl.bowCooldown <= 0.05);
        if (fpsCtrl.mouseLeftDown && !fpsCtrl.isCharging && !fpsCtrl.isBlocking && fpsCtrl.bowCooldown <= 0) {
          fpsCtrl.isCharging = true;
          fpsCtrl.chargeProgress = 0;
          fpsCtrl.bowHoldTime = 0;
        }
      }
      if (fpsCtrl.isCharging) {
        const cryBonus = state.warCryTimer > 0 ? 1.35 : 1.0;
        // Натяжение лука как в Bannerlord (~0.85 сек до полного натяга)
        const chargeRate = (def.unitClass === 'archer' ? 1.15 : 2.5) * rank.atkSpeed * cryBonus;
        fpsCtrl.chargeProgress = Math.min(1.0, fpsCtrl.chargeProgress + chargeRate * dt);
        if (def.unitClass === 'archer' && fpsCtrl.chargeProgress >= 0.99) {
          fpsCtrl.bowHoldTime += dt;
        }
      } else {
        fpsCtrl.bowHoldTime = 0;
      }
      document.getElementById('fps-charge-bar').style.width = `${fpsCtrl.chargeProgress * 100}%`;

      if (def.unitClass === 'archer') {
        const ringEl = document.getElementById('bow-spread-ring');
        const overdraw = fpsCtrl.bowHoldTime > 2.2 ? Math.sin(elapsed * 26) * 0.14 + 0.35 : 0;
        const ringScale = Math.max(0.28, 1.85 - fpsCtrl.chargeProgress * 1.52 + overdraw);
        ringEl.style.transform = `translate(-50%, -50%) scale(${ringScale})`;
        ringEl.style.borderColor = fpsCtrl.chargeProgress >= 0.98 ? (overdraw > 0 ? '#f87171' : '#34d399') : 'rgba(252, 211, 77, 0.75)';
        fpArrow.position.z = -0.2 + fpsCtrl.chargeProgress * 0.3;
        const bowSway = Math.sin(elapsed * 2.5) * 0.008;
        fpBowMesh.position.set(0.28 - fpsCtrl.chargeProgress * 0.08 + bowSway, -0.22 + fpsCtrl.chargeProgress * 0.04, -0.55 + fpsCtrl.chargeProgress * 0.06);
      } else {
        const idleSway = Math.sin(elapsed * 2.3) * 0.015;
        const wMesh = getActiveFpMeleeMesh(def);
        if (def.unitClass === 'spearman') {
          if (fpsCtrl.swingAnim > 0) {
            fpsCtrl.swingAnim = Math.max(0, fpsCtrl.swingAnim - 4.6 * dt);
            const t = 1 - fpsCtrl.swingAnim;
            const thrust = Math.sin(t * Math.PI);
            wMesh.position.set(0.3 - thrust * 0.12, -0.24 + thrust * 0.06, -0.32 - thrust * 0.58);
            wMesh.rotation.set(-0.08 * thrust, 0.08 * thrust, 0);
          } else if (fpsCtrl.isCharging) {
            const cp = fpsCtrl.chargeProgress;
            wMesh.position.set(0.36, -0.28, -0.28 + cp * 0.24);
            wMesh.rotation.set(0.06 * cp, 0, 0);
          } else {
            wMesh.position.set(0.34, -0.26 + idleSway, -0.35);
            wMesh.rotation.set(idleSway, 0, 0);
          }
        } else if (fpsCtrl.swingAnim > 0) {
          fpsCtrl.swingAnim = Math.max(0, fpsCtrl.swingAnim - (def.unitClass === 'voivode' ? 3.8 : 4.4) * dt);
          const t = 1 - fpsCtrl.swingAnim;
          const sWave = Math.sin(t * Math.PI);
          if (fpsCtrl.swingDir === 'LEFT') {
            wMesh.position.set(0.38 - t * 0.72, -0.25, -0.55 - sWave * 0.14);
            wMesh.rotation.set(-0.9 * sWave, 0.8 - t * 2.1, 1.2);
          } else if (fpsCtrl.swingDir === 'RIGHT') {
            wMesh.position.set(-0.34 + t * 0.75, -0.25, -0.55 - sWave * 0.14);
            wMesh.rotation.set(-0.9 * sWave, -0.8 + t * 2.1, -1.2);
          } else if (fpsCtrl.swingDir === 'DOWN') {
            wMesh.position.set(0.32, -0.3 + sWave * 0.05, -0.52 - sWave * 0.42);
            wMesh.rotation.set(-1.35, 0, 0);
          } else {
            wMesh.position.set(0.36, -0.15 - t * 0.35, -0.55 - sWave * 0.15);
            wMesh.rotation.set(0.5 - t * 2.1, 0, 0);
          }
        } else if (fpsCtrl.isCharging) {
          const cp = fpsCtrl.chargeProgress;
          if (fpsCtrl.attackDir === 'LEFT') {
            wMesh.position.set(0.38 + cp * 0.16, -0.28 + cp * 0.08, -0.55);
            wMesh.rotation.set(-0.2, -0.6 * cp, -0.7 * cp);
          } else if (fpsCtrl.attackDir === 'RIGHT') {
            wMesh.position.set(0.38 - cp * 0.58, -0.28 + cp * 0.08, -0.55);
            wMesh.rotation.set(-0.2, 0.7 * cp, 0.8 * cp);
          } else if (fpsCtrl.attackDir === 'DOWN') {
            wMesh.position.set(0.35, -0.34, -0.55 + cp * 0.18);
            wMesh.rotation.set(-1.25 * cp, 0, 0);
          } else {
            wMesh.position.set(0.36, -0.35 + cp * 0.25, -0.55 + cp * 0.08);
            wMesh.rotation.set(-0.3 + 0.9 * cp, 0, 0);
          }
        } else {
          wMesh.position.set(0.38, -0.35 + idleSway, -0.55);
          wMesh.rotation.set(-0.3 + idleSway, 0, 0);
        }
        fpShieldGroup.visible = (def.shieldHp > 0 && !state.manningBallistaWallId);
        const targetSX = fpsCtrl.isBlocking ? -0.18 : -0.48;
        const targetSY = fpsCtrl.isBlocking ? -0.24 : -0.44 + idleSway;
        fpShieldGroup.position.x += (targetSX - fpShieldGroup.position.x) * Math.min(1, dt * 14);
        fpShieldGroup.position.y += (targetSY - fpShieldGroup.position.y) * Math.min(1, dt * 14);
        fpShieldGroup.position.z = fpsCtrl.isBlocking ? -0.52 : -0.58;
      }
    }
}


let botTickTimer = 0;
function updateBotGovernor(dt) {
  if (net.role !== 'HOST' || !state.botWalls || state.botWalls.length === 0) return;
  botTickTimer -= dt;
  if (botTickTimer > 0) return;
  botTickTimer = 2.0;

  state.botWalls.forEach(wid => {
    const w = walls[wid];
    if (!w) return;
    if (w.hp < w.maxHp * 0.65) {
      w.hp = Math.min(w.maxHp, w.hp + 95);
      updateWallBreachVisual(w);
    }
    const occ = w.occupants.filter(o => o !== null).length;
    if (!state.waveActive && occ < 9) {
      hireDefender(wid, occ % 2 === 0 ? 'archer' : 'swordsman', 'BOT');
    }
    if (state.waveActive) {
      const nearEnemies = enemies.filter(e => e.hp > 0 && e.sideId === wid && e.pos.distanceTo(w.pos) < 26);
      if (nearEnemies.length >= 4 && w.volleyCooldown <= 0) triggerArrowVolley(wid);
      if (nearEnemies.some(e => e.type === 'ram') && w.sortieCooldown <= 0) launchSortie(wid);
    }
  });
}

function updateSimulation(dt, elapsed) {
  updateBotGovernor(dt);
  const curW = WEATHER_MODES[weatherIdx];
  if (rainLines.visible) {
    const posArr = rainGeo.attributes.position.array;
    for (let i = 0; i < rainCount; i++) {
      const idx = i * 6;
      posArr[idx + 1] -= 42 * dt;
      posArr[idx + 4] -= 42 * dt;
      if (posArr[idx + 1] < 0) {
        const ry = 36 + Math.random() * 14;
        posArr[idx + 1] = ry;
        posArr[idx + 4] = ry - 1.35;
      }
    }
    rainGeo.attributes.position.needsUpdate = true;
    lightningTimer -= dt;
    if (lightningTimer <= 0) {
      lightningTimer = 4.5 + Math.random() * 7;
      dirLight.intensity = 3.2;
      hemiLight.intensity = 1.8;
      sfx.playNoise(0.45, 0.22, 220);
    } else {
      dirLight.intensity += (curW.sunInt - dirLight.intensity) * Math.min(1, dt * 8);
      hemiLight.intensity += (curW.hemiInt - hemiLight.intensity) * Math.min(1, dt * 8);
    }
  }
  if (snowPoints.visible) {
    const sArr = snowGeo.attributes.position.array;
    for (let i = 0; i < snowCount; i++) {
      const idx = i * 3;
      sArr[idx] += Math.sin(elapsed * 1.4 + i) * 1.2 * dt;
      sArr[idx + 1] -= 4.8 * dt;
      if (sArr[idx + 1] < 0) sArr[idx + 1] = 42;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }
  const eArr = emberGeo.attributes.position.array;
  for (let i = 0; i < emberCount; i++) {
    const idx = i * 3;
    eArr[idx + 1] += 0.9 * dt;
    eArr[idx] += Math.sin(elapsed * 2 + i) * 0.35 * dt;
    if (eArr[idx + 1] > 6.5) eArr[idx + 1] = 0.3;
  }
  emberGeo.attributes.position.needsUpdate = true;
  if (state.gameOver) return;

  // Очередь спавна врагов (уважает паузу и 2x скорость!)
  if (state.waveActive && spawnQueue.length > 0) {
    spawnTimer -= dt;
    while (spawnQueue.length > 0 && spawnTimer <= 0) {
      const next = spawnQueue.shift();
      spawnEnemy(next.side, next.type);
      spawnTimer += (next.delay || 0.25);
    }
  }

  torchLights.forEach(tl => {
    const boost = tl.nightBoost || 1.0;
    tl.light.intensity = tl.baseInt * boost * (0.88 + Math.sin(elapsed * 11 + tl.phase) * 0.12 + Math.cos(elapsed * 17 + tl.phase) * 0.06);
  });

  animatedProps.forEach(p => {
    if (p.type === 'flame') {
      const s = 0.85 + Math.sin(elapsed * 14 + p.phase) * 0.2;
      p.mesh.scale.set(s, s * 1.1, s);
    } else if (p.type === 'flag') {
      p.mesh.rotation.y = Math.sin(elapsed * 3.2 + p.phase) * 0.16;
    } else if (p.type === 'smoke') {
      const t = ((elapsed * 0.65 + p.offset) % 2.1);
      p.mesh.position.y = p.baseY + t * 1.25;
      p.mesh.material.opacity = Math.max(0, 0.48 - t * 0.22);
    }
  });

  if (moveMarkerTimer > 0) {
    moveMarkerTimer -= dt;
    moveMarker.scale.setScalar(0.85 + Math.sin(elapsed * 10) * 0.15);
    if (moveMarkerTimer <= 0) moveMarker.visible = false;
  }

  let uiNeedsRefresh = false;
  if (fpsCtrl.streakTimer > 0) fpsCtrl.streakTimer = Math.max(0, fpsCtrl.streakTimer - dt);
  if (state.waveActive && !state.paused && sfx.enabled) {
    drumBeatTimer -= dt;
    if (drumBeatTimer <= 0) {
      drumBeatTimer = (state.wave % 3 === 0 || weatherIdx === 4) ? 0.52 : 0.64;
      sfx.warDrum(drumBeatIndex % 4 === 0);
      drumBeatIndex++;
    }
  }
  for (let i = fallingCorpses.length - 1; i >= 0; i--) {
    const fc = fallingCorpses[i];
    fc.life -= dt;
    fc.prog = Math.min(1, fc.prog + dt * 3.8);
    fc.mesh.rotation.x = fc.prog * (Math.PI / 2.05);
    if (fc.life < 0.7) fc.mesh.scale.setScalar(Math.max(0.05, fc.life / 0.7));
    if (fc.life <= 0) {
      scene.remove(fc.mesh);
      fallingCorpses.splice(i, 1);
    }
  }
  if (state.warCryTimer > 0) state.warCryTimer = Math.max(0, state.warCryTimer - dt);
  if (state.voivodeCryCooldown > 0) state.voivodeCryCooldown = Math.max(0, state.voivodeCryCooldown - dt);

  Object.values(towers).forEach(t => {
    if (t.ballistaCooldown > 0) t.ballistaCooldown = Math.max(0, t.ballistaCooldown - dt);
    if (t.hasBallista) {
      const bSpot = new THREE.Vector3(t.x, 3.8, t.z);
      let operator = defenders.find(d => d.hp > 0 && d.id !== state.possessedDefenderId && d.pos.y > 2.4 && Math.hypot(d.pos.x - t.x, d.pos.z - t.z) < 3.4);
      if (!operator && enemies.some(e => e.hp > 0)) {
        // ИИ-защитник на стене/башне подходит к свободной баллисте
        const candidate = defenders.find(d => d.hp > 0 && d.id !== state.possessedDefenderId && d.pos.y > 2.4 && d.order !== 'CHARGE' && !d.manningTask && Math.hypot(d.pos.x - t.x, d.pos.z - t.z) < 15);
        if (candidate) {
          candidate.manningTask = 'tower_' + t.id;
          candidate.targetPos.copy(bSpot);
          candidate.waypoints = buildDefenderWaypoints(candidate.pos, bSpot);
        }
      }
      if (operator && t.ballistaCooldown <= 0) {
        let target = null;
        let minD = 72;
        for (const e of enemies) {
          if (e.hp <= 0) continue;
          const d = t.pos.distanceTo(e.pos);
          if (d < minD) { minD = d; target = e; if (e.type === 'ram') break; }
        }
        if (target) {
          const opRank = getRankInfo(operator.xp);
          t.ballistaCooldown = 2.6 / opRank.atkSpeed;
          const bWorldPos = new THREE.Vector3(t.x, 4.5, t.z);
          t.ballistaGroup.lookAt(target.pos.x, 4.5, target.pos.z);
          operator.yaw = lerpAngle(operator.yaw, Math.atan2(-(target.pos.x - operator.pos.x), -(target.pos.z - operator.pos.z)), 0.7);
          operator.attackTimer = operator.attackDuration;
          const vel = target.pos.clone().add(new THREE.Vector3(0, 1.1, 0)).sub(bWorldPos).normalize().multiplyScalar(70);
          fireArrow(bWorldPos, vel, true, Math.round(155 * (1 + (state.smithyLvl - 1) * 0.35) * opRank.dmgMult), operator, true);
          sfx.ballistaFire();
        }
      }
    }
  });

  Object.values(walls).forEach(w => {
    updateWallBreachVisual(w);
    if (w.sortieCooldown > 0) {
      w.sortieCooldown = Math.max(0, w.sortieCooldown - dt);
      uiNeedsRefresh = true;
    }
    if (w.volleyCooldown > 0) {
      w.volleyCooldown = Math.max(0, w.volleyCooldown - dt);
      uiNeedsRefresh = true;
    }
    if (w.gateOpenTimer > 0) {
      w.gateOpenTimer = Math.max(0, w.gateOpenTimer - dt);
      if (w.gateDoor) w.gateDoor.position.y += ((w.id === 'south' ? 4.4 : 3.9) - w.gateDoor.position.y) * Math.min(1, dt * 6);
    } else if (w.gateDoor) {
      w.gateDoor.position.y += ((w.id === 'south' ? 1.9 : 1.6) - w.gateDoor.position.y) * Math.min(1, dt * 6);
    }
    if (w.ballistaCooldown > 0) {
      w.ballistaCooldown = Math.max(0, w.ballistaCooldown - dt);
    }
    if (w.hasBallista && state.manningBallistaWallId !== w.id) {
      const bSpot = new THREE.Vector3(0, 3.8, 1.3).applyAxisAngle(new THREE.Vector3(0, 1, 0), w.rotY).add(w.pos);
      let operator = defenders.find(d => d.hp > 0 && d.id !== state.possessedDefenderId && d.pos.y > 2.4 && Math.hypot(d.pos.x - bSpot.x, d.pos.z - bSpot.z) < 3.2);
      if (!operator && enemies.some(e => e.hp > 0)) {
        const candidate = defenders.find(d => d.hp > 0 && d.id !== state.possessedDefenderId && d.pos.y > 2.4 && d.order !== 'CHARGE' && !d.manningTask && Math.hypot(d.pos.x - bSpot.x, d.pos.z - bSpot.z) < 14);
        if (candidate) {
          candidate.manningTask = 'wall_' + w.id;
          candidate.targetPos.copy(bSpot);
          candidate.waypoints = buildDefenderWaypoints(candidate.pos, bSpot);
        }
      }
      if (operator && w.ballistaCooldown <= 0) {
        let target = null;
        let minD = 68;
        for (const e of enemies) {
          if (e.hp <= 0) continue;
          const d = w.pos.distanceTo(e.pos);
          if (d < minD && (e.type === 'ram' || d < 60)) {
            minD = d;
            target = e;
            if (e.type === 'ram') break;
          }
        }
        if (target) {
          const opRank = getRankInfo(operator.xp);
          w.ballistaCooldown = 2.7 / opRank.atkSpeed;
          const bWorldPos = new THREE.Vector3(0, 4.9, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), w.rotY).add(w.pos);
          w.ballistaGroup.lookAt(target.pos.x, 4.9, target.pos.z);
          operator.yaw = lerpAngle(operator.yaw, Math.atan2(-(target.pos.x - operator.pos.x), -(target.pos.z - operator.pos.z)), 0.7);
          operator.attackTimer = operator.attackDuration;
          const vel = target.pos.clone().add(new THREE.Vector3(0, 1.1, 0)).sub(bWorldPos).normalize().multiplyScalar(68);
          fireArrow(bWorldPos, vel, true, Math.round(150 * (1 + (state.smithyLvl - 1) * 0.35) * opRank.dmgMult), operator, true);
          sfx.ballistaFire();
        }
      }
    }
  });

  if (state.mode === 'RTS') {
    if (keys['KeyQ']) rtsCam.angle += 1.4 * dt;
    if (keys['KeyE']) rtsCam.angle -= 1.4 * dt;

    const moveSpeed = 25 * dt;
    const forward = new THREE.Vector3(-Math.sin(rtsCam.angle), 0, -Math.cos(rtsCam.angle));
    const right = new THREE.Vector3(Math.cos(rtsCam.angle), 0, -Math.sin(rtsCam.angle));
    if (keys['KeyW'] || keys['ArrowUp']) rtsCam.target.addScaledVector(forward, moveSpeed);
    if (keys['KeyS'] || keys['ArrowDown']) rtsCam.target.addScaledVector(forward, -moveSpeed);
    if (keys['KeyA'] || keys['ArrowLeft']) rtsCam.target.addScaledVector(right, -moveSpeed);
    if (keys['KeyD'] || keys['ArrowRight']) rtsCam.target.addScaledVector(right, moveSpeed);
    rtsCam.target.clampScalar(-24, 24);
    updateRTSCamera();
  } else if (state.mode === 'FPS') {
    updateFPSPlayer(dt, elapsed);
  }

  defenders.forEach(def => {
    if (def.hp <= 0 || def.id === state.possessedDefenderId || isRemotePossessed(def.id)) return;
    const homeWall = walls[def.wallId];
    if (homeWall && homeWall.hp <= 0 && !def.breachRetreated) {
      def.breachRetreated = true;
      const baseAng = Math.atan2(homeWall.dir.z, homeWall.dir.x);
      const spread = ((def.id % 5) - 2) * 0.28;
      const r = def.unitClass === 'archer' ? 8.4 : 6.5;
      const tp = new THREE.Vector3(Math.cos(baseAng + spread) * r, 0.05, Math.sin(baseAng + spread) * r);
      resolveEntityCollisions(tp, 0.55, false);
      def.targetPos.copy(tp);
      def.waypoints = buildDefenderWaypoints(def.pos, tp);
      if (def.unitClass !== 'archer') def.order = 'CHARGE';
    } else if (homeWall && homeWall.hp > 0 && def.breachRetreated) {
      def.breachRetreated = false;
    }
    const rank = getRankInfo(def.xp);
    const cryBonus = state.warCryTimer > 0 ? 1.35 : 1.0;
    const orderBonus = def.order === 'FIRE' ? 1.25 : 1.0;
    def.cooldown -= dt * rank.atkSpeed * cryBonus * orderBonus;

    // ИИ-защитники на стене подбегают к приставленным лестницам (не более 2 бойцов на одну лестницу)
    if (def.ladderTaskId && !ladders.some(l => l.id === def.ladderTaskId)) def.ladderTaskId = null;
    if (def.pos.y > 2.4 && def.order !== 'CHARGE' && ladders.length > 0 && !def.manningTask) {
      let targetLad = def.ladderTaskId ? ladders.find(l => l.id === def.ladderTaskId) : null;
      if (!targetLad) {
        let minLadD = 12;
        for (const l of ladders) {
          if (!l.isRaised && l.progress < 0.6) continue;
          const assigned = defenders.filter(o => o.hp > 0 && o.ladderTaskId === l.id).length;
          if (assigned >= 2) continue;
          const dHoriz = Math.hypot(l.pos.x - def.pos.x, l.pos.z - def.pos.z);
          if (dHoriz < minLadD) { minLadD = dHoriz; targetLad = l; }
        }
        if (targetLad) def.ladderTaskId = targetLad.id;
      }
      if (targetLad) {
        const wallObj = walls[targetLad.sideId];
        const kickSpot = targetLad.pos.clone().add(wallObj.dir.clone().multiplyScalar(-2.4));
        kickSpot.y = 3.8;
        if (Math.hypot(def.pos.x - kickSpot.x, def.pos.z - kickSpot.z) < 2.6) {
          if (def.cooldown <= 0) {
            def.cooldown = 1.4;
            def.attackTimer = def.attackDuration;
            def.yaw = lerpAngle(def.yaw, Math.atan2(-(targetLad.pos.x - def.pos.x), -(targetLad.pos.z - def.pos.z)), 0.8);
            knockDownLadder(targetLad, def);
            def.ladderTaskId = null;
            grantDefenderXp(def, 25);
          }
        } else {
          def.waypoints = buildDefenderWaypoints(def.pos, kickSpot);
        }
      }
    }

    let nearest = null;
    const searchRadius = def.unitClass === 'archer' ? 60 : (def.order === 'CHARGE' ? 24 : (def.order === 'FIRE' ? 11 : 4.6));
    let minDist = searchRadius;
    for (const e of enemies) {
      if (e.hp <= 0) continue;
      const d = def.pos.distanceTo(e.pos);
      if (d < minDist) {
        minDist = d;
        nearest = e;
      }
    }

    const isOutsideNow = Math.max(Math.abs(def.pos.x), Math.abs(def.pos.z)) > 18.2 && def.pos.y < 2.4;
    const goalInsideNow = Math.max(Math.abs(def.targetPos.x), Math.abs(def.targetPos.z)) <= 18.2;
    if (def.sortieTimer > 0) {
      def.sortieTimer = Math.max(0, def.sortieTimer - dt);
      if (def.sortieTimer <= 0 && isOutsideNow) {
        // Возвращаемся через открытые ворота обратно в крепость
        const sw = walls[def.sortieWallId || def.wallId];
        if (sw) {
          sw.gateOpenTimer = Math.max(sw.gateOpenTimer, 6.0);
          const gateIn = sw.pos.clone().add(sw.dir.clone().multiplyScalar(-3.8));
          gateIn.y = 0.05;
          def.order = 'HOLD';
          def.returningFromSortie = true;
          def.targetPos.copy(gateIn);
          def.waypoints = buildDefenderWaypoints(def.pos, gateIn);
        }
      }
    }
    if (!isOutsideNow && def.returningFromSortie) {
      def.returningFromSortie = false;
    }
    if (isOutsideNow && (def.returningFromSortie || goalInsideNow)) {
      // Держим ближайшие ворота открытыми, пока отряд заходит внутрь
      for (const w of Object.values(walls)) {
        if (Math.hypot(def.pos.x - w.pos.x, def.pos.z - w.pos.z) < 9.5) {
          w.gateOpenTimer = Math.max(w.gateOpenTimer, 2.5);
        }
      }
    }

    let desiredPos = def.targetPos;
    let isChasing = false;
    if (def.followHero) {
      const hero = defenders.find(h => h.id === state.possessedDefenderId && h.hp > 0);
      if (hero) {
        const ang = (def.id % 8) * (Math.PI / 4);
        desiredPos = hero.pos.clone().add(new THREE.Vector3(Math.cos(ang) * 2.2, 0, Math.sin(ang) * 2.2));
        desiredPos.y = hero.pos.y > 2.4 ? 3.8 : 0.05;
        def.targetPos.copy(desiredPos);
        isChasing = true;
      } else {
        def.followHero = false;
      }
    }
    const canChaseOutside = (def.sortieTimer > 0 || (isOutsideNow && !def.returningFromSortie && !goalInsideNow));
    const chaseLimit = canChaseOutside ? 56 : 24;
    if (nearest && !def.returningFromSortie && def.unitClass !== 'archer' && (def.order === 'CHARGE' || (def.order === 'FIRE' && minDist < 10.5))) {
      if (minDist > 2.4 && (canChaseOutside || Math.max(Math.abs(nearest.pos.x), Math.abs(nearest.pos.z)) <= chaseLimit)) {
        desiredPos = nearest.pos.clone();
        if (!canChaseOutside) {
          desiredPos.x = Math.max(-19.2, Math.min(19.2, desiredPos.x));
          desiredPos.z = Math.max(-19.2, Math.min(19.2, desiredPos.z));
        }
        isChasing = true;
      }
    }

    if (isChasing) {
      def.waypoints = buildDefenderWaypoints(def.pos, desiredPos);
    } else if (!def.waypoints || def.waypoints.length === 0) {
      def.waypoints = [def.targetPos.clone()];
    }

    while (def.waypoints.length > 1) {
      const wp = def.waypoints[0];
      if (Math.hypot(wp.x - def.pos.x, wp.z - def.pos.z) < 0.45) {
        def.waypoints.shift();
      } else {
        break;
      }
    }

    const navGoal = def.waypoints[0];
    const toNav = navGoal.clone().sub(def.pos);
    const distHoriz = Math.hypot(toNav.x, toNav.z);
    let curSpeed = 0;
    if (distHoriz > 0.32) {
      curSpeed = 5.8;
      const dirHoriz = new THREE.Vector3(toNav.x, 0, toNav.z).normalize();
      const prevX = def.pos.x, prevZ = def.pos.z;
      const sortieSpeed = (def.sortieTimer > 0 || def.returningFromSortie ? curSpeed * 1.3 : curSpeed);
      moveWithAvoidance(def, dirHoriz, Math.min(sortieSpeed, distHoriz / Math.max(dt, 0.001)), dt, 0.55, isOutsideNow, true);
      const targetY = getFloorHeight(def.pos.x, def.pos.z, Math.max(def.pos.y, navGoal.y));
      def.pos.y += (targetY - def.pos.y) * Math.min(1, dt * 10);

      const movedX = def.pos.x - prevX, movedZ = def.pos.z - prevZ;
      if (Math.hypot(movedX, movedZ) > 0.005) {
        def.yaw = lerpAngle(def.yaw, Math.atan2(-movedX, -movedZ), Math.min(1, dt * 10));
      }
    }

    for (const other of defenders) {
      if (other === def || other.hp <= 0) continue;
      if (Math.abs(other.pos.y - def.pos.y) > 1.2) continue;
      const dx = def.pos.x - other.pos.x;
      const dz = def.pos.z - other.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.15 && d > 0.001) {
        const push = (1.15 - d) * 6.5 * dt;
        def.pos.x += (dx / d) * push;
        def.pos.z += (dz / d) * push;
      }
    }

    if (nearest) {
      if (distHoriz <= 0.25) {
        const targetYaw = Math.atan2(-(nearest.pos.x - def.pos.x), -(nearest.pos.z - def.pos.z));
        def.yaw = lerpAngle(def.yaw, targetYaw, Math.min(1, dt * 10));
      }
      if (def.cooldown <= 0) {
        const dmgMult = (1 + (state.smithyLvl - 1) * 0.35) * rank.dmgMult;
        if (def.unitClass === 'archer') {
          def.cooldown = 1.62;
          def.attackTimer = def.attackDuration;
          const origin = def.pos.clone().add(new THREE.Vector3(0, 1.75, 0));
          const targetPoint = nearest.pos.clone().add(new THREE.Vector3(0, 1.3, 0));
          const ft = minDist / 38;
          const vel = targetPoint.sub(origin).divideScalar(ft);
          vel.y += 0.5 * 14.0 * ft;
          fireArrow(origin, vel, true, Math.round(28 * dmgMult), def, false);
        } else if (minDist < 4.5) {
          def.cooldown = 1.1;
          def.attackDir = ['UP', 'LEFT', 'RIGHT'][Math.floor(Math.random() * 3)];
          def.attackTimer = def.attackDuration;
          const baseMelee = def.unitClass === 'voivode' ? 54 : (def.unitClass === 'spearman' ? 46 : 36);
          const antiSiege = (def.unitClass === 'spearman' && (nearest.type === 'ram' || nearest.type === 'siegetower')) ? 2.2 : 1.0;
          const kDir = nearest.pos.clone().sub(def.pos).setY(0).normalize();
          damageEnemy(nearest, Math.round(baseMelee * dmgMult * antiSiege), Math.random() < 0.2, def, def.unitClass === 'voivode', kDir, def.unitClass === 'spearman' ? 'BLUNT' : 'SLASH');
        }
      }
    }

    def.inCombat = Boolean(nearest && minDist < 6.0);
    def.model.root.position.copy(def.pos);
    def.model.root.rotation.y = def.yaw;
    animateStickman(def, curSpeed, dt, elapsed);
  });

  const shamans = enemies.filter(e => e.hp > 0 && e.type === 'shaman');

  enemies.forEach(e => {
    if (e.hp <= 0) return;
    const wall = walls[e.sideId];
    e.animTime += dt * 8;
    e.cooldown -= dt;
    let enemyMoveSpeed = 0;
    e.inCombat = false;

    if (e.underFireTimer > 0) e.underFireTimer = Math.max(0, e.underFireTimer - dt);
    if (e.knockVel.lengthSq() > 0.01 && !e.climbingLadder) {
      e.pos.addScaledVector(e.knockVel, dt);
      e.knockVel.multiplyScalar(Math.exp(-8 * dt));
    }
    if (e.stunTimer > 0) {
      e.stunTimer = Math.max(0, e.stunTimer - dt);
      e.model.root.position.copy(e.pos);
      e.model.root.rotation.y = e.yaw;
      if (e.type !== 'ram' && e.type !== 'siegetower') animateStickman(e, 0, dt, elapsed);
      return;
    }

    const isBuffed = (e.type !== 'shaman' && shamans.some(s => s.pos.distanceTo(e.pos) < 8.5));
    const distToCenter = Math.max(Math.abs(e.pos.x), Math.abs(e.pos.z));
    let spikeSlow = 1.0;
    if (wall.spikesHp > 0 && !e.onWall && distToCenter > 19.2 && distToCenter < 23.2) {
      spikeSlow = 0.45;
      const spDmg = (e.type === 'ram' || e.type === 'siegetower') ? 45 * dt : 24 * dt;
      e.hp -= spDmg;
      wall.spikesHp = Math.max(0, wall.spikesHp - spDmg * 0.85);
      if (wall.spikesHp <= 0) wall.spikesGroup.visible = false;
      if (e.hp <= 0) {
        e.hp = 0; state.kills++; state.waveKills++;
        state.wood += 2; state.stone += 1; state.gold += 2;
        e.badgeEl.remove(); scene.remove(e.model.root);
        return;
      }
    }
    const speedMult = (isBuffed ? 1.42 : 1.0) * spikeSlow;

    e.isBlocking = Boolean(
      e.hasShield && !e.climbingLadder && e.attackTimer <= 0 &&
      (e.underFireTimer > 0 || (distToCenter < 44 && distToCenter > 19))
    );

    let targetDef = null;
    let minDefDist = e.type === 'archer' ? 36 : 3.2;
    for (const d of defenders) {
      if (d.hp <= 0) continue;
      const dist = e.pos.distanceTo(d.pos);
      if (dist < minDefDist) {
        minDefDist = dist;
        targetDef = d;
      }
    }

    if (e.climbingLadder) {
      const lad = e.climbingLadder;
      if (!ladders.includes(lad)) {
        e.climbingLadder = null;
        e.pos.y = 0.05;
      } else {
        e.climbProgress += dt * 0.44 * speedMult;
        enemyMoveSpeed = 3.2;
        const startPos = lad.pos.clone().add(wall.dir.clone().multiplyScalar(0.55));
        const topPos = lad.pos.clone().add(wall.dir.clone().multiplyScalar(-2.6));
        topPos.y = 3.85;
        e.pos.lerpVectors(startPos, topPos, Math.min(1, e.climbProgress));
        const faceWallYaw = Math.atan2(wall.dir.x, wall.dir.z);
        e.yaw = lerpAngle(e.yaw, faceWallYaw, Math.min(1, dt * 10));
        if (e.climbProgress >= 1.0) {
          e.climbingLadder = null;
          e.onWall = true;
          e.pos.copy(topPos);
        }
      }
    } else if (e.type === 'shaman' && enemies.some(o => o.hp > 0 && o.type !== 'shaman' && o.sideId === e.sideId)) {
      if (distToCenter > 27) {
        enemyMoveSpeed = e.speed;
        const step = wall.dir.clone().multiplyScalar(-e.speed * dt);
        e.pos.add(step);
        e.yaw = lerpAngle(e.yaw, Math.atan2(-step.x, -step.z), Math.min(1, dt * 8));
      }
    } else if (e.type === 'horsearcher') {
      const ang = Math.atan2(e.pos.z, e.pos.x) + dt * 0.24 * (e.steerSign || 1);
      const orbitR = 29;
      const targetOrbit = new THREE.Vector3(Math.cos(ang) * orbitR, 0.05, Math.sin(ang) * orbitR);
      const toOrb = targetOrbit.sub(e.pos).setY(0);
      if (toOrb.length() > 0.3) {
        enemyMoveSpeed = e.speed * speedMult;
        toOrb.normalize();
        e.pos.addScaledVector(toOrb, enemyMoveSpeed * dt);
        e.yaw = lerpAngle(e.yaw, Math.atan2(-toOrb.x, -toOrb.z), Math.min(1, dt * 8));
      }
      if (targetDef && minDefDist < 38 && e.cooldown <= 0) {
        e.cooldown = 2.1;
        e.attackTimer = e.attackDuration;
        const origin = e.pos.clone().add(new THREE.Vector3(0, 2.2, 0));
        const tPos = targetDef.pos.clone().add(new THREE.Vector3(0, 1.3, 0));
        const ft = minDefDist / 34;
        const vel = tPos.sub(origin).divideScalar(ft);
        vel.y += 0.5 * 14.0 * ft;
        fireArrow(origin, vel, false, e.dmg, null, false);
      }
    } else if (e.type === 'archer' && targetDef && minDefDist < 36) {
      const tYaw = Math.atan2(-(targetDef.pos.x - e.pos.x), -(targetDef.pos.z - e.pos.z));
      e.yaw = lerpAngle(e.yaw, tYaw, Math.min(1, dt * 8));
      if (e.underFireTimer > 0 && e.cooldown > 0.6) {
        enemyMoveSpeed = 2.4;
        const strafeDir = new THREE.Vector3(wall.dir.z, 0, -wall.dir.x).multiplyScalar(Math.sin(elapsed * 2 + e.id) > 0 ? 1 : -1);
        e.pos.addScaledVector(strafeDir, enemyMoveSpeed * dt);
      }
      if (e.cooldown <= 0) {
        e.cooldown = 2.4;
        e.attackTimer = e.attackDuration;
        const origin = e.pos.clone().add(new THREE.Vector3(0, 1.6, 0));
        const tPos = targetDef.pos.clone().add(new THREE.Vector3(0, 1.3, 0));
        const ft = minDefDist / 32;
        const vel = tPos.sub(origin).divideScalar(ft);
        vel.y += 0.5 * 14.0 * ft;
        fireArrow(origin, vel, false, e.dmg, null, false);
      }
    } else if (e.type !== 'ram' && e.type !== 'siegetower' && targetDef && minDefDist < 3.2) {
      const tYaw = Math.atan2(-(targetDef.pos.x - e.pos.x), -(targetDef.pos.z - e.pos.z));
      e.yaw = lerpAngle(e.yaw, tYaw, Math.min(1, dt * 10));
      e.inCombat = true;
      if (e.cooldown <= 0) {
        e.cooldown = 1.3 / speedMult;
        e.attackDir = ['UP', 'LEFT', 'RIGHT'][Math.floor(Math.random() * 3)];
        e.attackTimer = e.attackDuration;
        e.isBlocking = false;
        let taken = Math.round(e.dmg * Math.max(0.45, 1 - (state.armoryLvl - 1) * 0.14));
        if (targetDef.id === state.possessedDefenderId && fpsCtrl.isBlocking && targetDef.shieldHp > 0) {
          const isPerfectParry = (performance.now() - fpsCtrl.blockStartTime) <= 320;
          if (isPerfectParry) {
            taken = 0;
            e.stunTimer = 1.65;
            e.hitFlinch = 1.0;
            const pushBack = e.pos.clone().sub(targetDef.pos).setY(0).normalize();
            e.knockVel.addScaledVector(pushBack, 5.5);
            fpsCtrl.camShake = 0.04;
            sfx.headshot();
            spawnHitSparks(e.pos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0xfacc15, 14);
            spawnFloatingText(e.pos.clone().add(new THREE.Vector3(0, 2.5, 0)), t('ftParry'), '#facc15', '17px');
          } else {
            targetDef.shieldHp = Math.max(0, targetDef.shieldHp - taken);
            taken = Math.round(taken * 0.15);
            fpsCtrl.camShake = 0.07;
            sfx.shieldBlock();
            spawnHitSparks(targetDef.pos.clone().add(new THREE.Vector3(0, 1.4, 0)), 0x38bdf8, 8);
          }
        } else {
          targetDef.hitFlinch = 1.0;
          if (targetDef.id === state.possessedDefenderId) { fpsCtrl.camShake = 0.08; flashFpsDamageVignette(); }
          spawnHitSparks(targetDef.pos.clone().add(new THREE.Vector3(0, 1.3, 0)), 0xef4444, 6);
        }
        targetDef.hp -= taken;
        if (targetDef.hp <= 0) handleDefenderDeath(targetDef);
      }
    } else {
      const stopDist = (e.type === 'ram' || e.type === 'siegetower') ? 21.2 : 20.1;

      const coverRam = (!e.hasShield && e.type !== 'ram' && distToCenter > 23)
        ? enemies.find(r => r.hp > 0 && r.type === 'ram' && r.sideId === e.sideId && r.pos.length() < e.pos.length())
        : null;

      const sideLadders = ladders.filter(l => l.sideId === e.sideId);
      const pickNearestLadder = (list) => {
        let best = null, bestD = Infinity;
        for (const l of list) {
          const d = Math.hypot(l.pos.x - e.pos.x, l.pos.z - e.pos.z);
          if (d < bestD) { bestD = d; best = l; }
        }
        return best;
      };
      const raisedLadder = pickNearestLadder(sideLadders.filter(l => l.isRaised));
      const raisingLadder = pickNearestLadder(sideLadders.filter(l => !l.isRaised));
      const candidateLad = raisedLadder || raisingLadder;
      const ladCloseEnough = candidateLad && Math.hypot(candidateLad.pos.x - e.pos.x, candidateLad.pos.z - e.pos.z) < 13.5;

      if (wall.hp > 0 && !e.onWall && e.type !== 'ram' && e.type !== 'siegetower' && e.type !== 'archer' && ladCloseEnough && distToCenter < 29) {
        const targetLad = candidateLad;
        const toLad = targetLad.pos.clone().sub(e.pos);
        toLad.y = 0;
        const dLad = toLad.length();
        if (dLad > 1.35) {
          enemyMoveSpeed = e.speed * speedMult;
          toLad.normalize();
          moveWithAvoidance(e, toLad, enemyMoveSpeed, dt, 0.55, true);
          e.yaw = lerpAngle(e.yaw, Math.atan2(-toLad.x, -toLad.z), Math.min(1, dt * 8));
        } else if (!targetLad.isRaised) {
          const faceWallYaw = Math.atan2(wall.dir.x, wall.dir.z);
          e.yaw = lerpAngle(e.yaw, faceWallYaw, Math.min(1, dt * 10));
          targetLad.progress = Math.min(1.0, targetLad.progress + dt * 0.34);
          targetLad.mesh.rotation.x = -Math.PI / 2.05 + targetLad.progress * (Math.PI / 2.05 + 0.32);
          if (targetLad.progress >= 1.0) {
            targetLad.isRaised = true;
            sfx.shieldBlock();
            spawnFloatingText(targetLad.pos.clone().add(new THREE.Vector3(0, 4.4, 0)), t('ftLadderSet'), '#ef4444', '16px');
          }
        } else {
          e.climbingLadder = targetLad;
          e.climbProgress = 0.02;
        }
      } else if (distToCenter > stopDist) {
        enemyMoveSpeed = e.speed * speedMult;
        const laneTarget = wall.pos.clone();
        if (e.sideId === 'north' || e.sideId === 'south') laneTarget.x += (e.laneOffset || 0);
        else laneTarget.z += (e.laneOffset || 0);
        let moveDir = laneTarget.sub(e.pos).setY(0);
        if (moveDir.lengthSq() > 0.001) moveDir.normalize();
        else moveDir = wall.dir.clone().multiplyScalar(-1);
        if (coverRam) {
          const behindRam = coverRam.pos.clone().add(wall.dir.clone().multiplyScalar(3.6));
          const toCover = behindRam.sub(e.pos).setY(0);
          if (toCover.length() > 1.0) moveDir = toCover.normalize();
        }
        moveWithAvoidance(e, moveDir, enemyMoveSpeed, dt, e.type === 'ram' ? 1.6 : 0.55, true);
        e.yaw = lerpAngle(e.yaw, e.type === 'ram' ? Math.atan2(moveDir.x, moveDir.z) : Math.atan2(-moveDir.x, -moveDir.z), Math.min(1, dt * 8));
      } else if (wall.hp > 0 && !e.onWall) {
        if (e.type === 'siegetower' && !e.deployedTower) {
          e.deployedTower = true;
          sfx.shieldBlock();
          spawnFloatingText(e.pos.clone().add(new THREE.Vector3(0, 4.5, 0)), '🗼 БАШНЯ ПРИСТАВЛЕНА! ДЕСАНТ!', '#ef4444', '17px');
          for (let k = 0; k < 4; k++) {
            spawnEnemy(e.sideId, 'raider');
            const spawned = enemies[enemies.length - 1];
            const topDrop = wall.pos.clone().add(wall.dir.clone().multiplyScalar(-1.5));
            topDrop.y = 3.85;
            if (e.sideId === 'north' || e.sideId === 'south') topDrop.x += (k - 1.5) * 1.4;
            else topDrop.z += (k - 1.5) * 1.4;
            spawned.pos.copy(topDrop);
            spawned.onWall = true;
          }
        } else if (e.type === 'sapper' && !e._detonated) {
          e._detonated = true;
          e.hp = 0;
          e.badgeEl.remove();
          scene.remove(e.model.root);
          detonateSapper(e, wall, null);
          return;
        } else if (e.type === 'ladder' && e.carriedLadder) {
          e.model.root.remove(e.carriedLadder);
          e.carriedLadder = null;
          placeSiegeLadder(e.sideId, e.pos);
        } else if (e.cooldown <= 0) {
          e.cooldown = e.type === 'ram' ? 2.2 : 1.4;
          wall.hp = Math.max(0, wall.hp - e.dmg * (e.type === 'ram' ? 1.15 : 0.22));
          if (e.type === 'ram') {
            sfx.shieldBlock();
            spawnFloatingText(e.pos.clone().add(new THREE.Vector3(0, 2.8, 0)), `💥 ТАРАН! -${Math.round(e.dmg * 0.75)}`, '#f87171', '14px');
          spawnDustBurst(e.pos.clone().add(new THREE.Vector3(0, 1.5, 0)), 0xa8a29e, 9, 6);
          } else {
            e.attackTimer = e.attackDuration;
          }
        }
      } else if (wall.hp <= 0) {
        const toKeep = new THREE.Vector3(0, 0, 0).sub(e.pos);
        if (toKeep.length() < 7.2) {
          e.yaw = lerpAngle(e.yaw, e.type === 'ram' ? Math.atan2(toKeep.x, toKeep.z) : Math.atan2(-toKeep.x, -toKeep.z), Math.min(1, dt * 10));
          e.inCombat = true;
          if (e.cooldown <= 0) {
            e.cooldown = e.type === 'ram' ? 2.1 : 1.75;
            e.attackTimer = e.attackDuration;
            const keepDmg = Math.round(e.dmg * (e.type === 'ram' ? 0.85 : 0.35));
            state.keepHp = Math.max(0, state.keepHp - keepDmg);
            sfx.shieldBlock();
            spawnFloatingText(new THREE.Vector3(0, 8.5, 0), `🔥 ТЕРЕМ ПОД УДАРОМ! -${keepDmg}`, '#ef4444', '16px');
            if (state.keepHp <= 0) triggerGameOver();
          }
        } else {
          enemyMoveSpeed = e.speed * speedMult;
          toKeep.normalize();
          moveWithAvoidance(e, toKeep, enemyMoveSpeed, dt, e.type === 'ram' ? 1.6 : 0.55, false);
          e.yaw = lerpAngle(e.yaw, e.type === 'ram' ? Math.atan2(toKeep.x, toKeep.z) : Math.atan2(-toKeep.x, -toKeep.z), Math.min(1, dt * 8));
        }
      }
    }
    if (!e.climbingLadder) {
      resolveEntityCollisions(e.pos, e.type === 'ram' ? 1.6 : 0.55, !e.onWall && wall.hp > 0);
    }
    e.model.root.position.copy(e.pos);
    e.model.root.rotation.y = e.yaw;
    if (e.type !== 'ram' && e.type !== 'siegetower') {
      animateStickman(e, enemyMoveSpeed, dt, elapsed);
    }
  });

  for (const e of enemies) {
    if (e.hp <= 0 || e.climbingLadder) continue;
    for (const d of defenders) {
      if (d.hp <= 0 || Math.abs(e.pos.y - d.pos.y) > 1.4) continue;
      const dx = e.pos.x - d.pos.x;
      const dz = e.pos.z - d.pos.z;
      const dist = Math.hypot(dx, dz);
      const minSep = e.type === 'ram' ? 2.1 : 1.08;
      if (dist < minSep && dist > 0.0001) {
        const overlap = minSep - dist;
        const nx = dx / dist, nz = dz / dist;
        if (d.id === state.possessedDefenderId) {
          e.pos.x += nx * overlap;
          e.pos.z += nz * overlap;
        } else {
          e.pos.x += nx * overlap * 0.72;
          e.pos.z += nz * overlap * 0.72;
          d.pos.x -= nx * overlap * 0.28;
          d.pos.z -= nz * overlap * 0.28;
        }
        e.model.root.position.x = e.pos.x;
        e.model.root.position.z = e.pos.z;
      }
    }
  }

  const cellSize = 3.0;
  const grid = new Map();
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.hp <= 0 || e.climbingLadder) continue;
    const cx = Math.floor(e.pos.x / cellSize);
    const cz = Math.floor(e.pos.z / cellSize);
    const key = cx * 73856093 ^ cz * 19349663;
    let bucket = grid.get(key);
    if (!bucket) { bucket = []; grid.set(key, bucket); }
    bucket.push(i);
  }
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i];
    if (a.hp <= 0 || a.climbingLadder) continue;
    const cx = Math.floor(a.pos.x / cellSize);
    const cz = Math.floor(a.pos.z / cellSize);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = grid.get((cx + ox) * 73856093 ^ (cz + oz) * 19349663);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const j = bucket[k];
          if (j <= i) continue;
          const b = enemies[j];
          if (Math.abs(a.pos.y - b.pos.y) > 1.4) continue;
          const dx = a.pos.x - b.pos.x;
          const dz = a.pos.z - b.pos.z;
          const distSq = dx * dx + dz * dz;
          const minSep = (a.type === 'ram' || b.type === 'ram' || a.type === 'siegetower' || b.type === 'siegetower') ? 2.2 : 0.92;
          if (distSq < minSep * minSep && distSq > 0.00001) {
            const dist = Math.sqrt(distSq);
            const push = (minSep - dist) * 0.5;
            const nx = dx / dist, nz = dz / dist;
            a.pos.x += nx * push; a.pos.z += nz * push;
            b.pos.x -= nx * push; b.pos.z -= nz * push;
          }
        }
      }
    }
  }

  for (let i = hitSparks.length - 1; i >= 0; i--) {
    const sp = hitSparks[i];
    sp.life -= dt;
    sp.vel.y -= (sp.isDust ? 3.5 : 16) * dt;
    sp.mesh.position.addScaledVector(sp.vel, dt);
    if (sp.isDust) sp.mesh.scale.addScalar(dt * 1.4);
    sp.mesh.material.opacity = Math.max(0, sp.life * (sp.isDust ? 1.1 : 2.2));
    if (sp.life <= 0) {
      scene.remove(sp.mesh);
      hitSparks.splice(i, 1);
    }
  }

  for (let i = arrows.length - 1; i >= 0; i--) {
    const a = arrows[i];
    a.life -= dt;
    if (a.life <= 0) {
      scene.remove(a.mesh);
      arrows.splice(i, 1);
      continue;
    }
    if (a.stuck) continue;

    a.vel.y -= (a.isBallistaBolt ? 5.0 : 14.0) * dt;
    const nextPos = a.pos.clone().addScaledVector(a.vel, dt);
    a.mesh.position.copy(nextPos);
    a.mesh.lookAt(nextPos.clone().add(a.vel));
    a.pos.copy(nextPos);

    if (a.pos.y <= 0.08) {
      a.stuck = true;
      continue;
    }

    if (a.isAlly) {
      for (const e of enemies) {
        if (e.hp <= 0) continue;
        const headPos = e.pos.clone().add(new THREE.Vector3(0, 1.98, 0));
        const bodyPos = e.pos.clone().add(new THREE.Vector3(0, 1.15, 0));
        const hitRadius = (e.type === 'ram' || e.type === 'siegetower') ? 1.9 : 0.68;

        if (e.type !== 'ram' && e.type !== 'siegetower' && a.pos.distanceTo(headPos) < 0.45) {
          enemies.forEach(other => {
            if (other.hp > 0 && other.pos.distanceTo(e.pos) < 10) other.underFireTimer = 4.5;
          });
          damageEnemy(e, a.damage, true, a.ownerDefender, a.isBallistaBolt, a.vel.clone().setY(0).normalize());
          if (a.pierceLeft > 0) { a.pierceLeft--; }
          else { scene.remove(a.mesh); arrows.splice(i, 1); }
          break;
        } else if (a.pos.distanceTo(bodyPos) < hitRadius) {
          enemies.forEach(other => {
            if (other.hp > 0 && other.pos.distanceTo(e.pos) < 10) other.underFireTimer = 4.5;
          });
          const arrowDir = a.vel.clone().setY(0).normalize();
          damageEnemy(e, a.damage, false, a.ownerDefender, a.isBallistaBolt, arrowDir, a.isBallistaBolt ? 'SIEGE' : 'PIERCE');
          if (a.pierceLeft > 0) {
            a.pierceLeft--;
          } else {
            a.stuck = true;
            e.model.root.attach(a.mesh);
          }
          break;
        }
      }
    } else {
      for (const d of defenders) {
        if (d.hp <= 0) continue;
        if (a.pos.distanceTo(d.pos.clone().add(new THREE.Vector3(0, 1.3, 0))) < 0.65) {
          let dmg = a.damage;
          if (d.pos.y > 2.5) dmg = Math.max(2, Math.round(dmg * 0.5));
          if (d.id === state.possessedDefenderId && fpsCtrl.isBlocking && d.shieldHp > 0) {
            d.shieldHp = Math.max(0, d.shieldHp - dmg);
            dmg = Math.round(dmg * 0.1);
            sfx.shieldBlock();
            stickArrowInPlayerShield();
          }
          d.hp -= dmg;
          if (d.id === state.possessedDefenderId && dmg > 0) flashFpsDamageVignette();
          a.stuck = true;
          if (d.hp <= 0) handleDefenderDeath(d);
          break;
        }
      }
    }
  }

  for (let i = flyingHelmets.length - 1; i >= 0; i--) {
    const h = flyingHelmets[i];
    h.life -= dt;
    h.vel.y -= 18 * dt;
    h.mesh.position.addScaledVector(h.vel, dt);
    h.mesh.rotation.x += h.rotVel.x * dt;
    h.mesh.rotation.z += h.rotVel.z * dt;
    if (h.mesh.position.y < 0.15) {
      h.mesh.position.y = 0.15;
      h.vel.set(0, 0, 0);
      h.rotVel.set(0, 0, 0);
    }
    if (h.life <= 0) {
      scene.remove(h.mesh);
      flyingHelmets.splice(i, 1);
    }
  }

  // Завершение волны (только когда и очередь спавна пуста, и все враги повержены)
  if (state.waveActive && spawnQueue.length === 0 && enemies.length > 0 && enemies.every(e => e.hp <= 0)) {
    state.waveActive = false;
    enemies.length = 0;
    clearTrebuchetShots();

    ladders.forEach(l => scene.remove(l.mesh));
    ladders.length = 0;

    const rewardWood = 75 + (state.ecoLvl - 1) * 55 + state.wave * 18;
    const rewardStone = 55 + (state.ecoLvl - 1) * 40 + state.wave * 14;
    const rewardGold = 65 + (state.ecoLvl - 1) * 35 + state.wave * 20;
    if (net.role === 'HOST') {
      const trW = Math.round(rewardWood * 0.4);
      const trS = Math.round(rewardStone * 0.4);
      const trG = Math.round(rewardGold * 0.4);
      state.treasury.wood += trW;
      state.treasury.stone += trS;
      state.treasury.gold += trG;
      const pCount = Math.max(1, net.players.length);
      const pW = Math.round((rewardWood - trW) / pCount) + 25;
      const pS = Math.round((rewardStone - trS) / pCount) + 15;
      const pG = Math.round((rewardGold - trG) / pCount) + 25;
      Object.values(net.wallets).forEach(w => {
        w.wood += pW; w.stone += pS; w.gold += pG;
      });
      syncHostPersonalHud();
    } else {
      state.wood += rewardWood;
      state.stone += rewardStone;
      state.gold += rewardGold;
    }
    state.wave++;
    planNextWave();

    const healRatio = 0.35 + (state.medLvl - 1) * 0.25;
    defenders.forEach(d => {
      if (d.hp > 0) {
        d.hp = Math.min(d.maxHp, d.hp + Math.round(d.maxHp * healRatio));
        d.shieldHp = d.maxShieldHp;
      }
    });

    const clearedWave = state.wave - 1;
    sfx.rankUp();
    spawnFloatingText(new THREE.Vector3(0, 8, 0), `${t('ftWaveClear')} +${rewardWood}🪵 +${rewardStone}🪨 +${rewardGold}👑`, '#4ade80', '19px');
    if (net.role === 'HOST') broadcastCoop({ type: 'WAVE_REPORT', clearedWave, rw: rewardWood, rs: rewardStone, rg: rewardGold, waveKills: state.waveKills, waveHeadshots: state.waveHeadshots, waveFallen: state.waveFallen });
    showWaveReport(clearedWave, rewardWood, rewardStone, rewardGold);
    uiNeedsRefresh = true;
  }

  if (state.waveActive && state.wave >= 3 && !state.gameOver) {
    setTrebuchetTimer(trebuchetTimer - dt);
    if (trebuchetTimer <= 0) {
      setTrebuchetTimer(Math.max(6.5, 12.5 - state.wave * 0.6));
      const sideId = state.nextWaveSides[Math.floor(Math.random() * state.nextWaveSides.length)] || 'north';
      const w = walls[sideId];
      const tx = w.pos.x + (sideId === 'north' || sideId === 'south' ? (Math.random() - 0.5) * 18 : 0);
      const tz = w.pos.z + (sideId === 'east' || sideId === 'west' ? (Math.random() - 0.5) * 18 : 0);
      const ty = w.hp > 0 ? 3.85 : 0.1;
      const ringGeo = new THREE.RingGeometry(1.8, 2.4, 24);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.75 });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.set(tx, ty + 0.08, tz);
      scene.add(ringMesh);
      const rockMesh = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.65, 0),
        new THREE.MeshStandardMaterial({ color: 0x44403c, emissive: 0xea580c, emissiveIntensity: 1.2 })
      );
      const startPos = new THREE.Vector3(tx * 2.8, 12, tz * 2.8);
      rockMesh.position.copy(startPos);
      scene.add(rockMesh);
      trebuchetShots.push({ startPos, target: new THREE.Vector3(tx, ty, tz), sideId, progress: 0, duration: 2.2, ringMesh, rockMesh });
    }
  }
  for (let i = trebuchetShots.length - 1; i >= 0; i--) {
    const ts = trebuchetShots[i];
    ts.progress += dt / ts.duration;
    if (ts.progress < 1) {
      const p = ts.progress;
      ts.rockMesh.position.lerpVectors(ts.startPos, ts.target, p);
      ts.rockMesh.position.y += Math.sin(p * Math.PI) * 26;
      ts.rockMesh.rotation.x += dt * 4;
      ts.ringMesh.scale.setScalar(0.85 + Math.sin(p * 18) * 0.12);
    } else {
      scene.remove(ts.ringMesh);
      scene.remove(ts.rockMesh);
      const w = walls[ts.sideId];
      if (w && w.hp > 0) w.hp = Math.max(0, w.hp - (65 + state.wave * 6));
      defenders.forEach(d => {
        if (d.hp > 0 && d.pos.distanceTo(ts.target) < 2.8) {
          d.hp -= 28;
          if (d.hp <= 0) handleDefenderDeath(d);
        }
      });
      sfx.shieldBlock();
      spawnFloatingText(ts.target.clone().add(new THREE.Vector3(0, 1.5, 0)), '☄️ КАМЕНЬ ОРДЫ!', '#f97316', '14px');
      spawnDustBurst(ts.target, 0xf97316, 14, 9);
      spawnDustBurst(ts.target, 0x57534e, 12, 8);
      trebuchetShots.splice(i, 1);
    }
  }

  if (uiNeedsRefresh || state.waveActive) updateUI();
}


// =========================================================================
// ИНТЕРФЕЙС, ПОРТРЕТЫ, МИНИ-КАРТА (РАДАР), ОТЧЕТ ПО ВОЛНЕ И ТАБЛИЦА ЛИДЕРОВ
// =========================================================================
function renderUnitPortraitSVG(unitClass, armorLvl) {
  const helmColor = unitClass === 'voivode' ? '#facc15' : (armorLvl === 1 ? '#94a3b8' : (armorLvl === 2 ? '#e2e8f0' : '#fbbf24'));
  const cloakColor = unitClass === 'voivode' ? '#f59e0b' : '#1d4ed8';
  const weaponSvg = unitClass === 'archer'
    ? `<path d="M48 16 Q56 32 48 48" stroke="#92400e" stroke-width="3" fill="none"/><line x1="48" y1="16" x2="48" y2="48" stroke="#e5e7eb" stroke-width="1"/>`
    : unitClass === 'voivode'
    ? `<line x1="50" y1="14" x2="50" y2="52" stroke="#78350f" stroke-width="3"/><path d="M50 16 L60 22 L56 32 L50 28 Z" fill="#facc15"/>`
    : unitClass === 'spearman'
    ? `<line x1="50" y1="14" x2="50" y2="54" stroke="#78350f" stroke-width="2.6"/><polygon points="50,7 46,16 54,16" fill="#e2e8f0"/>`
    : `<line x1="50" y1="16" x2="50" y2="50" stroke="#e2e8f0" stroke-width="3"/><line x1="45" y1="42" x2="55" y2="42" stroke="#d97706" stroke-width="3"/>`;

  return `<svg viewBox="0 0 64 64" class="w-14 h-14">
    <path d="M14 60 L20 34 L44 34 L50 60 Z" fill="${cloakColor}"/>
    <circle cx="32" cy="26" r="10" fill="#18181b"/>
    <path d="M21 24 Q32 8 43 24 Z" fill="${helmColor}"/>
    <rect x="19" y="23" width="26" height="3.5" rx="1.5" fill="${helmColor}"/>
    ${unitClass === 'voivode' ? `<polygon points="32,7 29,14 35,14" fill="#facc15"/>` : ''}
    <circle cx="28" cy="27" r="1.5" fill="#fef08a"/>
    <circle cx="36" cy="27" r="1.5" fill="#fef08a"/>
    ${weaponSvg}
  </svg>`;
}

function updateUI() {
  document.getElementById('ui-wave').textContent = state.wave;
  document.getElementById('ui-wood').textContent = state.wood;
  document.getElementById('ui-stone').textContent = state.stone;
  document.getElementById('ui-gold').textContent = state.gold;

  const aliveEnemies = enemies.filter(e => e.hp > 0).length + spawnQueue.length;
  document.getElementById('ui-enemies-left').textContent = aliveEnemies;
  const aliveDefs = defenders.filter(d => d.hp > 0);
  document.getElementById('ui-garrison-total').textContent = aliveDefs.length;
  const keepEl = document.getElementById('ui-keep-hp');
  keepEl.textContent = `${Math.max(0, Math.round(state.keepHp))}`;
  keepEl.className = state.keepHp < 400 ? 'font-bold text-red-400 text-sm' : 'font-bold text-emerald-400 text-sm';

  state.selectedDefenderIds = state.selectedDefenderIds.filter(id => aliveDefs.some(d => d.id === id && canControlDefender(d)));

  const phaseBadge = document.getElementById('ui-phase-badge');
  const startBtn = document.getElementById('btn-start-wave');
  const fpsStartBtn = document.getElementById('btn-fps-start-wave');
  if (fpsStartBtn) {
    fpsStartBtn.classList.toggle('hidden', state.mode !== 'FPS' || state.waveActive || state.gameOver);
    const fSp = fpsStartBtn.querySelector('span:last-child');
    if (fSp && net.role !== 'SOLO') {
      fSp.textContent = state.waveCountdown > 0
        ? `Штурм через ${Math.ceil(state.waveCountdown)}с`
        : (state.amIReady ? `✅ Готов (${state.readyCount}/${state.totalPlayers})` : `Готов! (${state.readyCount}/${state.totalPlayers}) [G]`);
    }
  }
  const previewEl = document.getElementById('ui-wave-preview');
  if (previewEl) {
    previewEl.textContent = state.waveActive ? '' : getWavePreviewText(state.wave);
  }
  if (state.paused) {
    phaseBadge.textContent = t('phasePause');
    phaseBadge.className = 'ml-1 text-[11px] px-2 py-0.5 rounded bg-amber-950 text-amber-200 border border-amber-500/50';
    startBtn.disabled = state.waveActive;
  } else if (state.waveActive) {
    phaseBadge.textContent = t('phaseAssault');
    phaseBadge.className = 'ml-1 text-[11px] px-2 py-0.5 rounded bg-red-950 text-red-200 border border-red-500/50';
    startBtn.disabled = true;
  } else if (net.role !== 'SOLO' && state.waveCountdown > 0) {
    const secLeft = Math.ceil(state.waveCountdown);
    phaseBadge.textContent = `⏳ Штурм через ${secLeft}с...`;
    phaseBadge.className = 'ml-1 text-[11px] px-2 py-0.5 rounded bg-red-950 text-amber-300 border border-amber-400 animate-pulse';
    startBtn.disabled = false;
    const sp = startBtn.querySelector('span:last-child');
    if (sp) sp.textContent = `Отмена (${secLeft}с)`;
  } else {
    const sideNames = state.nextWaveSides.map(s => t('wallsShort')[s] || walls[s].name).join(', ');
    phaseBadge.textContent = `${t('phaseThreat')}: ${sideNames}`;
    phaseBadge.className = 'ml-1 text-[11px] px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/40';
    startBtn.disabled = false;
    const sp = startBtn.querySelector('span:last-child');
    if (sp) {
      if (net.role !== 'SOLO') {
        sp.textContent = state.amIReady
          ? `✅ Готов (${state.readyCount}/${state.totalPlayers})`
          : `Готов! (${state.readyCount}/${state.totalPlayers})`;
      } else {
        sp.textContent = t('btnFight');
      }
    }
  }

  const isCoop = net.role !== 'SOLO';
  const bank = getTreasuryBank();
  const trHud = document.getElementById('ui-treasury-hud');
  const donateBtn = document.getElementById('btn-donate-treasury');
  if (trHud) trHud.classList.toggle('hidden', !isCoop);
  if (donateBtn) {
    donateBtn.classList.toggle('hidden', !isCoop);
    donateBtn.disabled = (state.wood < 25 || state.stone < 20 || state.gold < 25);
  }
  if (isCoop) {
    document.getElementById('ui-tr-wood').textContent = state.treasury.wood;
    document.getElementById('ui-tr-stone').textContent = state.treasury.stone;
    document.getElementById('ui-tr-gold').textContent = state.treasury.gold;
  }

  const smCost = state.smithyLvl === 1 ? 90 : (state.smithyLvl === 2 ? 170 : 170 + (state.smithyLvl - 2) * 110);
  document.getElementById('ui-smithy-lvl').textContent = `${t('lvl')}${state.smithyLvl}`;
  document.getElementById('ui-smithy-desc').textContent = `${t('dmgDesc')}: +${(state.smithyLvl - 1) * 35}%${state.smithyLvl >= 3 ? t('fireTag') : ''}`;
  document.getElementById('cost-smithy').textContent = `${smCost}👑`;
  document.getElementById('btn-up-smithy').disabled = (bank.gold < smCost);

  const arCost = state.armoryLvl === 1 ? 90 : (state.armoryLvl === 2 ? 170 : 170 + (state.armoryLvl - 2) * 110);
  document.getElementById('ui-armory-lvl').textContent = `${t('lvl')}${state.armoryLvl}`;
  document.getElementById('ui-armory-desc').textContent = `${t('hpShDesc')}: +${(state.armoryLvl - 1) * 40}%`;
  document.getElementById('cost-armory').textContent = `${arCost}👑`;
  document.getElementById('btn-up-armory').disabled = (bank.gold < arCost);

  const rkBtn = document.getElementById('btn-repair-keep');
  if (rkBtn) rkBtn.disabled = (state.keepHp >= state.maxKeepHp || bank.wood < 60 || bank.stone < 40);

  const ecoW = state.ecoLvl === 1 ? 70 : 130;
  const ecoS = state.ecoLvl === 1 ? 50 : 100;
  document.getElementById('ui-eco-lvl').textContent = `${t('lvl')}${state.ecoLvl}`;
  document.getElementById('ui-eco-desc').textContent = `${t('incomeDesc')}: +${75 + (state.ecoLvl - 1) * 55}🪵 +${55 + (state.ecoLvl - 1) * 40}🪨 +${65 + (state.ecoLvl - 1) * 35}👑`;
  document.getElementById('cost-eco').textContent = state.ecoLvl >= 3 ? t('max') : `${ecoW}🪵 ${ecoS}🪨`;
  document.getElementById('btn-up-eco').disabled = (state.ecoLvl >= 3 || bank.wood < ecoW || bank.stone < ecoS);

  const medCost = state.medLvl === 1 ? 75 : 145;
  document.getElementById('ui-med-lvl').textContent = `${t('lvl')}${state.medLvl}`;
  document.getElementById('ui-med-desc').textContent = `${t('healDesc')}: ${35 + (state.medLvl - 1) * 25}% HP`;
  document.getElementById('cost-med').textContent = state.medLvl >= 3 ? t('max') : `${medCost}👑`;
  document.getElementById('btn-up-med').disabled = (state.medLvl >= 3 || bank.gold < medCost);

  const w = walls[state.selectedWallId];
  const wallTitles = t('wallTitles');
  const bBtn = document.getElementById('btn-build-ballista');
  const bCost = document.getElementById('ui-ballista-cost');
  const wallHpWrap = document.getElementById('wall-hp-wrap');
  const wallHireWrap = document.getElementById('wall-hire-wrap');

  if (state.selectedTowerId) {
    const tw = towers[state.selectedTowerId];
    document.getElementById('ui-wall-name').textContent = t('towers')[tw.id] || tw.name;
    document.getElementById('ui-wall-lvl').textContent = t('openTower');
    wallHpWrap.classList.add('opacity-40');
    wallHireWrap.classList.add('opacity-40', 'pointer-events-none');

    document.getElementById('btn-repair-wall').disabled = true;
    document.getElementById('btn-upgrade-wall').disabled = true;
    const spBtn = document.getElementById('btn-build-spikes'); if (spBtn) spBtn.disabled = true;
    const soBtn = document.getElementById('btn-sortie'); if (soBtn) soBtn.disabled = true;
    const voBtn = document.getElementById('btn-volley'); if (voBtn) voBtn.disabled = true;

    if (tw.hasBallista) {
      bCost.textContent = t('built');
      bBtn.disabled = true;
    } else {
      bCost.textContent = '75🪵 45🪨';
      bBtn.disabled = (!canControlTower(tw.id) || state.wood < 75 || state.stone < 45);
    }
  } else {
    wallHpWrap.classList.remove('opacity-40');
    wallHireWrap.classList.remove('opacity-40', 'pointer-events-none');

    document.getElementById('ui-wall-name').textContent = t('walls')[w.id] || w.name;
    document.getElementById('ui-wall-lvl').textContent = `${t('lvl')} ${w.level}: ${wallTitles[w.level - 1]}`;
    document.getElementById('ui-wall-hp').textContent = `${Math.max(0, Math.round(w.hp))} / ${w.maxHp}`;
    document.getElementById('ui-wall-hp-bar').style.width = `${Math.max(0, (w.hp / w.maxHp) * 100)}%`;

    document.getElementById('btn-repair-wall').disabled = (w.hp >= w.maxHp || state.wood < 25 || state.stone < 10);
    const wWood = w.level === 1 ? 90 : 160;
    const wStone = w.level === 1 ? 60 : 130;
    document.getElementById('cost-wall-up').textContent = w.level >= 3 ? t('max') : `${wWood}🪵 ${wStone}🪨`;
    document.getElementById('btn-upgrade-wall').disabled = (w.level >= 3 || state.wood < wWood || state.stone < wStone);

    const spCostEl = document.getElementById('ui-spikes-cost');
    const spBtnEl = document.getElementById('btn-build-spikes');
    if (spCostEl && spBtnEl) {
      spCostEl.textContent = w.spikesHp >= w.spikesMaxHp ? t('intact') : (w.spikesHp > 0 ? `${Math.round(w.spikesHp)} HP` : '55🪵 25🪨');
      spBtnEl.disabled = (w.spikesHp >= w.spikesMaxHp || state.wood < 55 || state.stone < 25);
    }
    const soCdEl = document.getElementById('ui-sortie-cd');
    const soBtnEl = document.getElementById('btn-sortie');
    if (soCdEl && soBtnEl) {
      const hasInf = aliveDefs.some(d => d.unitClass !== 'archer' && (d.wallId === w.id || d.pos.distanceTo(w.pos) < 18));
      soCdEl.textContent = w.sortieCooldown > 0 ? `${Math.ceil(w.sortieCooldown)}${t('sec')}` : (hasInf ? t('ready') : t('noInf'));
      soBtnEl.disabled = (w.sortieCooldown > 0 || !hasInf);
    }
    const voCdEl = document.getElementById('ui-volley-cd');
    const voBtnEl = document.getElementById('btn-volley');
    if (voCdEl && voBtnEl) {
      const hasArch = aliveDefs.some(d => d.unitClass === 'archer' && (d.wallId === w.id || d.pos.distanceTo(w.pos) < 18));
      const hasEn = enemies.some(e => e.hp > 0);
      voCdEl.textContent = w.volleyCooldown > 0 ? `${Math.ceil(w.volleyCooldown)}${t('sec')}` : (hasArch ? t('ready') : t('noArch'));
      voBtnEl.disabled = (w.volleyCooldown > 0 || !hasArch || !hasEn);
    }

    if (w.hasBallista) {
      bCost.textContent = t('built');
      bBtn.disabled = true;
    } else if (w.level < 2) {
      bCost.textContent = t('needWall2');
      bBtn.disabled = true;
    } else {
      bCost.textContent = '80🪵 50🪨';
      bBtn.disabled = (state.wood < 80 || state.stone < 50);
    }

    const occCount = w.occupants.filter(o => o !== null).length;
    document.getElementById('ui-wall-slots').textContent = `${occCount}/18`;
    const refillBtn = document.getElementById('btn-refill-wall');
    if (refillBtn) refillBtn.disabled = (occCount >= 18 || (state.wood < 15 && state.gold < 12));
    const ownWall = canControlWall(w.id);
    const ownerEl = document.getElementById('ui-wall-owner');
    const pingBtn = document.getElementById('btn-ping-help');
    if (ownerEl) {
      ownerEl.classList.toggle('hidden', !isCoop);
      if (isCoop) {
        const ownerKey = net.wallAssignment[w.id];
        const col = SIDE_COLORS[ownerKey === 'BOT' ? 'bot' : (ownerKey || w.id)] || SIDE_COLORS.bot;
        const oName = state.wallOwners[w.id] || 'Союзник';
        ownerEl.textContent = ownWall ? `${col.dot} Ваша стена (${oName})` : `${col.dot} Стена: ${oName} (только просмотр)`;
      }
    }
    if (pingBtn) pingBtn.classList.toggle('hidden', !(isCoop && ownWall));

    if (!ownWall) {
      ['btn-repair-wall','btn-upgrade-wall','btn-build-ballista','btn-build-spikes','btn-sortie','btn-volley','btn-refill-wall','btn-hire-archer','btn-hire-swordsman','btn-hire-spearman','btn-hire-voivode'].forEach(bid => {
        const el = document.getElementById(bid);
        if (el) el.disabled = true;
      });
    } else {
      document.getElementById('btn-hire-archer').disabled = (occCount >= 18 || state.wood < 25 || state.gold < 12);
      document.getElementById('btn-hire-swordsman').disabled = (occCount >= 18 || state.wood < 15 || state.gold < 18);
      const hsp = document.getElementById('btn-hire-spearman');
      if (hsp) hsp.disabled = (occCount >= 18 || state.wood < 20 || state.gold < 24);

      const hasVoivode = aliveDefs.some(d => d.unitClass === 'voivode' && canControlDefender(d));
      document.getElementById('ui-voivode-cost').textContent = hasVoivode ? t('inRanks') : '140👑';
      document.getElementById('btn-hire-voivode').disabled = (occCount >= 18 || hasVoivode || state.gold < 140);
    }
  }

  const singlePanel = document.getElementById('single-unit-panel');
  const squadPanel = document.getElementById('squad-panel');

  if (state.mode === 'RTS') {
    if (state.selectedDefenderIds.length === 1) {
      const def = aliveDefs.find(d => d.id === state.selectedDefenderIds[0]);
      if (def) {
        singlePanel.classList.remove('hidden');
        squadPanel.classList.add('hidden');
        const rank = getRankInfo(def.xp);
        const nextRank = RANKS.find(r => r.minXp > def.xp);
        const baseDmg = def.unitClass === 'voivode' ? 62 : (def.unitClass === 'spearman' ? 48 : (def.unitClass === 'archer' ? 34 : 44));
        const finalDmg = Math.round(baseDmg * (1 + (state.smithyLvl - 1) * 0.35) * rank.dmgMult);
        const classLabel = t(def.unitClass) || t('swordsman');

        document.getElementById('ui-unit-portrait').innerHTML = renderUnitPortraitSVG(def.unitClass, state.armoryLvl);
        document.getElementById('ui-unit-name').textContent = def.name;
        document.getElementById('ui-unit-rank').textContent = rank.name;
        document.getElementById('ui-unit-rank').style.color = rank.color;
        document.getElementById('ui-unit-class').textContent = classLabel;
        document.getElementById('ui-unit-hp').textContent = `${Math.round(def.hp)} / ${def.maxHp}`;
        document.getElementById('ui-unit-dmg').textContent = finalDmg;
        document.getElementById('ui-unit-spd').textContent = `${Math.round(rank.atkSpeed * 100)}%`;
        document.getElementById('ui-unit-xp').textContent = nextRank ? `${def.xp} / ${nextRank.minXp}` : `${def.xp} (${t('max')})`;
        document.getElementById('ui-unit-order').textContent = t('orders')[def.order] || t('orders').HOLD;

        document.querySelectorAll('#single-unit-panel .order-btn').forEach(b => {
          b.classList.toggle('active-order', b.dataset.order === def.order);
        });
      }
    } else if (state.selectedDefenderIds.length > 1) {
      singlePanel.classList.add('hidden');
      squadPanel.classList.remove('hidden');
      const squad = aliveDefs.filter(d => state.selectedDefenderIds.includes(d.id));
      document.getElementById('ui-squad-count').textContent = `${squad.length} ${t('squadUnits')}`;
      const iconsHtml = squad.map(d => {
        const ic = d.unitClass === 'voivode' ? '👑' : (d.unitClass === 'spearman' ? '🔱' : (d.unitClass === 'archer' ? '🏹' : '⚔️'));
        return `<span class="px-1.5 py-0.5 rounded bg-stone-800 border border-stone-600 text-[11px]" title="${d.name}">${ic}</span>`;
      }).join('');
      document.getElementById('ui-squad-icons').innerHTML = iconsHtml;

      const commonOrder = squad[0]?.order || 'HOLD';
      document.querySelectorAll('#squad-panel .order-btn').forEach(b => {
        b.classList.toggle('active-order', b.dataset.order === commonOrder);
      });
    } else {
      singlePanel.classList.add('hidden');
      squadPanel.classList.add('hidden');
    }
  }

  const fpsDef = aliveDefs.find(d => d.id === state.possessedDefenderId);
  if (fpsDef) {
    const rank = getRankInfo(fpsDef.xp);
    document.getElementById('fps-hero-name').textContent = fpsDef.name;
    document.getElementById('fps-hero-rank').textContent = rank.name;
    document.getElementById('fps-hero-hp-text').textContent = `${Math.round(fpsDef.hp)} / ${fpsDef.maxHp} HP`;
    document.getElementById('fps-hero-hp-bar').style.width = `${Math.max(0, (fpsDef.hp / fpsDef.maxHp) * 100)}%`;
    const shPct = fpsDef.unitClass === 'archer' ? 0 : Math.round((fpsDef.shieldHp / fpsDef.maxShieldHp) * 100);
    document.getElementById('fps-shield-text').textContent = fpsDef.unitClass === 'archer' ? t('fpsBow') : `${t('fpsShield')}: ${shPct}%`;
  }
}

function updateMinimap() {
  const mc = document.getElementById('minimap-canvas');
  if (!mc) return;
  const ctx = mc.getContext('2d');
  const size = mc.width;
  const half = size / 2;
  const scale = size / 140; // Мир +-70м

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#111815';
  ctx.fillRect(0, 0, size, size);

  // Внутренний двор
  const yardHalf = 18 * scale;
  ctx.fillStyle = '#25211b';
  ctx.fillRect(half - yardHalf, half - yardHalf, yardHalf * 2, yardHalf * 2);

  // Терем
  const keepHalf = 3.6 * scale;
  ctx.fillStyle = '#fbbf24';
  ctx.fillRect(half - keepHalf, half - keepHalf, keepHalf * 2, keepHalf * 2);

  // 4 стены
  let anyBreach = false;
  let anyLow = false;
  const wallColor = w => {
    if (w.hp <= 0) { anyBreach = true; return '#ef4444'; }
    const ratio = w.hp / w.maxHp;
    if (ratio < 0.45) { anyLow = true; return '#f97316'; }
    return '#22c55e';
  };

  ctx.lineWidth = 3;
  // North
  ctx.strokeStyle = wallColor(walls.north);
  ctx.beginPath(); ctx.moveTo(half - yardHalf, half - yardHalf); ctx.lineTo(half + yardHalf, half - yardHalf); ctx.stroke();
  // South
  ctx.strokeStyle = wallColor(walls.south);
  ctx.beginPath(); ctx.moveTo(half - yardHalf, half + yardHalf); ctx.lineTo(half + yardHalf, half + yardHalf); ctx.stroke();
  // East
  ctx.strokeStyle = wallColor(walls.east);
  ctx.beginPath(); ctx.moveTo(half + yardHalf, half - yardHalf); ctx.lineTo(half + yardHalf, half + yardHalf); ctx.stroke();
  // West
  ctx.strokeStyle = wallColor(walls.west);
  ctx.beginPath(); ctx.moveTo(half - yardHalf, half - yardHalf); ctx.lineTo(half - yardHalf, half + yardHalf); ctx.stroke();

  // Башни
  Object.values(towers).forEach(t => {
    const tx = half + t.x * scale;
    const tz = half + t.z * scale;
    ctx.fillStyle = t.hasBallista ? '#38bdf8' : '#a8a29e';
    ctx.beginPath();
    ctx.arc(tx, tz, 2.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Стрелки угрозы на мини-карте до начала волны
  if (!state.waveActive) {
    ctx.fillStyle = '#ef4444';
    state.nextWaveSides.forEach(sid => {
      const w = walls[sid];
      const wx = half + w.dir.x * 34 * scale;
      const wz = half + w.dir.z * 34 * scale;
      ctx.beginPath();
      ctx.arc(wx, wz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Враги
  for (const e of enemies) {
    if (e.hp <= 0) continue;
    const ex = half + e.pos.x * scale;
    const ez = half + e.pos.z * scale;
    ctx.fillStyle = e.type === 'ram' ? '#fb923c' : '#ef4444';
    if (e.type === 'ram') {
      ctx.fillRect(ex - 2, ez - 2, 4, 4);
    } else {
      ctx.fillRect(ex - 1, ez - 1, 2, 2);
    }
  }

  // Защитники в цветах своих фракций
  for (const d of defenders) {
    if (d.hp <= 0) continue;
    const dx = half + d.pos.x * scale;
    const dz = half + d.pos.z * scale;
    const isHero = d.id === state.possessedDefenderId;
    const isPeer = Boolean(net.remotePeers && net.remotePeers.some(p => p.defId === d.id));
    const fCol = SIDE_COLORS[d.ownerSide || d.wallId]?.css || '#38bdf8';
    ctx.fillStyle = state.selectedDefenderIds.includes(d.id) ? '#ffffff' : fCol;
    ctx.beginPath();
    ctx.arc(dx, dz, (isHero || isPeer) ? 3.1 : 1.8, 0, Math.PI * 2);
    ctx.fill();
    if (isHero || isPeer) {
      ctx.strokeStyle = isHero ? '#facc15' : '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
  // Маяки подмоги
  const nowMs = performance.now();
  state.helpPings = (state.helpPings || []).filter(p => p.until > nowMs);
  state.helpPings.forEach(p => {
    const px = half + p.x * scale;
    const pz = half + p.z * scale;
    const r = 4 + (Math.sin(nowMs * 0.012) * 0.5 + 0.5) * 4;
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, pz, r, 0, Math.PI * 2);
    ctx.stroke();
  });

  const alertEl = document.getElementById('minimap-alert');
  if (alertEl) {
    if (anyBreach) {
      alertEl.textContent = t('perimBreach');
      alertEl.className = 'text-[9px] font-extrabold text-red-400 animate-pulse';
    } else if (anyLow) {
      alertEl.textContent = t('perimLow');
      alertEl.className = 'text-[9px] font-bold text-orange-400';
    } else {
      alertEl.textContent = t('perimOk');
      alertEl.className = 'text-[9px] font-bold text-emerald-400';
    }
  }
}

function updateScreenBadges() {
  const placedLabels = [];
  const camZoomedOut = state.mode === 'RTS' && rtsCam.dist > 44;
  const updateEntityBadge = (ent, yOffset) => {
    if (ent.hp <= 0 || ent.id === state.possessedDefenderId) {
      ent.badgeEl.style.display = 'none';
      return;
    }
    const worldPos = ent.pos.clone().add(new THREE.Vector3(0, yOffset, 0));
    const proj = worldPos.project(camera);
    if (proj.z > 1 || proj.x < -1.1 || proj.x > 1.1 || proj.y < -1.1 || proj.y > 1.1) {
      ent.badgeEl.style.display = 'none';
      return;
    }
    const sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
    ent.badgeEl.style.display = 'flex';
    ent.badgeEl.style.left = `${sx}px`;
    ent.badgeEl.style.top = `${sy}px`;
    ent.hpFillEl.style.width = `${Math.max(0, (ent.hp / ent.maxHp) * 100)}%`;
    const nameEl = ent.badgeEl.firstElementChild;
    if (nameEl && ent.unitClass) {
      const overlaps = placedLabels.some(p => Math.abs(p.x - sx) < 54 && Math.abs(p.y - sy) < 18);
      const isSelected = state.selectedDefenderIds.includes(ent.id);
      if ((camZoomedOut || overlaps) && !isSelected) {
        nameEl.style.display = 'none';
      } else {
        nameEl.style.display = 'block';
        placedLabels.push({ x: sx, y: sy });
      }
    }
  };

  const peerByDef = new Map();
  if (net.remotePeers) {
    net.remotePeers.forEach(p => { if (p.defId) peerByDef.set(p.defId, p.name); });
  }
  defenders.forEach(d => {
    const nameEl = d.badgeEl.firstElementChild;
    const peerName = peerByDef.get(d.id);
    if (nameEl) {
      const want = peerName ? `🤝 ${peerName}` : d.name;
      if (nameEl.textContent !== want) nameEl.textContent = want;
      if (peerName) nameEl.className = 'text-[10px] font-extrabold text-emerald-300 drop-shadow mb-0.5';
    }
    updateEntityBadge(d, 2.55);
  });

  let shownEnemies = 0;
  const MAX_ENEMY_BADGES = 36;
  const scoredEnemies = [];
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.hp <= 0) { e.badgeEl.style.display = 'none'; continue; }
    const dist = e.pos.distanceTo(camera.position);
    const isPriority = (e.type === 'warchief' || e.type === 'ram' || e.type === 'siegetower' || e.type === 'shaman' || e.hp < e.maxHp);
    if (!isPriority && dist > 42) {
      e.badgeEl.style.display = 'none';
      continue;
    }
    scoredEnemies.push({ e, score: (isPriority ? -100 : 0) + dist });
  }
  scoredEnemies.sort((a, b) => a.score - b.score);
  for (let i = 0; i < scoredEnemies.length; i++) {
    const e = scoredEnemies[i].e;
    if (shownEnemies < MAX_ENEMY_BADGES) {
      updateEntityBadge(e, (e.type === 'ram' || e.type === 'siegetower') ? 3.2 : 2.45);
      if (e.badgeEl.style.display !== 'none') shownEnemies++;
    } else {
      e.badgeEl.style.display = 'none';
    }
  }
}

function showWaveReport(clearedWave, rewardWood, rewardStone, rewardGold) {
  if (state.mode === 'FPS') exitFirstPerson();
  document.getElementById('rep-title').textContent = t('repTitle', { w: clearedWave });
  document.getElementById('rep-kills').textContent = state.waveKills;
  document.getElementById('rep-headshots').textContent = state.waveHeadshots;

  const aliveDefs = defenders.filter(d => d.hp > 0);
  document.getElementById('rep-alive').textContent = aliveDefs.length;
  document.getElementById('rep-rewards').textContent = `+${rewardWood}🪵 +${rewardStone}🪨 +${rewardGold}👑`;

  const fallenEl = document.getElementById('rep-fallen-list');
  const fallenCountEl = document.getElementById('rep-fallen-count');
  fallenCountEl.textContent = t('repFallenCnt', { n: state.waveFallen.length });

  if (state.waveFallen.length === 0) {
    fallenEl.innerHTML = `<div class="text-emerald-400 font-semibold py-1">${t('repNoLoss')}</div>`;
  } else {
    fallenEl.innerHTML = state.waveFallen.map(f => {
      const ic = f.unitClass === 'voivode' ? '👑' : (f.unitClass === 'spearman' ? '🔱' : (f.unitClass === 'archer' ? '🏹' : '⚔️'));
      return `<div class="flex items-center justify-between bg-stone-900/70 px-2.5 py-1 rounded-lg border border-stone-800">
        <span class="font-semibold text-stone-200">${ic} ${f.name} <span class="text-stone-400 font-normal">(${f.rank})</span></span>
        <span class="text-[11px] text-rose-300">${f.wallName}</span>
      </div>`;
    }).join('');
  }

  if (aliveDefs.length > 0) {
    const mvp = [...aliveDefs].sort((a, b) => b.xp - a.xp)[0];
    document.getElementById('rep-mvp').textContent = `${mvp.name} (${getRankInfo(mvp.xp).name}, ${mvp.xp} XP)`;
  } else {
    document.getElementById('rep-mvp').textContent = t('repNoSurv');
  }

  const sideNames = state.nextWaveSides.map(sid => t('wallsShort')[sid] || walls[sid].name).join(', ');
  document.getElementById('rep-next-threat').textContent = `${sideNames} (${getWavePreviewText(state.wave)})`;
  recordLeaderboardRun(state.wave - 1, state.kills);
  document.getElementById('wave-report-modal').classList.remove('hidden');
}

// =========================================================================
// ТАБЛИЦА ЛИДЕРОВ И АДАПТЕР БРАУЗЕРНОЙ ПЛОЩАДКИ
// =========================================================================
const LB_STORAGE_KEY = 'zloy_gorod_leaderboard_v1';
const LB_NAME_KEY = 'zloy_gorod_player_name_v1';
const LB_SEED_ENTRIES = [
  { id: 'seed_1', name: 'Князь Василий', waves: 7, kills: 520, isSeed: true, date: 'Летопись' },
  { id: 'seed_2', name: 'Воевода Добрыня', waves: 5, kills: 360, isSeed: true, date: 'Летопись' },
  { id: 'seed_3', name: 'Сотник Ратибор', waves: 4, kills: 275, isSeed: true, date: 'Летопись' },
  { id: 'seed_4', name: 'Лучник Микула', waves: 3, kills: 185, isSeed: true, date: 'Летопись' },
  { id: 'seed_5', name: 'Ополченец Тимофей', waves: 2, kills: 105, isSeed: true, date: 'Летопись' }
];
const currentRunId = 'run_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
let memLeaderboard = null;
let memPlayerName = 'Князь';



function getPlayerName() {
  const saved = safeStorageGet(LB_NAME_KEY);
  if (saved && saved.trim()) memPlayerName = saved.trim().slice(0, 20);
  return memPlayerName;
}

function setPlayerName(newName) {
  const clean = (newName || '').trim().slice(0, 20) || 'Князь';
  memPlayerName = clean;
  safeStorageSet(LB_NAME_KEY, clean);
  const list = loadLeaderboard();
  const cur = list.find(e => e.id === currentRunId);
  if (cur) {
    cur.name = clean;
    saveLeaderboard(list);
  }
  renderLeaderboard();
}

function loadLeaderboard() {
  if (!memLeaderboard) {
    const raw = safeStorageGet(LB_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) memLeaderboard = parsed;
      } catch (e) {}
    }
    if (!memLeaderboard) memLeaderboard = LB_SEED_ENTRIES.map(e => ({ ...e }));
  }
  return memLeaderboard.slice().sort((a, b) => (b.waves - a.waves) || (b.kills - a.kills));
}

function saveLeaderboard(entries) {
  const sorted = entries.slice().sort((a, b) => (b.waves - a.waves) || (b.kills - a.kills)).slice(0, 20);
  memLeaderboard = sorted;
  safeStorageSet(LB_STORAGE_KEY, JSON.stringify(sorted));
}

function submitScoreToPlatform(wavesCleared, totalKills) {
  submitPlatformScore(wavesCleared, totalKills, getPlayerName());
}

function recordLeaderboardRun(wavesCleared, totalKills) {
  const list = loadLeaderboard();
  const idx = list.findIndex(e => e.id === currentRunId);
  const today = new Date().toLocaleDateString('ru-RU');
  const entry = {
    id: currentRunId,
    name: getPlayerName(),
    waves: Math.max(0, wavesCleared),
    kills: Math.max(0, totalKills),
    isSeed: false,
    date: today
  };
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  saveLeaderboard(list);
  submitScoreToPlatform(entry.waves, entry.kills);
  const sorted = loadLeaderboard();
  const rank = sorted.findIndex(e => e.id === currentRunId) + 1;
  return rank > 0 ? rank : sorted.length;
}

function renderLeaderboard() {
  const rowsEl = document.getElementById('lb-rows');
  const statusEl = document.getElementById('lb-platform-status');
  const nameInput = document.getElementById('lb-player-name');
  if (nameInput && !nameInput.value) nameInput.value = getPlayerName();
  if (statusEl) {
    const hasPlatform = isPlatformConnected();
    statusEl.textContent = hasPlatform ? t('lbSubSync') : t('lbSubLocal');
  }
  if (!rowsEl) return;
  const list = loadLeaderboard().slice(0, 15);
  rowsEl.innerHTML = list.map((e, i) => {
    const medal = i === 0 ? '🥇' : (i === 1 ? '🥈' : (i === 2 ? '🥉' : `#${i + 1}`));
    const isMe = e.id === currentRunId;
    const rowCls = isMe ? 'bg-amber-900/35 text-amber-200 font-bold' : (e.isSeed ? 'text-stone-300' : 'text-emerald-200');
    const badge = isMe ? ' <span class="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/30 text-amber-200 ml-1">ВЫ</span>' : (e.isSeed ? ' <span class="text-[9px] text-stone-500 ml-1">(Летопись)</span>' : '');
    return `<div class="grid grid-cols-12 items-center px-3 py-2 ${rowCls}">
      <div class="col-span-2 font-bold">${medal}</div>
      <div class="col-span-5 truncate">${e.name}${badge}</div>
      <div class="col-span-2 text-right font-bold text-amber-300">${e.waves}</div>
      <div class="col-span-3 text-right text-red-300">${e.kills}</div>
    </div>`;
  }).join('');
}

window.ZloyGorodLeaderboard = { recordLeaderboardRun, loadLeaderboard, setPlayerName };

function triggerGameOver() {
  if (state.gameOver) return;
  state.gameOver = true;
  exitFirstPerson();
  const wavesCleared = Math.max(0, state.wave - 1);
  const rank = recordLeaderboardRun(wavesCleared, state.kills);
  document.getElementById('stat-waves').textContent = wavesCleared;
  document.getElementById('stat-kills').textContent = state.kills;
  document.getElementById('stat-rank').textContent = `#${rank}`;
  document.getElementById('gameover-player-name').value = getPlayerName();
  document.getElementById('gameover-modal').classList.remove('hidden');
}



// =========================================================================
// ВВОД, ПРИВЯЗКА КНОПОК, ГЛАВНЫЙ ЦИКЛ ANIMATE() И ИНИЦИАЛИЗАЦИЯ
// =========================================================================
const keys = {};
const raycaster = new THREE.Raycaster();
const mouseNDC = new THREE.Vector2();
const selBoxEl = document.getElementById('selection-box');

function selectWall(wallId) {
  state.selectedWallId = wallId;
  state.selectedTowerId = null;
  Object.values(walls).forEach(w => { w.selectOutline.visible = (w.id === wallId); });
  Object.values(towers).forEach(t => { t.selectRing.visible = false; });
}

function selectTower(towerId) {
  state.selectedTowerId = towerId;
  Object.values(walls).forEach(w => { w.selectOutline.visible = false; });
  Object.values(towers).forEach(t => { t.selectRing.visible = (t.id === towerId); });
}

function togglePause() {
  state.paused = !state.paused;
  const btn = document.getElementById('btn-pause');
  if (btn) btn.textContent = state.paused ? '▶' : '⏸';
  updateUI();
}

function toggleSpeed() {
  state.gameSpeed = state.gameSpeed === 1 ? 2 : 1;
  const btn = document.getElementById('btn-speed');
  if (btn) btn.textContent = `${state.gameSpeed}x`;
}

function retreatSelectedToKeep() {
  const selected = defenders.filter(d => d.hp > 0 && canControlDefender(d) && state.selectedDefenderIds.includes(d.id));
  if (!selected.length) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_MOVE', ids: selected.map(d => d.id), x: 0, y: 0.05, z: 7.2 });
    sfx.order();
    return;
  }
  selected.forEach((d, idx) => {
    const ang = (idx / Math.max(1, selected.length)) * Math.PI * 2;
    const tp = new THREE.Vector3(Math.cos(ang) * 7.2, 0.05, Math.sin(ang) * 7.2);
    resolveEntityCollisions(tp, 0.55, false);
    d.targetPos.copy(tp);
    d.waypoints = buildDefenderWaypoints(d.pos, tp);
  });
  sfx.order();
}

function startGameFromMenu() {
  if (!state.inMenu) return;
  sfx.init();
  const nameVal = document.getElementById('menu-player-name')?.value;
  if (nameVal) setPlayerName(nameVal);

  if (net.role !== 'CLIENT') {
    const diff = parseFloat(document.getElementById('menu-difficulty')?.value || '1.0');
    state.difficultyMult = diff;
    if (diff > 1.1) {
      state.wood = 300; state.stone = 200; state.gold = 240;
    } else if (diff < 0.9) {
      state.wood = 560; state.stone = 380; state.gold = 460;
    }
  }

  const wIdx = parseInt(document.getElementById('menu-weather')?.value || '0', 10);
  applyWeather(wIdx, wIdx !== 0);

  state.inMenu = false;
  document.getElementById('main-menu-overlay').classList.add('hidden');
  document.getElementById('top-hud').classList.remove('hidden');
  document.getElementById('rts-hud').classList.remove('hidden');
  const mm = document.getElementById('minimap-panel');
  if (mm) mm.classList.add('sm:block');

  if (net.role === 'HOST' && net.clients.size > 0) launchCoopMatchFromHost();
  sfx.order();
  updateTutorialBanner();
  updateUI();
}

window.addEventListener('keydown', e => {
  if (state.inMenu) return;
  keys[e.code] = true;
  if (e.code === 'Space' && state.mode === 'RTS' && !state.gameOver) {
    e.preventDefault();
    togglePause();
    return;
  }
  if (e.code === 'KeyF') {
    if (state.mode === 'RTS') enterFirstPerson();
    else exitFirstPerson();
  }
  if (e.code === 'KeyE' && state.mode === 'FPS') {
    triggerFirstPersonInteract();
  }
  if (e.code === 'Tab' && state.mode === 'FPS') {
    e.preventDefault();
    const alive = defenders.filter(d => d.hp > 0 && canControlDefender(d));
    if (alive.length > 1) {
      const idx = alive.findIndex(d => d.id === state.possessedDefenderId);
      const next = alive[(idx + 1) % alive.length];
      exitFirstPerson();
      enterFirstPerson(next.id);
    }
  }
  if (e.code === 'KeyG' && !state.waveActive && !state.gameOver) { startWave(); }
  if (e.code === 'KeyP') {
    toggleSettingsModal();
    return;
  }
  if (e.code === 'Digit1') issueOrderToSelected('HOLD');
  else if (e.code === 'Digit2') issueOrderToSelected('FIRE');
  else if (e.code === 'Digit3') issueOrderToSelected('CHARGE');
  else if (e.code === 'Digit4') issueFollowMe();
});

window.addEventListener('keyup', e => { keys[e.code] = false; });

canvas.addEventListener('contextmenu', e => e.preventDefault());

canvas.addEventListener('mousedown', e => {
  sfx.init();
  if (state.mode === 'RTS') {
    if (e.button === 2) {
      rtsCam.isRightDragging = true;
      rtsCam.rightDragMoved = false;
      rtsCam.rightDownX = e.clientX;
      rtsCam.rightDownY = e.clientY;
      rtsCam.lastX = e.clientX;
      rtsCam.lastY = e.clientY;
    } else if (e.button === 0) {
      rtsCam.isBoxSelecting = true;
      rtsCam.boxStartX = e.clientX;
      rtsCam.boxStartY = e.clientY;
      rtsCam.boxMoved = false;
      selBoxEl.style.left = `${e.clientX}px`;
      selBoxEl.style.top = `${e.clientY}px`;
      selBoxEl.style.width = '0px';
      selBoxEl.style.height = '0px';
    }
  } else if (state.mode === 'FPS') {
    if (document.pointerLockElement !== canvas) {
      try { canvas.requestPointerLock?.(); } catch (err) {}
      return;
    }
    const def = defenders.find(d => d.id === state.possessedDefenderId);
    if (e.button === 0 && !fpsCtrl.isBlocking) {
      fpsCtrl.mouseLeftDown = true;
      if (def && def.unitClass === 'archer' && fpsCtrl.bowCooldown > 0) return;
      fpsCtrl.isCharging = true;
      fpsCtrl.chargeProgress = 0;
      fpsCtrl.bowHoldTime = 0;
    } else if (e.button === 2 && def && def.shieldHp > 0) {
      fpsCtrl.isBlocking = true;
      fpsCtrl.blockStartTime = performance.now();
      fpsCtrl.isCharging = false;
    }
  }
});

window.addEventListener('mouseup', e => {
  if (state.mode === 'RTS') {
    if (e.button === 2 && rtsCam.isRightDragging) {
      rtsCam.isRightDragging = false;
      if (!rtsCam.rightDragMoved && state.selectedDefenderIds.length > 0) {
        mouseNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
        mouseNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
        raycaster.setFromCamera(mouseNDC, camera);
        const hits = raycaster.intersectObjects(walkableMeshes, false);
        if (hits.length > 0) {
          const hit = hits[0];
          moveSelectedToPoint(hit.point, hit.object.userData.walkType);
        }
      }
    }
    if (e.button === 0 && rtsCam.isBoxSelecting) {
      rtsCam.isBoxSelecting = false;
      selBoxEl.classList.add('hidden');

      if (rtsCam.boxMoved) {
        const minX = Math.min(rtsCam.boxStartX, e.clientX);
        const maxX = Math.max(rtsCam.boxStartX, e.clientX);
        const minY = Math.min(rtsCam.boxStartY, e.clientY);
        const maxY = Math.max(rtsCam.boxStartY, e.clientY);

        const newlySelected = [];
        defenders.forEach(def => {
          if (def.hp <= 0 || !canControlDefender(def)) return;
          const proj = def.pos.clone().add(new THREE.Vector3(0, 1.2, 0)).project(camera);
          if (proj.z > 1) return;
          const sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
          const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
          if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
            newlySelected.push(def.id);
          }
        });

        if (e.shiftKey) {
          newlySelected.forEach(id => {
            if (!state.selectedDefenderIds.includes(id)) state.selectedDefenderIds.push(id);
          });
        } else {
          state.selectedDefenderIds = newlySelected;
        }
        updateSelectionVisuals();
        updateUI();
      } else {
        mouseNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
        mouseNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
        raycaster.setFromCamera(mouseNDC, camera);
        const hits = raycaster.intersectObjects(clickableMeshes, false);
        if (hits.length > 0) {
          const data = hits[0].object.userData;
          if (data.type === 'defender' && canControlDefender(defenders.find(d => d.id === data.defenderId))) {
            if (e.shiftKey) {
              const idx = state.selectedDefenderIds.indexOf(data.defenderId);
              if (idx === -1) state.selectedDefenderIds.push(data.defenderId);
              else state.selectedDefenderIds.splice(idx, 1);
            } else {
              state.selectedDefenderIds = [data.defenderId];
            }
            const def = defenders.find(d => d.id === data.defenderId);
            if (def) selectWall(def.wallId);
          } else if (data.type === 'tower') {
            selectTower(data.towerId);
            if (!e.shiftKey) state.selectedDefenderIds = [];
          } else if (data.type === 'wall') {
            selectWall(data.wallId);
            if (!e.shiftKey) state.selectedDefenderIds = [];
          }
        } else if (!e.shiftKey) {
          state.selectedDefenderIds = [];
        }
        updateSelectionVisuals();
        updateUI();
      }
    }
  } else {
    if (e.button === 2) fpsCtrl.isBlocking = false;
    if (e.button === 0) {
      fpsCtrl.mouseLeftDown = false;
      if (state.mode === 'FPS' && fpsCtrl.isCharging) {
        releaseFpsAttack();
      }
    }
  }
});

window.addEventListener('mousemove', e => {
  if (state.mode === 'RTS') {
    if (rtsCam.isRightDragging) {
      const distMoved = Math.hypot(e.clientX - rtsCam.rightDownX, e.clientY - rtsCam.rightDownY);
      if (distMoved > 6) rtsCam.rightDragMoved = true;
      if (rtsCam.rightDragMoved) {
        const dx = e.clientX - rtsCam.lastX;
        const dy = e.clientY - rtsCam.lastY;
        rtsCam.angle -= dx * 0.007;
        rtsCam.pitch = Math.max(0.18, Math.min(1.42, rtsCam.pitch + dy * 0.006));
      }
      rtsCam.lastX = e.clientX;
      rtsCam.lastY = e.clientY;
    }
    if (rtsCam.isBoxSelecting) {
      const dx = Math.abs(e.clientX - rtsCam.boxStartX);
      const dy = Math.abs(e.clientY - rtsCam.boxStartY);
      if (dx > 5 || dy > 5) {
        rtsCam.boxMoved = true;
        selBoxEl.classList.remove('hidden');
        selBoxEl.style.left = `${Math.min(rtsCam.boxStartX, e.clientX)}px`;
        selBoxEl.style.top = `${Math.min(rtsCam.boxStartY, e.clientY)}px`;
        selBoxEl.style.width = `${dx}px`;
        selBoxEl.style.height = `${dy}px`;
      }
    }
  } else if (state.mode === 'FPS' && document.pointerLockElement === canvas) {
    const sens = 0.0024 * (fpsCtrl.mouseSens || 1.0);
    fpsCtrl.yaw -= e.movementX * sens;
    fpsCtrl.pitch = Math.max(-1.25, Math.min(1.15, fpsCtrl.pitch - e.movementY * sens));

    if (!fpsCtrl.isCharging) {
      if (Math.abs(e.movementX) > Math.abs(e.movementY) && Math.abs(e.movementX) > 2) {
        fpsCtrl.attackDir = e.movementX < 0 ? 'LEFT' : 'RIGHT';
      } else if (Math.abs(e.movementY) > 2) {
        fpsCtrl.attackDir = e.movementY < 0 ? 'UP' : 'DOWN';
      }
      ['up', 'down', 'left', 'right'].forEach(d => {
        document.getElementById(`ret-${d}`).classList.toggle('active', fpsCtrl.attackDir === d.toUpperCase());
      });
    }
  }
});

canvas.addEventListener('wheel', e => {
  if (state.mode === 'RTS') {
    rtsCam.dist = Math.max(12, Math.min(92, rtsCam.dist + e.deltaY * 0.03));
  }
}, { passive: true });

document.addEventListener('pointerlockchange', () => {
  const locked = (document.pointerLockElement === canvas);
  if (!locked) { fpsCtrl.mouseLeftDown = false; fpsCtrl.isCharging = false; }
  document.getElementById('pointer-lock-prompt').style.display = (state.mode === 'FPS' && !locked) ? 'block' : 'none';
});

// Привязка кнопок UI
document.getElementById('btn-start-wave').onclick = () => startWave(false);
document.getElementById('btn-fps-start-wave').onclick = () => startWave(false);
document.getElementById('btn-pause').onclick = togglePause;
document.getElementById('btn-speed').onclick = toggleSpeed;
document.getElementById('btn-retreat-keep').onclick = retreatSelectedToKeep;
document.getElementById('btn-toggle-keep-panel').onclick = () => {
  const body = document.getElementById('keep-panel-body');
  const btn = document.getElementById('btn-toggle-keep-panel');
  const collapsed = body.classList.toggle('hidden');
  btn.textContent = collapsed ? '+' : '−';
};
document.querySelectorAll('.form-btn').forEach(btn => {
  btn.onclick = () => {
    state.formation = btn.dataset.form || 'LINE';
    document.querySelectorAll('.form-btn').forEach(b => b.classList.toggle('active-order', b.dataset.form === state.formation));
    sfx.order();
  };
});
document.getElementById('btn-toggle-mode').onclick = () => {
  if (state.mode === 'RTS') enterFirstPerson();
  else exitFirstPerson();
};
document.getElementById('btn-possess-selected').onclick = () => {
  if (state.selectedDefenderIds.length === 1) enterFirstPerson(state.selectedDefenderIds[0]);
};
document.getElementById('btn-possess-leader').onclick = () => {
  if (state.selectedDefenderIds.length > 0) enterFirstPerson(state.selectedDefenderIds[0]);
};
document.getElementById('pointer-lock-prompt').onclick = () => canvas.requestPointerLock?.();

document.querySelectorAll('.order-btn').forEach(btn => {
  btn.onclick = () => issueOrderToSelected(btn.dataset.order);
});

document.getElementById('btn-weather').onclick = () => {
  applyWeather(weatherIdx + 1, true);
  sfx.order();
};

function toggleSettingsModal(forceState = null) {
  const modal = document.getElementById('settings-modal');
  if (!modal) return;
  const shouldOpen = forceState !== null ? forceState : modal.classList.contains('hidden');
  if (shouldOpen) {
    if (state.mode === 'FPS' && document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    }
    state.paused = true;
    const pBtn = document.getElementById('btn-pause');
    if (pBtn) pBtn.textContent = '▶';
    modal.classList.remove('hidden');
  } else {
    modal.classList.add('hidden');
    state.paused = false;
    const pBtn = document.getElementById('btn-pause');
    if (pBtn) pBtn.textContent = '⏸';
  }
  updateUI();
}

document.getElementById('btn-settings').onclick = () => toggleSettingsModal();
document.getElementById('btn-close-settings').onclick = () => toggleSettingsModal(false);
document.getElementById('btn-settings-resume').onclick = () => toggleSettingsModal(false);
document.getElementById('btn-settings-restart').onclick = () => location.reload();
document.getElementById('btn-settings-menu').onclick = () => {
  toggleSettingsModal(false);
  if (state.mode === 'FPS') exitFirstPerson();
  state.inMenu = true;
  document.getElementById('main-menu-overlay').classList.remove('hidden');
  document.getElementById('top-hud').classList.add('hidden');
  document.getElementById('rts-hud').classList.add('hidden');
  document.getElementById('single-unit-panel').classList.add('hidden');
  document.getElementById('squad-panel').classList.add('hidden');
  const mm = document.getElementById('minimap-panel');
  if (mm) mm.classList.remove('sm:block');
};

const sensSlider = document.getElementById('opt-mouse-sens');
const sensValEl = document.getElementById('opt-mouse-sens-val');
const savedSens = parseFloat(safeStorageGet('zloy_gorod_sens_v1') || '1.0');
if (!isNaN(savedSens) && savedSens >= 0.4 && savedSens <= 2.4) {
  fpsCtrl.mouseSens = savedSens;
  if (sensSlider) sensSlider.value = String(savedSens);
  if (sensValEl) sensValEl.textContent = `${savedSens.toFixed(1)}x`;
}
if (sensSlider) {
  sensSlider.oninput = (e) => {
    const v = parseFloat(e.target.value) || 1.0;
    fpsCtrl.mouseSens = v;
    if (sensValEl) sensValEl.textContent = `${v.toFixed(1)}x`;
    safeStorageSet('zloy_gorod_sens_v1', String(v));
  };
}

document.getElementById('btn-refill-wall').onclick = () => refillWallGarrison(state.selectedWallId);

// Интерактивная мини-карта: клик или перетаскивание перемещает RTS-камеру
const minimapEl = document.getElementById('minimap-canvas');
let minimapDragging = false;
function jumpCameraFromMinimap(ev) {
  if (!minimapEl || state.mode !== 'RTS') return;
  const rect = minimapEl.getBoundingClientRect();
  const nx = ((ev.clientX - rect.left) / rect.width) - 0.5;
  const nz = ((ev.clientY - rect.top) / rect.height) - 0.5;
  const wx = nx * 140;
  const wz = nz * 140;
  rtsCam.target.x = Math.max(-24, Math.min(24, wx));
  rtsCam.target.z = Math.max(-24, Math.min(24, wz));
  if (Math.abs(wx) > 12 || Math.abs(wz) > 12) {
    if (Math.abs(wz) >= Math.abs(wx)) selectWall(wz < 0 ? 'north' : 'south');
    else selectWall(wx > 0 ? 'east' : 'west');
    updateUI();
  }
  updateRTSCamera();
}
if (minimapEl) {
  minimapEl.addEventListener('mousedown', (ev) => { minimapDragging = true; jumpCameraFromMinimap(ev); });
  window.addEventListener('mousemove', (ev) => { if (minimapDragging) jumpCameraFromMinimap(ev); });
  window.addEventListener('mouseup', () => { minimapDragging = false; });
}

document.getElementById('btn-sound').onclick = (e) => {
  sfx.enabled = !sfx.enabled;
  e.target.textContent = sfx.enabled ? '🔊' : '🔇';
};


function upgradeSmithy() {
  if (net.role === 'CLIENT') { sendToHost({ type: 'CMD_UPGRADE', target: 'smithy' }); return; }
  const bank = getTreasuryBank();
  const cost = state.smithyLvl === 1 ? 90 : (state.smithyLvl === 2 ? 170 : 170 + (state.smithyLvl - 2) * 110);
  if (bank.gold < cost) return;
  bank.gold -= cost;
  state.smithyLvl++;
  sfx.build();
  defenders.forEach(rebuildDefenderVisuals);
  updateUI();
}
function upgradeArmory() {
  if (net.role === 'CLIENT') { sendToHost({ type: 'CMD_UPGRADE', target: 'armory' }); return; }
  const bank = getTreasuryBank();
  const cost = state.armoryLvl === 1 ? 90 : (state.armoryLvl === 2 ? 170 : 170 + (state.armoryLvl - 2) * 110);
  if (bank.gold < cost) return;
  bank.gold -= cost;
  state.armoryLvl++;
  sfx.build();
  defenders.forEach(rebuildDefenderVisuals);
  updateUI();
}
function upgradeEco() {
  if (net.role === 'CLIENT') { sendToHost({ type: 'CMD_UPGRADE', target: 'eco' }); return; }
  const bank = getTreasuryBank();
  if (state.ecoLvl >= 3) return;
  const wCost = state.ecoLvl === 1 ? 70 : 130;
  const sCost = state.ecoLvl === 1 ? 50 : 100;
  if (bank.wood < wCost || bank.stone < sCost) return;
  bank.wood -= wCost;
  bank.stone -= sCost;
  state.ecoLvl++;
  sfx.build();
  updateUI();
}
function upgradeMed() {
  if (net.role === 'CLIENT') { sendToHost({ type: 'CMD_UPGRADE', target: 'med' }); return; }
  const bank = getTreasuryBank();
  if (state.medLvl >= 3) return;
  const cost = state.medLvl === 1 ? 75 : 145;
  if (bank.gold < cost) return;
  bank.gold -= cost;
  state.medLvl++;
  sfx.build();
  updateUI();
}

document.getElementById('btn-up-smithy').onclick = upgradeSmithy;
document.getElementById('btn-up-armory').onclick = upgradeArmory;


document.getElementById('btn-donate-treasury').onclick = () => {
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_DONATE' });
    return;
  }
  if (net.role === 'HOST') {
    const w = net.wallets[net.mySide];
    if (w && w.wood >= 25 && w.stone >= 20 && w.gold >= 25) {
      w.wood -= 25; w.stone -= 20; w.gold -= 25;
      state.treasury.wood += 25; state.treasury.stone += 20; state.treasury.gold += 25;
      syncHostPersonalHud();
      sfx.build();
      spawnFloatingText(new THREE.Vector3(0, 8.5, 0), `💰 ${getPlayerName()} пополнил казну Детинца!`, '#fbbf24', '15px');
      updateUI();
    }
  }
};

document.getElementById('btn-ping-help').onclick = () => {
  if (!canControlWall(state.selectedWallId)) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_PING_HELP', wallId: state.selectedWallId });
  } else {
    triggerHelpPing(state.selectedWallId, getPlayerName());
  }
};

document.getElementById('btn-repair-keep').onclick = repairKeep;
document.getElementById('btn-build-spikes').onclick = () => { if (!canControlWall(state.selectedWallId)) return; net.role === 'CLIENT' ? sendToHost({ type: 'CMD_WALL', action: 'spikes', wallId: state.selectedWallId }) : buildWallSpikes(state.selectedWallId); }
// Мини-обучение (3 шага)
let tutorialStep = safeStorageGet('tverdynya_tut_done_v1') === '1' ? 0 : 1;
function updateTutorialBanner() {
  const banner = document.getElementById('tutorial-banner');
  const txt = document.getElementById('tutorial-text');
  if (!banner || !txt) return;
  if (state.inMenu || tutorialStep === 0) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  txt.textContent = t('tut' + tutorialStep);
}
function advanceTutorial(toStep) {
  if (tutorialStep === 0) return;
  if (toStep === 0) {
    tutorialStep = 0;
    safeStorageSet('tverdynya_tut_done_v1', '1');
  } else if (toStep > tutorialStep) {
    tutorialStep = toStep;
  }
  updateTutorialBanner();
}
document.getElementById('btn-close-tutorial').onclick = () => advanceTutorial(0);

document.getElementById('btn-volley').onclick = () => { if (!canControlWall(state.selectedWallId)) return; net.role === 'CLIENT' ? sendToHost({ type: 'CMD_WALL', action: 'volley', wallId: state.selectedWallId }) : triggerArrowVolley(state.selectedWallId); }
document.getElementById('btn-repair-all-walls').onclick = repairAllWalls;
document.getElementById('btn-sel-archers').onclick = () => {
  state.selectedDefenderIds = defenders.filter(d => d.hp > 0 && d.unitClass === 'archer' && canControlDefender(d)).map(d => d.id);
  updateSelectionVisuals(); updateUI(); sfx.order();
};
document.getElementById('btn-sel-melee').onclick = () => {
  state.selectedDefenderIds = defenders.filter(d => d.hp > 0 && d.unitClass !== 'archer' && canControlDefender(d)).map(d => d.id);
  updateSelectionVisuals(); updateUI(); sfx.order();
};

document.getElementById('btn-sortie').onclick = () => { if (!canControlWall(state.selectedWallId)) return; net.role === 'CLIENT' ? sendToHost({ type: 'CMD_WALL', action: 'sortie', wallId: state.selectedWallId }) : launchSortie(state.selectedWallId); }
document.getElementById('btn-hire-spearman').onclick = () => {
  if (!canControlWall(state.selectedWallId)) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_HIRE', wallId: state.selectedWallId, unitClass: 'spearman' });
    return;
  }
  const wallet = getWalletForSide(state.selectedWallId);
  if (wallet && wallet.wood >= 20 && wallet.gold >= 24 && hireDefender(state.selectedWallId, 'spearman')) {
    wallet.wood -= 20; wallet.gold -= 24; syncHostPersonalHud(); sfx.build(); updateUI();
  }
};

document.getElementById('btn-up-eco').onclick = upgradeEco;
document.getElementById('btn-up-med').onclick = upgradeMed;

document.getElementById('btn-repair-wall').onclick = () => { if (!canControlWall(state.selectedWallId)) return; net.role === 'CLIENT' ? sendToHost({ type: 'CMD_WALL', action: 'repair', wallId: state.selectedWallId }) : repairWall(state.selectedWallId); }
document.getElementById('btn-upgrade-wall').onclick = () => { if (!canControlWall(state.selectedWallId)) return; net.role === 'CLIENT' ? sendToHost({ type: 'CMD_WALL', action: 'upgrade', wallId: state.selectedWallId }) : upgradeWall(state.selectedWallId); }
document.getElementById('btn-build-ballista').onclick = () => { if (state.selectedTowerId ? !canControlTower(state.selectedTowerId) : !canControlWall(state.selectedWallId)) return; net.role === 'CLIENT' ? sendToHost({ type: 'CMD_WALL', action: 'ballista', wallId: state.selectedWallId, towerId: state.selectedTowerId }) : buildWallBallista(state.selectedWallId); }

document.getElementById('btn-hire-archer').onclick = () => {
  if (!canControlWall(state.selectedWallId)) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_HIRE', wallId: state.selectedWallId, unitClass: 'archer' });
    return;
  }
  const wallet = getWalletForSide(state.selectedWallId);
  if (wallet && wallet.wood >= 25 && wallet.gold >= 12 && hireDefender(state.selectedWallId, 'archer')) {
    wallet.wood -= 25; wallet.gold -= 12; syncHostPersonalHud(); sfx.build(); updateUI();
  }
};

document.getElementById('btn-hire-swordsman').onclick = () => {
  if (!canControlWall(state.selectedWallId)) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_HIRE', wallId: state.selectedWallId, unitClass: 'swordsman' });
    return;
  }
  const wallet = getWalletForSide(state.selectedWallId);
  if (wallet && wallet.wood >= 15 && wallet.gold >= 18 && hireDefender(state.selectedWallId, 'swordsman')) {
    wallet.wood -= 15; wallet.gold -= 18; syncHostPersonalHud(); sfx.build(); updateUI();
  }
};

document.getElementById('btn-hire-voivode').onclick = () => {
  if (!canControlWall(state.selectedWallId)) return;
  if (net.role === 'CLIENT') {
    sendToHost({ type: 'CMD_HIRE', wallId: state.selectedWallId, unitClass: 'voivode' });
    return;
  }
  const wallet = getWalletForSide(state.selectedWallId);
  const hasVoivode = defenders.some(d => d.unitClass === 'voivode' && d.hp > 0 && canControlDefender(d));
  if (wallet && !hasVoivode && wallet.gold >= 140 && hireDefender(state.selectedWallId, 'voivode')) {
    wallet.gold -= 140; syncHostPersonalHud(); sfx.rankUp(); updateUI();
  }
};

document.getElementById('btn-close-report').onclick = () => {
  document.getElementById('wave-report-modal').classList.add('hidden');
};


document.getElementById('btn-coop').onclick = () => {
  renderCoopSlots();
  document.getElementById('coop-modal').classList.remove('hidden');
};
document.getElementById('btn-close-coop').onclick = () => document.getElementById('coop-modal').classList.add('hidden');
document.getElementById('btn-coop-host').onclick = startCoopHost;
document.getElementById('btn-coop-join').onclick = joinCoopRoom;
document.getElementById('btn-coop-leave').onclick = disconnectCoop;

document.getElementById('btn-leaderboard').onclick = () => {
  document.getElementById('lb-player-name').value = getPlayerName();
  renderLeaderboard();
  document.getElementById('leaderboard-modal').classList.remove('hidden');
};
document.getElementById('btn-close-lb').onclick = () => document.getElementById('leaderboard-modal').classList.add('hidden');
document.getElementById('btn-close-lb-bottom').onclick = () => document.getElementById('leaderboard-modal').classList.add('hidden');
document.getElementById('btn-save-lb-name').onclick = () => {
  setPlayerName(document.getElementById('lb-player-name').value);
  sfx.order();
};
document.getElementById('btn-reset-lb').onclick = () => {
  memLeaderboard = LB_SEED_ENTRIES.map(e => ({ ...e }));
  safeStorageSet(LB_STORAGE_KEY, JSON.stringify(memLeaderboard));
  renderLeaderboard();
};
document.getElementById('btn-save-gameover-name').onclick = () => {
  setPlayerName(document.getElementById('gameover-player-name').value);
  const sorted = loadLeaderboard();
  const rank = sorted.findIndex(e => e.id === currentRunId) + 1;
  document.getElementById('stat-rank').textContent = rank > 0 ? `#${rank}` : '#—';
  sfx.order();
};
document.getElementById('btn-gameover-lb').onclick = () => {
  document.getElementById('lb-player-name').value = getPlayerName();
  renderLeaderboard();
  document.getElementById('leaderboard-modal').classList.remove('hidden');
};

// =========================================================================
// ГЛАВНЫЙ ЦИКЛ И СТАРТОВАЯ ИНИЦИАЛИЗАЦИЯ
// =========================================================================
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const rawDt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;
  if (state.inMenu) {
    rtsCam.angle += 0.14 * rawDt;
    updateRTSCamera();
    torchLights.forEach(tl => {
      const boost = tl.nightBoost || 1.0;
      tl.light.intensity = tl.baseInt * boost * (0.88 + Math.sin(elapsed * 11 + tl.phase) * 0.12);
    });
    animatedProps.forEach(p => {
      if (p.type === 'flame') {
        const s = 0.85 + Math.sin(elapsed * 14 + p.phase) * 0.2;
        p.mesh.scale.set(s, s * 1.1, s);
      } else if (p.type === 'flag') {
        p.mesh.rotation.y = Math.sin(elapsed * 3.2 + p.phase) * 0.16;
      }
    });
    renderer.render(scene, camera);
    return;
  }
  if (!state.paused) {
    if (net.role !== 'CLIENT') {
      const steps = state.gameSpeed === 2 ? 2 : 1;
      for (let s = 0; s < steps; s++) {
        updateSimulation(rawDt, elapsed);
      }
    } else if (state.mode === 'RTS') {
      const camSpd = 25 * rawDt;
      const forward = new THREE.Vector3(-Math.sin(rtsCam.angle), 0, -Math.cos(rtsCam.angle));
      const right = new THREE.Vector3(Math.cos(rtsCam.angle), 0, -Math.sin(rtsCam.angle));
      if (keys['KeyW'] || keys['ArrowUp']) rtsCam.target.addScaledVector(forward, camSpd);
      if (keys['KeyS'] || keys['ArrowDown']) rtsCam.target.addScaledVector(forward, -camSpd);
      if (keys['KeyA'] || keys['ArrowLeft']) rtsCam.target.addScaledVector(right, -camSpd);
      if (keys['KeyD'] || keys['ArrowRight']) rtsCam.target.addScaledVector(right, camSpd);
      if (keys['KeyQ']) rtsCam.angle += 1.4 * rawDt;
      if (keys['KeyE']) rtsCam.angle -= 1.4 * rawDt;
      rtsCam.target.clampScalar(-24, 24);
      updateRTSCamera();
    } else if (state.mode === 'FPS') {
      updateFPSPlayer(rawDt, elapsed);
    }
    if (net.role === 'CLIENT') {
      for (let i = arrows.length - 1; i >= 0; i--) {
        const a = arrows[i];
        a.life -= rawDt;
        if (a.life <= 0) { scene.remove(a.mesh); arrows.splice(i, 1); continue; }
        if (a.stuck) continue;
        a.vel.y -= (a.isBallistaBolt ? 5.0 : 14.0) * rawDt;
        const nextPos = a.pos.clone().addScaledVector(a.vel, rawDt);
        a.mesh.position.copy(nextPos);
        a.mesh.lookAt(nextPos.clone().add(a.vel));
        a.pos.copy(nextPos);
        if (a.pos.y <= 0.08) a.stuck = true;
      }
    }
  } else if (state.mode === 'RTS') {
    // На тактической паузе в RTS можно свободно осматривать крепость
    const camSpd = 26 * rawDt;
    const forward = new THREE.Vector3(-Math.sin(rtsCam.angle), 0, -Math.cos(rtsCam.angle));
    const right = new THREE.Vector3(Math.cos(rtsCam.angle), 0, -Math.sin(rtsCam.angle));
    if (keys['KeyW'] || keys['ArrowUp']) rtsCam.target.addScaledVector(forward, camSpd);
    if (keys['KeyS'] || keys['ArrowDown']) rtsCam.target.addScaledVector(forward, -camSpd);
    if (keys['KeyA'] || keys['ArrowLeft']) rtsCam.target.addScaledVector(right, -camSpd);
    if (keys['KeyD'] || keys['ArrowRight']) rtsCam.target.addScaledVector(right, camSpd);
    if (keys['KeyQ']) rtsCam.angle += 1.6 * rawDt;
    if (keys['KeyE']) rtsCam.angle -= 1.6 * rawDt;
    rtsCam.target.clampScalar(-24, 24);
    updateRTSCamera();
  }
  netTick(rawDt, elapsed);
  renderer.render(scene, camera);
  updateScreenBadges();
  updateMinimap();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Автопауза и приглушение звука при сворачивании вкладки (требование браузерных площадок)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (!state.inMenu && !state.gameOver && !state.paused) {
      state.paused = true;
      const pBtn = document.getElementById('btn-pause');
      if (pBtn) pBtn.textContent = '▶';
      updateUI();
    }
    if (sfx.ctx && sfx.ctx.state === 'running') {
      sfx.ctx.suspend().catch(() => {});
    }
  } else {
    if (sfx.enabled && sfx.ctx && sfx.ctx.state === 'suspended') {
      sfx.ctx.resume().catch(() => {});
    }
  }
});

function applyLanguage(lang) {
  setCurrentLang(lang);
  safeStorageSet(LANG_STORAGE_KEY, currentLang);
  document.documentElement.lang = currentLang;
  document.title = t('pageTitle');

  const setText = (sel, val) => { const el = document.querySelector(sel); if (el) el.textContent = val; };
  const setHtml = (sel, val) => { const el = document.querySelector(sel); if (el) el.innerHTML = val; };

  setText('#btn-lang-menu', t('langBtnShort'));
  setText('#btn-lang-settings', t('langBtnFull'));
  setText('#menu-title-h1', t('titleMain'));
  setText('#menu-subtitle', t('subtitleMain'));
  const mName = document.getElementById('menu-player-name');
  if (mName) mName.placeholder = t('menuNamePh');

  const menuLabels = document.querySelectorAll('#main-menu-overlay label');
  if (menuLabels[0]) menuLabels[0].textContent = t('menuNameLabel');
  if (menuLabels[1]) menuLabels[1].textContent = t('menuDiffLabel');
  if (menuLabels[2]) menuLabels[2].textContent = t('menuWeatherLabel');

  const diffOpts = document.querySelectorAll('#menu-difficulty option');
  if (diffOpts[0]) diffOpts[0].textContent = t('diffEasy');
  if (diffOpts[1]) diffOpts[1].textContent = t('diffNorm');
  if (diffOpts[2]) diffOpts[2].textContent = t('diffHard');

  const wOpts = document.querySelectorAll('#menu-weather option');
  if (wOpts[0]) wOpts[0].textContent = t('w0');
  if (wOpts[1]) wOpts[1].textContent = t('w1');
  if (wOpts[2]) wOpts[2].textContent = t('w2');
  if (wOpts[3]) wOpts[3].textContent = t('w3');
  if (wOpts[4]) wOpts[4].textContent = t('w4Menu');

  setText('#btn-menu-play', t('btnPlay'));
  setText('#btn-menu-coop', t('btnMenuCoop'));
  setText('#btn-menu-lb', t('btnMenuLb'));
  setText('#btn-menu-help', t('btnMenuHelp'));
  setHtml('#menu-help-box', t('helpHtml'));

  // Top HUD
  const topLeft = document.querySelector('#top-hud > div:first-child');
  if (topLeft) {
    const sub = topLeft.querySelector('.uppercase');
    const h1 = topLeft.querySelector('h1');
    if (sub) sub.textContent = t('hudSub');
    if (h1) h1.textContent = t('titleMain');
    const lbls = topLeft.querySelectorAll('.text-stone-400');
    if (lbls[0]) lbls[0].textContent = t('waveLbl');
    if (lbls[1]) lbls[1].textContent = t('enemiesLbl');
    if (lbls[2]) lbls[2].textContent = t('garrisonLbl');
    if (lbls[3]) lbls[3].textContent = t('keepLbl');
  }
  const resLbls = document.querySelectorAll('#top-hud > div:last-child .uppercase');
  if (resLbls[0]) resLbls[0].textContent = t('woodLbl');
  if (resLbls[1]) resLbls[1].textContent = t('stoneLbl');
  if (resLbls[2]) resLbls[2].textContent = t('goldLbl');
  const startSpan = document.querySelector('#btn-start-wave span:last-child');
  if (startSpan) startSpan.textContent = t('btnFight');
  const fpsStartSpan = document.querySelector('#btn-fps-start-wave span:last-child');
  if (fpsStartSpan) fpsStartSpan.textContent = `${t('btnFight')} [G]`;
  setText('#mode-text', state.mode === 'FPS' ? t('modeRts') : t('modeFps'));
  setText('#btn-leaderboard', t('lbBtn'));
  setText('#btn-weather', t('w' + weatherIdx));
  setText('#minimap-panel .uppercase', t('radarLbl'));

  // Keep Panel
  setText('#keep-panel .font-epic', t('keepPanelTitle'));
  const kCards = document.querySelectorAll('#keep-panel-body .grid > div');
  const kTitles = ['smithy', 'armory', 'eco', 'med'];
  const kIds = ['ui-smithy-lvl', 'ui-armory-lvl', 'ui-eco-lvl', 'ui-med-lvl'];
  kCards.forEach((card, i) => {
    const tEl = card.querySelector('.font-semibold');
    const spanEl = document.getElementById(kIds[i]);
    if (tEl && spanEl && tEl.firstChild) {
      tEl.firstChild.textContent = t(kTitles[i]) + ' ';
    }
    const btn = card.querySelector('button');
    if (btn && btn.firstChild) btn.firstChild.textContent = `${t('upgrade')} (`;
  });
  const rkSpan = document.querySelector('#btn-repair-keep span:first-child');
  if (rkSpan) rkSpan.textContent = t('repairKeep');
  const rtsHintEl = document.querySelector('#keep-panel-body > div:last-child');
  if (rtsHintEl) rtsHintEl.innerHTML = t('rtsHint');

  // Wall Panel
  const wallHpLbl = document.querySelector('#wall-hp-wrap .text-stone-400');
  if (wallHpLbl) wallHpLbl.textContent = t('wallHpLbl');
  const wBtns = [
    ['#btn-repair-wall div:first-child', 'btnRepair'],
    ['#btn-upgrade-wall div:first-child', 'btnWallUp'],
    ['#btn-build-ballista div:first-child', 'btnBallista'],
    ['#btn-build-spikes div:first-child', 'btnSpikes'],
    ['#btn-sortie div:first-child', 'btnSortie'],
    ['#btn-volley div:first-child', 'btnVolley'],
    ['#btn-sel-archers', 'selArchers'],
    ['#btn-sel-melee', 'selMelee'],
    ['#btn-repair-all-walls', 'repAllWalls'],
    ['#btn-hire-archer div:first-child', 'archer'],
    ['#btn-hire-swordsman div:first-child', 'swordsman'],
    ['#btn-hire-spearman div:first-child', 'spearman'],
    ['#btn-hire-voivode div:first-child', 'voivode']
  ];
  wBtns.forEach(([sel, k]) => setText(sel, t(k)));
  const hireWrapSpan = document.querySelector('#wall-hire-wrap > div > span');
  if (hireWrapSpan && hireWrapSpan.firstChild) hireWrapSpan.firstChild.textContent = t('hireLbl') + ' ';
  setText('#btn-refill-wall', t('btnRefill'));

  // Single unit & Squad panels
  const suRows = document.querySelectorAll('#single-unit-panel .text-stone-400');
  if (suRows[0]) suRows[0].textContent = t('unitHp');
  if (suRows[1]) suRows[1].textContent = t('unitDmg');
  if (suRows[2]) suRows[2].textContent = t('unitSpd');
  if (suRows[3]) suRows[3].textContent = t('unitXp');
  if (suRows[4]) suRows[4].textContent = t('unitOrd');
  if (suRows[5]) suRows[5].textContent = t('rmbMoveHint');
  const suBtns = document.querySelectorAll('#single-unit-panel .order-btn');
  if (suBtns[0]) suBtns[0].textContent = t('ordHoldShort');
  if (suBtns[1]) suBtns[1].textContent = t('ordFireShort');
  if (suBtns[2]) suBtns[2].textContent = t('ordChargeShort');
  setText('#btn-possess-selected span', t('possessSel'));

  setText('#squad-panel .font-epic', t('squadTitle'));
  const sqHint = document.querySelector('#squad-panel > div.text-\\[10px\\]');
  if (sqHint) sqHint.textContent = t('squadOrderHint');
  const sqOrd = document.querySelectorAll('#squad-panel .order-btn span:first-child');
  if (sqOrd[0]) sqOrd[0].textContent = t('ordHoldFull');
  if (sqOrd[1]) sqOrd[1].textContent = t('ordFireFull');
  if (sqOrd[2]) sqOrd[2].textContent = t('ordChargeFull');
  const fBtns = document.querySelectorAll('#squad-panel .form-btn');
  if (fBtns[0]) fBtns[0].textContent = t('formLine');
  if (fBtns[1]) fBtns[1].textContent = t('formWedge');
  if (fBtns[2]) fBtns[2].textContent = t('formWall');
  setText('#btn-retreat-keep span', t('retreatKeep'));
  setText('#btn-possess-leader span', t('possessLead'));

  // FPS HUD
  const plDivs = document.querySelectorAll('#pointer-lock-prompt div');
  if (plDivs[0]) plDivs[0].textContent = t('fpsClickLock');
  if (plDivs[1]) plDivs[1].textContent = t('fpsMoveHint');
  const fpsHintBox = document.getElementById('fps-controls-hint')?.parentElement;
  if (fpsHintBox && fpsHintBox.children.length >= 3) {
    fpsHintBox.children[1].innerHTML = t('fpsLine2');
    fpsHintBox.children[2].innerHTML = t('fpsLine3');
  }

  // Modals: Wave Report, Game Over, Leaderboard, Co-op, Settings
  setText('#wave-report-modal .uppercase', t('repChronicle'));
  const repStatLbls = document.querySelectorAll('#wave-report-modal .grid .text-stone-400');
  if (repStatLbls[0]) repStatLbls[0].textContent = t('repKills');
  if (repStatLbls[1]) repStatLbls[1].textContent = t('repHs');
  if (repStatLbls[2]) repStatLbls[2].textContent = t('repAlive');
  const repFallenTitle = document.querySelector('#wave-report-modal .mb-3 span:first-child');
  if (repFallenTitle) repFallenTitle.textContent = t('repFallen');
  const repFootLbls = document.querySelectorAll('#wave-report-modal .mb-4 .text-stone-400');
  if (repFootLbls[0]) repFootLbls[0].textContent = t('repLoot');
  if (repFootLbls[1]) repFootLbls[1].textContent = t('repMvp');
  if (repFootLbls[2]) repFootLbls[2].textContent = t('repNext');
  setText('#btn-close-report', t('repCont'));

  setText('#gameover-modal h2', t('goTitle'));
  setText('#gameover-modal p', t('goDesc'));
  setText('#btn-save-gameover-name', t('goSave'));
  setText('#btn-gameover-lb', t('goLb'));
  const goAgainBtn = document.querySelector('#gameover-modal button[onclick]');
  if (goAgainBtn) goAgainBtn.textContent = t('goAgain');

  setText('#leaderboard-modal h2', t('lbTitle'));
  setText('#btn-save-lb-name', t('lbSaveName'));
  setText('#btn-reset-lb', t('lbReset'));
  setText('#btn-close-lb-bottom', t('lbClose'));
  const lbCols = document.querySelectorAll('#leaderboard-modal .grid.uppercase > div');
  if (lbCols[1]) lbCols[1].textContent = t('lbColName');
  if (lbCols[2]) lbCols[2].textContent = t('lbColWaves');
  if (lbCols[3]) lbCols[3].textContent = t('lbColKills');

  setText('#coop-modal h2', t('coopTitle'));
  const coopSideLbl = document.querySelector('#coop-modal label');
  if (coopSideLbl) coopSideLbl.textContent = t('coopSideLbl');
  setText('#btn-coop-join', t('coopJoin'));
  setText('#btn-coop-host', t('coopHost'));
  setText('#btn-coop-leave', t('coopLeave'));

  setText('#settings-modal h2', t('setTitle'));
  setText('#opt-sens-label', t('setSens'));
  const setTips = document.querySelector('#settings-modal .text-stone-400.bg-black\\/45');
  if (setTips) setTips.innerHTML = t('setTipsHtml');
  setText('#btn-settings-resume', t('setResume'));
  setText('#btn-settings-menu', t('setMenu'));
  setText('#btn-settings-restart', t('setRestart'));

  renderCoopSlots();
  renderLeaderboard();
  updateTutorialBanner();
  updateUI();
}

function toggleLanguage() {
  applyLanguage(currentLang === 'ru' ? 'en' : 'ru');
  sfx.order();
}

document.getElementById('btn-lang-menu').onclick = toggleLanguage;
document.getElementById('btn-lang-settings').onclick = toggleLanguage;

document.getElementById('btn-menu-play').onclick = startGameFromMenu;
document.getElementById('btn-menu-coop').onclick = () => {
  renderCoopSlots();
  document.getElementById('coop-modal').classList.remove('hidden');
};
document.getElementById('btn-menu-lb').onclick = () => {
  document.getElementById('lb-player-name').value = getPlayerName();
  renderLeaderboard();
  document.getElementById('leaderboard-modal').classList.remove('hidden');
};
document.getElementById('btn-menu-help').onclick = () => {
  document.getElementById('menu-help-box').classList.toggle('hidden');
};
document.getElementById('menu-weather').onchange = (e) => {
  const idx = parseInt(e.target.value, 10) || 0;
  applyWeather(idx, false);
};

export function initGame() {
  initPlatformBridge();
  setupIframeGuards(() => {
    if (!state.inMenu && !state.gameOver && !state.paused) {
      state.paused = true;
      const pBtn = document.getElementById('btn-pause');
      if (pBtn) pBtn.textContent = '▶';
      updateUI();
    }
  });
  bindCoopContext({
    walls, towers, defenders, enemies, ladders, scene, clickableMeshes, markersContainer, rtsCam, fpsCtrl,
    getPlayerName, selectWall, startGameFromMenu, startWave, hireDefender, repairWall, upgradeWall,
    buildWallSpikes, buildWallBallista, launchSortie, triggerArrowVolley, repairKeep, repairAllWalls,
    upgradeSmithy, upgradeArmory, upgradeEco, upgradeMed, repairAllWallsForOwner, triggerHelpPing, updateDefenderFactionColor, resolveEntityCollisions, buildDefenderWaypoints,
    fireArrow, damageEnemy, spawnFloatingText, updateWallBreachVisual, createLadderMesh, createStickmanModel,
    createRamModel, createSiegeTowerModel, exitFirstPerson, triggerGameOver, showWaveReport, updateUI,
    lerpAngle, animateStickman
  });
  const mName = document.getElementById('menu-player-name');
  if (mName) mName.value = getPlayerName();
  // По 6 защитников на каждую из 4 стен (всего 24 на старте)
  ['north', 'east', 'west', 'south'].forEach(side => {
    hireDefender(side, 'archer');
    hireDefender(side, 'swordsman');
    hireDefender(side, 'archer');
    hireDefender(side, 'swordsman');
    hireDefender(side, 'archer');
    hireDefender(side, 'swordsman');
  });

  selectWall('north');
  planNextWave();
  applyLanguage(currentLang);
  animate();
};

