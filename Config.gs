/**
 * Config.gs - Configuration, Spreadsheet Access, Caching, Validation & Logging
 * PULA Portal - โรงเรียนบ้านปูลาเจ๊ะมูดอ สพป.นราธิวาส เขต 2
 */

const CONFIG = {
  SHEETS: {
    APPS: 'Sheet1',
    CATEGORIES: 'Categories',
    SETTINGS: 'Settings',
    LOGS: 'Logs'
  },
  CACHE_KEYS: {
    BOOTSTRAP: 'PULA_PORTAL_BOOTSTRAP_V2'
  },
  CACHE_TTL_SECONDS: 300, // 5 นาที
  LOCK_TIMEOUT_MS: 10000,
  PROP_KEYS: {
    SPREADSHEET_ID: 'PULA_SPREADSHEET_ID',
    ADMIN_USER: 'PULA_ADMIN_USER',
    ADMIN_SALT: 'PULA_ADMIN_SALT',
    ADMIN_PASS_HASH: 'PULA_ADMIN_PASS_HASH',
    IS_DEFAULT_PASS: 'PULA_IS_DEFAULT_PASS'
  },
  DEFAULT_CATEGORIES: [
    { name: 'งานวิชาการ', icon: 'fa-solid fa-graduation-cap', order: 1 },
    { name: 'งานงบประมาณ', icon: 'fa-solid fa-coins', order: 2 },
    { name: 'งานบริหารบุคคล', icon: 'fa-solid fa-users', order: 3 },
    { name: 'งานบริหารทั่วไป', icon: 'fa-solid fa-building', order: 4 },
    { name: 'ผู้ช่วย AI', icon: 'fa-solid fa-robot', order: 5 },
    { name: 'ระบบอื่น ๆ', icon: 'fa-solid fa-grid-2', order: 6 }
  ],
  ALLOWED_COLORS: [
    'bg-white',
    'bg-emerald-600',
    'bg-blue-600',
    'bg-indigo-600',
    'bg-rose-600',
    'bg-amber-500',
    'bg-pink-500',
    'bg-teal-600',
    'bg-slate-700'
  ]
};

/**
 * เชื่อมต่อ Spreadsheet อย่างเสถียร (รองรับทั้ง Container-bound และ Standalone via ScriptProperties)
 */
function getSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty(CONFIG.PROP_KEYS.SPREADSHEET_ID);
  if (savedId) {
    return SpreadsheetApp.openById(savedId);
  }
  throw new Error('ไม่พบ Spreadsheet ที่เชื่อมต่อ กรุณาตั้งค่า PULA_SPREADSHEET_ID ใน Script Properties');
}

/**
 * ดึงชีตหลักของระบบงาน พร้อมขยายหัวตารางคอลัมน์ใหม่ (I: description, J: featured) อัตโนมัติ
 */
function getAppsSheet_() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.APPS);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.APPS);
    sheet.appendRow([
      'id', 'title', 'url', 'icon', 'color', 'status', 'category', 'clicks', 'description', 'featured'
    ]);
  } else if (sheet.getLastRow() >= 1) {
    const lastCol = sheet.getLastColumn();
    if (lastCol < 9) {
      sheet.getRange(1, 9).setValue('description');
    }
    if (lastCol < 10) {
      sheet.getRange(1, 10).setValue('featured');
    }
  }
  return sheet;
}

/**
 * ดึงชีตหมวดหมู่ (สร้างอัตโนมัติพร้อมข้อมูลเริ่มต้นหากยังไม่มี)
 */
function getCategoriesSheet_() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.CATEGORIES);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.CATEGORIES);
    sheet.appendRow(['id', 'name', 'icon', 'order']);
    const rows = CONFIG.DEFAULT_CATEGORIES.map((cat) => [
      Utilities.getUuid(),
      cat.name,
      cat.icon,
      cat.order
    ]);
    sheet.getRange(2, 1, rows.length, 4).setValues(rows);
  }
  return sheet;
}

/**
 * ดึงชีตตั้งค่าและแถบประกาศ (สร้างอัตโนมัติหากยังไม่มี)
 */
function getSettingsSheet_() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.SETTINGS);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.SETTINGS);
    sheet.appendRow(['key', 'value']);
    sheet.getRange(2, 1, 3, 2).setValues([
      ['announcementEnabled', 'false'],
      ['announcementText', ''],
      ['announcementType', 'info']
    ]);
  }
  return sheet;
}

/**
 * ดึงชีตประวัติการใช้งาน Admin (สร้างอัตโนมัติหากยังไม่มี)
 */
function getLogsSheet_() {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.LOGS);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.LOGS);
    sheet.appendRow(['timestamp', 'actor', 'action', 'target', 'details']);
  }
  return sheet;
}

/**
 * บันทึกประวัติการดำเนินการของ Admin
 */
function appendAuditLog_(actor, action, target, details) {
  try {
    const sheet = getLogsSheet_();
    const now = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm:ss');
    sheet.appendRow([
      now,
      String(actor || 'admin'),
      String(action || ''),
      String(target || ''),
      String(details || '')
    ]);
  } catch (err) {
    console.warn('appendAuditLog_ failed:', err);
  }
}

/**
 * ล้างแคชหน้า Portal เมื่อข้อมูลมีการเปลี่ยนแปลง
 */
function invalidatePortalCache_() {
  try {
    CacheService.getScriptCache().remove(CONFIG.CACHE_KEYS.BOOTSTRAP);
  } catch (err) {
    console.warn('invalidatePortalCache_ failed:', err);
  }
}

/**
 * รันงานภายใต้ ScriptLock เพื่อป้องกัน Race Condition
 */
function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(CONFIG.LOCK_TIMEOUT_MS);
  if (!acquired) {
    throw new Error('ระบบกำลังประมวลผลคำขออื่นอยู่ กรุณาลองใหม่อีกครั้ง');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/**
 * ตรวจสอบความถูกต้องของ URL (อนุญาตเฉพาะ http/https)
 */
function validateHttpUrl_(url) {
  const cleaned = String(url || '').trim();
  if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(cleaned)) {
    throw new Error('URL ไม่ถูกต้อง ต้องขึ้นต้นด้วย http:// หรือ https://');
  }
  return cleaned;
}

/**
 * ทำความสะอาดและตรวจสอบค่า Icon (อนุญาตค่าว่าง, http/https URL, data:image, หรือ FontAwesome class)
 */
function sanitizeIconValue_(icon) {
  const cleaned = String(icon || '').trim();
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned) || /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(cleaned)) {
    return cleaned;
  }
  if (/^[a-zA-Z0-9\s\-_]+$/.test(cleaned)) {
    return cleaned;
  }
  throw new Error('รูปแบบ Icon ไม่ถูกต้อง (รองรับเฉพาะ URL รูปภาพ หรือคลาส FontAwesome)');
}

/**
 * ตรวจสอบค่าสีพื้นหลัง
 */
function sanitizeColor_(color) {
  const cleaned = String(color || 'bg-white').trim();
  return CONFIG.ALLOWED_COLORS.indexOf(cleaned) !== -1 ? cleaned : 'bg-white';
}

/**
 * ค้นหาหมายเลขแถวจาก ID ด้วย TextFinder (เร็วกว่าอ่านทั้งชีต)
 */
function findRowById_(sheet, id) {
  const targetId = String(id || '').trim();
  if (!targetId) return -1;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;

  const finder = sheet
    .getRange(2, 1, lastRow - 1, 1)
    .createTextFinder(targetId)
    .matchEntireCell(true);
  const cell = finder.findNext();
  return cell ? cell.getRow() : -1;
}
