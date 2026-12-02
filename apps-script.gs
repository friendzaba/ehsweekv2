/**
 * Google Apps Script สำหรับเก็บข้อมูล EHS Week 2026 ลง Google Sheets
 * รองรับทั้ง 3 กิจกรรมในไฟล์เดียว:
 * - green.html  -> แท็บ Ideas, Likes
 * - kaizen.html -> แท็บ KaizenIdeas, KaizenLikes
 * - mind.html   -> แท็บ SafetyMind
 *
 * วิธีอัปเดตเมื่อแก้โค้ดนี้:
 * 1. นำโค้ดนี้ไปวางทับใน Code.gs แล้วกด Save
 * 2. กด การทำให้ใช้งานได้ (Deploy) -> จัดการการทำให้ใช้งานได้ (Manage deployments)
 * 3. กดไอคอนรูปดินสอ (แก้ไข) -> ช่องเวอร์ชันเลือก "เวอร์ชันใหม่" (New version) -> กด "ทำให้ใช้งานได้" (Deploy)
 * (ใช้ URL /exec เดิมได้เลย ไม่ต้องเปลี่ยนในไฟล์ HTML)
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
    const voter = String(likeRows[i][1] || "");
    if (!id || !voter) continue;
    if (!likeMap[id]) likeMap[id] = new Set();
    likeMap[id].add(voter);
  }
  return likeMap;
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "list";
  const type = (e && e.parameter && e.parameter.type) || "green";
  const emp = (e && e.parameter && e.parameter.emp) || "";

  if (action !== "list") {
    return jsonOut_({ ok: true });
  }

  // Safety Quiz: โหลดตารางคะแนนสูงสุดของแต่ละคน
  if (type === "quiz") {
    const sheet = getOrCreateSheet_("SafetyQuiz", ["time", "name", "score", "ok", "ms", "createdAt"]);
    const rows = sheet.getDataRange().getValues();
    const best = {};
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const nm = String(r[1] || "").trim();
      if (!nm) continue;
      const item = { name: nm, score: Number(r[2]) || 0, ok: Number(r[3]) || 0, ms: Number(r[4]) || 0 };
      const prev = best[nm];
      if (!prev || item.score > prev.score || (item.score === prev.score && item.ms < prev.ms)) {
        best[nm] = item;
      }
    }
    const list = Object.values(best)
      .sort((a, b) => b.score - a.score || a.ms - b.ms)
      .slice(0, 30);
    return jsonOut_({ rows: list });
  }

  // Kaizen: โหลดรายการจาก KaizenIdeas / KaizenLikes
  if (type === "kaizen") {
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
        liked: emp && voters ? voters.has(String(emp)) : false
      });
    }
    return jsonOut_({ ideas: ideas });
  }

  // Safety Go Green: โหลดรายการจาก Ideas / Likes
  const ideasSheet = getOrCreateSheet_("Ideas", [
    "id", "text", "name", "emp", "shape", "color", "center", "uid", "t", "createdAt"
  ]);
  const likesSheet = getOrCreateSheet_("Likes", ["id", "emp", "createdAt"]);
  const likeMap = buildLikeMap_(likesSheet);

  const ideaRows = ideasSheet.getDataRange().getValues();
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
      shape: String(r[4] || "leaf"),
      color: String(r[5] || "#4FAE2A"),
      center: String(r[6] || ""),
      uid: String(r[7] || ""),
      t: Number(r[8]) || 0,
      likes: voters ? voters.size : 0,
      liked: emp && voters ? voters.has(String(emp)) : false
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
        "id", "text", "name", "emp", "shape", "color", "center", "uid", "t", "createdAt"
      ]);
      sheet.appendRow([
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
      ]);
      return jsonOut_({ ok: true });
    }

    // 4) Safety Go Green: กดถูกใจ / ยกเลิกถูกใจ
    if (data.action === "like" && data.id && data.emp) {
      toggleLike_("Likes", data.id, data.emp, !!data.on);
      return jsonOut_({ ok: true });
    }

    // 5) Beat The Boss: บันทึกสถิติ
    if (data.action === "submit" && data.type === "boss") {
      const sheet = getOrCreateSheet_("BossRecords", [
        "time", "empId", "fullName", "department", "score", "timeSec", "taps", "tps", "weapon", "createdAt"
      ]);
      const form = data.form || {};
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
      const sheet = getOrCreateSheet_("SafetyQuiz", ["time", "name", "score", "ok", "ms", "createdAt"]);
      sheet.appendRow([
        formatThaiTime_(r.at),
        String(r.name || ""),
        Number(r.score) || 0,
        Number(r.ok) || 0,
        Number(r.ms) || 0,
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    // 5.6) Safety Walk: บันทึกคะแนนฐานที่ 3
    if (data.action === "submit" && data.type === "walk") {
      const sheet = getOrCreateSheet_("SafetyWalk", ["time", "emp", "score", "found", "maxCombo", "wrongs", "createdAt"]);
      sheet.appendRow([
        formatThaiTime_(new Date().toISOString()),
        String(data.emp || ""),
        Number(data.score) || 0,
        Number(data.found) || 0,
        Number(data.maxCombo) || 0,
        Number(data.wrongs) || 0,
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    // 6) Safety Commitment: บันทึกคะแนน / คำมั่นสัญญาฐานที่ 1
    if (data.action === "commitment") {
      const sheet = getOrCreateSheet_("SafetyCommitment", [
        "time", "station", "emp", "name", "clips", "passed", "text", "picks", "createdAt"
      ]);
      sheet.appendRow([
        formatThaiTime_(data.t),
        Number(data.station) || 1,
        String(data.emp || ""),
        String(data.name || ""),
        Number(data.clips) || 0,
        !!data.passed,
        String(data.text || ""),
        JSON.stringify(data.picks || []),
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    if (data.action === "score") {
      const sheet = getOrCreateSheet_("SafetyCommitment", [
        "time", "station", "emp", "name", "score", "total", "passed", "clips", "createdAt"
      ]);
      sheet.appendRow([
        formatThaiTime_(data.t),
        Number(data.station) || 1,
        String(data.emp || ""),
        String(data.name || ""),
        Number(data.score) || 0,
        Number(data.total) || 0,
        !!data.passed,
        Number(data.clips) || 0,
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    // 7) Safety Mind: ส่งความรู้สึกและคำขอบคุณ
    if (data.mood !== undefined) {
      const sheet = getOrCreateSheet_("SafetyMind", [
        "time", "employeeId", "mood", "thanksMessage", "createdAt"
      ]);
      sheet.appendRow([
        formatThaiTime_(data.time),
        String(data.employeeId || ""),
        Number(data.mood) || 0,
        String(data.thanksMessage || ""),
        new Date()
      ]);
      return jsonOut_({ ok: true });
    }

    return jsonOut_({ ok: false, error: "Unknown payload" });
  } finally {
    lock.releaseLock();
  }
}
