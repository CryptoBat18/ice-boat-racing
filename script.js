const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// UI-elementit
const currentTimeEl = document.getElementById('current-time');
const bestTimeEl = document.getElementById('best-time');
const startModal = document.getElementById('start-modal');
const startBtn = document.getElementById('start-btn');
const modalTitle = document.getElementById('modal-title');
const modalDesc = document.getElementById('modal-desc');

// Pelin tila
let gameState = 'START';
let startTime = 0;
let elapsedTime = 0;

// Ennätysajan lataus localStoragesta
let bestTime = localStorage.getItem('iceBoatBestTime');
if (bestTime) {
    bestTimeEl.textContent = `Ennätys: ${parseFloat(bestTime).toFixed(1)} s`;
}

// Ohjausnäppäimet
const keys = { up: false, down: false, left: false, right: false, jump: false };

// --- LAAJA FOV JA SMOOTH ENSIMMÄISEN PERSOONAN KAMERA ---
const BASE_FOV = 390;
let currentFov = BASE_FOV;
const EYE_HEIGHT = 1.95;
const CAM_PITCH = 0.16;
const DRAW_DIST = 68;

// Shader-väripaletti (Golden Hour / lämmin auringonlasku)
const FOG_RGB = [222, 206, 204];

let trackTiles = [];
let trackTileSet = new Set();
let wallTiles = [];
let finishTiles = [];
let props = []; // Puut, lyhdyt, kaaret, lumi-/kivipylväät

let boat = {
    x: 0,
    y: 0,
    z: 3,
    vy: 0,
    angle: 0,
    angVel: 0,
    vx: 0,
    vz: 0
};

let cam = { x: 0, y: EYE_HEIGHT, z: 3, yaw: 0 };

// Apufunktio: sekoittaa RGB-värin ilmakehän utuun (shader fog)
function applyFog(rgb, dist, maxDist = DRAW_DIST) {
    const f = Math.max(0, Math.min(1, (dist - 12) / (maxDist - 10)));
    const r = Math.round(rgb[0] + (FOG_RGB[0] - rgb[0]) * f);
    const g = Math.round(rgb[1] + (FOG_RGB[1] - rgb[1]) * f);
    const b = Math.round(rgb[2] + (FOG_RGB[2] - rgb[2]) * f);
    return `rgb(${r},${g},${b})`;
}

// Lisää Minecraft-kuusen radan viereen
function addSpruceTree(x, z, height = 6) {
    props.push({ type: 'log', x, y1: 0, y2: 2.2, z, w: 0.45 });
    props.push({ type: 'leaves', x, y1: 2.0, y2: 3.6, z, w: 1.8 });
    props.push({ type: 'leaves', x, y1: 3.4, y2: 4.9, z, w: 1.3 });
    props.push({ type: 'leaves', x, y1: 4.7, y2: height, z, w: 0.7 });
    props.push({ type: 'snow', x, y1: height, y2: height + 0.25, z, w: 0.6 });
}

// Lisää glowstone-katulampun
function addLampPost(x, z) {
    props.push({ type: 'pole', x, y1: 0, y2: 4.2, z, w: 0.22 });
    props.push({ type: 'lamp', x, y1: 4.2, y2: 4.9, z, w: 0.55 });
}

// Rakentaa pitkän, tasaisen ja upeasti koristellun Minecraft Ice Boat Racing -radan
function buildTrack() {
    trackTiles = [];
    trackTileSet = new Set();
    wallTiles = [];
    finishTiles = [];
    props = [];

    let cx = 0;
    let cz = 0;
    let segIndex = 0;

    function addRoadSegment(dx, dz, length, halfWidth = 4) {
        for (let i = 0; i < length; i++) {
            cx += dx;
            cz += dz;
            segIndex++;

            for (let ox = -halfWidth; ox <= halfWidth; ox++) {
                for (let oz = -halfWidth; oz <= halfWidth; oz++) {
                    if (Math.abs(ox) === halfWidth && Math.abs(oz) === halfWidth) continue;
                    const tx = cx + ox;
                    const tz = cz + oz;
                    const key = `${tx},${tz}`;
                    if (!trackTileSet.has(key)) {
                        trackTileSet.add(key);
                        // Keskellä kirkasta sinijäätä (blue ice), reunoilla pakattua jäätä (packed ice)
                        const isCenter = Math.abs(ox) < 2 || Math.abs(oz) < 2;
                        trackTiles.push({
                            x: tx,
                            z: tz,
                            isCenter,
                            isEven: (tx + tz) % 2 === 0,
                            stripe: ((tx + tz) % 6 === 0)
                        });
                    }
                }
            }

            // Lisätään lyhtypylväitä ja kuusia tasaisin välein radan ulkopuolelle
            if (segIndex % 16 === 0) {
                const sideDist = halfWidth + 3.2;
                if (dx === 0) {
                    const lx = cx - sideDist;
                    const rx = cx + sideDist;
                    if (!trackTileSet.has(`${Math.round(lx)},${cz}`)) addLampPost(lx, cz);
                    if (!trackTileSet.has(`${Math.round(rx)},${cz}`)) addLampPost(rx, cz);
                } else {
                    const lz = cz - sideDist;
                    const rz = cz + sideDist;
                    if (!trackTileSet.has(`${cx},${Math.round(lz)}`)) addLampPost(cx, lz);
                    if (!trackTileSet.has(`${cx},${Math.round(rz)}`)) addLampPost(cx, rz);
                }
            }

            if (segIndex % 11 === 0) {
                const treeDist = halfWidth + 5.5 + (segIndex % 4);
                const side = (segIndex % 2 === 0) ? 1 : -1;
                if (dx === 0) {
                    const tx = cx + side * treeDist;
                    if (!trackTileSet.has(`${Math.round(tx)},${cz}`)) {
                        addSpruceTree(tx, cz, 5.8 + (segIndex % 3) * 0.6);
                    }
                } else {
                    const tz = cz + side * treeDist;
                    if (!trackTileSet.has(`${cx},${Math.round(tz)}`)) {
                        addSpruceTree(cx, tz, 5.8 + (segIndex % 3) * 0.6);
                    }
                }
            }
        }
    }

    // 1. Lähtösuora
    addRoadSegment(0, 1, 28, 4);

    // Lähtökaari
    props.push({ type: 'arch', x: -4.8, y1: 0, y2: 5.8, z: 6, w: 0.6 });
    props.push({ type: 'arch', x: 4.8, y1: 0, y2: 5.8, z: 6, w: 0.6 });
    for (let ax = -4; ax <= 4; ax++) {
        props.push({ type: ax % 2 === 0 ? 'bannerRed' : 'bannerWhite', x: ax, y1: 5.0, y2: 6.0, z: 6, w: 0.52 });
    }

    // 2. Tiukka 90 asteen käännös oikealle
    addRoadSegment(1, 0, 32, 4);

    // 3. Käännös eteenpäin + nopea shikaani (S-mutka)
    addRoadSegment(0, 1, 22, 4);
    addRoadSegment(-1, 0, 20, 4);
    addRoadSegment(0, 1, 22, 4);

    // 4. Pitkä viisto diagonaalimutka oikealle
    for (let i = 0; i < 24; i++) {
        addRoadSegment(1, 0, 1, 4);
        addRoadSegment(0, 1, 1, 4);
    }

    // 5. Vaikea U-käännös (neulansilmä) vasemmalle ja takaisinpäin
    addRoadSegment(-1, 0, 28, 4);
    addRoadSegment(0, -1, 22, 4);
    addRoadSegment(-1, 0, 30, 4);

    // 6. Käännös takaisin eteenpäin ja tiukka siksak-sarja
    addRoadSegment(0, 1, 26, 4);
    addRoadSegment(1, 0, 18, 4);
    addRoadSegment(0, 1, 18, 4);
    addRoadSegment(-1, 0, 22, 4);
    addRoadSegment(0, 1, 22, 4);

    // 7. Toinen pitkä viistomutka vasemmalle ja tiukka 90° käännös oikealle
    for (let i = 0; i < 20; i++) {
        addRoadSegment(-1, 0, 1, 4);
        addRoadSegment(0, 1, 1, 4);
    }
    addRoadSegment(1, 0, 36, 4);

    // 8. Loppusuora eteenpäin kohti maalia
    addRoadSegment(0, 1, 32, 4);

    // Maaliviiva ja maalikaari
    for (let ox = -4; ox <= 4; ox++) {
        for (let oz = 0; oz < 3; oz++) {
            finishTiles.push({
                x: cx + ox,
                z: cz + oz,
                isBlack: (ox + oz) % 2 === 0
            });
        }
    }
    props.push({ type: 'arch', x: cx - 4.8, y1: 0, y2: 6.2, z: cz + 1, w: 0.6 });
    props.push({ type: 'arch', x: cx + 4.8, y1: 0, y2: 6.2, z: cz + 1, w: 0.6 });
    for (let ax = -4; ax <= 4; ax++) {
        props.push({ type: ax % 2 === 0 ? 'finishBlack' : 'bannerWhite', x: cx + ax, y1: 5.4, y2: 6.4, z: cz + 1, w: 0.52 });
    }

    // Jarrutusalue maalin jälkeen
    addRoadSegment(0, 1, 16, 4);

    // Rakennetaan puna-valkoiset kanttariseinät radan ulkoreunoille
    const wallSet = new Set();
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < trackTiles.length; i++) {
        const t = trackTiles[i];
        for (let [dx, dz] of dirs) {
            const nx = t.x + dx;
            const nz = t.z + dz;
            const key = `${nx},${nz}`;
            if (!trackTileSet.has(key) && !wallSet.has(key)) {
                wallSet.add(key);
                wallTiles.push({
                    x: nx,
                    z: nz,
                    isRed: (Math.abs(nx + nz) % 3 === 0)
                });
            }
        }
    }

    // Kaukaiset lumihuippuiset vuoripylväät tunnelmaa tuomaan
    const peaks = [
        [-22, 30, 7, 14], [38, 22, 9, 18], [-25, 95, 10, 22],
        [48, 85, 8, 16], [-38, 145, 11, 24], [32, 165, 9, 19]
    ];
    for (let [px, pz, pw, ph] of peaks) {
        props.push({ type: 'stone', x: px, y1: -1, y2: ph * 0.72, z: pz, w: pw });
        props.push({ type: 'snow', x: px, y1: ph * 0.72, y2: ph, z: pz, w: pw * 0.75 });
    }
}

function initGame() {
    buildTrack();
    boat.x = 0;
    boat.y = 0;
    boat.z = 3;
    boat.vy = 0;
    boat.angle = 0;
    boat.angVel = 0;
    boat.vx = 0;
    boat.vz = 0;

    cam.x = boat.x;
    cam.y = EYE_HEIGHT;
    cam.z = boat.z;
    cam.yaw = 0;
    currentFov = BASE_FOV;

    keys.up = keys.down = keys.left = keys.right = keys.jump = false;

    startTime = Date.now();
    elapsedTime = 0;
    gameState = 'PLAYING';
    startModal.classList.add('hidden');
}

function isOnIce(x, z) {
    return trackTileSet.has(`${Math.round(x)},${Math.round(z)}`);
}

// Hyppyä voi spämmiä vapaasti myös ilmassa (= lentäminen!)
function triggerJump() {
    if (gameState === 'PLAYING') {
        boat.vy = 0.16;
    }
}

function update() {
    if (gameState !== 'PLAYING') return;

    elapsedTime = (Date.now() - startTime) / 1000;
    currentTimeEl.textContent = `Aika: ${elapsedTime.toFixed(1)} s`;

    // 1. SMOOTH KÄÄNTYMINEN (A = vasen, D = oikea)
    const turnAccel = 0.0085;
    const maxTurnSpeed = 0.052;

    if (keys.left && !keys.right) {
        boat.angVel -= turnAccel;
    } else if (keys.right && !keys.left) {
        boat.angVel += turnAccel;
    } else {
        boat.angVel *= 0.76;
    }

    boat.angVel = Math.max(-maxTurnSpeed, Math.min(maxTurnSpeed, boat.angVel));
    boat.angle += boat.angVel;

    // 2. W (eteenpäin) ja S (taaksepäin/jarru)
    const accel = 0.014;
    const maxSpeed = 0.40;

    const forwardX = Math.sin(boat.angle);
    const forwardZ = Math.cos(boat.angle);

    if (keys.up) {
        boat.vx += forwardX * accel;
        boat.vz += forwardZ * accel;
    }
    if (keys.down) {
        boat.vx -= forwardX * (accel * 0.85);
        boat.vz -= forwardZ * (accel * 0.85);
    }

    // 3. JÄÄN LIUKUKITKA
    boat.vx *= 0.963;
    boat.vz *= 0.963;

    const currentSpeed = Math.hypot(boat.vx, boat.vz);
    if (currentSpeed > maxSpeed) {
        boat.vx = (boat.vx / currentSpeed) * maxSpeed;
        boat.vz = (boat.vz / currentSpeed) * maxSpeed;
    }

    // 4. LIIKE JA SEINÄTÖRMÄYKSET
    const wallHeight = 1.65;
    const isAboveWalls = boat.y >= wallHeight - 0.1;

    const nextX = boat.x + boat.vx;
    if (isAboveWalls || isOnIce(nextX, boat.z)) {
        boat.x = nextX;
    } else {
        boat.vx = -boat.vx * 0.45;
    }

    const nextZ = boat.z + boat.vz;
    if (isAboveWalls || isOnIce(boat.x, nextZ)) {
        boat.z = nextZ;
    } else {
        boat.vz = -boat.vz * 0.45;
    }

    // 5. HYPPY, SPÄMMÄYS JA LENTÄMINEN
    if (keys.jump) {
        triggerJump();
    }

    boat.y += boat.vy;
    boat.vy -= 0.012;

    if (boat.y <= 0) {
        boat.y = 0;
        boat.vy = 0;
    }

    // 6. MAALIVIIVAN TARKISTUS
    for (let ft of finishTiles) {
        if (Math.abs(boat.x - ft.x) < 0.8 && Math.abs(boat.z - ft.z) < 0.8) {
            finishGame();
            break;
        }
    }

    // 7. SMOOTH ENSIMMÄISEN PERSOONAN KAMERA JA DYNAAMINEN FOV
    cam.x += (boat.x - cam.x) * 0.28;
    cam.y += (boat.y + EYE_HEIGHT - cam.y) * 0.24;
    cam.z += (boat.z - cam.z) * 0.28;
    cam.yaw += (boat.angle - cam.yaw) * 0.18;

    const targetFov = BASE_FOV - (currentSpeed * 25);
    currentFov += (targetFov - currentFov) * 0.1;
}

function finishGame() {
    gameState = 'FINISHED';
    
    let recordMsg = "";
    if (!bestTime || elapsedTime < parseFloat(bestTime)) {
        bestTime = elapsedTime.toFixed(1);
        localStorage.setItem('iceBoatBestTime', bestTime);
        bestTimeEl.textContent = `Ennätys: ${bestTime} s`;
        recordMsg = " 🎉 UUSI ENNÄTYS!";
    }

    modalTitle.textContent = "Maalissa!" + recordMsg;
    modalDesc.textContent = `Selvitit radan ajassa ${elapsedTime.toFixed(1)} sekuntia! Yritä parantaa aikaasi!`;
    startBtn.textContent = "Pelaa uudelleen";
    startModal.classList.remove('hidden');
}

// --- 3D-PROJISOINTI ---
function project3D(wx, wy, wz) {
    const dx = wx - cam.x;
    const dy = wy - cam.y;
    const dz = wz - cam.z;

    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const rx = dx * cosY - dz * sinY;
    const rz = dx * sinY + dz * cosY;

    const cosP = Math.cos(CAM_PITCH);
    const sinP = Math.sin(CAM_PITCH);
    const ry = dy * cosP + rz * sinP;
    const fz = -dy * sinP + rz * cosP;

    if (fz <= 0.15) return null;

    const scale = currentFov / fz;
    return {
        x: canvas.width / 2 + rx * scale,
        y: canvas.height / 2 - ry * scale,
        scale: scale,
        z: fz
    };
}

function drawQuad(p1, p2, p3, p4, color) {
    if (!p1 || !p2 || !p3 || !p4) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.lineTo(p4.x, p4.y);
    ctx.closePath();
    ctx.fill();
}

function drawBox3D(x1, y1, z1, x2, y2, z2, topCol, sideColA, sideColB) {
    const tfl = project3D(x1, y2, z1);
    const tfr = project3D(x2, y2, z1);
    const tbl = project3D(x1, y2, z2);
    const tbr = project3D(x2, y2, z2);

    const bfl = project3D(x1, y1, z1);
    const bfr = project3D(x2, y1, z1);
    const bbl = project3D(x1, y1, z2);
    const bbr = project3D(x2, y1, z2);

    if (!tfl || !tfr || !tbl || !tbr) return;

    if (cam.x < x1 && bfl && bbl) drawQuad(tbl, tfl, bfl, bbl, sideColB);
    if (cam.x > x2 && bfr && bbr) drawQuad(tfr, tbr, bbr, bfr, sideColB);
    if (cam.z < z1 && bfl && bfr) drawQuad(tfl, tfr, bfr, bfl, sideColA);
    if (cam.z > z2 && bbl && bbr) drawQuad(tbr, tbl, bbl, bbr, sideColA);

    drawQuad(tfl, tfr, tbr, tbl, topCol);
}

// Piirtää koristeen oikeilla shader-varjoilla ja glowstone-hehkulla
function drawProp(p, dist) {
    let topRgb, sideARgb, sideBRgb;
    switch (p.type) {
        case 'log':
            topRgb = [120, 82, 50]; sideARgb = [95, 62, 36]; sideBRgb = [72, 46, 26]; break;
        case 'leaves':
            topRgb = [54, 118, 72]; sideARgb = [38, 88, 54]; sideBRgb = [28, 68, 42]; break;
        case 'snow':
            topRgb = [245, 248, 255]; sideARgb = [215, 224, 238]; sideBRgb = [190, 202, 220]; break;
        case 'stone':
            topRgb = [138, 146, 158]; sideARgb = [108, 116, 128]; sideBRgb = [84, 92, 104]; break;
        case 'pole':
            topRgb = [74, 82, 92]; sideARgb = [56, 62, 72]; sideBRgb = [42, 48, 56]; break;
        case 'arch':
            topRgb = [198, 208, 224]; sideARgb = [165, 175, 192]; sideBRgb = [135, 145, 162]; break;
        case 'bannerRed':
            topRgb = [225, 68, 68]; sideARgb = [195, 48, 48]; sideBRgb = [165, 38, 38]; break;
        case 'bannerWhite':
            topRgb = [248, 244, 238]; sideARgb = [225, 218, 210]; sideBRgb = [205, 198, 190]; break;
        case 'finishBlack':
            topRgb = [42, 48, 58]; sideARgb = [28, 34, 42]; sideBRgb = [18, 22, 28]; break;
        case 'lamp':
            topRgb = [255, 242, 180]; sideARgb = [255, 218, 110]; sideBRgb = [245, 195, 85]; break;
        default:
            return;
    }

    const r = p.w / 2;
    drawBox3D(
        p.x - r, p.y1, p.z - r,
        p.x + r, p.y2, p.z + r,
        applyFog(topRgb, dist),
        applyFog(sideARgb, dist),
        applyFog(sideBRgb, dist)
    );

    // Shader bloom-hehku glowstone-lyhdyille
    if (p.type === 'lamp' && dist < 50) {
        const sp = project3D(p.x, (p.y1 + p.y2) / 2, p.z);
        if (sp) {
            const radius = Math.max(8, 1.8 * sp.scale);
            const g = ctx.createRadialGradient(sp.x, sp.y, 1, sp.x, sp.y, radius);
            g.addColorStop(0, 'rgba(255, 235, 160, 0.55)');
            g.addColorStop(0.5, 'rgba(255, 195, 100, 0.18)');
            g.addColorStop(1, 'rgba(255, 180, 80, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, radius, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function draw() {
    // 1. SHADER-TAIVAS (Golden hour -liukuväri)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    skyGrad.addColorStop(0, '#3a6fa8');
    skyGrad.addColorStop(0.42, '#86b2d6');
    skyGrad.addColorStop(0.75, '#f2c8a2');
    skyGrad.addColorStop(1, '#dececc');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Aurinko ja pehmeä valokehä (kääntyy kameran mukana)
    let sunX = canvas.width * 0.65 - (cam.yaw * 240);
    sunX = ((sunX % 1800) + 1800) % 1800 - 400;
    const sunY = 105;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 150);
    sunGlow.addColorStop(0, 'rgba(255, 250, 220, 0.95)');
    sunGlow.addColorStop(0.25, 'rgba(255, 220, 160, 0.55)');
    sunGlow.addColorStop(1, 'rgba(255, 190, 120, 0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 150, 0, Math.PI * 2);
    ctx.fill();

    // Lämpimästi sävytetyt Minecraft-pilvet
    ctx.fillStyle = 'rgba(255, 240, 226, 0.78)';
    let cloudShift = ((cam.yaw * 300) % 1000);
    if (cloudShift < 0) cloudShift += 1000;
    for (let offset of [-1000, 0, 1000]) {
        ctx.fillRect(140 - cloudShift + offset, 38, 140, 22);
        ctx.fillRect(170 - cloudShift + offset, 24, 76, 14);
        ctx.fillRect(540 - cloudShift + offset, 54, 160, 20);
        ctx.fillRect(575 - cloudShift + offset, 40, 88, 14);
    }

    // 2. Kerätään näkyvät jääpalat
    const visibleTiles = [];
    for (let i = 0; i < trackTiles.length; i++) {
        const t = trackTiles[i];
        const dist = Math.hypot(t.x - cam.x, t.z - cam.z);
        if (dist < DRAW_DIST) visibleTiles.push({ tile: t, dist });
    }
    visibleTiles.sort((a, b) => b.dist - a.dist);

    // 3. Piirretään jäärata (sinijää + pakattu jää + kevyt valoheijastus)
    for (let item of visibleTiles) {
        const t = item.tile;
        let topRgb;
        if (t.isCenter) {
            topRgb = t.isEven ? [102, 174, 248] : [88, 160, 238]; // Blue ice
        } else {
            topRgb = t.isEven ? [136, 192, 242] : [124, 180, 234]; // Packed ice
        }
        // Kevyt shader-kiilto
        if (t.stripe && item.dist < 42) {
            topRgb = [topRgb[0] + 18, topRgb[1] + 16, Math.min(255, topRgb[2] + 10)];
        }
        drawBox3D(
            t.x - 0.5, -1.0, t.z - 0.5,
            t.x + 0.5, 0.0, t.z + 0.5,
            applyFog(topRgb, item.dist),
            applyFog([62, 114, 180], item.dist),
            applyFog([44, 86, 146], item.dist)
        );
    }

    // 4. Piirretään maaliviiva
    for (let ft of finishTiles) {
        const dist = Math.hypot(ft.x - cam.x, ft.z - cam.z);
        if (dist < DRAW_DIST) {
            const c = ft.isBlack ? [32, 38, 48] : [250, 246, 240];
            drawBox3D(
                ft.x - 0.5, 0.0, ft.z - 0.5,
                ft.x + 0.5, 0.04, ft.z + 0.5,
                applyFog(c, dist), applyFog([30, 36, 44], dist), applyFog([22, 26, 32], dist)
            );
        }
    }

    // 5. Järjestetään seinät ja koristeet samaan syvyysjärjestykseen (oikea peitto!)
    const objects = [];
    for (let i = 0; i < wallTiles.length; i++) {
        const w = wallTiles[i];
        const dist = Math.hypot(w.x - cam.x, w.z - cam.z);
        if (dist < DRAW_DIST) objects.push({ kind: 'wall', data: w, dist });
    }
    for (let i = 0; i < props.length; i++) {
        const p = props[i];
        const dist = Math.hypot(p.x - cam.x, p.z - cam.z);
        if (dist < DRAW_DIST + 18) objects.push({ kind: 'prop', data: p, dist });
    }
    objects.sort((a, b) => b.dist - a.dist);

    for (let obj of objects) {
        if (obj.kind === 'wall') {
            const w = obj.data;
            // Puna-valkoiset kanttariseinät
            const topRgb = w.isRed ? [218, 66, 62] : [242, 238, 232];
            const sideARgb = w.isRed ? [182, 48, 44] : [206, 200, 194];
            const sideBRgb = w.isRed ? [146, 34, 32] : [174, 168, 162];
            drawBox3D(
                w.x - 0.5, 0.0, w.z - 0.5,
                w.x + 0.5, 1.65, w.z + 0.5,
                applyFog(topRgb, obj.dist),
                applyFog(sideARgb, obj.dist),
                applyFog(sideBRgb, obj.dist)
            );
        } else {
            drawProp(obj.data, obj.dist);
        }
    }

    // 6. Pehmeä shader-vinjetti ruudun reunoille
    const vig = ctx.createRadialGradient(
        canvas.width / 2, canvas.height / 2, canvas.width * 0.28,
        canvas.width / 2, canvas.height / 2, canvas.width * 0.68
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(18, 22, 34, 0.28)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
}

// Pelisilmukka
function gameLoop() {
    update();
    draw();
    requestAnimationFrame(gameLoop);
}

// Tapahtumankuuntelijat näppäimistölle
window.addEventListener('keydown', (e) => {
    if (gameState === 'START' || gameState === 'FINISHED') {
        if (e.key === 'Enter' || e.code === 'Space') {
            e.preventDefault();
            initGame();
        }
        return;
    }

    if (e.code === 'Space') {
        e.preventDefault();
        keys.jump = true;
        triggerJump();
    }
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') keys.up = true;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') keys.down = true;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = true;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = true;
});

window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') keys.jump = false;
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') keys.up = false;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') keys.down = false;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
});

function setupTouchButton(id, keyName) {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); keys[keyName] = true; });
    btn.addEventListener('touchend', (e) => { e.preventDefault(); keys[keyName] = false; });
    btn.addEventListener('mousedown', () => keys[keyName] = true);
    btn.addEventListener('mouseup', () => keys[keyName] = false);
    btn.addEventListener('mouseleave', () => keys[keyName] = false);
}

setupTouchButton('btn-up', 'up');
setupTouchButton('btn-down', 'down');
setupTouchButton('btn-left', 'left');
setupTouchButton('btn-right', 'right');
setupTouchButton('btn-jump', 'jump');

// Nappien klikkaukset ja kosketukset
startBtn.addEventListener('click', (e) => {
    e.preventDefault();
    initGame();
});
startBtn.addEventListener('touchstart', (e) => {
    e.preventDefault();
    initGame();
});

// Alustetaan taustanäkymä
buildTrack();
boat.x = 0;
boat.y = 0;
boat.z = 3;
cam.x = boat.x;
cam.y = EYE_HEIGHT;
cam.z = boat.z;
cam.yaw = 0;
gameLoop();