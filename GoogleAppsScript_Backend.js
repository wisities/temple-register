/**
 * =========================================================================================
 * ระบบลงทะเบียนเข้างานวัด (Temple Event Registration System)
 * Google Apps Script Backend for Google Sheets
 * =========================================================================================
 * วิธีติดตั้ง:
 * 1. เปิด Google Sheets สร้างเอกสารใหม่ (เช่น ตั้งชื่อว่า "ระบบลงทะเบียนงานวัดหนองป่าพง")
 * 2. ไปที่เมนู "ส่วนขยาย" (Extensions) > "Apps Script"
 * 3. ลบโค้ดเดิมทั้งหมดออก แล้ววางโค้ดทั้งหมดนี้ลงไป
 * 4. กดปุ่ม "บันทึก" (รูปแผ่นดิสก์)
 * 5. กดปุ่ม "ทำให้ใช้งานได้" (Deploy) > "การทำให้ใช้งานได้ใหม่" (New deployment)
 *    - เลือกประเภท: "เว็บแอปพลิเคชัน" (Web app)
 *    - คำอธิบาย: "v1.0"
 *    - ปฏิบัติการในฐานะ: "ฉัน" (Me)
 *    - ใครมีสิทธิ์เข้าถึง: "ทุกคน" (Anyone) **สำคัญมาก ต้องเลือกทุกคนเพื่อให้เว็บแอปเชื่อมต่อได้**
 * 6. กด "ทำให้ใช้งานได้" (Deploy) แล้วคัดลอก "URL เว็บแอปพลิเคชัน" (ขึ้นต้นด้วย https://script.google.com/macros/s/.../exec)
 * 7. นำ URL มาใส่ในหน้าตั้งค่าเว็บแอป เพื่อเชื่อมโยงข้อมูล
 * =========================================================================================
 */

// ชื่อแผ่นงาน (Sheets) ทั้ง 4 ส่วน
const SHEET_NAMES = {
  INVITED_MONKS: "พระสงฆ์ที่นิมนต์",
  WALKIN_MONKS: "ลงทะเบียนพระนอกรายชื่อ",
  LAYPEOPLE: "ลงทะเบียนญาติโยม",
  SLIPS: "รับใบปวารณา",
  SETTINGS: "ตั้งค่าระบบ"
};

/**
 * Handle GET Requests
 */
function doGet(e) {
  const params = e ? e.parameter : {};
  const action = params.action || "ping";
  const callback = params.callback; // For JSONP support if needed

  let result = {};

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === "ping") {
      result = { status: "success", message: "Google Sheet Backend is Online", sheetName: ss.getName() };
    } else if (action === "get_all_data") {
      result = {
        status: "success",
        monks: getSheetDataAsJson(ss, SHEET_NAMES.INVITED_MONKS),
        walkinMonks: getSheetDataAsJson(ss, SHEET_NAMES.WALKIN_MONKS),
        laypeople: getSheetDataAsJson(ss, SHEET_NAMES.LAYPEOPLE),
        slips: getSheetDataAsJson(ss, SHEET_NAMES.SLIPS)
      };
    } else if (action === "get_monks") {
      result = { status: "success", data: getSheetDataAsJson(ss, SHEET_NAMES.INVITED_MONKS) };
    } else if (action === "get_laypeople") {
      result = { status: "success", data: getSheetDataAsJson(ss, SHEET_NAMES.LAYPEOPLE) };
    } else if (action === "get_slips") {
      result = { status: "success", data: getSheetDataAsJson(ss, SHEET_NAMES.SLIPS) };
    } else if (action === "check_id_card") {
      const idCard = (e.parameter.idCard || "").toString().replace(/[-\s]/g, "");
      result = checkIdAcrossAllSheets(ss, idCard);
    } else if (action === "setup") {
      setupSheets(ss);
      result = { status: "success", message: "Setup sheets successfully" };
    } else {
      result = { status: "error", message: "Unknown action: " + action };
    }
  } catch (error) {
    result = { status: "error", message: error.toString() };
  }

  const jsonOutput = JSON.stringify(result);
  if (callback) {
    return ContentService.createTextOutput(callback + "(" + jsonOutput + ")")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return ContentService.createTextOutput(jsonOutput)
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Handle POST Requests
 */
function doPost(e) {
  let result = {};
  const lock = LockService.getScriptLock();

  // ล็อคคิวเพื่อรองรับการใช้งานพร้อมกันหลายจุด (Multi-user concurrency) รอคิวได้สูงสุด 30 วินาที
  const hasLock = lock.tryLock(30000);
  if (!hasLock) {
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: "ระบบกำลังบันทึกข้อมูลจากเครื่องอื่นอยู่ กรุณากดบันทึกอีกครั้ง"
    })).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let data = {};

    if (e.postData && e.postData.contents) {
      try {
        data = JSON.parse(e.postData.contents);
      } catch (err) {
        data = e.parameter || {};
      }
    } else {
      data = e.parameter || {};
    }

    const action = data.action;

    if (action === "setup_sheets") {
      setupSheets(ss);
      result = { status: "success", message: "สร้างแผ่นงานเริ่มต้นเรียบร้อยแล้ว" };
    } 
    else if (action === "batch_import_monks") {
      // นำเข้าข้อมูลพระนิมนต์เริ่มต้นชุดใหญ่
      const monks = data.monks || [];
      const count = importMonksBatch(ss, monks);
      result = { status: "success", count: count, message: "นำเข้ารายชื่อพระนิมนต์สำเร็จ " + count + " รูป" };
    }
    else if (action === "register_monk" || action === "update_monk") {
      // ลงทะเบียนหรืออัปเดตข้อมูลพระที่ได้รับนิมนต์ (เลขบัตร / ที่พัก / เบอร์โทร / สิทธิ์ปวารณา)
      result = registerMonk(ss, data);
    }
    else if (action === "register_walkin_monk") {
      // ลงทะเบียนพระนอกรายชื่อ
      result = registerWalkinMonk(ss, data);
    }
    else if (action === "register_layperson") {
      // ลงทะเบียนญาติโยม
      result = registerLayperson(ss, data);
    }
    else if (action === "receive_slip") {
      // บันทึกการรับใบปวารณา / ปัจจัย พร้อมรูปถ่าย
      result = receiveSlip(ss, data);
    }
    else {
      result = { status: "error", message: "Unknown POST action: " + action };
    }

  } catch (error) {
    result = { status: "error", message: error.toString() };
  } finally {
    lock.releaseLock();
  }

  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * ตั้งค่าแผ่นงานและหัวตารางทั้ง 4 แผ่นงาน (ตรงตามโครงสร้างใช้งานจริง A-R)
 */
function setupSheets(ss) {
  // 1. พระสงฆ์ที่นิมนต์ (คอลัมน์ A ถึง R)
  let sheet1 = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (!sheet1) sheet1 = ss.insertSheet(SHEET_NAMES.INVITED_MONKS);
  const h1 = [
    [
      "รหัส",                 // A (1)
      "เลขบัตรประชาชน",        // B (2)
      "ชื่อ / ฉายา",          // C (3)
      "ลำดับสาขา",            // D (4)
      "ชื่อวัด",               // E (5)
      "อำเภอ",                // F (6)
      "จังหวัด",              // G (7)
      "พรรษา",                // H (8)
      "เบอร์โทรศัพท์",         // I (9)
      "ที่พัก / โรงแรม",       // J (10)
      "สิทธิ์รับใบปวารณา",     // K (11)
      "จำนวนปัจจัย",           // L (12)
      "สถานะลงทะเบียน",        // M (13)
      "เวลาที่ลงทะเบียน",      // N (14)
      "ประเภทของชำร่วย",       // O (15)
      "สถานะรับของชำร่วย",     // P (16)
      "ผู้รับของชำร่วยแทน",    // Q (17) - สูตร XLOOKUP ชื่อพระนอกรายชื่อที่รับแทน
      "ลิงก์รูปถ่าย"           // R (18) - รูปถ่ายที่อัปโหลด / เว็บแคม / บัตรประชาชน
    ]
  ];
  sheet1.getRange(1, 1, 1, h1[0].length).setValues(h1)
    .setFontWeight("bold")
    .setBackground("#fef3c7")
    .setFontColor("#92400e");
  sheet1.setFrozenRows(1);
  ensureProxyLookupColumnQ(sheet1, true);

  // 2. ลงทะเบียนพระนอกรายชื่อ (คอลัมน์ A ถึง M)
  let sheet2 = ss.getSheetByName(SHEET_NAMES.WALKIN_MONKS);
  if (!sheet2) sheet2 = ss.insertSheet(SHEET_NAMES.WALKIN_MONKS);
  const h2 = [
    [
      "รหัส",                             // A (1)
      "เลขบัตรประชาชน",                    // B (2)
      "ชื่อ / ฉายา",                      // C (3)
      "ชื่อวัด",                           // D (4)
      "พรรษา",                            // E (5)
      "จังหวัด",                          // F (6)
      "เบอร์โทรศัพท์",                     // G (7)
      "สถานะลงทะเบียน",                    // H (8)
      "เวลาที่ลงทะเบียน",                  // I (9)
      "ลิงก์รูปถ่าย",                      // J (10)
      "ชื่อพระที่รับแทน",                   // K (11)
      "สิทธิ์รับของที่ระลึก (นอกรายชื่อ)",  // L (12)
      "รับแทนพระนอกรายชื่ออื่น"             // M (13)
    ]
  ];
  sheet2.getRange(1, 1, 1, h2[0].length).setValues(h2)
    .setFontWeight("bold")
    .setBackground("#fed7aa")
    .setFontColor("#9a3412");
  sheet2.setFrozenRows(1);

  // 3. ลงทะเบียนญาติโยม (คอลัมน์ A ถึง J)
  let sheet3 = ss.getSheetByName(SHEET_NAMES.LAYPEOPLE);
  if (!sheet3) sheet3 = ss.insertSheet(SHEET_NAMES.LAYPEOPLE);
  const h3 = [
    ["รหัส", "เลขบัตรประชาชน", "ชื่อ - นามสกุล", "วันเกิด", "เพศ", "ที่อยู่", "เบอร์โทรศัพท์", "เบอร์ติดต่อฉุกเฉิน", "เวลาที่ลงทะเบียน", "ลิงก์รูปถ่าย"]
  ];
  sheet3.getRange(1, 1, 1, h3[0].length).setValues(h3)
    .setFontWeight("bold")
    .setBackground("#dbeafe")
    .setFontColor("#1e40af");
  sheet3.setFrozenRows(1);

  // 4. รับใบปวารณา
  let sheet4 = ss.getSheetByName(SHEET_NAMES.SLIPS);
  if (!sheet4) sheet4 = ss.insertSheet(SHEET_NAMES.SLIPS);
  const h4 = [
    ["รหัสบันทึก", "รหัสพระ", "ชื่อวัด", "ชื่อพระ / ฉายา", "พรรษา", "จำนวนปัจจัย (บาท)", "ชื่อผู้มารับเงิน", "เบอร์ติดต่อผู้รับ", "สถานะการรับ", "วันเวลาที่รับ", "ลิงก์รูปถ่ายผู้รับ"]
  ];
  sheet4.getRange(1, 1, 1, h4[0].length).setValues(h4)
    .setFontWeight("bold")
    .setBackground("#dcfce7")
    .setFontColor("#166534");
  sheet4.setFrozenRows(1);
}

/**
 * สร้างสูตร XLOOKUP ในคอลัมน์ Q ของชีต 'พระสงฆ์ที่นิมนต์'
 * เพื่อตรวจเช็คว่าพระนอกรายชื่อท่านใดรับของชำร่วยแทน (เช็ค Column C กับ Column K ของชีต 'ลงทะเบียนพระนอกรายชื่อ')
 */
function ensureProxyLookupColumnQ(sheet, forceRewrite) {
  if (!sheet) return;
  const colQ = 17; // Column Q
  const headerVal = String(sheet.getRange(1, colQ).getValue() || "").trim();
  const lastRow = sheet.getLastRow();

  if (!headerVal) {
    sheet.getRange(1, colQ).setValue("ผู้รับของชำร่วยแทน")
      .setFontWeight("bold")
      .setBackground("#fef3c7")
      .setFontColor("#92400e");
  }

  if (lastRow <= 1) return;

  const existingFormula = sheet.getRange(2, colQ).getFormula() || "";
  if (!forceRewrite && headerVal && existingFormula.toUpperCase().indexOf("XLOOKUP") !== -1) {
    return;
  }

  const walkinSheetName = SHEET_NAMES.WALKIN_MONKS;
  const formulas = [];
  for (let r = 2; r <= lastRow; r++) {
    formulas.push([
      '=IF(C' + r + '="","",IFERROR(XLOOKUP(C' + r + ',\'' + walkinSheetName + '\'!$K:$K,\'' + walkinSheetName + '\'!$C:$C,""),""))'
    ]);
  }
  sheet.getRange(2, colQ, formulas.length, 1).setFormulas(formulas);
}

/**
 * ฟังก์ชันสำหรับกด Run ใน Google Apps Script เพื่อใส่สูตร XLOOKUP คอลัมน์ Q ให้ชีตปัจจุบันทันที
 */
function setupProxyXlookupColumnQ() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (!sheet) throw new Error("ไม่พบแผ่นงาน " + SHEET_NAMES.INVITED_MONKS);
  ensureProxyLookupColumnQ(sheet, true);
  Logger.log("ใส่สูตร XLOOKUP คอลัมน์ Q เรียบร้อยแล้ว");
}

/**
 * นำเข้ารายชื่อพระนิมนต์ (โครงสร้าง A ถึง Q จำนวน 17 คอลัมน์)
 */
function importMonksBatch(ss, monks) {
  let sheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (!sheet) {
    setupSheets(ss);
    sheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  }

  // อัปเดตหัวตาราง A-R ให้ครบถ้วนเสมอ (รวม ประเภทของชำร่วย, สถานะรับของชำร่วย, ผู้รับของชำร่วยแทน XLOOKUP, ลิงก์รูปถ่าย)
  const h1 = [[
    "รหัส", "เลขบัตรประชาชน", "ชื่อ / ฉายา", "ลำดับสาขา", "ชื่อวัด",
    "อำเภอ", "จังหวัด", "พรรษา", "เบอร์โทรศัพท์", "ที่พัก / โรงแรม",
    "สิทธิ์รับใบปวารณา", "จำนวนปัจจัย", "สถานะลงทะเบียน", "เวลาที่ลงทะเบียน",
    "ประเภทของชำร่วย", "สถานะรับของชำร่วย", "ผู้รับของชำร่วยแทน", "ลิงก์รูปถ่าย"
  ]];
  sheet.getRange(1, 1, 1, h1[0].length).setValues(h1)
    .setFontWeight("bold")
    .setBackground("#fef3c7")
    .setFontColor("#92400e");
  sheet.setFrozenRows(1);

  // Clear existing data rows except header safely
  const maxRows = sheet.getMaxRows();
  const maxCols = sheet.getMaxColumns();
  if (maxRows > 1) {
    sheet.getRange(2, 1, maxRows - 1, maxCols).clearContent();
  }

  if (!monks || monks.length === 0) return 0;

  const walkinSheetName = SHEET_NAMES.WALKIN_MONKS;
  const qFormulas = [];

  const rows = monks.map((m, idx) => {
    const st = m.status || "ยังไม่ลงทะเบียน";
    const souvStatus = m.souvenirStatus || (st === "ลงทะเบียนแล้ว" ? "รับของชำร่วยแล้ว" : "ยังไม่ได้รับ");
    const rowNum = idx + 2;
    qFormulas.push([
      '=IF(C' + rowNum + '="","",IFERROR(XLOOKUP(C' + rowNum + ',\'' + walkinSheetName + '\'!$K:$K,\'' + walkinSheetName + '\'!$C:$C,""),""))'
    ]);
    return [
      m.id || ("MK" + String(idx + 1).padStart(4, "0")),  // A: รหัส
      m.idCard || "",                                     // B: เลขบัตรประชาชน
      m.name || "",                                       // C: ชื่อ / ฉายา
      m.branch || m.branchName1 || "",                    // D: ลำดับสาขา (คงคำเดิม + เลขอารบิก)
      m.temple || "",                                     // E: ชื่อวัด
      m.district || "",                                   // F: อำเภอ
      m.province || "",                                   // G: จังหวัด
      m.vassa || 0,                                       // H: พรรษา
      m.phone || "",                                      // I: เบอร์โทรศัพท์
      m.hotel || "",                                      // J: ที่พัก / โรงแรม
      m.slipRight || (m.invited === "Y" ? "มีสิทธิ์" : ""), // K: สิทธิ์รับใบปวารณา
      m.amount ? m.amount : "",                           // L: จำนวนปัจจัย
      st,                                                 // M: สถานะลงทะเบียน
      m.registeredAt || "",                               // N: เวลาที่ลงทะเบียน
      m.souvenirType || "",                               // O: ประเภทของชำร่วย (A, B, C)
      souvStatus                                          // P: สถานะรับของชำร่วย
    ];
  });

  // ตั้งฟอร์แมตข้อความ (@) สำหรับเลขบัตรและเบอร์โทรศัพท์เพื่อไม่ให้ศูนย์นำหน้าหาย
  sheet.getRange(2, 2, rows.length, 1).setNumberFormat("@");
  sheet.getRange(2, 9, rows.length, 1).setNumberFormat("@");
  sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  // ใส่สูตร XLOOKUP ลงในคอลัมน์ Q (คอลัมน์ที่ 17)
  sheet.getRange(2, 17, qFormulas.length, 1).setFormulas(qFormulas);
  return rows.length;
}

/**
 * ยืนยันการลงทะเบียนพระสงฆ์ที่นิมนต์ (อัปเดตเฉพาะแถวเดิม ห้ามสร้างแถวใหม่)
 */
function registerMonk(ss, data) {
  const sheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (!sheet) throw new Error("ไม่พบแผ่นงาน " + SHEET_NAMES.INVITED_MONKS);

  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) throw new Error("ไม่มีข้อมูลพระสงฆ์ในแผ่นงาน " + SHEET_NAMES.INVITED_MONKS);

  // ค้นหาตำแหน่งคอลัมน์จากแถวหัวตาราง (Row 1) แบบ Dynamic
  const headers = values[0].map(h => String(h || "").trim());

  function findCol1Based(patterns, defaultCol) {
    for (let p = 0; p < patterns.length; p++) {
      const pat = patterns[p].toLowerCase();
      for (let j = 0; j < headers.length; j++) {
        if (headers[j].toLowerCase().includes(pat)) {
          return j + 1; // 1-based index สำหรับ sheet.getRange
        }
      }
    }
    return defaultCol;
  }

  // กำหนดตำแหน่งคอลัมน์: คอลัมน์ B (2) คือ เลขบัตรประชาชน
  const colCard = findCol1Based(["เลขบัตรประชาชน", "เลขบัตร", "บัตรประชาชน", "idcard", "citizen"], 2);
  const colStatus = findCol1Based(["สถานะลงทะเบียน", "สถานะการลงทะเบียน", "สถานะ"], 13);
  const colTime = findCol1Based(["เวลาที่ลงทะเบียน", "เวลาลงทะเบียน", "วันเวลา"], 14);
  const colId = findCol1Based(["รหัส", "ลำดับที่", "ลำดับ", "id"], 1);
  const colName = findCol1Based(["ชื่อ / ฉายา", "ชื่อพระ / ฉายา", "ชื่อพระ", "ชื่อ", "ฉายา"], 3);

  const colPhone = findCol1Based(["เบอร์โทรศัพท์", "เบอร์โทร", "โทรศัพท์", "phone", "tel"], 9);
  const colHotel = findCol1Based(["ที่พัก / โรงแรม", "ที่พัก/โรงแรม", "ที่พัก", "โรงแรม", "hotel", "room"], 10);
  const colSlip = findCol1Based(["สิทธิ์รับใบปวารณา", "สิทธิ์ใบปวารณา", "สิทธิ์", "slip"], 11);
  let colSouvenirType = findCol1Based(["ประเภทของชำร่วย", "type ของชำร่วย", "ของชำร่วย"], 15);
  let colSouvenirStatus = findCol1Based(["สถานะรับของชำร่วย", "สถานะของชำร่วย"], 16);
  let colPhoto = findCol1Based(["ลิงก์รูปถ่าย", "รูปถ่าย", "photo"], 18);

  // หากหัวตารางคอลัมน์ O, P และ R ยังไม่มีในชีตเดิม ให้สร้างหัวตารางให้อัตโนมัติ
  if (!sheet.getRange(1, colSouvenirType).getValue()) {
    sheet.getRange(1, colSouvenirType).setValue("ประเภทของชำร่วย").setFontWeight("bold");
  }
  if (!sheet.getRange(1, colSouvenirStatus).getValue()) {
    sheet.getRange(1, colSouvenirStatus).setValue("สถานะรับของชำร่วย").setFontWeight("bold");
  }
  if (!sheet.getRange(1, colPhoto).getValue()) {
    sheet.getRange(1, colPhoto).setValue("ลิงก์รูปถ่าย").setFontWeight("bold");
  }

  const searchName = (data.name || "").toString().trim().toLowerCase();
  const searchCard = (data.idCard || "").toString().replace(/[-\s]/g, "").trim();
  const searchIdStr = (data.id || "").toString().trim();
  const searchIdNum = parseInt(searchIdStr.replace(/\D/g, ""));

  let foundRow = -1;
  for (let i = 1; i < values.length; i++) {
    const rowIdRaw = String(values[i][colId - 1] || "").trim();
    const rowIdNum = parseInt(rowIdRaw.replace(/\D/g, ""));
    const rowName = String(values[i][colName - 1] || "").trim().toLowerCase();
    const rowCard = String(values[i][colCard - 1] || "").replace(/[-\s]/g, "").trim();

    // 1. ตรวจสอบรหัสพระ (เช่น MK0001, MK1 หรือตัวเลขลำดับ)
    if (searchIdStr && (rowIdRaw.toLowerCase() === searchIdStr.toLowerCase() || (searchIdNum && rowIdNum === searchIdNum))) {
      foundRow = i + 1;
      break;
    }
    // 2. ตรวจสอบเลขบัตรประชาชน
    if (searchCard && rowCard && rowCard === searchCard) {
      foundRow = i + 1;
      break;
    }
    // 3. ตรวจสอบชื่อพระ
    if (searchName && rowName && (rowName === searchName || rowName.indexOf(searchName) !== -1 || searchName.indexOf(rowName) !== -1)) {
      foundRow = i + 1;
      break;
    }
  }

  const now = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");

  if (foundRow > 0) {
    // ตรวจสอบว่ามีพระรูปอื่นในรายชื่อนิมนต์ผูกกับเลขบัตรประชาชนนี้อยู่แล้วหรือไม่
    if (searchCard && searchCard.length >= 10 && !searchCard.includes("x")) {
      for (let i = 1; i < values.length; i++) {
        if (i + 1 !== foundRow) {
          const otherCard = String(values[i][colCard - 1] || "").replace(/[-\s]/g, "").trim();
          if (otherCard === searchCard) {
            const otherName = values[i][colName - 1] || ("แถวที่ " + (i + 1));
            return {
              status: "error",
              message: "เลขบัตรประชาชนนี้ถูกบันทึกให้พระรูปอื่นแล้ว: " + otherName
            };
          }
        }
      }
    }

    // อัปเดตข้อมูลในแถวเดิมเท่านั้น (ไม่เพิ่มแถวใหม่เด็ดขาด)
    // 1. บันทึกเลขบัตรประชาชนลงในคอลัมน์ B (หรือคอลัมน์เลขบัตรประชาชนที่ตรวจพบ)
    const cardToSave = String(data.idCard || "").trim();
    if (cardToSave) {
      sheet.getRange(foundRow, colCard).setNumberFormat("@").setValue(cardToSave);
    }

    // 2. บันทึกเบอร์โทรศัพท์ลงในคอลัมน์ I
    if (data.phone !== undefined && colPhone > 0) {
      const phoneToSave = String(data.phone || "").trim();
      sheet.getRange(foundRow, colPhone).setNumberFormat("@").setValue(phoneToSave);
    }

    // 3. บันทึกข้อมูลที่พัก / โรงแรม ลงในคอลัมน์ J
    if (data.hotel !== undefined && colHotel > 0) {
      sheet.getRange(foundRow, colHotel).setValue(String(data.hotel || "").trim());
    }

    // 4. บันทึกสิทธิ์รับใบปวารณา ลงในคอลัมน์ K
    if (data.slipRight !== undefined && colSlip > 0) {
      sheet.getRange(foundRow, colSlip).setValue(String(data.slipRight || "").trim());
    }

    // 5. บันทึกประเภทของชำร่วย ลงในคอลัมน์ O (ถ้าส่งมา)
    if (data.souvenirType !== undefined && colSouvenirType > 0) {
      sheet.getRange(foundRow, colSouvenirType).setValue(String(data.souvenirType || "").trim());
    }

    // 6. บันทึกสถานะลงทะเบียน เวลา และ Auto สถานะรับของชำร่วย = "รับของชำร่วยแล้ว"
    if (colStatus > 0) {
      sheet.getRange(foundRow, colStatus).setValue("ลงทะเบียนแล้ว");
    }
    if (colTime > 0) {
      sheet.getRange(foundRow, colTime).setNumberFormat("@").setValue(now);
    }
    if (colSouvenirStatus > 0) {
      sheet.getRange(foundRow, colSouvenirStatus).setValue("รับของชำร่วยแล้ว");
    }

    // 7. บันทึกรูปถ่าย (กรณีอัปโหลด / เว็บแคม / ดึงจากบัตรประชาชน) ลงคอลัมน์ R
    let savedPhotoUrl = "";
    if (data.photoBase64 && String(data.photoBase64).indexOf("data:image") !== -1 && colPhoto > 0) {
      try {
        savedPhotoUrl = savePhotoToDrive(data.photoBase64, "monk_" + (cardToSave || data.id || ("row" + foundRow)));
        sheet.getRange(foundRow, colPhoto).setValue(savedPhotoUrl);
      } catch (imgErr) {
        console.warn("Invited monk photo upload error:", imgErr);
      }
    }

    // ตรวจสอบให้แน่ใจว่าคอลัมน์ Q มีสูตร XLOOKUP ผู้รับของชำร่วยแทนแล้ว
    ensureProxyLookupColumnQ(sheet, false);

    return {
      status: "success",
      isUpdate: true,
      message: "ลงทะเบียนและบันทึกข้อมูลพระสำเร็จ (อัปเดตสถานะรับของชำร่วยแล้วอัตโนมัติ)",
      registeredAt: now,
      row: foundRow,
      idCard: cardToSave,
      hotel: data.hotel,
      souvenirType: data.souvenirType,
      souvenirStatus: "รับของชำร่วยแล้ว",
      photoUrl: savedPhotoUrl,
      phone: data.phone,
      slipRight: data.slipRight
    };
  } else {
    return {
      status: "error",
      message: "ไม่พบข้อมูลพระสงฆ์ในรายชื่อนิมนต์ ไม่สามารถลงทะเบียนได้"
    };
  }
}

/**
 * อัปเดตสถานะรับของชำร่วยของพระสงฆ์ที่นิมนต์เป็น "รับของชำร่วยแล้ว" (กรณีมีพระนอกรายชื่อรับแทน)
 * โดยไม่เปลี่ยนแปลงสถานะลงทะเบียนของพระรูปนั้น
 */
function markInvitedMonkSouvenirReceived(ss, proxyForId, proxyForName) {
  const sheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (!sheet) return false;

  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return false;

  const headers = values[0].map(h => String(h || "").trim());
  let colId = 1;
  let colName = 3; // Column C: ชื่อ / ฉายา
  let colSouvenirStatus = 16; // Column P: สถานะรับของชำร่วย

  for (let j = 0; j < headers.length; j++) {
    const hj = headers[j].toLowerCase();
    if (hj.includes("รหัส") || hj === "id") colId = j + 1;
    else if (hj.includes("ชื่อ / ฉายา") || hj.includes("ชื่อพระ")) colName = j + 1;
    else if (hj.includes("สถานะรับของชำร่วย") || hj.includes("สถานะของชำร่วย")) colSouvenirStatus = j + 1;
  }

  if (!sheet.getRange(1, colSouvenirStatus).getValue()) {
    sheet.getRange(1, colSouvenirStatus).setValue("สถานะรับของชำร่วย").setFontWeight("bold");
  }

  // ตรวจสอบให้แน่ใจว่าคอลัมน์ Q มีสูตร XLOOKUP ผู้รับของชำร่วยแทนแล้ว
  ensureProxyLookupColumnQ(sheet, false);

  const targetId = String(proxyForId || "").trim().toLowerCase();
  const targetName = String(proxyForName || "").trim().toLowerCase();
  if (!targetId && !targetName) return false;

  for (let i = 1; i < values.length; i++) {
    const rId = String(values[i][colId - 1] || "").trim().toLowerCase();
    const rName = String(values[i][colName - 1] || "").trim().toLowerCase();
    if ((targetId && rId === targetId) || (targetName && rName === targetName)) {
      sheet.getRange(i + 1, colSouvenirStatus).setValue("รับของชำร่วยแล้ว");
      return true;
    }
  }
  return false;
}

/**
 * กรณีแก้ไขพระนอกรายชื่อแล้วเอาชื่อรับแทนเดิมออก ให้คืนสถานะรับของชำร่วย (ถ้าพระนิมนต์ไม่ได้ลงทะเบียนเอง และไม่มีคนอื่นรับแทน)
 */
function clearInvitedMonkSouvenirIfUnused(ss, oldProxyName, walkinSheet) {
  const cleanOld = String(oldProxyName || "").trim().toLowerCase();
  if (!cleanOld) return;

  // เช็คก่อนว่ามีพระนอกรายชื่อรูปอื่นรับแทนชื่อนี้อยู่อีกหรือไม่
  const wValues = walkinSheet.getDataRange().getValues();
  for (let i = 1; i < wValues.length; i++) {
    const otherProxy = String(wValues[i][10] || "").trim().toLowerCase();
    if (otherProxy === cleanOld) return;
  }

  const sheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (!sheet) return;
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return;

  const headers = values[0].map(h => String(h || "").trim());
  let colName = 3, colStatus = 13, colSouvenirStatus = 16;
  for (let j = 0; j < headers.length; j++) {
    const hj = headers[j].toLowerCase();
    if (hj.includes("ชื่อ / ฉายา") || hj.includes("ชื่อพระ")) colName = j + 1;
    else if (hj.includes("สถานะลงทะเบียน")) colStatus = j + 1;
    else if (hj.includes("สถานะรับของชำร่วย") || hj.includes("สถานะของชำร่วย")) colSouvenirStatus = j + 1;
  }

  for (let i = 1; i < values.length; i++) {
    const rName = String(values[i][colName - 1] || "").trim().toLowerCase();
    const rReg = String(values[i][colStatus - 1] || "").trim();
    if (rName === cleanOld) {
      if (rReg !== "ลงทะเบียนแล้ว") {
        sheet.getRange(i + 1, colSouvenirStatus).setValue("ยังไม่ได้รับ");
      }
      break;
    }
  }
}

/**
 * ลงทะเบียนพระนอกรายชื่อ (กำหนดให้เลขบัตรประชาชนเป็น Primary Key ห้ามซ้ำ + รองรับการรับของชำร่วยแทน)
 */
function registerWalkinMonk(ss, data) {
  let sheet = ss.getSheetByName(SHEET_NAMES.WALKIN_MONKS);
  if (!sheet) {
    setupSheets(ss);
    sheet = ss.getSheetByName(SHEET_NAMES.WALKIN_MONKS);
  }
  if (!sheet.getRange(1, 10).getValue()) {
    sheet.getRange(1, 10).setValue("ลิงก์รูปถ่าย").setFontWeight("bold");
  }
  if (!sheet.getRange(1, 11).getValue()) {
    sheet.getRange(1, 11).setValue("ชื่อพระที่รับแทน").setFontWeight("bold");
  }
  if (!sheet.getRange(1, 12).getValue()) {
    sheet.getRange(1, 12).setValue("สิทธิ์รับของที่ระลึก (นอกรายชื่อ)").setFontWeight("bold");
  }
  if (!sheet.getRange(1, 13).getValue()) {
    sheet.getRange(1, 13).setValue("รับแทนพระนอกรายชื่ออื่น").setFontWeight("bold");
  }

  const now = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
  const newId = "WK" + Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyyMMdd-HHmmss");

  const cleanId = String(data.idCard || "").replace(/[-\s]/g, "").trim();
  const searchName = String(data.name || "").trim().toLowerCase();
  const searchTemple = String(data.temple || "").trim().toLowerCase();
  const proxyForName = String(data.proxyForName || "").trim();
  const proxyForId = String(data.proxyForId || "").trim();
  const souvenirEligibleVal = (data.souvenirEligible === true || String(data.souvenirEligible || "").trim() === "มีสิทธิ์ได้รับของที่ระลึก")
    ? "มีสิทธิ์ได้รับของที่ระลึก"
    : "";
  const proxyForWalkinName = String(data.proxyForWalkinName || "").trim();

  const dataRange = sheet.getDataRange();
  const values = dataRange.getValues();
  const matchingRowIndices = [];

  // ตรวจสอบเลขบัตรประชาชนในคอลัมน์ B (Index 1) และรหัสในคอลัมน์ A (Index 0)
  for (let i = 1; i < values.length; i++) {
    const rowId = String(values[i][0] || "").trim();
    const rowCard = String(values[i][1] || "").replace(/[-\s]/g, "").trim();
    const rowName = String(values[i][2] || "").trim().toLowerCase();
    const rowTemple = String(values[i][3] || "").trim().toLowerCase();

    // 1. ตรงตามเลขบัตรประชาชน 13 หลัก (Primary Key)
    if (cleanId && cleanId.length >= 10 && !cleanId.includes("x") && rowCard === cleanId) {
      matchingRowIndices.push(i + 1); // 1-indexed row number
    }
    // 2. หรือตรงตามรหัส WK ที่ระบุมา
    else if (data.id && rowId && rowId === String(data.id).trim()) {
      matchingRowIndices.push(i + 1);
    }
    // 3. หรือกรณีชื่อและวัดตรงกันแต่แถวเดิมเคยบันทึกเป็น placeholder จำลอง
    else if (searchName && searchTemple && rowName === searchName && rowTemple === searchTemple && (rowCard.includes("x") || !rowCard)) {
      matchingRowIndices.push(i + 1);
    }
  }

  if (matchingRowIndices.length > 0) {
    // พบข้อมูลเดิม -> ทำการ UPDATE แถวแรกที่พบ
    const primaryRowIndex = matchingRowIndices[0];
    const existingId = values[primaryRowIndex - 1][0] || data.id || newId;
    const oldProxyName = String(values[primaryRowIndex - 1][10] || "").trim();
    let photoUrl = values[primaryRowIndex - 1][9] || "";
    if (data.photoBase64 && String(data.photoBase64).indexOf("data:image") !== -1) {
      try {
        photoUrl = savePhotoToDrive(data.photoBase64, "walkin_" + (cleanId || existingId));
      } catch (imgErr) {
        console.warn("Walkin photo upload error:", imgErr);
      }
    }

    const updatedRow = [
      existingId,
      data.idCard || cleanId,
      data.name || "",
      data.temple || "",
      data.vassa || 0,
      data.province || "",
      data.phone || "",
      "ลงทะเบียนแล้ว",
      now,
      photoUrl,
      proxyForName,
      souvenirEligibleVal,
      proxyForWalkinName
    ];

    sheet.getRange(primaryRowIndex, 2, 1, 1).setNumberFormat("@");
    sheet.getRange(primaryRowIndex, 7, 1, 1).setNumberFormat("@");
    sheet.getRange(primaryRowIndex, 9, 1, 1).setNumberFormat("@");
    sheet.getRange(primaryRowIndex, 1, 1, updatedRow.length).setValues([updatedRow]);

    // หากมีการเปลี่ยนแปลงหรือลบชื่อพระที่รับแทนเดิม ให้ตรวจสอบคืนสถานะของรูปเดิม
    if (oldProxyName && oldProxyName.toLowerCase() !== proxyForName.toLowerCase()) {
      clearInvitedMonkSouvenirIfUnused(ss, oldProxyName, sheet);
    }

    // หากมีระบุพระที่รับแทน ให้อัปเดตสถานะรับของชำร่วยในชีตพระสงฆ์ที่นิมนต์ทันที
    if (proxyForName || proxyForId) {
      markInvitedMonkSouvenirReceived(ss, proxyForId, proxyForName);
    } else {
      const invitedSheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
      if (invitedSheet) ensureProxyLookupColumnQ(invitedSheet, false);
    }

    // หากมีแถวซ้ำซ้อนเดิมที่เคยบันทึกไว้เกิน 1 แถว ให้ลบแถวซ้ำออก (ลบจากล่างขึ้นบน)
    if (matchingRowIndices.length > 1) {
      for (let d = matchingRowIndices.length - 1; d >= 1; d--) {
        try {
          sheet.deleteRow(matchingRowIndices[d]);
        } catch (delErr) {
          console.warn("Error deleting duplicate row:", delErr);
        }
      }
    }

    return {
      status: "success",
      isUpdate: true,
      id: existingId,
      proxyForName: proxyForName,
      souvenirEligible: souvenirEligibleVal !== "",
      proxyForWalkinName: proxyForWalkinName,
      message: "อัปเดตข้อมูลพระนอกรายชื่อสำเร็จ (เลขบัตรประชาชนมีในระบบแล้ว)",
      registeredAt: now
    };
  }

  // ไม่พบข้อมูลเดิม -> เพิ่มแถวใหม่ (INSERT)
  let newPhotoUrl = "";
  if (data.photoBase64 && String(data.photoBase64).indexOf("data:image") !== -1) {
    try {
      newPhotoUrl = savePhotoToDrive(data.photoBase64, "walkin_" + (cleanId || data.id || newId));
    } catch (imgErr) {
      console.warn("Walkin photo upload error:", imgErr);
    }
  }

  const newRow = [
    data.id || newId,
    data.idCard || cleanId,
    data.name || "",
    data.temple || "",
    data.vassa || 0,
    data.province || "",
    data.phone || "",
    "ลงทะเบียนแล้ว",
    now,
    newPhotoUrl,
    proxyForName,
    souvenirEligibleVal,
    proxyForWalkinName
  ];

  sheet.appendRow(newRow);
  const appendedRowIdx = sheet.getLastRow();
  sheet.getRange(appendedRowIdx, 2, 1, 1).setNumberFormat("@");
  sheet.getRange(appendedRowIdx, 7, 1, 1).setNumberFormat("@");
  sheet.getRange(appendedRowIdx, 9, 1, 1).setNumberFormat("@");

  // หากมีระบุพระที่รับแทน ให้อัปเดตสถานะรับของชำร่วยในชีตพระสงฆ์ที่นิมนต์ทันที
  if (proxyForName || proxyForId) {
    markInvitedMonkSouvenirReceived(ss, proxyForId, proxyForName);
  }

  return {
    status: "success",
    isUpdate: false,
    id: data.id || newId,
    proxyForName: proxyForName,
    souvenirEligible: souvenirEligibleVal !== "",
    proxyForWalkinName: proxyForWalkinName,
    message: "บันทึกพระนอกรายชื่อสำเร็จ",
    registeredAt: now
  };
}

/**
 * ฟังก์ชันสำหรับกด Run ใน Google Apps Script เพื่อลบแถวที่ซ้ำซ้อนในชีต 'ลงทะเบียนพระนอกรายชื่อ' ทันที
 * โดยจะคงแถวแรกไว้ และลบแถวที่เลขบัตรหรือชื่อซ้ำด้านล่างออกทั้งหมด
 */
function cleanDuplicateWalkinMonks() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.WALKIN_MONKS);
  if (!sheet) return;

  const values = sheet.getDataRange().getValues();
  if (values.length <= 2) return;

  const seenKeys = {};
  const rowsToDelete = [];

  for (let i = 1; i < values.length; i++) {
    const rowNum = i + 1;
    const card = String(values[i][1] || "").replace(/[-\s]/g, "").trim();
    const name = String(values[i][2] || "").trim();

    const key = (card && card.length >= 10 && !card.includes("x")) ? ("CARD:" + card) : ("NAME:" + name);

    if (key && key !== "NAME:") {
      if (seenKeys[key]) {
        rowsToDelete.push(rowNum);
      } else {
        seenKeys[key] = rowNum;
      }
    }
  }

  // ลบแถวซ้ำจากล่างขึ้นบน
  for (let d = rowsToDelete.length - 1; d >= 0; d--) {
    sheet.deleteRow(rowsToDelete[d]);
  }

  Logger.log("ลบแถวที่ซ้ำซ้อนเรียบร้อยแล้ว: " + rowsToDelete.length + " แถว");
}

/**
 * ลงทะเบียนญาติโยม (กำหนดให้ "รหัสญาติโยม" เป็น Primary Key แทน และไม่บังคับใส่เลขบัตรประชาชน)
 */
function registerLayperson(ss, data) {
  let sheet = ss.getSheetByName(SHEET_NAMES.LAYPEOPLE);
  if (!sheet) {
    setupSheets(ss);
    sheet = ss.getSheetByName(SHEET_NAMES.LAYPEOPLE);
  }
  if (!sheet.getRange(1, 10).getValue()) {
    sheet.getRange(1, 10).setValue("ลิงก์รูปถ่าย").setFontWeight("bold");
  }

  const now = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
  const targetId = String(data.id || "").trim();
  const cleanId = String(data.idCard || "").replace(/[-\s]/g, "").trim();

  const dataRange = sheet.getDataRange();
  const values = dataRange.getValues();
  let foundRowIndex = -1;

  // 1. ตรวจสอบจาก "รหัสญาติโยม" ในคอลัมน์ A (Index 0) เป็น Primary Key หลัก
  if (targetId) {
    for (let i = 1; i < values.length; i++) {
      const rowId = String(values[i][0] || "").trim();
      if (rowId.toLowerCase() === targetId.toLowerCase()) {
        foundRowIndex = i + 1;
        break;
      }
    }
  }

  // 2. หากยังไม่พบรหัส แต่มีการระบุเลขบัตรประชาชนมา ให้ตรวจคอลัมน์ B เผื่อกรณีดึงข้อมูลเดิม
  if (foundRowIndex === -1 && cleanId && cleanId.length >= 10 && !cleanId.includes("x")) {
    for (let i = 1; i < values.length; i++) {
      const rowCard = String(values[i][1] || "").replace(/[-\s]/g, "").trim();
      if (rowCard === cleanId) {
        foundRowIndex = i + 1;
        break;
      }
    }
  }

  if (foundRowIndex > 0) {
    // พบข้อมูลเดิม -> ทำการ UPDATE แถวเดิม
    const existingId = values[foundRowIndex - 1][0] || targetId;
    let photoUrl = values[foundRowIndex - 1][9] || "";
    if (data.photoBase64 && String(data.photoBase64).indexOf("data:image") !== -1) {
      try {
        photoUrl = savePhotoToDrive(data.photoBase64, "lay_" + (cleanId || existingId));
      } catch (imgErr) {
        console.warn("Layperson photo upload error:", imgErr);
      }
    }

    const updatedRow = [
      existingId,
      data.idCard || "", // เลขบัตรประชาชน (เว้นว่างได้)
      data.name || "",
      data.birthday || "",
      data.gender || "",
      data.address || "",
      data.phone || "",
      data.emergencyPhone || "",
      now,
      photoUrl
    ];

    sheet.getRange(foundRowIndex, 9, 1, 1).setNumberFormat("@");
    sheet.getRange(foundRowIndex, 1, 1, updatedRow.length).setValues([updatedRow]);

    return {
      status: "success",
      isUpdate: true,
      id: existingId,
      message: "อัปเดตข้อมูลญาติโยมสำเร็จ (รหัสเดิม: " + existingId + ")",
      registeredAt: now
    };
  }

  // ไม่พบข้อมูลเดิม -> เพิ่มแถวใหม่ (INSERT)
  // หากไม่มีรหัสส่งมา ให้คำนวณรหัสถัดไป เช่น LP0001, LP0002...
  let finalId = targetId;
  if (!finalId) {
    let maxNum = 0;
    for (let i = 1; i < values.length; i++) {
      const match = String(values[i][0] || "").match(/LP(\d+)/i);
      if (match) {
        const num = parseInt(match[1]);
        if (num > maxNum) maxNum = num;
      }
    }
    finalId = "LP" + String(maxNum + 1).padStart(4, "0");
  }

  let newPhotoUrl = "";
  if (data.photoBase64 && String(data.photoBase64).indexOf("data:image") !== -1) {
    try {
      newPhotoUrl = savePhotoToDrive(data.photoBase64, "lay_" + (cleanId || finalId));
    } catch (imgErr) {
      console.warn("Layperson photo upload error:", imgErr);
    }
  }

  const newRow = [
    finalId,
    data.idCard || "", // เลขบัตรประชาชน (เว้นว่างได้)
    data.name || "",
    data.birthday || "",
    data.gender || "",
    data.address || "",
    data.phone || "",
    data.emergencyPhone || "",
    now,
    newPhotoUrl
  ];

  sheet.appendRow(newRow);
  sheet.getRange(sheet.getLastRow(), 9, 1, 1).setNumberFormat("@");
  return {
    status: "success",
    isUpdate: false,
    id: finalId,
    message: "บันทึกข้อมูลญาติโยมสำเร็จ (รหัส: " + finalId + ")",
    registeredAt: now
  };
}

/**
 * ฟังก์ชันสำหรับกด Run ใน Google Apps Script เพื่อลบแถวที่ซ้ำซ้อนในชีต 'ลงทะเบียนญาติโยม' ทันที
 * โดยจะคงแถวแรกไว้ และลบแถวที่เลขบัตรหรือชื่อซ้ำด้านล่างออกทั้งหมด
 */
function cleanDuplicateLaypeople() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.LAYPEOPLE);
  if (!sheet) return;

  const values = sheet.getDataRange().getValues();
  if (values.length <= 2) return;

  const seenKeys = {};
  const rowsToDelete = [];

  for (let i = 1; i < values.length; i++) {
    const rowNum = i + 1;
    const rowId = String(values[i][0] || "").trim().toLowerCase();
    const card = String(values[i][1] || "").replace(/[-\s]/g, "").trim();

    const key = rowId ? ("ID:" + rowId) : ((card && card.length >= 10 && !card.includes("x")) ? ("CARD:" + card) : "");

    if (key) {
      if (seenKeys[key]) {
        rowsToDelete.push(rowNum);
      } else {
        seenKeys[key] = rowNum;
      }
    }
  }

  // ลบแถวซ้ำจากล่างขึ้นบน
  for (let d = rowsToDelete.length - 1; d >= 0; d--) {
    sheet.deleteRow(rowsToDelete[d]);
  }

  Logger.log("ลบแถวญาติโยมที่ซ้ำซ้อนเรียบร้อยแล้ว: " + rowsToDelete.length + " แถว");
}

/**
 * บันทึกการรับใบปวารณา
 */
function receiveSlip(ss, data) {
  let sheet = ss.getSheetByName(SHEET_NAMES.SLIPS);
  if (!sheet) {
    setupSheets(ss);
    sheet = ss.getSheetByName(SHEET_NAMES.SLIPS);
  }

  const now = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");
  const txId = "TX" + Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyyMMdd-HHmmss");

  // จัดการรูปถ่าย (ถ้าส่ง Base64 มาจะบันทึกลงโฟลเดอร์ Google Drive)
  let photoUrl = "";
  if (data.photoBase64 && data.photoBase64.indexOf("data:image") !== -1) {
    try {
      photoUrl = savePhotoToDrive(data.photoBase64, txId + "_" + (data.receiverName || "receiver"));
    } catch (e) {
      photoUrl = "Error saving photo: " + e.toString();
    }
  } else if (data.photoUrl) {
    photoUrl = data.photoUrl;
  }

  // ตรวจสอบว่าพระสงฆ์มีสิทธิ์รับใบปวารณาตามคอลัมน์ K หรือไม่
  const monkSheet = ss.getSheetByName(SHEET_NAMES.INVITED_MONKS);
  if (monkSheet && data.monkId) {
    const values = monkSheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]).toLowerCase() === String(data.monkId).toLowerCase()) {
        const colKVal = String(values[i][10] || "").trim();
        if (!colKVal.includes("มีสิทธิ์")) {
          return {
            status: "error",
            message: "พระสงฆ์รูปนี้ไม่มีสิทธิ์รับใบปวารณาตามคอลัมน์ K (เฉพาะผู้แทนของพระผู้มีสิทธิ์เท่านั้น)"
          };
        }
        break;
      }
    }
  }

  // ตรวจสอบว่าพระรูปนี้เคยรับใบปวารณาไปแล้วหรือไม่ (1 รูป รับได้ 1 ครั้ง; หากมีแล้วให้ Update แถวเดิม)
  const slipValues = sheet.getDataRange().getValues();
  const matchingSlipRows = [];
  const targetMonkId = String(data.monkId || "").trim().toLowerCase();
  const targetMonkName = String(data.monkName || "").trim().toLowerCase();
  const targetTemple = String(data.temple || "").trim().toLowerCase();

  for (let i = 1; i < slipValues.length; i++) {
    const rMonkId = String(slipValues[i][1] || "").trim().toLowerCase();
    const rTemple = String(slipValues[i][2] || "").trim().toLowerCase();
    const rMonkName = String(slipValues[i][3] || "").trim().toLowerCase();
    if ((targetMonkId && rMonkId === targetMonkId) || (targetMonkName && rMonkName === targetMonkName && rTemple === targetTemple)) {
      matchingSlipRows.push(i + 1);
    }
  }

  if (matchingSlipRows.length > 0) {
    const primaryRow = matchingSlipRows[0];
    const existingTxId = slipValues[primaryRow - 1][0] || txId;
    const existingPhotoUrl = slipValues[primaryRow - 1][10] || "";
    const finalPhotoUrl = photoUrl || existingPhotoUrl;

    const updatedRow = [
      existingTxId,
      data.monkId || "",
      data.temple || "",
      data.monkName || "",
      data.vassa || 0,
      data.amount || 0,
      data.receiverName || "-",
      data.receiverPhone || "-",
      "รับแล้ว",
      now,
      finalPhotoUrl
    ];
    sheet.getRange(primaryRow, 10, 1, 1).setNumberFormat("@");
    sheet.getRange(primaryRow, 1, 1, updatedRow.length).setValues([updatedRow]);

    if (matchingSlipRows.length > 1) {
      for (let d = matchingSlipRows.length - 1; d >= 1; d--) {
        try { sheet.deleteRow(matchingSlipRows[d]); } catch (delErr) { }
      }
    }

    return { status: "success", isUpdate: true, txId: existingTxId, message: "อัปเดตข้อมูลใบปวารณาสำเร็จ", photoUrl: finalPhotoUrl, receivedAt: now };
  }

  const row = [
    txId,
    data.monkId || "",
    data.temple || "",
    data.monkName || "",
    data.vassa || 0,
    data.amount || 0,
    data.receiverName || "-",
    data.receiverPhone || "-",
    "รับแล้ว",
    now,
    photoUrl
  ];

  sheet.appendRow(row);
  sheet.getRange(sheet.getLastRow(), 10, 1, 1).setNumberFormat("@");

  return { status: "success", isUpdate: false, txId: txId, message: "บันทึกการรับใบปวารณาสำเร็จ", photoUrl: photoUrl, receivedAt: now };
}

/**
 * บันทึกรูปถ่ายลง Google Drive
 */
function savePhotoToDrive(base64Data, filename) {
  const folderName = "รูปถ่ายผู้รับใบปวารณา_งานวัด";
  let folder;
  const folders = DriveApp.getFoldersByName(folderName);
  if (folders.hasNext()) {
    folder = folders.next();
  } else {
    folder = DriveApp.createFolder(folderName);
  }

  const contentType = base64Data.substring(5, base64Data.indexOf(";"));
  const bytes = Utilities.base64Decode(base64Data.substr(base64Data.indexOf("base64,") + 7));
  const blob = Utilities.newBlob(bytes, contentType, filename + ".jpg");
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getUrl();
}

/**
 * Helper แปลง Sheet เป็น Array of Objects
 */
function getSheetDataAsJson(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];

  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];

  const headers = values[0];
  const list = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      const hName = String(headers[j] || "").trim();
      if (hName) {
        let cellVal = row[j];
        if (cellVal instanceof Date) {
          cellVal = Utilities.formatDate(cellVal, "Asia/Bangkok", hName.indexOf("เกิด") !== -1 ? "dd/MM/yyyy" : "yyyy-MM-dd HH:mm:ss");
        }
        obj[hName] = cellVal;
      }
    }
    // สำหรับชีตพระสงฆ์ที่นิมนต์: ดึงคอลัมน์ J, K, O, P, Q, R ให้แม่นยำ 100%
    if (sheetName === SHEET_NAMES.INVITED_MONKS) {
      obj["_colJ"] = (row[9] !== undefined && row[9] !== null) ? String(row[9]).trim() : "";
      obj["_colK"] = (row[10] !== undefined && row[10] !== null) ? String(row[10]).trim() : "";
      obj["_colO"] = (row[14] !== undefined && row[14] !== null) ? String(row[14]).trim() : "";
      obj["_colP"] = (row[15] !== undefined && row[15] !== null) ? String(row[15]).trim() : "";
      obj["_colQ"] = (row[16] !== undefined && row[16] !== null) ? String(row[16]).trim() : "";
      obj["_colR"] = (row[17] !== undefined && row[17] !== null) ? String(row[17]).trim() : "";
    } else if (sheetName === SHEET_NAMES.WALKIN_MONKS) {
      obj["_colK"] = (row[10] !== undefined && row[10] !== null) ? String(row[10]).trim() : "";
      obj["_colL"] = (row[11] !== undefined && row[11] !== null) ? String(row[11]).trim() : "";
      obj["_colM"] = (row[12] !== undefined && row[12] !== null) ? String(row[12]).trim() : "";
    }
    list.push(obj);
  }
  return list;
}

/**
 * ตรวจสอบเลขประจำตัวประชาชนในทุกคอลัมน์ของทุกแผ่นงานใน Google Sheets
 */
function checkIdAcrossAllSheets(ss, idCard) {
  if (!idCard) return { status: "not_found", message: "ไม่ระบุเลขบัตร" };
  const cleanId = idCard.toString().replace(/[-\s]/g, "");
  const sheets = ss.getSheets();
  const matches = [];

  for (let s = 0; s < sheets.length; s++) {
    const sheet = sheets[s];
    const sheetName = sheet.getName();
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) continue;

    const headers = data[0];

    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      for (let c = 0; c < row.length; c++) {
        const cellVal = (row[c] || "").toString().replace(/[-\s]/g, "");
        if (cellVal && cellVal === cleanId) {
          const rowObj = {};
          for (let h = 0; h < headers.length; h++) {
            rowObj[headers[h]] = row[h];
          }
          matches.push({
            sheetName: sheetName,
            rowIndex: r + 1,
            matchedColumn: headers[c] || ("คอลัมน์ที่ " + (c + 1)),
            data: rowObj
          });
          break; // ตรวจแถวถัดไป
        }
      }
    }
  }

  if (matches.length > 0) {
    return {
      status: "found",
      cleanId: cleanId,
      matches: matches,
      primaryMatch: matches[0]
    };
  } else {
    return {
      status: "not_found",
      cleanId: cleanId,
      message: "ไม่พบเลขบัตรนี้ในทุกคอลัมน์ของทุกชีต"
    };
  }
}
