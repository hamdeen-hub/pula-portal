/**
 * Auth.gs - Server-Side Admin Authentication & Session Token Management
 * PULA Portal
 */

const SESSION_TTL_SECONDS = 7200; // 2 ชั่วโมง
const SESSION_CACHE_PREFIX = 'PULA_SESSION_';

/**
 * แฮชรหัสผ่านด้วย SHA-256 + Salt
 */
function hashPassword_(password, salt) {
  const raw = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + ':' + String(password),
    Utilities.Charset.UTF_8
  );
  return raw
    .map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2))
    .join('');
}

/**
 * เปรียบเทียบข้อความแบบ Constant-time ลดความเสี่ยง Timing Attack
 */
function safeEqual_(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * ตั้งค่าบัญชี Admin เริ่มต้นใน ScriptProperties หากยังไม่เคยตั้งค่า
 * (เพื่อให้ผู้ดูแลเดิมสามารถล็อกอินครั้งแรกได้ แล้วระบบจะแจ้งเตือนให้เปลี่ยนรหัสผ่านทันที)
 */
function ensureAdminCredentialsInitialized_() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(CONFIG.PROP_KEYS.ADMIN_PASS_HASH)) {
    const salt = Utilities.getUuid();
    const defaultUser = 'admin';
    const defaultPass = 'admin1234';
    props.setProperties({
      [CONFIG.PROP_KEYS.ADMIN_USER]: defaultUser,
      [CONFIG.PROP_KEYS.ADMIN_SALT]: salt,
      [CONFIG.PROP_KEYS.ADMIN_PASS_HASH]: hashPassword_(defaultPass, salt),
      [CONFIG.PROP_KEYS.IS_DEFAULT_PASS]: 'true'
    });
  }
  return props;
}

/**
 * เข้าสู่ระบบ Admin (ตรวจสอบฝั่ง Server และออก Session Token)
 */
function adminLogin(username, password) {
  try {
    const props = ensureAdminCredentialsInitialized_();
    const storedUser = props.getProperty(CONFIG.PROP_KEYS.ADMIN_USER) || 'admin';
    const salt = props.getProperty(CONFIG.PROP_KEYS.ADMIN_SALT) || '';
    const storedHash = props.getProperty(CONFIG.PROP_KEYS.ADMIN_PASS_HASH) || '';
    const isDefaultPass = props.getProperty(CONFIG.PROP_KEYS.IS_DEFAULT_PASS) === 'true';

    const inputUser = String(username || '').trim();
    const inputPass = String(password || '');
    const inputHash = hashPassword_(inputPass, salt);

    if (!safeEqual_(inputUser, storedUser) || !safeEqual_(inputHash, storedHash)) {
      appendAuditLog_(inputUser || 'unknown', 'LOGIN_FAILED', 'Admin', 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
      return { success: false, message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
    }

    const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    const sessionData = JSON.stringify({
      user: storedUser,
      createdAt: Date.now()
    });
    CacheService.getScriptCache().put(SESSION_CACHE_PREFIX + token, sessionData, SESSION_TTL_SECONDS);

    appendAuditLog_(storedUser, 'LOGIN_SUCCESS', 'Admin', 'เข้าสู่ระบบจัดการสำเร็จ');
    return {
      success: true,
      token: token,
      user: storedUser,
      isDefaultPassword: isDefaultPass,
      message: 'เข้าสู่ระบบสำเร็จ'
    };
  } catch (err) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการเข้าสู่ระบบ: ' + err.message };
  }
}

/**
 * ตรวจสอบ Session Token (ใช้ภายในทุกฟังก์ชัน Admin)
 */
function requireAdmin_(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    throw new Error('UNAUTHORIZED: กรุณาเข้าสู่ระบบผู้ดูแลก่อนดำเนินการ');
  }
  const cache = CacheService.getScriptCache();
  const raw = cache.get(SESSION_CACHE_PREFIX + cleanToken);
  if (!raw) {
    throw new Error('UNAUTHORIZED: เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
  }
  // ต่ออายุเซสชันแบบ sliding
  cache.put(SESSION_CACHE_PREFIX + cleanToken, raw, SESSION_TTL_SECONDS);
  return JSON.parse(raw);
}

/**
 * ตรวจสอบสถานะเซสชันจากฝั่ง Client
 */
function verifyAdminSession(token) {
  try {
    const session = requireAdmin_(token);
    const props = ensureAdminCredentialsInitialized_();
    return {
      success: true,
      valid: true,
      user: session.user,
      isDefaultPassword: props.getProperty(CONFIG.PROP_KEYS.IS_DEFAULT_PASS) === 'true'
    };
  } catch (err) {
    return { success: false, valid: false };
  }
}

/**
 * ออกจากระบบและยกเลิก Token
 */
function adminLogout(token) {
  try {
    const cleanToken = String(token || '').trim();
    if (cleanToken) {
      CacheService.getScriptCache().remove(SESSION_CACHE_PREFIX + cleanToken);
    }
    return { success: true, message: 'ออกจากระบบเรียบร้อยแล้ว' };
  } catch (err) {
    return { success: false, message: err.message };
  }
}

/**
 * เปลี่ยนชื่อผู้ใช้และรหัสผ่าน Admin จากหน้าเว็บ (เก็บแบบ Hash ใน ScriptProperties)
 */
function changeAdminPassword(token, payload) {
  try {
    const session = requireAdmin_(token);
    const props = ensureAdminCredentialsInitialized_();

    const currentPassword = String((payload && payload.currentPassword) || '');
    const newUsername = String((payload && payload.newUsername) || session.user).trim();
    const newPassword = String((payload && payload.newPassword) || '');

    if (!newUsername || newUsername.length < 3) {
      return { success: false, message: 'ชื่อผู้ใช้ต้องมีความยาวอย่างน้อย 3 ตัวอักษร' };
    }
    if (newPassword.length < 6) {
      return { success: false, message: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' };
    }

    const oldSalt = props.getProperty(CONFIG.PROP_KEYS.ADMIN_SALT) || '';
    const oldHash = props.getProperty(CONFIG.PROP_KEYS.ADMIN_PASS_HASH) || '';
    if (!safeEqual_(hashPassword_(currentPassword, oldSalt), oldHash)) {
      return { success: false, message: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' };
    }

    const newSalt = Utilities.getUuid();
    props.setProperties({
      [CONFIG.PROP_KEYS.ADMIN_USER]: newUsername,
      [CONFIG.PROP_KEYS.ADMIN_SALT]: newSalt,
      [CONFIG.PROP_KEYS.ADMIN_PASS_HASH]: hashPassword_(newPassword, newSalt),
      [CONFIG.PROP_KEYS.IS_DEFAULT_PASS]: 'false'
    });

    appendAuditLog_(session.user, 'CHANGE_PASSWORD', newUsername, 'อัปเดตข้อมูลเข้าสู่ระบบผู้ดูแล');
    return { success: true, message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว' };
  } catch (err) {
    return { success: false, message: err.message };
  }
}
