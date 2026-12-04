/**
 * ==========================================================================
 * ระบบลงทะเบียนเข้างาน (Temple Event Registration System)
 * Frontend Application Logic & Google Sheets Integration
 * ==========================================================================
 */

// Default Deployed Google Apps Script Web App URL
const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbzulX29bL9Eb6heQeduhilfjEZWw_n6Q93LzJIJDM19qwMDpXn8-HJ5gfZvEEK-h9gdsA/exec";

// Application State
const state = {
  gasUrl: localStorage.getItem("TEMPLE_GAS_URL") || DEFAULT_GAS_URL,
  monks: [],
  walkinMonks: [],
  laypeople: [],
  slips: [],
  currentSelectedMonk: null,
  currentInvitedMonkPhoto: "",
  currentSlipMonk: null,
  editingWalkinId: null,
  selectedWalkinProxyMonk: null,
  editingLayId: null,
  webcamStream: null,
  receiverPhotoBase64: "",
  activeReportTab: "monks",
  smartCardConnected: false,
  isAdminAuthenticated: false
};
window.state = state;

// Initialize Application
document.addEventListener("DOMContentLoaded", () => {
  initData();
  setupNavigation();
  SmartCardService.init();
  setupMonkWorkflow();
  setupLayWorkflow();
  setupSlipWorkflow();
  setupSettingsWorkflow();
  updateAllKpis();
  renderReportTable();
  clearRegistrationScreens();
  setupEntityPhotoFileInputs();

  // Set input field value
  const inputElem = document.getElementById("settingsGasUrl");
  if (inputElem) inputElem.value = state.gasUrl;

  // Check GAS Connection & Fetch live data
  if (state.gasUrl) {
    testGasConnection(true).then(connected => {
      if (connected) {
        fetchLiveDataFromSheet();
        initRealtimeSync();
      }
    });
  }
});

const ENTITY_PHOTO_CONFIG = {
  invited: {
    videoId: "invitedWebcamVideo",
    imgId: "infoMonkPhoto",
    emptyId: "infoMonkPhotoEmpty",
    canvasId: "invitedPhotoCanvas",
    btnStartId: "btnInvitedStartCamera",
    btnSnapId: "btnInvitedSnapPhoto",
    controlsId: "invitedCameraControls",
    fileInputId: "invitedPhotoFileInput",
    keepControlsVisible: true
  },
  walkin: {
    videoId: "walkinWebcamVideo",
    imgId: "walkinMonkPhoto",
    emptyId: "walkinPhotoEmpty",
    canvasId: "walkinPhotoCanvas",
    btnStartId: "btnWalkinStartCamera",
    btnSnapId: "btnWalkinSnapPhoto",
    controlsId: "walkinCameraControls",
    fileInputId: "walkinPhotoFileInput",
    keepControlsVisible: true
  },
  lay: {
    videoId: "layWebcamVideo",
    imgId: "layCardPhotoPreview",
    emptyId: "layPhotoEmpty",
    canvasId: "layPhotoCanvas",
    btnStartId: "btnLayStartCamera",
    btnSnapId: "btnLaySnapPhoto",
    controlsId: "layCameraControls",
    fileInputId: "layPhotoFileInput",
    keepControlsVisible: false
  }
};

function resizeImageDataUrl(rawDataUrl, maxWidth = 480) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = Math.min(img.width || maxWidth, maxWidth);
      const h = Math.round(((img.height || maxWidth) / (img.width || maxWidth)) * w);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function applyEntityPhoto(prefix, dataUrl, sourceLabel = "") {
  const cfg = ENTITY_PHOTO_CONFIG[prefix];
  if (!cfg) return;

  if (prefix === "invited") {
    state.currentInvitedMonkPhoto = dataUrl;
    if (state.currentSelectedMonk) {
      state.currentSelectedMonk.photo = dataUrl;
    }
    setPhotoPreview(cfg.imgId, cfg.emptyId, dataUrl, cfg.controlsId, cfg.keepControlsVisible);
  } else if (prefix === "walkin") {
    if (!state.pendingMonkCardData) state.pendingMonkCardData = {};
    state.pendingMonkCardData.photo = dataUrl;
    setPhotoPreview(cfg.imgId, cfg.emptyId, dataUrl, cfg.controlsId, cfg.keepControlsVisible);
  } else if (prefix === "lay") {
    state.currentLayPhoto = dataUrl;
    setPhotoPreview(cfg.imgId, cfg.emptyId, dataUrl, cfg.controlsId, cfg.keepControlsVisible);
    const badge = document.getElementById("layCardPhotoBadge");
    if (badge && sourceLabel) {
      badge.className = "status-badge registered";
      badge.textContent = sourceLabel;
    }
  }
}

function setupEntityPhotoFileInputs() {
  Object.entries(ENTITY_PHOTO_CONFIG).forEach(([prefix, cfg]) => {
    const input = document.getElementById(cfg.fileInputId);
    if (!input) return;
    input.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const resized = await resizeImageDataUrl(ev.target.result, 480);
        applyEntityPhoto(prefix, resized, "📁 เลือกรูปจากไฟล์");
        showToast("✓ นำเข้ารูปภาพเรียบร้อยแล้ว", "success");
      };
      reader.readAsDataURL(file);
      input.value = "";
    });
  });
}

function showResultPopup(title, subtitle, detailLines = []) {
  const modal = document.getElementById("registrationSuccessModal");
  const titleEl = document.getElementById("resultPopupTitle");
  const subEl = document.getElementById("resultPopupSubtitle");
  const detEl = document.getElementById("resultPopupDetails");
  if (!modal) return;

  if (titleEl) titleEl.textContent = title || "ลงทะเบียนสำเร็จแล้ว!";
  if (subEl) subEl.textContent = subtitle || "บันทึกข้อมูลเรียบร้อยแล้ว";
  if (detEl) {
    detEl.innerHTML = detailLines
      .filter(Boolean)
      .map(line => `<div>${line}</div>`)
      .join("");
  }
  modal.style.display = "flex";
  const closeBtn = document.getElementById("btnCloseResultPopup");
  if (closeBtn) setTimeout(() => closeBtn.focus(), 50);
}
window.showResultPopup = showResultPopup;

function closeResultPopup() {
  const modal = document.getElementById("registrationSuccessModal");
  if (modal) modal.style.display = "none";
}
window.closeResultPopup = closeResultPopup;

function extractDriveId(url) {
  const s = (url || "").toString().trim();
  if (!s) return "";
  const m1 = s.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (m1 && m1[1]) return m1[1];
  const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2 && m2[1]) return m2[1];
  return "";
}

function formatBangkokDateTime(val) {
  if (val === undefined || val === null) return "";
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return "";
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(val).replace(",", "");
  }
  const s = val.toString().trim();
  if (!s) return "";

  if (/^\d{1,2}\/\d{1,2}\/2[456]\d{2}/.test(s)) {
    return s;
  }

  let parsed = null;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(s)) {
    let iso = s.replace(" ", "T");
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(iso)) {
      iso += "+07:00";
    }
    parsed = new Date(iso);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    parsed = new Date(s + "T00:00:00+07:00");
  }

  if (parsed && !isNaN(parsed.getTime())) {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(parsed).replace(",", "");
  }
  return s;
}

function getNowBangkokString() {
  return formatBangkokDateTime(new Date());
}

function normalizeDriveImageUrl(url) {
  const s = (url || "").toString().trim();
  if (!s) return "";
  if (s.startsWith("data:image")) return s;
  const driveId = extractDriveId(s);
  if (driveId) {
    // ใช้ Google Drive Thumbnail API ขนาด 400px ซึ่งเสถียรและไม่ติด Rate Limit ง่ายเหมือนลิงก์เต็ม
    return `https://drive.google.com/thumbnail?id=${driveId}&sz=w400`;
  }
  return s;
}

function setPhotoPreview(imgId, emptyId, src, cameraControlsId = "", keepControlsVisible = false) {
  const imgEl = document.getElementById(imgId);
  const emptyEl = document.getElementById(emptyId);
  const controlsId = cameraControlsId || (imgId === "walkinMonkPhoto" ? "walkinCameraControls" : (imgId === "layCardPhotoPreview" ? "layCameraControls" : (imgId === "infoMonkPhoto" ? "invitedCameraControls" : "")));
  const controlsEl = controlsId ? document.getElementById(controlsId) : null;
  const keepCtrl = keepControlsVisible || imgId === "walkinMonkPhoto" || imgId === "infoMonkPhoto";

  const cleanSrc = (src || "").toString().trim();
  const hasPhoto = cleanSrc !== "" && !cleanSrc.includes("monk_avatar.jpg") && !cleanSrc.includes("receiver_avatar.jpg");
  if (imgEl) {
    if (hasPhoto) {
      let triedFallback = false;
      imgEl.onerror = () => {
        // Fallback 1: ถ้า thumbnail โหลดไม่ติด ลองสลับไปใช้ lh3.googleusercontent.com
        const driveId = extractDriveId(cleanSrc);
        if (!triedFallback && driveId) {
          triedFallback = true;
          imgEl.src = `https://lh3.googleusercontent.com/d/${driveId}=s400`;
          return;
        }
        imgEl.src = "";
        imgEl.style.display = "none";
        if (emptyEl) emptyEl.style.display = "block";
        if (controlsEl) controlsEl.style.display = "flex";
      };
      imgEl.src = cleanSrc;
      imgEl.style.display = "block";
    } else {
      imgEl.onerror = null;
      imgEl.src = "";
      imgEl.style.display = "none";
    }
  }
  if (emptyEl) emptyEl.style.display = hasPhoto ? "none" : "block";
  if (controlsEl) controlsEl.style.display = (hasPhoto && !keepCtrl) ? "none" : "flex";
}

const entityStreams = { invited: null, walkin: null, lay: null };

function stopEntityCamera(prefix) {
  const cfg = ENTITY_PHOTO_CONFIG[prefix];
  if (entityStreams[prefix]) {
    entityStreams[prefix].getTracks().forEach(t => t.stop());
    entityStreams[prefix] = null;
  }
  if (!cfg) return;
  const video = document.getElementById(cfg.videoId);
  const img = document.getElementById(cfg.imgId);
  const empty = document.getElementById(cfg.emptyId);
  const btnStart = document.getElementById(cfg.btnStartId);
  const btnSnap = document.getElementById(cfg.btnSnapId);
  if (video) video.style.display = "none";
  if (btnStart) btnStart.textContent = "📷 เปิดกล้อง";
  if (btnSnap) btnSnap.disabled = true;
  const hasImg = img && img.getAttribute("src");
  if (img) img.style.display = hasImg ? "block" : "none";
  if (empty) empty.style.display = hasImg ? "none" : "block";
}

async function toggleEntityCamera(prefix) {
  const cfg = ENTITY_PHOTO_CONFIG[prefix];
  if (!cfg) return;
  const video = document.getElementById(cfg.videoId);
  const img = document.getElementById(cfg.imgId);
  const empty = document.getElementById(cfg.emptyId);
  const btnStart = document.getElementById(cfg.btnStartId);
  const btnSnap = document.getElementById(cfg.btnSnapId);

  if (entityStreams[prefix]) {
    stopEntityCamera(prefix);
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    entityStreams[prefix] = stream;
    if (video) {
      video.srcObject = stream;
      video.style.display = "block";
    }
    if (img) img.style.display = "none";
    if (empty) empty.style.display = "none";
    if (btnStart) btnStart.textContent = "✖ ปิดกล้อง";
    if (btnSnap) btnSnap.disabled = false;
  } catch (err) {
    showToast("ไม่สามารถเปิดกล้องเว็บแคมได้ กรุณาอนุญาตสิทธิ์กล้องหรืออัปโหลดรูปภาพ", "warning");
  }
}
window.toggleEntityCamera = toggleEntityCamera;

function snapEntityPhoto(prefix) {
  const cfg = ENTITY_PHOTO_CONFIG[prefix];
  if (!cfg) return;
  const video = document.getElementById(cfg.videoId);
  const canvas = document.getElementById(cfg.canvasId);
  if (!video || !canvas) return;

  const w = Math.min(video.videoWidth || 480, 480);
  const h = Math.round(((video.videoHeight || 640) / (video.videoWidth || 480)) * w);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);

  stopEntityCamera(prefix);
  applyEntityPhoto(prefix, dataUrl, "📸 ถ่ายจากเว็บแคม");
  showToast("✓ ถ่ายรูปเรียบร้อยแล้ว!", "success");
}
window.snapEntityPhoto = snapEntityPhoto;

async function pullCardPhotoForEntity(prefix) {
  // 1. ลองอ่านสดจากเครื่องอ่านบัตร Smart Card พอร์ต 8084 ก่อน (หากเสียบบัตรอยู่จะได้รูปและเลขบัตรล่าสุด)
  try {
    const res = await fetch("http://localhost:8084/api/card", { method: "GET" });
    const raw = await res.json();
    if (raw && raw.status === "success" && (raw.photoBase64 || raw.photo)) {
      const cardPhoto = raw.photoBase64 || raw.photo;
      const cid = (raw.cid || "").toString().replace(/[-\s]/g, "");
      if (!state.pendingMonkCardData) state.pendingMonkCardData = {};
      state.pendingMonkCardData.photo = cardPhoto;
      if (cid) state.pendingMonkCardData.idCard = cid;
      if (SmartCardService.lastCardData) SmartCardService.lastCardData.photo = cardPhoto;

      applyEntityPhoto(prefix, cardPhoto, "🪪 ดึงรูปจากบัตรประชาชน");
      // เติมเลขบัตรให้อัตโนมัติด้วยหากยังว่าง
      if (prefix === "invited" && cid) {
        const idInput = document.getElementById("infoMonkIdCard");
        if (idInput && !idInput.value.trim()) idInput.value = cid;
      } else if (prefix === "walkin" && cid) {
        const wIdInput = document.getElementById("walkinIdCard");
        if (wIdInput && !wIdInput.value.trim()) wIdInput.value = cid;
      }
      showToast("✓ ดึงรูปถ่ายจากบัตรประชาชนสำเร็จ!", "success");
      return;
    }
  } catch (e) { }

  // 2. Fallback: ใช้รูปจากบัตรที่ระบบเพิ่งอ่านค้างไว้ในหน่วยความจำล่าสุด
  const cachedPhoto = (state.pendingMonkCardData && state.pendingMonkCardData.photo)
    || (SmartCardService.lastCardData && SmartCardService.lastCardData.photo)
    || "";
  if (cachedPhoto) {
    applyEntityPhoto(prefix, cachedPhoto, "🪪 ดึงรูปจากบัตรประชาชน");
    showToast("✓ นำรูปถ่ายจากบัตรประชาชนล่าสุดมาแสดงเรียบร้อย", "success");
    return;
  }

  showToast("⚠️ ยังไม่มีรูปจากบัตรประชาชน กรุณาเสียบบัตรที่เครื่องอ่านบัตรหรือกด 'อัปโหลดรูป / เปิดกล้อง' แทน", "warning");
}
window.pullCardPhotoForEntity = pullCardPhotoForEntity;

function extractThaiGivenName(fullName, explicitFirstName = "") {
  if (explicitFirstName && explicitFirstName.trim()) {
    return explicitFirstName.trim();
  }
  const clean = (fullName || "").replace(/#/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const noPrefix = clean
    .replace(/^(พระพรหม|พระราช|พระเทพ|พระธรรม|พระครู|พระมหา|พระอธิการ|พระปลัด|พระสมุห์|พระใบฎีกา|พระ|สามเณร|นาย|นางสาว|นาง|ด\.ช\.|ด\.ญ\.)\s*/i, "")
    .trim();
  const parts = noPrefix.split(" ").filter(Boolean);
  return parts[0] || "";
}

function clearRegistrationScreens() {
  // เคลียร์ข้อมูลหน้าลงทะเบียนและฟอร์มค้างทั้งหมด (ไม่กระทบข้อมูลบน Google Sheets)
  state.currentSelectedMonk = null;
  state.currentSlipMonk = null;
  state.editingWalkinId = null;
  state.editingLayId = null;
  state.pendingMonkCid = "";

  const idsToClear = [
    "monkIdCardInput", "monkFilterName", "monkFilterBranch", "monkFilterTemple",
    "infoMonkIdCard", "infoMonkPhone", "infoMonkHotel",
    "walkinIdCard", "walkinName", "walkinTemple", "walkinVassa", "walkinProvince", "walkinPhone",
    "layIdCard", "layName", "layBirthday", "layAddress", "layPhone", "layEmergencyPhone",
    "slipSearchMonk", "slipSearchBranch", "slipSearchTemple",
    "slipRecTemple", "slipRecMonkName", "slipRecAmount"
  ];
  idsToClear.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  if (typeof resetMonkWorkflow === "function") resetMonkWorkflow();
  if (typeof resetLayWorkflow === "function") resetLayWorkflow();
  if (typeof resetSlipWorkflow === "function") resetSlipWorkflow();
}
window.clearRegistrationScreens = clearRegistrationScreens;

/**
 * --------------------------------------------------------------------------
 * Data Initialization & Persistence
 * --------------------------------------------------------------------------
 */
function formatHotelWithSouvenir(hotel, souvenirType) {
  const h = (hotel || "").toString().trim();
  const s = (souvenirType || "").toString().trim();
  if (h && s) {
    if (h.endsWith(`/ ${s}`) || h.endsWith(`/${s}`)) return h;
    return `${h} / ${s}`;
  }
  if (!h && s) {
    return `- / ${s}`;
  }
  return h;
}

function parseHotelWithSouvenir(combinedInput, fallbackSouvenirType = "") {
  const raw = (combinedInput || "").toString().trim();
  if (!raw) {
    return { hotel: "", souvenirType: (fallbackSouvenirType || "").toString().trim() };
  }
  if (raw.includes("/")) {
    const parts = raw.split("/");
    const right = parts.pop().trim();
    const left = parts.join("/").trim();
    return {
      hotel: (left === "-" ? "" : left),
      souvenirType: right || (fallbackSouvenirType || "").toString().trim()
    };
  }
  return {
    hotel: (raw === "-" ? "" : raw),
    souvenirType: (fallbackSouvenirType || "").toString().trim()
  };
}

function buildProxyReceivedMap(walkins = []) {
  const map = new Map();
  (walkins || []).forEach(w => {
    const targetName = (w && w.proxyForName ? w.proxyForName.toString().trim() : "");
    if (targetName && !map.has(targetName)) {
      map.set(targetName, w);
    }
  });
  return map;
}

function findProxyWalkinForInvitedMonk(monk) {
  if (!monk) return { proxyName: "", walkinObj: null };
  const colCName = (monk.name || "").toString().trim();
  const monkId = (monk.id || "").toString().trim();

  // ตรวจสอบจาก state.walkinMonks ก่อน เพื่อให้เห็นข้อมูลล่าสุด (เช่น วัด/รหัส/เวลา) ทันที
  const matchedWalkin = (state.walkinMonks || []).find(w => {
    const pName = (w && w.proxyForName ? w.proxyForName.toString().trim() : "");
    const pId = (w && w.proxyForId ? w.proxyForId.toString().trim() : "");
    return (colCName && pName && pName === colCName) || (monkId && pId && pId === monkId);
  }) || null;

  const colQName = (monk.souvenirProxyBy || monk._colQ || "").toString().trim();
  const proxyName = (matchedWalkin && matchedWalkin.name) ? matchedWalkin.name.toString().trim() : colQName;
  return { proxyName, walkinObj: matchedWalkin };
}

function initData() {
  // Always prioritize clean data from monks_data.js (1 ธันวาคม 69) and merge registration statuses by monk name
  const initialList = window.INITIAL_MONKS_DATA || [];
  const savedMonks = localStorage.getItem("TEMPLE_MONKS_DATA");
  let savedByName = {};
  if (savedMonks) {
    try {
      const arr = JSON.parse(savedMonks);
      arr.forEach(sm => {
        const key = (sm && sm.name) ? sm.name.toString().trim() : "";
        if (key) savedByName[key] = sm;
      });
    } catch (e) { }
  }

  // Load walkin monks first so we can cross-check proxy souvenir status & Column Q
  const savedWalkin = localStorage.getItem("TEMPLE_WALKIN_DATA");
  state.walkinMonks = savedWalkin ? JSON.parse(savedWalkin) : [];
  const proxyByTargetMap = buildProxyReceivedMap(state.walkinMonks);

  state.monks = initialList.map(im => {
    const nameKey = (im.name || "").toString().trim();
    const saved = nameKey ? savedByName[nameKey] : null;
    const matchedProxy = nameKey ? proxyByTargetMap.get(nameKey) : null;
    const proxyReceiverName = (matchedProxy && matchedProxy.name)
      ? matchedProxy.name.toString().trim()
      : (saved && saved.souvenirProxyBy ? saved.souvenirProxyBy.toString().trim() : "");
    const realPhoto = (im.photo && !im.photo.includes("monk_avatar.jpg")) ? im.photo : "";
    const colKValue = (im.slipRight || im._colK || im["สิทธิ์รับใบปวารณา"] || (im.allowSlip ? "มีสิทธิ์" : "") || "").toString().trim();
    const colIValue = (im.phone && im.phone !== "-") ? im.phone.toString().trim() : "";
    const colJValue = (im.hotel && im.hotel !== "#N/A" && im.hotel !== "0") ? im.hotel.toString().trim() : "";
    const souvType = (im.souvenirType || "").toString().trim();

    if (saved) {
      const isReg = saved.status === "ลงทะเบียนแล้ว";
      const souvStatus = (isReg || saved.souvenirStatus === "รับของชำร่วยแล้ว" || proxyReceiverName !== "")
        ? "รับของชำร่วยแล้ว"
        : "ยังไม่ได้รับ";
      const savedPhoto = (saved.photo && !saved.photo.includes("monk_avatar.jpg")) ? saved.photo : "";
      return {
        ...im,
        photo: savedPhoto || realPhoto,
        idCard: (saved.idCard && !saved.idCard.startsWith("1-0000-00000-")) ? saved.idCard : (im.idCard || ""),
        hotel: (isReg && saved.hotel !== undefined && saved.hotel !== null && saved.hotel !== "") ? saved.hotel : colJValue,
        souvenirType: souvType || saved.souvenirType || "",
        souvenirStatus: souvStatus,
        souvenirProxyBy: proxyReceiverName,
        slipRight: colKValue,
        allowSlip: colKValue.includes("มีสิทธิ์"),
        phone: (isReg && saved.phone !== undefined && saved.phone !== null && saved.phone !== "" && saved.phone !== "-") ? saved.phone : colIValue,
        status: isReg ? "ลงทะเบียนแล้ว" : "ยังไม่ลงทะเบียน",
        slipStatus: saved.slipStatus || "ยังไม่ได้รับ",
        registeredAt: isReg ? (saved.registeredAt || null) : null,
        amount: saved.amount || 0
      };
    }

    const souvStatusInit = proxyReceiverName !== "" ? "รับของชำร่วยแล้ว" : (im.souvenirStatus || "ยังไม่ได้รับ");
    return {
      ...im,
      photo: realPhoto,
      idCard: im.idCard || "",
      hotel: colJValue,
      souvenirType: souvType,
      souvenirStatus: souvStatusInit,
      souvenirProxyBy: proxyReceiverName,
      slipRight: colKValue,
      allowSlip: colKValue.includes("มีสิทธิ์"),
      phone: colIValue,
      amount: 0
    };
  });
  saveLocal("TEMPLE_MONKS_DATA", state.monks);

  // Load laypeople (เคลียร์ข้อมูลตัวอย่างออกจากระบบตามคำสั่งผู้ใช้)
  const savedLay = localStorage.getItem("TEMPLE_LAY_DATA");
  let rawLay = savedLay ? JSON.parse(savedLay) : [];
  const sampleNames = ["นายสมชาย ใจดี", "นางสาวศิริพร บุญรักษา", "นายวิเชียร สุขสมบูรณ์", "นายทดสอบ ใจศรัทธา", "ผู้ทดสอบ เสียบบัตรประชาชน"];
  state.laypeople = (rawLay || []).filter(l => l && !sampleNames.includes(l.name) && !l.id?.startsWith("LP999"));
  saveLocal("TEMPLE_LAY_DATA", state.laypeople);

  // Load slips
  const savedSlips = localStorage.getItem("TEMPLE_SLIPS_DATA");
  state.slips = savedSlips ? JSON.parse(savedSlips) : [];

  // Populate monk quick selector dropdown
  populateMonkQuickSelect();
  // Populate datalist of temples
  populateTempleDatalist();
}

function saveLocal(key, data) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.error("LocalStorage write error:", e);
  }
}

/**
 * --------------------------------------------------------------------------
 * Smart Card Reader Service & Hardware Diagnostics
 * --------------------------------------------------------------------------
 */
const SmartCardService = {
  ws: null,
  isConnected: false,
  agentUrl: "ws://localhost:8084",
  lastCardInserted: false,
  lastReadAt: 0,
  isReadingCard: false,

  init() {
    this.connect();
    this.startAutoPoll();
    this.setupListeners();
  },

  startAutoPoll() {
    setInterval(() => {
      fetch("http://localhost:8084/api/status", { method: "GET" })
        .then(res => res.json())
        .then(st => {
          if (st && st.agentOnline) {
            if (!this.isConnected) {
              this.isConnected = true;
              state.smartCardConnected = true;
              this.updateUI("connected", "เครื่องอ่านบัตร: เชื่อมต่อแล้ว (พร้อมอ่านบัตร)");
            }
            const inserted = !!st.cardInserted;
            if (inserted && !this.lastCardInserted && !this.isReadingCard && (Date.now() - this.lastReadAt > 1500)) {
              this.isReadingCard = true;
              fetch("http://localhost:8084/api/card", { method: "GET" })
                .then(r => r.json())
                .then(card => {
                  if (card && card.status === "success" && card.cid) {
                    this.lastReadAt = Date.now();
                    this.handleCardMessage(card);
                  }
                })
                .catch(() => { })
                .finally(() => {
                  this.isReadingCard = false;
                });
            }
            this.lastCardInserted = inserted;
          }
        })
        .catch(() => {
          this.lastCardInserted = false;
        });
    }, 800);
  },

  connect() {
    try {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      this.ws = new WebSocket(this.agentUrl);
      this.ws.onopen = () => {
        this.isConnected = true;
        state.smartCardConnected = true;
        this.updateUI("connected", "เครื่องอ่านบัตร: เชื่อมต่อแล้ว (พร้อมอ่านบัตร)");
        showToast("✓ เชื่อมต่อบริการเครื่องอ่านบัตรประชาชน (Smart Card Agent) สำเร็จ", "success");
      };
      this.ws.onmessage = (event) => {
        try {
          const raw = JSON.parse(event.data);
          if (raw && (raw.cid || (raw.data && raw.data.cid))) {
            if (Date.now() - this.lastReadAt < 1500) return;
            this.lastReadAt = Date.now();
            this.lastCardInserted = true;
          }
          this.handleCardMessage(raw);
        } catch (e) {
          console.log("Card message:", event.data);
        }
      };
      this.ws.onclose = () => {
        this.isConnected = false;
        state.smartCardConnected = false;
        if (window.location.protocol === "https:") {
          this.updateUI("https-notice", "เครื่องอ่านบัตร: โหมดออนไลน์ (คลิกดูวิธีเชื่อมต่อ)");
        } else {
          this.updateUI("disconnected", "เครื่องอ่านบัตร: ออฟไลน์ / โหมดป้อนเลขบัตร");
        }
        setTimeout(() => this.connect(), 4000);
      };
      this.ws.onerror = () => {
        this.isConnected = false;
        state.smartCardConnected = false;
        if (window.location.protocol === "https:") {
          this.updateUI("https-notice", "เครื่องอ่านบัตร: โหมดออนไลน์ (คลิกดูวิธีเชื่อมต่อ)");
        } else {
          this.updateUI("disconnected", "เครื่องอ่านบัตร: ออฟไลน์ / โหมดป้อนเลขบัตร");
        }
      };
    } catch (e) {
      this.isConnected = false;
      state.smartCardConnected = false;
      if (window.location.protocol === "https:") {
        this.updateUI("https-notice", "เครื่องอ่านบัตร: โหมดออนไลน์ (คลิกดูวิธีเชื่อมต่อ)");
      } else {
        this.updateUI("disconnected", "เครื่องอ่านบัตร: ออฟไลน์ / โหมดป้อนเลขบัตร");
      }
    }
  },

  updateUI(status, text) {
    const pill = document.getElementById("smartCardStatusPill");
    const pillText = document.getElementById("cardStatusPillText");
    const dot = document.getElementById("cardStatusDot");
    const textMonk = document.getElementById("cardReaderTextMonk");
    const textLay = document.getElementById("cardReaderTextLay");

    if (pill) {
      if (status === "connected") {
        pill.className = "smartcard-status-pill connected";
      } else if (status === "https-notice") {
        pill.className = "smartcard-status-pill https-notice";
      } else {
        pill.className = "smartcard-status-pill";
      }
    }
    if (pillText) pillText.textContent = text;
    if (dot) {
      if (status === "connected") {
        dot.style.background = "#10b981";
      } else if (status === "https-notice") {
        dot.style.background = "#f59e0b";
      } else {
        dot.style.background = "#94a3b8";
      }
    }
    if (textMonk) {
      textMonk.textContent = status === "connected"
        ? "🟢 เครื่องอ่านออนไลน์ (พร้อมเสียบบัตร)"
        : (status === "https-notice" ? "🟡 โหมดออนไลน์ (คลิกดูวิธีเชื่อมต่อ)" : "⚪ โหมดป้อนเลขบัตร / รอเสียบบัตร");
    }
    if (textLay) {
      textLay.textContent = status === "connected"
        ? "🟢 เครื่องอ่านออนไลน์ (พร้อมอ่านบัตร)"
        : (status === "https-notice" ? "🟡 โหมดออนไลน์ (คลิกดูวิธีเชื่อมต่อ)" : "⚪ โหมดป้อนข้อมูล / รอเสียบบัตร");
    }
  },

  setupListeners() {
    document.getElementById("smartCardStatusPill")?.addEventListener("click", () => {
      openCardReaderModal();
    });

    document.querySelectorAll(".btn-check-card-reader").forEach(btn => {
      btn.addEventListener("click", () => {
        openCardReaderModal();
      });
    });
  },

  handleCardMessage(raw) {
    const data = raw.data || raw;
    const cid = (data.cid || data.idCard || data.CitizenNo || data.id || "").toString().replace(/[-\s]/g, "");
    if (!cid || cid.length < 10) return;

    let fullname = "";
    if (data.nameTh || data.thaiName || data.fullname) {
      fullname = (data.nameTh || data.thaiName || data.fullname).replace(/#/g, " ").trim();
    } else if (data.title || data.firstName || data.lastName) {
      fullname = `${data.title || ""} ${data.firstName || ""} ${data.lastName || ""}`.replace(/\s+/g, " ").trim();
    }

    const givenName = extractThaiGivenName(fullname, data.firstName || data.given || "");

    let birthday = "";
    const rawDob = (data.dob || data.birthDate || data.birthday || "").toString();
    if (rawDob.length === 8 && !rawDob.includes("/")) {
      const y = rawDob.substring(0, 4);
      const m = rawDob.substring(4, 6);
      const d = rawDob.substring(6, 8);
      birthday = `${d}/${m}/${y}`;
    } else {
      birthday = rawDob;
    }

    let gender = "ชาย";
    if (data.gender === "2" || data.gender === 2 || data.gender === "หญิง" || (data.gender && data.gender.includes("F"))) {
      gender = "หญิง";
    }

    const address = (data.address || data.homeAddress || "").replace(/#/g, " ").trim();
    const photoBase64 = data.photoBase64 || data.photo || "";

    const cardObj = {
      idCard: cid,
      given: givenName,
      name: fullname,
      birthday: birthday,
      gender: gender,
      address: address,
      photo: photoBase64
    };
    this.lastCardData = cardObj;
    updateCardMappingTable(cardObj);

    const activeTab = document.querySelector(".nav-tab.active")?.getAttribute("data-tab");
    if (activeTab === "tab-monk") {
      state.pendingMonkCid = cid;
      state.pendingMonkCardData = cardObj;
      // ถ้าเสียบบัตรอยู่ ใช้เลขบัตรประชาชนหรือชื่อตัวเป็นตัวกรองในลิสต์ 1.1 & 1.2
      const input = document.getElementById("monkIdCardInput");
      if (input) input.value = givenName || cid;
      monkFilterState.cardOrName = cid;
      monkFilterState.cardGiven = givenName || "";
      renderMonkSelectTable();

      const matches = getFilteredMonksList();
      if (matches.length === 1) {
        if (matches[0]._isWalkin) {
          const walkin = state.walkinMonks.find(w => w.id === matches[0].id) || matches[0];
          if (cardObj.photo && !walkin.photo) walkin.photo = cardObj.photo;
          displayWalkinMonkForm(walkin.idCard || walkin.id, walkin, cardObj);
          showToast(`✓ พบข้อมูลพระนอกรายชื่อ: ${walkin.name} (${walkin.temple})`, "info");
        } else {
          const monk = state.monks.find(m => m.id === matches[0].id);
          if (monk) {
            if (!monk.idCard) monk.idCard = cid;
            if (!monk.photo && cardObj.photo) {
              monk.photo = cardObj.photo;
              state.currentInvitedMonkPhoto = cardObj.photo;
            }
            displayInvitedMonk(monk, true);
            showToast(`✓ พบบัตรตรงกับรายชื่อ: ${monk.name} (${monk.temple})`, "success");
          }
        }
      } else if (matches.length > 0) {
        showToast(`🔍 กรองรายชื่อจากบัตรได้ ${matches.length} รูป กรุณาคลิกเลือกจากลิสต์`, "info");
      } else {
        showToast(`ไม่พบในลิสต์ — กรุณากดปุ่ม '➕ เพิ่มพระนอกรายชื่อ' เพื่อลงทะเบียนจากบัตร`, "warning");
      }
    } else if (activeTab === "tab-lay") {
      onLayCardRead(cardObj);
    } else {
      showToast(`ตรวจพบบัตรประชาชน: ${fullname || cid}`, "info");
    }
  },

  readCurrentCard(targetTab = "tab-lay") {
    if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ action: "read", command: "read_card" }));
      showToast("กำลังส่งคำสั่งอ่านข้อมูลจากเครื่องอ่านบัตร...", "info");
      return;
    }

    fetch("http://localhost:8084/api/card", { method: "GET" })
      .then(res => res.json())
      .then(data => {
        this.handleCardMessage(data);
      })
      .catch(() => {
        openCardReaderModal();
      });
  }
};

window.SmartCardService = SmartCardService;

function openCardReaderModal() {
  const modal = document.getElementById("cardReaderModal");
  if (modal) modal.style.display = "flex";
  runCardReaderDiagnostics();
}
window.openCardReaderModal = openCardReaderModal;

function closeCardReaderModal() {
  const modal = document.getElementById("cardReaderModal");
  if (modal) modal.style.display = "none";
}
window.closeCardReaderModal = closeCardReaderModal;

function runCardReaderDiagnostics() {
  const agentBadge = document.getElementById("diagAgentBadge");
  const agentText = document.getElementById("diagAgentText");
  const hwBadge = document.getElementById("diagHardwareBadge");
  const hwText = document.getElementById("diagHardwareText");
  const slotBadge = document.getElementById("diagCardSlotBadge");
  const slotText = document.getElementById("diagCardSlotText");
  const noticeEl = document.getElementById("httpsMixedContentNotice");

  const isHttps = window.location.protocol === "https:";
  if (noticeEl) {
    noticeEl.style.display = isHttps ? "block" : "none";
  }

  if (agentBadge) {
    agentBadge.className = "status-badge pending";
    agentBadge.textContent = "กำลังตรวจสอบ...";
  }

  fetch("http://localhost:8084/api/status", { method: "GET" })
    .then(res => res.json())
    .then(st => {
      if (noticeEl) noticeEl.style.display = "none";
      if (agentBadge) {
        agentBadge.className = "status-badge registered";
        agentBadge.textContent = "ออนไลน์ (พอร์ต 8084)";
      }
      if (agentText) agentText.textContent = "Smart Card Bridge พอร์ต 8084 พร้อมทำงาน";

      if (st.readerDetected) {
        if (hwBadge) {
          hwBadge.className = "status-badge registered";
          hwBadge.textContent = "พบเครื่องอ่านบัตร";
        }
        if (hwText) hwText.textContent = `พบอุปกรณ์: ${st.readerName || (st.readers || []).join(", ")}`;
      } else {
        if (hwBadge) {
          hwBadge.className = "status-badge pending";
          hwBadge.textContent = "ไม่พบเครื่องอ่าน";
        }
        if (hwText) hwText.textContent = "ไม่พบเครื่องอ่านบัตร USB PC/SC กรุณาตรวจสอบสาย USB";
      }

      if (st.cardInserted) {
        if (slotBadge) {
          slotBadge.className = "status-badge registered";
          slotBadge.textContent = "เสียบบัตรแล้ว";
        }
        if (slotText) slotText.textContent = "ตรวจพบบัตรประชาชนในช่องเสียบ — กด 'อ่านข้อมูลจากบัตรที่เสียบอยู่' เพื่อตรวจสอบฟิลด์";
      } else {
        if (slotBadge) {
          slotBadge.className = "status-badge available";
          slotBadge.textContent = "รอเสียบบัตร";
        }
        if (slotText) slotText.textContent = "ยังไม่ได้เสียบบัตรประชาชนในช่องอ่านบัตร";
      }
    })
    .catch(() => {
      if (noticeEl && isHttps) {
        noticeEl.style.display = "block";
      }
      if (agentBadge) {
        agentBadge.className = "status-badge pending";
        agentBadge.textContent = "ยังไม่พบ Agent (พอร์ต 8084)";
      }
      if (agentText) {
        agentText.textContent = isHttps
          ? "ไม่พบบริการอ่านบัตรในเครื่อง: ต้องเปิดโปรแกรม TempleRegister.exe ในเครื่องนี้ทิ้งไว้ด้วย (สังเกตไอคอนวัดมุมขวาล่างใกล้ๆ นาฬิกา) หรือปลดล็อก Insecure content"
          : "ไม่พบบริการ Smart Card Bridge (พอร์ต 8084) - กรุณาเปิดโปรแกรม TempleRegister.exe หรือ start_server.bat";
      }
      if (hwBadge) {
        hwBadge.className = "status-badge available";
        hwBadge.textContent = isHttps ? "รอเชื่อมต่อ Agent / WebHID" : "รอเชื่อมต่อ Agent";
      }
      if (hwText) {
        hwText.textContent = isHttps
          ? "สามารถเปิด TempleRegister.exe ในเครื่อง หรือคลิก 'เชื่อมต่ออุปกรณ์ WebHID โดยตรง'"
          : "ไม่สามารถตรวจสอบฮาร์ดแวร์ได้จนกว่าบริการพอร์ต 8084 จะออนไลน์";
      }
    });
}
window.runCardReaderDiagnostics = runCardReaderDiagnostics;

// ==========================================================================
// Global Hardware Scanner / Keyboard Wedge Card Reader Listener (Works on HTTPS)
// ==========================================================================
let scannerBuffer = "";
let lastKeyTime = 0;

document.addEventListener("keydown", (e) => {
  const isInput = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
  const now = Date.now();
  const timeDiff = now - lastKeyTime;
  lastKeyTime = now;

  if (e.key === "Enter") {
    const cleaned = scannerBuffer.replace(/[-\s]/g, "");
    if (cleaned.length === 13 && /^\d{13}$/.test(cleaned)) {
      e.preventDefault();
      handleScannedCitizenId(cleaned);
    }
    scannerBuffer = "";
    return;
  }

  if (e.key && e.key.length === 1 && /\d/.test(e.key)) {
    if (timeDiff > 250) {
      scannerBuffer = e.key;
    } else {
      scannerBuffer += e.key;
    }
    if (scannerBuffer.length === 13 && !isInput) {
      setTimeout(() => {
        if (scannerBuffer.length === 13) {
          handleScannedCitizenId(scannerBuffer);
          scannerBuffer = "";
        }
      }, 80);
    }
  } else if (timeDiff > 250) {
    scannerBuffer = "";
  }
});

function handleScannedCitizenId(cid) {
  showToast(`✓ ตรวจพบเลขบัตรประชาชน 13 หลักจากเครื่องสแกน: ${cid}`, "success");
  const activeTab = document.querySelector(".nav-tab.active")?.getAttribute("data-tab");
  if (activeTab === "tab-monk") {
    const input = document.getElementById("monkIdCardInput");
    if (input) input.value = cid;
    triggerMonkScan(cid, { idCard: cid });
  } else if (activeTab === "tab-lay") {
    const input = document.getElementById("layIdCardManual");
    if (input) input.value = cid;
    checkAndPopulateLayperson(cid);
  }
}
window.handleScannedCitizenId = handleScannedCitizenId;

async function pairWebHidReader() {
  if (!navigator.hid) {
    showToast("เบราว์เซอร์นี้ไม่รองรับ WebHID (แนะนำให้ใช้ Google Chrome หรือ Microsoft Edge)", "warning");
    return;
  }
  try {
    const devices = await navigator.hid.requestDevice({ filters: [] });
    if (devices && devices.length > 0) {
      const dev = devices[0];
      await dev.open();
      showToast(`✓ เชื่อมต่ออุปกรณ์ ${dev.productName || "HID"} ผ่านเบราว์เซอร์สำเร็จ`, "success");
      const badge = document.getElementById("diagHardwareBadge");
      if (badge) {
        badge.className = "status-badge registered";
        badge.textContent = "เชื่อมต่อ WebHID";
      }
      const hwText = document.getElementById("diagHardwareText");
      if (hwText) hwText.textContent = `เชื่อมต่อกับ ${dev.productName || "USB HID"}`;
    }
  } catch (err) {
    console.warn("WebHID pairing:", err);
  }
}
window.pairWebHidReader = pairWebHidReader;

function updateCardMappingTable(cardObj) {
  const setCell = (valId, statusId, val) => {
    const vEl = document.getElementById(valId);
    const sEl = document.getElementById(statusId);
    const hasVal = val && val.toString().trim() !== "";
    if (vEl) vEl.textContent = hasVal ? val : "-";
    if (sEl) {
      sEl.innerHTML = hasVal
        ? `<span class="status-badge registered" style="font-size:0.72rem;">✓ พร้อมกรอกลงฟิลด์</span>`
        : `<span class="status-badge pending" style="font-size:0.72rem;">⚠ ไม่มีข้อมูล</span>`;
    }
  };
  setCell("mapValCid", "mapStatusCid", cardObj.idCard);
  setCell("mapValGiven", "mapStatusGiven", cardObj.given || extractThaiGivenName(cardObj.name));
  setCell("mapValFullname", "mapStatusFullname", cardObj.name);
  setCell("mapValDob", "mapStatusDob", cardObj.birthday);
  setCell("mapValGender", "mapStatusGender", cardObj.gender);
  setCell("mapValAddress", "mapStatusAddress", cardObj.address);
  setCell("mapValPhoto", "mapStatusPhoto", cardObj.photo ? "รูปถ่าย JPEG จากชิปบัตร" : "");
}
window.updateCardMappingTable = updateCardMappingTable;

function testRealCardReadAndInspect() {
  showToast("กำลังอ่านข้อมูลจากบัตรประชาชนในเครื่องอ่าน...", "info");
  fetch("http://localhost:8084/api/card", { method: "GET" })
    .then(res => res.json())
    .then(data => {
      if (data.status === "error" || !data.cid) {
        showToast(`⚠️ ${data.message || "ไม่สามารถอ่านบัตรได้ กรุณาตรวจสอบว่าเสียบบัตรประชาชนแล้ว"}`, "warning");
        runCardReaderDiagnostics();
        return;
      }
      SmartCardService.handleCardMessage(data);
      runCardReaderDiagnostics();
      showToast(`✓ อ่านบัตรสำเร็จ: ${data.fullname || data.cid} (ตรวจสอบฟิลด์ในตารางได้เลย)`, "success");
    })
    .catch(() => {
      showToast("❌ ไม่สามารถเชื่อมต่อ Smart Card Bridge (พอร์ต 8084) ได้", "error");
      runCardReaderDiagnostics();
    });
}
window.testRealCardReadAndInspect = testRealCardReadAndInspect;

function testCardReadAction() {
  const input = document.getElementById("manualCardTestInput");
  const val = input ? input.value.trim() : "";
  if (!val) {
    showToast("กรุณากรอกเลขบัตร 13 หลักเพื่อทดสอบ", "warning");
    return;
  }

  closeCardReaderModal();

  const activeTab = document.querySelector(".nav-tab.active")?.getAttribute("data-tab");
  if (activeTab === "tab-monk") {
    const monkInput = document.getElementById("monkIdCardInput");
    if (monkInput) monkInput.value = val;
    triggerMonkScan(val, { idCard: val });
  } else if (activeTab === "tab-lay") {
    onLayCardRead({
      idCard: val,
      name: "ผู้มาติดต่อ (ทดสอบเสียบบัตร)",
      birthday: "15/08/2530",
      gender: "ชาย",
      address: "123 หมู่ 1 ต.ในเมือง อ.วารินชำราบ จ.อุบลราชธานี"
    });
  } else {
    showToast(`ทดสอบส่งเลขบัตร: ${val}`, "info");
  }
}
window.testCardReadAction = testCardReadAction;

/**
 * --------------------------------------------------------------------------
 * Navigation & Tab Switching
 * --------------------------------------------------------------------------
 */
function setupNavigation() {
  const tabs = document.querySelectorAll(".nav-tab");
  tabs.forEach(tab => {
    tab.addEventListener("click", () => {
      const targetId = tab.getAttribute("data-tab");
      switchTab(targetId);
    });
  });

  // Clicking the status pill navigates to settings (if admin)
  document.getElementById("gsheetStatusPill")?.addEventListener("click", () => {
    switchTab("tab-settings");
  });
}

function openAdminLoginModal() {
  if (state.isAdminAuthenticated) {
    switchTab("tab-settings");
    return;
  }
  const modal = document.getElementById("adminLoginModal");
  const errEl = document.getElementById("adminLoginError");
  const pwdEl = document.getElementById("adminPasswordInput");
  if (errEl) errEl.style.display = "none";
  if (pwdEl) pwdEl.value = "";
  if (modal) modal.style.display = "flex";
  if (pwdEl) setTimeout(() => pwdEl.focus(), 50);
}
window.openAdminLoginModal = openAdminLoginModal;

function closeAdminLoginModal() {
  const modal = document.getElementById("adminLoginModal");
  if (modal) modal.style.display = "none";
}
window.closeAdminLoginModal = closeAdminLoginModal;

function submitAdminLogin() {
  const pwdEl = document.getElementById("adminPasswordInput");
  const errEl = document.getElementById("adminLoginError");
  const pwd = pwdEl ? pwdEl.value : "";

  if (pwd === "admin1234") {
    state.isAdminAuthenticated = true;
    closeAdminLoginModal();
    const navSettings = document.getElementById("navTabSettings");
    if (navSettings) navSettings.style.display = "flex";
    const adminText = document.getElementById("adminAccessText");
    if (adminText) adminText.textContent = "Admin (เปิดใช้งาน)";
    switchTab("tab-settings");
    showToast("✓ เข้าสู่โหมดผู้ดูแลระบบ (Admin) สำเร็จ", "success");
  } else {
    if (errEl) errEl.style.display = "block";
    if (pwdEl) {
      pwdEl.value = "";
      pwdEl.focus();
    }
  }
}
window.submitAdminLogin = submitAdminLogin;

function logoutAdminMode() {
  state.isAdminAuthenticated = false;
  const navSettings = document.getElementById("navTabSettings");
  if (navSettings) navSettings.style.display = "none";
  const adminText = document.getElementById("adminAccessText");
  if (adminText) adminText.textContent = "ตั้งค่าระบบ (Admin)";
  switchTab("tab-monk");
  showToast("🔒 ออกจากโหมด Admin แล้ว", "info");
}
window.logoutAdminMode = logoutAdminMode;

function switchTab(tabId) {
  if (tabId === "tab-settings" && !state.isAdminAuthenticated) {
    openAdminLoginModal();
    return;
  }
  // Update nav tabs
  document.querySelectorAll(".nav-tab").forEach(t => {
    t.classList.toggle("active", t.getAttribute("data-tab") === tabId);
  });

  // Update panes
  document.querySelectorAll(".tab-pane").forEach(p => {
    p.classList.toggle("active", p.id === tabId);
  });

  // Refresh table when viewing report or auto-fill layperson card if inserted
  if (tabId === "tab-report") {
    renderReportTable();
  } else if (tabId === "tab-slip") {
    renderSlipMonksTable();
  } else if (tabId === "tab-lay") {
    const layCardEl = document.getElementById("layIdCard");
    if (SmartCardService.lastCardInserted && (!layCardEl || !layCardEl.value.trim())) {
      if (SmartCardService.lastCardData) {
        onLayCardRead(SmartCardService.lastCardData);
      } else {
        SmartCardService.readCurrentCard("tab-lay");
      }
    }
  }
}

/**
 * --------------------------------------------------------------------------
 * FLOW 1: ลงทะเบียนพระสงฆ์ (Monk Registration Workflow)
 * --------------------------------------------------------------------------
 */
// Filter state for Tab 1
const monkFilterState = {
  name: "",
  branch: "",
  temple: "",
  cardOrName: "",
  cardGiven: ""
};

function renderMonkSelectTable(customList = null) {
  const tbody = document.getElementById("monksSelectTableBody");
  const countEl = document.getElementById("monkFilterCount");
  if (!tbody) return;

  const list = customList || getFilteredMonksList();
  const totalCount = state.monks.length + state.walkinMonks.length;
  if (countEl) countEl.textContent = `แสดง ${list.length} รูป (นิมนต์ ${state.monks.length} + นอกรายชื่อ ${state.walkinMonks.length} = ${totalCount})`;

  tbody.innerHTML = "";
  if (list.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="5" style="text-align: center; color: #94a3b8; padding: 1.5rem;">ไม่พบรายนามพระสงฆ์ที่ตรงกับคำค้นหา</td>`;
    tbody.appendChild(tr);
    return;
  }

  // Display top 100 matches for high performance
  list.slice(0, 100).forEach((m, idx) => {
    const tr = document.createElement("tr");
    const isWalkin = !!m._isWalkin;
    const isReg = isWalkin || m.status === "ลงทะเบียนแล้ว";
    const isSelected = (!isWalkin && state.currentSelectedMonk && state.currentSelectedMonk.id === m.id)
      || (isWalkin && state.editingWalkinId && state.editingWalkinId === m.id);
    if (isSelected) tr.className = "selected-row";

    const walkinBadge = isWalkin
      ? ` <span class="status-badge pending" style="font-size:0.68rem; padding:0.1rem 0.4rem;">นอกรายชื่อ</span>`
      : "";

    tr.style.cursor = "pointer";
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td style="font-weight: 600; color: #4e2e18;">${m.name || "-"}${walkinBadge}</td>
      <td>${m.temple || "-"}</td>
      <td>${m.branch || m.province || '-'}</td>
      <td><span class="status-badge ${isReg ? 'registered' : 'available'}">${isReg ? 'ลงแล้ว' : 'ยังไม่ลง'}</span></td>
    `;

    tr.addEventListener("click", () => {
      // Highlight row
      const allRows = tbody.querySelectorAll("tr");
      allRows.forEach(r => r.classList.remove("selected-row"));
      tr.classList.add("selected-row");

      // ถ้าคลิกในลิสต์ เท่ากับเคลียร์ชื่อ/เลขในช่องเสียบบัตรประชาชน 1.1 ตามคำสั่งผู้ใช้
      const topCardInput = document.getElementById("monkIdCardInput");
      if (topCardInput) topCardInput.value = "";
      const cardInd = document.getElementById("cardStatusIndicator");
      if (cardInd) cardInd.style.display = "none";

      // ซ่อนป้าย notice ต่างๆ
      const heldNotice = document.getElementById("monkCardHeldNotice");
      if (heldNotice) heldNotice.style.display = "none";

      if (isWalkin) {
        displayWalkinMonkForm(m.idCard || m.id, m, state.pendingMonkCardData || null);
      } else {
        // แสดงข้อมูลพระที่เลือกในแบบฟอร์ม 1.3 (เพื่อเพิ่มหรือแก้ไขเลขบัตรประชาชนลงฐานข้อมูลได้)
        displayInvitedMonk(m, false);
      }
    });

    tbody.appendChild(tr);
  });
}

function getFilteredMonksList() {
  const fName = (monkFilterState.name || "").toLowerCase().trim();
  const fBranch = (monkFilterState.branch || "").toLowerCase().trim();
  const fTemple = (monkFilterState.temple || "").toLowerCase().trim();
  const fCardOrName = (monkFilterState.cardOrName || "").toLowerCase().trim();
  const fCardClean = fCardOrName.replace(/[-\s]/g, "");
  const fCardGiven = (monkFilterState.cardGiven || "").toLowerCase().trim();

  const filterFn = (m) => {
    const mName = (m.name || "").toLowerCase();
    const mBranch = (m.branch || m.province || "").toLowerCase();
    const mTemple = (m.temple || "").toLowerCase();
    const mCard = (m.idCard || "").toString().replace(/[-\s]/g, "").toLowerCase();

    const matchName = !fName || mName.includes(fName);
    const matchBranch = !fBranch || mBranch.includes(fBranch);
    const matchTemple = !fTemple || mTemple.includes(fTemple);
    const matchCardOrName = !fCardOrName
      || (mCard && fCardClean && mCard === fCardClean)
      || mName.includes(fCardOrName)
      || (fCardGiven && mName.includes(fCardGiven));

    return matchName && matchBranch && matchTemple && matchCardOrName;
  };

  const walkins = (state.walkinMonks || []).filter(filterFn).map(w => ({ ...w, _isWalkin: true }));
  const invited = (state.monks || []).filter(filterFn).map(m => ({ ...m, _isWalkin: false }));
  return [...walkins, ...invited];
}

// Backward compatibility for existing calls
function populateMonkQuickSelect() {
  renderMonkSelectTable();
}

function populateTempleDatalist() {
  const datalist = document.getElementById("templeList");
  if (!datalist) return;
  datalist.innerHTML = "";
  const uniqueTemples = [...new Set(state.monks.map(m => m.temple).filter(Boolean))].sort();
  uniqueTemples.forEach(temple => {
    const opt = document.createElement("option");
    opt.value = temple;
    datalist.appendChild(opt);
  });
}

function setupMonkWorkflow() {
  const btnScan = document.getElementById("btnMonkScan");
  const inputCard = document.getElementById("monkIdCardInput");

  if (btnScan && inputCard) {
    btnScan.addEventListener("click", () => {
      const val = inputCard.value.trim();
      if (!val) {
        showToast("กรุณาเสียบบัตรประชาชน หรือพิมพ์เลขบัตร/ชื่อพระ", "warning");
        return;
      }
      monkFilterState.cardOrName = val;
      monkFilterState.cardGiven = "";
      renderMonkSelectTable();
      const matches = getFilteredMonksList();
      if (matches.length === 0) {
        showToast("ไม่พบในลิสต์ — กรุณากดปุ่ม '➕ เพิ่มพระนอกรายชื่อ' เพื่อลงทะเบียน", "warning");
      }
    });

    inputCard.addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        btnScan.click();
      }
    });

    inputCard.addEventListener("input", (e) => {
      const val = e.target.value.trim();
      monkFilterState.cardOrName = val;
      monkFilterState.cardGiven = "";
      renderMonkSelectTable();
      const cardInd = document.getElementById("cardStatusIndicator");
      if (cardInd) {
        if (val.length >= 2) {
          cardInd.style.display = "block";
          cardInd.style.color = "#4e2e18";
          cardInd.innerHTML = `🔍 <strong>ตัวกรอง 1.1:</strong> "${val}"`;
        } else {
          cardInd.style.display = "none";
        }
      }
    });
  }

  // 1.2 Filters (เหมือน 3.1)
  const inputFName = document.getElementById("monkFilterName");
  const inputFBranch = document.getElementById("monkFilterBranch");
  const inputFTemple = document.getElementById("monkFilterTemple");
  const btnFilterSearch = document.getElementById("btnMonkFilterSearch");
  const btnFilterClear = document.getElementById("btnMonkFilterClear");

  function applyFilters() {
    monkFilterState.name = inputFName?.value || "";
    monkFilterState.branch = inputFBranch?.value || "";
    monkFilterState.temple = inputFTemple?.value || "";
    renderMonkSelectTable();
  }

  if (inputFName) inputFName.addEventListener("input", applyFilters);
  if (inputFBranch) inputFBranch.addEventListener("input", applyFilters);
  if (inputFTemple) inputFTemple.addEventListener("input", applyFilters);

  if (btnFilterSearch) {
    btnFilterSearch.addEventListener("click", applyFilters);
  }

  if (btnFilterClear) {
    btnFilterClear.addEventListener("click", () => {
      if (inputFName) inputFName.value = "";
      if (inputFBranch) inputFBranch.value = "";
      if (inputFTemple) inputFTemple.value = "";
      monkFilterState.name = "";
      monkFilterState.branch = "";
      monkFilterState.temple = "";
      renderMonkSelectTable();
    });
  }

  // Confirm Registration Button (1.3)
  const btnConfirmReg = document.getElementById("btnConfirmMonkRegistration");
  if (btnConfirmReg) {
    btnConfirmReg.addEventListener("click", () => {
      if (!state.currentSelectedMonk) return;
      confirmMonkRegistration(state.currentSelectedMonk);
    });
  }

  // Save Walkin Monk Button (1.4)
  const btnSaveWalkin = document.getElementById("btnSaveWalkinMonk");
  if (btnSaveWalkin) {
    btnSaveWalkin.addEventListener("click", () => {
      saveWalkinMonk();
    });
  }

  // Walkin Proxy Checkbox & Live Search (รับแทนพระที่นิมนต์ Column C ที่ยังไม่ได้รับของชำร่วย)
  setupWalkinProxyControls();

  // Live validation on Walkin Citizen ID input (Primary Key: ตัวเลข 13 หลักเท่านั้น)
  const inputWalkinId = document.getElementById("walkinIdCard");
  if (inputWalkinId) {
    inputWalkinId.addEventListener("input", () => {
      const digitsOnly = inputWalkinId.value.replace(/\D/g, "").slice(0, 13);
      if (inputWalkinId.value !== digitsOnly) inputWalkinId.value = digitsOnly;
      const val = digitsOnly;
      const cleanVal = val;
      if (cleanVal.length === 13) {
        // เช็คกับพระสงฆ์ที่นิมนต์
        const monkInvited = state.monks.find(m => (m.idCard || "").replace(/[-\s]/g, "") === cleanVal);
        if (monkInvited) {
          showToast(`⚠️ เลขบัตรประชาชนนี้อยู่ในรายนาม 'พระสงฆ์ที่นิมนต์' แล้ว: ${monkInvited.name}`, "warning");
          displayInvitedMonk(monkInvited, true);
          return;
        }

        // เช็คกับพระนอกรายชื่อเดิม
        const existing = state.walkinMonks.find(w => (w.idCard || "").replace(/[-\s]/g, "") === cleanVal);
        if (existing) {
          state.editingWalkinId = existing.id;
          displayWalkinMonkForm(val);
          showToast(`✓ พบข้อมูลเดิมในระบบ: ${existing.name} วัด ${existing.temple} (สถานะ: อัปเดตข้อมูล)`, "info");
        } else {
          state.editingWalkinId = null;
          const badgeStatus = document.getElementById("walkinIdStatusBadge");
          if (badgeStatus) {
            badgeStatus.style.display = "inline-block";
            badgeStatus.style.background = "#ecfdf5";
            badgeStatus.style.color = "#065f46";
            badgeStatus.textContent = "✓ เลขบัตรใหม่ (ยังไม่เคยลงทะเบียน)";
          }
          const btnSave = document.getElementById("btnSaveWalkinMonk");
          if (btnSave) {
            btnSave.textContent = "💾 บันทึกและลงทะเบียน";
            btnSave.style.background = "";
          }
        }
      }
    });
  }

  // Initial render of table
  renderMonkSelectTable();
}

/**
 * ตรวจสอบเลขประจำตัวประชาชนในทุกคอลัมน์ของทุกแท็บชีต
 * 1. พระสงฆ์ที่นิมนต์
 * 2. ลงทะเบียนพระนอกรายชื่อ
 * 3. ลงทะเบียนญาติโยม
 * 4. รับใบปวารณา
 */
function checkCitizenIdAcrossAllTabs(rawIdCard) {
  if (!rawIdCard) return null;
  const cleanId = rawIdCard.toString().replace(/[-\s]/g, "").trim().toLowerCase();
  if (cleanId.length < 5) return null;

  // 1. ตรวจในชีต "พระสงฆ์ที่นิมนต์" (ทุกฟิลด์/ทุกคอลัมน์)
  for (const m of state.monks) {
    for (const key of Object.keys(m)) {
      const val = (m[key] || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
      if (val && (val === cleanId || (cleanId.length >= 10 && val.includes(cleanId)))) {
        return {
          found: true,
          sheetType: "monks",
          sheetName: "พระสงฆ์ที่นิมนต์",
          matchedField: key,
          entity: m,
          name: m.name,
          temple: m.temple,
          status: m.status,
          registeredAt: m.registeredAt
        };
      }
    }
  }

  // 2. ตรวจในชีต "ลงทะเบียนพระนอกรายชื่อ" (ทุกฟิลด์/ทุกคอลัมน์)
  for (const w of state.walkinMonks) {
    for (const key of Object.keys(w)) {
      const val = (w[key] || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
      if (val && (val === cleanId || (cleanId.length >= 10 && val.includes(cleanId)))) {
        return {
          found: true,
          sheetType: "walkin",
          sheetName: "ลงทะเบียนพระนอกรายชื่อ",
          matchedField: key,
          entity: w,
          name: w.name,
          temple: w.temple,
          status: w.status,
          registeredAt: w.registeredAt
        };
      }
    }
  }

  // 3. ตรวจในชีต "ลงทะเบียนญาติโยม" (ทุกฟิลด์/ทุกคอลัมน์)
  for (const l of state.laypeople) {
    for (const key of Object.keys(l)) {
      const val = (l[key] || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
      if (val && (val === cleanId || (cleanId.length >= 10 && val.includes(cleanId)))) {
        return {
          found: true,
          sheetType: "lay",
          sheetName: "ลงทะเบียนญาติโยม",
          matchedField: key,
          entity: l,
          name: l.name,
          address: l.address,
          phone: l.phone,
          status: "ลงทะเบียนแล้ว",
          registeredAt: l.registeredAt
        };
      }
    }
  }

  // 4. ตรวจในชีต "รับใบปวารณา" (ทุกฟิลด์/ทุกคอลัมน์)
  for (const s of state.slips) {
    for (const key of Object.keys(s)) {
      const val = (s[key] || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
      if (val && (val === cleanId || (cleanId.length >= 10 && val.includes(cleanId)))) {
        return {
          found: true,
          sheetType: "slips",
          sheetName: "รับใบปวารณา",
          matchedField: key,
          entity: s,
          name: s.receiverName || s.monkName,
          temple: s.temple,
          status: s.status,
          registeredAt: s.receivedAt
        };
      }
    }
  }

  return { found: false, cleanId: cleanId };
}

function triggerMonkScan(searchTerm, cardData = null) {
  const rawTerm = (searchTerm || "").toString().trim();
  const cleanTerm = rawTerm.replace(/[-\s]/g, "").toLowerCase();
  if (!cleanTerm) return;

  const heldNotice = document.getElementById("monkCardHeldNotice");
  if (heldNotice) heldNotice.style.display = "none";

  // 1. ค้นหาในคอลัมน์ "ชื่อพระ" (LIKE '%คำค้น%') ทั้งพระนิมนต์และพระนอกรายชื่อ
  const isNumericCard = /^\d{10,13}$/.test(cleanTerm);
  const invitedMatches = state.monks.filter(m => {
    const mName = (m.name || "").toString().toLowerCase();
    const mId = (m.id || "").toString().trim().toLowerCase();
    const mCard = (m.idCard || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
    if (isNumericCard) {
      return (mCard && mCard === cleanTerm) || mId === cleanTerm;
    }
    return mName.includes(rawTerm.toLowerCase()) || mId === cleanTerm;
  }).map(m => ({ ...m, _isWalkin: false }));

  const walkinMatches = state.walkinMonks.filter(w => {
    const wName = (w.name || "").toString().toLowerCase();
    const wId = (w.id || "").toString().trim().toLowerCase();
    const wCard = (w.idCard || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
    if (isNumericCard) {
      return (wCard && wCard === cleanTerm) || wId === cleanTerm;
    }
    return wName.includes(rawTerm.toLowerCase()) || wId === cleanTerm;
  }).map(w => ({ ...w, _isWalkin: true }));

  const matches = [...walkinMatches, ...invitedMatches];

  if (matches.length === 1) {
    const found = matches[0];
    if (found._isWalkin) {
      monkFilterState.name = rawTerm;
      const filterEl = document.getElementById("monkFilterName");
      if (filterEl && !isNumericCard) filterEl.value = rawTerm;
      displayWalkinMonkForm(found.idCard || found.id, found);
      renderMonkSelectTable();
      showToast(`✓ พบในรายชื่อพระนอกรายชื่อ: ${found.name} (${found.temple})`, "info");
      return;
    }
    const monk = state.monks.find(m => m.id === found.id) || found;
    if (cardData && cardData.idCard && !monk.idCard) {
      monk.idCard = cardData.idCard;
    }
    monkFilterState.name = rawTerm;
    const filterEl = document.getElementById("monkFilterName");
    if (filterEl && !isNumericCard) filterEl.value = rawTerm;
    displayInvitedMonk(monk, true);
    renderMonkSelectTable();
    showToast(`✓ พบในรายนามพระนิมนต์: ${monk.name} (${monk.temple})`, "success");
    return;
  }

  if (matches.length > 1) {
    // พบหลายรายการ -> แสดงทั้งหมดในตาราง 1.2 พร้อมชื่อวัด เพื่อให้เจ้าหน้าที่ตรวจสอบและเลือก
    monkFilterState.name = rawTerm;
    const filterEl = document.getElementById("monkFilterName");
    if (filterEl) filterEl.value = rawTerm;
    renderMonkSelectTable();
    showToast(`พบรายชื่อที่ตรงกับ "${rawTerm}" จำนวน ${matches.length} รูป กรุณาเลือกจากตารางด้านซ้าย`, "info");
    return;
  }

  // 2. ไม่พบในรายนามพระนิมนต์ -> เปิดฟอร์มพระนอกรายชื่อ (1.4)
  state.currentSelectedMonk = null;
  const cidToUse = (cardData && cardData.idCard) ? cardData.idCard : (isNumericCard ? rawTerm : (state.pendingMonkCid || ""));

  const walkinExisting = cidToUse ? state.walkinMonks.find(w => {
    const wCard = (w.idCard || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
    return wCard && wCard === cidToUse.replace(/[-\s]/g, "").toLowerCase();
  }) : null;

  if (walkinExisting) {
    displayWalkinMonkForm(walkinExisting.idCard || cidToUse);
    showToast(`✓ ตรวจพบข้อมูลพระนอกรายชื่อเดิม: ${walkinExisting.name} วัด ${walkinExisting.temple} (สถานะ: อัปเดตข้อมูล)`, "info");
  } else {
    displayWalkinMonkForm(cidToUse);
    const walkinNameEl = document.getElementById("walkinName");
    if (walkinNameEl && !walkinNameEl.value) {
      walkinNameEl.value = (cardData && cardData.name) ? cardData.name : (!isNumericCard ? rawTerm : "");
    }
    showToast(`ℹ️ ไม่พบ "${rawTerm}" ในรายนามพระนิมนต์ -> เปิดแบบฟอร์มเพิ่มข้อมูลพระใหม่ (1.4)`, "info");
    if (walkinNameEl) walkinNameEl.focus();
  }
}
window.triggerMonkScan = triggerMonkScan;

function displayInvitedMonk(monk, fromHeldCard = false) {
  const isSameMonk = state.currentSelectedMonk && state.currentSelectedMonk.id === monk.id;
  if (!isSameMonk) {
    state.currentInvitedMonkPhoto = "";
    stopEntityCamera("invited");
  }
  state.currentSelectedMonk = monk;
  document.getElementById("monkDetailHeader").textContent = "1.3 ข้อมูลการลงทะเบียนพระสงฆ์";

  const statusBadge = document.getElementById("monkDetailSubheader");
  if (monk.status === "ลงทะเบียนแล้ว") {
    statusBadge.className = "status-badge registered";
    statusBadge.textContent = "• ลงทะเบียนแล้ว";
  } else {
    statusBadge.className = "status-badge available";
    statusBadge.textContent = "• พร้อมลงทะเบียน";
  }

  let activePhoto = state.currentInvitedMonkPhoto || (monk.photo || "").toString().trim();
  if (fromHeldCard && !activePhoto && state.pendingMonkCardData && state.pendingMonkCardData.photo) {
    activePhoto = state.pendingMonkCardData.photo;
    state.currentInvitedMonkPhoto = activePhoto;
  }
  const cleanActivePhoto = (activePhoto && !activePhoto.includes("monk_avatar.jpg"))
    ? normalizeDriveImageUrl(activePhoto)
    : "";
  setPhotoPreview("infoMonkPhoto", "infoMonkPhotoEmpty", cleanActivePhoto, "invitedCameraControls", true);

  document.getElementById("infoMonkName").textContent = monk.name || "-";
  document.getElementById("infoMonkTemple").textContent = monk.temple || "-";
  const provText = monk.province ? `${monk.province} (${monk.branch || '-'})` : (monk.branch || '-');
  document.getElementById("infoMonkProvince").textContent = provText;
  document.getElementById("infoMonkVassa").textContent = `${monk.vassa || 0} พรรษา`;

  // ที่พัก / ของที่ระลึก: แสดงรูปแบบ "ที่พัก / type ของชำร่วย"
  const hotelElem = document.getElementById("infoMonkHotel");
  const souvBadge = document.getElementById("infoMonkSouvenirBadge");
  const souvType = (monk.souvenirType || "").toString().trim();
  const combinedHotelSouv = formatHotelWithSouvenir(monk.hotel, souvType);
  if (hotelElem) {
    hotelElem.value = combinedHotelSouv;
  }
  if (souvBadge) {
    if (souvType) {
      souvBadge.style.display = "inline-block";
      souvBadge.textContent = `🎁 ของชำร่วย: ${souvType}`;
    } else {
      souvBadge.style.display = "none";
    }
  }

  // สิทธิ์รับใบปวารณา: แสดงตามข้อความในคอลัมน์ K (Fixed แก้ไขไม่ได้ ถ้าไม่มีข้อความใดในนั้นก็ว่างไว้)
  const slipElem = document.getElementById("infoMonkSlipRight");
  const slipVal = (monk.slipRight !== undefined && monk.slipRight !== null && monk.slipRight !== "")
    ? monk.slipRight.toString().trim()
    : (monk._colK || monk["สิทธิ์รับใบปวารณา"] || (monk.allowSlip ? "มีสิทธิ์" : "") || "").toString().trim();
  if (slipElem) {
    slipElem.textContent = slipVal || "-";
  }

  // เบอร์โทรศัพท์ติดต่อ: แสดงตามคอลัมน์ I (แก้ไขได้ ถ้าไม่มีข้อความใดในนั้นก็ว่างไว้)
  const phoneElem = document.getElementById("infoMonkPhone");
  const phoneVal = (monk.phone && monk.phone !== "-") ? monk.phone.toString().trim() : "";
  if (phoneElem) {
    phoneElem.value = phoneVal;
  }

  // 13-digit ID card field (ส่วนรายชื่อในลิสต์ จะเพิ่มฐานข้อมูลเลขประชาชน)
  const idCardInput = document.getElementById("infoMonkIdCard");
  const badgeSource = document.getElementById("infoCardSourceBadge");
  if (idCardInput) {
    idCardInput.value = monk.idCard || "";
    if (!monk.idCard) {
      idCardInput.placeholder = "กรอกเลขบัตร 13 หลัก เพื่อเพิ่มลงฐานข้อมูลพระสงฆ์";
    }
  }
  if (badgeSource) {
    if (monk.idCard) {
      badgeSource.style.display = "inline-block";
      badgeSource.textContent = "💳 บันทึกในฐานข้อมูลแล้ว";
      badgeSource.style.background = "#ecfdf5";
      badgeSource.style.color = "#065f46";
    } else {
      badgeSource.style.display = "inline-block";
      badgeSource.textContent = "✏️ ยังไม่มีเลขบัตร (กรอกเพื่อเพิ่มฐานข้อมูล)";
      badgeSource.style.background = "#fff7ed";
      badgeSource.style.color = "#c2410c";
    }
  }

  const statusElem = document.getElementById("infoMonkStatus");
  statusElem.className = monk.status === "ลงทะเบียนแล้ว" ? "status-badge registered" : "status-badge available";
  statusElem.textContent = monk.status === "ลงทะเบียนแล้ว" ? "✓ ลงทะเบียนเรียบร้อยแล้ว" : "• พร้อมยืนยันลงทะเบียน";

  const proxyInfo = findProxyWalkinForInvitedMonk(monk);
  const proxyName = proxyInfo.proxyName;
  const proxyWalkin = proxyInfo.walkinObj;

  const souvStatusElem = document.getElementById("infoMonkSouvenirStatus");
  const isSouvReceived = (monk.status === "ลงทะเบียนแล้ว" || monk.souvenirStatus === "รับของชำร่วยแล้ว" || proxyName !== "");
  if (souvStatusElem) {
    souvStatusElem.className = isSouvReceived ? "status-badge registered" : "status-badge available";
    souvStatusElem.textContent = isSouvReceived
      ? (proxyName ? "✓ รับของชำร่วยแล้ว (มีผู้รับแทน)" : "✓ รับของชำร่วยแล้ว")
      : "• ยังไม่ได้รับ";
  }

  const proxyBox = document.getElementById("infoMonkProxyBox");
  const proxyBadge = document.getElementById("infoMonkProxyBadge");
  const proxyDetail = document.getElementById("infoMonkProxyDetail");
  if (proxyBox && proxyBadge) {
    if (proxyName) {
      proxyBox.style.background = "#fffbeb";
      proxyBox.style.borderColor = "#f59e0b";
      proxyBadge.className = "status-badge pending";
      proxyBadge.style.background = "#fef3c7";
      proxyBadge.style.color = "#92400e";
      proxyBadge.textContent = `✓ รับแทนโดย: ${proxyName}`;
      if (proxyDetail) {
        const extraParts = [];
        if (proxyWalkin) {
          if (proxyWalkin.id) extraParts.push(`รหัส ${proxyWalkin.id}`);
          if (proxyWalkin.temple) extraParts.push(`วัด: ${proxyWalkin.temple}`);
          if (proxyWalkin.phone && proxyWalkin.phone !== "-") extraParts.push(`โทร: ${proxyWalkin.phone}`);
          if (proxyWalkin.registeredAt) extraParts.push(`เวลา: ${formatBangkokDateTime(proxyWalkin.registeredAt)}`);
        }
        const warnNote = monk.status !== "ลงทะเบียนแล้ว"
          ? " ⚠️ กรุณาตรวจสอบ: พระนอกรายชื่อมารับของชำร่วยแทนไปแล้ว (หากพระที่นิมนต์มาด้วยตนเอง ไม่ต้องแจกของชำร่วยซ้ำ)"
          : " (บันทึกข้อมูลผู้รับแทนจากคอลัมน์ Q เรียบร้อยแล้ว)";
        proxyDetail.style.display = "block";
        proxyDetail.textContent = (extraParts.length > 0 ? extraParts.join(" • ") + " — " : "") + warnNote;
      }
    } else if (monk.status === "ลงทะเบียนแล้ว") {
      proxyBox.style.background = "#f0fdf4";
      proxyBox.style.borderColor = "#bbf7d0";
      proxyBadge.className = "status-badge registered";
      proxyBadge.style.background = "";
      proxyBadge.style.color = "";
      proxyBadge.textContent = "ไม่มีผู้รับแทน (รับด้วยตนเองแล้ว)";
      if (proxyDetail) {
        proxyDetail.style.display = "none";
        proxyDetail.textContent = "";
      }
    } else {
      proxyBox.style.background = "#f8fafc";
      proxyBox.style.borderColor = "#e2e8f0";
      proxyBadge.className = "status-badge available";
      proxyBadge.style.background = "";
      proxyBadge.style.color = "";
      proxyBadge.textContent = "- ยังไม่มีผู้รับแทน";
      if (proxyDetail) {
        proxyDetail.style.display = "none";
        proxyDetail.textContent = "";
      }
    }
  }

  document.getElementById("infoMonkTime").textContent = formatBangkokDateTime(monk.registeredAt) || "ยังไม่ได้ลงทะเบียน";

  const btnConfirm = document.getElementById("btnConfirmMonkRegistration");
  if (monk.status === "ลงทะเบียนแล้ว") {
    btnConfirm.textContent = "✓ บันทึกแก้ไขข้อมูล (ที่พัก / เบอร์โทร / เลขบัตร)";
    btnConfirm.style.background = "#15803d";
  } else {
    btnConfirm.textContent = "✓ ยืนยันลงทะเบียนพระสงฆ์";
    btnConfirm.style.background = "";
  }

  document.getElementById("monkDetailPlaceholder").style.display = "none";
  document.getElementById("monkInvitedForm").style.display = "block";
  document.getElementById("monkWalkinForm").style.display = "none";
}

function confirmMonkRegistration(monk) {
  const now = getNowBangkokString();

  // Read latest value from infoMonkIdCard or monkIdCardInput
  const idCardInput = document.getElementById("infoMonkIdCard");
  const topCardInput = document.getElementById("monkIdCardInput");
  const newCard = (idCardInput && idCardInput.value.trim()) || (topCardInput && topCardInput.value.trim()) || (monk.idCard || "");
  const cleanNewCard = newCard.replace(/[-\s]/g, "").trim();

  // Read editable hotel/souvenir and phone inputs (slipRight is Fixed from Column K)
  const hotelInput = document.getElementById("infoMonkHotel");
  const phoneInput = document.getElementById("infoMonkPhone");

  const parsedHotel = hotelInput
    ? parseHotelWithSouvenir(hotelInput.value, monk.souvenirType)
    : { hotel: monk.hotel || "", souvenirType: monk.souvenirType || "" };
  const editedPhone = phoneInput ? phoneInput.value.trim() : (monk.phone || "");

  // ตรวจสอบความซ้ำซ้อนของเลขบัตรประชาชน (Primary Key ห้ามซ้ำกับพระรูปอื่น)
  if (cleanNewCard && cleanNewCard.length >= 10 && !cleanNewCard.includes("x")) {
    const duplicateMonk = state.monks.find(m => m.id !== monk.id && (m.idCard || "").replace(/[-\s]/g, "").trim() === cleanNewCard);
    if (duplicateMonk) {
      showToast(`⚠️ เลขบัตรประชาชนนี้ถูกใช้โดย ${duplicateMonk.name} วัด ${duplicateMonk.temple} อยู่แล้ว (เลขบัตรห้ามซ้ำ)`, "warning");
      return;
    }
    const duplicateWalkin = state.walkinMonks.find(w => (w.idCard || "").replace(/[-\s]/g, "").trim() === cleanNewCard);
    if (duplicateWalkin) {
      showToast(`⚠️ เลขบัตรประชาชนนี้เคยลงทะเบียนในชีต 'พระนอกรายชื่อ' แล้ว: ${duplicateWalkin.name}`, "warning");
      return;
    }
  }

  if (newCard) {
    monk.idCard = newCard;
  }
  monk.hotel = parsedHotel.hotel;
  monk.souvenirType = parsedHotel.souvenirType;
  monk.phone = editedPhone;
  if (state.currentInvitedMonkPhoto) {
    monk.photo = state.currentInvitedMonkPhoto;
  }

  monk.status = "ลงทะเบียนแล้ว";
  monk.souvenirStatus = "รับของชำร่วยแล้ว"; // Auto อัปเดตสถานะรับของชำร่วยเมื่อลงทะเบียน
  monk.registeredAt = now;

  saveLocal("TEMPLE_MONKS_DATA", state.monks);
  updateAllKpis();
  renderMonkSelectTable();
  renderSlipMonksTable();
  renderReportTable();

  const displayHotelSouv = formatHotelWithSouvenir(monk.hotel, monk.souvenirType) || "-";
  showToast(`บันทึกข้อมูล ${monk.name} สำเร็จ! (อัปเดตสถานะรับของชำร่วยแล้ว)`, "success");
  showResultPopup(
    "ลงทะเบียนพระสงฆ์สำเร็จ!",
    monk.name,
    [
      `<strong>วัด:</strong> ${monk.temple || "-"}`,
      `<strong>สาขา:</strong> ${monk.branch || "-"}`,
      `<strong>ที่พัก/ของที่ระลึก:</strong> ${displayHotelSouv}`,
      `<strong>สถานะของชำร่วย:</strong> ✓ รับของชำร่วยแล้ว`,
      `<strong>เวลาบันทึก:</strong> ${now}`
    ]
  );

  // Send to Google Sheets if connected
  if (state.gasUrl) {
    const invitedPhoto = (monk.photo || "").toString().trim();
    callGasApi({
      action: "register_monk",
      id: monk.id,
      idCard: monk.idCard,
      name: monk.name,
      temple: monk.temple,
      branch: monk.branch,
      vassa: monk.vassa,
      phone: monk.phone,
      hotel: monk.hotel,
      souvenirType: monk.souvenirType,
      souvenirStatus: "รับของชำร่วยแล้ว",
      slipRight: monk.slipRight,
      registeredAt: now,
      photoBase64: invitedPhoto.startsWith("data:image") ? invitedPhoto : ""
    }).then(res => {
      if (res && res.status === "success") {
        if (res.photoUrl) {
          monk.photo = normalizeDriveImageUrl(res.photoUrl);
          saveLocal("TEMPLE_MONKS_DATA", state.monks);
        }
        showToast("ซิงก์ข้อมูลขึ้น Google Sheet สำเร็จ", "success");
      }
    });
  }

  // เคลียร์หน้าจอให้ว่างพร้อมรับรายการถัดไป
  clearMonkSearchAndScreen();
}

function openWalkinFromCard() {
  const cardData = state.pendingMonkCardData || SmartCardService.lastCardData || null;
  if (cardData && cardData.idCard) {
    displayWalkinMonkForm(cardData.idCard, null, cardData);
    return;
  }

  // ลองดึงจากเครื่องอ่านบัตรพอร์ต 8084 เผื่อบัตรเสียบอยู่แล้ว
  fetch("http://localhost:8084/api/card", { method: "GET" })
    .then(res => res.json())
    .then(raw => {
      if (raw && raw.status === "success" && raw.cid) {
        const fullname = (raw.fullname || `${raw.title || ""} ${raw.firstName || ""} ${raw.lastName || ""}`).replace(/\s+/g, " ").trim();
        const obj = {
          idCard: raw.cid,
          name: fullname,
          photo: raw.photoBase64 || ""
        };
        state.pendingMonkCardData = obj;
        SmartCardService.lastCardData = obj;
        displayWalkinMonkForm(obj.idCard, null, obj);
      } else {
        const typed = document.getElementById("monkIdCardInput")?.value.trim() || "";
        displayWalkinMonkForm(typed, null, null);
      }
    })
    .catch(() => {
      const typed = document.getElementById("monkIdCardInput")?.value.trim() || "";
      displayWalkinMonkForm(typed, null, null);
    });
}
window.openWalkinFromCard = openWalkinFromCard;

function clearMonkSearchAndScreen() {
  ["monkIdCardInput", "monkFilterName", "monkFilterBranch", "monkFilterTemple"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  monkFilterState.name = "";
  monkFilterState.branch = "";
  monkFilterState.temple = "";
  monkFilterState.cardOrName = "";
  monkFilterState.cardGiven = "";
  state.pendingMonkCid = "";
  state.pendingMonkCardData = null;
  setPhotoPreview("walkinMonkPhoto", "walkinPhotoEmpty", "");
  const cardInd = document.getElementById("cardStatusIndicator");
  if (cardInd) cardInd.style.display = "none";
  resetMonkWorkflow();
  renderMonkSelectTable();
}

function displayWalkinMonkForm(searchCard, walkinObj = null, cardData = null) {
  state.currentSelectedMonk = null;
  const cleanSearch = (searchCard || "").toString().replace(/[-\s]/g, "").trim();

  // ตรวจสอบก่อนว่าเลขบัตรนี้เป็นพระที่ได้รับนิมนต์ในแท็บ 1.3 หรือไม่
  if (!walkinObj && cleanSearch && cleanSearch.length >= 10 && !cleanSearch.includes("x")) {
    const monkInvited = state.monks.find(m => {
      const mCard = (m.idCard || "").toString().replace(/[-\s]/g, "").trim();
      return mCard === cleanSearch;
    });
    if (monkInvited) {
      showToast(`⚠️ เลขบัตรประชาชนนี้อยู่ในรายนาม 'พระสงฆ์ที่นิมนต์' แล้ว: ${monkInvited.name}`, "warning");
      displayInvitedMonk(monkInvited, true);
      return;
    }
  }

  // ตรวจสอบว่าเคยลงทะเบียนในพระนอกรายชื่อแล้วหรือไม่
  let existing = walkinObj || null;
  if (!existing && cleanSearch && cleanSearch.length >= 10 && !cleanSearch.includes("x")) {
    existing = state.walkinMonks.find(w => {
      const wCard = (w.idCard || "").toString().replace(/[-\s]/g, "").trim();
      return wCard === cleanSearch;
    });
  }

  const idCardInput = document.getElementById("walkinIdCard");
  const nameInput = document.getElementById("walkinName");
  const vassaInput = document.getElementById("walkinVassa");
  const templeInput = document.getElementById("walkinTemple");
  const provinceInput = document.getElementById("walkinProvince");
  const phoneInput = document.getElementById("walkinPhone");
  const headerElem = document.getElementById("monkDetailHeader");
  const subheaderElem = document.getElementById("monkDetailSubheader");
  const btnSave = document.getElementById("btnSaveWalkinMonk");
  const bannerBox = document.getElementById("walkinBannerBox");
  const bannerTitle = document.getElementById("walkinBannerTitle");
  const bannerDesc = document.getElementById("walkinBannerDesc");
  const badgeStatus = document.getElementById("walkinIdStatusBadge");

  const walkinPhotoEl = document.getElementById("walkinMonkPhoto");
  if (walkinPhotoEl) {
    const rawPhoto = (cardData && cardData.photo)
      ? cardData.photo
      : ((existing && existing.photo) ? existing.photo : "");
    const resolvedPhoto = normalizeDriveImageUrl(rawPhoto);
    setPhotoPreview("walkinMonkPhoto", "walkinPhotoEmpty", resolvedPhoto);
  }

  if (existing) {
    // พบข้อมูลเดิม -> แสดงสถานะพร้อมอัปเดตข้อมูล (Upsert / Update Mode)
    state.editingWalkinId = existing.id;
    headerElem.textContent = "1.4 ข้อมูลพระนอกรายชื่อ (เคยลงทะเบียนแล้ว)";
    subheaderElem.className = "status-badge registered";
    subheaderElem.textContent = "✓ ลงทะเบียนแล้ว (อัปเดตข้อมูล)";

    if (bannerBox) bannerBox.style.background = "#eff6ff";
    if (bannerBox) bannerBox.style.borderLeftColor = "#3b82f6";
    if (bannerTitle) bannerTitle.textContent = "1.4 ตรวจพบข้อมูลพระนอกรายชื่อเดิม";
    if (bannerDesc) bannerDesc.textContent = `เลขประจำตัวประชาชนนี้เคยลงทะเบียนแล้วเมื่อ ${formatBangkokDateTime(existing.registeredAt) || '-'} (รหัส ${existing.id}) ระบบจะอัปเดตข้อมูลเดิม`;

    if (badgeStatus) {
      badgeStatus.style.display = "inline-block";
      badgeStatus.style.background = "#dbeafe";
      badgeStatus.style.color = "#1e40af";
      badgeStatus.textContent = "✓ เลขบัตรเดิม (Update Mode)";
    }

    if (idCardInput) idCardInput.value = existing.idCard || searchCard;
    if (nameInput) nameInput.value = existing.name || "";
    if (vassaInput) vassaInput.value = existing.vassa || "";
    if (templeInput) templeInput.value = existing.temple || "";
    if (provinceInput) provinceInput.value = existing.province || "";
    if (phoneInput) phoneInput.value = existing.phone || "";

    // ตั้งค่าข้อมูลรับแทน & สิทธิ์รับของที่ระลึก
    setWalkinProxyFormState(
      existing.proxyForName || "",
      existing.proxyForId || "",
      !!existing.souvenirEligible,
      existing.proxyForWalkinName || ""
    );
    populateWalkinOtherDatalist(existing.name || "");

    if (btnSave) {
      btnSave.textContent = "💾 บันทึกอัปเดตข้อมูล (เลขบัตรนี้ลงทะเบียนแล้ว)";
      btnSave.style.background = "#0284c7";
    }
  } else {
    // ไม่พบข้อมูลเดิม -> ฟอร์มสำหรับลงทะเบียนใหม่ (Insert Mode)
    state.editingWalkinId = null;
    headerElem.textContent = "1.4 ลงทะเบียนพระ (กรณีไม่ได้รับเชิญ)";
    subheaderElem.className = "status-badge pending";
    subheaderElem.textContent = "พระนอกรายชื่อ (ใหม่)";

    if (bannerBox) bannerBox.style.background = "#fdf8f0";
    if (bannerBox) bannerBox.style.borderLeftColor = "#6e4427";
    if (bannerTitle) bannerTitle.textContent = "1.4 ลงทะเบียนพระนอกรายชื่อ (จากบัตรประชาชน / เพิ่มใหม่)";
    if (bannerDesc) bannerDesc.textContent = "ดึงเลขบัตร ชื่อ และรูปถ่ายจากบัตรประชาชนอัตโนมัติ (หรือกรอกข้อมูลเพิ่มเติม) เพื่อบันทึกลงระบบ";

    if (badgeStatus) {
      if (cleanSearch && cleanSearch.length >= 10 && !cleanSearch.includes("x")) {
        badgeStatus.style.display = "inline-block";
        badgeStatus.style.background = "#ecfdf5";
        badgeStatus.style.color = "#065f46";
        badgeStatus.textContent = "✓ เลขบัตรใหม่ (ยังไม่เคยลงทะเบียน)";
      } else {
        badgeStatus.style.display = "none";
      }
    }

    if (idCardInput) idCardInput.value = (cardData && cardData.idCard) ? cardData.idCard : ((cleanSearch && !cleanSearch.includes("x")) ? searchCard : "");
    if (nameInput) nameInput.value = (cardData && cardData.name) ? cardData.name : "";
    if (vassaInput) vassaInput.value = "";
    if (templeInput) templeInput.value = "";
    if (provinceInput) provinceInput.value = "";
    if (phoneInput) phoneInput.value = "";

    // รีเซ็ตช่องรับแทน & สิทธิ์รับของที่ระลึกสำหรับรายการใหม่
    setWalkinProxyFormState("", "", false, "");
    populateWalkinOtherDatalist("");

    if (btnSave) {
      btnSave.textContent = "💾 บันทึกและลงทะเบียน";
      btnSave.style.background = "";
    }
  }

  document.getElementById("monkDetailPlaceholder").style.display = "none";
  document.getElementById("monkInvitedForm").style.display = "none";
  document.getElementById("monkWalkinForm").style.display = "block";
}
window.displayWalkinMonkForm = displayWalkinMonkForm;

// ==========================================================================
// ระบบค้นหาและเลือกรับของชำร่วยแทนพระที่นิมนต์ (Column C + ยังไม่ได้รับของชำร่วย)
// ==========================================================================
function setupWalkinProxyControls() {
  const chkEligible = document.getElementById("walkinSouvenirEligible");
  const chkProxy = document.getElementById("walkinIsProxy");
  const chkProxyOther = document.getElementById("walkinIsProxyOther");
  const container = document.getElementById("walkinProxyContainer");
  const otherContainer = document.getElementById("walkinProxyOtherContainer");
  const otherInput = document.getElementById("walkinProxyOtherWalkinInput");
  const searchInput = document.getElementById("walkinProxySearchInput");
  const dropdown = document.getElementById("walkinProxyDropdown");

  const clearInvitedProxyMode = () => {
    if (chkProxy) chkProxy.checked = false;
    clearWalkinProxySelection();
    if (container) container.style.display = "none";
  };

  const clearOtherProxyMode = () => {
    if (chkProxyOther) chkProxyOther.checked = false;
    if (otherInput) otherInput.value = "";
    if (otherContainer) otherContainer.style.display = "none";
  };

  // เลือกได้อย่างใดอย่างหนึ่ง: เมื่อติ๊กเลือก 1 ตัวเลือก ให้ยกเลิกและล้างค่าอีก 2 ตัวเลือกอัตโนมัติ
  if (chkEligible) {
    chkEligible.addEventListener("change", () => {
      if (chkEligible.checked) {
        clearInvitedProxyMode();
        clearOtherProxyMode();
      }
    });
  }

  if (chkProxy) {
    chkProxy.addEventListener("change", () => {
      if (chkProxy.checked) {
        if (chkEligible) chkEligible.checked = false;
        clearOtherProxyMode();
        if (container) container.style.display = "block";
        if (searchInput) {
          searchInput.focus();
          renderWalkinProxyDropdown(searchInput.value);
        }
      } else {
        clearWalkinProxySelection();
        if (container) container.style.display = "none";
      }
    });
  }

  if (chkProxyOther) {
    chkProxyOther.addEventListener("change", () => {
      if (chkProxyOther.checked) {
        if (chkEligible) chkEligible.checked = false;
        clearInvitedProxyMode();
        if (otherContainer) otherContainer.style.display = "block";
        if (otherInput) otherInput.focus();
      } else {
        if (otherInput) otherInput.value = "";
        if (otherContainer) otherContainer.style.display = "none";
      }
    });
  }

  if (searchInput) {
    searchInput.addEventListener("focus", () => {
      renderWalkinProxyDropdown(searchInput.value);
    });
    searchInput.addEventListener("input", () => {
      const val = searchInput.value.trim();
      if (state.selectedWalkinProxyMonk && state.selectedWalkinProxyMonk.name !== val) {
        state.selectedWalkinProxyMonk = null;
        const badge = document.getElementById("walkinProxySelectedBadge");
        if (badge) badge.style.display = "none";
      }
      renderWalkinProxyDropdown(val);
    });
  }

  // ปิด dropdown เมื่อคลิกนอกกล่อง
  document.addEventListener("click", (e) => {
    if (!container || !dropdown) return;
    if (!container.contains(e.target)) {
      dropdown.style.display = "none";
    }
  });
}

function getEligibleProxyMonks(query = "", currentExistingProxyName = "") {
  const q = (query || "").toString().toLowerCase().trim();
  const allowExisting = (currentExistingProxyName || "").toString().trim();

  return (state.monks || []).filter(m => {
    const colCName = (m.name || "").toString().trim();
    if (!colCName) return false;

    const isAlreadyReceived = (m.souvenirStatus === "รับของชำร่วยแล้ว" || m.status === "ลงทะเบียนแล้ว" || findProxyWalkinForInvitedMonk(m).proxyName !== "");
    // อนุญาตเฉพาะรูปที่สถานะรับของชำร่วยยังไม่ได้รับ (หรือเป็นรูปเดิมที่รายการนี้เคยเลือกไว้ตอนแก้ไข)
    if (isAlreadyReceived && (!allowExisting || colCName !== allowExisting)) {
      return false;
    }

    if (!q) return true;
    return colCName.toLowerCase().includes(q);
  });
}

function renderWalkinProxyDropdown(query = "") {
  const dropdown = document.getElementById("walkinProxyDropdown");
  if (!dropdown) return;

  let currentExistingProxy = "";
  if (state.editingWalkinId) {
    const ex = state.walkinMonks.find(w => w.id === state.editingWalkinId);
    if (ex && ex.proxyForName) currentExistingProxy = ex.proxyForName;
  }

  const matches = getEligibleProxyMonks(query, currentExistingProxy);
  dropdown.innerHTML = "";

  if (matches.length === 0) {
    dropdown.innerHTML = `<div style="padding: 0.65rem 0.85rem; font-size: 0.82rem; color: #64748b; text-align: center;">ไม่พบรายชื่อพระสงฆ์ที่นิมนต์ (ที่ยังไม่ได้รับของชำร่วย) ที่ตรงกับคำค้น</div>`;
    dropdown.style.display = "block";
    return;
  }

  matches.slice(0, 40).forEach(m => {
    const item = document.createElement("div");
    item.style.cssText = "padding: 0.55rem 0.8rem; border-bottom: 1px solid #f1f5f9; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 0.5rem;";
    item.onmouseenter = () => { item.style.background = "#fdf8f0"; };
    item.onmouseleave = () => { item.style.background = "#ffffff"; };

    const souvLabel = m.souvenirType ? `ของชำร่วย: ${m.souvenirType}` : "ยังไม่ได้รับ";
    item.innerHTML = `
      <div>
        <div style="font-weight: 700; color: #4e2e18; font-size: 0.88rem;">${m.name}</div>
        <div style="font-size: 0.75rem; color: #64748b;">${m.temple || "-"} • ${m.branch || "-"}</div>
      </div>
      <span style="font-size: 0.72rem; font-weight: 700; padding: 0.15rem 0.5rem; border-radius: 999px; background: #fef3c7; color: #92400e; white-space: nowrap;">🎁 ${souvLabel}</span>
    `;
    item.addEventListener("click", () => {
      selectWalkinProxyMonk(m);
    });
    dropdown.appendChild(item);
  });

  dropdown.style.display = "block";
}

function selectWalkinProxyMonk(monk) {
  state.selectedWalkinProxyMonk = monk;
  const searchInput = document.getElementById("walkinProxySearchInput");
  const dropdown = document.getElementById("walkinProxyDropdown");
  const badge = document.getElementById("walkinProxySelectedBadge");
  const badgeText = document.getElementById("walkinProxySelectedText");

  if (searchInput) searchInput.value = monk.name || "";
  if (dropdown) dropdown.style.display = "none";
  if (badge && badgeText) {
    badgeText.innerHTML = `✓ รับแทน: <strong>${monk.name}</strong> (${monk.temple || "-"}) — ของชำร่วย: <strong>${monk.souvenirType || "-"}</strong>`;
    badge.style.display = "flex";
  }
}

function clearWalkinProxySelection() {
  state.selectedWalkinProxyMonk = null;
  const searchInput = document.getElementById("walkinProxySearchInput");
  const dropdown = document.getElementById("walkinProxyDropdown");
  const badge = document.getElementById("walkinProxySelectedBadge");
  if (searchInput) searchInput.value = "";
  if (dropdown) dropdown.style.display = "none";
  if (badge) badge.style.display = "none";
}
window.clearWalkinProxySelection = clearWalkinProxySelection;

function populateWalkinOtherDatalist(excludeName = "") {
  const dl = document.getElementById("walkinOtherList");
  if (!dl) return;
  const exClean = (excludeName || "").toString().trim();
  const seen = new Set();
  dl.innerHTML = "";
  (state.walkinMonks || []).forEach(w => {
    const wName = (w && w.name ? w.name.toString().trim() : "");
    if (!wName || (exClean && wName === exClean) || seen.has(wName)) return;
    seen.add(wName);
    const opt = document.createElement("option");
    opt.value = wName;
    if (w.temple) opt.label = `${wName} (${w.temple})`;
    dl.appendChild(opt);
  });
}

function setWalkinProxyFormState(proxyForName = "", proxyForId = "", souvenirEligible = false, proxyForWalkinName = "") {
  const chkEligible = document.getElementById("walkinSouvenirEligible");
  const chkProxy = document.getElementById("walkinIsProxy");
  const chkProxyOther = document.getElementById("walkinIsProxyOther");
  const container = document.getElementById("walkinProxyContainer");
  const otherContainer = document.getElementById("walkinProxyOtherContainer");
  const otherInput = document.getElementById("walkinProxyOtherWalkinInput");
  const cleanName = (proxyForName || "").toString().trim();
  const cleanOther = (proxyForWalkinName || "").toString().trim();

  // เลือกได้อย่างใดอย่างหนึ่งเท่านั้น
  if (chkEligible) chkEligible.checked = false;
  if (chkProxy) chkProxy.checked = false;
  if (chkProxyOther) chkProxyOther.checked = false;
  if (container) container.style.display = "none";
  if (otherContainer) otherContainer.style.display = "none";
  if (otherInput) otherInput.value = "";
  clearWalkinProxySelection();

  if (cleanName) {
    if (chkProxy) chkProxy.checked = true;
    if (container) container.style.display = "block";
    const found = state.monks.find(m =>
      (proxyForId && m.id === proxyForId) || ((m.name || "").trim() === cleanName)
    ) || { id: proxyForId || "", name: cleanName, temple: "-", souvenirType: "-" };
    selectWalkinProxyMonk(found);
  } else if (cleanOther) {
    if (chkProxyOther) chkProxyOther.checked = true;
    if (otherContainer) otherContainer.style.display = "block";
    if (otherInput) otherInput.value = cleanOther;
  } else if (souvenirEligible) {
    if (chkEligible) chkEligible.checked = true;
  }
}

function saveWalkinMonk() {
  const name = document.getElementById("walkinName").value.trim();
  const idCard = document.getElementById("walkinIdCard").value.trim();
  const cleanId = idCard.replace(/[-\s]/g, "").trim();
  const vassa = parseInt(document.getElementById("walkinVassa").value) || 0;
  const temple = document.getElementById("walkinTemple").value.trim();
  const province = document.getElementById("walkinProvince").value.trim();
  const phone = document.getElementById("walkinPhone").value.trim();
  const isSouvenirEligibleRaw = !!document.getElementById("walkinSouvenirEligible")?.checked;
  const isProxy = !!document.getElementById("walkinIsProxy")?.checked;
  const isProxyOther = !!document.getElementById("walkinIsProxyOther")?.checked;
  const typedProxyText = (document.getElementById("walkinProxySearchInput")?.value || "").trim();
  const rawProxyOtherText = (document.getElementById("walkinProxyOtherWalkinInput")?.value || "").trim();

  const isSouvenirEligible = isSouvenirEligibleRaw && !isProxy && !isProxyOther;
  const proxyForWalkinName = isProxyOther ? rawProxyOtherText : "";

  // 1. ตรวจสอบเลขประจำตัวประชาชน (Primary Key: ต้องเป็นตัวเลขครบ 13 หลักเท่านั้น)
  if (!/^\d{13}$/.test(cleanId)) {
    showToast("⚠️ เลขประจำตัวประชาชนต้องเป็นตัวเลขครบทั้ง 13 หลักเท่านั้น (ห้ามเว้นว่างหรือมีขีด)", "warning");
    const inputCard = document.getElementById("walkinIdCard");
    if (inputCard) inputCard.focus();
    return;
  }

  if (!name || !temple) {
    showToast("กรุณากรอกชื่อพระ/ฉายา และชื่อวัดต้นสังกัดให้ครบถ้วน", "warning");
    return;
  }

  // ตรวจสอบข้อมูลการรับแทนพระที่นิมนต์ (ถ้าติ๊กเลือก Checkbox รับแทน)
  let proxyForName = "";
  let proxyForId = "";
  let proxyTargetMonk = null;
  if (isProxy) {
    let currentExistingProxy = "";
    if (state.editingWalkinId) {
      const ex = state.walkinMonks.find(w => w.id === state.editingWalkinId);
      if (ex && ex.proxyForName) currentExistingProxy = ex.proxyForName;
    }

    if (state.selectedWalkinProxyMonk && state.selectedWalkinProxyMonk.name) {
      proxyTargetMonk = state.selectedWalkinProxyMonk;
    } else if (typedProxyText) {
      const eligible = getEligibleProxyMonks(typedProxyText, currentExistingProxy);
      proxyTargetMonk = eligible.find(m => (m.name || "").trim() === typedProxyText) || (eligible.length === 1 ? eligible[0] : null);
    }

    if (!proxyTargetMonk || !proxyTargetMonk.name) {
      showToast("⚠️ กรุณาค้นหาและคลิกเลือกรายชื่อพระสงฆ์ที่นิมนต์ (ที่ยังไม่ได้รับของชำร่วย) ที่ต้องการรับแทน", "warning");
      document.getElementById("walkinProxySearchInput")?.focus();
      return;
    }
    proxyForName = proxyTargetMonk.name.trim();
    proxyForId = proxyTargetMonk.id || "";
  }

  if (isProxyOther && !proxyForWalkinName) {
    showToast("⚠️ กรุณาพิมพ์ชื่อพระที่ไม่ได้นิมนต์ที่ต้องการรับแทน", "warning");
    document.getElementById("walkinProxyOtherWalkinInput")?.focus();
    return;
  }

  // 2. ตรวจสอบว่ามีอยู่ในรายนามพระสงฆ์ที่นิมนต์หรือไม่
  const monkInvited = state.monks.find(m => {
    const mCard = (m.idCard || "").toString().replace(/[-\s]/g, "").trim();
    return mCard === cleanId;
  });
  if (monkInvited) {
    showToast(`⚠️ เลขบัตรประชาชนนี้อยู่ในรายนาม 'พระสงฆ์ที่นิมนต์' แล้ว: ${monkInvited.name}`, "warning");
    displayInvitedMonk(monkInvited, true);
    return;
  }

  const now = getNowBangkokString();
  const photoSrc = document.getElementById("walkinMonkPhoto")?.src || "";
  const walkinPhoto = (state.pendingMonkCardData && state.pendingMonkCardData.photo)
    ? state.pendingMonkCardData.photo
    : (photoSrc.startsWith("data:image") ? photoSrc : "");

  // 3. ตรวจสอบว่ามีอยู่ใน 'ลงทะเบียนพระนอกรายชื่อ' แล้วหรือไม่ (เช็ค Primary Key)
  const existingIndex = state.walkinMonks.findIndex(w => {
    const wCard = (w.idCard || "").toString().replace(/[-\s]/g, "").trim();
    return (wCard && wCard === cleanId) || (state.editingWalkinId && w.id === state.editingWalkinId);
  });

  // อัปเดตสถานะรับของชำร่วย & ชื่อพระที่รับแทนใน state.monks ทันที
  if (existingIndex !== -1) {
    // === UPDATE EXISTING (อัปเดตข้อมูลแถวเดิม ไม่สร้างแถวใหม่) ===
    const existing = state.walkinMonks[existingIndex];
    const oldProxyForName = (existing.proxyForName || "").toString().trim();
    existing.idCard = idCard;
    existing.name = name;
    existing.temple = temple;
    existing.vassa = vassa;
    existing.province = province || "ไม่ระบุ";
    existing.phone = phone || "-";
    existing.proxyForName = proxyForName;
    existing.proxyForId = proxyForId;
    existing.souvenirEligible = isSouvenirEligible;
    existing.proxyForWalkinName = proxyForWalkinName;
    if (walkinPhoto) existing.photo = walkinPhoto;
    existing.status = "ลงทะเบียนแล้ว";
    existing.registeredAt = now;

    // เผื่อมีแถวซ้ำซ้อนเดิมใน memory ให้กรองให้เหลือเพียงแถวเดียว
    state.walkinMonks = state.walkinMonks.filter((w, idx) => {
      if (idx === existingIndex) return true;
      const otherCard = (w.idCard || "").toString().replace(/[-\s]/g, "").trim();
      return otherCard !== cleanId;
    });

    // คืนสถานะรูปเดิมถ้ามีการเปลี่ยนหรือเอาออก
    if (oldProxyForName && oldProxyForName !== proxyForName) {
      const stillHasOtherProxy = state.walkinMonks.some(w => (w.proxyForName || "").trim() === oldProxyForName);
      if (!stillHasOtherProxy) {
        const oldInvited = state.monks.find(m => (m.name || "").trim() === oldProxyForName);
        if (oldInvited) {
          oldInvited.souvenirProxyBy = "";
          if (oldInvited.status !== "ลงทะเบียนแล้ว") {
            oldInvited.souvenirStatus = "ยังไม่ได้รับ";
          }
        }
      }
    }
    if (proxyForName) {
      const invitedInState = state.monks.find(m =>
        (proxyForId && m.id === proxyForId) || ((m.name || "").trim() === proxyForName)
      );
      if (invitedInState) {
        invitedInState.souvenirStatus = "รับของชำร่วยแล้ว";
        invitedInState.souvenirProxyBy = name;
      }
    }
    saveLocal("TEMPLE_MONKS_DATA", state.monks);

    saveLocal("TEMPLE_WALKIN_DATA", state.walkinMonks);
    updateAllKpis();
    renderReportTable();

    showToast(`✓ อัปเดตข้อมูลพระนอกรายชื่อ: ${name} เรียบร้อยแล้ว`, "success");
    showResultPopup(
      "อัปเดตข้อมูลพระนอกรายชื่อสำเร็จ!",
      name,
      [
        `<strong>วัด:</strong> ${temple}`,
        `<strong>พรรษา:</strong> ${vassa || "-"}`,
        isSouvenirEligible ? `<strong>สิทธิ์รับของที่ระลึก:</strong> ✓ มีสิทธิ์ได้รับของที่ระลึก` : "",
        proxyForName ? `<strong>รับของชำร่วยแทน (พระนิมนต์):</strong> ${proxyForName} ${proxyTargetMonk?.souvenirType ? '(ประเภท ' + proxyTargetMonk.souvenirType + ')' : ''}` : "",
        proxyForWalkinName ? `<strong>รับแทน (รับของชำร่วยที่ไม่ได้นิมนต์):</strong> ${proxyForWalkinName}` : "",
        `<strong>เวลาบันทึก:</strong> ${now}`
      ]
    );
    clearMonkSearchAndScreen();

    if (state.gasUrl) {
      callGasApi({
        action: "register_walkin_monk",
        id: existing.id,
        idCard: cleanId,
        name: name,
        temple: temple,
        vassa: vassa,
        province: province || "ไม่ระบุ",
        phone: phone || "-",
        proxyForName: proxyForName,
        proxyForId: proxyForId,
        souvenirEligible: isSouvenirEligible ? "มีสิทธิ์ได้รับของที่ระลึก" : "",
        proxyForWalkinName: proxyForWalkinName,
        photoBase64: walkinPhoto,
        isUpdate: true,
        registeredAt: now
      }).then(res => {
        if (res && res.status === "success") {
          showToast("อัปเดตข้อมูลลง Google Sheet เรียบร้อยแล้ว (ไม่เพิ่มแถวซ้ำ)", "success");
        }
      });
    }

  } else {
    // === INSERT NEW (เพิ่มแถวใหม่เฉพาะเมื่อเป็นเลขบัตรใหม่) ===
    const newMonk = {
      id: "WK" + Date.now().toString().slice(-6),
      idCard: idCard,
      name: name,
      temple: temple,
      vassa: vassa,
      province: province || "ไม่ระบุ",
      phone: phone || "-",
      proxyForName: proxyForName,
      proxyForId: proxyForId,
      souvenirEligible: isSouvenirEligible,
      proxyForWalkinName: proxyForWalkinName,
      photo: walkinPhoto,
      status: "ลงทะเบียนแล้ว",
      registeredAt: now
    };

    if (proxyForName) {
      const invitedInState = state.monks.find(m =>
        (proxyForId && m.id === proxyForId) || ((m.name || "").trim() === proxyForName)
      );
      if (invitedInState) {
        invitedInState.souvenirStatus = "รับของชำร่วยแล้ว";
        invitedInState.souvenirProxyBy = name;
        saveLocal("TEMPLE_MONKS_DATA", state.monks);
      }
    }

    state.walkinMonks.unshift(newMonk);
    saveLocal("TEMPLE_WALKIN_DATA", state.walkinMonks);
    updateAllKpis();
    renderReportTable();

    showToast(`✓ บันทึกและลงทะเบียนพระนอกรายชื่อ: ${name} สำเร็จ`, "success");
    showResultPopup(
      "ลงทะเบียนพระนอกรายชื่อสำเร็จ!",
      name,
      [
        `<strong>รหัส:</strong> ${newMonk.id}`,
        `<strong>วัด:</strong> ${temple}`,
        `<strong>พรรษา:</strong> ${vassa || "-"}`,
        isSouvenirEligible ? `<strong>สิทธิ์รับของที่ระลึก:</strong> ✓ มีสิทธิ์ได้รับของที่ระลึก` : "",
        proxyForName ? `<strong>รับของชำร่วยแทน (พระนิมนต์):</strong> ${proxyForName} ${proxyTargetMonk?.souvenirType ? '(ประเภท ' + proxyTargetMonk.souvenirType + ')' : ''}` : "",
        proxyForWalkinName ? `<strong>รับแทน (รับของชำร่วยที่ไม่ได้นิมนต์):</strong> ${proxyForWalkinName}` : "",
        `<strong>เวลาบันทึก:</strong> ${now}`
      ]
    );
    clearMonkSearchAndScreen();

    if (state.gasUrl) {
      callGasApi({
        action: "register_walkin_monk",
        ...newMonk,
        idCard: cleanId,
        proxyForName: proxyForName,
        proxyForId: proxyForId,
        souvenirEligible: isSouvenirEligible ? "มีสิทธิ์ได้รับของที่ระลึก" : "",
        proxyForWalkinName: proxyForWalkinName,
        photoBase64: walkinPhoto,
        isUpdate: false
      }).then(res => {
        if (res && res.status === "success") {
          showToast("บันทึกลง Google Sheet แผ่น 'ลงทะเบียนพระนอกรายชื่อ' สำเร็จ", "success");
        }
      });
    }
  }
}

function resetMonkWorkflow() {
  state.currentSelectedMonk = null;
  state.editingWalkinId = null;
  state.currentInvitedMonkPhoto = "";
  stopEntityCamera("invited");
  stopEntityCamera("walkin");
  setWalkinProxyFormState("", "");

  const inputCard = document.getElementById("monkIdCardInput");
  if (inputCard) inputCard.value = "";
  const cardInd = document.getElementById("cardStatusIndicator");
  if (cardInd) cardInd.style.display = "none";
  const heldNotice = document.getElementById("monkCardHeldNotice");
  if (heldNotice) heldNotice.style.display = "none";
  const placeholder = document.getElementById("monkDetailPlaceholder");
  if (placeholder) placeholder.style.display = "block";
  const invitedForm = document.getElementById("monkInvitedForm");
  if (invitedForm) invitedForm.style.display = "none";
  const walkinForm = document.getElementById("monkWalkinForm");
  if (walkinForm) walkinForm.style.display = "none";

  const bannerBox = document.getElementById("walkinBannerBox");
  if (bannerBox) {
    bannerBox.style.background = "#fff7ed";
    bannerBox.style.borderLeftColor = "#ea580c";
  }
  const bannerTitle = document.getElementById("walkinBannerTitle");
  if (bannerTitle) bannerTitle.textContent = "1.4 ลงทะเบียนพระ (กรณีไม่ได้รับเชิญ)";
  const bannerDesc = document.getElementById("walkinBannerDesc");
  if (bannerDesc) bannerDesc.textContent = "ไม่พบในรายชื่อนิมนต์ กรุณากรอกเลขบัตรประชาชน 13 หลักและข้อมูลเพื่อบันทึกลงระบบ";

  const badgeStatus = document.getElementById("walkinIdStatusBadge");
  if (badgeStatus) badgeStatus.style.display = "none";

  const btnSave = document.getElementById("btnSaveWalkinMonk");
  if (btnSave) {
    btnSave.textContent = "💾 บันทึกและลงทะเบียน";
    btnSave.style.background = "";
  }

  const header = document.getElementById("monkDetailHeader");
  if (header) header.textContent = "1.3 ข้อมูลการลงทะเบียนพระสงฆ์";
  const subheader = document.getElementById("monkDetailSubheader");
  if (subheader) {
    subheader.className = "status-badge available";
    subheader.textContent = "รอเลือกข้อมูล";
  }
  const tbody = document.getElementById("monksSelectTableBody");
  if (tbody) {
    tbody.querySelectorAll("tr").forEach(r => r.classList.remove("selected-row"));
  }
}

function addNewTemplePrompt() {
  const newName = prompt("กรุณาระบุชื่อวัดใหม่ที่ต้องการเพิ่ม:");
  if (newName && newName.trim()) {
    document.getElementById("walkinTemple").value = newName.trim();
    showToast(`เพิ่มวัด: ${newName.trim()} ในแบบฟอร์มแล้ว`, "success");
  }
}

/**
 * --------------------------------------------------------------------------
 * FLOW 2: ลงทะเบียนญาติโยม (Laypeople Registration Workflow)
 * --------------------------------------------------------------------------
 */

/**
 * เคลียร์ข้อมูลหน้าจอของญาติโยมทั้งหมด พร้อมออกรหัสใหม่
 */
function clearLayForm() {
  const fields = ["layName", "layIdCard", "layBirthday", "layAddress", "layPhone", "layEmergencyPhone", "layIdCardManual"];
  fields.forEach(fid => {
    const el = document.getElementById(fid);
    if (el) el.value = "";
  });
  const genderEl = document.getElementById("layGender");
  if (genderEl) genderEl.value = "ชาย";

  setPhotoPreview("layCardPhotoPreview", "layPhotoEmpty", "");
  const photoBadge = document.getElementById("layCardPhotoBadge");
  if (photoBadge) {
    photoBadge.className = "status-badge available";
    photoBadge.textContent = "รออ่านบัตร / ถ่ายรูป";
  }

  state.editingLayId = null;
  state.currentLayPhoto = "";
  generateNextLayId(false);
}
window.clearLayForm = clearLayForm;

/**
 * ฟังก์ชันเมื่อเสียบบัตรประชาชนญาติโยม:
 * 1. เคลียร์ข้อมูลหน้าจอเดิม
 * 2. ดึงทุกอย่างจากบัตร (เลขบัตร, ชื่อ, วันเกิด, เพศ, ที่อยู่)
 * 3. เติมเฉพาะเบอร์โทรศัพท์แบบไม่บังคับ (เว้นว่างไว้ และโฟกัสเพื่อให้กรอกได้สะดวก)
 */
function onLayCardRead(cardData) {
  if (!cardData) return;

  // 1. เคลียร์ข้อมูลหน้าจอเดิมทั้งหมด
  clearLayForm();

  // 2. ดึงข้อมูลจากบัตรประชาชน
  if (cardData.idCard) {
    const cardEl = document.getElementById("layIdCard");
    if (cardEl) cardEl.value = cardData.idCard;
  }
  if (cardData.name) {
    const nameEl = document.getElementById("layName");
    if (nameEl) nameEl.value = cardData.name;
  }
  if (cardData.birthday) {
    const bdayEl = document.getElementById("layBirthday");
    if (bdayEl) bdayEl.value = cardData.birthday;
  }
  if (cardData.gender) {
    const genderEl = document.getElementById("layGender");
    if (genderEl) genderEl.value = cardData.gender;
  }
  if (cardData.address) {
    const addrEl = document.getElementById("layAddress");
    if (addrEl) addrEl.value = cardData.address;
  }
  if (cardData.photo) {
    setPhotoPreview("layCardPhotoPreview", "layPhotoEmpty", cardData.photo);
    const photoBadge = document.getElementById("layCardPhotoBadge");
    if (photoBadge) {
      photoBadge.className = "status-badge registered";
      photoBadge.textContent = "🪪 รูปจากชิปบัตรประชาชน";
    }
    state.currentLayPhoto = cardData.photo;
  }

  // 3. เติมเฉพาะเบอร์แบบไม่บังคับ (เว้นว่างไว้ และเลื่อนโฟกัสไปที่ช่องเบอร์โทรศัพท์)
  const phoneEl = document.getElementById("layPhone");
  if (phoneEl) {
    phoneEl.value = "";
    phoneEl.focus();
  }
  const emPhoneEl = document.getElementById("layEmergencyPhone");
  if (emPhoneEl) emPhoneEl.value = "";

  showToast(`✓ เสียบบัตรประชาชน: ดึงข้อมูลคุณ ${cardData.name || cardData.idCard} เรียบร้อย (เติมเฉพาะเบอร์แบบไม่บังคับ)`, "success");
}
window.onLayCardRead = onLayCardRead;

function generateNextLayId(notify = false) {
  let maxNum = 0;
  if (Array.isArray(state.laypeople)) {
    state.laypeople.forEach(l => {
      const match = (l.id || "").match(/LP(\d+)/i);
      if (match) {
        const num = parseInt(match[1]);
        if (num > maxNum) maxNum = num;
      }
    });
  }
  const nextId = "LP" + String(maxNum + 1).padStart(4, "0");
  const layIdInput = document.getElementById("layId");
  if (layIdInput) layIdInput.value = nextId;

  state.editingLayId = null;

  const badge = document.getElementById("layIdBadge");
  if (badge) {
    badge.style.display = "inline-block";
    badge.style.background = "#ecfdf5";
    badge.style.color = "#065f46";
    badge.textContent = "✓ รหัสใหม่ (Primary Key)";
  }

  const statusBadge = document.getElementById("layStatusBadge");
  if (statusBadge) {
    statusBadge.className = "status-badge available";
    statusBadge.textContent = "พร้อมลงทะเบียนใหม่";
  }

  const btnConfirm = document.getElementById("btnConfirmLayRegistration");
  if (btnConfirm) {
    btnConfirm.textContent = "✓ ยืนยันลงทะเบียนญาติโยม";
    btnConfirm.style.background = "";
  }

  if (notify) {
    showToast(`สร้างรหัสญาติโยมถัดไป: ${nextId}`, "info");
  }
  return nextId;
}
window.generateNextLayId = generateNextLayId;

function checkAndPopulateLayperson(searchTerm) {
  if (!searchTerm) return;
  const cleanTerm = searchTerm.toString().replace(/[-\s]/g, "").trim().toLowerCase();
  if (cleanTerm.length < 2) return;

  // 1. ตรวจสอบกับพระสงฆ์ก่อน (หากเป็นเลขบัตร 13 หลัก)
  if (cleanTerm.length >= 10 && !cleanTerm.includes("x")) {
    const monkMatch = state.monks.find(m => (m.idCard || "").toString().replace(/[-\s]/g, "").trim() === cleanTerm);
    if (monkMatch) {
      showToast(`⚠️ เลขบัตรนี้เคยลงทะเบียนในรายชื่อ 'พระสงฆ์ที่นิมนต์' แล้ว: ${monkMatch.name}`, "warning");
      return;
    }
    const walkinMatch = state.walkinMonks.find(w => (w.idCard || "").toString().replace(/[-\s]/g, "").trim() === cleanTerm);
    if (walkinMatch) {
      showToast(`⚠️ เลขบัตรนี้เคยลงทะเบียนใน 'พระนอกรายชื่อ' แล้ว: ${walkinMatch.name}`, "warning");
      return;
    }
  }

  // 2. ตรวจสอบกับญาติโยม (Primary Key: เลขบัตรประชาชน -> ถ้าไม่มีใช้เบอร์โทรศัพท์, รองรับเลข 0 นำหน้าที่ Google Sheet ตัดออก)
  const cleanNoZero = cleanTerm.replace(/^0+/, "");
  const existing = state.laypeople.find(l => {
    const lCard = (l.idCard || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
    const lPhone = (l.phone || "").toString().replace(/[-\s]/g, "").trim().toLowerCase();
    const lId = (l.id || "").toString().trim().toLowerCase();
    const matchCard = lCard && (lCard === cleanTerm || (cleanNoZero.length >= 6 && lCard.replace(/^0+/, "") === cleanNoZero));
    const matchPhone = lPhone && lPhone !== "-" && (lPhone === cleanTerm || (cleanNoZero.length >= 8 && lPhone.replace(/^0+/, "") === cleanNoZero));
    return matchCard || matchPhone || (lId && lId === cleanTerm);
  });

  const badge = document.getElementById("layIdBadge");
  const statusBadge = document.getElementById("layStatusBadge");
  const btnConfirm = document.getElementById("btnConfirmLayRegistration");

  if (existing) {
    state.editingLayId = existing.id;
    if (document.getElementById("layId")) document.getElementById("layId").value = existing.id || "";
    if (document.getElementById("layName")) document.getElementById("layName").value = existing.name || "";
    if (document.getElementById("layIdCard")) document.getElementById("layIdCard").value = existing.idCard || "";
    if (document.getElementById("layBirthday")) document.getElementById("layBirthday").value = existing.birthday || "";
    if (document.getElementById("layGender")) document.getElementById("layGender").value = existing.gender || "ชาย";
    if (document.getElementById("layAddress")) document.getElementById("layAddress").value = existing.address || "";
    if (document.getElementById("layPhone")) document.getElementById("layPhone").value = existing.phone || "";
    if (document.getElementById("layEmergencyPhone")) document.getElementById("layEmergencyPhone").value = existing.emergencyPhone || "";

    const photoBadge = document.getElementById("layCardPhotoBadge");
    const resolved = normalizeDriveImageUrl(existing.photo || "");
    setPhotoPreview("layCardPhotoPreview", "layPhotoEmpty", resolved);
    if (photoBadge) {
      photoBadge.className = resolved ? "status-badge registered" : "status-badge available";
      photoBadge.textContent = resolved ? "🪪 รูปจากฐานข้อมูล" : "รออ่านบัตร / ถ่ายรูป";
    }
    state.currentLayPhoto = existing.photo || "";

    if (badge) {
      badge.style.display = "inline-block";
      badge.style.background = "#dbeafe";
      badge.style.color = "#1e40af";
      badge.textContent = "✓ มีข้อมูลเดิม (Update Mode)";
    }
    if (statusBadge) {
      statusBadge.className = "status-badge registered";
      statusBadge.textContent = "✓ เคยลงทะเบียนแล้ว (อัปเดตข้อมูล)";
    }
    if (btnConfirm) {
      btnConfirm.textContent = `💾 บันทึกอัปเดตข้อมูลญาติโยม (รหัส: ${existing.id})`;
      btnConfirm.style.background = "#0284c7";
    }
    showToast(`✓ ตรวจพบข้อมูลญาติโยมเดิม รหัส ${existing.id}: คุณ ${existing.name} (ดึงข้อมูลเพื่ออัปเดต)`, "info");
  } else {
    state.editingLayId = null;
    if (badge) {
      badge.style.display = "inline-block";
      badge.style.background = "#ecfdf5";
      badge.style.color = "#065f46";
      badge.textContent = "✓ รหัสใหม่ (Primary Key)";
    }
    if (statusBadge) {
      statusBadge.className = "status-badge available";
      statusBadge.textContent = "พร้อมลงทะเบียนใหม่";
    }
    if (btnConfirm) {
      btnConfirm.textContent = "✓ ยืนยันลงทะเบียนญาติโยม";
      btnConfirm.style.background = "";
    }
  }
}

function setupLayWorkflow() {
  // สร้างรหัสญาติโยมเริ่มต้นให้ทันที
  generateNextLayId(false);

  // ปุ่มอ่านข้อมูลจากเครื่องอ่านบัตรประชาชน Smart Card
  document.getElementById("btnSimulateLayScan")?.addEventListener("click", () => {
    SmartCardService.readCurrentCard("tab-lay");
  });

  // ช่องค้นหาด้วยเลขบัตรประชาชน หรือเบอร์โทรศัพท์
  const inputManual = document.getElementById("layIdCardManual");
  if (inputManual) {
    inputManual.addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (val.length >= 2) {
        checkAndPopulateLayperson(val);
      }
    });
  }

  // ช่องเลขบัตรประชาชน (Primary Key หลัก: ตัวเลข 13 หลักเท่านั้น)
  const inputCard = document.getElementById("layIdCard");
  if (inputCard) {
    inputCard.addEventListener("input", (e) => {
      const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 13);
      if (e.target.value !== digitsOnly) e.target.value = digitsOnly;
      if (digitsOnly.length === 13 || digitsOnly.length >= 9) {
        checkAndPopulateLayperson(digitsOnly);
      }
    });
  }

  // ช่องเบอร์โทรศัพท์ (Primary Key สำรอง: ตัวเลข 10 หลัก ไม่มี -)
  const inputPhone = document.getElementById("layPhone");
  if (inputPhone) {
    inputPhone.addEventListener("input", (e) => {
      const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 10);
      if (e.target.value !== digitsOnly) e.target.value = digitsOnly;
      const cardVal = (document.getElementById("layIdCard")?.value || "").replace(/\D/g, "");
      if (cardVal) return;
      if (digitsOnly.length === 10) {
        checkAndPopulateLayperson(digitsOnly);
      }
    });
  }

  document.getElementById("btnConfirmLayRegistration").addEventListener("click", () => {
    confirmLayRegistration();
  });
}

function confirmLayRegistration() {
  const name = document.getElementById("layName").value.trim();
  const idCard = document.getElementById("layIdCard").value.replace(/\D/g, "").trim();
  const cleanId = idCard;
  const birthday = document.getElementById("layBirthday").value.trim();
  const gender = document.getElementById("layGender").value;
  const address = document.getElementById("layAddress").value.trim();
  const phoneRaw = (document.getElementById("layPhone") ? document.getElementById("layPhone").value : "").replace(/\D/g, "").trim();
  const cleanPhone = phoneRaw;
  const phone = phoneRaw || "-";
  const emergencyPhone = (document.getElementById("layEmergencyPhone") ? document.getElementById("layEmergencyPhone").value.trim() : "") || "-";

  // 1. ตรวจสอบ Primary Key: เลขบัตรประชาชน (ต้องครบ 13 หลัก) -> ถ้าไม่มีใช้เบอร์โทรศัพท์ (ต้องครบ 10 หลัก ไม่มี -)
  if (cleanId && !/^\d{13}$/.test(cleanId)) {
    showToast("⚠️ เลขประจำตัวประชาชนต้องเป็นตัวเลขครบทั้ง 13 หลักเท่านั้น", "warning");
    document.getElementById("layIdCard")?.focus();
    return;
  }

  if (!cleanId) {
    if (!/^\d{10}$/.test(cleanPhone)) {
      showToast("⚠️ กรุณากรอกเลขบัตรประชาชน 13 หลัก หรือเบอร์โทรศัพท์ 10 หลัก (ตัวเลขเท่านั้น ไม่มี -)", "warning");
      document.getElementById("layPhone")?.focus();
      return;
    }
  } else if (cleanPhone && !/^\d{10}$/.test(cleanPhone)) {
    showToast("⚠️ เบอร์โทรศัพท์ต้องเป็นตัวเลขครบ 10 หลัก (ไม่ต้องมี -)", "warning");
    document.getElementById("layPhone")?.focus();
    return;
  }

  // 2. ตรวจสอบชื่อ - นามสกุล (จำเป็นต้องกรอก)
  if (!name) {
    showToast("กรุณากรอกชื่อ-นามสกุลญาติโยม", "warning");
    document.getElementById("layName").focus();
    return;
  }

  // 3. ตรวจสอบเลขบัตรประชาชนข้ามชีต (พระนิมนต์ / พระนอกรายชื่อ)
  if (cleanId) {
    const monkMatch = state.monks.find(m => (m.idCard || "").toString().replace(/[-\s]/g, "").trim() === cleanId);
    if (monkMatch) {
      showToast(`⚠️ เลขบัตรประชาชนนี้อยู่ในรายนาม 'พระสงฆ์ที่นิมนต์' แล้ว: ${monkMatch.name}`, "warning");
      return;
    }
    const walkinMatch = state.walkinMonks.find(w => (w.idCard || "").toString().replace(/[-\s]/g, "").trim() === cleanId);
    if (walkinMatch) {
      showToast(`⚠️ เลขบัตรประชาชนนี้อยู่ใน 'พระนอกรายชื่อ' แล้ว: ${walkinMatch.name}`, "warning");
      return;
    }
  }

  // 3.5 ตรวจสอบเบอร์โทรศัพท์ไม่ให้ซ้ำกับคนอื่น
  if (cleanPhone) {
    const cleanPhoneNoZero = cleanPhone.replace(/^0+/, "");
    const dupPhoneOwner = state.laypeople.find(l => {
      const lPhone = (l.phone || "").toString().replace(/\D/g, "");
      if (!lPhone) return false;
      const samePhone = lPhone === cleanPhone || (cleanPhoneNoZero.length >= 8 && lPhone.replace(/^0+/, "") === cleanPhoneNoZero);
      if (!samePhone) return false;
      const lCard = (l.idCard || "").toString().replace(/\D/g, "");
      if (state.editingLayId && l.id === state.editingLayId) return false;
      if (cleanId && lCard && lCard === cleanId) return false;
      return true;
    });
    if (dupPhoneOwner) {
      showToast(`⚠️ เบอร์โทรศัพท์ ${cleanPhone} ซ้ำกับข้อมูลของ "${dupPhoneOwner.name}" ในระบบแล้ว กรุณาใช้เบอร์อื่น`, "warning");
      document.getElementById("layPhone")?.focus();
      return;
    }
  }

  const now = getNowBangkokString();
  const primaryKeyLabel = cleanId ? `เลขบัตร: ${idCard}` : `เบอร์โทร: ${phoneRaw}`;
  const previewSrc = document.getElementById("layCardPhotoPreview")?.src || "";
  const layPhoto = state.currentLayPhoto || (previewSrc.startsWith("data:image") ? previewSrc : "");

  // 4. ตรวจสอบข้อมูลเดิมด้วย Primary Key (เลขบัตรประชาชน หรือเบอร์โทรศัพท์)
  const cleanIdNoZero = cleanId.replace(/^0+/, "");
  const cleanPhoneNoZero = cleanPhone.replace(/^0+/, "");
  const existingIndex = state.laypeople.findIndex(l => {
    const lCard = (l.idCard || "").toString().replace(/[-\s]/g, "").trim();
    const lPhone = (l.phone || "").toString().replace(/[-\s]/g, "").trim();
    if (cleanId) {
      return lCard && (lCard === cleanId || (cleanIdNoZero.length >= 6 && lCard.replace(/^0+/, "") === cleanIdNoZero));
    }
    if (cleanPhone) {
      return !lCard && lPhone && (lPhone === cleanPhone || (cleanPhoneNoZero.length >= 8 && lPhone.replace(/^0+/, "") === cleanPhoneNoZero));
    }
    return state.editingLayId && l.id === state.editingLayId;
  });

  const layId = (existingIndex !== -1 && state.laypeople[existingIndex].id)
    ? state.laypeople[existingIndex].id
    : (state.editingLayId || generateNextLayId(false));

  if (existingIndex !== -1) {
    // === UPDATE EXISTING (อัปเดตแถวเดิม ไม่สร้างแถวใหม่) ===
    const existing = state.laypeople[existingIndex];
    existing.id = layId;
    existing.idCard = idCard;
    existing.name = name;
    existing.birthday = birthday;
    existing.gender = gender;
    existing.address = address;
    existing.phone = phone;
    existing.emergencyPhone = emergencyPhone;
    if (layPhoto) existing.photo = layPhoto;
    existing.registeredAt = now;

    // กรองแถวซ้ำใน memory ให้เหลือเพียงแถวเดียว
    state.laypeople = state.laypeople.filter((l, idx) => {
      if (idx === existingIndex) return true;
      const otherId = (l.id || "").toString().trim().toLowerCase();
      return otherId !== layId.toLowerCase();
    });

    saveLocal("TEMPLE_LAY_DATA", state.laypeople);
    updateAllKpis();
    renderReportTable();

    showToast(`✓ อัปเดตข้อมูลญาติโยม (${primaryKeyLabel}) คุณ ${name} เรียบร้อยแล้ว`, "success");
    showResultPopup(
      "อัปเดตข้อมูลญาติโยมสำเร็จ!",
      name,
      [
        `<strong>Primary Key:</strong> ${primaryKeyLabel}`,
        `<strong>เวลาบันทึก:</strong> ${now}`
      ]
    );
    resetLayWorkflow();

    if (state.gasUrl) {
      callGasApi({
        action: "register_layperson",
        id: layId,
        idCard: idCard,
        name: name,
        birthday: birthday,
        gender: gender,
        address: address,
        phone: phone,
        emergencyPhone: emergencyPhone,
        photoBase64: layPhoto,
        isUpdate: true,
        registeredAt: now
      }).then(res => {
        if (res && res.status === "success") {
          showToast("อัปเดตข้อมูลญาติโยมลง Google Sheet เรียบร้อยแล้ว (ไม่เพิ่มแถวซ้ำ)", "success");
        }
      });
    }

  } else {
    // === INSERT NEW (เพิ่มแถวใหม่ด้วยรหัส layId) ===
    const newLay = {
      id: layId,
      idCard: idCard, // เว้นว่างได้
      name: name,
      birthday: birthday,
      gender: gender,
      address: address,
      phone: phone,
      emergencyPhone: emergencyPhone,
      photo: layPhoto,
      registeredAt: now
    };

    state.laypeople.unshift(newLay);
    saveLocal("TEMPLE_LAY_DATA", state.laypeople);
    updateAllKpis();
    renderReportTable();

    showToast(`✓ บันทึกและลงทะเบียนญาติโยม (${primaryKeyLabel}) คุณ ${name} สำเร็จ`, "success");
    showResultPopup(
      "ลงทะเบียนญาติโยมสำเร็จ!",
      name,
      [
        `<strong>Primary Key:</strong> ${primaryKeyLabel}`,
        `<strong>เวลาบันทึก:</strong> ${now}`
      ]
    );
    resetLayWorkflow();

    if (state.gasUrl) {
      callGasApi({
        action: "register_layperson",
        ...newLay,
        photoBase64: layPhoto,
        isUpdate: false
      }).then(res => {
        if (res && res.status === "success") {
          showToast("บันทึกข้อมูลญาติโยมลง Google Sheet สำเร็จ", "success");
        }
      });
    }
  }
}

function resetLayWorkflow() {
  clearLayForm();
}

/**
 * --------------------------------------------------------------------------
 * FLOW 3: รับใบปวารณา (ผู้มารับเงิน) (Slip Receiving & Photo)
 * --------------------------------------------------------------------------
 */
function setupSlipWorkflow() {
  renderSlipMonksTable();

  // Search filter
  document.getElementById("btnSlipSearch").addEventListener("click", () => {
    renderSlipMonksTable();
  });

  // WebCam Camera Handling
  document.getElementById("btnStartCamera").addEventListener("click", () => {
    toggleCamera();
  });

  document.getElementById("btnSnapPhoto").addEventListener("click", () => {
    snapPhoto();
  });

  // File upload input
  document.getElementById("photoFileInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        state.receiverPhotoBase64 = event.target.result;
        document.getElementById("receiverPhotoPreview").src = state.receiverPhotoBase64;
        document.getElementById("receiverPhotoPreview").style.display = "block";
        document.getElementById("webcamVideo").style.display = "none";
        document.getElementById("cameraBadge").textContent = "อัปโหลดภาพแล้ว";
        showToast("อัปโหลดรูปภาพผู้รับเรียบร้อย", "success");
      };
      reader.readAsDataURL(file);
    }
  });

  // Confirm Slip Receive Button
  document.getElementById("btnConfirmSlipReceive").addEventListener("click", () => {
    confirmSlipReceive();
  });
}

function renderSlipMonksTable() {
  const tbody = document.getElementById("slipMonksTableBody");
  tbody.innerHTML = "";

  const nameFilter = (document.getElementById("slipSearchMonk")?.value || "").toLowerCase().trim();
  const branchFilter = (document.getElementById("slipSearchBranch")?.value || "").toLowerCase().trim();
  const templeFilter = (document.getElementById("slipSearchTemple")?.value || "").toLowerCase().trim();

  // กรองเฉพาะผู้แทนของพระสงฆ์ที่มีสิทธิ์ตามคอลัมน์ K เท่านั้น
  const filtered = state.monks.filter(m => {
    const isEligible = (m.slipRight && m.slipRight.includes("มีสิทธิ์")) || m.allowSlip || ((m._colK || "").includes("มีสิทธิ์"));
    if (!isEligible) return false;

    const mName = (m.name || "").toLowerCase();
    const mBranch = (m.branch || "").toLowerCase();
    const mTemple = (m.temple || "").toLowerCase();

    const matchName = !nameFilter || mName.includes(nameFilter);
    const matchBranch = !branchFilter || mBranch.includes(branchFilter);
    const matchTemple = !templeFilter || mTemple.includes(templeFilter);

    return matchName && matchBranch && matchTemple;
  });

  const displayList = filtered.slice(0, 50); // display top 50 matches

  if (displayList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#94a3b8; padding: 1.5rem;">ไม่พบข้อมูลพระสงฆ์ผู้มีสิทธิ์ตามคอลัมน์ K ตามเงื่อนไขการค้นหา</td></tr>`;
    return;
  }

  displayList.forEach((m, idx) => {
    const tr = document.createElement("tr");
    if (state.currentSlipMonk && state.currentSlipMonk.id === m.id) {
      tr.className = "selected";
    }

    const hasSlipRecord = (state.slips || []).some(s =>
      (s.monkId && m.id && s.monkId === m.id) ||
      (s.monkName === m.name && s.temple === m.temple)
    );
    const isDelivered = m.slipStatus === "รับแล้ว" || hasSlipRecord;
    const statusHtml = isDelivered
      ? `<span class="status-badge registered" style="font-size:0.75rem;">✓ รับแล้ว</span>`
      : `<span class="status-badge pending" style="font-size:0.75rem;">ยังไม่ได้รับ</span>`;

    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td style="font-weight: 600; color: #166534;">${m.name}</td>
      <td>${m.temple}</td>
      <td>${m.branch || "-"}</td>
      <td>${m.vassa}</td>
      <td><span style="font-size:0.75rem; color:#166534; font-weight:600; background:#ecfdf5; padding:0.15rem 0.45rem; border-radius:4px; border:1px solid #bbf7d0;">✓ มีสิทธิ์</span></td>
      <td>${statusHtml}</td>
    `;

    tr.addEventListener("click", () => {
      selectMonkForSlip(m);
    });

    tbody.appendChild(tr);
  });
}

function selectMonkForSlip(monk) {
  const isEligible = (monk.slipRight && monk.slipRight.includes("มีสิทธิ์")) || monk.allowSlip || ((monk._colK || "").includes("มีสิทธิ์"));
  if (!isEligible) {
    showToast(`⚠️ พระสงฆ์รูปนี้ไม่มีสิทธิ์รับใบปวารณาตามคอลัมน์ K (เฉพาะผู้แทนของพระผู้มีสิทธิ์เท่านั้น)`, "warning");
    return;
  }

  state.currentSlipMonk = monk;
  renderSlipMonksTable();

  const existingSlip = state.slips.find(s =>
    (s.monkId && monk.id && s.monkId === monk.id) ||
    (s.monkName === monk.name && s.temple === monk.temple)
  );
  const alreadyReceived = !!existingSlip || monk.slipStatus === "รับแล้ว";

  document.getElementById("slipRecTemple").value = monk.temple;
  document.getElementById("slipRecMonkName").value = monk.name;
  document.getElementById("slipRecAmount").value = (existingSlip && existingSlip.amount > 0)
    ? existingSlip.amount
    : ((monk.amount && monk.amount > 0) ? monk.amount : "");

  // แสดงรูปเดิมถ้ามี (กรณีอัปเดต)
  const recPhoto = existingSlip ? normalizeDriveImageUrl(existingSlip.photoUrl || "") : "";
  setPhotoPreview("receiverPhotoPreview", "slipPhotoEmpty", recPhoto);
  const camBadge = document.getElementById("cameraBadge");
  if (camBadge) camBadge.textContent = recPhoto ? "รูปที่บันทึกไว้" : "ยังไม่มีรูปภาพ";

  const badgeEl = document.getElementById("slipSelectedBadge");
  if (badgeEl) {
    badgeEl.textContent = alreadyReceived ? "✓ รับแล้ว (โหมดอัปเดตข้อมูล)" : "พร้อมทำรายการรับ";
    badgeEl.className = alreadyReceived ? "status-badge registered" : "status-badge available";
  }

  const btnConfirm = document.getElementById("btnConfirmSlipReceive");
  if (btnConfirm) {
    btnConfirm.textContent = alreadyReceived ? "💾 บันทึกอัปเดตข้อมูลใบปวารณา" : "✓ ยืนยันการรับใบปวารณา";
  }

  showToast(
    alreadyReceived
      ? `พบประวัติรับใบปวารณาแล้ว: ${monk.name} (โหมดอัปเดตข้อมูล)`
      : `เลือกพระเถระผู้มีสิทธิ์: ${monk.name}`,
    alreadyReceived ? "info" : "success"
  );
}

function clearSlipSearch() {
  document.getElementById("slipSearchMonk").value = "";
  document.getElementById("slipSearchBranch").value = "";
  document.getElementById("slipSearchTemple").value = "";
  renderSlipMonksTable();
}

async function toggleCamera() {
  const video = document.getElementById("webcamVideo");
  const img = document.getElementById("receiverPhotoPreview");
  const btnStart = document.getElementById("btnStartCamera");
  const btnSnap = document.getElementById("btnSnapPhoto");

  if (state.webcamStream) {
    // Stop camera
    state.webcamStream.getTracks().forEach(track => track.stop());
    state.webcamStream = null;
    video.style.display = "none";
    img.style.display = "block";
    btnStart.textContent = "📷 เปิดกล้อง";
    btnSnap.disabled = true;
    document.getElementById("cameraBadge").textContent = "ปิดกล้องแล้ว";
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } });
    state.webcamStream = stream;
    video.srcObject = stream;
    video.style.display = "block";
    img.style.display = "none";
    const emptyEl = document.getElementById("slipPhotoEmpty");
    if (emptyEl) emptyEl.style.display = "none";
    btnStart.textContent = "🛑 ปิดกล้อง";
    btnSnap.disabled = false;
    document.getElementById("cameraBadge").textContent = "กล้องพร้อมใช้งาน";
    showToast("เปิดกล้อง WebCam สำเร็จ", "success");
  } catch (err) {
    console.error("Camera access error:", err);
    showToast("ไม่สามารถเปิดกล้องได้ หรือเบราว์เซอร์ไม่อนุญาต (ใช้รูปตัวอย่างหรืออัปโหลดไฟล์แทนได้)", "warning");
  }
}

function snapPhoto() {
  const video = document.getElementById("webcamVideo");
  const canvas = document.getElementById("photoCanvas");
  const img = document.getElementById("receiverPhotoPreview");

  if (!state.webcamStream) return;

  canvas.width = 480;
  canvas.height = 400;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  state.receiverPhotoBase64 = canvas.toDataURL("image/jpeg", 0.85);
  img.src = state.receiverPhotoBase64;
  img.style.display = "block";
  video.style.display = "none";
  const emptyEl = document.getElementById("slipPhotoEmpty");
  if (emptyEl) emptyEl.style.display = "none";

  // Stop stream after snap
  state.webcamStream.getTracks().forEach(track => track.stop());
  state.webcamStream = null;
  document.getElementById("btnStartCamera").textContent = "📷 ถ่ายใหม่";
  document.getElementById("btnSnapPhoto").disabled = true;
  document.getElementById("cameraBadge").textContent = "บันทึกภาพแล้ว";

  showToast("ถ่ายรูปผู้รับเรียบร้อยแล้ว!", "success");
}

function confirmSlipReceive() {
  if (!state.currentSlipMonk) {
    showToast("กรุณาเลือกพระเถระผู้มีสิทธิ์จากตาราง 3.2 ก่อน", "warning");
    return;
  }

  const isEligible = (state.currentSlipMonk.slipRight && state.currentSlipMonk.slipRight.includes("มีสิทธิ์")) || state.currentSlipMonk.allowSlip || ((state.currentSlipMonk._colK || "").includes("มีสิทธิ์"));
  if (!isEligible) {
    showToast("⚠️ ไม่สามารถทำรายการได้: พระสงฆ์รูปนี้ไม่มีสิทธิ์รับใบปวารณาตามคอลัมน์ K", "error");
    return;
  }

  const amount = parseInt(document.getElementById("slipRecAmount").value) || 0;
  const now = getNowBangkokString();

  // ตรวจสอบว่ารับใบปวารณาไปแล้วหรือยัง (1 รูป รับได้ 1 ครั้ง; หากมีเปลี่ยนแปลงให้เป็นการอัปเดต)
  const existingSlipIndex = state.slips.findIndex(s =>
    (s.monkId && state.currentSlipMonk.id && s.monkId === state.currentSlipMonk.id) ||
    (s.monkName === state.currentSlipMonk.name && s.temple === state.currentSlipMonk.temple)
  );
  const isUpdate = existingSlipIndex !== -1 || state.currentSlipMonk.slipStatus === "รับแล้ว";
  const txId = (existingSlipIndex !== -1 && state.slips[existingSlipIndex].txId)
    ? state.slips[existingSlipIndex].txId
    : ("TX" + Date.now().toString().slice(-6));

  const slipRecord = {
    txId: txId,
    monkId: state.currentSlipMonk.id,
    monkName: state.currentSlipMonk.name,
    temple: state.currentSlipMonk.temple,
    branch: state.currentSlipMonk.branch || "-",
    vassa: state.currentSlipMonk.vassa,
    amount: amount,
    receiverName: "-",
    receiverPhone: "-",
    status: "รับแล้ว",
    receivedAt: now,
    photoUrl: state.receiverPhotoBase64
      ? state.receiverPhotoBase64
      : ((existingSlipIndex !== -1 && state.slips[existingSlipIndex].photoUrl) ? state.slips[existingSlipIndex].photoUrl : "")
  };

  // Update monk status
  state.currentSlipMonk.slipStatus = "รับแล้ว";
  state.currentSlipMonk.amount = amount;
  saveLocal("TEMPLE_MONKS_DATA", state.monks);

  if (existingSlipIndex !== -1) {
    state.slips[existingSlipIndex] = slipRecord;
    // กรองรายการซ้ำเดิมของพระรูปนี้ให้เหลือเพียง 1 รายการ
    state.slips = state.slips.filter((s, idx) =>
      idx === existingSlipIndex || (s.monkId !== state.currentSlipMonk.id && s.monkName !== state.currentSlipMonk.name)
    );
  } else {
    state.slips.unshift(slipRecord);
  }
  saveLocal("TEMPLE_SLIPS_DATA", state.slips);

  updateAllKpis();
  renderSlipMonksTable();
  renderReportTable();

  showToast(
    isUpdate
      ? `✓ อัปเดตข้อมูลใบปวารณา จำนวน ${amount.toLocaleString()} บาท เรียบร้อย (ไม่สร้างรายการซ้ำ)`
      : `ยืนยันการรับใบปวารณา จำนวน ${amount.toLocaleString()} บาท เรียบร้อย!`,
    "success"
  );
  showResultPopup(
    isUpdate ? "อัปเดตข้อมูลใบปวารณาสำเร็จ!" : "บันทึกรับใบปวารณาสำเร็จ!",
    state.currentSlipMonk.name,
    [
      `<strong>วัด:</strong> ${state.currentSlipMonk.temple || "-"}`,
      `<strong>สาขา:</strong> ${state.currentSlipMonk.branch || "-"}`,
      `<strong>จำนวนปัจจัย:</strong> ${amount > 0 ? amount.toLocaleString() + " บาท" : "-"}`,
      `<strong>เวลาบันทึก:</strong> ${now}`
    ]
  );

  // Send to Google Sheets
  if (state.gasUrl) {
    callGasApi({
      action: "receive_slip",
      txId: txId,
      isUpdate: isUpdate,
      monkId: state.currentSlipMonk.id,
      monkName: state.currentSlipMonk.name,
      temple: state.currentSlipMonk.temple,
      branch: state.currentSlipMonk.branch || "",
      vassa: state.currentSlipMonk.vassa,
      amount: amount,
      receiverName: "-",
      receiverPhone: "-",
      photoBase64: state.receiverPhotoBase64
    }).then(res => {
      if (res && res.status === "success") {
        showToast(isUpdate ? "อัปเดตข้อมูลใบปวารณาใน Google Sheet เรียบร้อย" : "บันทึกข้อมูลใบปวารณาลง Google Sheet เรียบร้อย", "success");
      }
    });
  }

  resetSlipWorkflow();
}

function resetSlipWorkflow() {
  state.currentSlipMonk = null;
  state.receiverPhotoBase64 = "";
  document.getElementById("slipRecTemple").value = "";
  document.getElementById("slipRecMonkName").value = "";
  document.getElementById("slipRecAmount").value = "";
  document.getElementById("slipSelectedBadge").textContent = "รอเลือกพระเถระ";
  document.getElementById("slipSelectedBadge").className = "status-badge available";
  const btnConfirm = document.getElementById("btnConfirmSlipReceive");
  if (btnConfirm) btnConfirm.textContent = "✓ ยืนยันการรับใบปวารณา";
  setPhotoPreview("receiverPhotoPreview", "slipPhotoEmpty", "");
  const camBadge = document.getElementById("cameraBadge");
  if (camBadge) camBadge.textContent = "ยังไม่มีรูปภาพ";
  renderSlipMonksTable();
}

/**
 * --------------------------------------------------------------------------
 * FLOW 4: รายงานสรุป & แดชบอร์ด (Report & Dashboard)
 * --------------------------------------------------------------------------
 */
function updateAllKpis() {
  const totalMonks = state.monks.length;
  const registeredMonks = state.monks.filter(m => m.status === "ลงทะเบียนแล้ว").length;
  const walkinCount = state.walkinMonks.length;
  const layCount = state.laypeople.length;

  const totalSlipAmount = state.slips.reduce((sum, s) => sum + (s.amount || 0), 0);
  const slipCount = state.slips.length;

  // Header and Banner Counters
  const monksTotalElem = document.getElementById("monksTotalCount");
  if (monksTotalElem) monksTotalElem.textContent = totalMonks;

  const monkDbInline = document.getElementById("monkDbCountInline");
  if (monkDbInline) monkDbInline.textContent = totalMonks;

  ["settingsMonksCountTitle", "settingsMonksCountDesc", "settingsMonksCountBtn"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = totalMonks;
  });

  const monksRegElem = document.getElementById("monksRegisteredCount");
  if (monksRegElem) monksRegElem.textContent = registeredMonks;

  const layRegElem = document.getElementById("layRegisteredCount");
  if (layRegElem) layRegElem.textContent = layCount;

  const slipDelivElem = document.getElementById("slipDeliveredCount");
  if (slipDelivElem) slipDelivElem.textContent = slipCount;

  const slipAmtElem = document.getElementById("slipTotalAmount");
  if (slipAmtElem) slipAmtElem.textContent = totalSlipAmount.toLocaleString();

  // Tab 4 KPI Cards
  const kpiMonkTotal = document.getElementById("kpiMonkTotal");
  if (kpiMonkTotal) kpiMonkTotal.textContent = totalMonks;

  const kpiMonkRegistered = document.getElementById("kpiMonkRegistered");
  if (kpiMonkRegistered) kpiMonkRegistered.textContent = `ลงทะเบียนแล้ว ${registeredMonks} รูป`;

  const kpiMonkWalkin = document.getElementById("kpiMonkWalkin");
  if (kpiMonkWalkin) kpiMonkWalkin.textContent = walkinCount;

  const kpiLayTotal = document.getElementById("kpiLayTotal");
  if (kpiLayTotal) kpiLayTotal.textContent = layCount;

  const kpiSlipAmount = document.getElementById("kpiSlipAmount");
  if (kpiSlipAmount) kpiSlipAmount.textContent = `${totalSlipAmount.toLocaleString()} บาท`;

  const kpiSlipCount = document.getElementById("kpiSlipCount");
  if (kpiSlipCount) kpiSlipCount.textContent = `จ่ายแล้ว ${slipCount} รายการ`;
}

function switchReportSubTab(type) {
  state.activeReportTab = type;
  document.getElementById("btnFilterMonks").className = type === 'monks' ? 'btn btn-secondary btn-sm active-filter' : 'btn btn-secondary btn-sm';
  document.getElementById("btnFilterWalkin").className = type === 'walkin' ? 'btn btn-secondary btn-sm active-filter' : 'btn btn-secondary btn-sm';
  document.getElementById("btnFilterLay").className = type === 'lay' ? 'btn btn-secondary btn-sm active-filter' : 'btn btn-secondary btn-sm';
  document.getElementById("btnFilterSlips").className = type === 'slips' ? 'btn btn-secondary btn-sm active-filter' : 'btn btn-secondary btn-sm';
  renderReportTable();
}

function renderReportTable() {
  const thead = document.getElementById("reportTableHead");
  const tbody = document.getElementById("reportTableBody");
  const search = (document.getElementById("reportSearchInput")?.value || "").toLowerCase().trim();

  thead.innerHTML = "";
  tbody.innerHTML = "";

  if (state.activeReportTab === "monks") {
    thead.innerHTML = `
      <tr>
        <th style="width:50px;">ลำดับ</th>
        <th>รหัส</th>
        <th>ชื่อ / ฉายา</th>
        <th>วัด</th>
        <th>สาขา</th>
        <th>จังหวัด</th>
        <th>พรรษา</th>
        <th>ที่พัก / ของชำร่วย</th>
        <th>สถานะลงทะเบียน</th>
        <th>สถานะรับของชำร่วย</th>
        <th>ผู้รับของชำร่วยแทน (คอลัมน์ Q)</th>
        <th>เวลาลงทะเบียน</th>
      </tr>
    `;

    const filtered = state.monks.filter(m => {
      const proxyInfo = findProxyWalkinForInvitedMonk(m);
      const souvSt = (m.status === "ลงทะเบียนแล้ว" || m.souvenirStatus === "รับของชำร่วยแล้ว" || proxyInfo.proxyName !== "") ? "รับของชำร่วยแล้ว" : "ยังไม่ได้รับ";
      const hay = `${m.id || ""} ${m.name || ""} ${m.temple || ""} ${m.branch || ""} ${m.province || ""} ${m.hotel || ""} ${m.souvenirType || ""} ${m.status || ""} ${souvSt} ${proxyInfo.proxyName || ""}`.toLowerCase();
      return !search || hay.includes(search);
    });

    filtered.slice(0, 500).forEach((m, idx) => {
      const proxyInfo = findProxyWalkinForInvitedMonk(m);
      const proxyName = proxyInfo.proxyName;
      const isReg = m.status === "ลงทะเบียนแล้ว";
      const isSouv = isReg || m.souvenirStatus === "รับของชำร่วยแล้ว" || proxyName !== "";
      const hotelSouvText = formatHotelWithSouvenir(m.hotel, m.souvenirType) || "-";
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><code>${m.id}</code></td>
        <td style="font-weight:600;">${m.name || '-'}</td>
        <td>${m.temple || '-'}</td>
        <td>${m.branch || '-'}</td>
        <td>${m.province || '-'}</td>
        <td>${m.vassa || 0}</td>
        <td>${hotelSouvText}</td>
        <td><span class="status-badge ${isReg ? 'registered' : 'available'}">${m.status}</span></td>
        <td><span class="status-badge ${isSouv ? 'registered' : 'available'}">${isSouv ? 'รับของชำร่วยแล้ว' : 'ยังไม่ได้รับ'}</span></td>
        <td style="color: ${proxyName ? '#92400e' : '#94a3b8'}; font-weight: ${proxyName ? '600' : '400'};">${proxyName || '-'}</td>
        <td>${formatBangkokDateTime(m.registeredAt) || '-'}</td>
      `;
      tbody.appendChild(tr);
    });
  }
  else if (state.activeReportTab === "walkin") {
    thead.innerHTML = `
      <tr>
        <th style="width:50px;">ลำดับ</th>
        <th>รหัส</th>
        <th>ชื่อ / ฉายา</th>
        <th>วัดต้นสังกัด</th>
        <th>พรรษา</th>
        <th>จังหวัด</th>
        <th>เบอร์โทร</th>
        <th>สิทธิ์รับของที่ระลึก</th>
        <th>รับแทน (พระนิมนต์)</th>
        <th>รับแทน (นอกรายชื่อ)</th>
        <th>เวลาลงทะเบียน</th>
      </tr>
    `;

    const filteredWalkin = state.walkinMonks.filter(m => {
      const eligLabel = m.souvenirEligible ? "มีสิทธิ์ได้รับของที่ระลึก" : "";
      const hay = `${m.id || ""} ${m.name || ""} ${m.temple || ""} ${m.province || ""} ${m.phone || ""} ${eligLabel} ${m.proxyForName || ""} ${m.proxyForWalkinName || ""}`.toLowerCase();
      return !search || hay.includes(search);
    });

    filteredWalkin.forEach((m, idx) => {
      const tr = document.createElement("tr");
      const eligBadge = m.souvenirEligible
        ? `<span class="status-badge registered">✓ มีสิทธิ์</span>`
        : `<span style="color:#94a3b8;">-</span>`;
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><code>${m.id}</code></td>
        <td style="font-weight:600;">${m.name}</td>
        <td>${m.temple}</td>
        <td>${m.vassa}</td>
        <td>${m.province}</td>
        <td>${m.phone}</td>
        <td>${eligBadge}</td>
        <td style="color: ${m.proxyForName ? '#92400e' : '#94a3b8'}; font-weight: ${m.proxyForName ? '600' : '400'};">${m.proxyForName || '-'}</td>
        <td style="color: ${m.proxyForWalkinName ? '#92400e' : '#94a3b8'}; font-weight: ${m.proxyForWalkinName ? '600' : '400'};">${m.proxyForWalkinName || '-'}</td>
        <td>${formatBangkokDateTime(m.registeredAt) || '-'}</td>
      `;
      tbody.appendChild(tr);
    });
  }
  else if (state.activeReportTab === "lay") {
    thead.innerHTML = `
      <tr>
        <th style="width:50px;">ลำดับ</th>
        <th>รหัส</th>
        <th>ชื่อ - นามสกุล</th>
        <th>เลขบัตรประชาชน</th>
        <th>เพศ</th>
        <th>ที่อยู่</th>
        <th>เบอร์โทรศัพท์</th>
        <th>เบอร์ฉุกเฉิน</th>
        <th>เวลาลงทะเบียน</th>
      </tr>
    `;

    state.laypeople.forEach((l, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><code>${l.id}</code></td>
        <td style="font-weight:600;">${l.name}</td>
        <td>${l.idCard}</td>
        <td>${l.gender}</td>
        <td>${l.address}</td>
        <td>${l.phone}</td>
        <td>${l.emergencyPhone}</td>
        <td>${formatBangkokDateTime(l.registeredAt) || '-'}</td>
      `;
      tbody.appendChild(tr);
    });
  }
  else if (state.activeReportTab === "slips") {
    thead.innerHTML = `
      <tr>
        <th style="width:50px;">ลำดับ</th>
        <th>รหัสใบเสร็จ</th>
        <th>ชื่อพระ / ฉายา</th>
        <th>วัด</th>
        <th>สาขา</th>
        <th>จำนวนปัจจัย</th>
        <th>เวลาที่รับ</th>
      </tr>
    `;

    state.slips.forEach((s, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><code>${s.txId}</code></td>
        <td style="font-weight:600;">${s.monkName}</td>
        <td>${s.temple}</td>
        <td>${s.branch || "-"}</td>
        <td style="font-weight:700; color:#166534;">${(s.amount && s.amount > 0) ? `${s.amount.toLocaleString()} บาท` : "-"}</td>
        <td>${formatBangkokDateTime(s.receivedAt) || '-'}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  // Quick listener for search
  const searchInput = document.getElementById("reportSearchInput");
  if (searchInput && !searchInput.dataset.hasListener) {
    searchInput.dataset.hasListener = "true";
    searchInput.addEventListener("input", () => {
      renderReportTable();
    });
  }
}

function exportDataToCsv() {
  let csvContent = "\uFEFF"; // UTF-8 BOM for Excel Thai text support
  let filename = "";

  if (state.activeReportTab === "monks") {
    filename = "รายนามพระสงฆ์ที่นิมนต์.csv";
    csvContent += "รหัส,ชื่อ_ฉายา,วัด,สาขา,จังหวัด,พรรษา,ที่พัก,ประเภทของชำร่วย,ที่พัก_ของที่ระลึก,สถานะลงทะเบียน,สถานะรับของชำร่วย,ผู้รับของชำร่วยแทน,เวลาลงทะเบียน\n";
    state.monks.forEach(m => {
      const proxyName = findProxyWalkinForInvitedMonk(m).proxyName;
      const isSouv = (m.status === "ลงทะเบียนแล้ว" || m.souvenirStatus === "รับของชำร่วยแล้ว" || proxyName !== "") ? "รับของชำร่วยแล้ว" : "ยังไม่ได้รับ";
      const combined = formatHotelWithSouvenir(m.hotel, m.souvenirType);
      csvContent += `"${m.id}","${m.name || ''}","${m.temple || ''}","${m.branch || ''}","${m.province || ''}","${m.vassa || 0}","${m.hotel || ''}","${m.souvenirType || ''}","${combined}","${m.status}","${isSouv}","${proxyName}","${formatBangkokDateTime(m.registeredAt) || ''}"\n`;
    });
  } else if (state.activeReportTab === "walkin") {
    filename = "ลงทะเบียนพระนอกรายชื่อ.csv";
    csvContent += "รหัส,ชื่อ_ฉายา,วัด,พรรษา,จังหวัด,เบอร์โทรศัพท์,สิทธิ์รับของที่ระลึก,รับแทนพระที่นิมนต์,รับแทนพระนอกรายชื่ออื่น,เวลาลงทะเบียน\n";
    state.walkinMonks.forEach(m => {
      const eligText = m.souvenirEligible ? "มีสิทธิ์ได้รับของที่ระลึก" : "-";
      csvContent += `"${m.id}","${m.name || ''}","${m.temple || ''}","${m.vassa || 0}","${m.province || ''}","${m.phone || ''}","${eligText}","${m.proxyForName || ''}","${m.proxyForWalkinName || ''}","${formatBangkokDateTime(m.registeredAt) || ''}"\n`;
    });
  } else if (state.activeReportTab === "lay") {
    filename = "ลงทะเบียนญาติโยม.csv";
    csvContent += "รหัส,ชื่อ_นามสกุล,เลขบัตรประชาชน,เพศ,ที่อยู่,เบอร์โทร,เบอร์ฉุกเฉิน,เวลาลงทะเบียน\n";
    state.laypeople.forEach(l => {
      csvContent += `"${l.id}","${l.name}","${l.idCard}","${l.gender}","${l.address}","${l.phone}","${l.emergencyPhone}","${formatBangkokDateTime(l.registeredAt) || ''}"\n`;
    });
  } else if (state.activeReportTab === "slips") {
    filename = "บันทึกการรับใบปวารณา.csv";
    csvContent += "รหัสรายการ,ชื่อพระ,ชื่อวัด,สาขา,จำนวนปัจจัย,เวลาที่รับ\n";
    state.slips.forEach(s => {
      csvContent += `"${s.txId}","${s.monkName}","${s.temple}","${s.branch || ''}","${s.amount}","${formatBangkokDateTime(s.receivedAt) || ''}"\n`;
    });
  }

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  showToast(`ส่งออกข้อมูลเป็นไฟล์ ${filename} เรียบร้อย`, "success");
}

/**
 * --------------------------------------------------------------------------
 * FLOW 5: ตั้งค่า Google Sheets (Settings & Live Sync)
 * --------------------------------------------------------------------------
 */
function setupSettingsWorkflow() {
  document.getElementById("btnSaveGasUrl").addEventListener("click", () => {
    const url = document.getElementById("settingsGasUrl").value.trim();
    if (!url) {
      localStorage.removeItem("TEMPLE_GAS_URL");
      state.gasUrl = "";
      updateGasStatusUI(false, "โหมดออฟไลน์ / Local Data");
      showToast("ล้างการเชื่อมต่อ Google Sheets กลับสู่โหมดออฟไลน์", "info");
      return;
    }
    state.gasUrl = url;
    localStorage.setItem("TEMPLE_GAS_URL", url);
    showToast("บันทึก URL เว็บแอป Google Apps Script เรียบร้อย", "success");
    testGasConnection();
  });

  document.getElementById("btnTestGasUrl").addEventListener("click", () => {
    testGasConnection();
  });

  document.getElementById("btnPushMonksToSheet").addEventListener("click", () => {
    pushMonksToGoogleSheet();
  });
}

async function testGasConnection(silent = false) {
  const url = state.gasUrl || document.getElementById("settingsGasUrl").value.trim();
  const statusBox = document.getElementById("gasConnectionStatus");

  if (!url) {
    if (!silent) showToast("กรุณาระบุ Web App URL ก่อนทดสอบ", "warning");
    return;
  }

  if (statusBox) {
    statusBox.style.display = "block";
    statusBox.style.background = "#fef3c7";
    statusBox.style.color = "#92400e";
    statusBox.textContent = "กำลังทดสอบเชื่อมต่อไปยัง Google Sheets...";
  }

  try {
    // Add ping action
    const testUrl = url.includes("?") ? `${url}&action=ping` : `${url}?action=ping`;
    const res = await fetch(testUrl, { method: "GET", mode: "cors" });
    const json = await res.json();

    if (json && json.status === "success") {
      updateGasStatusUI(true, "เชื่อมต่อ Google Sheet สำเร็จ (Live Sync)");
      if (statusBox) {
        statusBox.style.background = "#ecfdf5";
        statusBox.style.color = "#065f46";
        statusBox.innerHTML = `✓ <strong>เชื่อมต่อสำเร็จ!</strong> ฐานข้อมูล: ${json.sheetName || 'Google Sheets พร้อมใช้งาน'}`;
      }
      if (!silent) showToast("เชื่อมต่อ Google Sheets สำเร็จเรียบร้อย!", "success");
      return true;
    } else {
      throw new Error(json.message || "Failed");
    }
  } catch (err) {
    console.warn("GAS Ping Warning (may need deployment check):", err);
    updateGasStatusUI(false, "โหมดออฟไลน์ / ตรวจสอบสิทธิ์ Apps Script");
    if (statusBox) {
      statusBox.style.background = "#fff1f2";
      statusBox.style.color = "#9f1239";
      statusBox.innerHTML = `✕ <strong>ไม่สามารถเชื่อมต่อได้:</strong> โปรดตรวจสอบว่าตอน Deploy Apps Script ได้เลือก 'ใครมีสิทธิ์เข้าถึง: ทุกคน (Anyone)' หรือยัง`;
    }
    if (!silent) showToast("ไม่สามารถเชื่อมต่อ Google Sheets ได้ ตรวจสอบสิทธิ์การเข้าถึง", "error");
    return false;
  }
}

// Background Realtime Sync Engine (ทุก 6 วินาที อัตโนมัติเบื้องหลัง)
let realtimeSyncInterval = 6;
let realtimeCountdownTimer = null;
let isRealtimeSyncing = false;

function initRealtimeSync() {
  // ซิงก์ทันทีเมื่อผู้ใช้สลับกลับมาที่หน้าต่างนี้ (Tab Focus / Visibility Change)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.gasUrl && !isRealtimeSyncing) {
      fetchLiveDataFromSheet(false);
    }
  });

  window.addEventListener("focus", () => {
    if (state.gasUrl && !isRealtimeSyncing) {
      fetchLiveDataFromSheet(false);
    }
  });

  startRealtimeSync();
}

function startRealtimeSync() {
  stopRealtimeSync();
  realtimeCountdownTimer = setInterval(() => {
    if (!isRealtimeSyncing && state.gasUrl) {
      fetchLiveDataFromSheet(false);
    }
  }, realtimeSyncInterval * 1000);
}

function stopRealtimeSync() {
  if (realtimeCountdownTimer) {
    clearInterval(realtimeCountdownTimer);
    realtimeCountdownTimer = null;
  }
}

window.triggerImmediateSync = function (showFeedback = false) {
  return fetchLiveDataFromSheet(showFeedback);
};

/**
 * ดึงข้อมูลสดล่าสุดจาก Google Sheet ทั้ง 4 แผ่นงาน
 */
async function fetchLiveDataFromSheet(notify = false) {
  if (!state.gasUrl) return;
  if (isRealtimeSyncing) return;
  isRealtimeSyncing = true;

  if (notify) showToast("กำลังดึงข้อมูลล่าสุดจาก Google Sheets...", "info");

  try {
    const testUrl = state.gasUrl.includes("?") ? `${state.gasUrl}&action=get_all_data` : `${state.gasUrl}?action=get_all_data`;
    const res = await fetch(testUrl, { method: "GET", mode: "cors" });
    const json = await res.json();
    if (json && json.status === "success") {
      // เตรียมข้อมูลพระนอกรายชื่อก่อน เพื่อใช้ตรวจสอบรายชื่อพระนิมนต์ที่มีผู้รับของชำร่วยแทนแล้ว
      let proxyByTargetMap = new Map();
      if (Array.isArray(json.walkinMonks)) {
        const localWalkinMap = {};
        (state.walkinMonks || []).forEach(lw => {
          const lc = (lw.idCard || "").toString().replace(/[-\s]/g, "").trim();
          if (lc) localWalkinMap[lc] = lw;
          if (lw.id) localWalkinMap[lw.id] = lw;
        });

        const uniqueWalkins = [];
        const seenCards = new Set();
        const seenIds = new Set();

        json.walkinMonks.forEach(w => {
          const rawCard = (w["เลขบัตรประชาชน"] || w.idCard || "").toString();
          const cleanCard = rawCard.replace(/[-\s]/g, "").trim();
          const wId = (w["รหัส"] || w.id || "").toString().trim();

          // ตรวจสอบความซ้ำซ้อนโดยยึดเลขบัตรประชาชนเป็น Primary Key
          if (cleanCard && cleanCard.length >= 10 && !cleanCard.includes("x")) {
            if (seenCards.has(cleanCard)) return; // ข้ามแถวที่เลขบัตรซ้ำ
            seenCards.add(cleanCard);
          } else if (wId) {
            if (seenIds.has(wId)) return;
            seenIds.add(wId);
          }

          const localPrev = localWalkinMap[cleanCard] || localWalkinMap[wId] || null;
          const rawSheetPhoto = w["ลิงก์รูปถ่าย"] || w["รูปถ่าย"] || w["รูป"] || w._colJ || w.photoUrl || w.photo || "";
          const photoCandidate = (rawSheetPhoto && (String(rawSheetPhoto).startsWith("http") || String(rawSheetPhoto).startsWith("data:image")))
            ? normalizeDriveImageUrl(rawSheetPhoto)
            : (localPrev?.photo || "");

          // อ้างอิงคอลัมน์ K (ชื่อพระที่รับแทน) จาก Google Sheet เป็นหลัก: หากในชีตลบออกเป็นค่าว่าง ต้องล้างค่าแคชเดิมด้วย
          const hasSheetProxyCol = (w._colK !== undefined && w._colK !== null)
            || Object.prototype.hasOwnProperty.call(w, "ชื่อพระที่รับแทน")
            || Object.prototype.hasOwnProperty.call(w, "รับแทนพระ");
          const rawSheetProxy = (w["ชื่อพระที่รับแทน"] !== undefined && w["ชื่อพระที่รับแทน"] !== null)
            ? w["ชื่อพระที่รับแทน"]
            : ((w._colK !== undefined && w._colK !== null) ? w._colK : (w["รับแทนพระ"] ?? w.proxyForName ?? ""));
          const sheetProxyName = hasSheetProxyCol
            ? String(rawSheetProxy || "").trim()
            : String(rawSheetProxy || localPrev?.proxyForName || "").trim();
          const resolvedProxyId = sheetProxyName
            ? (localPrev && (localPrev.proxyForName || "").trim() === sheetProxyName ? (localPrev.proxyForId || "") : "")
            : "";

          const hasSheetEligibleCol = (w._colL !== undefined && w._colL !== null)
            || Object.prototype.hasOwnProperty.call(w, "สิทธิ์รับของที่ระลึก (นอกรายชื่อ)");
          const rawSheetEligible = (w["สิทธิ์รับของที่ระลึก (นอกรายชื่อ)"] !== undefined && w["สิทธิ์รับของที่ระลึก (นอกรายชื่อ)"] !== null)
            ? w["สิทธิ์รับของที่ระลึก (นอกรายชื่อ)"]
            : (w._colL ?? w.souvenirEligible ?? "");
          const sheetEligibleStr = String(rawSheetEligible || "").trim();
          const hasSouvenirEligible = hasSheetEligibleCol
            ? (sheetEligibleStr !== "" && sheetEligibleStr !== "false" && sheetEligibleStr !== "-")
            : !!localPrev?.souvenirEligible;

          const hasSheetProxyWalkinCol = (w._colM !== undefined && w._colM !== null)
            || Object.prototype.hasOwnProperty.call(w, "รับแทนพระนอกรายชื่ออื่น");
          const rawSheetProxyWalkin = (w["รับแทนพระนอกรายชื่ออื่น"] !== undefined && w["รับแทนพระนอกรายชื่ออื่น"] !== null)
            ? w["รับแทนพระนอกรายชื่ออื่น"]
            : (w._colM ?? w.proxyForWalkinName ?? "");
          const sheetProxyWalkinName = hasSheetProxyWalkinCol
            ? String(rawSheetProxyWalkin || "").trim()
            : String(rawSheetProxyWalkin || localPrev?.proxyForWalkinName || "").trim();

          uniqueWalkins.push({
            id: wId,
            idCard: rawCard,
            name: w["ชื่อ / ฉายา"] || w.name || "",
            temple: w["ชื่อวัด"] || w.temple || "",
            vassa: w["พรรษา"] || w.vassa || 0,
            province: w["จังหวัด"] || w.province || "ไม่ระบุ",
            phone: w["เบอร์โทรศัพท์"] || w["เบอร์โทร"] || w.phone || "-",
            proxyForName: sheetProxyName,
            proxyForId: resolvedProxyId,
            souvenirEligible: hasSouvenirEligible,
            proxyForWalkinName: sheetProxyWalkinName,
            photo: photoCandidate,
            status: w["สถานะลงทะเบียน"] || w["สถานะ"] || "ลงทะเบียนแล้ว",
            registeredAt: formatBangkokDateTime(w["เวลาที่ลงทะเบียน"] || w["เวลาลงทะเบียน"] || w.registeredAt || "")
          });
        });

        state.walkinMonks = uniqueWalkins;
        saveLocal("TEMPLE_WALKIN_DATA", state.walkinMonks);
        populateWalkinOtherDatalist();
        proxyByTargetMap = buildProxyReceivedMap(state.walkinMonks);
      }

      // 1. พระสงฆ์ที่นิมนต์
      if (json.monks && json.monks.length > 0) {
        const sampleName = json.monks[0]["ชื่อ / ฉายา"] || json.monks[0].name || "";
        if (!sampleName.includes("???")) {
          const localInvitedPhotoMap = {};
          state.monks.forEach(lm => {
            const p = (lm.photo || "").toString().trim();
            if (p && !p.startsWith("=IMAGE") && !p.includes("monk_avatar.jpg")) {
              if (lm.id) localInvitedPhotoMap[lm.id] = p;
              const lk = (lm.name || "").toString().trim();
              if (lk) localInvitedPhotoMap[lk] = p;
            }
          });
          const resolveInvitedPhoto = (rawSheet, seedPhoto, idKey, nameKey) => {
            const cleaned = (rawSheet || "").toString().trim();
            if (cleaned && !cleaned.startsWith("=IMAGE") && !cleaned.includes("monk_avatar.jpg")) {
              return normalizeDriveImageUrl(cleaned);
            }
            if (seedPhoto && !seedPhoto.includes("monk_avatar.jpg")) {
              return seedPhoto;
            }
            return localInvitedPhotoMap[idKey] || localInvitedPhotoMap[nameKey] || "";
          };

          const seedList = window.INITIAL_MONKS_DATA || [];
          const seedByName = {};
          seedList.forEach(sm => {
            const k = (sm.name || "").toString().trim();
            if (k) seedByName[k] = sm;
          });

          if (seedList.length > 0 && json.monks.length < seedList.length) {
            // กรณี Google Sheet ยังเป็นชุดเก่า (เช่น 422 รูป) ยังไม่ได้กดอัปโหลดชุด 463 รูป (1 ธันวาคม 69):
            // ยึดโครงสร้าง 463 รูปจาก 1 ธันวาคม 69 เป็นหลัก และผสานสถานะการลงทะเบียนจาก Google Sheet ตามชื่อพระ
            const liveByName = {};
            json.monks.forEach(lm => {
              const lk = (lm["ชื่อ / ฉายา"] || lm.name || "").toString().trim();
              if (lk) liveByName[lk] = lm;
            });

            state.monks = seedList.map((im, idx) => {
              const nameKey = (im.name || "").toString().trim();
              const live = nameKey ? liveByName[nameKey] : null;
              const matchedProxy = nameKey ? proxyByTargetMap.get(nameKey) : null;
              const livePhotoRaw = live
                ? (live._colR || live["ลิงก์รูปถ่าย"] || live["รูปถ่าย"] || live["รูป"] || live["ภาพ"] || "")
                : "";
              const realPhoto = resolveInvitedPhoto(livePhotoRaw, im.photo, im.id, nameKey);

              if (!live) {
                const proxyReceiverName = (matchedProxy && matchedProxy.name) ? matchedProxy.name.toString().trim() : "";
                return {
                  ...im,
                  photo: realPhoto,
                  souvenirProxyBy: proxyReceiverName,
                  souvenirStatus: proxyReceiverName ? "รับของชำร่วยแล้ว" : (im.souvenirStatus || "ยังไม่ได้รับ")
                };
              }

              const st = (live["สถานะลงทะเบียน"] || live["สถานะการลงทะเบียน"] || live.status || "").toString().trim();
              const isReg = (st === "ลงทะเบียนแล้ว");
              const sl = (live["สถานะรับใบปวารณา"] || live["สถานะใบปวารณา"] || live.slipStatus || "").toString().trim();
              const rawSouvSt = (live._colP !== undefined && live._colP !== null) ? live._colP : (live["สถานะรับของชำร่วย"] ?? live.souvenirStatus ?? "");
              const rawSheetColQ = (live._colQ !== undefined && live._colQ !== null)
                ? live._colQ
                : (live["ผู้รับของชำร่วยแทน"] ?? live["พระที่รับแทน"] ?? live.souvenirProxyBy ?? "");
              const sheetColQ = (rawSheetColQ && String(rawSheetColQ) !== "#N/A") ? String(rawSheetColQ).trim() : "";
              const proxyReceiverName = (matchedProxy && matchedProxy.name) ? matchedProxy.name.toString().trim() : sheetColQ;
              const isSouvDone = isReg || String(rawSouvSt).trim() === "รับของชำร่วยแล้ว" || proxyReceiverName !== "";

              const rawLiveHotel = ((live._colJ !== undefined && live._colJ !== null) ? live._colJ : (live["ที่พัก / โรงแรม"] || "")).toString().trim();
              const cleanLiveHotel = (rawLiveHotel === "#N/A" || rawLiveHotel.toLowerCase() === "null") ? "" : rawLiveHotel;
              const rawLivePhone = (live["เบอร์โทรศัพท์"] || live.phone || "").toString().trim();
              const cleanLivePhone = (rawLivePhone === "-" || rawLivePhone.toLowerCase() === "null") ? "" : rawLivePhone;

              return {
                ...im,
                idCard: live["เลขบัตรประชาชน"] ? live["เลขบัตรประชาชน"].toString() : (im.idCard || ""),
                photo: realPhoto,
                phone: (isReg && cleanLivePhone) ? cleanLivePhone : (im.phone || cleanLivePhone),
                hotel: (isReg && cleanLiveHotel) ? cleanLiveHotel : (im.hotel || cleanLiveHotel),
                souvenirType: (live["ประเภทของชำร่วย"] || live._colO || im.souvenirType || "").toString().trim(),
                souvenirStatus: isSouvDone ? "รับของชำร่วยแล้ว" : "ยังไม่ได้รับ",
                souvenirProxyBy: proxyReceiverName,
                status: isReg ? "ลงทะเบียนแล้ว" : "ยังไม่ลงทะเบียน",
                slipStatus: (sl === "รับแล้ว") ? "รับแล้ว" : "ยังไม่ได้รับ",
                registeredAt: isReg ? formatBangkokDateTime(live["เวลาที่ลงทะเบียน"] || live.registeredAt || "") : ""
              };
            });
          } else {
            // กรณี Google Sheet อัปเดตเป็นฐานข้อมูลล่าสุดครบถ้วนแล้ว
            state.monks = json.monks.map((m, idx) => {
              const mId = m["รหัส"] || m.id;
              const mName = (m["ชื่อ / ฉายา"] || m.name || "").toString().trim();
              const seedMatch = mName ? seedByName[mName] : null;
              const matchedProxy = mName ? proxyByTargetMap.get(mName) : null;
              const sheetPhotoRaw = m._colR || m["ลิงก์รูปถ่าย"] || m["รูปถ่าย"] || m["รูป"] || m["ภาพ"] || "";
              const realPhoto = resolveInvitedPhoto(sheetPhotoRaw, seedMatch ? seedMatch.photo : "", mId, mName);

              const rawColJ = (m._colJ !== undefined && m._colJ !== null) ? m._colJ : m["ที่พัก / โรงแรม"];
              const rawHotel = (rawColJ !== undefined && rawColJ !== null) ? rawColJ.toString().trim() : "";
              const cleanHotel = (rawHotel === "#N/A" || rawHotel === "0" || rawHotel.toLowerCase() === "null") ? "" : rawHotel;

              const rawColK = (m._colK !== undefined && m._colK !== null) ? m._colK : m["สิทธิ์รับใบปวารณา"];
              const rawSlip = (rawColK !== undefined && rawColK !== null) ? rawColK.toString().trim() : "";
              const cleanSlip = (rawSlip === "#N/A" || rawSlip.toLowerCase() === "null") ? "" : rawSlip;

              const rawColO = (m._colO !== undefined && m._colO !== null && m._colO !== "") ? m._colO : (m["ประเภทของชำร่วย"] || m["ของชำร่วย"] || m.souvenirType || seedMatch?.souvenirType || "");
              const cleanSouvType = (rawColO || "").toString().trim();

              const rawColP = (m._colP !== undefined && m._colP !== null) ? m._colP : (m["สถานะรับของชำร่วย"] ?? m.souvenirStatus ?? "");
              const rawColQ = (m._colQ !== undefined && m._colQ !== null)
                ? m._colQ
                : (m["ผู้รับของชำร่วยแทน"] !== undefined ? m["ผู้รับของชำร่วยแทน"] : (m["พระที่รับแทน"] !== undefined ? m["พระที่รับแทน"] : (m.souvenirProxyBy ?? "")));
              const cleanColQ = (rawColQ && String(rawColQ) !== "#N/A") ? String(rawColQ).trim() : "";
              const proxyReceiverName = (matchedProxy && matchedProxy.name) ? matchedProxy.name.toString().trim() : cleanColQ;

              const st = (m["สถานะลงทะเบียน"] || m["สถานะการลงทะเบียน"] || m.status || "").toString().trim();
              const isReg = (st === "ลงทะเบียนแล้ว");
              const isSouvDone = isReg || String(rawColP).trim() === "รับของชำร่วยแล้ว" || proxyReceiverName !== "";

              const isAllowSlip = cleanSlip.includes("มีสิทธิ์") || cleanSlip.includes("รับ");
              const rawAmount = m["จำนวนปัจจัย"] ? parseInt(m["จำนวนปัจจัย"].toString().replace(/[^\d]/g, "")) : 0;
              const rawPhone = (m["เบอร์โทรศัพท์"] || m.phone || "").toString().trim();
              const cleanPhone = (rawPhone === "-" || rawPhone.toLowerCase() === "null") ? "" : rawPhone;
              const sl = (m["สถานะรับใบปวารณา"] || m["สถานะใบปวารณา"] || m.slipStatus || "").toString().trim();

              return {
                id: m["รหัส"] || m.id,
                idCard: m["เลขบัตรประชาชน"] ? m["เลขบัตรประชาชน"].toString() : (m.idCard || ""),
                photo: realPhoto,
                name: mName,
                branch: m["ลำดับสาขา"] || m.branch || seedMatch?.branch || "",
                temple: m["ชื่อวัด"] || m.temple || "",
                district: m["อำเภอ"] || m.district || "",
                province: m["จังหวัด"] || m.province || "",
                vassa: m["พรรษา"] || m.vassa || 0,
                phone: cleanPhone,
                hotel: cleanHotel,
                souvenirType: cleanSouvType,
                souvenirStatus: isSouvDone ? "รับของชำร่วยแล้ว" : "ยังไม่ได้รับ",
                souvenirProxyBy: proxyReceiverName,
                slipRight: cleanSlip,
                allowSlip: isAllowSlip,
                amount: rawAmount || 0,
                status: isReg ? "ลงทะเบียนแล้ว" : "ยังไม่ลงทะเบียน",
                slipStatus: (sl === "รับแล้ว") ? "รับแล้ว" : "ยังไม่ได้รับ",
                registeredAt: isReg ? formatBangkokDateTime(m["เวลาที่ลงทะเบียน"] || m.registeredAt || "") : ""
              };
            });
          }

          saveLocal("TEMPLE_MONKS_DATA", state.monks);
          populateMonkQuickSelect();
          populateTempleDatalist();
          renderMonkSelectTable();
          renderSlipMonksTable();
          renderReportTable();
          updateAllKpis();

          // อัปเดตหน้าจอข้อมูลพระที่เปิดค้างอยู่ทันทีให้ตรงกับข้อมูลล่าสุดจากชีต
          if (state.currentSelectedMonk) {
            const updated = state.monks.find(m => m.id === state.currentSelectedMonk.id);
            if (updated) {
              state.currentSelectedMonk = updated;
              const invitedForm = document.getElementById("monkInvitedForm");
              if (invitedForm && invitedForm.style.display !== "none") {
                displayInvitedMonk(updated);
              }
            }
          }
        }
      }

      // 3. ญาติโยม (ดีดูพลิเคตโดยใช้รหัสญาติโยมเป็น Primary Key ห้ามซ้ำ)
      if (Array.isArray(json.laypeople)) {
        const localLayPhotoMap = {};
        (state.laypeople || []).forEach(ll => {
          const lc = (ll.idCard || "").toString().replace(/[-\s]/g, "").trim();
          const lp = (ll.phone || "").toString().replace(/[-\s]/g, "").trim();
          if (ll.photo) {
            if (lc) localLayPhotoMap[lc] = ll.photo;
            if (lp && lp !== "-") localLayPhotoMap[lp] = ll.photo;
            if (ll.id) localLayPhotoMap[ll.id] = ll.photo;
          }
        });

        const uniqueLay = [];
        const seenIds = new Set();

        json.laypeople.forEach(l => {
          const lId = (l["รหัส"] || l.id || "").toString().trim();
          if (!lId || seenIds.has(lId.toLowerCase())) return;
          seenIds.add(lId.toLowerCase());

          const lCardRaw = (l["เลขบัตรประชาชน"] || l.idCard || "").toString();
          const lCardClean = lCardRaw.replace(/[-\s]/g, "").trim();
          let lPhoneRaw = (l["เบอร์โทรศัพท์"] || l["เบอร์โทร"] || l.phone || "-").toString().trim();
          if (/^[689]\d{8}$/.test(lPhoneRaw)) lPhoneRaw = "0" + lPhoneRaw;
          const lPhoneClean = lPhoneRaw.replace(/[-\s]/g, "").trim();
          const rawSheetPhoto = l["ลิงก์รูปถ่าย"] || l["รูปถ่าย"] || l["รูป"] || l._colJ || l[""] || l.photoUrl || l.photo || "";
          const photoCandidate = (rawSheetPhoto && (String(rawSheetPhoto).startsWith("http") || String(rawSheetPhoto).startsWith("data:image")))
            ? normalizeDriveImageUrl(rawSheetPhoto)
            : (localLayPhotoMap[lCardClean] || localLayPhotoMap[lPhoneClean] || localLayPhotoMap[lId] || "");

          uniqueLay.push({
            id: lId,
            idCard: lCardRaw,
            name: l["ชื่อ - นามสกุล"] || l.name || "",
            birthday: l["วันเกิด"] || l.birthday || "",
            gender: l["เพศ"] || l.gender || "ชาย",
            address: l["ที่อยู่"] || l.address || "",
            phone: lPhoneRaw,
            emergencyPhone: l["เบอร์ติดต่อฉุกเฉิน"] || l.emergencyPhone || "-",
            photo: photoCandidate,
            registeredAt: formatBangkokDateTime(l["เวลาที่ลงทะเบียน"] || l["เวลาลงทะเบียน"] || l.registeredAt || "")
          });
        });

        state.laypeople = uniqueLay;
        saveLocal("TEMPLE_LAY_DATA", state.laypeople);
      }

      // 4. ใบปวารณา (หากชีตว่าง ให้ล้างข้อมูลในเครื่องให้ตรงกัน)
      if (Array.isArray(json.slips)) {
        state.slips = json.slips.map(s => {
          const mId = s["รหัสพระ"] || s.monkId;
          const mName = s["ชื่อพระ / ฉายา"] || s.monkName;
          const mObj = (state.monks || []).find(m => m.id === mId || m.name === mName);
          return {
            txId: s["รหัสบันทึก"] || s.txId,
            monkId: mId,
            temple: s["ชื่อวัด"] || s.temple,
            branch: s["สาขา"] || s.branch || (mObj ? mObj.branch : "-"),
            monkName: mName,
            vassa: s["พรรษา"] || s.vassa,
            amount: s["จำนวนปัจจัย (บาท)"] || s.amount,
            receiverName: s["ชื่อผู้มารับเงิน"] || s.receiverName,
            receiverPhone: s["เบอร์ติดต่อผู้รับ"] || s.receiverPhone,
            status: s["สถานะการรับ"] || s.status,
            receivedAt: formatBangkokDateTime(s["วันเวลาที่รับ"] || s.receivedAt || ""),
            photoUrl: s["ลิงก์รูปถ่ายผู้รับ"] || s.photoUrl || ""
          };
        });
        saveLocal("TEMPLE_SLIPS_DATA", state.slips);

        (state.monks || []).forEach(m => {
          const matchedSlip = state.slips.find(s =>
            (s.monkId && m.id && s.monkId === m.id) ||
            (s.monkName === m.name && s.temple === m.temple)
          );
          if (matchedSlip) {
            m.slipStatus = "รับแล้ว";
            if (matchedSlip.amount > 0) m.amount = matchedSlip.amount;
          }
        });
        saveLocal("TEMPLE_MONKS_DATA", state.monks);
      }

      updateAllKpis();
      renderSlipMonksTable();
      renderReportTable();

      // บันทึกเวลาซิงก์ล่าสุด (GMT+7 Asia/Bangkok)
      const now = new Date();
      const timeStr = now.toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false });
      const lastSyncedEl = document.getElementById("lastSyncedTime");
      if (lastSyncedEl) lastSyncedEl.textContent = `(ซิงก์ล่าสุด: ${timeStr})`;

      updateGasStatusUI(true, `เชื่อมต่อ Google Sheet เรียลไทม์ (${timeStr})`);

      if (notify) showToast("ซิงก์ข้อมูลตรงกับ Google Sheets เรียบร้อยแล้ว", "success");
    }
  } catch (err) {
    console.warn("Could not fetch live data from Google Sheet:", err);
    if (notify) showToast("ไม่สามารถซิงก์ข้อมูลได้ กรุณาลองใหม่อีกครั้ง", "error");
  } finally {
    isRealtimeSyncing = false;
  }
}

/**
 * ล้างข้อมูลและรีเซ็ตสถานะการลงทะเบียนทั้งหมดในระบบ
 */
window.resetAllRegistrations = function () {
  const ans = confirm("ต้องการล้างข้อมูลและสถานะการลงทะเบียนทั้งหมดในระบบหรือไม่?\n\n- สถานะพระสงฆ์จะกลับเป็น 'ยังไม่ลงทะเบียน'\n- รายชื่อพระนอกรายชื่อ, ญาติโยม, และรายการรับใบปวารณาจะถูกล้างออก");
  if (!ans) return;

  const initialList = window.INITIAL_MONKS_DATA || [];
  state.monks = initialList.map(im => {
    return {
      ...im,
      photo: (im.photo && !im.photo.includes("monk_avatar.jpg")) ? im.photo : "",
      status: "ยังไม่ลงทะเบียน",
      souvenirStatus: "ยังไม่ได้รับ",
      souvenirProxyBy: "",
      slipStatus: "ยังไม่ได้รับ",
      registeredAt: null,
      receivedBy: null,
      receiverPhoto: null
    };
  });
  saveLocal("TEMPLE_MONKS_DATA", state.monks);

  state.walkinMonks = [];
  saveLocal("TEMPLE_WALKIN_DATA", []);

  state.laypeople = [];
  saveLocal("TEMPLE_LAY_DATA", []);

  state.slips = [];
  saveLocal("TEMPLE_SLIPS_DATA", []);

  updateAllKpis();
  renderSlipMonksTable();
  renderReportTable();
  populateMonkQuickSelect();
  showToast("ล้างข้อมูลและรีเซ็ตสถานะทั้งหมดเรียบร้อยแล้ว แดชบอร์ดเป็น 0", "success");
};

function updateGasStatusUI(connected, text) {
  const pill = document.getElementById("gsheetStatusPill");
  const txt = document.getElementById("gsheetStatusText");
  if (pill && txt) {
    pill.className = connected ? "gsheet-status-pill connected" : "gsheet-status-pill";
    txt.textContent = text;
  }
}

async function callGasApi(payload) {
  if (!state.gasUrl) return null;

  try {
    // ใช้ text/plain;charset=utf-8 เพื่อป้องกัน CORS preflight และรักษาการเข้ารหัสภาษาไทย
    const res = await fetch(state.gasUrl, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    return { status: "success" };
  } catch (err) {
    console.error("API Call Error:", err);
    return null;
  }
}

async function pushMonksToGoogleSheet() {
  if (!state.gasUrl) {
    showToast("กรุณาเชื่อมต่อ Google Apps Script URL ก่อน", "warning");
    return;
  }

  // ใช้ state.monks (ซึ่งรวมฐานข้อมูล 1 ธันวาคม 69 ทั้ง 463 รูป + สถานะลงทะเบียนเดิมที่มีอยู่แล้ว)
  const cleanMonks = (state.monks && state.monks.length > 0) ? state.monks : (window.INITIAL_MONKS_DATA || []);
  const totalCount = cleanMonks.length;

  const confirmSync = confirm(`ต้องการอัปโหลดฐานข้อมูลพระสงฆ์ชุดใหม่ (${totalCount} รายนาม พร้อมสาขา ที่พัก ประเภทของชำร่วย และสถานะรับของชำร่วย) ขึ้นไปยัง Google Sheet หรือไม่?\n\nหมายเหตุ: กรุณาตรวจสอบว่าได้วางโค้ด GoogleAppsScript_Backend.js เวอร์ชันล่าสุดและกด Deploy แล้วก่อนกดตกลง`);
  if (!confirmSync) return;

  showToast(`กำลังส่งข้อมูล ${totalCount} รายนามขึ้น Google Sheet กรุณารอสักครู่...`, "info");

  try {
    await fetch(state.gasUrl, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "batch_import_monks",
        monks: cleanMonks
      })
    });

    showToast(`ส่งคำสั่งนำเข้า ${totalCount} รายนามขึ้น Google Sheet สำเร็จ!`, "success");
  } catch (e) {
    showToast("เกิดข้อผิดพลาดในการส่งข้อมูล: " + e.message, "error");
  }
}

function copyGasCodeToClipboard() {
  const scriptContent = `/**
 * ระบบลงทะเบียนเข้างาน - Google Apps Script Backend
 * ดูโค้ดฉบับเต็มได้ที่ไฟล์ GoogleAppsScript_Backend.js ในโปรเจกต์
 */
function doGet(e){return ContentService.createTextOutput(JSON.stringify({status:"success",message:"Online"})).setMimeType(ContentService.MimeType.JSON);}
function doPost(e){return ContentService.createTextOutput(JSON.stringify({status:"success"})).setMimeType(ContentService.MimeType.JSON);}`;

  navigator.clipboard.writeText(scriptContent).then(() => {
    showToast("คัดลอกตัวอย่างโค้ดเรียบร้อย (กรุณาใช้ไฟล์เต็ม GoogleAppsScript_Backend.js)", "success");
  });
}

/**
 * --------------------------------------------------------------------------
 * Toast Notification Helper
 * --------------------------------------------------------------------------
 */
function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;

  const icon = type === "success" ? "✓" : type === "warning" ? "⚠️" : type === "error" ? "✕" : "ℹ️";
  toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(100%)";
    toast.style.transition = "all 0.3s ease";
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}
