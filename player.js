/**
 * Shared EHS Week 2026 Player Identity (ehs_emp + ehs_plant)
 * กรอกรหัสพนักงานและโรงงานแค่ฐานแรก แล้วแสดงเป็นป้ายชื่อในฐานถัดไป (กดเปลี่ยนได้)
 */
(function () {
  const K_EMP = "ehs_emp";
  const K_PLANT = "ehs_plant";
  const get = (k) => { try { return (localStorage.getItem(k) || "").trim(); } catch { return ""; } };
  const set = (k, v) => { try { localStorage.setItem(k, String(v || "").trim()); } catch {} };

  function save(emp, plant) {
    if (emp) set(K_EMP, emp);
    if (plant) set(K_PLANT, plant);
  }

  function bind(empEl, plantEl, wrapEl) {
    if (!empEl || !plantEl) return;
    const savedEmp = get(K_EMP);
    const savedPlant = get(K_PLANT);
    if (savedEmp && !empEl.value) empEl.value = savedEmp;
    if (savedPlant && !plantEl.value) {
      plantEl.value = savedPlant;
    }

    const sync = () => save(empEl.value, plantEl.value);
    empEl.addEventListener("change", sync);
    plantEl.addEventListener("change", sync);

    const targetWrap = wrapEl || empEl.parentElement;
    if (!targetWrap) return;

    const badge = document.createElement("div");
    badge.className = "ehs-player-badge";
    badge.style.cssText = "display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;background:#fff;border:2px solid #BBD7FA;color:#17325C;border-radius:99px;padding:7px 14px;margin:8px auto;font-size:.9rem;font-weight:700;box-shadow:0 3px 8px rgba(11,78,162,.1);max-width:100%";

    const txt = document.createElement("span");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "เปลี่ยน";
    btn.style.cssText = "border:0;background:#EAF4FF;color:#0B4EA2;border-radius:99px;padding:2px 10px;font-size:.78rem;font-weight:800;cursor:pointer";
    badge.append(txt, btn);

    const renderBadge = () => {
      const e = (empEl.value || "").trim();
      const p = (plantEl.value || "").trim();
      if (e && p) {
        txt.textContent = `👤 ${e} · 🏭 ${p}`;
        targetWrap.style.display = "none";
        badge.style.display = "flex";
      } else {
        targetWrap.style.display = "";
        badge.style.display = "none";
      }
    };

    btn.onclick = () => {
      targetWrap.style.display = "";
      badge.style.display = "none";
      empEl.focus();
    };

    targetWrap.parentNode.insertBefore(badge, targetWrap);
    renderBadge();
  }

  window.EHSPlayer = { get, set, save, bind };
})();
