/**
 * DataService.gs - CRUD, Caching, Click Tracking, Categories, Settings & Logs
 * PULA Portal
 */

/**
 * อ่านข้อมูลทั้งหมดของระบบ (Apps + Categories + Settings) พร้อม CacheService
 */
function getBootstrapData(forceRefresh) {
  const cache = CacheService.getScriptCache();
  if (!forceRefresh) {
    const cached = cache.get(CONFIG.CACHE_KEYS.BOOTSTRAP);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {
        // แคชเสียหาย อ่านใหม่จากชีต
      }
    }
  }

  const apps = readAppsFromSheet_();
  const categories = readCategoriesFromSheet_(apps);
  const settings = readSettingsFromSheet_();

  const payload = {
    apps: apps,
    categories: categories,
    settings: settings,
    generatedAt: Date.now()
  };

  try {
    const serialized = JSON.stringify(payload);
    // CacheService จำกัดขนาด 100KB ต่อ key
    if (serialized.length < 95000) {
      cache.put(CONFIG.CACHE_KEYS.BOOTSTRAP, serialized, CONFIG.CACHE_TTL_SECONDS);
    }
  } catch (err) {
    console.warn('Cache put skipped:', err);
  }

  return payload;
}

/**
 * คงฟังก์ชัน getData() เพื่อความเข้ากันได้ย้อนหลัง
 */
function getData() {
  return getBootstrapData(false).apps;
}

/**
 * อ่านรายการระบบงานจาก Sheet1 (รองรับทั้ง 8 คอลัมน์เดิมและ 10 คอลัมน์ใหม่ + trim category)
 */
function readAppsFromSheet_() {
  const sheet = getAppsSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const numCols = Math.min(Math.max(sheet.getLastColumn(), 8), 10);
  const rows = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();

  return rows
    .filter((row) => String(row[0] || '').trim() !== '' || String(row[1] || '').trim() !== '')
    .map((row) => ({
      id: String(row[0] || '').trim(),
      title: String(row[1] || '').trim(),
      url: String(row[2] || '').trim(),
      icon: String(row[3] || '').trim(),
      color: sanitizeColor_(row[4]),
      status: String(row[5] || 'Active').trim() === 'Inactive' ? 'Inactive' : 'Active',
      category: String(row[6] || 'ระบบอื่น ๆ').trim(),
      clicks: Math.max(0, parseInt(row[7], 10) || 0),
      description: String(row[8] || '').trim(),
      featured: String(row[9] || 'auto').trim() || 'auto' // auto | large | normal
    }));
}

/**
 * อ่านรายการหมวดหมู่จากชีต Categories และรวมหมวดหมู่เดิมที่อาจมีอยู่ใน Sheet1
 */
function readCategoriesFromSheet_(apps) {
  const sheet = getCategoriesSheet_();
  const lastRow = sheet.getLastRow();
  const categories = [];
  const seenNames = {};

  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
    rows.forEach((row) => {
      const name = String(row[1] || '').trim();
      if (!name || seenNames[name]) return;
      seenNames[name] = true;
      categories.push({
        id: String(row[0] || '').trim(),
        name: name,
        icon: String(row[2] || 'fa-solid fa-folder').trim(),
        order: parseInt(row[3], 10) || 99
      });
    });
  }

  // ถ้ามีข้อมูลเดิมใน Sheet1 ที่ชื่อหมวดหมู่ไม่อยู่ใน Categories sheet ให้รวมแสดงด้วยเพื่อไม่ให้ข้อมูลหาย
  (apps || []).forEach((app) => {
    const catName = String(app.category || '').trim();
    if (catName && !seenNames[catName]) {
      seenNames[catName] = true;
      categories.push({
        id: '',
        name: catName,
        icon: 'fa-solid fa-folder',
        order: 999
      });
    }
  });

  categories.sort((a, b) => a.order - b.order);
  return categories;
}

/**
 * อ่านการตั้งค่าและแถบประกาศจากชีต Settings
 */
function readSettingsFromSheet_() {
  const sheet = getSettingsSheet_();
  const lastRow = sheet.getLastRow();
  const settings = {
    announcementEnabled: false,
    announcementText: '',
    announcementType: 'info'
  };

  if (lastRow < 2) return settings;

  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  rows.forEach((row) => {
    const key = String(row[0] || '').trim();
    const val = String(row[1] || '').trim();
    if (key === 'announcementEnabled') {
      settings.announcementEnabled = val.toLowerCase() === 'true';
    } else if (key === 'announcementText') {
      settings.announcementText = val;
    } else if (key === 'announcementType') {
      settings.announcementType = ['info', 'warning', 'success', 'danger'].indexOf(val) !== -1 ? val : 'info';
    }
  });

  return settings;
}

/**
 * เพิ่มรายการระบบงานใหม่ (ต้องผ่าน Admin Auth + LockService)
 */
function addData(token, formObject) {
  try {
    const session = requireAdmin_(token);
    if (!formObject || !String(formObject.title || '').trim()) {
      return { success: false, message: 'กรุณาระบุชื่อระบบ' };
    }

    const title = String(formObject.title).trim();
    const url = validateHttpUrl_(formObject.url);
    const icon = sanitizeIconValue_(formObject.icon);
    const color = sanitizeColor_(formObject.color);
    const status = formObject.status === 'Inactive' ? 'Inactive' : 'Active';
    const category = String(formObject.category || 'ระบบอื่น ๆ').trim();
    const description = String(formObject.description || '').trim().slice(0, 140);
    const featured = ['auto', 'large', 'normal'].indexOf(formObject.featured) !== -1 ? formObject.featured : 'auto';

    return withScriptLock_(() => {
      const sheet = getAppsSheet_();
      const id = Utilities.getUuid();
      sheet.appendRow([id, title, url, icon, color, status, category, 0, description, featured]);
      invalidatePortalCache_();
      appendAuditLog_(session.user, 'ADD_APP', title, 'หมวดหมู่: ' + category);
      return { success: true, id: id, message: 'บันทึกข้อมูลเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * แก้ไขข้อมูลระบบงาน (Admin Auth + LockService + TextFinder)
 */
function updateData(token, formObject) {
  try {
    const session = requireAdmin_(token);
    if (!formObject || !formObject.id) {
      return { success: false, message: 'ไม่พบรหัสรายการที่ต้องการแก้ไข' };
    }

    const title = String(formObject.title || '').trim();
    if (!title) return { success: false, message: 'กรุณาระบุชื่อระบบ' };

    const url = validateHttpUrl_(formObject.url);
    const icon = sanitizeIconValue_(formObject.icon);
    const color = sanitizeColor_(formObject.color);
    const status = formObject.status === 'Inactive' ? 'Inactive' : 'Active';
    const category = String(formObject.category || 'ระบบอื่น ๆ').trim();
    const description = String(formObject.description || '').trim().slice(0, 140);
    const featured = ['auto', 'large', 'normal'].indexOf(formObject.featured) !== -1 ? formObject.featured : 'auto';

    return withScriptLock_(() => {
      const sheet = getAppsSheet_();
      const rowIndex = findRowById_(sheet, formObject.id);
      if (rowIndex === -1) {
        return { success: false, message: 'ไม่พบข้อมูลที่ต้องการแก้ไข' };
      }

      const currentClicks = Math.max(0, parseInt(sheet.getRange(rowIndex, 8).getValue(), 10) || 0);
      sheet.getRange(rowIndex, 2, 1, 9).setValues([[
        title, url, icon, color, status, category, currentClicks, description, featured
      ]]);

      invalidatePortalCache_();
      appendAuditLog_(session.user, 'UPDATE_APP', title, 'ID: ' + formObject.id);
      return { success: true, message: 'อัปเดตข้อมูลเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * สลับสถานะ Active/Inactive จากตาราง Admin โดยตรง
 */
function toggleItemStatus(token, id, newStatus) {
  try {
    const session = requireAdmin_(token);
    const status = newStatus === 'Inactive' ? 'Inactive' : 'Active';

    return withScriptLock_(() => {
      const sheet = getAppsSheet_();
      const rowIndex = findRowById_(sheet, id);
      if (rowIndex === -1) {
        return { success: false, message: 'ไม่พบข้อมูล' };
      }
      const title = String(sheet.getRange(rowIndex, 2).getValue() || id);
      sheet.getRange(rowIndex, 6).setValue(status);
      invalidatePortalCache_();
      appendAuditLog_(session.user, 'TOGGLE_STATUS', title, 'เปลี่ยนสถานะเป็น ' + status);
      return { success: true, status: status, message: 'อัปเดตสถานะเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * รีเซ็ตยอดคลิกของรายการ
 */
function resetClicks(token, id) {
  try {
    const session = requireAdmin_(token);
    return withScriptLock_(() => {
      const sheet = getAppsSheet_();
      const rowIndex = findRowById_(sheet, id);
      if (rowIndex === -1) {
        return { success: false, message: 'ไม่พบข้อมูล' };
      }
      const title = String(sheet.getRange(rowIndex, 2).getValue() || id);
      sheet.getRange(rowIndex, 8).setValue(0);
      invalidatePortalCache_();
      appendAuditLog_(session.user, 'RESET_CLICKS', title, 'รีเซ็ตยอดคลิกเป็น 0');
      return { success: true, message: 'รีเซ็ตยอดคลิกเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * ลบข้อมูลระบบงาน (Admin Auth + LockService + TextFinder)
 */
function deleteData(token, id) {
  try {
    const session = requireAdmin_(token);
    return withScriptLock_(() => {
      const sheet = getAppsSheet_();
      const rowIndex = findRowById_(sheet, id);
      if (rowIndex === -1) {
        return { success: false, message: 'ไม่พบข้อมูล' };
      }
      const title = String(sheet.getRange(rowIndex, 2).getValue() || id);
      sheet.deleteRow(rowIndex);
      invalidatePortalCache_();
      appendAuditLog_(session.user, 'DELETE_APP', title, 'ID: ' + id);
      return { success: true, message: 'ลบข้อมูลเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * บันทึกจำนวนคลิก (ใช้ LockService + TextFinder ป้องกันนับตกหล่น)
 */
function trackClick(id) {
  try {
    const targetId = String(id || '').trim();
    if (!targetId) return { success: false };

    return withScriptLock_(() => {
      const sheet = getAppsSheet_();
      const rowIndex = findRowById_(sheet, targetId);
      if (rowIndex === -1) return { success: false };

      const cell = sheet.getRange(rowIndex, 8);
      const currentClicks = Math.max(0, parseInt(cell.getValue(), 10) || 0);
      cell.setValue(currentClicks + 1);
      // ไม่ต้อง invalidate cache ทุกคลิกเพื่อให้โหลดเร็ว (แคชจะอัปเดตอัตโนมัติใน 5 นาที)
      return { success: true, clicks: currentClicks + 1 };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * เพิ่มหรือแก้ไขหมวดหมู่ในชีต Categories
 */
function saveCategory(token, catObj) {
  try {
    const session = requireAdmin_(token);
    const name = String((catObj && catObj.name) || '').trim();
    if (!name) return { success: false, message: 'กรุณาระบุชื่อกลุ่มงาน' };

    const icon = sanitizeIconValue_((catObj && catObj.icon) || 'fa-solid fa-folder') || 'fa-solid fa-folder';
    const order = parseInt((catObj && catObj.order), 10) || 10;
    const id = String((catObj && catObj.id) || '').trim();

    return withScriptLock_(() => {
      const sheet = getCategoriesSheet_();
      if (id) {
        const rowIndex = findRowById_(sheet, id);
        if (rowIndex === -1) return { success: false, message: 'ไม่พบกลุ่มงานที่ต้องการแก้ไข' };
        const oldName = String(sheet.getRange(rowIndex, 2).getValue() || '').trim();
        sheet.getRange(rowIndex, 2, 1, 3).setValues([[name, icon, order]]);

        // หากเปลี่ยนชื่อหมวดหมู่ ให้อัปเดตชื่อใน Sheet1 ตามด้วยเพื่อไม่ให้รายการหลุดหมวด
        if (oldName && oldName !== name) {
          const appsSheet = getAppsSheet_();
          const lastAppRow = appsSheet.getLastRow();
          if (lastAppRow >= 2) {
            const catRange = appsSheet.getRange(2, 7, lastAppRow - 1, 1);
            const catVals = catRange.getValues();
            let changed = false;
            for (let i = 0; i < catVals.length; i++) {
              if (String(catVals[i][0] || '').trim() === oldName) {
                catVals[i][0] = name;
                changed = true;
              }
            }
            if (changed) catRange.setValues(catVals);
          }
        }

        invalidatePortalCache_();
        appendAuditLog_(session.user, 'UPDATE_CATEGORY', name, 'ลำดับ: ' + order);
        return { success: true, message: 'อัปเดตกลุ่มงานเรียบร้อยแล้ว' };
      } else {
        const newId = Utilities.getUuid();
        sheet.appendRow([newId, name, icon, order]);
        invalidatePortalCache_();
        appendAuditLog_(session.user, 'ADD_CATEGORY', name, 'ลำดับ: ' + order);
        return { success: true, id: newId, message: 'เพิ่มกลุ่มงานเรียบร้อยแล้ว' };
      }
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * ลบหมวดหมู่
 */
function deleteCategory(token, id) {
  try {
    const session = requireAdmin_(token);
    return withScriptLock_(() => {
      const sheet = getCategoriesSheet_();
      const rowIndex = findRowById_(sheet, id);
      if (rowIndex === -1) return { success: false, message: 'ไม่พบกลุ่มงาน' };
      const name = String(sheet.getRange(rowIndex, 2).getValue() || id);
      sheet.deleteRow(rowIndex);
      invalidatePortalCache_();
      appendAuditLog_(session.user, 'DELETE_CATEGORY', name, 'ID: ' + id);
      return { success: true, message: 'ลบกลุ่มงานเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * บันทึกการตั้งค่าแถบประกาศ
 */
function saveSettings(token, settingsObj) {
  try {
    const session = requireAdmin_(token);
    const enabled = Boolean(settingsObj && settingsObj.announcementEnabled);
    const text = String((settingsObj && settingsObj.announcementText) || '').trim().slice(0, 300);
    const type = ['info', 'warning', 'success', 'danger'].indexOf(settingsObj && settingsObj.announcementType) !== -1
      ? settingsObj.announcementType
      : 'info';

    return withScriptLock_(() => {
      const sheet = getSettingsSheet_();
      sheet.clearContents();
      sheet.getRange(1, 1, 4, 2).setValues([
        ['key', 'value'],
        ['announcementEnabled', String(enabled)],
        ['announcementText', text],
        ['announcementType', type]
      ]);
      invalidatePortalCache_();
      appendAuditLog_(session.user, 'UPDATE_SETTINGS', 'Announcement', enabled ? 'เปิดประกาศ: ' + text : 'ปิดประกาศ');
      return { success: true, message: 'บันทึกการตั้งค่าเรียบร้อยแล้ว' };
    });
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * ดึงประวัติการทำงานของ Admin ล่าสุด 50 รายการ
 */
function getAdminLogs(token) {
  try {
    requireAdmin_(token);
    const sheet = getLogsSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return { success: true, logs: [] };

    const count = Math.min(lastRow - 1, 50);
    const startRow = lastRow - count + 1;
    const rows = sheet.getRange(startRow, 1, count, 5).getValues();
    const logs = rows.reverse().map((row) => ({
      timestamp: String(row[0] || ''),
      actor: String(row[1] || ''),
      action: String(row[2] || ''),
      target: String(row[3] || ''),
      details: String(row[4] || '')
    }));

    return { success: true, logs: logs };
  } catch (err) {
    return { success: false, message: err.message, logs: [] };
  }
}
