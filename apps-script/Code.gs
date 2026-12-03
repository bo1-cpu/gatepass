/**
 * ============================================================
 *  VISITOR GATE PASS MANAGEMENT SYSTEM
 *  Google Apps Script + Google Sheets (no server needed)
 *
 *  Features
 *   - Login with roles: Admin / Guard / User
 *       Admin : everything incl. users, employees, settings
 *       Guard : register + check-out any visitor, all data, no admin page
 *       User  : (an employee) only visitors who came to meet them
 *   - Auto visitor IDs (VIS-00001 ...)
 *   - Live photo capture with date/time + GPS watermark
 *   - Latitude / Longitude / accuracy + reverse-geocoded address
 *   - New vs Existing visitor detection (by phone)
 *   - Check-in / one-click check-out (check-out GPS recorded too)
 *   - Currently Inside with live duration + overstay alert
 *   - Dashboard: 10 KPI cards + 5 charts
 *   - Reports: Employee-wise, New vs Existing, Status, Visit Type, Daily, Monthly
 *   - Export: CSV or new Google Sheet
 *   - Printable gate pass with QR code
 *   - Audit log
 *
 *  FIRST RUN: select function `setup` in the editor and click Run.
 * ============================================================
 */

const SH = {
  VISITORS: 'Visitors',
  USERS: 'Users',
  LM: 'Employees',
  SETTINGS: 'Settings',
  LOG: 'AuditLog',
  BIN: 'RecycleBin'
};

const V_HEADERS = [
  'Visitor ID', 'Name', 'Phone', 'Email', 'Company', 'Address',
  'Visit Type', 'Purpose', 'Person to Meet', 'No. of Persons',
  'ID Proof Type', 'ID Proof No', 'Vehicle No', 'Visitor Category',
  'Status', 'Check-In Time', 'Check-Out Time', 'Duration (min)',
  'Photo File ID', 'Photo URL', 'Latitude', 'Longitude', 'Accuracy (m)',
  'Location Address', 'Check-Out Latitude', 'Check-Out Longitude',
  'Checked-In By', 'Checked-Out By', 'Remarks',
  'Check-Out Photo File ID', 'Check-Out Photo URL', 'Check-Out Accuracy (m)',
  'Registered At', 'Decision', 'Decision At', 'Decision By', 'Decision Note',
  'Released At', 'Released By', 'Action Token'
];

// key used in JS objects for each column (same order as V_HEADERS)
const V_KEYS = [
  'id', 'name', 'phone', 'email', 'company', 'address',
  'visitType', 'purpose', 'leadManager', 'persons',
  'idType', 'idNo', 'vehicleNo', 'category',
  'status', 'inTime', 'outTime', 'duration',
  'photoId', 'photoUrl', 'lat', 'lng', 'accuracy',
  'location', 'outLat', 'outLng',
  'inBy', 'outBy', 'remarks',
  'outPhotoId', 'outPhotoUrl', 'outAccuracy',
  'regTime', 'decision', 'decisionTime', 'decisionBy', 'decisionNote',
  'relTime', 'relBy', 'actToken'
];
const VC = {}; V_KEYS.forEach((k, i) => VC[k] = i + 1); // 1-based column numbers

const U_HEADERS = ['Username', 'Password Hash', 'Salt', 'Full Name', 'Role', 'Employee', 'Active', 'Created On'];
const LM_HEADERS = ['Employee Name', 'Department', 'Phone', 'Email', 'Active'];
const LOG_HEADERS = ['Timestamp', 'User', 'Action', 'Details'];
const BIN_HEADERS = V_HEADERS.concat(['Deleted At', 'Deleted By', 'Delete Reason']);
// fields an admin can make mandatory (name, phone, visit type, person to meet are always mandatory)
const OPTIONAL_FIELDS = ['email', 'company', 'address', 'purpose', 'idType', 'idNo', 'vehicleNo', 'remarks'];

const DEFAULT_SETTINGS = [
  ['COMPANY_NAME', 'My Company Pvt Ltd'],
  ['ID_PREFIX', 'U2-VIS'],
  ['VISIT_TYPES', 'Meeting, Interview, Delivery, Site Visit, Vendor, Service / Maintenance, Personal, Other'],
  ['ID_PROOF_TYPES', 'Aadhaar, PAN, Driving Licence, Passport, Voter ID, Company ID, Other'],
  ['OVERSTAY_HOURS', '4'],
  ['REQUIRE_PHOTO', 'Yes'],
  ['REQUIRE_CHECKOUT_PHOTO', 'Yes'],
  ['APPROVAL_REQUIRED', 'Yes'],
  ['RELEASE_REQUIRED', 'Yes'],
  ['GUARD_PHONE_APPROVAL', 'No'],
  ['REQUIRE_LOCATION', 'Yes'],
  ['NOTIFY_LEAD_MANAGER', 'No'],
  ['MANDATORY_FIELDS', 'purpose, idType, idNo'],
  ['BACKUP_KEEP_DAYS', '30'],
  ['PHOTO_FOLDER_ID', ''],
  ['BACKUP_FOLDER_ID', '']
];

const SESSION_HOURS = 12;          // sliding: extended automatically while the app is in use
const STATUS_PENDING = 'Pending Approval';
const STATUS_APPROVED = 'Approved';
const STATUS_REJECTED = 'Rejected';
const STATUS_CANCELLED = 'Cancelled';
const STATUS_IN = 'Inside';
const STATUS_RELEASED = 'Released';
const STATUS_OUT = 'Checked Out';
const ACTIVE = [STATUS_PENDING, STATUS_APPROVED, STATUS_IN, STATUS_RELEASED];   // visitor is at the gate or on premises
const ON_PREMISES = [STATUS_IN, STATUS_RELEASED];

/* ============================================================
 *  WEB APP ENTRY
 * ============================================================ */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.v && p.t) {
    const t = HtmlService.createTemplateFromFile('Action');
    t.vid = String(p.v); t.tok = String(p.t); t.act = String(p.a || '');
    // DEFAULT (no framing): the approve/reject page must not be embeddable by other sites (click-jacking)
    return t.evaluate().setTitle('Visitor approval')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Visitor Gate Pass')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ============================================================
 *  JSON API – used by the installable app (GitHub Pages / Android).
 *  The app sends {fn, args} as plain text; only the functions listed here can be called.
 * ============================================================ */
function apiFunctions_() {
  return {
    login, resume, logout, changePassword,
    lookupByPhone, registerVisitor, decideVisitor, releaseVisitor, admitVisitor, cancelVisitor, resendApproval,
    getGate, getCounts, checkOutVisitor, getVisitors, getInside, getVisitor, getPhoto,
    getDashboard, getReport, exportVisitorsToSheet, exportReportToSheet,
    getAdminData, saveUser, saveLeadManager, saveSettings,
    deleteVisitor, getRecycleBin, restoreVisitor, purgeVisitor,
    backupNow, listBackups, scanBackup, restoreFromBackup
  };
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const fn = apiFunctions_()[String(req.fn || '')];
    if (!fn) throw new Error('Unknown request.');
    const args = Array.isArray(req.args) ? req.args : [];
    out = { ok: true, result: fn.apply(null, args) };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🛂 Gate Pass')
    .addItem('Run setup (first time)', 'setup')
    .addItem('Show web app URL', 'showUrl_')
    .addToUi();
}

function showUrl_() {
  const url = ScriptApp.getService().getUrl();
  SpreadsheetApp.getUi().alert(url ? 'Web app URL:\n' + url : 'Not deployed yet. Deploy > New deployment > Web app.');
}

/* ============================================================
 *  SETUP
 * ============================================================ */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty('SS_ID', ss.getId());

  migrateNames_(ss);
  migrateBin_(ss);
  ensureSheet_(ss, SH.VISITORS, V_HEADERS, '#1e3a8a');
  ensureSheet_(ss, SH.USERS, U_HEADERS, '#7c2d12');
  ensureSheet_(ss, SH.LM, LM_HEADERS, '#14532d');
  ensureSheet_(ss, SH.SETTINGS, ['Key', 'Value'], '#4c1d95');
  ensureSheet_(ss, SH.LOG, LOG_HEADERS, '#374151');
  ensureSheet_(ss, SH.BIN, BIN_HEADERS, '#991b1b');

  // date formats
  const vs = ss.getSheetByName(SH.VISITORS);
  vs.getRange(2, VC.inTime, vs.getMaxRows() - 1, 2).setNumberFormat('dd-MMM-yyyy hh:mm:ss AM/PM');
  vs.getRange(2, VC.phone, vs.getMaxRows() - 1, 1).setNumberFormat('@');

  // default settings
  const st = ss.getSheetByName(SH.SETTINGS);
  const existing = st.getLastRow() > 1 ? st.getRange(2, 1, st.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  DEFAULT_SETTINGS.forEach(([k, v]) => { if (existing.indexOf(k) < 0) st.appendRow([k, v]); });

  // photo folder
  let folderId = getSettingsMap_().PHOTO_FOLDER_ID;
  let folderOk = false;
  if (folderId) { try { DriveApp.getFolderById(folderId); folderOk = true; } catch (e) {} }
  if (!folderOk) {
    const folder = DriveApp.createFolder('Visitor Gate Pass Photos');
    saveSettingValue_('PHOTO_FOLDER_ID', folder.getId());
  }

  // sample employees
  const lm = ss.getSheetByName(SH.LM);
  if (lm.getLastRow() < 2) {
    lm.getRange(2, 1, 3, 5).setValues([
      ['Rahul Sharma', 'Sales', '', '', 'Yes'],
      ['Priya Nair', 'HR', '', '', 'Yes'],
      ['Admin Office', 'Administration', '', '', 'Yes']
    ]);
  }

  // default admin
  const us = ss.getSheetByName(SH.USERS);
  if (us.getLastRow() < 2) {
    const salt = Utilities.getUuid();
    us.appendRow(['admin', hash_('admin123', salt), salt, 'Administrator', 'Admin', '', 'Yes', new Date()]);
    us.getRange(2, 1).setNumberFormat('@');
  }


  // remove default "Sheet1" if empty
  const s1 = ss.getSheetByName('Sheet1');
  if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);

  // warn anyone (including the owner) before they edit/delete rows by hand
  [SH.VISITORS, SH.BIN, SH.USERS].forEach(n => {
    const sh = ss.getSheetByName(n);
    const has = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(p => p.getDescription() === 'GATEPASS_GUARD');
    if (!has) sh.protect().setDescription('GATEPASS_GUARD').setWarningOnly(true);
  });

  // daily automatic backup at ~1 AM
  installBackupTrigger_();
  backupFolder_();

  PropertiesService.getScriptProperties().setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
  usersChanged_();
  log_('system', 'SETUP', 'Setup completed');
  try {
    SpreadsheetApp.getUi().alert('✅ Setup complete.\n\nDefault login → admin / admin123 (only created on first setup)\nDaily backup is scheduled.\n\nNext: Deploy > New deployment (or Manage deployments > New version).');
  } catch (e) {}
}

function installBackupTrigger_() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'dailyBackup') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(1).create();
}

function ensureSheet_(ss, name, headers, color) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  ensureCols_(sh, headers.length);
  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setFontColor('#ffffff').setBackground(color).setWrap(true);
  sh.setFrozenRows(1);
  return sh;
}

function ensureCols_(sh, n) {
  const have = sh.getMaxColumns();
  if (have < n) sh.insertColumnsAfter(have, n - have);
}

/** One-time automatic upgrade of the sheet layout (runs on first login after an update). */
const SCHEMA_VERSION = '3.0';
function ensureSchema_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SCHEMA_VERSION') === SCHEMA_VERSION) return;
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    if (props.getProperty('SCHEMA_VERSION') === SCHEMA_VERSION) return;
    const ss = ss_();
    migrateNames_(ss);
    migrateBin_(ss);
    ensureSheet_(ss, SH.VISITORS, V_HEADERS, '#1e3a8a');
    ensureSheet_(ss, SH.BIN, BIN_HEADERS, '#991b1b');
    ensureSheet_(ss, SH.USERS, U_HEADERS, '#7c2d12');
    ensureSheet_(ss, SH.LM, LM_HEADERS, '#14532d');
    const have = getSettingsMap_();
    DEFAULT_SETTINGS.forEach(([k, v]) => { if (have[k] === undefined) saveSettingValue_(k, v); });
    props.setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
    log_('system', 'UPGRADE', 'Schema ' + SCHEMA_VERSION);
  } finally { lock.releaseLock(); }
}

/** v2.3: "Lead Manager" renamed to "Person to Meet"; the LeadManagers tab becomes Employees (data kept). */
function migrateNames_(ss) {
  const old = ss.getSheetByName('LeadManagers');
  if (old && !ss.getSheetByName(SH.LM)) old.setName(SH.LM);
}

/** Recycle Bin keeps the visitor columns followed by 'Deleted At…'. When visitor columns are added, make room before 'Deleted At'. */
function migrateBin_(ss) {
  const bin = ss.getSheetByName(SH.BIN);
  if (!bin || bin.getLastColumn() < 2) return;
  const hdr = bin.getRange(1, 1, 1, bin.getLastColumn()).getValues()[0].map(x => String(x).trim());
  const at = hdr.indexOf('Deleted At') + 1;                 // 1-based, 0 = not found
  const want = V_HEADERS.length + 1;
  if (at > 0 && at < want) bin.insertColumnsBefore(at, want - at);
}

/* ============================================================
 *  HELPERS
 * ============================================================ */
function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Spreadsheet not found. Run setup() from the script editor first.');
  return ss;
}
function sheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Sheet "' + name + '" missing. Run setup() first.');
  return sh;
}
/* ---------- per-request memo (each API call is a fresh execution, so this never goes stale between calls) ---------- */
const MEMO_ = {};
function memo_(key, fn) { if (!(key in MEMO_)) MEMO_[key] = fn(); return MEMO_[key]; }
function invalidate_() {
  Array.prototype.slice.call(arguments).forEach(k => delete MEMO_[k]);
  if (Array.prototype.indexOf.call(arguments, 'visitors') >= 0) { try { CacheService.getScriptCache().remove('COUNTS'); } catch (e) {} }
}

let TZ_ = null, TZ_OFF_ = null;
function tz_() { return TZ_ || (TZ_ = Session.getScriptTimeZone() || 'Asia/Kolkata'); }
function fmt_(d, p) { return Utilities.formatDate(d, tz_(), p); }
/** Fast day/month keys: Utilities.formatDate is slow when called for every row, so shift by the zone offset instead. */
function tzOffMs_() {
  if (TZ_OFF_ === null) {
    const z = fmt_(new Date(), 'Z');                                   // e.g. +0530
    const sign = z[0] === '-' ? -1 : 1;
    TZ_OFF_ = sign * (parseInt(z.substr(1, 2), 10) * 60 + parseInt(z.substr(3, 2), 10)) * 60000;
  }
  return TZ_OFF_;
}
function dayKey_(d) { return new Date((d instanceof Date ? d.getTime() : d) + tzOffMs_()).toISOString().slice(0, 10); }
function monthKey_(d) { return new Date((d instanceof Date ? d.getTime() : d) + tzOffMs_()).toISOString().slice(0, 7); }
function escHtml_(v) { return str_(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function yes_(v) { return /^(yes|true|y|1)$/i.test(str_(v)); }
function num_(v) { const n = parseFloat(v); return isNaN(n) ? '' : n; }
function toMs_(v) { return v instanceof Date ? v.getTime() : (v ? new Date(v).getTime() || null : null); }
function cleanPhone_(p) { return str_(p).replace(/[^\d+]/g, ''); }

function hash_(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '::' + password, Utilities.Charset.UTF_8);
  return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

function log_(user, action, details) {
  try { sheet_(SH.LOG).appendRow([new Date(), user, action, details || '']); } catch (e) {}
}

function getSettingsMap_() {
  return memo_('settings', () => {
    const sh = ss_().getSheetByName(SH.SETTINGS);
    const map = {};
    if (!sh || sh.getLastRow() < 2) return map;
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => { if (r[0]) map[str_(r[0])] = str_(r[1]); });
    return map;
  });
}
function saveSettingValue_(key, value) {
  invalidate_('settings', 'config');
  const sh = sheet_(SH.SETTINGS);
  const last = sh.getLastRow();
  if (last > 1) {
    const keys = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (str_(keys[i][0]) === key) { sh.getRange(i + 2, 2).setValue(value); return; }
    }
  }
  sh.appendRow([key, value]);
}
function list_(s) { return str_(s).split(',').map(x => x.trim()).filter(String); }

function getConfig_() {
  return memo_('config', buildConfig_);
}
function buildConfig_() {
  const s = getSettingsMap_();
  return {
    companyName: s.COMPANY_NAME || 'Visitor Gate Pass',
    visitTypes: list_(s.VISIT_TYPES),
    idTypes: list_(s.ID_PROOF_TYPES),
    overstayHours: parseFloat(s.OVERSTAY_HOURS) || 4,
    requirePhoto: s.REQUIRE_PHOTO ? yes_(s.REQUIRE_PHOTO) : true,
    requireOutPhoto: s.REQUIRE_CHECKOUT_PHOTO ? yes_(s.REQUIRE_CHECKOUT_PHOTO) : true,
    approvalRequired: s.APPROVAL_REQUIRED ? yes_(s.APPROVAL_REQUIRED) : true,
    releaseRequired: s.RELEASE_REQUIRED ? yes_(s.RELEASE_REQUIRED) : true,
    guardPhoneApproval: yes_(s.GUARD_PHONE_APPROVAL),
    requireLocation: s.REQUIRE_LOCATION ? yes_(s.REQUIRE_LOCATION) : true,
    notify: yes_(s.NOTIFY_LEAD_MANAGER),
    mandatory: (s.MANDATORY_FIELDS === undefined ? ['purpose', 'idType', 'idNo'] : list_(s.MANDATORY_FIELDS)).filter(f => OPTIONAL_FIELDS.indexOf(f) >= 0),
    leadManagers: readLeadManagers_().filter(l => l.active).map(l => l.name)
  };
}

/* ============================================================
 *  AUTH / SESSIONS
 * ============================================================ */
/** Users list. Cached for 2 minutes so every API call does not have to read the Users sheet. */
function readUsers_() {
  return memo_('users', () => {
    const cache = CacheService.getScriptCache();
    const hit = cache.get('USERS');
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
    const sh = sheet_(SH.USERS);
    const list = sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, U_HEADERS.length).getValues().map((r, i) => ({
      row: i + 2, username: str_(r[0]).toLowerCase(), hash: str_(r[1]), salt: str_(r[2]),
      name: str_(r[3]), role: str_(r[4]) || 'User', leadManager: str_(r[5]), active: yes_(r[6]),
      created: toMs_(r[7])
    })).filter(u => u.username);
    try { cache.put('USERS', JSON.stringify(list), 120); } catch (e) {}
    return list;
  });
}
function usersChanged_() { invalidate_('users'); try { CacheService.getScriptCache().remove('USERS'); } catch (e) {} }

function login(username, password) {
  ensureSchema_();
  username = str_(username).toLowerCase();
  const cache = CacheService.getScriptCache();
  const failKey = 'FAIL_' + username;
  const fails = parseInt(cache.get(failKey) || '0', 10);
  if (fails >= 5) throw new Error('Too many failed attempts. Try again in 15 minutes.');

  const u = readUsers_().find(x => x.username === username);
  if (!u || !u.active || hash_(str_(password), u.salt) !== u.hash) {
    cache.put(failKey, String(fails + 1), 900);
    log_(username, 'LOGIN_FAILED', '');
    throw new Error('Invalid username or password.');
  }
  cache.remove(failKey);
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  saveSession_(token, { username: u.username, exp: Date.now() + SESSION_HOURS * 3600000 });
  cleanSessions_();
  log_(u.username, 'LOGIN', u.role);
  return { token: token, user: publicUser_(u), config: getConfig_() };
}

function resume(token) {
  ensureSchema_();
  const sess = auth_(token);
  return { token: token, user: sess, config: getConfig_() };
}

/** Sign out: the token stops working everywhere immediately. */
function logout(token) {
  token = str_(token);
  if (!token) return true;
  try { CacheService.getScriptCache().remove('S_' + token); } catch (e) {}
  try { PropertiesService.getScriptProperties().deleteProperty('S_' + token); } catch (e) {}
  return true;
}

/* Sessions live in the script cache (fast) with a copy in script properties, because the cache
   can drop entries early under load – that used to sign people out at random. */
function saveSession_(token, s) {
  const raw = JSON.stringify(s);
  const ttl = Math.max(60, Math.min(21600, Math.round((s.exp - Date.now()) / 1000)));
  try { CacheService.getScriptCache().put('S_' + token, raw, ttl); } catch (e) {}
  PropertiesService.getScriptProperties().setProperty('S_' + token, raw);
}
function readSession_(token) {
  if (!token || !/^[a-f0-9-]{20,90}$/i.test(String(token))) return null;
  let raw = null;
  try { raw = CacheService.getScriptCache().get('S_' + token); } catch (e) {}
  let fromProps = false;
  if (!raw) { raw = PropertiesService.getScriptProperties().getProperty('S_' + token); fromProps = !!raw; }
  if (!raw) return null;
  let s; try { s = JSON.parse(raw); } catch (e) { return null; }
  if (!s || !s.username) return null;
  if (!s.exp) s.exp = Date.now() + SESSION_HOURS * 3600000;          // sessions made by older versions
  if (s.exp < Date.now()) { logout(token); return null; }
  // sliding expiry: extend when less than half the time is left (keeps a guard on a long shift signed in)
  if (s.exp - Date.now() < SESSION_HOURS * 1800000) { s.exp = Date.now() + SESSION_HOURS * 3600000; saveSession_(token, s); }
  else if (fromProps) { try { CacheService.getScriptCache().put('S_' + token, raw, Math.min(21600, Math.round((s.exp - Date.now()) / 1000))); } catch (e) {} }
  return s;
}
/** Remove expired sessions (runs at login, at most once an hour). */
function cleanSessions_() {
  const cache = CacheService.getScriptCache();
  if (cache.get('SESS_CLEAN')) return;
  cache.put('SESS_CLEAN', '1', 3600);
  const props = PropertiesService.getScriptProperties(), all = props.getProperties(), now = Date.now();
  Object.keys(all).forEach(k => {
    if (k.indexOf('S_') !== 0) return;
    try { const s = JSON.parse(all[k]); if (!s.exp || s.exp < now) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
  });
}
function publicUser_(u) { return { username: u.username, name: u.name, role: u.role, leadManager: u.leadManager }; }

function auth_(token, adminOnly) {
  const s = readSession_(str_(token));
  if (!s) throw new Error('SESSION_EXPIRED');
  // re-check the user is still active and pick up role changes made by an admin
  const u = readUsers_().find(x => x.username === s.username);
  if (!u || !u.active) { logout(token); throw new Error('SESSION_EXPIRED'); }
  const sess = publicUser_(u);
  if (adminOnly && sess.role !== 'Admin') throw new Error('Access denied: Admin only.');
  return sess;
}

function canSee_(sess, v) {
  if (sess.role === 'Admin' || sess.role === 'Guard') return true;
  return !!sess.leadManager && v.leadManager === sess.leadManager;
}

function changePassword(token, oldPw, newPw) {
  const sess = auth_(token);
  if (str_(newPw).length < 6) throw new Error('New password must be at least 6 characters.');
  const u = readUsers_().find(x => x.username === sess.username);
  if (hash_(str_(oldPw), u.salt) !== u.hash) throw new Error('Current password is incorrect.');
  const salt = Utilities.getUuid();
  sheet_(SH.USERS).getRange(u.row, 2, 1, 2).setValues([[hash_(newPw, salt), salt]]);
  usersChanged_();
  log_(sess.username, 'CHANGE_PASSWORD', '');
  return true;
}

/* ============================================================
 *  VISITOR DATA
 * ============================================================ */
function readVisitors_() { return memo_('visitors', readVisitorsNow_); }
function readVisitorsNow_() {
  const sh = sheet_(SH.VISITORS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const cols = Math.min(V_HEADERS.length, sh.getMaxColumns());
  const vals = sh.getRange(2, 1, last - 1, cols).getValues();
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    const r = vals[i];
    if (!r[0]) continue;
    const v = { row: i + 2 };
    V_KEYS.forEach((k, j) => v[k] = r[j]);
    v.inTime = toMs_(v.inTime);
    v.outTime = toMs_(v.outTime);
    v.regTime = toMs_(v.regTime);
    v.decisionTime = toMs_(v.decisionTime);
    v.relTime = toMs_(v.relTime);
    v.at = v.regTime || v.inTime;          // when the visit started (registration, or entry for old records)
    v.phone = str_(v.phone);
    out.push(v);
  }
  return out;
}

// Strip to client-safe plain object (no Date objects – google.script.run can't return them)
function pub_(v) {
  const o = {};
  V_KEYS.forEach(k => { const x = v[k]; o[k] = (x instanceof Date) ? x.getTime() : (x === undefined ? '' : x); });
  delete o.photoUrl; delete o.outPhotoUrl; delete o.actToken;
  o.at = v.at || (v.regTime instanceof Date ? v.regTime.getTime() : v.regTime) || (v.inTime instanceof Date ? v.inTime.getTime() : v.inTime) || '';
  return o;
}

/**
 * Visitor ID format:  <PREFIX>-00001/yy-mm     e.g.  U2-VIS-00001/26-12
 * - Continues from the highest number already used in the current month
 *   (looks at Visitors AND Recycle Bin, so a deleted ID is never reused).
 * - Starts again from 00001 every new month.
 * Must be called inside the script lock.
 */
function nextVisitorId_(when) {
  when = when || new Date();
  const prefix = idPrefix_();
  const suffix = fmt_(when, 'yy-MM');
  const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d+)/' + suffix + '$', 'i');
  let max = 0;
  [SH.VISITORS, SH.BIN].forEach(n => {
    const sh = ss_().getSheetByName(n);
    if (!sh || sh.getLastRow() < 2) return;
    sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(r => {
      const m = re.exec(String(r[0]).trim());
      if (m) { const k = parseInt(m[1], 10); if (k > max) max = k; }
    });
  });
  return prefix + '-' + ('00000' + (max + 1)).slice(-5) + '/' + suffix;
}

function idPrefix_() {
  const p = str_(getSettingsMap_().ID_PREFIX || 'U2-VIS').toUpperCase().replace(/[^A-Z0-9-]/g, '').replace(/^-+|-+$/g, '');
  return p || 'U2-VIS';
}

function photoFolder_() {
  let id = getSettingsMap_().PHOTO_FOLDER_ID;
  try { if (id) return DriveApp.getFolderById(id); } catch (e) {}
  const f = DriveApp.createFolder('Visitor Gate Pass Photos');
  saveSettingValue_('PHOTO_FOLDER_ID', f.getId());
  return f;
}

function savePhoto_(dataUrl, name) {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(dataUrl || '');
  if (!m) throw new Error('Invalid photo data.');
  const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name + '.jpg');
  if (blob.getBytes().length > 4 * 1024 * 1024) throw new Error('Photo too large (max 4 MB).');
  // Not shared publicly: the app loads photos through getPhoto() and emails attach the image itself.
  return photoFolder_().createFile(blob);
}

function reverseGeocode_(lat, lng) {
  if (lat === '' || lng === '') return '';
  try {
    const res = Maps.newGeocoder().reverseGeocode(lat, lng);
    if (res && res.results && res.results.length) return res.results[0].formatted_address;
  } catch (e) {}
  return '';
}

/** Autofill for returning visitors */
function lookupByPhone(token, phone) {
  const sess = auth_(token);
  phone = cleanPhone_(phone);
  if (phone.length < 6) return null;
  const all = readVisitors_().filter(v => cleanPhone_(v.phone) === phone);
  // an employee only gets autofill from visits made to them (no browsing other people's visitors)
  const seen = all.filter(v => canSee_(sess, v));
  if (!all.length) return null;
  if (!seen.length) return { visits: all.length, inside: all.some(x => ACTIVE.indexOf(x.status) >= 0), lastVisit: '' };
  const v = seen[seen.length - 1];
  return {
    name: v.name, email: str_(v.email), company: str_(v.company), address: str_(v.address),
    idType: str_(v.idType), idNo: str_(v.idNo), vehicleNo: str_(v.vehicleNo),
    visits: all.length, lastVisit: v.at || v.inTime,
    inside: all.some(x => ACTIVE.indexOf(x.status) >= 0)
  };
}

/** Register / check-in a visitor */
function registerVisitor(token, d) {
  const sess = auth_(token);
  const cfg = getConfig_();
  d = d || {};
  const name = str_(d.name), phone = cleanPhone_(d.phone);
  if (!name) throw new Error('Visitor name is required.');
  if (phone.replace(/\D/g, '').length < 10) throw new Error('Enter a valid phone number (min 10 digits).');
  if (!str_(d.visitType)) throw new Error('Visit type is required.');

  let leadManager = str_(d.leadManager);
  if (sess.role === 'User') leadManager = sess.leadManager; // employees can only register their own visitors
  if (!leadManager) throw new Error('Person to Meet is required.');
  if (cfg.leadManagers.indexOf(leadManager) < 0) throw new Error('Person to Meet is not in the Employees list.');

  const LABELS = { email: 'Email', company: 'Company', address: 'Address', purpose: 'Purpose', idType: 'ID proof type', idNo: 'ID proof no.', vehicleNo: 'Vehicle no.', remarks: 'Remarks' };
  const missing = cfg.mandatory.filter(f => !str_(d[f])).map(f => LABELS[f]);
  if (missing.length) throw new Error('Please fill: ' + missing.join(', '));
  if (cfg.requirePhoto && !d.photo) throw new Error('Visitor photo is required.');

  // same request sent twice (double tap / network retry) → return the record already created
  const ref = str_(d.clientRef);
  const cache = CacheService.getScriptCache();
  if (ref) {
    const done = cache.get('REF_' + ref);
    if (done) { const prev = readVisitors_().find(v => v.id === done); if (prev) return pub_(prev); }
  }
  const lat = num_(d.lat), lng = num_(d.lng);
  if (cfg.requireLocation && (lat === '' || lng === '')) throw new Error('Location (GPS) is required. Allow location access and retry.');

  // one active visit per mobile number
  const samePhone = readVisitors_().filter(v => cleanPhone_(v.phone) === phone);
  const active = samePhone.find(v => ACTIVE.indexOf(v.status) >= 0);
  if (active) throw new Error('This visitor already has an active visit (' + active.id + ' – ' + active.status + ').');
  const category = samePhone.length ? 'Existing' : 'New';

  let file = null;
  if (d.photo) file = savePhoto_(d.photo, 'TMP_' + phone + '_' + Date.now());
  const location = reverseGeocode_(lat, lng);
  const now = new Date();

  // workflow start
  let status, decision = '', decisionTime = '', decisionBy = '', inTime = '';
  if (!cfg.approvalRequired) { status = STATUS_IN; inTime = now; }
  else if (sess.role === 'User') { status = STATUS_APPROVED; decision = 'Pre-approved by host'; decisionTime = now; decisionBy = sess.username; }
  else status = STATUS_PENDING;

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let id, row;
  try {
    // re-check inside the lock: two taps / two guards sending the same visitor at the same moment
    invalidate_('visitors');
    const dup = readVisitors_().find(v => cleanPhone_(v.phone) === phone && ACTIVE.indexOf(v.status) >= 0);
    if (dup) throw new Error('This visitor already has an active visit (' + dup.id + ' – ' + dup.status + ').');
    id = nextVisitorId_();
    row = {
      id: id, name: name, phone: phone, email: str_(d.email), company: str_(d.company), address: str_(d.address),
      visitType: str_(d.visitType), purpose: str_(d.purpose), leadManager: leadManager,
      persons: parseInt(d.persons, 10) || 1, idType: str_(d.idType), idNo: str_(d.idNo),
      vehicleNo: str_(d.vehicleNo).toUpperCase(), category: category, status: status,
      inTime: inTime, outTime: '', duration: '',
      photoId: file ? file.getId() : '', photoUrl: file ? file.getUrl() : '',
      lat: lat, lng: lng, accuracy: num_(d.accuracy), location: location,
      outLat: '', outLng: '', inBy: sess.username, outBy: '', remarks: str_(d.remarks),
      outPhotoId: '', outPhotoUrl: '', outAccuracy: '',
      regTime: now, decision: decision, decisionTime: decisionTime, decisionBy: decisionBy, decisionNote: '',
      relTime: '', relBy: '', actToken: Utilities.getUuid().replace(/-/g, '')
    };
    const sh = sheet_(SH.VISITORS);
    ensureCols_(sh, V_HEADERS.length);
    sh.appendRow(V_KEYS.map(k => row[k]));
    SpreadsheetApp.flush();
    invalidate_('visitors');
  } catch (e) {
    if (file) { try { file.setTrashed(true); } catch (x) {} }        // don't leave an orphan photo in Drive
    throw e;
  } finally { lock.releaseLock(); }
  if (file) { try { file.setName(id.replace(/\//g, '_') + '_' + name.replace(/[^\w ]/g, '') + '.jpg'); } catch (e) {} }
  if (ref) cache.put('REF_' + ref, id, 3600);

  log_(sess.username, status === STATUS_PENDING ? 'REGISTER' : 'CHECK_IN', id + ' ' + name + ' → ' + status);
  if (status === STATUS_PENDING) emailHost_(row, 'approve', cfg, file);
  else if (status === STATUS_IN && cfg.notify) emailHost_(row, 'arrived', cfg, file);
  return pub_(row);
}

/* ============================================================
 *  APPROVAL WORKFLOW
 *  Pending Approval → (Person to Meet approves) → Approved → (security admits) → Inside
 *  → (Person to Meet releases) → Released → (security checks out with photo) → Checked Out
 *  Pending/Approved can also end as Rejected / Cancelled.
 * ============================================================ */
function findRow_(id) {
  const sh = sheet_(SH.VISITORS);
  ensureCols_(sh, V_HEADERS.length);
  id = str_(id).toUpperCase();
  const cell = sh.getLastRow() < 2 ? null : sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
  if (!cell) throw new Error('Visitor ID ' + id + ' not found.');
  const rowNo = cell.getRow();
  const r = sh.getRange(rowNo, 1, 1, V_HEADERS.length).getValues()[0];
  const v = { row: rowNo }; V_KEYS.forEach((k, j) => v[k] = r[j]);
  return { sh: sh, rowNo: rowNo, v: v };
}
/** Write several fields of one row with a single read + single write (was one call per cell). */
function setCells_(sh, rowNo, obj) {
  const cols = Object.keys(obj).map(k => VC[k]);
  const c1 = Math.min.apply(null, cols), c2 = Math.max.apply(null, cols);
  const rng = sh.getRange(rowNo, c1, 1, c2 - c1 + 1);
  const vals = rng.getValues()[0];
  Object.keys(obj).forEach(k => { vals[VC[k] - c1] = obj[k]; });
  rng.setValues([vals]);
  invalidate_('visitors');
}
function isHost_(sess, v) { return sess.role === 'User' && !!sess.leadManager && sess.leadManager === v.leadManager; }

/** Core of approve / reject / release – shared by the app and the email links. */
function applyAction_(id, action, note, actorLabel, check) {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let res;
  try {
    const f = findRow_(id), v = f.v, now = new Date();
    if (check) check(v);
    if (action === 'approve' || action === 'reject') {
      if (v.status !== STATUS_PENDING) throw new Error(v.id + ' is already ' + v.status + '.');
      if (action === 'reject' && !str_(note)) throw new Error('Please give a reason for rejecting.');
      setCells_(f.sh, f.rowNo, {
        status: action === 'approve' ? STATUS_APPROVED : STATUS_REJECTED,
        decision: action === 'approve' ? 'Approved' : 'Rejected', decisionTime: now, decisionBy: actorLabel, decisionNote: str_(note)
      });
    } else if (action === 'release') {
      if (v.status !== STATUS_IN) throw new Error(v.status === STATUS_RELEASED ? v.id + ' is already released.' : v.id + ' is not inside (' + v.status + ').');
      setCells_(f.sh, f.rowNo, { status: STATUS_RELEASED, relTime: now, relBy: actorLabel });
    } else throw new Error('Unknown action.');
    res = { id: v.id, name: v.name, status: action === 'approve' ? STATUS_APPROVED : action === 'reject' ? STATUS_REJECTED : STATUS_RELEASED };
  } finally { lock.releaseLock(); }
  log_(actorLabel, action.toUpperCase(), id + (note ? ' – ' + note : ''));
  return res;
}

/** Approve / reject from inside the app. Allowed: the Person to Meet, Admin, or Guard (phone approval, if enabled). */
function decideVisitor(token, id, action, note) {
  const sess = auth_(token);
  const cfg = getConfig_();
  let label = sess.username;
  return applyAction_(id, action, note, label, v => {
    if (!canSee_(sess, v)) throw new Error('Visitor not found.');
    if (sess.role === 'Admin' || isHost_(sess, v)) return;
    if (sess.role === 'Guard' && cfg.guardPhoneApproval && action === 'approve') {
      if (!str_(note)) throw new Error('Enter who approved on the phone.');
      return;
    }
    throw new Error('Only ' + v.leadManager + ' (or an admin) can ' + action + ' this visitor.');
  });
}

/** Person to Meet says the work is done. */
function releaseVisitor(token, id) {
  const sess = auth_(token);
  return applyAction_(id, 'release', '', sess.username, v => {
    if (!canSee_(sess, v)) throw new Error('Visitor not found.');
    if (sess.role !== 'Admin' && !isHost_(sess, v)) throw new Error('Only ' + v.leadManager + ' (or an admin) can release this visitor.');
  });
}

/** Security lets an approved visitor in – gate pass is printed now. */
function admitVisitor(token, id) {
  const sess = auth_(token);
  if (sess.role === 'User') throw new Error('Only security can admit visitors.');
  const cfg = getConfig_();
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let row;
  try {
    const f = findRow_(id);
    if (f.v.status !== STATUS_APPROVED) throw new Error(f.v.id + ' cannot be admitted – status is ' + f.v.status + '.');
    const now = new Date();
    setCells_(f.sh, f.rowNo, { status: STATUS_IN, inTime: now, inBy: sess.username });
    f.v.status = STATUS_IN; f.v.inTime = now; f.v.inBy = sess.username;
    row = f.v;
  } finally { lock.releaseLock(); }
  log_(sess.username, 'ADMIT', row.id + ' ' + row.name);
  if (cfg.releaseRequired) emailHost_(row, 'release', cfg, null);
  const v = readVisitors_().find(x => x.id === row.id);
  return pub_(v);
}

/** Visitor left before entering / request withdrawn. */
function cancelVisitor(token, id, reason) {
  const sess = auth_(token);
  if (sess.role === 'User') throw new Error('Only security or admin can cancel.');
  if (!str_(reason)) throw new Error('Please give a reason.');
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const f = findRow_(id);
    if ([STATUS_PENDING, STATUS_APPROVED].indexOf(f.v.status) < 0) throw new Error(f.v.id + ' is ' + f.v.status + ' – cannot cancel.');
    setCells_(f.sh, f.rowNo, { status: STATUS_CANCELLED, decisionNote: str_(f.v.decisionNote ? f.v.decisionNote + ' | ' : '') + 'Cancelled: ' + str_(reason) });
  } finally { lock.releaseLock(); }
  log_(sess.username, 'CANCEL', id + ' – ' + reason);
  return true;
}

function resendApproval(token, id) {
  const sess = auth_(token);
  const f = findRow_(id);
  if (!canSee_(sess, f.v)) throw new Error('Visitor not found.');
  const kind = f.v.status === STATUS_PENDING ? 'approve' : f.v.status === STATUS_IN ? 'release' : '';
  if (!kind) throw new Error('Nothing to send – status is ' + f.v.status + '.');
  const ok = emailHost_(f.v, kind, getConfig_(), null);
  if (!ok) throw new Error('No email address for ' + f.v.leadManager + '. Add it in Admin → Employees, or call them.');
  log_(sess.username, 'RESEND', id);
  return true;
}

/** Waiting at gate: pending, approved, and today's rejected/cancelled */
function getGate(token) {
  const sess = auth_(token);
  const today = dayKey_(new Date());
  const list = readVisitors_().filter(v => canSee_(sess, v));
  const pick = st => list.filter(v => v.status === st).sort((a, b) => (a.at || 0) - (b.at || 0)).map(pub_);
  const closed = list.filter(v => (v.status === STATUS_REJECTED || v.status === STATUS_CANCELLED) && v.at && dayKey_(new Date(v.at)) === today)
    .sort((a, b) => (b.decisionTime || b.at || 0) - (a.decisionTime || a.at || 0)).map(pub_);
  return { pending: pick(STATUS_PENDING), approved: pick(STATUS_APPROVED), closed: closed };
}

/** Small counts for badges / live alerts */
/** Polled every 20 s by every open app, so the totals are computed once and shared for 15 s
    (cleared instantly whenever a visitor record changes). */
function getCounts(token) {
  const sess = auth_(token);
  const cache = CacheService.getScriptCache();
  let t = null;
  try { t = JSON.parse(cache.get('COUNTS') || 'null'); } catch (e) {}
  if (!t) {
    const blank = () => ({ pending: 0, approved: 0, inside: 0, released: 0 });
    t = { all: blank(), by: {} };
    const KEY = {}; KEY[STATUS_PENDING] = 'pending'; KEY[STATUS_APPROVED] = 'approved'; KEY[STATUS_IN] = 'inside'; KEY[STATUS_RELEASED] = 'released';
    readVisitors_().forEach(v => {
      const k = KEY[v.status]; if (!k) return;
      t.all[k]++;
      const lm = str_(v.leadManager); (t.by[lm] || (t.by[lm] = blank()))[k]++;
    });
    try { cache.put('COUNTS', JSON.stringify(t), 15); } catch (e) {}
  }
  if (sess.role === 'Admin' || sess.role === 'Guard') return t.all;
  return t.by[sess.leadManager] || { pending: 0, approved: 0, inside: 0, released: 0 };
}

/* ---------- email to the Person to Meet ---------- */
function actionUrl_(v) {
  const base = ScriptApp.getService().getUrl();
  return base ? base + '?v=' + encodeURIComponent(v.id) + '&t=' + encodeURIComponent(v.actToken) : '';
}

/** kind: 'approve' | 'release' | 'arrived'. Returns true if an email was sent. */
function emailHost_(v, kind, cfg, photoFile) {
  try {
    const lm = readLeadManagers_().find(l => l.name === v.leadManager);
    if (!lm || !lm.email) return false;
    if (!str_(v.actToken) && kind !== 'arrived') {          // records created before v3.0 have no link key yet
      v.actToken = Utilities.getUuid().replace(/-/g, '');
      try { const f = findRow_(v.id); f.sh.getRange(f.rowNo, VC.actToken).setValue(v.actToken); invalidate_('visitors'); } catch (e) {}
    }
    const url = actionUrl_(v);
    const btn = (label, href, color) => '<a href="' + href + '" style="display:inline-block;padding:12px 22px;margin:4px 6px 4px 0;background:' + color +
      ';color:#fff;text-decoration:none;border-radius:6px;font-weight:bold;font-family:Arial">' + label + '</a>';
    const when = v.regTime || v.inTime;
    const details = '<table cellpadding="4" style="border-collapse:collapse;font-family:Arial;font-size:14px">' +
      [['Visitor ID', v.id], ['Name', v.name], ['Mobile', v.phone], ['Company', v.company], ['Visit type', v.visitType],
       ['Purpose', v.purpose], ['Persons', v.persons], ['Vehicle', v.vehicleNo],
       [kind === 'release' ? 'Entered at' : 'Arrived at', when ? fmt_(new Date(v.inTime || when), 'dd-MMM-yyyy hh:mm a') : '']]
        .filter(r => r[1] !== '' && r[1] !== undefined)
        .map(r => '<tr><td style="color:#666">' + r[0] + '</td><td><b>' + escHtml_(r[1]) + '</b></td></tr>').join('') + '</table>';
    let subject, body;
    if (kind === 'approve') {
      subject = 'Approval needed: ' + v.name + ' is waiting at the gate (' + v.id + ')';
      body = '<p>Hello ' + escHtml_(lm.name) + ',</p><p><b>' + escHtml_(v.name) + '</b> has come to meet you at <b>' + escHtml_(cfg.companyName) + '</b> and is <b>waiting at the gate</b>. Security will let them in only after you approve.</p>' +
        details + (url ? '<p>' + btn('✔ Approve entry', url + '&a=approve', '#16a34a') + btn('✖ Reject', url + '&a=reject', '#dc2626') + '</p>' : '');
    } else if (kind === 'release') {
      subject = v.name + ' is now inside – release when done (' + v.id + ')';
      body = '<p>Hello ' + escHtml_(lm.name) + ',</p><p><b>' + escHtml_(v.name) + '</b> has entered the premises to meet you.</p>' + details +
        '<p>When the work is completed, tap <b>Release visitor</b> so security can do the check-out.</p>' +
        (url ? '<p>' + btn('Release visitor', url + '&a=release', '#2563eb') + '</p>' : '');
    } else {
      subject = 'Visitor arrived: ' + v.name + ' (' + v.id + ')';
      body = '<p>Hello ' + escHtml_(lm.name) + ',</p><p>A visitor has arrived for you at <b>' + escHtml_(cfg.companyName) + '</b>.</p>' + details;
    }
    const opts = { to: lm.email, subject: subject, htmlBody: body + '<p style="color:#888;font-size:12px">The visitor photo is attached. Do not forward this email – the buttons work without a login.</p>' };
    try { const pf = photoFile || (v.photoId ? DriveApp.getFileById(v.photoId) : null); if (pf) opts.attachments = [pf.getBlob().setName(v.id.replace(/\//g, '_') + '.jpg')]; } catch (e) {}
    MailApp.sendEmail(opts);
    return true;
  } catch (e) { log_('system', 'EMAIL_FAILED', e.message); return false; }
}

/* ---------- email action page (no login; secured by the per-visit token) ---------- */
function tokenVisitor_(id, tok) {
  const v = readVisitors_().find(x => String(x.id).toUpperCase() === str_(id).toUpperCase());
  if (!v || !str_(tok) || str_(v.actToken) !== str_(tok)) throw new Error('This link is not valid.');
  return v;
}
function getActionInfo(id, tok) {
  const v = tokenVisitor_(id, tok);
  const o = pub_(v);
  o.companyName = getConfig_().companyName;
  o.can = { approve: v.status === STATUS_PENDING, reject: v.status === STATUS_PENDING, release: v.status === STATUS_IN };
  try { if (v.photoId) { const b = DriveApp.getFileById(v.photoId).getBlob(); o.photo = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); } } catch (e) {}
  return o;
}
function doTokenAction(id, tok, action, note) {
  const v = tokenVisitor_(id, tok);
  if (['approve', 'reject', 'release'].indexOf(action) < 0) throw new Error('Unknown action.');
  applyAction_(v.id, action, note, v.leadManager + ' (email link)', null);
  return getActionInfo(v.id, tok);
}

/** Check-out – only after the Person to Meet has released the visitor (admin can override). */
function checkOutVisitor(token, visitorId, d) {
  const sess = auth_(token);
  const cfg = getConfig_();
  d = d || {};
  visitorId = str_(visitorId).toUpperCase();
  if (sess.role === 'User') throw new Error('Check-out is done by security at the gate.');
  const pre = findRow_(visitorId).v;
  if (!canSee_(sess, pre)) throw new Error('You are not allowed to check out this visitor.');
  const okStatus = st => st === STATUS_RELEASED || (st === STATUS_IN && (!cfg.releaseRequired || sess.role === 'Admin'));
  if (pre.status === STATUS_OUT) throw new Error(visitorId + ' is already checked out.');
  if (pre.status === STATUS_IN && cfg.releaseRequired && sess.role !== 'Admin')
    throw new Error(pre.name + ' has not been released yet by ' + pre.leadManager + '. Ask them to tap "Release visitor".');
  if (!okStatus(pre.status)) throw new Error(visitorId + ' cannot be checked out – status is ' + pre.status + '.');
  if (cfg.requireOutPhoto && !d.photo) throw new Error('Check-out photo is required.');

  let file = null;
  if (d.photo) file = savePhoto_(d.photo, visitorId.replace(/\//g, '_') + '_OUT_' + str_(pre.name).replace(/[^\w ]/g, ''));

  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let now, dur, forced = false;
  try {
    const f = findRow_(visitorId);
    if (!okStatus(f.v.status)) throw new Error(visitorId + ' is ' + f.v.status + '.');
    forced = f.v.status === STATUS_IN && cfg.releaseRequired;
    now = new Date();
    const inMs = toMs_(f.v.inTime) || now.getTime();
    dur = Math.max(0, Math.round((now.getTime() - inMs) / 60000));
    setCells_(f.sh, f.rowNo, {
      status: STATUS_OUT, outTime: now, duration: dur, outLat: num_(d.lat), outLng: num_(d.lng), outBy: sess.username,
      outPhotoId: file ? file.getId() : '', outPhotoUrl: file ? file.getUrl() : '', outAccuracy: num_(d.accuracy)
    });
    if (forced) setCells_(f.sh, f.rowNo, { relTime: now, relBy: sess.username + ' (admin override)' });
  } catch (e) {
    if (file) { try { file.setTrashed(true); } catch (x) {} }
    throw e;
  } finally { lock.releaseLock(); }
  log_(sess.username, forced ? 'CHECK_OUT_OVERRIDE' : 'CHECK_OUT', visitorId + ' ' + pre.name);
  return { id: visitorId, name: pre.name, outTime: now.getTime(), duration: dur, outPhotoId: file ? file.getId() : '' };
}

/** List with filters (server-side role filter) */
function getVisitors(token, f) {
  const sess = auth_(token);
  f = f || {};
  const q = str_(f.q).toLowerCase();
  let list = readVisitors_().filter(v => canSee_(sess, v)).filter(v => {
    const day = v.at ? dayKey_(new Date(v.at)) : '';
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    if (f.status && v.status !== f.status) return false;
    if (f.leadManager && v.leadManager !== f.leadManager) return false;
    if (f.visitType && v.visitType !== f.visitType) return false;
    if (f.category && v.category !== f.category) return false;
    if (q) {
      const hay = [v.id, v.name, v.phone, v.company, v.vehicleNo, v.purpose, v.email].join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  list.sort((a, b) => (b.at || 0) - (a.at || 0));
  const limit = parseInt(f.limit, 10) || 3000;
  return { total: list.length, rows: list.slice(0, limit).map(pub_) };
}

function getInside(token) {
  const sess = auth_(token);
  return readVisitors_().filter(v => ON_PREMISES.indexOf(v.status) >= 0 && canSee_(sess, v))
    .sort((a, b) => (a.inTime || 0) - (b.inTime || 0)).map(pub_);
}

function getVisitor(token, id) {
  const sess = auth_(token);
  const v = readVisitors_().find(x => String(x.id).toUpperCase() === str_(id).toUpperCase());
  if (!v || !canSee_(sess, v)) throw new Error('Visitor not found.');
  const o = pub_(v);
  o.history = readVisitors_().filter(x => cleanPhone_(x.phone) === cleanPhone_(v.phone) && canSee_(sess, x))
    .map(x => ({ id: x.id, at: x.at, inTime: x.inTime, outTime: x.outTime, leadManager: x.leadManager, visitType: x.visitType, status: x.status }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
  return o;
}

/** Returns the stored photo as data URL (works even if Drive sharing is restricted) */
function getPhoto(token, id, which) {
  const sess = auth_(token);
  const v = readVisitors_().find(x => String(x.id).toUpperCase() === str_(id).toUpperCase());
  if (!v || !canSee_(sess, v)) throw new Error('Visitor not found.');
  const fid = which === 'out' ? v.outPhotoId : v.photoId;
  if (!fid) return '';
  const cache = CacheService.getScriptCache();
  const ck = 'P_' + fid;
  const hit = cache.get(ck);
  if (hit) return hit;
  const blob = DriveApp.getFileById(fid).getBlob();
  const data = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  if (data.length < 95000) cache.put(ck, data, 21600);
  return data;
}

/* ============================================================
 *  DASHBOARD
 * ============================================================ */
function getDashboard(token) {
  const sess = auth_(token);
  const cfg = getConfig_();
  const allRaw = readVisitors_().filter(v => canSee_(sess, v) && v.at);
  const pendingNow = allRaw.filter(v => v.status === STATUS_PENDING).length;
  const all = allRaw.filter(v => [STATUS_REJECTED, STATUS_CANCELLED].indexOf(v.status) < 0);   // count real visits only
  const now = new Date();
  const today = dayKey_(now), month = monthKey_(now);
  const overMs = cfg.overstayHours * 3600000;

  const todayList = all.filter(v => dayKey_(new Date(v.at)) === today);
  const monthList = all.filter(v => monthKey_(new Date(v.at)) === month);
  const inside = all.filter(v => ON_PREMISES.indexOf(v.status) >= 0);
  const outToday = all.filter(v => v.outTime && dayKey_(new Date(v.outTime)) === today);
  const durToday = todayList.filter(v => v.duration !== '' && v.duration !== null).map(v => Number(v.duration));
  const avg = durToday.length ? Math.round(durToday.reduce((a, b) => a + b, 0) / durToday.length) : 0;
  const uniquePhones = {}; all.forEach(v => uniquePhones[cleanPhone_(v.phone)] = 1);

  const kpis = [
    { key: 'today', label: "Today's Visitors", value: todayList.length, icon: 'bi-calendar-check', color: 'primary' },
    { key: 'inside', label: 'Currently Inside', value: inside.length, icon: 'bi-door-open', color: 'success' },
    { key: 'outToday', label: 'Checked Out Today', value: outToday.length, icon: 'bi-box-arrow-right', color: 'secondary' },
    { key: 'overstay', label: 'Overstay (>' + cfg.overstayHours + 'h)', value: inside.filter(v => v.inTime && now - v.inTime > overMs).length, icon: 'bi-exclamation-triangle', color: 'danger' },
    { key: 'newToday', label: 'New Today', value: todayList.filter(v => v.category === 'New').length, icon: 'bi-person-plus', color: 'info' },
    { key: 'repeatToday', label: 'Repeat Today', value: todayList.filter(v => v.category === 'Existing').length, icon: 'bi-arrow-repeat', color: 'warning' },
    { key: 'persons', label: 'Persons Today', value: todayList.reduce((a, v) => a + (Number(v.persons) || 1), 0), icon: 'bi-people', color: 'dark' },
    { key: 'avg', label: 'Avg Visit (min, today)', value: avg, icon: 'bi-stopwatch', color: 'primary' },
    { key: 'month', label: 'This Month', value: monthList.length, icon: 'bi-calendar3', color: 'success' },
    { key: 'pending', label: 'Awaiting Approval', value: pendingNow, icon: 'bi-hourglass-split', color: 'warning' }
  ];

  // Chart 1: 30-day trend
  const trendLabels = [], trendVals = [], byDay = {};
  all.forEach(v => { const k = dayKey_(new Date(v.at)); byDay[k] = (byDay[k] || 0) + 1; });
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    trendLabels.push(fmt_(d, 'dd MMM')); trendVals.push(byDay[dayKey_(d)] || 0);
  }
  // Chart 2/3/4: this month breakdowns
  const count = (arr, key) => { const m = {}; arr.forEach(v => { const k = str_(v[key]) || '—'; m[k] = (m[k] || 0) + 1; }); return m; };
  const toChart = m => { const e = Object.keys(m).map(k => [k, m[k]]).sort((a, b) => b[1] - a[1]); return { labels: e.map(x => x[0]), values: e.map(x => x[1]) }; };
  // Chart 5: hourly today
  const hours = new Array(24).fill(0);
  todayList.forEach(v => hours[parseInt(fmt_(new Date(v.at), 'H'), 10)]++);

  return {
    kpis: kpis,
    charts: {
      trend: { labels: trendLabels, values: trendVals },
      visitType: toChart(count(monthList, 'visitType')),
      leadManager: toChart(count(monthList, 'leadManager')),
      category: toChart(count(monthList, 'category')),
      hourly: { labels: hours.map((_, h) => (h % 12 || 12) + (h < 12 ? 'a' : 'p')), values: hours }
    },
    recent: allRaw.sort((a, b) => b.at - a.at).slice(0, 8).map(pub_),
    generatedAt: now.getTime()
  };
}

/* ============================================================
 *  REPORTS
 * ============================================================ */
function getReport(token, type, from, to) {
  const sess = auth_(token);
  const rows = readVisitors_().filter(v => canSee_(sess, v) && v.at).filter(v => {
    const d = dayKey_(new Date(v.at));
    return (!from || d >= from) && (!to || d <= to);
  });

  const group = (keyFn) => {
    const m = {};
    rows.forEach(v => {
      const k = keyFn(v) || '—';
      const g = m[k] || (m[k] = { total: 0, persons: 0, newC: 0, existing: 0, inside: 0, out: 0, rejected: 0, durSum: 0, durN: 0 });
      g.total++; g.persons += Number(v.persons) || 1;
      if (v.category === 'New') g.newC++; else g.existing++;
      if (ON_PREMISES.indexOf(v.status) >= 0) g.inside++;
      else if (v.status === STATUS_OUT) g.out++;
      else if (v.status === STATUS_REJECTED || v.status === STATUS_CANCELLED) g.rejected++;
      if (v.duration !== '' && v.duration !== null) { g.durSum += Number(v.duration); g.durN++; }
    });
    return m;
  };
  const stdCols = ['Total Visits', 'Persons', 'New', 'Existing', 'Inside', 'Checked Out', 'Rejected / Cancelled', 'Avg Duration (min)'];
  const stdRow = (k, g) => [k, g.total, g.persons, g.newC, g.existing, g.inside, g.out, g.rejected, g.durN ? Math.round(g.durSum / g.durN) : 0];
  const build = (title, firstCol, m, sortByKey) => {
    let keys = Object.keys(m);
    keys.sort(sortByKey ? undefined : (a, b) => m[b].total - m[a].total);
    return { title: title, columns: [firstCol].concat(stdCols), rows: keys.map(k => stdRow(k, m[k])) };
  };

  let rep;
  switch (type) {
    case 'leadManager': rep = build('Employee-wise Report', 'Person to Meet', group(v => v.leadManager)); break;
    case 'category': rep = build('New vs Existing Visitors', 'Category', group(v => v.category)); break;
    case 'status': rep = build('Status Report', 'Status', group(v => v.status)); break;
    case 'visitType': rep = build('Visit Type Report', 'Visit Type', group(v => v.visitType)); break;
    case 'daily': rep = build('Daily Report', 'Date', group(v => dayKey_(new Date(v.at))), true); rep.rows.reverse(); break;
    case 'monthly': rep = build('Monthly Report', 'Month', group(v => monthKey_(new Date(v.at))), true); rep.rows.reverse(); break;
    default: throw new Error('Unknown report type.');
  }
  if (rep.rows.length) {
    const tot = ['TOTAL'];
    for (let c = 1; c < rep.columns.length; c++) {
      tot.push(c === rep.columns.length - 1
        ? (rows.filter(v => v.duration !== '').length ? Math.round(rows.filter(v => v.duration !== '').reduce((a, v) => a + Number(v.duration), 0) / rows.filter(v => v.duration !== '').length) : 0)
        : rep.rows.reduce((a, r) => a + (Number(r[c]) || 0), 0));
    }
    rep.totals = tot;
  }
  rep.from = from || ''; rep.to = to || '';
  return rep;
}

/* ============================================================
 *  EXPORT
 * ============================================================ */
function exportVisitorsToSheet(token, f) {
  const sess = auth_(token);
  const res = getVisitors(token, Object.assign({}, f, { limit: 100000 }));
  const SKIP = ['photoUrl', 'outPhotoUrl', 'actToken'];                     // links/keys are never exported
  const TIME = ['inTime', 'outTime', 'regTime', 'decisionTime', 'relTime'];
  const headers = V_HEADERS.filter((h, i) => SKIP.indexOf(V_KEYS[i]) < 0);
  const keys = V_KEYS.filter(k => SKIP.indexOf(k) < 0);
  const data = res.rows.map(v => keys.map(k => TIME.indexOf(k) >= 0 ? (v[k] ? new Date(v[k]) : '') : (v[k] === undefined || v[k] === null ? '' : v[k])));
  const name = 'Visitor Export ' + fmt_(new Date(), 'dd-MMM-yyyy HH:mm');
  const ss = SpreadsheetApp.create(name);
  const sh = ss.getSheets()[0];
  ensureCols_(sh, headers.length);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#fff');
  if (data.length) sh.getRange(2, 1, data.length, headers.length).setValues(data);
  TIME.forEach(k => { const c = keys.indexOf(k) + 1; if (c > 0 && data.length) sh.getRange(2, c, data.length, 1).setNumberFormat('dd-MMM-yyyy hh:mm AM/PM'); });
  sh.setFrozenRows(1);
  shareInDomain_(ss.getId());
  log_(sess.username, 'EXPORT_SHEET', data.length + ' rows');
  return { url: ss.getUrl(), rows: data.length };
}

function exportReportToSheet(token, type, from, to) {
  const sess = auth_(token);
  const rep = getReport(token, type, from, to);
  const ss = SpreadsheetApp.create(rep.title + ' ' + fmt_(new Date(), 'dd-MMM-yyyy HH:mm'));
  const sh = ss.getSheets()[0];
  const all = [rep.columns].concat(rep.rows).concat(rep.totals ? [rep.totals] : []);
  sh.getRange(1, 1, all.length, rep.columns.length).setValues(all);
  sh.getRange(1, 1, 1, rep.columns.length).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#fff');
  if (rep.totals) sh.getRange(all.length, 1, 1, rep.columns.length).setFontWeight('bold');
  shareInDomain_(ss.getId());
  log_(sess.username, 'EXPORT_REPORT', type);
  return { url: ss.getUrl() };
}

/** Exports are created in the script owner's Drive. Let colleagues in the company domain open the link. */
function shareInDomain_(fileId) {
  try { DriveApp.getFileById(fileId).setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
}

/* ============================================================
 *  ADMIN
 * ============================================================ */
function readLeadManagers_() {
  return memo_('lms', () => {
    const sh = ss_().getSheetByName(SH.LM);
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, 1, sh.getLastRow() - 1, LM_HEADERS.length).getValues().map((r, i) => ({
      row: i + 2, name: str_(r[0]), department: str_(r[1]), phone: str_(r[2]), email: str_(r[3]), active: yes_(r[4])
    })).filter(l => l.name);
  });
}

function getAdminData(token) {
  auth_(token, true);
  return {
    users: readUsers_().map(u => ({ username: u.username, name: u.name, role: u.role, leadManager: u.leadManager, active: u.active, created: u.created })),
    leadManagers: readLeadManagers_().map(l => { const o = Object.assign({}, l); delete o.row; return o; }),
    settings: getSettingsMap_()
  };
}

function saveUser(token, u) {
  const sess = auth_(token, true);
  const username = str_(u.username).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Username: 3-30 chars, letters/numbers/._- only.');
  const role = ['Admin', 'Guard', 'User'].indexOf(u.role) >= 0 ? u.role : 'User';
  if (role === 'User' && !str_(u.leadManager)) throw new Error('A User must be linked to an Employee.');
  const sh = sheet_(SH.USERS);
  const existing = readUsers_().find(x => x.username === username);
  const pw = str_(u.password);
  if (existing) {
    if (existing.username === sess.username && (!u.active || role !== 'Admin')) throw new Error('You cannot deactivate or demote yourself.');
    sh.getRange(existing.row, 4, 1, 4).setValues([[str_(u.name), role, str_(u.leadManager), u.active ? 'Yes' : 'No']]);
    if (pw) {
      if (pw.length < 6) throw new Error('Password must be at least 6 characters.');
      const salt = Utilities.getUuid();
      sh.getRange(existing.row, 2, 1, 2).setValues([[hash_(pw, salt), salt]]);
    }
    usersChanged_();
    log_(sess.username, 'UPDATE_USER', username);
  } else {
    if (pw.length < 6) throw new Error('Password must be at least 6 characters.');
    const salt = Utilities.getUuid();
    sh.appendRow([username, hash_(pw, salt), salt, str_(u.name), role, str_(u.leadManager), u.active === false ? 'No' : 'Yes', new Date()]);
    usersChanged_();
    log_(sess.username, 'CREATE_USER', username);
  }
  return getAdminData(token);
}

function saveLeadManager(token, l, originalName) {
  const sess = auth_(token, true);
  const name = str_(l.name);
  if (!name) throw new Error('Employee name is required.');
  const sh = sheet_(SH.LM);
  const list = readLeadManagers_();
  const orig = list.find(x => x.name === str_(originalName || name));
  if (!orig && list.some(x => x.name.toLowerCase() === name.toLowerCase())) throw new Error('Employee already exists.');
  const row = [name, str_(l.department), str_(l.phone), str_(l.email), l.active === false ? 'No' : 'Yes'];
  if (orig) sh.getRange(orig.row, 1, 1, 5).setValues([row]); else sh.appendRow(row);
  invalidate_('lms', 'config');
  log_(sess.username, orig ? 'UPDATE_LM' : 'CREATE_LM', name);
  return getAdminData(token);
}

function saveSettings(token, s) {
  const sess = auth_(token, true);
  const allowed = ['COMPANY_NAME', 'VISIT_TYPES', 'ID_PROOF_TYPES', 'OVERSTAY_HOURS', 'REQUIRE_PHOTO', 'REQUIRE_LOCATION', 'NOTIFY_LEAD_MANAGER', 'MANDATORY_FIELDS', 'BACKUP_KEEP_DAYS', 'ID_PREFIX', 'REQUIRE_CHECKOUT_PHOTO', 'APPROVAL_REQUIRED', 'RELEASE_REQUIRED', 'GUARD_PHONE_APPROVAL'];
  if (s.ID_PREFIX !== undefined) {
    s.ID_PREFIX = str_(s.ID_PREFIX).toUpperCase().replace(/[^A-Z0-9-]/g, '').replace(/^-+|-+$/g, '');
    if (!s.ID_PREFIX) throw new Error('Visitor ID prefix can only contain letters, numbers and "-".');
  }
  allowed.forEach(k => { if (s[k] !== undefined) saveSettingValue_(k, str_(s[k])); });
  log_(sess.username, 'UPDATE_SETTINGS', '');
  return { admin: getAdminData(token), config: getConfig_() };
}

/* ============================================================
 *  RECYCLE BIN (soft delete + restore)
 * ============================================================ */
function deleteVisitor(token, id, reason) {
  const sess = auth_(token, true);
  id = str_(id).toUpperCase();
  if (!str_(reason)) throw new Error('Please give a reason for deleting.');
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const sh = sheet_(SH.VISITORS);
    const cell = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).createTextFinder(id).matchEntireCell(true).findNext();
    if (!cell) throw new Error('Visitor ' + id + ' not found.');
    ensureCols_(sh, V_HEADERS.length);
    const row = sh.getRange(cell.getRow(), 1, 1, V_HEADERS.length).getValues()[0];
    const bin = sheet_(SH.BIN); ensureCols_(bin, BIN_HEADERS.length);
    bin.appendRow(row.concat([new Date(), sess.username, str_(reason)]));
    sh.deleteRow(cell.getRow());
    invalidate_('visitors', 'bin');
  } finally { lock.releaseLock(); }
  log_(sess.username, 'DELETE', id + ' – ' + reason);
  return true;
}

function readBin_() { return memo_('bin', readBinNow_); }
function readBinNow_() {
  const sh = sheet_(SH.BIN);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, BIN_HEADERS.length).getValues().map((r, i) => {
    const v = { row: i + 2 };
    V_KEYS.forEach((k, j) => v[k] = r[j]);
    v.deletedAt = toMs_(r[V_KEYS.length]); v.deletedBy = str_(r[V_KEYS.length + 1]); v.reason = str_(r[V_KEYS.length + 2]);
    v.raw = r.slice(0, V_KEYS.length);
    return v;
  }).filter(v => v.id);
}

function getRecycleBin(token) {
  auth_(token, true);
  return readBin_().map(v => ({ id: v.id, name: v.name, phone: str_(v.phone), leadManager: v.leadManager, inTime: toMs_(v.inTime), status: v.status,
    deletedAt: v.deletedAt, deletedBy: v.deletedBy, reason: v.reason })).sort((a, b) => b.deletedAt - a.deletedAt);
}

function restoreVisitor(token, id) {
  const sess = auth_(token, true);
  id = str_(id).toUpperCase();
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const item = readBin_().find(v => String(v.id).toUpperCase() === id);
    if (!item) throw new Error(id + ' is not in the Recycle Bin.');
    if (readVisitors_().some(v => String(v.id).toUpperCase() === id)) throw new Error(id + ' already exists in Visitors.');
    appendAndSort_([item.raw]);
    sheet_(SH.BIN).deleteRow(item.row);
    invalidate_('visitors', 'bin');
  } finally { lock.releaseLock(); }
  log_(sess.username, 'RESTORE', id);
  return getRecycleBin(token);
}

function purgeVisitor(token, id) {
  const sess = auth_(token, true);
  id = str_(id).toUpperCase();
  const lock = LockService.getScriptLock(); lock.waitLock(30000);   // row numbers must not shift while we delete
  try {
    const item = readBin_().find(v => String(v.id).toUpperCase() === id);
    if (!item) throw new Error(id + ' is not in the Recycle Bin.');
    [item.photoId, item.outPhotoId].forEach(fid => { if (fid) { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {} } }); // stays in Drive trash 30 days
    sheet_(SH.BIN).deleteRow(item.row);
    invalidate_('bin');
  } finally { lock.releaseLock(); }
  log_(sess.username, 'PURGE', id);
  return getRecycleBin(token);
}

function appendAndSort_(rows) {
  const sh = sheet_(SH.VISITORS);
  ensureCols_(sh, V_HEADERS.length);
  rows = rows.map(r => { r = r.slice(0, V_HEADERS.length); while (r.length < V_HEADERS.length) r.push(''); return r; });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, V_HEADERS.length).setValues(rows);
  SpreadsheetApp.flush();
  invalidate_('visitors');
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, V_HEADERS.length).sort({ column: VC.inTime, ascending: true });
}

/* ============================================================
 *  BACKUPS (daily automatic + manual) and recovery
 * ============================================================ */
function backupFolder_() {
  const id = getSettingsMap_().BACKUP_FOLDER_ID;
  try { if (id) return DriveApp.getFolderById(id); } catch (e) {}
  const f = DriveApp.createFolder('Visitor Gate Pass Backups');
  saveSettingValue_('BACKUP_FOLDER_ID', f.getId());
  return f;
}

/** Runs every night from the trigger. Copies data sheets (not the script) into a new spreadsheet. */
function dailyBackup() { return makeBackup_('auto'); }

function makeBackup_(by) {
  const src = ss_();
  const name = 'GatePass Backup ' + fmt_(new Date(), 'yyyy-MM-dd HH:mm');
  const bk = SpreadsheetApp.create(name);
  [SH.VISITORS, SH.BIN, SH.LM, SH.SETTINGS].forEach(n => {
    const sh = src.getSheetByName(n);
    if (sh) sh.copyTo(bk).setName(n);
  });
  const first = bk.getSheetByName('Sheet1'); if (first) bk.deleteSheet(first);
  DriveApp.getFileById(bk.getId()).moveTo(backupFolder_());

  // retention
  const keep = parseFloat(getSettingsMap_().BACKUP_KEEP_DAYS) || 30;
  const cutoff = Date.now() - keep * 86400000;
  const it = backupFolder_().getFiles();
  while (it.hasNext()) { const f = it.next(); if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true); }
  log_(by, 'BACKUP', name);
  return { id: bk.getId(), name: name, url: bk.getUrl() };
}

function backupNow(token) {
  const sess = auth_(token, true);
  makeBackup_(sess.username);
  return listBackups(token);
}

function listBackups(token) {
  auth_(token, true);
  const out = [];
  const it = backupFolder_().getFilesByType(MimeType.GOOGLE_SHEETS);
  while (it.hasNext()) { const f = it.next(); out.push({ id: f.getId(), name: f.getName(), created: f.getDateCreated().getTime(), url: f.getUrl() }); }
  const trig = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'dailyBackup');
  return { backups: out.sort((a, b) => b.created - a.created), autoBackup: trig, folderUrl: backupFolder_().getUrl() };
}

/** Records present in a backup but missing from both Visitors and Recycle Bin (e.g. rows deleted directly in the sheet). */
function scanBackup(token, backupId) {
  auth_(token, true);
  const rows = backupVisitorRows_(backupId);
  const have = {};
  readVisitors_().forEach(v => have[String(v.id).toUpperCase()] = 1);
  readBin_().forEach(v => have[String(v.id).toUpperCase()] = 1);
  return rows.filter(r => r[0] && !have[String(r[0]).toUpperCase()]).map(r => ({
    id: r[0], name: r[1], phone: str_(r[2]), leadManager: r[8], status: r[14], inTime: toMs_(r[15])
  }));
}

function restoreFromBackup(token, backupId, ids) {
  const sess = auth_(token, true);
  const want = {}; (ids || []).forEach(i => want[String(i).toUpperCase()] = 1);
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let n = 0;
  try {
    const have = {}; readVisitors_().forEach(v => have[String(v.id).toUpperCase()] = 1);
    const rows = backupVisitorRows_(backupId).filter(r => want[String(r[0]).toUpperCase()] && !have[String(r[0]).toUpperCase()]);
    if (rows.length) appendAndSort_(rows);
    n = rows.length;
  } finally { lock.releaseLock(); }
  log_(sess.username, 'RESTORE_BACKUP', n + ' rows from ' + backupId);
  return { restored: n };
}

function backupVisitorRows_(backupId) {
  let file;
  try { file = DriveApp.getFileById(backupId); } catch (e) { throw new Error('Backup not found.'); }
  const parents = file.getParents();
  if (!parents.hasNext() || parents.next().getId() !== backupFolder_().getId()) throw new Error('Not a backup file.');
  const sh = SpreadsheetApp.openById(backupId).getSheetByName(SH.VISITORS);
  if (!sh || sh.getLastRow() < 2) return [];
  const cols = Math.min(V_HEADERS.length, sh.getLastColumn());          // old backups have fewer columns
  return sh.getRange(2, 1, sh.getLastRow() - 1, cols).getValues()
    .map(r => { while (r.length < V_HEADERS.length) r.push(''); return r; });
}
