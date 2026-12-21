/**
 * Google Apps Script สำหรับเก็บข้อมูล EHS Week 2026 ลง Google Sheets
 * รองรับครบทุกกิจกรรม + โรงงาน (plant) + Lucky Draw + Leaderboard
 *
 * วิธีอัปเดตเมื่อแก้โค้ดนี้:
 * 1. นำโค้ดนี้ไปวางทับใน Code.gs แล้วกด Save
 * 2. กด การทำให้ใช้งานได้ (Deploy) -> จัดการการทำให้ใช้งานได้ (Manage deployments)
 * 3. กดไอคอนรูปดินสอ (แก้ไข) -> ช่องเวอร์ชันเลือก "เวอร์ชันใหม่" (New version) -> กด "ทำให้ใช้งานได้" (Deploy)
 */

function getOrCreateSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureCol_(sheet, colName) {
  const lastCol = Math.max(1, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());
  let idx = headers.indexOf(colName);
  if (idx === -1) {
    idx = headers.length;
    sheet.getRange(1, idx + 1).setValue(colName);
  }
  return idx;
}

function appendExtra_(sheet, baseRow, extras) {
  const row = baseRow.slice();
  Object.keys(extras).forEach(k => {
    const idx = ensureCol_(sheet, k);
    while (row.length <= idx) row.push("");
    row[idx] = extras[k];
  });
  sheet.appendRow(row);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatThaiTime_(val) {
  const d = val ? new Date(val) : new Date();
  if (isNaN(d.getTime())) return String(val || "");
  return Utilities.formatDate(d, "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
}

function toMillis_(val) {
  if (val instanceof Date) return val.getTime();
  const s = String(val || "").trim();
  if (!s) return 0;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(" ", "T") + "+07:00" : s;
  const ms = Date.parse(iso);
  return isNaN(ms) ? 0 : ms;
}

function buildLikeMap_(likesSheet) {
  const likeRows = likesSheet.getDataRange().getValues();
  const likeMap = {};
  for (let i = 1; i < likeRows.length; i++) {
    const id = String(likeRows[i][0] || "");
    const voter = String(likeRows[i][1] || "").trim();
    if (!id || !voter || /^d[a-z0-9]{12,}$/i.test(voter)) continue;
    if (!likeMap[id]) likeMap[id] = new Set();
    likeMap[id].add(voter);
  }
  return likeMap;
}

function headerIndex_(rows, colName, fallback) {
  if (!rows || !rows.length) return fallback;
  const idx = rows[0].map(h => String(h || "").trim()).indexOf(colName);
  return idx >= 0 ? idx : fallback;
}

function collectData_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const people = {};
  const plantSet = new Set();

  function ensurePerson(empId) {
    if (!people[empId]) {
      people[empId] = {
        empId: empId,
        fullName: "",
        plant: "",
        plants: new Set(),
        stations: new Set(),
        mainStations: new Set(),
        commitment: 0,
        quiz: 0,
        walk: 0,
        kaizen: 0,
        green: 0,
        mind: 0,
        boss: 0
      };
    }
    return people[empId];
  }

  function addPlant(p, pl) {
    const s = String(pl || "").trim();
    if (!s || s === "-") return;
    p.plants.add(s);
    if (!p.plant) p.plant = s;
    plantSet.add(s);
  }

  const sources = [
    { sheet: "SafetyCommitment", empCol: 2, nameCol: 3, plantName: "plant", label: "ฐาน 1 Commitment", scoreField: "commitment" },
    { sheet: "SafetyQuiz", empCol: 1, nameHeader: "fullName", plantName: "plant", label: "ฐาน 2 Quiz", scoreCol: 2, scoreField: "quiz" },
    { sheet: "SafetyWalk", empCol: 1, nameHeader: "fullName", plantName: "plant", label: "ฐาน 3 Walk", scoreCol: 2, scoreField: "walk" },
    { sheet: "KaizenIdeas", empCol: 3, nameCol: 2, plantName: "plant", plantFallback: 4, label: "ฐาน 4 Kaizen" },
    { sheet: "KaizenLikes", empCol: 1, label: "ฐาน 4 Kaizen" },
    { sheet: "Ideas", empCol: 3, nameCol: 2, plantName: "plant", label: "ฐาน 5 Go Green" },
    { sheet: "Likes", empCol: 1, label: "ฐาน 5 Go Green" },
    { sheet: "SafetyMind", empCol: 1, nameHeader: "fullName", plantName: "plant", label: "ฐาน 6 Mind" },
    { sheet: "BossRecords", empCol: 1, nameCol: 2, plantName: "department", plantFallback: 3, label: "Beat The Boss", scoreCol: 4, scoreField: "boss" }
  ];

  // นับคะแนนฐาน 4 (ส่งผลงาน 100 + โบนัสโหวตละ 5), ฐาน 5 (ส่งผลงาน 100 + โบนัสถูกใจละ 5), ฐาน 6 (เล่นครบ 100)
  const kzSh = ss.getSheetByName("KaizenIdeas");
  const kzLikeSh = ss.getSheetByName("KaizenLikes");
  const kzLikes = kzLikeSh ? buildLikeMap_(kzLikeSh) : {};
  const kzOwner = {};
  if (kzSh) {
    const rows = kzSh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const id = String(rows[i][0] || "").trim();
      const empId = String(rows[i][3] || "").trim();
      if (!empId || empId === "-") continue;
      const p = ensurePerson(empId);
      if (p.kaizen < 100) p.kaizen = 100;
      if (id) kzOwner[id] = empId;
    }
    Object.keys(kzLikes).forEach(id => {
      const owner = kzOwner[id];
      if (owner && people[owner]) {
        people[owner].kaizen += kzLikes[id].size * 5;
      }
    });
  }

  const ggSh = ss.getSheetByName("Ideas");
  const ggLikeSh = ss.getSheetByName("Likes");
  const ggLikes = ggLikeSh ? buildLikeMap_(ggLikeSh) : {};
  const ggOwner = {};
  if (ggSh) {
    const rows = ggSh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const id = String(rows[i][0] || "").trim();
      const empId = String(rows[i][3] || "").trim();
      if (!empId || empId === "-") continue;
      const p = ensurePerson(empId);
      if (p.green < 100) p.green = 100;
      if (id) ggOwner[id] = empId;
    }
    Object.keys(ggLikes).forEach(id => {
      const owner = ggOwner[id];
      if (owner && people[owner]) {
        people[owner].green += ggLikes[id].size * 5;
      }
    });
  }

  const mindSh = ss.getSheetByName("SafetyMind");
  if (mindSh) {
    const rows = mindSh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const empId = String(rows[i][1] || "").trim();
      if (!empId || empId === "-") continue;
      ensurePerson(empId).mind = 100;
    }
  }

  sources.forEach(src => {
    const sh = ss.getSheetByName(src.sheet);
    if (!sh) return;
    const rows = sh.getDataRange().getValues();
    if (rows.length < 2) return;
    const plIdx = src.plantName ? headerIndex_(rows, src.plantName, src.plantFallback ?? -1) : -1;
    const nmIdx = src.nameHeader ? headerIndex_(rows, src.nameHeader, -1) : (src.nameCol ?? -1);
    const scIdx = src.scoreField === "commitment" ? headerIndex_(rows, "score", -1) : (src.scoreCol ?? -1);

    for (let i = 1; i < rows.length; i++) {
      const empId = String(rows[i][src.empCol] || "").trim();
      if (!empId || empId === "-" || empId === "ผู้ท้าชิง" || /^d[a-z0-9]{12,}$/i.test(empId)) continue;
      const p = ensurePerson(empId);
      if (nmIdx >= 0 && !p.fullName) {
        const fn = String(rows[i][nmIdx] || "").trim();
        if (fn && fn !== "-" && fn !== empId && fn !== "ผู้ท้าชิง") p.fullName = fn;
      }
      p.stations.add(src.label);
      if (src.scoreField !== "boss") p.mainStations.add(src.label);
      if (plIdx >= 0) addPlant(p, rows[i][plIdx]);
      if (src.scoreField) {
        let val = 0;
        if (scIdx >= 0) val = Number(rows[i][scIdx]) || 0;
        else if (src.scoreField === "commitment") val = (Number(rows[i][4]) || 0) * 10;
        // ยึดคะแนนรอบแรกสุด (First Attempt Only) ยกเว้น Beat The Boss ที่เล่นซ้ำได้
        if (src.scoreField === "boss") {
          if (val > p.boss) p.boss = val;
        } else if (!p[src.scoreField + "_set"]) {
          p[src.scoreField] = val;
          p[src.scoreField + "_set"] = true;
        }
      }
    }
  });

  return { people: people, plants: Array.from(plantSet).sort() };
}

function defaultPrizeStock_() {
  return [
    ["P01", "คาปิบาร่า", 1, 1, "special", "", new Date(), "ATH"],
    ["P02", "หมอนไดคัท power puff", 1, 1, "special", "", new Date(), "ATH"],
    ["P03", "เบาะรองนั่ง", 1, 1, "special", "", new Date(), "ATH"],
    ["P04", "หมอนเย็น", 1, 1, "special", "", new Date(), "ATH"],
    ["P05", "ตุ๊กตา", 38, 38, "complete6", "", new Date(), "ATH"],
    ["P06", "กระเป๋า 119", 9, 9, "complete6", "", new Date(), "ATH"],
    ["P07", "แก้ว 1200ml", 1, 1, "special", "", new Date(), "ATH"],
    ["P08", "แก้ว chip n' dale", 2, 2, "special", "", new Date(), "ATH"],
    ["P09", "ชุดผ้านวม (199)", 3, 3, "special", "", new Date(), "ATH"],
    ["P10", "หมอนอิง / หมอนข้าง", 12, 12, "complete6", "", new Date(), "ATH"],
    ["P11", "หมอน คุ้มค่า", 18, 18, "complete6", "", new Date(), "ATH"],
    ["P12", "แก้ว (99)", 33, 33, "complete6", "", new Date(), "ATH"],
    ["P13", "กล่องข้าว", 41, 41, "complete6", "", new Date(), "ATH"],
    ["P14", "กระเป๋า", 38, 38, "complete6", "", new Date(), "ATH"],
    ["P15", "กล่องจุ่ม", 40, 40, "complete6", "", new Date(), "ATH"],
    ["P16", "พวงกุญแจ", 92, 92, "incomplete", "", new Date(), "ATH"],
    ["P17", "ผ้า", 19, 19, "incomplete", "", new Date(), "ATH"],
    ["P18", "น้ำหอม", 77, 77, "incomplete", "", new Date(), "ATH"],
    ["P19", "กล่องช้อน", 31, 31, "incomplete", "", new Date(), "ATH"],
    ["P20", "หมอนผ้าห่ม", 50, 50, "complete6", "", new Date(), "ATH"],
    ["P21", "ผ้าห่ม", 17, 17, "complete6", "", new Date(), "ATH"],
    ["P22", "แก้วน้ำ", 12, 12, "incomplete", "", new Date(), "ATH"],
    ["P23", "กระเป๋าดำ", 13, 13, "complete6", "", new Date(), "ATH"],
    ["P24", "กล่องข้าว (เพิ่ม)", 8, 8, "complete6", "", new Date(), "ATH"]
  ];
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "list";
  const type = (e && e.parameter && e.parameter.type) || "green";
  const emp = (e && e.parameter && e.parameter.emp) || "";

  if (action !== "list") {
    return jsonOut_({ ok: true });
  }

  // Safety Mind Wall: คืนค่าคำขอบคุณแบบไม่ระบุชื่อ + จำนวนหัวใจ
  if (type === "mindwall") {
    const sheet = getOrCreateSheet_("SafetyMind", ["time", "employeeId", "mood", "thanksMessage", "createdAt", "plant", "hearts"]);
    const rows = sheet.getDataRange().getValues();
    const hIdx = headerIndex_(rows, "hearts", -1);
    const list = [];
    for (let i = 1; i < rows.length; i++) {
      const msg = String(rows[i][3] || "").trim();
      if (!msg) continue;
      list.push({
        id: String(i + 1),
        text: msg,
        hearts: hIdx >= 0 ? (Number(rows[i][hIdx]) || 0) : 0
      });
    }
    return jsonOut_(list.reverse());
  }

  // Prize Stock, Assignments & Redemption Log
  if (type === "prize") {
    const stockSheet = getOrCreateSheet_("PrizeStock", ["id", "name", "total", "remaining", "tier", "note", "updatedAt", "plant"]);
    const sPlantIdx = ensureCol_(stockSheet, "plant");
    if (stockSheet.getLastRow() <= 1) {
      const defaults = defaultPrizeStock_();
      stockSheet.getRange(2, 1, defaults.length, 8).setValues(defaults);
    }
    const stockRows = stockSheet.getDataRange().getValues();
    const stock = [];
    for (let i = 1; i < stockRows.length; i++) {
      const r = stockRows[i];
      if (!r[0]) continue;
      let pl = String(r[sPlantIdx] || "").trim();
      if (!pl) {
        pl = "ATH";
        stockSheet.getRange(i + 1, sPlantIdx + 1).setValue("ATH");
      }
      stock.push({
        id: String(r[0]),
        name: String(r[1] || ""),
        total: Number(r[2]) || 0,
        remaining: Number(r[3]) || 0,
        tier: String(r[4] || "complete6"),
        note: String(r[5] || ""),
        plant: pl
      });
    }

    const assignSheet = getOrCreateSheet_("PrizeAssign", ["id", "empId", "fullName", "prizeId", "prizeName", "reason", "note", "createdAt", "plant"]);
    const aPlantIdx = ensureCol_(assignSheet, "plant");
    const assignRows = assignSheet.getDataRange().getValues();
    const assigns = [];
    for (let i = 1; i < assignRows.length; i++) {
      const r = assignRows[i];
      if (!r[0]) continue;
      assigns.push({
        id: String(r[0]),
        empId: String(r[1] || "").trim().toUpperCase(),
        fullName: String(r[2] || ""),
        prizeId: String(r[3] || ""),
        prizeName: String(r[4] || ""),
        reason: String(r[5] || ""),
        note: String(r[6] || ""),
        createdAt: formatThaiTime_(r[7]),
        plant: String(r[aPlantIdx] || "ALL").trim() || "ALL"
      });
    }

    const logSheet = getOrCreateSheet_("PrizeLog", ["id", "empId", "fullName", "plant", "prizeId", "prizeName", "category", "reason", "givenAt"]);
    const logRows = logSheet.getDataRange().getValues();
    const logs = [];
    for (let i = 1; i < logRows.length; i++) {
      const r = logRows[i];
      if (!r[0]) continue;
      logs.push({
        id: String(r[0]),
        empId: String(r[1] || "").trim().toUpperCase(),
        fullName: String(r[2] || ""),
        plant: String(r[3] || ""),
        prizeId: String(r[4] || ""),
        prizeName: String(r[5] || ""),
        category: String(r[6] || ""),
        reason: String(r[7] || ""),
        givenAt: formatThaiTime_(r[8])
      });
    }

    // Top voted Kaizen & Go Green
    const kIdeas = getOrCreateSheet_("KaizenIdeas", ["id", "time", "name", "employeeId", "plant", "title"]).getDataRange().getValues();
    const kLikes = buildLikeMap_(getOrCreateSheet_("KaizenLikes", ["id", "emp", "createdAt"]));
    const kaizenTop = [];
    for (let i = 1; i < kIdeas.length; i++) {
      const r = kIdeas[i];
      const id = String(r[0] || "");
      if (!id) continue;
      const likes = kLikes[id] ? kLikes[id].size : 0;
      kaizenTop.push({ id: id, empId: String(r[3] || "").trim().toUpperCase(), name: String(r[2] || ""), plant: String(r[4] || ""), title: String(r[5] || ""), likes: likes });
    }
    kaizenTop.sort((a, b) => b.likes - a.likes);

    const gIdeas = getOrCreateSheet_("Ideas", ["id", "text", "name", "emp", "shape", "color", "center", "uid", "t", "createdAt", "plant"]).getDataRange().getValues();
    const gLikes = buildLikeMap_(getOrCreateSheet_("Likes", ["id", "emp", "createdAt"]));
    const greenTop = [];
    for (let i = 1; i < gIdeas.length; i++) {
      const r = gIdeas[i];
      const id = String(r[0] || "");
      if (!id) continue;
      const likes = gLikes[id] ? gLikes[id].size : 0;
      greenTop.push({ id: id, empId: String(r[3] || "").trim().toUpperCase(), name: String(r[2] || ""), plant: String(r[10] || ""), title: String(r[1] || ""), likes: likes });
    }
    greenTop.sort((a, b) => b.likes - a.likes);

    return jsonOut_({
      stock: stock,
      assigns: assigns,
      logs: logs.reverse(),
      kaizenTop: kaizenTop.slice(0, 60),
      greenTop: greenTop.slice(0, 60)
    });
  }

  // Lucky Draw: ดึงเฉพาะรหัสพนักงานจากทุกฐาน + โรงงาน
  if (type === "participants") {
    const data = collectData_();
    const participants = Object.keys(data.people).sort().map(id => {
      const p = data.people[id];
      return {
        empId: id,
        fullName: p.fullName || "",
        plant: p.plant,
        plants: Array.from(p.plants),
        stations: Array.from(p.stations)
      };
    });
    return jsonOut_({ participants: participants, plants: data.plants, total: participants.length });
  }

  // Overall Leaderboard: รวมคะแนน 6 ฐานหลัก (แยก Beat The Boss ไม่นำมารวม)
  if (type === "leaderboard") {
    const data = collectData_();
    const scale = (val, maxRaw, maxOut) => val > 0 ? Math.min(maxOut, Math.max(10, Math.round((val / maxRaw) * maxOut))) : 0;
    const rows = Object.values(data.people).map(p => {
      const c1 = scale(p.commitment, 30, 100);
      const c2 = scale(p.quiz, 1500, 100);
      const c3 = scale(p.walk, 4500, 100);
      const c4 = p.kaizen;
      const c5 = p.green;
      const c6 = p.mind;
      const cb = scale(p.boss, 3000, 100);
      const totalScore = c1 + c2 + c3 + c4 + c5 + c6;
      return {
        empId: p.empId,
        fullName: p.fullName || "",
        plant: p.plant || "-",
        plants: Array.from(p.plants),
        commitment: c1,
        quiz: c2,
        walk: c3,
        kaizen: c4,
        green: c5,
        mind: c6,
        boss: cb,
        bossRaw: p.boss,
        totalScore: totalScore,
        stationsCount: p.mainStations.size,
        stations: Array.from(p.stations)
      };
    }).sort((a, b) => b.totalScore - a.totalScore || b.stationsCount - a.stationsCount);
    return jsonOut_({ rows: rows, plants: data.plants });
  }

  // Safety Quiz: โหลดตารางคะแนนสูงสุดของแต่ละคน
  if (type === "quiz") {
    const sheet = getOrCreateSheet_("SafetyQuiz", ["time", "name", "score", "ok", "ms", "createdAt", "plant"]);
    const rows = sheet.getDataRange().getValues();
    const plIdx = headerIndex_(rows, "plant", -1);
    const best = {};
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const nm = String(r[1] || "").trim();
      if (!nm) continue;
      const item = {
        name: nm,
        plant: plIdx >= 0 ? String(r[plIdx] || "") : "",
        score: Number(r[2]) || 0,
        ok: Number(r[3]) || 0,
        ms: Number(r[4]) || 0
      };
      const prev = best[nm];
      if (!prev) {
        best[nm] = item;
      }
    }
    const list = Object.values(best)
      .sort((a, b) => b.score - a.score || a.ms - b.ms)
      .slice(0, 30);
    return jsonOut_({ rows: list });
  }

  // Beat The Boss Arena: โหลดรายชื่อผู้เข้าห้อง สถานะห้อง และคะแนนสดเฉพาะห้องนั้น
  if (type === "arena") {
    const room = String((e && e.parameter && e.parameter.room) || "").trim();
    if (!room) return jsonOut_({ room: "", status: "WAITING", players: [], rows: [] });

    const rSheet = getOrCreateSheet_("BossArenaRooms", ["room", "status", "startedAt", "updatedAt"]);
    const rRows = rSheet.getDataRange().getValues();
    let roomStatus = "WAITING";
    for (let i = rRows.length - 1; i >= 1; i--) {
      if (String(rRows[i][0] || "").trim() === room) {
        roomStatus = String(rRows[i][1] || "WAITING").trim() || "WAITING";
        break;
      }
    }

    const pSheet = getOrCreateSheet_("BossArenaPlayers", ["time", "room", "empId", "fullName", "plant", "createdAt", "hp", "maxHp"]);
    const pRows = pSheet.getDataRange().getValues();
    const hpIdx = headerIndex_(pRows, "hp", -1);
    const maxHpIdx = headerIndex_(pRows, "maxHp", -1);
    const playersMap = {};
    for (let i = 1; i < pRows.length; i++) {
      const r = pRows[i];
      if (String(r[1] || "").trim() !== room) continue;
      const empId = String(r[2] || "").trim();
      if (!empId) continue;
      const key = empId.toUpperCase();
      const maxHp = maxHpIdx >= 0 ? (Number(r[maxHpIdx]) || 3000) : 3000;
      const hp = hpIdx >= 0 && r[hpIdx] !== "" ? Number(r[hpIdx]) : maxHp;
      if (!playersMap[key]) {
        playersMap[key] = {
          empId: empId,
          name: String(r[3] || "").trim() || empId,
          plant: String(r[4] || "").trim(),
          hp: isNaN(hp) ? maxHp : hp,
          maxHp: maxHp
        };
      }
    }

    const sSheet = getOrCreateSheet_("BossArenaScores", [
      "time", "room", "empId", "fullName", "department", "score", "timeSec", "taps", "tps", "weapon", "createdAt"
    ]);
    const sRows = sSheet.getDataRange().getValues();
    const best = {};
    const roomUpper = room.toUpperCase();
    for (let i = 1; i < sRows.length; i++) {
      const r = sRows[i];
      if (String(r[1] || "").trim().toUpperCase() !== roomUpper) continue;
      const empId = String(r[2] || "").trim();
      const fullName = String(r[3] || "").trim();
      const key = (empId || fullName).toUpperCase();
      if (!key) continue;
      const timeSec = parseFloat(r[6]) || 0;
      const score = Number(r[5]) || 0;
      const item = {
        empId: empId || fullName,
        name: fullName || empId,
        plant: String(r[4] || "").trim(),
        score: score,
        timeSec: timeSec,
        taps: Number(r[7]) || 0,
        tps: Number(r[8]) || 0,
        weapon: String(r[9] || "").trim()
      };
      if (!playersMap[key]) {
        playersMap[key] = { empId: item.empId, name: item.name, plant: item.plant };
      }
      const prev = best[key];
      const isBetter = !prev ||
        (item.score > prev.score) ||
        (item.score === prev.score && item.timeSec > 0 && (prev.timeSec <= 0 || item.timeSec < prev.timeSec));
      if (isBetter) best[key] = item;
    }

    const list = Object.values(best).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.timeSec > 0 && b.timeSec > 0) return a.timeSec - b.timeSec;
      return b.taps - a.taps;
    });
    return jsonOut_({ room: room, status: roomStatus, players: Object.values(playersMap), rows: list });
  }

  // Beat The Boss: โหลดอันดับคะแนนของทุกคนเรียงตามลำดับ (ยึดสถิติที่ดีที่สุดของแต่ละคน)
  if (type === "boss") {
    const sheet = getOrCreateSheet_("BossRecords", [
      "time", "empId", "fullName", "department", "score", "timeSec", "taps", "tps", "weapon", "createdAt"
    ]);
    const rows = sheet.getDataRange().getValues();
    const best = {};
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const empId = String(r[1] || "").trim();
      const fullName = String(r[2] || "").trim();
      const key = (empId || fullName).toUpperCase();
      if (!key) continue;
      const timeSec = parseFloat(r[5]) || 0;
      const score = Number(r[4]) || 0;
      const item = {
        empId: empId || fullName,
        name: fullName || empId,
        plant: String(r[3] || "").trim(),
        score: score,
        timeSec: timeSec,
        taps: Number(r[6]) || 0,
        tps: Number(r[7]) || 0,
        weapon: String(r[8] || "").trim()
      };
      const prev = best[key];
      const isBetter = !prev ||
        (item.score > prev.score) ||
        (item.score === prev.score && item.timeSec > 0 && (prev.timeSec <= 0 || item.timeSec < prev.timeSec));
      if (isBetter) {
        best[key] = item;
      }
    }
    const list = Object.values(best).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.timeSec > 0 && b.timeSec > 0) return a.timeSec - b.timeSec;
      return b.taps - a.taps;
    });
    return jsonOut_({ rows: list });
  }

  // Beat The Boss Arena: โหลดรายชื่อผู้เข้าห้อง สถานะห้อง และคะแนนสดเฉพาะห้องนั้น
  if (type === "arena") {
    const room = String((e && e.parameter && e.parameter.room) || "").trim();
    if (!room) return jsonOut_({ room: "", status: "WAITING", players: [], rows: [] });

    const rSheet = getOrCreateSheet_("BossArenaRooms", ["room", "status", "startedAt", "updatedAt"]);
    const rRows = rSheet.getDataRange().getValues();
    let roomStatus = "WAITING";
    for (let i = rRows.length - 1; i >= 1; i--) {
      if (String(rRows[i][0] || "").trim() === room) {
        roomStatus = String(rRows[i][1] || "WAITING").trim() || "WAITING";
        break;
      }
    }

    const pSheet = getOrCreateSheet_("BossArenaPlayers", ["time", "room", "empId", "fullName", "plant", "createdAt", "hp", "maxHp"]);
    const pRows = pSheet.getDataRange().getValues();
    const hpIdx = headerIndex_(pRows, "hp", -1);
    const maxHpIdx = headerIndex_(pRows, "maxHp", -1);
    const playersMap = {};
    for (let i = 1; i < pRows.length; i++) {
      const r = pRows[i];
      if (String(r[1] || "").trim() !== room) continue;
      const empId = String(r[2] || "").trim();
      if (!empId) continue;
      const key = empId.toUpperCase();
      const maxHp = maxHpIdx >= 0 ? (Number(r[maxHpIdx]) || 3000) : 3000;
      const hp = hpIdx >= 0 && r[hpIdx] !== "" ? Number(r[hpIdx]) : maxHp;
      if (!playersMap[key]) {
        playersMap[key] = {
          empId: empId,
          name: String(r[3] || "").trim() || empId,
          plant: String(r[4] || "").trim(),
          hp: isNaN(hp) ? maxHp : hp,
          maxHp: maxHp
        };
      }
    }

    const sSheet = getOrCreateSheet_("BossArenaScores", [
      "time", "room", "empId", "fullName", "department", "score", "timeSec", "taps", "tps", "weapon", "createdAt"
    ]);
    const sRows = sSheet.getDataRange().getValues();
    const best = {};
    const roomUpper = room.toUpperCase();
    for (let i = 1; i < sRows.length; i++) {
      const r = sRows[i];
      if (String(r[1] || "").trim().toUpperCase() !== roomUpper) continue;
      const empId = String(r[2] || "").trim();
      const fullName = String(r[3] || "").trim();
      const key = (empId || fullName).toUpperCase();
      if (!key) continue;
      const timeSec = parseFloat(r[6]) || 0;
      const score = Number(r[5]) || 0;
      const item = {
        empId: empId || fullName,
        name: fullName || empId,
        plant: String(r[4] || "").trim(),
        score: score,
        timeSec: timeSec,
        taps: Number(r[7]) || 0,
        tps: Number(r[8]) || 0,
        weapon: String(r[9] || "").trim()
      };
      if (!playersMap[key]) {
        playersMap[key] = { empId: item.empId, name: item.name, plant: item.plant };
      }
      const prev = best[key];
      const isBetter = !prev ||
        (item.score > prev.score) ||
        (item.score === prev.score && item.timeSec > 0 && (prev.timeSec <= 0 || item.timeSec < prev.timeSec));
      if (isBetter) best[key] = item;
    }

    const list = Object.values(best).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.timeSec > 0 && b.timeSec > 0) return a.timeSec - b.timeSec;
      return b.taps - a.taps;
    });
    return jsonOut_({ room: room, status: roomStatus, players: Object.values(playersMap), rows: list });
  }

  // Kaizen: โหลดรายการจาก KaizenIdeas / KaizenLikes
  if (type === "kaizen") {
    const peopleMap = collectData_().people;
    const mapVoters = (set) => !set ? [] : Array.from(set).map(v => {
      const id = String(v || "").trim();
      const isDev = /^d[a-z0-9]{12,}$/i.test(id);
      return { emp: isDev ? "" : id, name: isDev ? "ผู้เยี่ยมชม" : ((peopleMap[id] && peopleMap[id].fullName) || "") };
    });
    const ideasSheet = getOrCreateSheet_("KaizenIdeas", [
      "id", "time", "name", "employeeId", "plant", "title", "problem", "idea", "result",
      "problemImg", "ideaImg", "avatar", "frame", "pattern", "pcolor", "stickers", "status", "createdAt"
    ]);
    const likesSheet = getOrCreateSheet_("KaizenLikes", ["id", "emp", "createdAt"]);
    const likeMap = buildLikeMap_(likesSheet);
    const rows = ideasSheet.getDataRange().getValues();
    const ideas = [];

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const id = String(r[0] || "");
      if (!id) continue;
      const voters = likeMap[id];
      let stickers = [];
      try { stickers = JSON.parse(r[15] || "[]"); } catch (err) { stickers = []; }
      ideas.push({
        id: id,
        time: r[1] instanceof Date ? Utilities.formatDate(r[1], "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss") : String(r[1] || ""),
        t: toMillis_(r[1]),
        name: String(r[2] || ""),
        employeeId: String(r[3] || ""),
        plant: String(r[4] || ""),
        title: String(r[5] || ""),
        problem: String(r[6] || ""),
        idea: String(r[7] || ""),
        result: String(r[8] || ""),
        problemImg: String(r[9] || ""),
        ideaImg: String(r[10] || ""),
        avatar: String(r[11] || "bear0"),
        frame: String(r[12] || "#FF8A2A"),
        pattern: String(r[13] || "none"),
        pcolor: String(r[14] || ""),
        stickers: stickers,
        status: String(r[16] || "Review"),
        likes: voters ? voters.size : 0,
        liked: emp && voters ? voters.has(String(emp)) : false,
        voters: mapVoters(voters)
      });
    }
    return jsonOut_({ ideas: ideas });
  }

  // Safety Go Green: โหลดรายการจาก Ideas / Likes
  const peopleMap = collectData_().people;
  const mapVoters = (set) => !set ? [] : Array.from(set).map(v => {
    const id = String(v || "").trim();
    const isDev = /^d[a-z0-9]{12,}$/i.test(id);
    return { emp: isDev ? "" : id, name: isDev ? "ผู้เยี่ยมชม" : ((peopleMap[id] && peopleMap[id].fullName) || "") };
  });
  const ideasSheet = getOrCreateSheet_("Ideas", [
    "id", "text", "name", "emp", "shape", "color", "center", "uid", "t", "createdAt", "plant"
  ]);
  const likesSheet = getOrCreateSheet_("Likes", ["id", "emp", "createdAt"]);
  const likeMap = buildLikeMap_(likesSheet);

  const ideaRows = ideasSheet.getDataRange().getValues();
  const plIdx = headerIndex_(ideaRows, "plant", -1);
  const ideas = [];
  for (let i = 1; i < ideaRows.length; i++) {
    const r = ideaRows[i];
    const id = String(r[0] || "");
    if (!id) continue;
    const voters = likeMap[id];
    ideas.push({
      id: id,
      text: String(r[1] || ""),
      name: String(r[2] || ""),
      emp: String(r[3] || ""),
      plant: plIdx >= 0 ? String(r[plIdx] || "") : "",
      shape: String(r[4] || "leaf"),
      color: String(r[5] || "#4FAE2A"),
      center: String(r[6] || ""),
      uid: String(r[7] || ""),
      t: Number(r[8]) || 0,
      likes: voters ? voters.size : 0,
      liked: emp && voters ? voters.has(String(emp)) : false,
      voters: mapVoters(voters)
    });
  }

  return jsonOut_({ ideas: ideas });
}

function toggleLike_(sheetName, id, emp, on) {
  const sheet = getOrCreateSheet_(sheetName, ["id", "emp", "createdAt"]);
  const rows = sheet.getDataRange().getValues();
  const targetId = String(id);
  const targetEmp = String(emp);
  let exists = false;

  for (let r = rows.length - 1; r >= 1; r--) {
    if (String(rows[r][0]) === targetId && String(rows[r][1]) === targetEmp) {
      if (on) {
        exists = true;
      } else {
        sheet.deleteRow(r + 1);
      }
    }
  }

  if (on && !exists) {
    sheet.appendRow([targetId, targetEmp, new Date()]);
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const data = JSON.parse(raw);

    // 0) Prize System: บันทึกสต๊อก / กำหนดรางวัล / ยืนยันแจกของ
    if (data.action === "prize_reset_stock") {
      const sheet = getOrCreateSheet_("PrizeStock", ["id", "name", "total", "remaining", "tier", "note", "updatedAt", "plant"]);
      if (sheet.getLastRow() > 1) {
        sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
      }
      const defaults = defaultPrizeStock_();
      sheet.getRange(2, 1, defaults.length, 8).setValues(defaults);
      return jsonOut_({ ok: true, count: defaults.length });
    }

    if (data.action === "prize_save_stock") {
      const sheet = getOrCreateSheet_("PrizeStock", ["id", "name", "total", "remaining", "tier", "note", "updatedAt", "plant"]);
      const plantCol = ensureCol_(sheet, "plant") + 1;
      const rows = sheet.getDataRange().getValues();
      const id = String(data.id || ("P" + Date.now())).trim();
      let rowIdx = -1;
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) === id) { rowIdx = i + 1; break; }
      }
      const plantVal = String(data.plant || "ALL").trim() || "ALL";
      const rowVals = [id, String(data.name || ""), Number(data.total) || 0, Number(data.remaining) || 0, String(data.tier || "complete6"), String(data.note || ""), new Date()];
      if (rowIdx > 0) {
        sheet.getRange(rowIdx, 1, 1, 7).setValues([rowVals]);
        sheet.getRange(rowIdx, plantCol).setValue(plantVal);
      } else {
        sheet.appendRow(rowVals);
        sheet.getRange(sheet.getLastRow(), plantCol).setValue(plantVal);
      }
      return jsonOut_({ ok: true, id: id });
    }

    if (data.action === "prize_assign") {
      const sheet = getOrCreateSheet_("PrizeAssign", ["id", "empId", "fullName", "prizeId", "prizeName", "reason", "note", "createdAt", "plant"]);
      const plantCol = ensureCol_(sheet, "plant") + 1;
      if (data.deleteId) {
        const rows = sheet.getDataRange().getValues();
        for (let i = 1; i < rows.length; i++) {
          if (String(rows[i][0]) === String(data.deleteId)) { sheet.deleteRow(i + 1); break; }
        }
        return jsonOut_({ ok: true });
      }
      const id = String(data.id || ("A" + Date.now()));
      sheet.appendRow([
        id,
        String(data.empId || "").trim().toUpperCase(),
        String(data.fullName || ""),
        String(data.prizeId || ""),
        String(data.prizeName || ""),
        String(data.reason || "กำหนดพิเศษ"),
        String(data.note || ""),
        new Date()
      ]);
      sheet.getRange(sheet.getLastRow(), plantCol).setValue(String(data.plant || "ALL").trim() || "ALL");
      return jsonOut_({ ok: true, id: id });
    }

    if (data.action === "prize_claim") {
      const empId = String(data.empId || "").trim().toUpperCase();
      const prizeId = String(data.prizeId || "").trim();
      const category = String(data.category || "base").trim();
      if (!empId || !prizeId) return jsonOut_({ ok: false, error: "missing_fields" });

      const logSheet = getOrCreateSheet_("PrizeLog", ["id", "empId", "fullName", "plant", "prizeId", "prizeName", "category", "reason", "givenAt"]);
      const logRows = logSheet.getDataRange().getValues();
      for (let i = 1; i < logRows.length; i++) {
        if (String(logRows[i][1] || "").trim().toUpperCase() === empId && String(logRows[i][6] || "").trim() === category) {
          return jsonOut_({ ok: false, error: "already_claimed" });
        }
      }

      const stockSheet = getOrCreateSheet_("PrizeStock", ["id", "name", "total", "remaining", "tier", "note", "updatedAt"]);
      const sRows = stockSheet.getDataRange().getValues();
      let foundRow = -1;
      let curRem = 0;
      let pName = String(data.prizeName || "");
      for (let i = 1; i < sRows.length; i++) {
        if (String(sRows[i][0]) === prizeId) {
          foundRow = i + 1;
          curRem = Number(sRows[i][3]) || 0;
          if (!pName) pName = String(sRows[i][1] || "");
          break;
        }
      }
      if (foundRow < 0 || curRem <= 0) return jsonOut_({ ok: false, error: "out_of_stock" });

      stockSheet.getRange(foundRow, 4).setValue(curRem - 1);
      stockSheet.getRange(foundRow, 7).setValue(new Date());
      const logId = "L" + Date.now();
      logSheet.appendRow([logId, empId, String(data.fullName || ""), String(data.plant || ""), prizeId, pName, category, String(data.reason || ""), new Date()]);
      return jsonOut_({ ok: true, id: logId, remaining: curRem - 1 });
    }

    if (data.action === "prize_claim_batch") {
      const empId = String(data.empId || "").trim().toUpperCase();
      const items = Array.isArray(data.items) ? data.items : [];
      if (!empId || !items.length) return jsonOut_({ ok: false, error: "missing_fields" });

      const stockSheet = getOrCreateSheet_("PrizeStock", ["id", "name", "total", "remaining", "tier", "note", "updatedAt", "plant"]);
      const sRows = stockSheet.getDataRange().getValues();
      const stockMap = {};
      for (let i = 1; i < sRows.length; i++) {
        const sid = String(sRows[i][0] || "");
        if (sid) stockMap[sid] = { row: i + 1, name: String(sRows[i][1] || ""), rem: Number(sRows[i][3]) || 0 };
      }

      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        const qty = Math.max(1, Number(it.qty) || 1);
        const sObj = stockMap[String(it.prizeId || "")];
        if (!sObj || sObj.rem < qty) {
          return jsonOut_({ ok: false, error: "out_of_stock", prizeId: it.prizeId });
        }
      }

      const logSheet = getOrCreateSheet_("PrizeLog", ["id", "empId", "fullName", "plant", "prizeId", "prizeName", "category", "reason", "givenAt"]);
      const now = new Date();
      const logRowsToAdd = [];
      let seq = 0;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        const pid = String(it.prizeId || "");
        const qty = Math.max(1, Number(it.qty) || 1);
        const sObj = stockMap[pid];
        sObj.rem -= qty;
        stockSheet.getRange(sObj.row, 4).setValue(sObj.rem);
        stockSheet.getRange(sObj.row, 7).setValue(now);
        for (let q = 0; q < qty; q++) {
          seq++;
          logRowsToAdd.push([
            "L" + Date.now() + "_" + seq,
            empId,
            String(data.fullName || ""),
            String(data.plant || ""),
            pid,
            sObj.name,
            "free:" + Date.now() + "_" + seq,
            String(data.reason || "แจกของรางวัล"),
            now
          ]);
        }
      }
      if (logRowsToAdd.length) {
        logSheet.getRange(logSheet.getLastRow() + 1, 1, logRowsToAdd.length, 9).setValues(logRowsToAdd);
      }
      return jsonOut_({ ok: true, count: logRowsToAdd.length });
    }

    if (data.action === "prize_unclaim" && data.logId) {
      const logSheet = getOrCreateSheet_("PrizeLog", ["id", "empId", "fullName", "plant", "prizeId", "prizeName", "category", "reason", "givenAt"]);
      const logRows = logSheet.getDataRange().getValues();
      let pId = "";
      for (let i = 1; i < logRows.length; i++) {
        if (String(logRows[i][0]) === String(data.logId)) {
          pId = String(logRows[i][4] || "");
          logSheet.deleteRow(i + 1);
          break;
        }
      }
      if (pId) {
        const stockSheet = getOrCreateSheet_("PrizeStock", ["id", "name", "total", "remaining", "tier", "note", "updatedAt"]);
        const sRows = stockSheet.getDataRange().getValues();
        for (let i = 1; i < sRows.length; i++) {
          if (String(sRows[i][0]) === pId) {
            stockSheet.getRange(i + 1, 4).setValue((Number(sRows[i][3]) || 0) + 1);
            stockSheet.getRange(i + 1, 7).setValue(new Date());
            break;
          }
        }
      }
      return jsonOut_({ ok: true });
    }

    // 1) Safety Kaizen: ส่งไอเดียใหม่
    if (data.action === "submit" && data.type === "kaizen" && data.idea) {
      const i = data.idea;
      const sheet = getOrCreateSheet_("KaizenIdeas", [
        "id", "time", "name", "employeeId", "plant", "title", "problem", "idea", "result",
        "problemImg", "ideaImg", "avatar", "frame", "pattern", "pcolor", "stickers", "status", "createdAt"
      ]);
      sheet.appendRow([
        String(i.id || ""),
        formatThaiTime_(i.time),
        String(i.name || ""),
        String(i.employeeId || ""),
        String(i.plant || ""),
        String(i.title || ""),
        String(i.problem || ""),
        String(i.idea || ""),
        String(i.result || ""),
        String(i.problemImg || ""),
        String(i.ideaImg || ""),
        String(i.avatar || "bear0"),
        String(i.frame || "#FF8A2A"),
        String(i.pattern || "none"),
        String(i.pcolor || ""),
        JSON.stringify(i.stickers || []),
        String(i.status || "Review"),
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    // 2) Safety Kaizen: โหวตไอเดีย
    if (data.action === "vote" && data.type === "kaizen" && data.id && data.emp) {
      toggleLike_("KaizenLikes", data.id, data.emp, !!data.on);
      return jsonOut_({ ok: true });
    }

    // 3) Safety Go Green: ส่งไอเดียใหม่
    if (data.action === "submit" && data.idea) {
      const i = data.idea;
      const sheet = getOrCreateSheet_("Ideas", [
        "id", "text", "name", "emp", "shape", "color", "center", "uid", "t", "createdAt", "plant"
      ]);
      appendExtra_(sheet, [
        String(i.id || ""),
        String(i.text || ""),
        String(i.name || ""),
        String(i.emp || ""),
        String(i.shape || "leaf"),
        String(i.color || "#4FAE2A"),
        String(i.center || ""),
        String(i.uid || ""),
        Number(i.t) || Date.now(),
        new Date()
      ], { plant: String(i.plant || "") });
      return jsonOut_({ ok: true });
    }

    // 4) Safety Go Green: กดถูกใจ / ยกเลิกถูกใจ
    if (data.action === "like" && data.id && data.emp) {
      toggleLike_("Likes", data.id, data.emp, !!data.on);
      return jsonOut_({ ok: true });
    }

    // 4.9) Beat The Boss Arena: ลงทะเบียนเข้าห้องแข่ง
    if (data.action === "arena_join") {
      const room = String(data.room || "").trim();
      const empId = String(data.emp_id || "").trim();
      const cap = Math.max(1, Number(data.cap) || 10);
      const maxHp = Number(data.max_hp) || 3000;
      if (!room || !empId) return jsonOut_({ ok: false, error: "missing room or emp_id" });
      const sheet = getOrCreateSheet_("BossArenaPlayers", ["time", "room", "empId", "fullName", "plant", "createdAt", "hp", "maxHp"]);
      const rows = sheet.getDataRange().getValues();
      const existing = new Set();
      let foundRow = -1;
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][1] || "").trim() === room) {
          const id = String(rows[i][2] || "").trim().toUpperCase();
          if (id) {
            existing.add(id);
            if (id === empId.toUpperCase()) foundRow = i + 1;
          }
        }
      }
      const key = empId.toUpperCase();
      if (foundRow > 0) {
        const hpCol = ensureCol_(sheet, "hp") + 1;
        const maxCol = ensureCol_(sheet, "maxHp") + 1;
        sheet.getRange(foundRow, hpCol).setValue(maxHp);
        sheet.getRange(foundRow, maxCol).setValue(maxHp);
      } else {
        if (existing.size >= cap) return jsonOut_({ ok: false, full: true, count: existing.size });
        appendExtra_(sheet, [
          formatThaiTime_(new Date().toISOString()),
          room,
          empId,
          String(data.full_name || ""),
          String(data.plant || ""),
          new Date()
        ], { hp: maxHp, maxHp: maxHp });
      }
      return jsonOut_({ ok: true, count: existing.size });
    }

    // 4.92) Beat The Boss Arena: ผู้จัดกดเริ่มเกมพร้อมกัน (หรือรีเซ็ตรอบ)
    if (data.action === "arena_start") {
      const room = String(data.room || "").trim();
      const status = String(data.status || "STARTED").trim();
      if (!room) return jsonOut_({ ok: false });
      const sheet = getOrCreateSheet_("BossArenaRooms", ["room", "status", "startedAt", "updatedAt"]);
      const rows = sheet.getDataRange().getValues();
      let foundRow = -1;
      for (let i = rows.length - 1; i >= 1; i--) {
        if (String(rows[i][0] || "").trim() === room) {
          foundRow = i + 1;
          break;
        }
      }
      const now = new Date();
      if (foundRow > 0) {
        sheet.getRange(foundRow, 2).setValue(status);
        if (status === "STARTED") sheet.getRange(foundRow, 3).setValue(now);
        sheet.getRange(foundRow, 4).setValue(now);
      } else {
        sheet.appendRow([room, status, status === "STARTED" ? now : "", now]);
      }
      return jsonOut_({ ok: true, status: status });
    }

    // 4.95) Beat The Boss Arena: อัปเดต HP สดระหว่างเล่น
    if (data.action === "arena_hp") {
      const room = String(data.room || "").trim();
      const empId = String(data.emp_id || "").trim().toUpperCase();
      if (!room || !empId) return jsonOut_({ ok: false });
      const sheet = getOrCreateSheet_("BossArenaPlayers", ["time", "room", "empId", "fullName", "plant", "createdAt", "hp", "maxHp"]);
      const rows = sheet.getDataRange().getValues();
      const hpCol = ensureCol_(sheet, "hp") + 1;
      const maxCol = ensureCol_(sheet, "maxHp") + 1;
      for (let i = rows.length - 1; i >= 1; i--) {
        if (String(rows[i][1] || "").trim() === room && String(rows[i][2] || "").trim().toUpperCase() === empId) {
          sheet.getRange(i + 1, hpCol).setValue(Math.max(0, Number(data.hp) || 0));
          if (data.max_hp) sheet.getRange(i + 1, maxCol).setValue(Number(data.max_hp));
          break;
        }
      }
      return jsonOut_({ ok: true });
    }

    // 5) Beat The Boss: บันทึกสถิติ (แยกห้อง Arena กับคะแนนปกติ)
    if (data.action === "submit" && data.type === "boss") {
      const room = String(data.room || "").trim();
      const form = data.form || {};
      if (room) {
        const roomUpper = room.toUpperCase();
        const empStr = String(data.emp_id || "").trim();
        const timeSecVal = Number(form.time_sec) || 0;
        const scoreVal = Number(data.score) || 0;
        const sheet = getOrCreateSheet_("BossArenaScores", [
          "time", "room", "empId", "fullName", "department", "score", "timeSec", "taps", "tps", "weapon", "createdAt"
        ]);
        sheet.appendRow([
          formatThaiTime_(new Date().toISOString()),
          roomUpper,
          empStr,
          String(data.full_name || ""),
          String(data.department || ""),
          scoreVal,
          timeSecVal,
          Number(form.taps) || 0,
          Number(form.tps) || 0,
          String(form.weapon || ""),
          new Date()
        ]);
        const pSheet = getOrCreateSheet_("BossArenaPlayers", ["time", "room", "empId", "fullName", "plant", "createdAt", "hp", "maxHp", "score", "timeSec"]);
        const pHpCol = ensureCol_(pSheet, "hp") + 1;
        const pScoreCol = ensureCol_(pSheet, "score") + 1;
        const pTimeCol = ensureCol_(pSheet, "timeSec") + 1;
        const pRows = pSheet.getDataRange().getValues();
        for (let i = 1; i < pRows.length; i++) {
          if (String(pRows[i][1] || "").trim().toUpperCase() === roomUpper && String(pRows[i][2] || "").trim().toUpperCase() === empStr.toUpperCase()) {
            pSheet.getRange(i + 1, pHpCol).setValue(0);
            pSheet.getRange(i + 1, pScoreCol).setValue(scoreVal);
            pSheet.getRange(i + 1, pTimeCol).setValue(timeSecVal);
          }
        }
        return jsonOut_({ ok: true });
      }
      const sheet = getOrCreateSheet_("BossRecords", [
        "time", "empId", "fullName", "department", "score", "timeSec", "taps", "tps", "weapon", "createdAt"
      ]);
      sheet.appendRow([
        formatThaiTime_(new Date().toISOString()),
        String(data.emp_id || ""),
        String(data.full_name || ""),
        String(data.department || ""),
        Number(data.score) || 0,
        String(form.time_sec || ""),
        Number(form.taps) || 0,
        Number(form.tps) || 0,
        String(form.weapon || ""),
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    // 5.5) Safety Quiz: บันทึกคะแนนฐานที่ 2
    if (data.action === "submit" && data.type === "quiz" && data.record) {
      const r = data.record;
      const sheet = getOrCreateSheet_("SafetyQuiz", ["time", "name", "score", "ok", "ms", "createdAt", "plant"]);
      appendExtra_(sheet, [
        formatThaiTime_(r.at),
        String(r.name || ""),
        Number(r.score) || 0,
        Number(r.ok) || 0,
        Number(r.ms) || 0,
        new Date()
      ], { plant: String(r.plant || ""), fullName: String(r.fullName || "") });
      return jsonOut_({ ok: true });
    }

    // 5.6) Safety Walk: บันทึกคะแนนฐานที่ 3
    if (data.action === "submit" && data.type === "walk") {
      const sheet = getOrCreateSheet_("SafetyWalk", ["time", "emp", "score", "found", "maxCombo", "wrongs", "createdAt", "plant"]);
      appendExtra_(sheet, [
        formatThaiTime_(new Date().toISOString()),
        String(data.emp || ""),
        Number(data.score) || 0,
        Number(data.found) || 0,
        Number(data.maxCombo) || 0,
        Number(data.wrongs) || 0,
        new Date()
      ], { plant: String(data.plant || ""), fullName: String(data.fullName || "") });
      return jsonOut_({ ok: true });
    }

    // 6) Safety Commitment: บันทึกคะแนน / คำมั่นสัญญาฐานที่ 1
    if (data.action === "commitment") {
      const sheet = getOrCreateSheet_("SafetyCommitment", [
        "time", "station", "emp", "name", "clips", "passed", "text", "picks", "createdAt", "plant", "score"
      ]);
      appendExtra_(sheet, [
        formatThaiTime_(data.t),
        Number(data.station) || 1,
        String(data.emp || ""),
        String(data.name || ""),
        Number(data.clips) || 0,
        !!data.passed,
        String(data.text || ""),
        JSON.stringify(data.picks || []),
        new Date()
      ], {
        plant: String(data.plant || ""),
        score: Number(data.score) || 0
      });
      return jsonOut_({ ok: true });
    }

    if (data.action === "score") {
      const sheet = getOrCreateSheet_("SafetyCommitment", [
        "time", "station", "emp", "name", "score", "total", "passed", "clips", "createdAt", "plant"
      ]);
      appendExtra_(sheet, [
        formatThaiTime_(data.t),
        Number(data.station) || 1,
        String(data.emp || ""),
        String(data.name || ""),
        Number(data.score) || 0,
        Number(data.total) || 0,
        !!data.passed,
        Number(data.clips) || 0,
        new Date()
      ], { plant: String(data.plant || "") });
      return jsonOut_({ ok: true });
    }

    // 7) Safety Mind: กดหัวใจให้ลูกโป่งบนกำแพง
    if (data.type === "react" && data.id) {
      const rowNum = Number(data.id);
      const sheet = getOrCreateSheet_("SafetyMind", ["time", "employeeId", "mood", "thanksMessage", "createdAt", "plant", "hearts"]);
      if (rowNum >= 2 && rowNum <= sheet.getLastRow()) {
        const hCol = ensureCol_(sheet, "hearts") + 1;
        const cur = Number(sheet.getRange(rowNum, hCol).getValue()) || 0;
        sheet.getRange(rowNum, hCol).setValue(cur + 1);
      }
      return jsonOut_({ ok: true });
    }

    // 8) Safety Mind: ส่งความรู้สึกและคำขอบคุณ
    if (data.mood !== undefined) {
      const sheet = getOrCreateSheet_("SafetyMind", [
        "time", "employeeId", "mood", "thanksMessage", "createdAt", "plant"
      ]);
      appendExtra_(sheet, [
        formatThaiTime_(data.time),
        String(data.employeeId || ""),
        Number(data.mood) || 0,
        String(data.thanksMessage || ""),
        new Date()
      ], { plant: String(data.plant || ""), fullName: String(data.fullName || "") });
      return jsonOut_({ ok: true });
    }

    return jsonOut_({ ok: false, error: "Unknown payload" });
  } finally {
    lock.releaseLock();
  }
}
